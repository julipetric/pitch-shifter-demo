/**
 * Real-time pitch shifting at constant tempo: a two-grain delay-line shifter with
 * correlation-aligned grain starts, written for a render thread.
 *
 * ## Principle
 *
 * Every input sample is written to a circular buffer. Reading that buffer at a delay that
 * changes by `1 - ratio` samples per output sample makes the read head travel through the
 * input at `ratio` times the write speed, which multiplies every frequency by `ratio`
 * (a tape played faster). The delay cannot shrink or grow for ever, so each read head, a
 * *grain*, lives for {@link GRAIN_SECONDS} and then restarts at a fresh delay.
 *
 * ## Windowing
 *
 * Two grains run half a grain apart, each faded by a Hann window, `w(a) = sin²(π·a/L)` for an
 * age `a` from 0 to the grain length `L`. Half a grain later the other grain sits at
 * `sin²(π·a/L + π/2) = cos²(π·a/L)`, so the two gains always add up to exactly 1. A grain
 * restarts at age 0, where its gain is 0, so the jump of its delay is never heard, and the
 * output keeps the input's level: the two grains read the same music a few milliseconds apart,
 * which adds up like a correlated signal, the case an amplitude-complementary fade preserves.
 *
 * ## Aligned restarts
 *
 * Two grains reading the same music at different delays interfere: a sustained note heard
 * through both cancels wherever their phases disagree, which sounds as a flutter at the grain
 * rate. When a grain restarts, the other one is at full gain, so the restarting grain searches
 * {@link ALIGNMENT_RANGE_SECONDS} of candidate delays for the one whose recent audio best
 * matches what the other grain is playing (normalised cross-correlation). Both delays then
 * move at the same speed, so they stay in phase through the whole crossfade. Without a shift
 * the best match is the other grain's own delay, so the grains converge and the output is a
 * plain delay, free of comb filtering.
 *
 * ## Bypass
 *
 * At 0 semitones the shifter crossfades to the dry input, which removes the delay entirely, and
 * crossfades back to the grains as soon as a shift is asked for. Both fades are raised-cosine
 * over {@link BYPASS_FADE_SECONDS}. While bypassed the buffer keeps filling, so a shift starts
 * from real history.
 *
 * ## Real-time contract
 *
 * The constructor allocates everything; {@link PitchShifter.process} allocates nothing, throws
 * nothing for any input (non-finite samples are read as silence) and runs in time linear in the
 * block length, plus one bounded correlation search per grain restart. Both channels share the
 * grains' delays and gains, so the stereo image does not smear.
 *
 * The module uses no Web Audio or DOM API: the AudioWorklet processor wraps it, and unit tests
 * drive it directly.
 */

/** Largest shift either way, in semitones: one octave, a ratio from 0.5 to 2. */
export const MAX_SHIFT_SEMITONES = 12;

/**
 * Life of one grain (s). Half of it, 25 ms, is the crossfade between grains:
 * - long enough to hold a full period of every note above 40 Hz, so the correlation search
 *   can line up a bass note and the crossfade does not chop it;
 * - short enough that an attack replayed by an overlapping grain (an upward shift reads some
 *   input twice) follows the original by under 30 ms, where the ear fuses the two into one
 *   onset, so the piano's staccato chords keep a single, clean attack.
 */
export const GRAIN_SECONDS = 0.05;

/**
 * Smallest read delay (samples). The four-point interpolation reads two samples past the read
 * position, and those must already be written.
 */
const MIN_DELAY_SAMPLES = 4;

/**
 * Span of candidate delays a restarting grain searches (s). It covers one period of any note
 * from 83 Hz up, so the grain can always be placed in phase with the other one.
 */
const ALIGNMENT_RANGE_SECONDS = 0.012;

/** Length of the audio compared at each candidate delay (s): a few periods of a mid-range note. */
const ALIGNMENT_WINDOW_SECONDS = 0.008;

/**
 * The correlation reads every second sample. Phase alignment is decided by the low and middle
 * partials, which this rate still resolves (up to a quarter of the sample rate), and it halves
 * the cost of the search.
 */
const ALIGNMENT_STRIDE = 2;

/**
 * Time constant (s) of the one-pole smoothing of the pitch. A knob drag reports a new value
 * about every 16 ms; a 20 ms time constant joins those steps into a continuous glide, with no
 * zipper modulation, and still reaches 95% of a new value within 60 ms.
 */
export const PITCH_SMOOTHING_SECONDS = 0.02;

/**
 * Length (s) of the raised-cosine crossfade between the dry input and the grains. Shorter than
 * the grain crossfade, so the comb filtering of mixing a signal with its slightly delayed copy
 * passes in a blink, and long enough to stay free of clicks.
 */
export const BYPASS_FADE_SECONDS = 0.025;

/**
 * The smoothed pitch counts as back at 0 once it is this close (semitones): a ratio within
 * 0.03% of 1, a detuning nobody hears, so handing over to the dry input changes nothing audible.
 */
const BYPASS_SETTLED_SEMITONES = 0.005;

/** Requested shifts smaller than this (semitones) count as no shift. */
const ZERO_SHIFT_SEMITONES = 1e-6;

/** Natural logarithm of the ratio of one semitone: `ratio = exp(semitones · SEMITONE_LN)`. */
const SEMITONE_LN = Math.LN2 / 12;

/** Keeps the normalised correlation finite when a candidate is silent. */
const CORRELATION_EPSILON = 1e-12;

export interface PitchShifterOptions {
  /** Sample rate (Hz) of the audio to process. */
  readonly sampleRate: number;
  /** Most channels a block can carry; more are output as silence. Defaults to 2. */
  readonly maxChannels?: number;
}

/**
 * Shifts the pitch of a stream of audio blocks by a number of semitones, without changing its
 * duration. Feed it consecutive blocks; see the module documentation for the method.
 */
export class PitchShifter {
  readonly sampleRate: number;
  /** Grain length (samples), even so that the second grain sits exactly half a grain later. */
  readonly grainLength: number;

  private readonly halfGrain: number;
  private readonly alignmentRange: number;
  private readonly alignmentWindow: number;
  private readonly maxDelay: number;
  private readonly smoothing: number;
  private readonly fadeStep: number;

  /** One history buffer per channel, and the sum of the channels for the correlation search. */
  private readonly history: Float32Array[];
  private readonly mixHistory: Float32Array;
  private readonly mask: number;
  /** Hann window over one grain, `sin²(π·a/L)`. */
  private readonly window: Float32Array;

  /** Index of the most recently written sample. */
  private writeIndex = 0;
  /** Age (samples) of grain A; grain B is half a grain older or younger. */
  private age = 0;
  /** Read delays (samples, fractional) of grains A and B. */
  private delayA = MIN_DELAY_SAMPLES;
  private delayB = MIN_DELAY_SAMPLES;
  /** Smoothed pitch (semitones) the grains currently play. */
  private semitones = 0;
  /** Crossfade position from the dry input (0) to the grains (1). */
  private wetMix = 0;
  /** Whether the grains run; false while fully bypassed. */
  private grainsRunning = false;

  constructor({ sampleRate, maxChannels = 2 }: PitchShifterOptions) {
    if (!(sampleRate > 0) || !Number.isFinite(sampleRate)) throw new RangeError(`Invalid sample rate: ${sampleRate}`);
    if (!Number.isInteger(maxChannels) || maxChannels < 1) throw new RangeError(`Invalid channel count: ${maxChannels}`);
    this.sampleRate = sampleRate;
    this.halfGrain = Math.max(1, Math.round((GRAIN_SECONDS * sampleRate) / 2));
    this.grainLength = 2 * this.halfGrain;
    this.alignmentRange = Math.max(1, Math.round(ALIGNMENT_RANGE_SECONDS * sampleRate));
    this.alignmentWindow = Math.max(ALIGNMENT_STRIDE, Math.round(ALIGNMENT_WINDOW_SECONDS * sampleRate));
    this.smoothing = 1 - Math.exp(-1 / (PITCH_SMOOTHING_SECONDS * sampleRate));
    this.fadeStep = 1 / Math.max(1, Math.round(BYPASS_FADE_SECONDS * sampleRate));

    // The deepest read: a grain started an octave up (delay MIN + L + search range) whose pitch
    // then drops an octave mid-grain, growing its delay by up to half a grain more.
    this.maxDelay = MIN_DELAY_SAMPLES + this.grainLength + this.halfGrain + this.alignmentRange;
    // The correlation reads a window behind the deepest delay, and the interpolation one sample.
    const size = nextPowerOfTwo(this.maxDelay + this.alignmentWindow + 4);
    this.mask = size - 1;
    this.history = Array.from({ length: maxChannels }, () => new Float32Array(size));
    this.mixHistory = new Float32Array(size);

    this.window = new Float32Array(this.grainLength);
    for (let age = 0; age < this.grainLength; age++) {
      const s = Math.sin((Math.PI * age) / this.grainLength);
      this.window[age] = s * s;
    }
  }

  /** True while the output is the dry input, untouched and without delay. */
  get isBypassed(): boolean {
    return !this.grainsRunning;
  }

  /**
   * Processes one block. `inputs` and `outputs` hold one array per channel, all as long as
   * `outputs[0]`. A mono input feeds every output channel; a missing input is silence.
   * `semitones` is the requested shift, clamped to ±{@link MAX_SHIFT_SEMITONES}; the shifter
   * glides to it with a {@link PITCH_SMOOTHING_SECONDS} time constant.
   */
  process(inputs: readonly Float32Array[], outputs: readonly Float32Array[], semitones: number): void {
    if (outputs.length === 0) return;
    const frames = outputs[0].length;
    const channels = Math.min(outputs.length, this.history.length);
    for (let c = channels; c < outputs.length; c++) outputs[c].fill(0);

    const target = clampShift(semitones);
    const shifting = target !== 0 || Math.abs(this.semitones) >= BYPASS_SETTLED_SEMITONES;
    if (shifting && !this.grainsRunning) this.startGrains();

    if (this.grainsRunning) {
      this.processGrains(inputs, outputs, channels, frames, target, shifting ? 1 : 0);
    } else {
      this.processDry(inputs, outputs, channels, frames);
    }
  }

  /** Clears the history and returns to an unshifted, bypassed state. */
  reset(): void {
    for (const channel of this.history) channel.fill(0);
    this.mixHistory.fill(0);
    this.writeIndex = 0;
    this.semitones = 0;
    this.wetMix = 0;
    this.grainsRunning = false;
  }

  /** Bypass: copies the input and keeps the history filling. */
  private processDry(inputs: readonly Float32Array[], outputs: readonly Float32Array[], channels: number, frames: number): void {
    for (let i = 0; i < frames; i++) {
      const w = this.write(inputs, channels, i);
      for (let c = 0; c < channels; c++) outputs[c][i] = this.history[c][w];
    }
  }

  private processGrains(
    inputs: readonly Float32Array[],
    outputs: readonly Float32Array[],
    channels: number,
    frames: number,
    target: number,
    mixTarget: number,
  ): void {
    const { history, window, mask, halfGrain, grainLength, smoothing } = this;
    const maxDelay = this.maxDelay;

    for (let i = 0; i < frames; i++) {
      const w = this.write(inputs, channels, i);

      this.semitones += smoothing * (target - this.semitones);
      const ratio = Math.exp(this.semitones * SEMITONE_LN);

      // A grain restarts where its window is 0, aligned with the other grain at full gain.
      if (this.age === 0) this.delayA = this.alignedDelay(this.delayB, ratio);
      else if (this.age === halfGrain) this.delayB = this.alignedDelay(this.delayA, ratio);

      const gainA = window[this.age];
      const gainB = 1 - gainA;

      const positionA = w - this.delayA;
      const indexA = Math.floor(positionA);
      const fractionA = positionA - indexA;
      const positionB = w - this.delayB;
      const indexB = Math.floor(positionB);
      const fractionB = positionB - indexB;

      // Dry and wet gains of the bypass crossfade (raised cosine, summing to 1).
      let wetGain = 1;
      if (this.wetMix !== 1 || mixTarget !== 1) {
        this.wetMix = mixTarget > this.wetMix ? Math.min(1, this.wetMix + this.fadeStep) : Math.max(0, this.wetMix - this.fadeStep);
        wetGain = 0.5 - 0.5 * Math.cos(Math.PI * this.wetMix);
      }
      const dryGain = 1 - wetGain;

      for (let c = 0; c < channels; c++) {
        const buffer = history[c];
        const wet = gainA * interpolate(buffer, mask, indexA, fractionA) + gainB * interpolate(buffer, mask, indexB, fractionB);
        outputs[c][i] = dryGain * buffer[w] + wetGain * wet;
      }

      // Both read heads travel at `ratio` input samples per output sample.
      const slope = 1 - ratio;
      this.delayA = clamp(this.delayA + slope, MIN_DELAY_SAMPLES, maxDelay);
      this.delayB = clamp(this.delayB + slope, MIN_DELAY_SAMPLES, maxDelay);
      this.age = this.age + 1 === grainLength ? 0 : this.age + 1;
    }

    if (mixTarget === 0 && this.wetMix === 0) {
      this.grainsRunning = false;
      this.semitones = 0;
    }
  }

  /**
   * Restarts the grains from a fade-in: grain A at full gain reads the newest audio, grain B
   * restarts from it at once, so the first wet output equals the dry input delayed by
   * {@link MIN_DELAY_SAMPLES}.
   */
  private startGrains(): void {
    this.grainsRunning = true;
    this.wetMix = 0;
    this.age = this.halfGrain;
    this.delayA = MIN_DELAY_SAMPLES;
    this.delayB = MIN_DELAY_SAMPLES;
  }

  /**
   * Delay (samples) for a grain restarting now, next to a grain at full gain reading at
   * `otherDelay`.
   *
   * The new grain's delay changes by `(1 - ratio)·L` over its life, so it starts at least
   * `max(0, ratio - 1)·L` above the minimum, where an upward shift still ends inside the
   * buffer. Within {@link ALIGNMENT_RANGE_SECONDS} above that, it takes the delay whose recent
   * audio correlates best with the audio at `otherDelay`, compared on the channel mix. The
   * candidates differ from `otherDelay` by whole samples, so both grains read with the same
   * fractional offset and the comparison is exact. Ties go to the shortest delay.
   */
  private alignedDelay(otherDelay: number, ratio: number): number {
    const base = MIN_DELAY_SAMPLES + Math.max(0, ratio - 1) * this.grainLength;
    const firstLag = Math.ceil(base - otherDelay);
    const lastLag = Math.floor(base + this.alignmentRange - otherDelay);
    if (lastLag < firstLag) return base;

    const { mixHistory, mask, alignmentWindow } = this;
    const reference = this.writeIndex - Math.round(otherDelay);
    let bestLag = firstLag;
    let bestScore = Number.NEGATIVE_INFINITY;
    for (let lag = firstLag; lag <= lastLag; lag++) {
      const candidate = reference - lag;
      let dot = 0;
      let energy = 0;
      for (let j = 0; j < alignmentWindow; j += ALIGNMENT_STRIDE) {
        const b = mixHistory[(candidate - j) & mask];
        dot += mixHistory[(reference - j) & mask] * b;
        energy += b * b;
      }
      const score = dot / Math.sqrt(energy + CORRELATION_EPSILON);
      if (score > bestScore) {
        bestScore = score;
        bestLag = lag;
      }
    }
    return clamp(otherDelay + bestLag, MIN_DELAY_SAMPLES, this.maxDelay);
  }

  /** Writes frame `i` of every channel to the history; returns the index written. */
  private write(inputs: readonly Float32Array[], channels: number, i: number): number {
    const w = (this.writeIndex + 1) & this.mask;
    this.writeIndex = w;
    const sources = inputs.length;
    let mix = 0;
    for (let c = 0; c < channels; c++) {
      let sample = 0;
      if (sources > 0) {
        const source = inputs[c < sources ? c : sources - 1];
        if (i < source.length) sample = source[i];
        // NaN and ±Infinity would stay in the history for a whole buffer length.
        if (sample - sample !== 0) sample = 0;
      }
      this.history[c][w] = sample;
      mix += sample;
    }
    this.mixHistory[w] = mix;
    return w;
  }
}

/**
 * Four-point cubic Hermite (Catmull-Rom) interpolation between `buffer[index]` and
 * `buffer[index + 1]`, `fraction` of the way. Continuous in value and slope, so a moving read
 * head adds less high-frequency noise than with linear interpolation, at the cost of two more
 * reads. `index` may be negative or past the end: it wraps with `mask`.
 */
function interpolate(buffer: Float32Array, mask: number, index: number, fraction: number): number {
  const x0 = buffer[(index - 1) & mask];
  const x1 = buffer[index & mask];
  const x2 = buffer[(index + 1) & mask];
  const x3 = buffer[(index + 2) & mask];
  const t = fraction;
  return x1 + 0.5 * t * (x2 - x0 + t * (2 * x0 - 5 * x1 + 4 * x2 - x3 + t * (3 * (x1 - x2) + x3 - x0)));
}

/** `semitones` within ±MAX_SHIFT_SEMITONES; non-finite and negligible values read as 0. */
function clampShift(semitones: number): number {
  if (!Number.isFinite(semitones) || Math.abs(semitones) < ZERO_SHIFT_SEMITONES) return 0;
  return clamp(semitones, -MAX_SHIFT_SEMITONES, MAX_SHIFT_SEMITONES);
}

function clamp(value: number, min: number, max: number): number {
  return value < min ? min : value > max ? max : value;
}

function nextPowerOfTwo(value: number): number {
  let size = 1;
  while (size < value) size *= 2;
  return size;
}
