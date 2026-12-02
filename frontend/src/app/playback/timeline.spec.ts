import { clampToSource, progressFraction, tempoToRate, toPlaybackSeconds, toSourceSeconds } from './timeline';

describe('timeline', () => {
  describe('tempoToRate', () => {
    it('turns a tempo percentage into a playback rate', () => {
      expect(tempoToRate(100)).toBe(1);
      expect(tempoToRate(80)).toBe(0.8);
      expect(tempoToRate(125)).toBe(1.25);
    });

    it('plays at 1× for a tempo that cannot be a rate', () => {
      expect(tempoToRate(0)).toBe(1);
      expect(tempoToRate(-50)).toBe(1);
      expect(tempoToRate(Number.NaN)).toBe(1);
    });
  });

  describe('toPlaybackSeconds', () => {
    it('stretches source time at a slower rate and compresses it at a faster one', () => {
      expect(toPlaybackSeconds(40, 0.5)).toBe(80);
      expect(toPlaybackSeconds(125, 1.25)).toBe(100);
      expect(toPlaybackSeconds(30, 1)).toBe(30);
    });

    it('reports 0 for unusable input', () => {
      expect(toPlaybackSeconds(Number.NaN, 1)).toBe(0);
      expect(toPlaybackSeconds(10, 0)).toBe(0);
    });
  });

  describe('toSourceSeconds', () => {
    it('inverts toPlaybackSeconds', () => {
      for (const rate of [0.5, 0.75, 1, 1.25]) {
        expect(toSourceSeconds(toPlaybackSeconds(42, rate), rate)).toBeCloseTo(42, 9);
      }
    });

    it('maps a playback position back onto the recording', () => {
      expect(toSourceSeconds(80, 0.5)).toBe(40);
    });

    it('reports 0 for unusable input', () => {
      expect(toSourceSeconds(Number.POSITIVE_INFINITY, 1)).toBe(0);
      expect(toSourceSeconds(10, Number.NaN)).toBe(0);
    });
  });

  describe('progressFraction', () => {
    it('is the share of the recording before the position, whatever the rate', () => {
      expect(progressFraction(25, 100)).toBe(0.25);
      expect(progressFraction(0, 100)).toBe(0);
      expect(progressFraction(100, 100)).toBe(1);
    });

    it('stays between 0 and 1', () => {
      expect(progressFraction(-5, 100)).toBe(0);
      expect(progressFraction(150, 100)).toBe(1);
    });

    it('is 0 while the duration is unknown', () => {
      expect(progressFraction(10, 0)).toBe(0);
      expect(progressFraction(10, Number.NaN)).toBe(0);
    });
  });

  describe('clampToSource', () => {
    it('keeps a position inside the recording', () => {
      expect(clampToSource(-3, 100)).toBe(0);
      expect(clampToSource(42, 100)).toBe(42);
      expect(clampToSource(140, 100)).toBe(100);
    });

    it('is 0 while the duration is unknown', () => {
      expect(clampToSource(42, 0)).toBe(0);
    });
  });
});
