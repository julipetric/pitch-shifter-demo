import { BYPASS_FADE_SECONDS, MAX_SHIFT_SEMITONES, PITCH_SMOOTHING_SECONDS, PitchShifter } from './pitch-shifter';
import { cents, largestStep, noise, peakFrequency, sine } from './testing/signal-analysis';

const SAMPLE_RATE = 48_000;
/** Frames per call, the Web Audio render quantum. */
const BLOCK = 128;
const A4 = 440;

/**
 * Time (s) after which a constant shift has fully taken over: the smoothing reaches the target
 * within a hundredth of a semitone after ln(24 / 0.01) ≈ 8 time constants, and a grain later
 * every grain has started at the final pitch.
 */
const SETTLE_SECONDS = 8 * PITCH_SMOOTHING_SECONDS + 0.05 + BYPASS_FADE_SECONDS;

/** The shift requested for the block starting at `frame`. */
type Schedule = (frame: number) => number;

/**
 * Runs `channels` through `shifter` in render quanta, as an AudioWorklet does, and returns the
 * output channels.
 */
function run(shifter: PitchShifter, channels: readonly Float32Array[], schedule: Schedule): Float32Array[] {
  const length = channels[0].length;
  const outputs = channels.map(() => new Float32Array(length));
  for (let frame = 0; frame + BLOCK <= length; frame += BLOCK) {
    shifter.process(
      channels.map((channel) => channel.subarray(frame, frame + BLOCK)),
      outputs.map((channel) => channel.subarray(frame, frame + BLOCK)),
      schedule(frame),
    );
  }
  return outputs;
}

const seconds = (value: number) => Math.round(value * SAMPLE_RATE);
const constant = (semitones: number): Schedule => () => semitones;

describe('PitchShifter', () => {
  let shifter: PitchShifter;

  beforeEach(() => {
    shifter = new PitchShifter({ sampleRate: SAMPLE_RATE });
  });

  describe('pitch accuracy', () => {
    // An octave either way, a fifth up, a fourth down, and a quarter tone off the grid.
    for (const semitones of [12, 7, 3.5, -5, -12]) {
      it(`moves a 440 Hz tone by ${semitones} semitones within 10 cents, on both channels`, () => {
        const length = seconds(SETTLE_SECONDS + 1.2);
        const left = sine(A4, SAMPLE_RATE, length, 0.5);
        const right = sine(A4, SAMPLE_RATE, length, 0.25);

        const [outLeft, outRight] = run(shifter, [left, right], constant(semitones));

        const expected = A4 * Math.pow(2, semitones / 12);
        const start = seconds(SETTLE_SECONDS);
        expect(Math.abs(cents(peakFrequency(outLeft, SAMPLE_RATE, start), expected))).toBeLessThan(10);
        expect(Math.abs(cents(peakFrequency(outRight, SAMPLE_RATE, start), expected))).toBeLessThan(10);
      });
    }

    it('keeps the level of a shifted tone', () => {
      const length = seconds(SETTLE_SECONDS + 0.5);
      const [output] = run(shifter, [sine(A4, SAMPLE_RATE, length, 0.5)], constant(7));

      const tail = output.subarray(seconds(SETTLE_SECONDS));
      const rms = Math.sqrt(tail.reduce((sum, x) => sum + x * x, 0) / tail.length);
      // Aligned grains add up in phase, so the tone keeps its RMS (0.5 / √2) within 1 dB.
      expect(20 * Math.log10(rms / (0.5 / Math.SQRT2))).toBeGreaterThan(-1);
      expect(20 * Math.log10(rms / (0.5 / Math.SQRT2))).toBeLessThan(1);
    });
  });

  describe('bypass', () => {
    it('outputs its input unchanged while no shift is asked for', () => {
      const input = noise(seconds(0.2));

      const [output] = run(shifter, [input], constant(0));

      expect(shifter.isBypassed).toBeTrue();
      expect(output).toEqual(input);
    });

    it('returns to the exact input once a shift is removed and the crossfade settles', () => {
      const shiftEnd = seconds(0.3);
      const input = noise(seconds(0.8));

      const [output] = run(shifter, [input], (frame) => (frame < shiftEnd ? 5 : 0));

      expect(shifter.isBypassed).toBeTrue();
      const settled = seconds(0.3 + SETTLE_SECONDS);
      expect(output.subarray(settled)).toEqual(input.subarray(settled));
      // The shift did play in between.
      expect(output.subarray(seconds(0.1), shiftEnd)).not.toEqual(input.subarray(seconds(0.1), shiftEnd));
    });

    it('feeds a mono input to every output channel', () => {
      const input = noise(BLOCK);
      const left = new Float32Array(BLOCK);
      const right = new Float32Array(BLOCK);

      shifter.process([input], [left, right], 0);

      expect(left).toEqual(input);
      expect(right).toEqual(input);
    });
  });

  describe('robustness', () => {
    it('stays finite and within the input peak for noise under random jumps of the shift', () => {
      const input = noise(seconds(2), 0.5, 1234);
      let state = 42;
      const random = () => ((state = (state * 1_103_515_245 + 12_345) % 2 ** 31) / 2 ** 31);

      const [output] = run(shifter, [input], () => (random() * 2 - 1) * MAX_SHIFT_SEMITONES);

      let peak = 0;
      for (const sample of output) {
        expect(Number.isFinite(sample)).toBeTrue();
        peak = Math.max(peak, Math.abs(sample));
      }
      // The grain gains sum to 1, so only the cubic interpolation's overshoot (at most 25% on a
      // worst-case sample pattern) can lift the output above the input's peak of 0.5.
      expect(peak).toBeLessThanOrEqual(0.5 * 1.25);
    });

    it('reads non-finite input samples and shift values as silence and no shift', () => {
      const input = sine(A4, SAMPLE_RATE, seconds(0.5));
      input[1000] = Number.NaN;
      input[5000] = Number.POSITIVE_INFINITY;
      const schedule = [Number.NaN, Number.POSITIVE_INFINITY, -1e9, 7];

      const [output] = run(shifter, [input], (frame) => schedule[(frame / BLOCK) % schedule.length]);

      expect(output.every((sample) => Number.isFinite(sample))).toBeTrue();
    });

    it('processes a block with no input channels as silence', () => {
      const output = new Float32Array(BLOCK).fill(1);

      expect(() => shifter.process([], [output], 7)).not.toThrow();
      expect(output.every((sample) => sample === 0)).toBeTrue();
    });
  });

  describe('parameter changes', () => {
    /**
     * A sine of amplitude A and frequency f moves at most 2·A·sin(π·f/fs) between samples. The
     * shifter reads its input at most twice as fast (an octave up), so a 440 Hz tone at 0.5
     * comes out at up to 880 Hz and moves at most 0.0576 per sample. The grain windows and the
     * bypass crossfade change their gains by under π/2400 per sample, which adds well under 1%.
     * A click is a discontinuity, a step far beyond that bound; 25% of margin separates the two.
     */
    const amplitude = 0.5;
    const maxStep = 2 * amplitude * Math.sin((Math.PI * 2 * A4) / SAMPLE_RATE) * 1.25;

    it('sweeps across the whole range back and forth with no click', () => {
      const period = seconds(0.25);
      // A triangle from -12 to +12 and back every 250 ms: a fast, continuous knob drag.
      const triangle: Schedule = (frame) => {
        const phase = (frame % period) / period;
        return MAX_SHIFT_SEMITONES * (phase < 0.5 ? 4 * phase - 1 : 3 - 4 * phase);
      };

      const [output] = run(shifter, [sine(A4, SAMPLE_RATE, seconds(2), amplitude)], triangle);

      expect(largestStep(output)).toBeLessThan(maxStep);
    });

    it('jumps between presets, through 0 and the bypass, with no click', () => {
      const values = [12, -12, 0, 7, -5, 0, 0, 0, 3.5, 12];
      const hold = seconds(0.06);

      const [output] = run(shifter, [sine(A4, SAMPLE_RATE, seconds(2), amplitude)], (frame) => values[Math.floor(frame / hold) % values.length]);

      expect(largestStep(output)).toBeLessThan(maxStep);
    });
  });

  it('processes stereo audio many times faster than real time', () => {
    const duration = 10;
    const length = seconds(duration);
    const left = noise(length, 0.5, 1);
    const right = noise(length, 0.5, 2);
    const outLeft = new Float32Array(BLOCK);
    const outRight = new Float32Array(BLOCK);
    const blocks: Float32Array[][] = [];
    for (let frame = 0; frame + BLOCK <= length; frame += BLOCK) {
      blocks.push([left.subarray(frame, frame + BLOCK), right.subarray(frame, frame + BLOCK)]);
    }
    const outputs = [outLeft, outRight];

    const started = performance.now();
    for (let b = 0; b < blocks.length; b++) shifter.process(blocks[b], outputs, b % 2000 < 1000 ? 7 : -5);
    const elapsedSeconds = (performance.now() - started) / 1000;

    const realTimeFactor = duration / elapsedSeconds;
    // A render quantum must finish well inside its 2.7 ms, next to everything else on the thread.
    expect(realTimeFactor).toBeGreaterThan(5);
  });
});
