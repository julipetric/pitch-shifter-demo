import {
  frequencyToSpectralPosition,
  SPECTRAL_MAX_HZ,
  SPECTRAL_MIN_HZ,
  SPECTRAL_POSITION_PER_SEMITONE,
  SPECTRAL_STOPS,
  spectralColor,
  spectralPositionToFrequency,
  spectralRgb,
} from './spectral-palette';

/** WCAG relative luminance of an sRGB colour. */
function luminance([r, g, b]: readonly [number, number, number]): number {
  const linear = (c: number) => {
    const v = c / 255;
    return v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4);
  };
  return 0.2126 * linear(r) + 0.7152 * linear(g) + 0.0722 * linear(b);
}

/** OKLab colour of an sRGB colour. */
function oklab([r, g, b]: readonly [number, number, number]): [number, number, number] {
  const linear = (c: number) => {
    const v = c / 255;
    return v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4);
  };
  const l = Math.cbrt(0.4122214708 * linear(r) + 0.5363325363 * linear(g) + 0.0514459929 * linear(b));
  const m = Math.cbrt(0.2119034982 * linear(r) + 0.6806995451 * linear(g) + 0.1073969566 * linear(b));
  const s = Math.cbrt(0.0883024619 * linear(r) + 0.2817188376 * linear(g) + 0.6299787005 * linear(b));
  return [
    0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
    1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
    0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s,
  ];
}

/** Distance between two sRGB colours in OKLab, times 100 (about 2 is the smallest visible step). */
function deltaE(a: readonly [number, number, number], b: readonly [number, number, number]): number {
  const [la, aa, ba] = oklab(a);
  const [lb, ab, bb] = oklab(b);
  return 100 * Math.hypot(la - lb, aa - ab, ba - bb);
}

function hexToRgb(hex: string): [number, number, number] {
  const value = Number.parseInt(hex.slice(1), 16);
  return [(value >> 16) & 0xff, (value >> 8) & 0xff, value & 0xff];
}

describe('spectral palette', () => {
  describe('range', () => {
    it('spans five octaves, from 40 Hz to 1.28 kHz', () => {
      expect(SPECTRAL_MIN_HZ).toBe(40);
      expect(SPECTRAL_MAX_HZ).toBe(1280);
      expect(Math.log2(SPECTRAL_MAX_HZ / SPECTRAL_MIN_HZ)).toBeCloseTo(5, 10);
    });

    it('moves a colour a fifth of the way along the scale per octave', () => {
      expect(SPECTRAL_POSITION_PER_SEMITONE * 12).toBeCloseTo(0.2, 10);
    });
  });

  describe('frequencyToSpectralPosition', () => {
    it('places the ends of the range at 0 and 1', () => {
      expect(frequencyToSpectralPosition(SPECTRAL_MIN_HZ)).toBe(0);
      expect(frequencyToSpectralPosition(SPECTRAL_MAX_HZ)).toBeCloseTo(1, 10);
    });

    it('clamps frequencies outside the range', () => {
      expect(frequencyToSpectralPosition(10)).toBe(0);
      expect(frequencyToSpectralPosition(22_050)).toBe(1);
      expect(frequencyToSpectralPosition(30)).toBe(0);
    });

    it('maps zero, negative and non-finite input to the low end', () => {
      expect(frequencyToSpectralPosition(0)).toBe(0);
      expect(frequencyToSpectralPosition(-440)).toBe(0);
      expect(frequencyToSpectralPosition(Number.NaN)).toBe(0);
      expect(frequencyToSpectralPosition(Number.POSITIVE_INFINITY)).toBe(0);
    });

    it('gives every octave the same distance', () => {
      const low = frequencyToSpectralPosition(80) - frequencyToSpectralPosition(40);
      const high = frequencyToSpectralPosition(1280) - frequencyToSpectralPosition(640);

      expect(low).toBeCloseTo(high, 10);
      expect(low).toBeCloseTo(SPECTRAL_POSITION_PER_SEMITONE * 12, 10);
    });
  });

  it('converts positions back to frequencies', () => {
    for (const hz of [60, 440, 700, 1200]) {
      expect(spectralPositionToFrequency(frequencyToSpectralPosition(hz))).toBeCloseTo(hz, 6);
    }
    expect(spectralPositionToFrequency(-1)).toBe(SPECTRAL_MIN_HZ);
    expect(spectralPositionToFrequency(2)).toBeCloseTo(SPECTRAL_MAX_HZ, 6);
  });

  describe('colours', () => {
    it('starts and ends on the first and last stops', () => {
      expect(spectralRgb(0)).toEqual(hexToRgb(SPECTRAL_STOPS[0]));
      expect(spectralRgb(1)).toEqual(hexToRgb(SPECTRAL_STOPS[SPECTRAL_STOPS.length - 1]));
    });

    it('gets brighter from low to high frequencies', () => {
      // 8-bit channels make the luminance of neighbouring table entries jitter by about 0.001
      // where the scale rises slowly, so it is compared at a coarser step than the table's.
      let previous = -1;
      for (let i = 0; i <= 16; i++) {
        const current = luminance(spectralRgb(i / 16));
        expect(current).toBeGreaterThanOrEqual(previous);
        previous = current;
      }
    });

    it('rises in OKLab lightness, from at least 0.5 to at most 0.95, at every stop and in between', () => {
      const stops = SPECTRAL_STOPS.map((hex) => oklab(hexToRgb(hex))[0]);
      for (let i = 1; i < stops.length; i++) expect(stops[i]).toBeGreaterThan(stops[i - 1]);
      expect(stops[0]).toBeGreaterThanOrEqual(0.5);
      expect(stops[stops.length - 1]).toBeLessThanOrEqual(0.95);

      let previous = -1;
      for (let i = 0; i <= 255; i++) {
        const lightness = oklab(spectralRgb(i / 255))[0];
        expect(lightness).toBeGreaterThanOrEqual(previous - 0.004);
        previous = lightness;
      }
    });

    it('keeps every stop inside the sRGB gamut and vivid', () => {
      for (const hex of SPECTRAL_STOPS) {
        expect(hex).toMatch(/^#[0-9a-f]{6}$/);
        const [, a, b] = oklab(hexToRgb(hex));
        expect(Math.hypot(a, b)).toBeGreaterThan(0.1);
      }
    });

    it('sweeps a wide range of hues, azure to yellow, without dull passages', () => {
      let previousHue = -1;
      let sweep = 0;
      for (let i = 0; i <= 255; i++) {
        const [, a, b] = oklab(spectralRgb(i / 255));
        expect(Math.hypot(a, b)).withContext(`position ${i / 255}`).toBeGreaterThan(0.1);
        const hue = ((Math.atan2(b, a) * 180) / Math.PI + 360) % 360;
        if (previousHue >= 0) sweep += ((((hue - previousHue) % 360) + 540) % 360) - 180;
        previousHue = hue;
      }
      expect(sweep).toBeGreaterThan(200);
    });

    it('changes smoothly: neighbouring entries of the table differ by less than a visible step', () => {
      for (let i = 1; i <= 255; i++) {
        expect(deltaE(spectralRgb((i - 1) / 255), spectralRgb(i / 255))).toBeLessThan(2);
      }
    });

    it('makes a shift of twelve semitones clearly visible anywhere along the scale', () => {
      const octave = SPECTRAL_POSITION_PER_SEMITONE * 12;
      for (let position = 0; position <= 1 - octave + 1e-9; position += 0.05) {
        expect(deltaE(spectralRgb(position), spectralRgb(position + octave))).toBeGreaterThan(10);
      }
    });

    it('is mirrored by the --spectral-0 to --spectral-4 custom properties of the stylesheet', () => {
      const root = getComputedStyle(document.documentElement);
      SPECTRAL_STOPS.forEach((hex, i) => {
        expect(root.getPropertyValue(`--spectral-${i}`).trim().toLowerCase()).toBe(hex);
      });
    });

    it('formats opaque and translucent CSS colours', () => {
      const [r, g, b] = hexToRgb(SPECTRAL_STOPS[0]);

      expect(spectralColor(0)).toBe(`rgb(${r} ${g} ${b})`);
      expect(spectralColor(0, 0.5)).toBe(`rgb(${r} ${g} ${b} / 0.5)`);
    });

    it('clamps positions outside 0 to 1', () => {
      expect(spectralColor(-3)).toBe(spectralColor(0));
      expect(spectralColor(7)).toBe(spectralColor(1));
      expect(spectralColor(Number.NaN)).toBe(spectralColor(0));
    });
  });
});
