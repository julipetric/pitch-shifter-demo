import { Difficulty, DifficultyId, difficultyById } from './difficulty';

/**
 * Rules of Pitch Match: the rounds, the scoring and the wording of a result. Free of Angular
 * and of Web Audio, so every rule can be tested on its own.
 *
 * Pitches are MIDI note numbers (69 is A4, 440 Hz; one unit is one equal-tempered semitone,
 * 100 cents). On the tempered levels targets and guesses are whole numbers, the notes of the
 * keyboard, and an error counts in semitones. On the continuous level targets lie anywhere in
 * their range, so neither a note name nor a whole-semitone offset gives one away, and an
 * error counts in cents.
 */

export const ROUND_COUNT = 5;

/** Targets lie between A3 (220 Hz) and A4 (440 Hz), comfortable to hum along with. */
export const TARGET_LOW_MIDI = 57;
export const TARGET_HIGH_MIDI = 69;

/** The player's note starts this many semitones, whole ones, above or below the target. */
export const START_OFFSET_MIN = 3;
export const START_OFFSET_MAX = 9;

/** The knob turns the player's note this far, in semitones, either way from where it starts. */
export const KNOB_RANGE = 12;

/** Targets of one game keep at least this distance, in semitones, from each other: two apart on the notes. */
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
 * The rounds of one game. Each target is drawn uniformly from the pitches of the target range
 * that lie at least MIN_TARGET_SPACING from every earlier target, so no two rounds sound
 * alike: any pitch for a continuous level, a note for a tempered one. Each start lies
 * START_OFFSET_MIN to START_OFFSET_MAX semitones above or below its target, the direction
 * chosen at random; on a tempered level the distance is a whole number of semitones, so the
 * target is on the knob's grid.
 */
export function createRounds(random: Random, difficulty: Difficulty, count = ROUND_COUNT): Round[] {
  const tempered = difficulty.targetKind === 'tempered';
  const rounds: Round[] = [];
  for (let i = 0; i < count; i++) {
    const taken = rounds.map((round) => round.targetMidi);
    const targetMidi = tempered ? drawNote(random, taken) : drawTarget(random, taken);
    const magnitude = tempered
      ? START_OFFSET_MIN + Math.floor(random() * (START_OFFSET_MAX - START_OFFSET_MIN + 1))
      : START_OFFSET_MIN + random() * (START_OFFSET_MAX - START_OFFSET_MIN);
    const startOffset = random() < 0.5 ? -magnitude : magnitude;
    rounds.push({ targetMidi, startOffset });
  }
  return rounds;
}

/**
 * A note of the target range, uniform over those clear of `taken`. The range holds seven
 * notes at the spacing; a game longer than that draws from all of its notes once none is clear.
 */
function drawNote(random: Random, taken: readonly number[]): number {
  const notes = Array.from({ length: TARGET_HIGH_MIDI - TARGET_LOW_MIDI + 1 }, (_, i) => TARGET_LOW_MIDI + i);
  const clear = notes.filter((note) => taken.every((other) => Math.abs(note - other) >= MIN_TARGET_SPACING));
  const pool = clear.length > 0 ? clear : notes;
  return pool[Math.floor(random() * pool.length)];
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

// ---- Scoring ---------------------------------------------------------------------------

/** Ratings of a round. `great` and `good` belong to cents scoring, `close` to semitone scoring. */
export type Tier = 'perfect' | 'great' | 'good' | 'close' | 'off';

const TIER_LABELS: Record<Tier, string> = {
  perfect: 'Perfect',
  great: 'Great',
  good: 'Good',
  close: 'Close',
  off: 'Off',
};

interface CentsRule {
  readonly tier: Tier;
  /** Largest error, in whole cents, the tier accepts. */
  readonly maxCents: number;
  readonly bonus: number;
}

/**
 * Tiers of the continuous level, from the tightest down. A trained ear tells about 5 cents
 * apart; 30 cents is still heard as the same note, slightly out of tune.
 */
const CENTS_RULES: readonly CentsRule[] = [
  { tier: 'perfect', maxCents: 5, bonus: 50 },
  { tier: 'great', maxCents: 15, bonus: 25 },
  { tier: 'good', maxCents: 30, bonus: 10 },
  { tier: 'off', maxCents: Number.POSITIVE_INFINITY, bonus: 0 },
];

/** Points of a round with no error: 100 for accuracy and the Perfect bonus. */
export const MAX_ROUND_POINTS = 100 + CENTS_RULES[0].bonus;

interface SemitoneRule {
  readonly tier: Tier;
  /** Largest error, in whole semitones, the tier accepts. */
  readonly maxSemitones: number;
  readonly points: number;
}

/**
 * Tiers of the tempered levels. The knob rests on notes, so the error is a whole number of
 * semitones: the right note takes the points of a Perfect cents round, a neighbouring note
 * takes a third of them and anything further out scores nothing.
 */
const SEMITONE_RULES: readonly SemitoneRule[] = [
  { tier: 'perfect', maxSemitones: 0, points: MAX_ROUND_POINTS },
  { tier: 'close', maxSemitones: 1, points: 50 },
  { tier: 'off', maxSemitones: Number.POSITIVE_INFINITY, points: 0 },
];

/** Signed error in whole cents, positive when the guess is sharp (above the target). */
export function centsOff(targetMidi: number, guess: number): number {
  const cents = Math.round((guess - targetMidi) * 100);
  return cents === 0 ? 0 : cents;
}

/** Signed error in whole semitones, positive when the guess is sharp. */
export function semitonesOff(targetMidi: number, guess: number): number {
  const semitones = Math.round(guess - targetMidi);
  return semitones === 0 ? 0 : semitones;
}

export function rateCents(cents: number): Tier {
  return centsRuleFor(cents).tier;
}

export function rateSemitones(semitones: number): Tier {
  return semitoneRuleFor(semitones).tier;
}

export function tierLabel(tier: Tier): string {
  return TIER_LABELS[tier];
}

/**
 * Points for an error in cents: one point per cent short of a semitone (100 for a perfect
 * match, 0 from a semitone off) plus the bonus of the tier. The bonus rewards the last few
 * cents, which take the most care to find, more than the linear part alone would.
 */
export function scoreCents(cents: number): number {
  const error = Math.abs(Math.round(cents));
  return Math.max(0, 100 - error) + centsRuleFor(error).bonus;
}

/** Points for an error in semitones: see SEMITONE_RULES. */
export function scoreSemitones(semitones: number): number {
  return semitoneRuleFor(semitones).points;
}

function centsRuleFor(cents: number): CentsRule {
  const error = Math.abs(Math.round(cents));
  return CENTS_RULES.find((rule) => error <= rule.maxCents) ?? CENTS_RULES[CENTS_RULES.length - 1];
}

function semitoneRuleFor(semitones: number): SemitoneRule {
  const error = Math.abs(Math.round(semitones));
  return SEMITONE_RULES.find((rule) => error <= rule.maxSemitones) ?? SEMITONE_RULES[SEMITONE_RULES.length - 1];
}

export interface RoundResult {
  readonly round: Round;
  /** Level the round was played on, which decides how its error is measured and worded. */
  readonly difficulty: DifficultyId;
  /** Pitch the player locked in. */
  readonly guessMidi: number;
  /** Signed error in whole cents; positive is sharp. A multiple of 100 on the tempered levels. */
  readonly cents: number;
  readonly tier: Tier;
  readonly points: number;
}

/** Judges a locked-in guess: in semitones on a tempered level, in cents on a continuous one. */
export function judgeRound(round: Round, guess: number, difficulty: Difficulty): RoundResult {
  if (difficulty.targetKind === 'tempered') {
    const semitones = semitonesOff(round.targetMidi, guess);
    const cents = semitones * 100;
    return {
      round,
      difficulty: difficulty.id,
      guessMidi: guess,
      cents,
      tier: rateSemitones(semitones),
      points: scoreSemitones(semitones),
    };
  }
  const cents = centsOff(round.targetMidi, guess);
  return { round, difficulty: difficulty.id, guessMidi: guess, cents, tier: rateCents(cents), points: scoreCents(cents) };
}

// ---- Wording ---------------------------------------------------------------------------

/** Whether a result was measured in semitones. */
function isSemitoneResult(result: RoundResult): boolean {
  return difficultyById(result.difficulty).targetKind === 'tempered';
}

/** Error of a result as shown: "12 ¢ sharp", "Dead on", or on the notes "1 semitone sharp", "On the note". */
export function formatError(result: RoundResult): string {
  if (!isSemitoneResult(result)) return formatCents(result.cents);
  const semitones = result.cents / 100;
  if (semitones === 0) return 'On the note';
  return describeSemitones(semitones);
}

/** Error of a result in the little room of a bar label: "12 ¢ sharp", "On note", "2 st flat". */
export function formatErrorShort(result: RoundResult): string {
  if (!isSemitoneResult(result)) return formatCents(result.cents);
  const semitones = result.cents / 100;
  if (semitones === 0) return 'On note';
  return `${Math.abs(semitones)} st ${semitones > 0 ? 'sharp' : 'flat'}`;
}

/** Error of a result as spoken: "12 cents sharp", "dead on", "on the note", "2 semitones flat". */
export function describeError(result: RoundResult): string {
  if (!isSemitoneResult(result)) return describeCents(result.cents);
  const semitones = result.cents / 100;
  return semitones === 0 ? 'on the note' : describeSemitones(semitones);
}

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

/** A non-zero error in semitones in words: "1 semitone sharp", "2 semitones flat". */
function describeSemitones(semitones: number): string {
  const size = Math.abs(semitones);
  return `${size} ${size === 1 ? 'semitone' : 'semitones'} ${semitones > 0 ? 'sharp' : 'flat'}`;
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
