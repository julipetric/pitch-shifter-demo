import {
  centsOff,
  createRounds,
  describeCents,
  formatCents,
  guessMidi,
  judgeRound,
  MAX_ROUND_POINTS,
  midiToHz,
  MIN_TARGET_SPACING,
  notePosition,
  rateCents,
  ROUND_COUNT,
  scoreCents,
  seededRandom,
  START_OFFSET_MAX,
  START_OFFSET_MIN,
  TARGET_HIGH_MIDI,
  TARGET_LOW_MIDI,
  verdict,
} from './pitch-match';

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

  describe('createRounds', () => {
    const seeds = Array.from({ length: 200 }, (_, i) => i * 7919 + 1);

    it('creates one round per round of the game', () => {
      expect(createRounds(seededRandom(1)).length).toBe(ROUND_COUNT);
      expect(createRounds(seededRandom(1), 3).length).toBe(3);
    });

    it('is reproducible from a seed', () => {
      expect(createRounds(seededRandom(99))).toEqual(createRounds(seededRandom(99)));
    });

    it('keeps every target between A3 and A4', () => {
      for (const seed of seeds) {
        for (const { targetMidi } of createRounds(seededRandom(seed))) {
          expect(targetMidi).toBeGreaterThanOrEqual(TARGET_LOW_MIDI);
          expect(targetMidi).toBeLessThanOrEqual(TARGET_HIGH_MIDI);
        }
      }
    });

    it('never repeats a target: each keeps its distance from the others', () => {
      for (const seed of seeds) {
        const targets = createRounds(seededRandom(seed)).map((round) => round.targetMidi);
        for (let i = 0; i < targets.length; i++) {
          for (let j = 0; j < i; j++) {
            expect(Math.abs(targets[i] - targets[j])).toBeGreaterThanOrEqual(MIN_TARGET_SPACING);
          }
        }
      }
    });

    it('starts the player 3 to 9 semitones from the target, both above and below', () => {
      const offsets = seeds.flatMap((seed) => createRounds(seededRandom(seed)).map((round) => round.startOffset));

      for (const offset of offsets) {
        expect(Math.abs(offset)).toBeGreaterThanOrEqual(START_OFFSET_MIN);
        expect(Math.abs(offset)).toBeLessThanOrEqual(START_OFFSET_MAX);
      }
      expect(offsets.some((offset) => offset > 0)).toBeTrue();
      expect(offsets.some((offset) => offset < 0)).toBeTrue();
    });

    it('places targets off the keyboard grid, so a note name gives nothing away', () => {
      const targets = seeds.flatMap((seed) => createRounds(seededRandom(seed)).map((round) => round.targetMidi));

      expect(targets.filter((midi) => Number.isInteger(midi)).length).toBe(0);
    });
  });

  describe('pitch', () => {
    it('converts MIDI notes to frequencies', () => {
      expect(midiToHz(69)).toBe(440);
      expect(midiToHz(57)).toBeCloseTo(220, 9);
      expect(midiToHz(60)).toBeCloseTo(261.626, 3);
    });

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

    it('judges a locked-in guess', () => {
      const round = { targetMidi: 62.5, startOffset: 5 };

      expect(judgeRound(round, 62.62)).toEqual({ round, guessMidi: 62.62, cents: 12, tier: 'great', points: 113 });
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
