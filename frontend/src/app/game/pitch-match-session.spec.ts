import { createRounds, KNOB_RANGE, ROUND_COUNT, seededRandom } from './pitch-match';
import { PitchMatchSession } from './pitch-match-session';

describe('PitchMatchSession', () => {
  const SEED = 2024;
  let session: PitchMatchSession;

  beforeEach(() => {
    session = new PitchMatchSession(seededRandom(SEED));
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
    expect(session.rounds()).toEqual(createRounds(seededRandom(SEED)));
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
    const short = new PitchMatchSession(seededRandom(1), 2);
    short.start();

    expect(short.rounds().length).toBe(2);
  });
});
