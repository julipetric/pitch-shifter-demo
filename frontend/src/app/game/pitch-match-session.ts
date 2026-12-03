import { computed, InjectionToken, Signal, signal, WritableSignal } from '@angular/core';
import {
  createRounds,
  guessMidi,
  judgeRound,
  KNOB_RANGE,
  Random,
  Round,
  ROUND_COUNT,
  RoundResult,
} from './pitch-match';
import { DEFAULT_DIFFICULTY_ID, Difficulty, DifficultyId, difficultyById, isDifficultyId } from './difficulty';

/**
 * Phases of a game, in the order they are played:
 * - `intro`: the title screen, where the difficulty is chosen.
 * - `listening`: the target note of the round sounds; the knob waits.
 * - `tuning`: the player turns the knob to match the target.
 * - `result`: the round's error, rating and points, with the target revealed.
 * - `summary`: the final score, after the last round; from here the next game starts, on the
 *   same difficulty or after going back to the title.
 *
 * `listening → tuning → result` repeats once per round.
 */
export type GamePhase = 'intro' | 'listening' | 'tuning' | 'result' | 'summary';

/** Randomness of the rounds; tests provide a seeded generator to replay a known game. */
export const GAME_RANDOM = new InjectionToken<Random>('GAME_RANDOM', {
  providedIn: 'root',
  factory: () => Math.random,
});

/**
 * One player's games of Pitch Match as a state machine over signals. It holds the rules and
 * the state only: sound, timing and input belong to the view that drives it.
 *
 * Each transition is a method that applies only in its source phase and returns whether it
 * did, so a stray key press or a late timer can never skip a phase. The difficulty can change
 * only between games, in the intro and the summary, and it decides what a round may do: the
 * target can be replayed only where the difficulty allows it.
 */
export class PitchMatchSession {
  private readonly phaseState = signal<GamePhase>('intro');
  private readonly roundsState = signal<readonly Round[]>([]);
  private readonly indexState = signal(0);
  private readonly offsetState = signal(0);
  private readonly resultsState = signal<readonly RoundResult[]>([]);
  private readonly difficultyState: WritableSignal<DifficultyId>;

  readonly phase = this.phaseState.asReadonly();
  readonly rounds = this.roundsState.asReadonly();
  /** Index of the round being played (0-based). */
  readonly roundIndex = this.indexState.asReadonly();
  /** Knob value: the player's note, in semitones from where the round started it. */
  readonly offset = this.offsetState.asReadonly();
  /** Results of the rounds played so far in this game, in order. */
  readonly results = this.resultsState.asReadonly();
  readonly difficultyId: Signal<DifficultyId>;
  readonly difficulty: Signal<Difficulty>;

  readonly round = computed<Round | null>(() => this.roundsState()[this.indexState()] ?? null);
  /** Pitch of the player's note; NaN outside a game. */
  readonly guessMidi = computed(() => {
    const round = this.round();
    return round ? guessMidi(round, this.offsetState()) : Number.NaN;
  });
  /** Result of the round being played, once it is locked in. */
  readonly currentResult = computed<RoundResult | null>(() => this.resultsState()[this.indexState()] ?? null);
  readonly totalScore = computed(() => this.resultsState().reduce((sum, result) => sum + result.points, 0));
  readonly isLastRound = computed(() => this.indexState() >= this.roundCount - 1);
  /** Whether the target may sound again: while tuning or at a result, on a difficulty that allows it. */
  readonly canReplayTarget = computed(() => {
    const phase = this.phaseState();
    return (phase === 'tuning' || phase === 'result') && this.difficulty().canReplay;
  });

  constructor(
    private readonly random: Random,
    readonly roundCount = ROUND_COUNT,
    difficulty: DifficultyId = DEFAULT_DIFFICULTY_ID,
  ) {
    this.difficultyState = signal(difficulty);
    this.difficultyId = this.difficultyState.asReadonly();
    this.difficulty = computed(() => difficultyById(this.difficultyState()));
  }

  /** Chooses the difficulty of the next game. Only from the title or the summary. */
  setDifficulty(id: DifficultyId): boolean {
    const phase = this.phaseState();
    if ((phase !== 'intro' && phase !== 'summary') || !isDifficultyId(id)) return false;
    this.difficultyState.set(id);
    return true;
  }

  /** Returns from the summary to the title, to choose the difficulty again. */
  backToIntro(): boolean {
    if (this.phaseState() !== 'summary') return false;
    this.roundsState.set([]);
    this.resultsState.set([]);
    this.indexState.set(0);
    this.offsetState.set(0);
    this.phaseState.set('intro');
    return true;
  }

  /** Starts a new game from the title or the summary: fresh rounds, the first one listening. */
  start(): boolean {
    const phase = this.phaseState();
    if (phase !== 'intro' && phase !== 'summary') return false;
    this.roundsState.set(createRounds(this.random, this.difficulty(), this.roundCount));
    this.resultsState.set([]);
    this.enterRound(0);
    return true;
  }

  /** Hands the knob to the player once the target has sounded. */
  beginTuning(): boolean {
    if (this.phaseState() !== 'listening') return false;
    this.phaseState.set('tuning');
    return true;
  }

  /**
   * Sets the knob, kept inside its range. On a difficulty with a stepped knob the value rests
   * on the nearest step, so the player's note is always a note of the scale. Only while tuning.
   */
  setOffset(value: number): boolean {
    if (this.phaseState() !== 'tuning' || !Number.isFinite(value)) return false;
    const { targetKind, knobStep } = this.difficulty();
    const placed = targetKind === 'tempered' ? Math.round(value / knobStep) * knobStep : value;
    this.offsetState.set(Math.min(KNOB_RANGE, Math.max(-KNOB_RANGE, placed)) || 0);
    return true;
  }

  /** Locks the player's note in and judges it. Only while tuning. */
  lockIn(): RoundResult | null {
    const round = this.round();
    if (this.phaseState() !== 'tuning' || !round) return null;
    const result = judgeRound(round, this.guessMidi(), this.difficulty());
    this.resultsState.update((results) => [...results, result]);
    this.phaseState.set('result');
    return result;
  }

  /** Moves from a result to the next round, or to the summary after the last one. */
  next(): boolean {
    if (this.phaseState() !== 'result') return false;
    if (this.isLastRound()) this.phaseState.set('summary');
    else this.enterRound(this.indexState() + 1);
    return true;
  }

  private enterRound(index: number): void {
    this.indexState.set(index);
    this.offsetState.set(0);
    this.phaseState.set('listening');
  }
}
