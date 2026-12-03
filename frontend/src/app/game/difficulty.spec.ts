import {
  CONTINUOUS_KNOB_STEP,
  DEFAULT_DIFFICULTY_ID,
  DIFFICULTIES,
  difficultyById,
  difficultyRank,
  isDifficultyId,
  LISTEN_BREATH_MS,
  listenPhaseMs,
} from './difficulty';

describe('difficulty', () => {
  const easy = difficultyById('easy');
  const medium = difficultyById('medium');
  const hard = difficultyById('hard');

  it('lists the three levels from the gentlest to the hardest', () => {
    expect(DIFFICULTIES.map((difficulty) => difficulty.id)).toEqual(['easy', 'medium', 'hard']);
    expect(DIFFICULTIES.map((difficulty) => difficultyRank(difficulty.id))).toEqual([1, 2, 3]);
  });

  it('gives every level a label and a description', () => {
    for (const difficulty of DIFFICULTIES) {
      expect(difficulty.label.length).withContext(difficulty.id).toBeGreaterThan(0);
      expect(difficulty.description.length).withContext(difficulty.id).toBeGreaterThan(0);
    }
  });

  it('targets notes of the scale on Easy and Medium and any frequency on Hard', () => {
    expect(easy.targetKind).toBe('tempered');
    expect(medium.targetKind).toBe('tempered');
    expect(hard.targetKind).toBe('continuous');
  });

  it('lets only Easy replay the target', () => {
    expect([easy.canReplay, medium.canReplay, hard.canReplay]).toEqual([true, false, false]);
  });

  it('plays the target for a shorter time on Hard', () => {
    expect(easy.targetDurationMs).toBe(1400);
    expect(medium.targetDurationMs).toBe(1400);
    expect(hard.targetDurationMs).toBe(800);
    expect(hard.targetDurationMs / easy.targetDurationMs).toBeCloseTo(0.57, 1);
  });

  it('moves the knob in whole semitones for notes and in 5 cents for any frequency', () => {
    expect(easy.knobStep).toBe(1);
    expect(medium.knobStep).toBe(1);
    expect(hard.knobStep).toBe(CONTINUOUS_KNOB_STEP);
    expect(CONTINUOUS_KNOB_STEP).toBe(0.05);
  });

  it('keeps the large step of a stepped knob on its grid', () => {
    for (const difficulty of [easy, medium]) {
      expect(difficulty.knobLargeStep % difficulty.knobStep).toBe(0);
    }
  });

  it('hands the knob over a breath after the target ends', () => {
    expect(listenPhaseMs(easy)).toBe(1400 + LISTEN_BREATH_MS);
    expect(listenPhaseMs(hard)).toBe(800 + LISTEN_BREATH_MS);
  });

  it('starts on Medium', () => {
    expect(DEFAULT_DIFFICULTY_ID).toBe('medium');
  });

  it('recognises level ids', () => {
    expect(isDifficultyId('hard')).toBeTrue();
    expect(isDifficultyId('nightmare')).toBeFalse();
    expect(isDifficultyId(null)).toBeFalse();
    expect(isDifficultyId(undefined)).toBeFalse();
  });
});
