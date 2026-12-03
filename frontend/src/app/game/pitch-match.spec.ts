import { difficultyById } from './difficulty';
import {
  centsOff,
  createRounds,
  describeCents,
  describeError,
  formatCents,
  formatError,
  formatErrorShort,
  guessMidi,
  judgeRound,
  MAX_ROUND_POINTS,
  MIN_TARGET_SPACING,
  notePosition,
  rateCents,
  rateSemitones,
  ROUND_COUNT,
  RoundResult,
  scoreCents,
  scoreSemitones,
  seededRandom,
  semitonesOff,
  START_OFFSET_MAX,
  START_OFFSET_MIN,
  TARGET_HIGH_MIDI,
  TARGET_LOW_MIDI,
  tierLabel,
  verdict,
} from './pitch-match';

const EASY = difficultyById('easy');
const MEDIUM = difficultyById('medium');
const HARD = difficultyById('hard');

describe('Pitch Match rules', () => {
  describe('seededRandom', () => {
    it('replays the same sequence from the same seed', () => {
      const a = seededRandom(7);
      const b = seededRandom(7);

      expect([a(), a(), a()]).toEqual([b(), b(), b()]);
    });

    it('gives other sequences for other seeds', () => {
      expect(seededRandom(1)()).not.toBe(seededRandom(2)());
    });

    it('stays in [0, 1)', () => {
      const random = seededRandom(123);
      for (let i = 0; i < 2000; i++) {
        const value = random();
        expect(value >= 0 && value < 1).toBeTrue();
      }
    });
  });

  describe('createRounds on the continuous level', () => {
    const seeds = Array.from({ length: 200 }, (_, i) => i * 7919 + 1);

    it('creates one round per round of the game', () => {
      expect(createRounds(seededRandom(1), HARD).length).toBe(ROUND_COUNT);
      expect(createRounds(seededRandom(1), HARD, 3).length).toBe(3);
    });

    it('is reproducible from a seed', () => {
      expect(createRounds(seededRandom(99), HARD)).toEqual(createRounds(seededRandom(99), HARD));
    });

    it('keeps every target between A3 and A4', () => {
      for (const seed of seeds) {
        for (const { targetMidi } of createRounds(seededRandom(seed), HARD)) {
          expect(targetMidi).toBeGreaterThanOrEqual(TARGET_LOW_MIDI);
          expect(targetMidi).toBeLessThanOrEqual(TARGET_HIGH_MIDI);
        }
      }
    });

    it('never repeats a target: each keeps its distance from the others', () => {
      for (const seed of seeds) {
        const targets = createRounds(seededRandom(seed), HARD).map((round) => round.targetMidi);
        for (let i = 0; i < targets.length; i++) {
          for (let j = 0; j < i; j++) {
            expect(Math.abs(targets[i] - targets[j])).toBeGreaterThanOrEqual(MIN_TARGET_SPACING);
          }
        }
      }
    });

    it('starts the player 3 to 9 semitones from the target, both above and below', () => {
      const offsets = seeds.flatMap((seed) => createRounds(seededRandom(seed), HARD).map((round) => round.startOffset));

      for (const offset of offsets) {
        expect(Math.abs(offset)).toBeGreaterThanOrEqual(START_OFFSET_MIN);
        expect(Math.abs(offset)).toBeLessThanOrEqual(START_OFFSET_MAX);
      }
      expect(offsets.some((offset) => offset > 0)).toBeTrue();
      expect(offsets.some((offset) => offset < 0)).toBeTrue();
    });

    it('places targets off the keyboard grid, so a note name gives nothing away', () => {
      const targets = seeds.flatMap((seed) => createRounds(seededRandom(seed), HARD).map((round) => round.targetMidi));

      expect(targets.filter((midi) => Number.isInteger(midi)).length).toBe(0);
    });
  });

  describe('pitch', () => {
    it('puts the guess at the start offset plus the knob', () => {
      const round = { targetMidi: 60.3, startOffset: -4.2 };

      expect(guessMidi(round, 0)).toBeCloseTo(56.1, 9);
      expect(guessMidi(round, 4.2)).toBeCloseTo(60.3, 9);
    });
  });

  describe('scoring', () => {
    it('measures the error in whole cents, sharp above the target', () => {
      expect(centsOff(60, 60.12)).toBe(12);
      expect(centsOff(60, 59.93)).toBe(-7);
      expect(centsOff(60, 60.004)).toBe(0);
      expect(Object.is(centsOff(60, 59.996), 0)).toBeTrue();
    });

    it('rates errors in tiers, either side of the target', () => {
      expect(rateCents(0)).toBe('perfect');
      expect(rateCents(-5)).toBe('perfect');
      expect(rateCents(6)).toBe('great');
      expect(rateCents(-15)).toBe('great');
      expect(rateCents(16)).toBe('good');
      expect(rateCents(30)).toBe('good');
      expect(rateCents(-31)).toBe('off');
      expect(rateCents(400)).toBe('off');
    });

    it('scores a point per cent short of a semitone, plus the tier bonus', () => {
      expect(scoreCents(0)).toBe(150);
      expect(scoreCents(5)).toBe(145);
      expect(scoreCents(-6)).toBe(119);
      expect(scoreCents(15)).toBe(110);
      expect(scoreCents(16)).toBe(94);
      expect(scoreCents(30)).toBe(80);
      expect(scoreCents(31)).toBe(69);
      expect(scoreCents(-99)).toBe(1);
      expect(scoreCents(100)).toBe(0);
      expect(scoreCents(700)).toBe(0);
    });

    it('never scores a larger error higher than a smaller one', () => {
      for (let cents = 0; cents < 120; cents++) {
        expect(scoreCents(cents + 1)).toBeLessThanOrEqual(scoreCents(cents));
        expect(scoreCents(-cents)).toBe(scoreCents(cents));
      }
    });

    it('caps a round at MAX_ROUND_POINTS', () => {
      expect(MAX_ROUND_POINTS).toBe(scoreCents(0));
    });

    it('judges a locked-in guess in cents on the continuous level', () => {
      const round = { targetMidi: 62.5, startOffset: 5 };

      expect(judgeRound(round, 62.62, HARD)).toEqual({
        round,
        difficulty: 'hard',
        guessMidi: 62.62,
        cents: 12,
        tier: 'great',
        points: 113,
      });
    });
  });

  describe('createRounds on the tempered levels', () => {
    const seeds = Array.from({ length: 200 }, (_, i) => i * 7919 + 1);
    const levels = [EASY, MEDIUM];

    it('is reproducible from a seed and a difficulty', () => {
      for (const level of levels) {
        expect(createRounds(seededRandom(99), level)).toEqual(createRounds(seededRandom(99), level));
      }
      expect(createRounds(seededRandom(99), EASY)).toEqual(createRounds(seededRandom(99), MEDIUM));
      expect(createRounds(seededRandom(99), EASY)).not.toEqual(createRounds(seededRandom(99), HARD));
    });

    it('puts every target exactly on a note between A3 and A4', () => {
      for (const seed of seeds) {
        for (const { targetMidi } of createRounds(seededRandom(seed), EASY)) {
          expect(Number.isInteger(targetMidi)).toBeTrue();
          expect(targetMidi).toBeGreaterThanOrEqual(TARGET_LOW_MIDI);
          expect(targetMidi).toBeLessThanOrEqual(TARGET_HIGH_MIDI);
        }
      }
    });

    it('keeps the targets of a game apart, so no note comes twice', () => {
      for (const seed of seeds) {
        const targets = createRounds(seededRandom(seed), MEDIUM).map((round) => round.targetMidi);
        for (let i = 0; i < targets.length; i++) {
          for (let j = 0; j < i; j++) {
            expect(Math.abs(targets[i] - targets[j])).toBeGreaterThanOrEqual(MIN_TARGET_SPACING);
          }
        }
      }
    });

    it('reaches every note of the range over many games', () => {
      const targets = new Set(seeds.flatMap((seed) => createRounds(seededRandom(seed), EASY).map((round) => round.targetMidi)));

      expect(targets.size).toBe(TARGET_HIGH_MIDI - TARGET_LOW_MIDI + 1);
    });

    it('starts the player a whole 3 to 9 semitones from the target, both above and below', () => {
      const offsets = seeds.flatMap((seed) => createRounds(seededRandom(seed), EASY).map((round) => round.startOffset));

      for (const offset of offsets) {
        expect(Number.isInteger(offset)).toBeTrue();
        expect(Math.abs(offset)).toBeGreaterThanOrEqual(START_OFFSET_MIN);
        expect(Math.abs(offset)).toBeLessThanOrEqual(START_OFFSET_MAX);
      }
      for (let size = START_OFFSET_MIN; size <= START_OFFSET_MAX; size++) {
        expect(offsets).toContain(size);
        expect(offsets).toContain(-size);
      }
    });

    it('leaves the target reachable on the knob grid', () => {
      for (const seed of seeds) {
        for (const round of createRounds(seededRandom(seed), EASY)) {
          expect(Number.isInteger(guessMidi(round, -round.startOffset))).toBeTrue();
          expect(guessMidi(round, -round.startOffset)).toBe(round.targetMidi);
        }
      }
    });

    it('draws from all the notes in a game longer than the range allows apart', () => {
      const rounds = createRounds(seededRandom(5), EASY, 12);

      expect(rounds.length).toBe(12);
      for (const { targetMidi } of rounds) expect(Number.isInteger(targetMidi)).toBeTrue();
    });
  });

  describe('scoring on the notes', () => {
    it('measures the error in whole semitones, sharp above the target', () => {
      expect(semitonesOff(60, 61)).toBe(1);
      expect(semitonesOff(60, 58)).toBe(-2);
      expect(Object.is(semitonesOff(60, 60), 0)).toBeTrue();
    });

    it('rates the right note Perfect, a neighbour Close and anything further Off', () => {
      expect(rateSemitones(0)).toBe('perfect');
      expect(rateSemitones(1)).toBe('close');
      expect(rateSemitones(-1)).toBe('close');
      expect(rateSemitones(2)).toBe('off');
      expect(rateSemitones(-7)).toBe('off');
    });

    it('scores the right note 150, a semitone off 50 and two or more 0', () => {
      expect(scoreSemitones(0)).toBe(150);
      expect(scoreSemitones(1)).toBe(50);
      expect(scoreSemitones(-1)).toBe(50);
      expect(scoreSemitones(2)).toBe(0);
      expect(scoreSemitones(-2)).toBe(0);
      expect(scoreSemitones(9)).toBe(0);
    });

    it('tops out at the same points as the cents scoring', () => {
      expect(scoreSemitones(0)).toBe(MAX_ROUND_POINTS);
    });

    it('judges a locked-in note on the tempered levels', () => {
      const round = { targetMidi: 64, startOffset: -5 };

      for (const level of [EASY, MEDIUM]) {
        expect(judgeRound(round, 64, level)).toEqual({
          round,
          difficulty: level.id,
          guessMidi: 64,
          cents: 0,
          tier: 'perfect',
          points: 150,
        });
        expect(judgeRound(round, 65, level)).toEqual(
          jasmine.objectContaining({ cents: 100, tier: 'close', points: 50 }),
        );
        expect(judgeRound(round, 62, level)).toEqual(
          jasmine.objectContaining({ cents: -200, tier: 'off', points: 0 }),
        );
      }
    });

    it('leaves the scoring of Hard as it is in cents', () => {
      const round = { targetMidi: 64, startOffset: -5 };

      expect(judgeRound(round, 64, HARD)).toEqual(jasmine.objectContaining({ cents: 0, tier: 'perfect', points: 150 }));
      expect(judgeRound(round, 64.1, HARD)).toEqual(jasmine.objectContaining({ cents: 10, tier: 'great', points: 115 }));
      expect(judgeRound(round, 65, HARD)).toEqual(jasmine.objectContaining({ cents: 100, tier: 'off', points: 0 }));
    });

    it('labels every tier', () => {
      expect(['perfect', 'great', 'good', 'close', 'off'].map((tier) => tierLabel(tier as never))).toEqual([
        'Perfect',
        'Great',
        'Good',
        'Close',
        'Off',
      ]);
    });
  });

  describe('result wording', () => {
    const round = { targetMidi: 64, startOffset: 4 };
    const resultOn = (level: typeof EASY, guess: number): RoundResult => judgeRound(round, guess, level);

    it('words an error in semitones on the tempered levels', () => {
      expect(formatError(resultOn(EASY, 64))).toBe('On the note');
      expect(formatError(resultOn(MEDIUM, 65))).toBe('1 semitone sharp');
      expect(formatError(resultOn(MEDIUM, 62))).toBe('2 semitones flat');
      expect(describeError(resultOn(EASY, 64))).toBe('on the note');
      expect(describeError(resultOn(EASY, 63))).toBe('1 semitone flat');
      expect(describeError(resultOn(EASY, 67))).toBe('3 semitones sharp');
      expect(formatErrorShort(resultOn(EASY, 64))).toBe('On note');
      expect(formatErrorShort(resultOn(EASY, 66))).toBe('2 st sharp');
    });

    it('words an error in cents on the continuous level', () => {
      expect(formatError(resultOn(HARD, 64.12))).toBe('12 ¢ sharp');
      expect(formatError(resultOn(HARD, 64))).toBe('Dead on');
      expect(describeError(resultOn(HARD, 63.93))).toBe('7 cents flat');
      expect(formatErrorShort(resultOn(HARD, 63.93))).toBe('7 ¢ flat');
    });
  });

  describe('wording', () => {
    it('shows the error with its direction', () => {
      expect(formatCents(12)).toBe('12 ¢ sharp');
      expect(formatCents(-7)).toBe('7 ¢ flat');
      expect(formatCents(0)).toBe('Dead on');
    });

    it('speaks the error in words', () => {
      expect(describeCents(12)).toBe('12 cents sharp');
      expect(describeCents(-1)).toBe('1 cent flat');
      expect(describeCents(0)).toBe('dead on');
    });

    it('names the final score', () => {
      expect(verdict(750)).toBe('Golden ear');
      expect(verdict(500)).toBe('Sharp ear');
      expect(verdict(320)).toBe('Good ear');
      expect(verdict(100)).toBe('Keep listening');
    });
  });

  describe('notePosition', () => {
    it('rises with pitch and stays on the scale', () => {
      expect(notePosition(57)).toBeLessThan(notePosition(69));
      expect(notePosition(0)).toBe(0);
      expect(notePosition(127)).toBe(1);
    });

    it('spreads the target range over a large part of the scale', () => {
      expect(notePosition(TARGET_HIGH_MIDI) - notePosition(TARGET_LOW_MIDI)).toBeGreaterThan(0.4);
    });
  });
});
