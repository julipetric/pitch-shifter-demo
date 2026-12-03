import { BEST_SCORE_KEY, readBestScore, recordScore, ScoreStorage } from './best-score';

/** In-memory storage with the Web Storage methods the best score uses. */
function memoryStorage(initial: Record<string, string> = {}): ScoreStorage & { data: Record<string, string> } {
  const data = { ...initial };
  return {
    data,
    getItem: (key) => data[key] ?? null,
    setItem: (key, value) => {
      data[key] = value;
    },
  };
}

describe('best score', () => {
  it('reads 0 without storage, a stored score or a readable one', () => {
    expect(readBestScore(null)).toBe(0);
    expect(readBestScore(memoryStorage())).toBe(0);
    expect(readBestScore(memoryStorage({ [BEST_SCORE_KEY]: 'lots' }))).toBe(0);
    expect(readBestScore(memoryStorage({ [BEST_SCORE_KEY]: '-5' }))).toBe(0);
  });

  it('reads the stored best', () => {
    expect(readBestScore(memoryStorage({ [BEST_SCORE_KEY]: '612' }))).toBe(612);
  });

  it('stores a score that beats the best', () => {
    const storage = memoryStorage({ [BEST_SCORE_KEY]: '400' });

    expect(recordScore(storage, 512)).toEqual({ best: 512, isNewBest: true });
    expect(storage.data[BEST_SCORE_KEY]).toBe('512');
  });

  it('keeps the best when a score does not beat it', () => {
    const storage = memoryStorage({ [BEST_SCORE_KEY]: '400' });

    expect(recordScore(storage, 400)).toEqual({ best: 400, isNewBest: false });
    expect(recordScore(storage, 120)).toEqual({ best: 400, isNewBest: false });
    expect(storage.data[BEST_SCORE_KEY]).toBe('400');
  });

  it('counts a first game as a best, but not a score of 0', () => {
    expect(recordScore(memoryStorage(), 90).isNewBest).toBeTrue();
    expect(recordScore(memoryStorage(), 0).isNewBest).toBeFalse();
  });

  it('survives storage that refuses to write', () => {
    const storage: ScoreStorage = {
      getItem: () => null,
      setItem: () => {
        throw new DOMException('Quota exceeded', 'QuotaExceededError');
      },
    };

    expect(recordScore(storage, 300)).toEqual({ best: 300, isNewBest: true });
  });
});
