import { inject, Injectable, OnDestroy, signal } from '@angular/core';
import { WaveformFrequencyService } from './waveform-frequency.service';

/**
 * Sample rate the track is decoded at for the waveforms. The bars and the frequency analysis
 * both read this buffer: its 4 kHz limit lies above the dominant frequencies of music, and
 * 2048-sample FFT windows resolve 3.9 Hz, fine enough to tell bass notes apart.
 */
export const DECODE_SAMPLE_RATE = 8000;
/**
 * Slices of the track the bars are measured from. Each bar takes the loudest of the slices it
 * covers; a lane 4000 device pixels wide holds about 1300 bars, well under this.
 */
export const PEAK_COUNT = 8192;

/** A decoded track, reduced to what the waveform lanes draw. */
export interface TrackAnalysis {
  readonly url: string;
  readonly durationSeconds: number;
  /**
   * Loudest absolute sample, over all channels, of each of {@link PEAK_COUNT} equal slices of
   * the track, scaled so that the loudest slice is 1.
   */
  readonly peaks: Float32Array;
}

export type TrackAnalysisState =
  | { readonly status: 'idle' }
  | { readonly status: 'loading'; readonly url: string }
  | { readonly status: 'ready'; readonly analysis: TrackAnalysis }
  | { readonly status: 'error'; readonly url: string };

/**
 * Fetches and decodes a track once for every waveform lane, then finds the dominant frequency
 * of each of its segments with {@link WaveformFrequencyService}.
 *
 * The lanes share the result: the original lane draws it as is, and the processed lane draws
 * the same bars in colours shifted by the processing. The download is separate from the
 * `<audio>` element's own range requests. The frequency analysis runs in chunks that yield to
 * the main thread, and {@link analysedChunks} changes after each one so the lanes can repaint.
 */
@Injectable({ providedIn: 'root' })
export class TrackAnalysisService implements OnDestroy {
  private readonly frequencies = inject(WaveformFrequencyService);
  private readonly current = signal<TrackAnalysisState>({ status: 'idle' });
  private readonly colouring = signal(false);
  private readonly chunks = signal(0);

  readonly state = this.current.asReadonly();
  /** True while the frequency analysis of the loaded track runs. */
  readonly analysing = this.colouring.asReadonly();
  /** Chunks of segments analysed so far; changes after every chunk. */
  readonly analysedChunks = this.chunks.asReadonly();

  private controller: AbortController | null = null;

  /** Number of time segments the frequency analysis splits the track into. */
  get segmentCount(): number {
    return this.frequencies.numFreqSegments;
  }

  /**
   * Starts loading `url`. Loading the URL already loaded or loading does nothing, so every lane
   * can ask for its track; a URL that failed loads again. Another URL replaces the current one
   * and cancels its download and analysis.
   */
  load(url: string): void {
    const state = this.current();
    if ((state.status === 'loading' && state.url === url) || (state.status === 'ready' && state.analysis.url === url)) {
      return;
    }
    this.cancel();
    const controller = new AbortController();
    this.controller = controller;
    this.current.set({ status: 'loading', url });
    void this.run(url, controller.signal);
  }

  /** Dominant frequency (Hz) of each segment; `undefined` for segments not analysed yet. */
  frequencyBySegment(): readonly (number | undefined)[] {
    return this.frequencies.getFrequencyBySegment();
  }

  ngOnDestroy(): void {
    this.cancel();
  }

  private async run(url: string, signal: AbortSignal): Promise<void> {
    let buffer: AudioBuffer;
    try {
      const response = await fetch(url, { signal });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      buffer = await decode(await response.arrayBuffer());
    } catch {
      if (!signal.aborted) this.current.set({ status: 'error', url });
      return;
    }
    if (signal.aborted) return;
    this.current.set({
      status: 'ready',
      analysis: { url, durationSeconds: buffer.duration, peaks: measurePeaks(buffer, PEAK_COUNT) },
    });
    this.colouring.set(true);
    try {
      await this.frequencies.computeFrequencyBySegment(buffer, {
        signal,
        onChunkDone: () => this.chunks.update((count) => count + 1),
      });
    } catch {
      // The segments left unanalysed keep the neutral colour; the waveform stays usable.
    } finally {
      if (!signal.aborted) this.colouring.set(false);
    }
  }

  private cancel(): void {
    this.controller?.abort();
    this.controller = null;
    this.frequencies.reset();
    this.colouring.set(false);
    this.chunks.set(0);
  }
}

/**
 * Decodes an encoded file at {@link DECODE_SAMPLE_RATE}. An offline context decodes without a
 * user gesture and never opens the audio device.
 */
function decode(encoded: ArrayBuffer): Promise<AudioBuffer> {
  return new OfflineAudioContext(1, 1, DECODE_SAMPLE_RATE).decodeAudioData(encoded);
}

/**
 * Loudest absolute sample, over all channels, of each of `count` equal slices of `buffer`,
 * scaled so that the loudest slice is 1. A silent buffer gives all zeros.
 */
export function measurePeaks(buffer: AudioBuffer, count: number): Float32Array {
  const peaks = new Float32Array(count);
  const length = buffer.length;
  if (length === 0 || count === 0) return peaks;
  for (let channel = 0; channel < buffer.numberOfChannels; channel++) {
    const samples = buffer.getChannelData(channel);
    for (let i = 0; i < count; i++) {
      const start = Math.floor((i * length) / count);
      const end = Math.min(length, Math.max(start + 1, Math.floor(((i + 1) * length) / count)));
      let peak = peaks[i];
      for (let j = start; j < end; j++) {
        const sample = Math.abs(samples[j]);
        if (sample > peak) peak = sample;
      }
      peaks[i] = peak;
    }
  }
  let loudest = 0;
  for (let i = 0; i < count; i++) if (peaks[i] > loudest) loudest = peaks[i];
  if (loudest > 0) for (let i = 0; i < count; i++) peaks[i] /= loudest;
  return peaks;
}
