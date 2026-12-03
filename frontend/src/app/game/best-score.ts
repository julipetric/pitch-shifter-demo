import { InjectionToken } from '@angular/core';

/** Key of the best Pitch Match score in the browser's storage. */
export const BEST_SCORE_KEY = 'pitch-match.best-score';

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

/** The stored best score, or 0 when there is none or it is unreadable. */
export function readBestScore(storage: ScoreStorage | null): number {
  try {
    const value = Number(storage?.getItem(BEST_SCORE_KEY));
    return Number.isFinite(value) && value > 0 ? Math.round(value) : 0;
  } catch {
    return 0;
  }
}

/**
 * Records a finished game's score: it becomes the best when it beats the stored one. A write
 * the browser refuses (quota, privacy settings) leaves the best for this visit only.
 */
export function recordScore(storage: ScoreStorage | null, score: number): { best: number; isNewBest: boolean } {
  const previous = readBestScore(storage);
  if (!(score > previous)) return { best: previous, isNewBest: false };
  try {
    storage?.setItem(BEST_SCORE_KEY, String(Math.round(score)));
  } catch {
    // The score still counts as the best of this visit.
  }
  return { best: Math.round(score), isNewBest: true };
}
