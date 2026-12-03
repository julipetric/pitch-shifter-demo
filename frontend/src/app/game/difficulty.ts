/**
 * The difficulties of Pitch Match as data. Rules, session, sound and view all read the same
 * definitions, so what a level asks of the player is stated once. Free of Angular and of Web
 * Audio.
 */

export type DifficultyId = 'easy' | 'medium' | 'hard';

/**
 * Which pitches a target can take:
 * - `tempered`: a note of twelve-tone equal temperament (A4 = 440 Hz). The player's note
 *   moves in whole semitones too, so the target can be matched exactly.
 * - `continuous`: any frequency in the target range. The player's note moves in fine steps
 *   and is scored in cents.
 */
export type TargetKind = 'tempered' | 'continuous';

export interface Difficulty {
  readonly id: DifficultyId;
  readonly label: string;
  /** One line for the title screen: what the level asks and what it allows. */
  readonly description: string;
  readonly targetKind: TargetKind;
  /** Whether the target can be heard again after the round's first listen. */
  readonly canReplay: boolean;
  /** How long the target sounds at the start of a round. */
  readonly targetDurationMs: number;
  /** Knob resolution, in semitones. */
  readonly knobStep: number;
  /** Knob step of Page Up, Page Down and Shift with the wheel, in semitones. */
  readonly knobLargeStep: number;
  /** Pointer travel, in pixels, over the knob's whole range. */
  readonly knobTravelPx: number;
}

/** Knob resolution of the continuous targets: 5 cents, so the best reachable error is 2.5 cents. */
export const CONTINUOUS_KNOB_STEP = 0.05;

/** Pause between the end of the target and the knob being handed over. */
export const LISTEN_BREATH_MS = 300;

/** The levels from the gentlest to the hardest. */
export const DIFFICULTIES: readonly Difficulty[] = [
  {
    id: 'easy',
    label: 'Easy',
    description: 'Notes of the scale. Replay the target as often as you like.',
    targetKind: 'tempered',
    canReplay: true,
    targetDurationMs: 1400,
    knobStep: 1,
    knobLargeStep: 3,
    knobTravelPx: 400,
  },
  {
    id: 'medium',
    label: 'Medium',
    description: 'Notes of the scale. You hear the target once.',
    targetKind: 'tempered',
    canReplay: false,
    targetDurationMs: 1400,
    knobStep: 1,
    knobLargeStep: 3,
    knobTravelPx: 400,
  },
  {
    id: 'hard',
    label: 'Hard',
    description: 'Any frequency. One short listen.',
    targetKind: 'continuous',
    canReplay: false,
    targetDurationMs: 800,
    knobStep: CONTINUOUS_KNOB_STEP,
    knobLargeStep: 1,
    knobTravelPx: 600,
  },
];

/** The level a player gets when nothing else was chosen. */
export const DEFAULT_DIFFICULTY_ID: DifficultyId = 'medium';

export function isDifficultyId(value: unknown): value is DifficultyId {
  return DIFFICULTIES.some((difficulty) => difficulty.id === value);
}

export function difficultyById(id: DifficultyId): Difficulty {
  return DIFFICULTIES.find((difficulty) => difficulty.id === id) ?? DIFFICULTIES[1];
}

/** Position of a level on the scale from 1 (gentlest) to the number of levels. */
export function difficultyRank(id: DifficultyId): number {
  return Math.max(0, DIFFICULTIES.findIndex((difficulty) => difficulty.id === id)) + 1;
}

/** From the start of a round to the knob being handed over: the target plus a short breath. */
export function listenPhaseMs(difficulty: Difficulty): number {
  return difficulty.targetDurationMs + LISTEN_BREATH_MS;
}
