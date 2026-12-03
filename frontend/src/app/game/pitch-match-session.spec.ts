import { difficultyById } from './difficulty';
import { createRounds, KNOB_RANGE, ROUND_COUNT, seededRandom } from './pitch-match';
import { PitchMatchSession } from './pitch-match-session';

describe('PitchMatchSession', () => {
  const SEED = 2024;
  const HARD = difficultyById('hard');
  const EASY = difficultyById('easy');
  let session: PitchMatchSession;

  /** The existing rules play out in cents, which is the continuous level. */
  beforeEach(() => {
    session = new PitchMatchSession(seededRandom(SEED), ROUND_COUNT, 'hard');
  });

  /** Plays the round in progress: tunes to `centsOff` from the target and locks in. */
  function playRound(centsOff: number): void {
    session.beginTuning();
    const round = session.round()!;
    session.setOffset(-round.startOffset + centsOff / 100);
    session.lockIn();
  }

  it('opens on the title', () => {
    expect(session.phase()).toBe('intro');
    expect(session.round()).toBeNull();
    expect(session.totalScore()).toBe(0);
  });

  it('starts a game with seeded rounds, listening to the first target', () => {
    expect(session.start()).toBeTrue();

    expect(session.phase()).toBe('listening');
    expect(session.roundIndex()).toBe(0);
    expect(session.rounds()).toEqual(createRounds(seededRandom(SEED), HARD));
    expect(session.offset()).toBe(0);
  });

  it('hands the knob over once the target has sounded', () => {
    session.start();

    expect(session.setOffset(2)).toBeFalse();
    expect(session.beginTuning()).toBeTrue();
    expect(session.phase()).toBe('tuning');
    expect(session.setOffset(2)).toBeTrue();
    expect(session.offset()).toBe(2);
  });

  it('starts the player away from the target', () => {
    session.start();
    session.beginTuning();
    const round = session.round()!;

    expect(session.guessMidi()).toBeCloseTo(round.targetMidi + round.startOffset, 9);
    expect(Math.abs(session.guessMidi() - round.targetMidi)).toBeGreaterThanOrEqual(3);
  });

  it('keeps the knob inside its range', () => {
    session.start();
    session.beginTuning();

    session.setOffset(40);
    expect(session.offset()).toBe(KNOB_RANGE);

    session.setOffset(-40);
    expect(session.offset()).toBe(-KNOB_RANGE);

    expect(session.setOffset(Number.NaN)).toBeFalse();
  });

  it('judges the note on lock-in and freezes the knob', () => {
    session.start();
    session.beginTuning();
    const round = session.round()!;
    session.setOffset(-round.startOffset + 0.12);

    const result = session.lockIn();

    expect(session.phase()).toBe('result');
    expect(result?.cents).toBe(12);
    expect(result?.tier).toBe('great');
    expect(session.currentResult()).toBe(result);
    expect(session.totalScore()).toBe(result!.points);
    expect(session.setOffset(0)).toBeFalse();
    expect(session.lockIn()).toBeNull();
  });

  it('moves through every round to the summary', () => {
    session.start();
    for (let i = 0; i < ROUND_COUNT; i++) {
      expect(session.roundIndex()).toBe(i);
      expect(session.phase()).toBe('listening');
      expect(session.offset()).toBe(0);
      playRound(0);
      expect(session.isLastRound()).toBe(i === ROUND_COUNT - 1);
      expect(session.next()).toBeTrue();
    }

    expect(session.phase()).toBe('summary');
    expect(session.results().length).toBe(ROUND_COUNT);
    expect(session.totalScore()).toBe(ROUND_COUNT * 150);
  });

  it('ignores transitions outside their phase', () => {
    expect(session.beginTuning()).toBeFalse();
    expect(session.lockIn()).toBeNull();
    expect(session.next()).toBeFalse();

    session.start();
    expect(session.start()).toBeFalse();
    expect(session.next()).toBeFalse();
    expect(session.lockIn()).toBeNull();

    session.beginTuning();
    expect(session.beginTuning()).toBeFalse();
    expect(session.next()).toBeFalse();
    expect(session.phase()).toBe('tuning');
  });

  it('starts over from the summary with new rounds and a clean score', () => {
    session.start();
    const firstRounds = session.rounds();
    for (let i = 0; i < ROUND_COUNT; i++) {
      playRound(40);
      session.next();
    }

    expect(session.start()).toBeTrue();

    expect(session.phase()).toBe('listening');
    expect(session.roundIndex()).toBe(0);
    expect(session.results()).toEqual([]);
    expect(session.totalScore()).toBe(0);
    expect(session.rounds()).not.toEqual(firstRounds);
  });

  it('plays a shorter game when asked to', () => {
    const short = new PitchMatchSession(seededRandom(1), 2, 'hard');
    short.start();

    expect(short.rounds().length).toBe(2);
  });

  describe('difficulty', () => {
    /** Tunes a tempered round to `semitones` from the target and locks in. */
    function playTempered(game: PitchMatchSession, semitones: number): void {
      game.beginTuning();
      const round = game.round()!;
      game.setOffset(-round.startOffset + semitones);
      game.lockIn();
    }

    it('opens on Medium', () => {
      const fresh = new PitchMatchSession(seededRandom(SEED));

      expect(fresh.difficultyId()).toBe('medium');
      expect(fresh.difficulty().canReplay).toBeFalse();
    });

    it('plays the rounds of the chosen difficulty, seeded', () => {
      const easy = new PitchMatchSession(seededRandom(SEED), ROUND_COUNT, 'easy');
      easy.start();

      expect(easy.rounds()).toEqual(createRounds(seededRandom(SEED), EASY));
      for (const round of easy.rounds()) expect(Number.isInteger(round.targetMidi)).toBeTrue();
    });

    it('changes only in the intro and the summary', () => {
      expect(session.setDifficulty('easy')).toBeTrue();
      expect(session.difficultyId()).toBe('easy');

      session.start();
      expect(session.setDifficulty('hard')).toBeFalse();
      session.beginTuning();
      expect(session.setDifficulty('hard')).toBeFalse();
      session.lockIn();
      expect(session.setDifficulty('hard')).toBeFalse();
      expect(session.difficultyId()).toBe('easy');

      for (let i = 0; i < ROUND_COUNT; i++) {
        if (i > 0) playRound(0);
        session.next();
      }
      expect(session.phase()).toBe('summary');
      expect(session.setDifficulty('medium')).toBeTrue();
      expect(session.difficultyId()).toBe('medium');
    });

    it('rejects a difficulty that does not exist', () => {
      expect(session.setDifficulty('nightmare' as never)).toBeFalse();
      expect(session.difficultyId()).toBe('hard');
    });

    it('goes back from the summary to the title with a clean slate, and only from there', () => {
      expect(session.backToIntro()).toBeFalse();
      session.start();
      expect(session.backToIntro()).toBeFalse();
      for (let i = 0; i < ROUND_COUNT; i++) {
        playRound(0);
        session.next();
      }

      expect(session.backToIntro()).toBeTrue();

      expect(session.phase()).toBe('intro');
      expect(session.results()).toEqual([]);
      expect(session.totalScore()).toBe(0);
      expect(session.round()).toBeNull();
      expect(session.start()).toBeTrue();
    });

    it('keeps the difficulty for the next game from the summary', () => {
      session.setDifficulty('easy');
      session.start();
      for (let i = 0; i < ROUND_COUNT; i++) {
        playTempered(session, 0);
        session.next();
      }

      session.start();

      expect(session.difficultyId()).toBe('easy');
      expect(session.phase()).toBe('listening');
    });

    it('lets Easy replay the target while tuning and at a result, never while listening', () => {
      session.setDifficulty('easy');
      expect(session.canReplayTarget()).toBeFalse();
      session.start();
      expect(session.canReplayTarget()).toBeFalse();
      session.beginTuning();
      expect(session.canReplayTarget()).toBeTrue();
      session.lockIn();
      expect(session.canReplayTarget()).toBeTrue();
    });

    it('never lets Medium or Hard replay the target', () => {
      for (const id of ['medium', 'hard'] as const) {
        const game = new PitchMatchSession(seededRandom(SEED), ROUND_COUNT, id);
        game.start();
        expect(game.canReplayTarget()).withContext(`${id} listening`).toBeFalse();
        game.beginTuning();
        expect(game.canReplayTarget()).withContext(`${id} tuning`).toBeFalse();
        game.lockIn();
        expect(game.canReplayTarget()).withContext(`${id} result`).toBeFalse();
      }
    });

    it('rests the knob on whole semitones on the notes, however it is set', () => {
      session.setDifficulty('medium');
      session.start();
      session.beginTuning();

      session.setOffset(2.4);
      expect(session.offset()).toBe(2);
      session.setOffset(-2.6);
      expect(session.offset()).toBe(-3);
      session.setOffset(40);
      expect(session.offset()).toBe(KNOB_RANGE);
      session.setOffset(-0.2);
      expect(Object.is(session.offset(), 0)).toBeTrue();
    });

    it('lets the continuous knob rest between semitones', () => {
      session.start();
      session.beginTuning();

      session.setOffset(2.35);

      expect(session.offset()).toBe(2.35);
    });

    it('judges the notes in semitones: exact, one off, two off', () => {
      session.setDifficulty('medium');
      session.start();

      playTempered(session, 0);
      expect(session.currentResult()).toEqual(jasmine.objectContaining({ tier: 'perfect', points: 150, cents: 0 }));
      session.next();

      playTempered(session, 1);
      expect(session.currentResult()).toEqual(jasmine.objectContaining({ tier: 'close', points: 50, cents: 100 }));
      session.next();

      playTempered(session, -2);
      expect(session.currentResult()).toEqual(jasmine.objectContaining({ tier: 'off', points: 0, cents: -200 }));
      expect(session.totalScore()).toBe(200);
    });

    it('tags every result with the difficulty it was played on', () => {
      session.setDifficulty('easy');
      session.start();
      playTempered(session, 0);

      expect(session.currentResult()?.difficulty).toBe('easy');
    });
  });
});
