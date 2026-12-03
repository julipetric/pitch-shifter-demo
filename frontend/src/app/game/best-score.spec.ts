import {
  BEST_SCORE_KEY,
  bestScoreKey,
  LAST_DIFFICULTY_KEY,
  readBestScore,
  readLastDifficulty,
  recordScore,
  rememberDifficulty,
  ScoreStorage,
} from './best-score';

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

const MEDIUM_KEY = bestScoreKey('medium');
const HARD_KEY = bestScoreKey('hard');

describe('best score', () => {
  it('keeps one key per difficulty', () => {
    expect(bestScoreKey('easy')).toBe('pitch-match.best-score.easy');
    expect(bestScoreKey('medium')).toBe('pitch-match.best-score.medium');
    expect(bestScoreKey('hard')).toBe('pitch-match.best-score.hard');
  });

  it('reads 0 without storage, a stored score or a readable one', () => {
    expect(readBestScore(null, 'medium')).toBe(0);
    expect(readBestScore(memoryStorage(), 'medium')).toBe(0);
    expect(readBestScore(memoryStorage({ [MEDIUM_KEY]: 'lots' }), 'medium')).toBe(0);
    expect(readBestScore(memoryStorage({ [MEDIUM_KEY]: '-5' }), 'medium')).toBe(0);
  });

  it('reads the stored best of the difficulty asked for', () => {
    const storage = memoryStorage({ [bestScoreKey('easy')]: '300', [MEDIUM_KEY]: '612', [HARD_KEY]: '410' });

    expect(readBestScore(storage, 'easy')).toBe(300);
    expect(readBestScore(storage, 'medium')).toBe(612);
    expect(readBestScore(storage, 'hard')).toBe(410);
  });

  it('stores a score that beats the best of its difficulty, and only there', () => {
    const storage = memoryStorage({ [MEDIUM_KEY]: '400', [HARD_KEY]: '700' });

    expect(recordScore(storage, 'medium', 512)).toEqual({ best: 512, isNewBest: true });

    expect(storage.data[MEDIUM_KEY]).toBe('512');
    expect(storage.data[HARD_KEY]).toBe('700');
    expect(storage.data[bestScoreKey('easy')]).toBeUndefined();
  });

  it('keeps the best when a score does not beat it', () => {
    const storage = memoryStorage({ [MEDIUM_KEY]: '400' });

    expect(recordScore(storage, 'medium', 400)).toEqual({ best: 400, isNewBest: false });
    expect(recordScore(storage, 'medium', 120)).toEqual({ best: 400, isNewBest: false });
    expect(storage.data[MEDIUM_KEY]).toBe('400');
  });

  it('judges a score against the best of its own difficulty', () => {
    const storage = memoryStorage({ [bestScoreKey('easy')]: '700' });

    expect(recordScore(storage, 'hard', 300).isNewBest).toBeTrue();
    expect(recordScore(storage, 'easy', 300).isNewBest).toBeFalse();
  });

  it('counts a first game as a best, but not a score of 0', () => {
    expect(recordScore(memoryStorage(), 'easy', 90).isNewBest).toBeTrue();
    expect(recordScore(memoryStorage(), 'easy', 0).isNewBest).toBeFalse();
  });

  it('survives storage that refuses to write', () => {
    const storage: ScoreStorage = {
      getItem: () => null,
      setItem: () => {
        throw new DOMException('Quota exceeded', 'QuotaExceededError');
      },
    };

    expect(recordScore(storage, 'hard', 300)).toEqual({ best: 300, isNewBest: true });
  });

  describe('the score stored under the bare key', () => {
    it('is the best of Hard, the continuous game, and of no other difficulty', () => {
      const storage = memoryStorage({ [BEST_SCORE_KEY]: '612' });

      expect(readBestScore(storage, 'hard')).toBe(612);
      expect(readBestScore(storage, 'medium')).toBe(0);
      expect(readBestScore(storage, 'easy')).toBe(0);
    });

    it('must be beaten for Hard to record a new best', () => {
      const storage = memoryStorage({ [BEST_SCORE_KEY]: '612' });

      expect(recordScore(storage, 'hard', 500)).toEqual({ best: 612, isNewBest: false });
      expect(storage.data[HARD_KEY]).toBeUndefined();

      expect(recordScore(storage, 'hard', 640)).toEqual({ best: 640, isNewBest: true });
      expect(storage.data[HARD_KEY]).toBe('640');
      expect(readBestScore(storage, 'hard')).toBe(640);
    });

    it('is left in place when Hard records a score', () => {
      const storage = memoryStorage({ [BEST_SCORE_KEY]: '612' });

      recordScore(storage, 'hard', 700);

      expect(storage.data[BEST_SCORE_KEY]).toBe('612');
    });

    it('does not lower a better score already stored for Hard', () => {
      const storage = memoryStorage({ [BEST_SCORE_KEY]: '300', [HARD_KEY]: '500' });

      expect(readBestScore(storage, 'hard')).toBe(500);
    });

    it('survives storage that throws on read', () => {
      const storage: ScoreStorage = {
        getItem: () => {
          throw new DOMException('Denied', 'SecurityError');
        },
        setItem: () => undefined,
      };

      expect(readBestScore(storage, 'hard')).toBe(0);
    });
  });

  describe('the difficulty played last', () => {
    it('starts on Medium', () => {
      expect(readLastDifficulty(null)).toBe('medium');
      expect(readLastDifficulty(memoryStorage())).toBe('medium');
    });

    it('is remembered', () => {
      const storage = memoryStorage();

      rememberDifficulty(storage, 'easy');

      expect(storage.data[LAST_DIFFICULTY_KEY]).toBe('easy');
      expect(readLastDifficulty(storage)).toBe('easy');
    });

    it('falls back to Medium when the stored value is not a difficulty', () => {
      expect(readLastDifficulty(memoryStorage({ [LAST_DIFFICULTY_KEY]: 'nightmare' }))).toBe('medium');
    });

    it('survives storage that refuses to write or to read', () => {
      const storage: ScoreStorage = {
        getItem: () => {
          throw new DOMException('Denied', 'SecurityError');
        },
        setItem: () => {
          throw new DOMException('Quota exceeded', 'QuotaExceededError');
        },
      };

      expect(() => rememberDifficulty(storage, 'hard')).not.toThrow();
      expect(readLastDifficulty(storage)).toBe('medium');
    });
  });
});
