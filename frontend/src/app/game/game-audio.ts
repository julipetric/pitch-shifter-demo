import { Tier } from './pitch-match';

/**
 * Sound of Pitch Match, synthesised with Web Audio: the target note, the player's note and
 * the feedback after each round. Every sound is built from nodes on demand and stops itself,
 * so nothing keeps running between rounds.
 *
 * Both notes share one voice: a fundamental with a few soft harmonics, through a gentle
 * lowpass, under an envelope with a soft attack and release. It sounds like a mellow organ
 * pipe, which is easy to hum along with, and its steady harmonics make the beating between
 * two nearly equal notes clear: as the player's note nears the target the two notes throb
 * slower and slower, and the throbbing stops when they match.
 */

/** Amplitudes of harmonics 1 to 7 of the voice; harmonic 0 (DC) is silent. */
const VOICE_HARMONICS = [0, 1, 0.42, 0.22, 0.12, 0.06, 0.035, 0.02];

const VOICE_ATTACK_S = 0.06;
/** Time constant of the release; the voice is inaudible after about five of them. */
const VOICE_RELEASE_TAU_S = 0.07;
/**
 * Time constant of the glide to a new pitch of the player's note. Short enough to follow the
 * knob closely, long enough that discrete knob steps never sound as clicks or a staircase.
 */
const GLIDE_TAU_S = 0.015;

const TARGET_LEVEL = 0.22;
const PLAYER_LEVEL = 0.17;
/** The target is a touch brighter than the player's note, so the two can be told apart. */
const TARGET_CUTOFF_HZ = 2600;
const PLAYER_CUTOFF_HZ = 1800;

/** A tap on "Hear target" still plays the target this long. */
export const MIN_TARGET_SECONDS = 0.9;

/** Chime intervals above the base note (frequency ratios: root, major third, fifth, octave). */
const CHIMES: Record<Exclude<Tier, 'off'>, readonly number[]> = {
  perfect: [1, 5 / 4, 3 / 2, 2],
  great: [1, 5 / 4, 3 / 2],
  good: [1, 3 / 2],
  close: [1, 3 / 2],
};
const CHIME_SPACING_S = 0.075;
const CHIME_DECAY_S = 0.9;

/** The detent click of a stepped knob: a short, high, quiet tick. */
const DETENT_HZ = 2200;
const DETENT_LEVEL = 0.05;
const DETENT_DECAY_S = 0.012;

interface Voice {
  readonly oscillator: OscillatorNode;
  readonly envelope: GainNode;
  readonly level: number;
  readonly startedAt: number;
}

export class GameAudio {
  private readonly output: GainNode;
  private readonly wave: PeriodicWave;
  private player: Voice | null = null;
  private target: Voice | null = null;

  constructor(private readonly context: BaseAudioContext) {
    const real = new Float32Array(VOICE_HARMONICS.length);
    const imag = Float32Array.from(VOICE_HARMONICS);
    this.wave = context.createPeriodicWave(real, imag);
    // The compressor keeps the chime over two held notes from clipping.
    const limiter = new DynamicsCompressorNode(context, { threshold: -10, knee: 6, ratio: 8, attack: 0.003, release: 0.2 });
    this.output = new GainNode(context, { gain: 0.9 });
    this.output.connect(limiter).connect(context.destination);
  }

  /** Starts the player's note, or glides the sounding one to `hz`. */
  startPlayer(hz: number): void {
    if (this.player) {
      this.setPlayerHz(hz);
      return;
    }
    this.player = this.startVoice(hz, PLAYER_LEVEL, PLAYER_CUTOFF_HZ);
  }

  /** Glides the player's note to `hz`; call it on every knob change. */
  setPlayerHz(hz: number): void {
    this.player?.oscillator.frequency.setTargetAtTime(hz, this.context.currentTime, GLIDE_TAU_S);
  }

  stopPlayer(): void {
    if (this.player) this.release(this.player, this.context.currentTime);
    this.player = null;
  }

  /** Starts the target note; it holds until {@link stopTarget}. A target already held carries on. */
  startTarget(hz: number): void {
    if (this.target) return;
    this.target = this.startVoice(hz, TARGET_LEVEL, TARGET_CUTOFF_HZ);
  }

  /** Releases the target note, though not before it has sounded for MIN_TARGET_SECONDS. */
  stopTarget(): void {
    const target = this.target;
    if (!target) return;
    this.target = null;
    this.release(target, Math.max(this.context.currentTime, target.startedAt + MIN_TARGET_SECONDS));
  }

  /** Plays the target note for `seconds`. */
  playTarget(hz: number, seconds: number): void {
    this.stopTarget();
    const voice = this.startVoice(hz, TARGET_LEVEL, TARGET_CUTOFF_HZ);
    this.release(voice, voice.startedAt + seconds);
  }

  /**
   * The sound of a round's rating, pitched an octave above the target so it belongs to the
   * round: a rising bell arpeggio that grows with the rating, or a soft falling tone for a miss.
   */
  playFeedback(tier: Tier, targetHz: number): void {
    const base = targetHz * 2;
    if (tier === 'off') {
      this.playMiss(base / 2);
      return;
    }
    const level = tier === 'good' || tier === 'close' ? 0.1 : 0.14;
    CHIMES[tier].forEach((ratio, i) => this.playBell(base * ratio, this.context.currentTime + i * CHIME_SPACING_S, level));
  }

  /** A tick for the knob settling on a note: a sine burst that fades within a few milliseconds. */
  playDetent(): void {
    const context = this.context;
    const now = context.currentTime;
    const oscillator = new OscillatorNode(context, { frequency: DETENT_HZ });
    const envelope = new GainNode(context, { gain: 0 });
    oscillator.connect(envelope).connect(this.output);
    envelope.gain.setValueAtTime(DETENT_LEVEL, now);
    envelope.gain.setTargetAtTime(0, now, DETENT_DECAY_S / 3);
    oscillator.start(now);
    oscillator.stop(now + DETENT_DECAY_S * 4);
  }

  /** Silences everything at once and leaves the output disconnected. */
  dispose(): void {
    this.stopPlayer();
    const target = this.target;
    this.target = null;
    if (target) this.release(target, this.context.currentTime);
    const now = this.context.currentTime;
    this.output.gain.setTargetAtTime(0, now, 0.02);
    setTimeout(() => this.output.disconnect(), 200);
  }

  private startVoice(hz: number, level: number, cutoffHz: number): Voice {
    const context = this.context;
    const now = context.currentTime;
    const oscillator = new OscillatorNode(context, { frequency: hz });
    oscillator.setPeriodicWave(this.wave);
    const filter = new BiquadFilterNode(context, { type: 'lowpass', frequency: cutoffHz, Q: 0.6 });
    const envelope = new GainNode(context, { gain: 0 });
    oscillator.connect(filter).connect(envelope).connect(this.output);
    envelope.gain.setValueAtTime(0, now);
    envelope.gain.linearRampToValueAtTime(level, now + VOICE_ATTACK_S);
    oscillator.start(now);
    return { oscillator, envelope, level, startedAt: now };
  }

  /** Fades a voice out from `at` and stops its oscillator once it is inaudible. */
  private release(voice: Voice, at: number): void {
    const gain = voice.envelope.gain;
    gain.cancelScheduledValues(at);
    // Held from the level it has reached, so a release during the attack does not jump.
    gain.setValueAtTime(at >= voice.startedAt + VOICE_ATTACK_S ? voice.level : gain.value, at);
    gain.setTargetAtTime(0, at, VOICE_RELEASE_TAU_S);
    voice.oscillator.stop(at + VOICE_RELEASE_TAU_S * 8);
  }

  /** A short bell: a sine with a quieter inharmonic partial, struck and decaying. */
  private playBell(hz: number, at: number, level: number): void {
    const context = this.context;
    const envelope = new GainNode(context, { gain: 0 });
    envelope.connect(this.output);
    envelope.gain.setValueAtTime(0, at);
    envelope.gain.linearRampToValueAtTime(level, at + 0.005);
    envelope.gain.setTargetAtTime(0, at + 0.005, CHIME_DECAY_S / 5);
    const partials: readonly [number, number][] = [
      [1, 1],
      [2.76, 0.18],
    ];
    for (const [ratio, gain] of partials) {
      const oscillator = new OscillatorNode(context, { frequency: hz * ratio });
      oscillator.connect(new GainNode(context, { gain })).connect(envelope);
      oscillator.start(at);
      oscillator.stop(at + CHIME_DECAY_S * 1.5);
    }
  }

  /** A soft, falling triangle tone, muffled: a miss that does not scold. */
  private playMiss(hz: number): void {
    const context = this.context;
    const now = context.currentTime;
    const oscillator = new OscillatorNode(context, { type: 'triangle', frequency: hz });
    oscillator.frequency.setValueAtTime(hz, now);
    oscillator.frequency.exponentialRampToValueAtTime(hz * 0.75, now + 0.32);
    const filter = new BiquadFilterNode(context, { type: 'lowpass', frequency: 900, Q: 0.5 });
    const envelope = new GainNode(context, { gain: 0 });
    oscillator.connect(filter).connect(envelope).connect(this.output);
    envelope.gain.setValueAtTime(0, now);
    envelope.gain.linearRampToValueAtTime(0.16, now + 0.02);
    envelope.gain.setTargetAtTime(0, now + 0.12, 0.08);
    oscillator.start(now);
    oscillator.stop(now + 0.7);
  }
}
