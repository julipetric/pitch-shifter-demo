import { InjectionToken } from '@angular/core';
import { DEFAULT_DIFFICULTY_ID, DifficultyId, isDifficultyId } from './difficulty';

/**
 * Prefix of the keys of the best Pitch Match scores in the browser's storage; each difficulty
 * keeps its own, under `pitch-match.best-score.easy` and so on. The bare key holds a score of
 * the continuous game, which is Hard's: Hard counts it as its best until it is beaten.
 */
export const BEST_SCORE_KEY = 'pitch-match.best-score';

/** Key of the difficulty played last, which the title screen preselects. */
export const LAST_DIFFICULTY_KEY = 'pitch-match.difficulty';

/** The part of the Web Storage API the best score needs. */
export type ScoreStorage = Pick<Storage, 'getItem' | 'setItem'>;

/**
 * Where the best score persists: the page's localStorage, or null where the browser denies
 * it (storage disabled, some private modes). Without storage the best score lasts the visit.
 */
export const SCORE_STORAGE = new InjectionToken<ScoreStorage | null>('SCORE_STORAGE', {
  providedIn: 'root',
  factory: () => {
    try {
      return globalThis.localStorage ?? null;
    } catch {
      return null;
    }
  },
});

export function bestScoreKey(difficulty: DifficultyId): string {
  return `${BEST_SCORE_KEY}.${difficulty}`;
}

/** A stored score as a whole number, or 0 when there is none or it is unreadable. */
function readScore(storage: ScoreStorage | null, key: string): number {
  try {
    const value = Number(storage?.getItem(key));
    return Number.isFinite(value) && value > 0 ? Math.round(value) : 0;
  } catch {
    return 0;
  }
}

/** The stored best score of a difficulty, or 0 when there is none or it is unreadable. */
export function readBestScore(storage: ScoreStorage | null, difficulty: DifficultyId): number {
  const own = readScore(storage, bestScoreKey(difficulty));
  return difficulty === 'hard' ? Math.max(own, readScore(storage, BEST_SCORE_KEY)) : own;
}

/**
 * Records a finished game's score: it becomes the best of its difficulty when it beats the
 * stored one. A write the browser refuses (quota, privacy settings) leaves the best for this
 * visit only.
 */
export function recordScore(
  storage: ScoreStorage | null,
  difficulty: DifficultyId,
  score: number,
): { best: number; isNewBest: boolean } {
  const previous = readBestScore(storage, difficulty);
  if (!(score > previous)) return { best: previous, isNewBest: false };
  try {
    storage?.setItem(bestScoreKey(difficulty), String(Math.round(score)));
  } catch {
    // The score still counts as the best of this visit.
  }
  return { best: Math.round(score), isNewBest: true };
}

/** The difficulty played last, or the default when none is stored or it is unreadable. */
export function readLastDifficulty(storage: ScoreStorage | null): DifficultyId {
  try {
    const stored = storage?.getItem(LAST_DIFFICULTY_KEY);
    return isDifficultyId(stored) ? stored : DEFAULT_DIFFICULTY_ID;
  } catch {
    return DEFAULT_DIFFICULTY_ID;
  }
}

/** Remembers the difficulty for the next visit; a refused write is ignored. */
export function rememberDifficulty(storage: ScoreStorage | null, difficulty: DifficultyId): void {
  try {
    storage?.setItem(LAST_DIFFICULTY_KEY, difficulty);
  } catch {
    // The choice still holds for this visit.
  }
}
