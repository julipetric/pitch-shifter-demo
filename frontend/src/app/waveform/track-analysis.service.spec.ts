import { TestBed } from '@angular/core/testing';
import { measurePeaks, PEAK_COUNT, TrackAnalysisService } from './track-analysis.service';

const TRACK_URL = 'https://audio.test/track.wav';
const OTHER_URL = 'https://audio.test/other.wav';

/** A mono 16-bit WAV file holding `seconds` of a sine wave at `hz`. */
function sineWav(hz: number, seconds: number, sampleRate = 16_000): ArrayBuffer {
  const frames = Math.round(seconds * sampleRate);
  const bytes = new ArrayBuffer(44 + frames * 2);
  const view = new DataView(bytes);
  const text = (offset: number, value: string) => {
    for (let i = 0; i < value.length; i++) view.setUint8(offset + i, value.charCodeAt(i));
  };
  text(0, 'RIFF');
  view.setUint32(4, 36 + frames * 2, true);
  text(8, 'WAVE');
  text(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  text(36, 'data');
  view.setUint32(40, frames * 2, true);
  for (let n = 0; n < frames; n++) {
    view.setInt16(44 + n * 2, Math.round(Math.sin((2 * Math.PI * hz * n) / sampleRate) * 0.5 * 32767), true);
  }
  return bytes;
}

/** Waits until `condition` holds, checking between macrotasks. */
async function until(condition: () => boolean, timeoutMs = 5000): Promise<void> {
  const deadline = performance.now() + timeoutMs;
  while (!condition()) {
    if (performance.now() > deadline) throw new Error('Timed out');
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
}

describe('measurePeaks', () => {
  const buffer = (channels: number[][]) => {
    const context = new OfflineAudioContext(channels.length, channels[0].length, 8000);
    const result = context.createBuffer(channels.length, channels[0].length, 8000);
    channels.forEach((samples, channel) => result.getChannelData(channel).set(samples));
    return result;
  };

  it('keeps the loudest sample of each slice over all channels, the loudest slice at 1', () => {
    const peaks = measurePeaks(
      buffer([
        [0.1, -0.2, 0, 0.4],
        [0, 0, -0.8, 0],
      ]),
      2,
    );

    expect(peaks[0]).toBeCloseTo(0.25, 6);
    expect(peaks[1]).toBe(1);
  });

  it('gives zeros for silence', () => {
    expect(Array.from(measurePeaks(buffer([[0, 0, 0, 0]]), 2))).toEqual([0, 0]);
  });
});

describe('TrackAnalysisService', () => {
  let service: TrackAnalysisService;
  let fetchSpy: jasmine.Spy<typeof fetch>;

  beforeEach(() => {
    fetchSpy = spyOn(window, 'fetch').and.callFake(() => Promise.resolve(new Response(sineWav(440, 1))));
    service = TestBed.inject(TrackAnalysisService);
  });

  afterEach(() => service.ngOnDestroy());

  it('fetches and decodes the track, then colours it by frequency', async () => {
    service.load(TRACK_URL);
    expect(service.state()).toEqual({ status: 'loading', url: TRACK_URL });

    await until(() => service.state().status === 'ready');
    const state = service.state();
    if (state.status !== 'ready') throw new Error('Not ready');
    expect(state.analysis.durationSeconds).toBeCloseTo(1, 2);
    expect(state.analysis.peaks.length).toBe(PEAK_COUNT);
    expect(Math.max(...state.analysis.peaks)).toBe(1);

    await until(() => !service.analysing());
    const frequencies = service.frequencyBySegment();
    expect(frequencies.length).toBe(service.segmentCount);
    expect(Math.abs((frequencies[10] ?? 0) - 440)).toBeLessThan(8);
    expect(service.analysedChunks()).toBeGreaterThan(0);
  });

  it('downloads a track once however many lanes ask for it', async () => {
    service.load(TRACK_URL);
    service.load(TRACK_URL);
    await until(() => service.state().status === 'ready');
    service.load(TRACK_URL);

    expect(fetchSpy).toHaveBeenCalledTimes(1);
  });

  it('reports an error when the track cannot be fetched, and loads it again when asked', async () => {
    fetchSpy.and.callFake(() => Promise.resolve(new Response('Not found', { status: 404 })));

    service.load(TRACK_URL);
    await until(() => service.state().status !== 'loading');
    expect(service.state()).toEqual({ status: 'error', url: TRACK_URL });

    fetchSpy.and.callFake(() => Promise.resolve(new Response(sineWav(440, 1))));
    service.load(TRACK_URL);
    await until(() => service.state().status === 'ready');
  });

  it('reports an error when the file does not decode', async () => {
    fetchSpy.and.callFake(() => Promise.resolve(new Response('not audio')));

    service.load(TRACK_URL);
    await until(() => service.state().status !== 'loading');

    expect(service.state().status).toBe('error');
  });

  it('cancels the download of a track replaced by another', async () => {
    service.load(TRACK_URL);
    const signal = fetchSpy.calls.mostRecent().args[1]?.signal;

    service.load(OTHER_URL);

    expect(signal?.aborted).toBeTrue();
    await until(() => service.state().status === 'ready');
    const state = service.state();
    expect(state.status === 'ready' && state.analysis.url).toBe(OTHER_URL);
  });
});
