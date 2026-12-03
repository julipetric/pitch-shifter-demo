/**
 * Measurements on rendered audio for the DSP specs. Not part of the app bundle.
 */

/** Distance in cents from `reference` to `hz`: 100 cents per semitone. */
export function cents(hz: number, reference: number): number {
  return 1200 * Math.log2(hz / reference);
}

/** A sine of `hz` at `amplitude`, `length` samples long, starting at phase 0. */
export function sine(hz: number, sampleRate: number, length: number, amplitude = 0.5): Float32Array {
  const samples = new Float32Array(length);
  const step = (2 * Math.PI * hz) / sampleRate;
  for (let i = 0; i < length; i++) samples[i] = amplitude * Math.sin(step * i);
  return samples;
}

/** Uniform white noise in ±`amplitude`, reproducible for a given `seed` (xorshift32). */
export function noise(length: number, amplitude = 0.5, seed = 0x9e3779b9): Float32Array {
  const samples = new Float32Array(length);
  let state = seed | 0 || 1;
  for (let i = 0; i < length; i++) {
    state ^= state << 13;
    state ^= state >>> 17;
    state ^= state << 5;
    samples[i] = amplitude * ((state >>> 0) / 0x100000000 * 2 - 1);
  }
  return samples;
}

/**
 * Frequency (Hz) of the strongest spectral peak in `samples[start…]`.
 *
 * Takes the largest power-of-two FFT that fits (up to 2^16 samples) under a Hann window, finds
 * the loudest bin above DC and refines it with a parabola through the log magnitudes of the bin
 * and its neighbours. A Hann main lobe is close to a parabola on that scale, so the estimate
 * lands within a few hundredths of a bin: well under a cent for the tones the specs measure.
 */
export function peakFrequency(samples: Float32Array, sampleRate: number, start = 0): number {
  const available = samples.length - start;
  let size = 1;
  while (size * 2 <= available && size < 1 << 16) size *= 2;
  const re = new Float64Array(size);
  const im = new Float64Array(size);
  for (let i = 0; i < size; i++) re[i] = samples[start + i] * (0.5 - 0.5 * Math.cos((2 * Math.PI * i) / size));
  fft(re, im);

  const magnitude = (bin: number) => Math.log(Math.hypot(re[bin], im[bin]) + 1e-30);
  let peak = 1;
  for (let bin = 2; bin < size / 2; bin++) {
    if (Math.hypot(re[bin], im[bin]) > Math.hypot(re[peak], im[peak])) peak = bin;
  }
  const below = magnitude(peak - 1);
  const centre = magnitude(peak);
  const above = magnitude(peak + 1);
  const curvature = below - 2 * centre + above;
  const offset = curvature < 0 ? (0.5 * (below - above)) / curvature : 0;
  return ((peak + offset) * sampleRate) / size;
}

/** Largest absolute difference between consecutive samples of `samples[start…]`. */
export function largestStep(samples: Float32Array, start = 1): number {
  let largest = 0;
  for (let i = Math.max(1, start); i < samples.length; i++) largest = Math.max(largest, Math.abs(samples[i] - samples[i - 1]));
  return largest;
}

/** In-place iterative radix-2 FFT; the length must be a power of two. */
function fft(re: Float64Array, im: Float64Array): void {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) {
      [re[i], re[j]] = [re[j], re[i]];
      [im[i], im[j]] = [im[j], im[i]];
    }
  }
  for (let length = 2; length <= n; length <<= 1) {
    const angle = (-2 * Math.PI) / length;
    const stepRe = Math.cos(angle);
    const stepIm = Math.sin(angle);
    for (let i = 0; i < n; i += length) {
      let wRe = 1;
      let wIm = 0;
      for (let k = 0; k < length / 2; k++) {
        const a = i + k;
        const b = a + length / 2;
        const tRe = re[b] * wRe - im[b] * wIm;
        const tIm = re[b] * wIm + im[b] * wRe;
        re[b] = re[a] - tRe;
        im[b] = im[a] - tIm;
        re[a] += tRe;
        im[a] += tIm;
        const nextRe = wRe * stepRe - wIm * stepIm;
        wIm = wRe * stepIm + wIm * stepRe;
        wRe = nextRe;
      }
    }
  }
}
