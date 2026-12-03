/**
 * Rules of Pitch Match: the rounds, the scoring and the wording of a result. Free of Angular
 * and of Web Audio, so every rule can be tested on its own.
 *
 * Pitches are MIDI note numbers with a fractional part (69 is A4, 440 Hz; one unit is one
 * equal-tempered semitone, 100 cents). Targets lie anywhere in their range, not only on the
 * notes of the keyboard, so neither a note name nor a whole-semitone offset gives one away.
 */

export const ROUND_COUNT = 5;

/** Targets lie between A3 (220 Hz) and A4 (440 Hz), comfortable to hum along with. */
export const TARGET_LOW_MIDI = 57;
export const TARGET_HIGH_MIDI = 69;

/** The player's note starts this many semitones above or below the target. */
export const START_OFFSET_MIN = 3;
export const START_OFFSET_MAX = 9;

/** The knob turns the player's note this far, in semitones, either way from where it starts. */
export const KNOB_RANGE = 12;
/** Knob resolution, in semitones: 5 cents, so the best reachable error is 2.5 cents. */
export const KNOB_STEP = 0.05;

/** Targets of one game keep at least this distance, in semitones, from each other. */
export const MIN_TARGET_SPACING = 1.5;
/** A uniform random number in [0, 1). */
export type Random = () => number;

/**
 * A seeded generator (mulberry32): the same seed always gives the same sequence, which makes
 * a game reproducible in tests. Fast and well distributed, not cryptographic.
 */
export function seededRandom(seed: number): Random {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export interface Round {
  /** Pitch of the target note. */
  readonly targetMidi: number;
  /** Where the player's note starts, in semitones from the target. */
  readonly startOffset: number;
}

/**
 * The rounds of one game. Each target is drawn uniformly from the part of the target range
 * that lies at least MIN_TARGET_SPACING from every earlier target, so no two rounds sound
 * alike. Each start lies START_OFFSET_MIN to START_OFFSET_MAX semitones above or below its
 * target, the direction chosen at random.
 */
export function createRounds(random: Random, count = ROUND_COUNT): Round[] {
  const rounds: Round[] = [];
  for (let i = 0; i < count; i++) {
    const targetMidi = drawTarget(random, rounds.map((round) => round.targetMidi));
    const magnitude = START_OFFSET_MIN + random() * (START_OFFSET_MAX - START_OFFSET_MIN);
    const startOffset = random() < 0.5 ? -magnitude : magnitude;
    rounds.push({ targetMidi, startOffset });
  }
  return rounds;
}

/**
 * A pitch in the target range, uniform over the stretches clear of `taken`. Four earlier
 * targets block the whole range only when they sit exactly edge to edge; the whole range is
 * drawn from then.
 */
function drawTarget(random: Random, taken: readonly number[]): number {
  const free = freeStretches(taken);
  const total = free.reduce((sum, [from, to]) => sum + (to - from), 0);
  if (!(total > 0)) return TARGET_LOW_MIDI + random() * (TARGET_HIGH_MIDI - TARGET_LOW_MIDI);
  let position = random() * total;
  for (const [from, to] of free) {
    if (position < to - from) return from + position;
    position -= to - from;
  }
  const [, last] = free[free.length - 1];
  return last;
}

/** The parts of the target range at least MIN_TARGET_SPACING from every pitch in `taken`. */
function freeStretches(taken: readonly number[]): [number, number][] {
  const blocked = taken
    .map((midi): [number, number] => [midi - MIN_TARGET_SPACING, midi + MIN_TARGET_SPACING])
    .sort((a, b) => a[0] - b[0]);
  const free: [number, number][] = [];
  let cursor = TARGET_LOW_MIDI;
  for (const [from, to] of blocked) {
    if (from > cursor) free.push([cursor, Math.min(from, TARGET_HIGH_MIDI)]);
    cursor = Math.max(cursor, to);
    if (cursor >= TARGET_HIGH_MIDI) break;
  }
  if (cursor < TARGET_HIGH_MIDI) free.push([cursor, TARGET_HIGH_MIDI]);
  return free.filter(([from, to]) => to > from);
}

/** Pitch of the player's note for a knob value (semitones from the round's start). */
export function guessMidi(round: Round, knobValue: number): number {
  return round.targetMidi + round.startOffset + knobValue;
}

export function midiToHz(midi: number): number {
  return 440 * Math.pow(2, (midi - 69) / 12);
}

// ---- Scoring ---------------------------------------------------------------------------

export type Tier = 'perfect' | 'great' | 'good' | 'off';

interface TierRule {
  readonly tier: Tier;
  /** Largest error, in whole cents, the tier accepts. */
  readonly maxCents: number;
  readonly bonus: number;
  readonly label: string;
}

/**
 * Tiers from the tightest down. A trained ear tells about 5 cents apart; 30 cents is still
 * heard as the same note, slightly out of tune.
 */
const TIER_RULES: readonly TierRule[] = [
  { tier: 'perfect', maxCents: 5, bonus: 50, label: 'Perfect' },
  { tier: 'great', maxCents: 15, bonus: 25, label: 'Great' },
  { tier: 'good', maxCents: 30, bonus: 10, label: 'Good' },
  { tier: 'off', maxCents: Number.POSITIVE_INFINITY, bonus: 0, label: 'Off' },
];

/** Points of a round with no error: 100 for accuracy and the Perfect bonus. */
export const MAX_ROUND_POINTS = 100 + TIER_RULES[0].bonus;

/** Signed error in whole cents, positive when the guess is sharp (above the target). */
export function centsOff(targetMidi: number, guess: number): number {
  const cents = Math.round((guess - targetMidi) * 100);
  return cents === 0 ? 0 : cents;
}

export function rateCents(cents: number): Tier {
  return ruleFor(cents).tier;
}

export function tierLabel(tier: Tier): string {
  return TIER_RULES.find((rule) => rule.tier === tier)?.label ?? '';
}

/**
 * Points for an error in cents: one point per cent short of a semitone (100 for a perfect
 * match, 0 from a semitone off) plus the bonus of the tier. The bonus rewards the last few
 * cents, which take the most care to find, more than the linear part alone would.
 */
export function scoreCents(cents: number): number {
  const error = Math.abs(Math.round(cents));
  return Math.max(0, 100 - error) + ruleFor(error).bonus;
}

function ruleFor(cents: number): TierRule {
  const error = Math.abs(Math.round(cents));
  return TIER_RULES.find((rule) => error <= rule.maxCents) ?? TIER_RULES[TIER_RULES.length - 1];
}

export interface RoundResult {
  readonly round: Round;
  /** Pitch the player locked in. */
  readonly guessMidi: number;
  /** Signed error in whole cents; positive is sharp. */
  readonly cents: number;
  readonly tier: Tier;
  readonly points: number;
}

export function judgeRound(round: Round, guess: number): RoundResult {
  const cents = centsOff(round.targetMidi, guess);
  return { round, guessMidi: guess, cents, tier: rateCents(cents), points: scoreCents(cents) };
}

// ---- Wording ---------------------------------------------------------------------------

/** Error as shown: "12 ¢ sharp", "7 ¢ flat", "Dead on". */
export function formatCents(cents: number): string {
  if (cents === 0) return 'Dead on';
  return `${Math.abs(cents)} ¢ ${cents > 0 ? 'sharp' : 'flat'}`;
}

/** Error as spoken: "12 cents sharp", "1 cent flat", "dead on". */
export function describeCents(cents: number): string {
  if (cents === 0) return 'dead on';
  const size = Math.abs(cents);
  return `${size} ${size === 1 ? 'cent' : 'cents'} ${cents > 0 ? 'sharp' : 'flat'}`;
}

/** Frequency readout: "246.9 Hz". */
export function formatHz(hz: number): string {
  return `${hz.toFixed(1)} Hz`;
}

/** Headline of a final score out of ROUND_COUNT × MAX_ROUND_POINTS. */
export function verdict(total: number, rounds = ROUND_COUNT): string {
  const share = total / (rounds * MAX_ROUND_POINTS);
  if (share >= 0.85) return 'Golden ear';
  if (share >= 0.65) return 'Sharp ear';
  if (share >= 0.4) return 'Good ear';
  return 'Keep listening';
}

// ---- Colour ----------------------------------------------------------------------------

/** Pitches mapped onto the ends of the spectral scale in the game. */
const COLOUR_LOW_MIDI = 50;
const COLOUR_HIGH_MIDI = 76;

/**
 * Position (0 to 1) of a pitch on the spectral scale in the game. The notes of the game span
 * about two octaves, and those two octaves take the whole scale, so a few semitones already
 * change the colour visibly. Higher is brighter, as everywhere in the app.
 */
export function notePosition(midi: number): number {
  if (!Number.isFinite(midi)) return 0.5;
  return Math.min(1, Math.max(0, (midi - COLOUR_LOW_MIDI) / (COLOUR_HIGH_MIDI - COLOUR_LOW_MIDI)));
}
