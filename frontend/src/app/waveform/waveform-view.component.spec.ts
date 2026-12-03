import { ApplicationRef, signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { frequencyToSpectralPosition, SPECTRAL_POSITION_PER_SEMITONE, spectralRgb } from '../visual/spectral-palette';
import { PEAK_COUNT, TrackAnalysisService, TrackAnalysisState } from './track-analysis.service';
import { WaveformViewComponent } from './waveform-view.component';

const TRACK_URL = 'audio/track.mp3';
const LOADING_TEXT = 'Decoding audio…';
const ERROR_TEXT = 'Couldn’t load this waveform.';
const COLOURING_TEXT = 'Colouring by frequency…';
const SEGMENTS = 128;

/** Stands in for the shared analysis: the test sets its state, peaks and frequencies. */
class FakeTrackAnalysis {
  readonly state = signal<TrackAnalysisState>({ status: 'idle' });
  readonly analysing = signal(false);
  readonly analysedChunks = signal(0);
  readonly segmentCount = SEGMENTS;
  readonly load = jasmine.createSpy('load');
  frequencies: (number | undefined)[] = [];

  frequencyBySegment(): readonly (number | undefined)[] {
    return this.frequencies;
  }

  finish(peaks = new Float32Array(PEAK_COUNT).fill(0.5), durationSeconds = 90): void {
    this.state.set({ status: 'ready', analysis: { url: TRACK_URL, durationSeconds, peaks } });
  }

  /** Reports another analysed chunk, as the real service does after each one. */
  colour(frequencies: (number | undefined)[]): void {
    this.frequencies = frequencies;
    this.analysedChunks.update((count) => count + 1);
  }
}

/** Waits for `count` animation frames, so resize observations and scheduled paints land. */
async function frames(count = 3): Promise<void> {
  for (let i = 0; i < count; i++) await new Promise((resolve) => requestAnimationFrame(resolve));
}

/** Alpha of one canvas pixel. */
function alphaAt(ctx: CanvasRenderingContext2D, x: number, y: number): number {
  return ctx.getImageData(x, y, 1, 1).data[3];
}

/** x of the first pixel of row `y` in [from, to) with at least `minAlpha`, or -1. */
function firstX(ctx: CanvasRenderingContext2D, y: number, from: number, to: number, minAlpha: number): number {
  for (let x = from; x < to; x++) {
    if (alphaAt(ctx, x, y) >= minAlpha) return x;
  }
  return -1;
}

/** Colour of the first fully opaque pixel of row `y` in [from, to). */
function opaqueColor(ctx: CanvasRenderingContext2D, y: number, from: number, to: number): number[] {
  const x = firstX(ctx, y, from, to, 255);
  if (x < 0) return [];
  const [r, g, b] = ctx.getImageData(x, y, 1, 1).data;
  return [r, g, b];
}

function translateX(element: HTMLElement): number {
  const match = /translateX\((-?[\d.]+)px\)/.exec(element.style.transform);
  return match ? Number(match[1]) : Number.NaN;
}

describe('WaveformViewComponent', () => {
  let fixture: ComponentFixture<WaveformViewComponent>;
  let tracks: FakeTrackAnalysis;

  const host = () => fixture.nativeElement as HTMLElement;
  const lane = () => host().querySelector('[role="img"]') as HTMLElement;
  const canvas = () => host().querySelector('canvas') as HTMLCanvasElement;
  const ctx = () => canvas().getContext('2d') as CanvasRenderingContext2D;
  const hoverLayer = () => host().querySelector('.hover') as HTMLElement;
  const hoverTime = () => host().querySelector('.hover-time') as HTMLElement;
  const text = () => host().textContent ?? '';

  /** Runs change detection and then the after-render hooks, as a browser frame does. */
  const renderView = () => {
    fixture.detectChanges();
    TestBed.inject(ApplicationRef).tick();
  };

  /** Shows the track as decoded and lets the canvas size itself and paint. */
  const showTrack = async (peaks?: Float32Array<ArrayBuffer>) => {
    tracks.finish(peaks);
    renderView();
    await frames();
  };

  /** The lane spans 400 px from x = 100. */
  const stubLaneRect = () => spyOn(lane(), 'getBoundingClientRect').and.returnValue(new DOMRect(100, 0, 400, 80));

  const pointer = (type: string, clientX: number, pointerType = 'mouse') =>
    lane().dispatchEvent(new PointerEvent(type, { clientX, clientY: 20, pointerType, bubbles: true }));

  const click = (clientX: number) =>
    lane().dispatchEvent(new MouseEvent('click', { clientX, clientY: 20, button: 0, bubbles: true }));

  const seeks = () => {
    const fractions: number[] = [];
    fixture.componentInstance.seek.subscribe((fraction) => fractions.push(fraction));
    return fractions;
  };

  /** Half the segments analysed at `hz`, the rest not yet. */
  const firstHalfAt = (hz: number) => {
    const frequencies: (number | undefined)[] = new Array(SEGMENTS);
    frequencies.fill(hz, 0, SEGMENTS / 2);
    return frequencies;
  };

  beforeEach(() => {
    tracks = new FakeTrackAnalysis();
    TestBed.configureTestingModule({
      imports: [WaveformViewComponent],
      providers: [{ provide: TrackAnalysisService, useValue: tracks }],
    });
    fixture = TestBed.createComponent(WaveformViewComponent);
    // 300 × 60 CSS pixels: 100 bars of 2 px with 1 px gaps, at the test browser's pixel ratio of 1.
    host().style.width = '300px';
    host().style.height = '60px';
    fixture.componentRef.setInput('src', TRACK_URL);
    fixture.componentRef.setInput('durationSeconds', 200);
    fixture.componentRef.setInput('ariaLabel', 'Original waveform');
  });

  describe('loading', () => {
    it('asks the shared analysis for its track', () => {
      renderView();

      expect(tracks.load).toHaveBeenCalledOnceWith(TRACK_URL);
    });

    it('presents the lane as an image named by ariaLabel, with its overlays hidden', () => {
      renderView();

      expect(lane().getAttribute('role')).toBe('img');
      expect(lane().getAttribute('aria-label')).toBe('Original waveform');
      expect(lane().hasAttribute('tabindex')).toBeFalse();
      expect(host().querySelector('.shade')?.getAttribute('aria-hidden')).toBe('true');
      expect(hoverLayer().getAttribute('aria-hidden')).toBe('true');
    });

    it('shows a skeleton and the loading label until the track is decoded', async () => {
      fixture.componentRef.setInput('loadingLabel', 'Fetching the recording…');
      renderView();

      expect(text()).toContain('Fetching the recording…');
      expect(host().querySelector('.skeleton')).not.toBeNull();
      expect(lane().getAttribute('aria-busy')).toBe('true');

      await showTrack();

      expect(text()).not.toContain('Fetching the recording…');
      expect(host().querySelector('.skeleton')).toBeNull();
      expect(lane().hasAttribute('aria-busy')).toBeFalse();
    });

    it('shows an error when the track cannot be fetched or decoded', () => {
      tracks.state.set({ status: 'error', url: TRACK_URL });
      renderView();

      expect(text()).toContain(ERROR_TEXT);
      expect(text()).not.toContain(LOADING_TEXT);
    });

    it('keeps loading while the shared analysis holds another track', () => {
      tracks.state.set({ status: 'error', url: 'audio/other.mp3' });
      renderView();

      expect(text()).toContain(LOADING_TEXT);
    });
  });

  describe('bars', () => {
    it('shows the colouring chip while the analysis runs', async () => {
      tracks.analysing.set(true);
      await showTrack();
      expect(text()).toContain(COLOURING_TEXT);

      tracks.analysing.set(false);
      fixture.detectChanges();
      expect(text()).not.toContain(COLOURING_TEXT);
    });

    it('draws analysed segments in their spectral colour and the others in the neutral colour', async () => {
      await showTrack();
      tracks.colour(firstHalfAt(440));
      fixture.detectChanges();
      await frames(1);

      expect(opaqueColor(ctx(), 30, 60, 75)).toEqual([...spectralRgb(frequencyToSpectralPosition(440))]);
      expect(opaqueColor(ctx(), 30, 225, 240)).toEqual([0x3b, 0x3b, 0x4d]);
    });

    it('moves the colours along the scale by the semitone shift, without loading anything again', async () => {
      tracks.frequencies = firstHalfAt(440);
      await showTrack();

      fixture.componentRef.setInput('semitoneShift', 12);
      fixture.detectChanges();
      await frames(1);

      const shifted = frequencyToSpectralPosition(440) + 12 * SPECTRAL_POSITION_PER_SEMITONE;
      expect(opaqueColor(ctx(), 30, 60, 75)).toEqual([...spectralRgb(shifted)]);
      expect(tracks.load).toHaveBeenCalledTimes(1);
    });

    it('keeps silent segments at the bottom of the scale whatever the shift', async () => {
      tracks.frequencies = new Array(SEGMENTS).fill(0);
      fixture.componentRef.setInput('semitoneShift', 12);
      await showTrack();

      expect(opaqueColor(ctx(), 30, 60, 75)).toEqual([...spectralRgb(0)]);
    });

    it('mirrors the bars around the centre line, the loudest spanning the bar height', async () => {
      const peaks = new Float32Array(PEAK_COUNT);
      peaks.fill(1, PEAK_COUNT / 2);
      await showTrack(peaks);

      const loud = firstX(ctx(), 30, 225, 240, 255);
      // A silent bar is a dot as tall as it is wide, so its rounded edge is never fully opaque.
      const quiet = firstX(ctx(), 30, 60, 75, 1);

      expect(loud).toBeGreaterThanOrEqual(0);
      expect(alphaAt(ctx(), loud, 5)).toBeGreaterThan(0);
      expect(Math.abs(alphaAt(ctx(), loud, 5) - alphaAt(ctx(), loud, 54))).toBeLessThanOrEqual(2);
      expect(alphaAt(ctx(), loud, 1)).toBe(0);
      expect(alphaAt(ctx(), loud, 58)).toBe(0);

      expect(quiet).toBeGreaterThanOrEqual(0);
      expect(alphaAt(ctx(), quiet, 20)).toBe(0);
      expect(alphaAt(ctx(), quiet, 40)).toBe(0);
    });

    it('sizes the canvas to the lane in device pixels', async () => {
      await showTrack();

      expect(canvas().width).toBe(300);
      expect(canvas().height).toBe(60);
    });
  });

  describe('playback position', () => {
    it('moves the shade and its playhead with the inherited --wf-progress', async () => {
      await showTrack();
      const shade = host().querySelector('.shade') as HTMLElement;

      host().style.setProperty('--wf-progress', '0.25');

      expect(shade.offsetWidth).toBeGreaterThan(0);
      const offset = new DOMMatrixReadOnly(getComputedStyle(shade).transform).m41;
      expect(offset).toBeCloseTo(shade.offsetWidth * 0.25, 0);
    });

    it('keeps the shade in front of the bars', async () => {
      await showTrack();
      // Ends the fade-in: while it runs, the canvas's opacity stacks it on its own.
      canvas().style.transition = 'none';
      expect(getComputedStyle(canvas()).opacity).toBe('1');

      const rect = lane().getBoundingClientRect();
      const hit = document.elementFromPoint(rect.left + rect.width / 2, rect.top + rect.height / 2);

      expect(hit).toBe(host().querySelector('.shade'));
    });
  });

  describe('pointer', () => {
    it('emits the clicked fraction of the track', async () => {
      await showTrack();
      stubLaneRect();
      const fractions = seeks();

      click(200);

      expect(fractions).toEqual([0.25]);
    });

    it('ignores clicks while the track is loading', () => {
      renderView();
      stubLaneRect();
      const fractions = seeks();

      click(200);

      expect(fractions).toEqual([]);
    });

    it('takes a press that moved more than a few pixels for a drag, not a click', async () => {
      await showTrack();
      stubLaneRect();
      const fractions = seeks();

      pointer('pointerdown', 150);
      click(260);
      pointer('pointerdown', 150);
      click(152);

      expect(fractions).toEqual([0.13]);
    });

    it('shows the time under the pointer as m:ss and hides it when the pointer leaves', async () => {
      await showTrack();
      stubLaneRect();

      pointer('pointermove', 300);

      expect(hoverTime().textContent).toBe('1:40');
      expect(getComputedStyle(hoverLayer()).visibility).toBe('visible');

      pointer('pointerleave', 300);

      expect(getComputedStyle(hoverLayer()).visibility).toBe('hidden');
    });

    it('keeps the hover time inside the lane at both ends', async () => {
      await showTrack();
      stubLaneRect();

      pointer('pointermove', 500);
      expect(hoverTime().textContent).toBe('3:20');
      expect(translateX(hoverTime()) + hoverTime().offsetWidth).toBeLessThanOrEqual(396.5);

      pointer('pointermove', 100);
      expect(hoverTime().textContent).toBe('0:00');
      expect(translateX(hoverTime())).toBeGreaterThanOrEqual(4);
    });

    it('takes the decoded duration while the timeline duration is unknown', async () => {
      fixture.componentRef.setInput('durationSeconds', 0);
      await showTrack();
      stubLaneRect();

      pointer('pointermove', 300);

      expect(hoverTime().textContent).toBe('0:45');
    });

    it('shows no hover time while loading or for touch input', async () => {
      renderView();
      stubLaneRect();

      pointer('pointermove', 300);
      expect(getComputedStyle(hoverLayer()).visibility).toBe('hidden');

      await showTrack();
      pointer('pointermove', 300, 'touch');
      expect(getComputedStyle(hoverLayer()).visibility).toBe('hidden');
    });
  });

  describe('destroy', () => {
    it('releases its observers and listeners', async () => {
      const disconnect = spyOn(ResizeObserver.prototype, 'disconnect').and.callThrough();
      await showTrack();

      expect(() => fixture.destroy()).not.toThrow();

      expect(disconnect).toHaveBeenCalled();
    });

    it('drops a paint scheduled before it was destroyed', async () => {
      await showTrack();
      tracks.colour(firstHalfAt(440));
      fixture.detectChanges();

      fixture.destroy();

      await expectAsync(frames(1)).toBeResolved();
    });
  });
});
