import { computed, InjectionToken, signal } from '@angular/core';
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

/**
 * Phases of a game, in the order they are played:
 * - `intro`: the title screen, before the first game.
 * - `listening`: the target note of the round sounds; the knob waits.
 * - `tuning`: the player turns the knob to match the target.
 * - `result`: the round's error, rating and points, with the target revealed.
 * - `summary`: the final score, after the last round.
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
 * did, so a stray key press or a late timer can never skip a phase.
 */
export class PitchMatchSession {
  private readonly phaseState = signal<GamePhase>('intro');
  private readonly roundsState = signal<readonly Round[]>([]);
  private readonly indexState = signal(0);
  private readonly offsetState = signal(0);
  private readonly resultsState = signal<readonly RoundResult[]>([]);

  readonly phase = this.phaseState.asReadonly();
  readonly rounds = this.roundsState.asReadonly();
  /** Index of the round being played (0-based). */
  readonly roundIndex = this.indexState.asReadonly();
  /** Knob value: the player's note, in semitones from where the round started it. */
  readonly offset = this.offsetState.asReadonly();
  /** Results of the rounds played so far in this game, in order. */
  readonly results = this.resultsState.asReadonly();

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

  constructor(
    private readonly random: Random,
    readonly roundCount = ROUND_COUNT,
  ) {}

  /** Starts a new game from the title or the summary: fresh rounds, the first one listening. */
  start(): boolean {
    const phase = this.phaseState();
    if (phase !== 'intro' && phase !== 'summary') return false;
    this.roundsState.set(createRounds(this.random, this.roundCount));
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

  /** Sets the knob, kept inside its range. Only while tuning. */
  setOffset(value: number): boolean {
    if (this.phaseState() !== 'tuning' || !Number.isFinite(value)) return false;
    this.offsetState.set(Math.min(KNOB_RANGE, Math.max(-KNOB_RANGE, value)));
    return true;
  }

  /** Locks the player's note in and judges it. Only while tuning. */
  lockIn(): RoundResult | null {
    const round = this.round();
    if (this.phaseState() !== 'tuning' || !round) return null;
    const result = judgeRound(round, this.guessMidi());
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
