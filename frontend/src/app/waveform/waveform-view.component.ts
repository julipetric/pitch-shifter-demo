import {
  afterNextRender,
  ChangeDetectionStrategy,
  Component,
  computed,
  DestroyRef,
  effect,
  ElementRef,
  inject,
  input,
  NgZone,
  output,
  untracked,
  viewChild,
} from '@angular/core';
import { FormatTimePipe } from '../pipes/format-time.pipe';
import { frequencyToSpectralPosition, SPECTRAL_POSITION_PER_SEMITONE, spectralColor } from '../visual/spectral-palette';
import { TrackAnalysis, TrackAnalysisService } from './track-analysis.service';

/** Bar width and gap in CSS pixels; the canvas draws them in whole device pixels. */
const BAR_WIDTH_PX = 2;
const BAR_GAP_PX = 1;
/** Height of the shortest bar in CSS pixels, so silence still shows as a dotted centre line. */
const MIN_BAR_HEIGHT_PX = 2;
/** Share of the lane height the loudest bar fills, leaving room above and below its tips. */
const BAR_SPAN = 0.88;
/** Colour of the bars whose segment is not analysed yet: the `--c-line-strong` token. */
const UNANALYSED_BAR_COLOR = '#3b3b4d';
/** Opacity down the lane, applied once over all the bars: full at the core, softer at the tips. */
const FADE_STOPS: ReadonlyArray<readonly [offset: number, color: string]> = [
  [0, 'rgb(0 0 0 / 0.5)'],
  [0.35, 'rgb(0 0 0 / 1)'],
  [0.65, 'rgb(0 0 0 / 1)'],
  [1, 'rgb(0 0 0 / 0.5)'],
];
/** Pointer travel in CSS pixels between press and click beyond which the click is a drag. */
const CLICK_SLOP_PX = 4;
/** Distance in CSS pixels the hover time keeps from the ends of the lane. */
const HOVER_TIME_INSET_PX = 4;

type LoadState = 'loading' | 'ready' | 'error';

/**
 * One whole track as mirrored amplitude bars, each coloured on the spectral scale by the
 * dominant frequency of its time segment. The track is fetched, decoded and analysed once by
 * {@link TrackAnalysisService}, which every lane shares.
 *
 * `semitoneShift` moves every colour along the scale by that many semitones, so the processed
 * lane shows the original bars in the colours of the processed pitch. A shift only repaints:
 * it is cheap enough to follow a knob on every change.
 *
 * The playback position arrives as the inherited CSS custom property `--wf-progress` (0 to 1).
 * It moves a shade over the part not played yet, whose left edge is the playhead, by transform
 * alone, so the parent can update it every frame without change detection. Clicking emits
 * `seek` with the fraction of the track under the pointer, and hovering shows the time there.
 * The lane is not focusable: the transport's seek slider is the keyboard path.
 */
@Component({
  selector: 'app-waveform-view',
  templateUrl: './waveform-view.component.html',
  styleUrl: './waveform-view.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class WaveformViewComponent {
  /** URL of the track file. */
  readonly src = input.required<string>();
  /** Duration (s) of this view's timeline, for the time shown under the pointer. */
  readonly durationSeconds = input.required<number>();
  /** Semitones the colours move along the spectral scale; positive moves them up. */
  readonly semitoneShift = input(0);
  /** Accessible description of the waveform. */
  readonly ariaLabel = input.required<string>();
  /** Text shown while the track is fetched and decoded. */
  readonly loadingLabel = input('Decoding audio…');

  /** Fraction of the track (0 to 1) where the user clicked. */
  readonly seek = output<number>();

  private readonly tracks = inject(TrackAnalysisService);
  private readonly zone = inject(NgZone);
  private readonly destroyRef = inject(DestroyRef);
  private readonly formatTime = new FormatTimePipe();

  /** The analysis of this view's track, once it is ready. */
  private readonly analysis = computed<TrackAnalysis | null>(() => {
    const state = this.tracks.state();
    return state.status === 'ready' && state.analysis.url === this.src() ? state.analysis : null;
  });
  protected readonly state = computed<LoadState>(() => {
    if (this.analysis()) return 'ready';
    const state = this.tracks.state();
    return state.status === 'error' && state.url === this.src() ? 'error' : 'loading';
  });
  protected readonly ready = computed(() => this.state() === 'ready');
  /** True while the frequency analysis of this view's track runs. */
  protected readonly analysing = computed(() => this.ready() && this.tracks.analysing());

  private readonly lane = viewChild.required<ElementRef<HTMLElement>>('lane');
  private readonly canvas = viewChild.required<ElementRef<HTMLCanvasElement>>('canvas');
  private readonly hover = viewChild.required<ElementRef<HTMLElement>>('hover');
  private readonly hoverLine = viewChild.required<ElementRef<HTMLElement>>('hoverLine');
  private readonly hoverTime = viewChild.required<ElementRef<HTMLElement>>('hoverTime');

  private viewReady = false;
  private ctx: CanvasRenderingContext2D | null = null;
  private paintFrame = 0;

  /** Peak of every bar of the current layout, 1 for the loudest bar of the track. */
  private barPeaks = new Float32Array(0);
  private barCount = 0;
  private barWidth = 0;
  private barPitch = 0;
  private barOffset = 0;
  /** Analysis and canvas width the bar layout was measured for. */
  private layoutFor: TrackAnalysis | null = null;
  private layoutWidth = -1;
  /** The tip fade, cached for the canvas height it was built for. */
  private fade: CanvasGradient | null = null;
  private fadeHeight = -1;

  /** Where the primary button went down, to tell a click from a drag. */
  private pressAt: { x: number; y: number } | null = null;
  private hoverText = '';
  private hoverTimeWidth = 0;
  /** Length of the text `hoverTimeWidth` was measured for; 0 when it needs measuring. */
  private hoverTimeChars = 0;

  constructor() {
    effect(() => {
      const url = this.src();
      untracked(() => this.tracks.load(url));
    });
    // New bars, newly analysed colours and a new shift all repaint, at most once per frame.
    effect(() => {
      this.analysis();
      this.tracks.analysedChunks();
      this.semitoneShift();
      untracked(() => this.schedulePaint());
    });
    afterNextRender(() => {
      this.viewReady = true;
      this.zone.runOutsideAngular(() => {
        this.ctx = this.canvas().nativeElement.getContext('2d');
        this.listenToPointer();
        this.observeSize();
      });
    });
    this.destroyRef.onDestroy(() => {
      cancelAnimationFrame(this.paintFrame);
      this.paintFrame = 0;
      this.ctx = null;
    });
  }

  protected onClick(event: MouseEvent): void {
    const press = this.pressAt;
    this.pressAt = null;
    if (event.button !== 0 || !this.ready()) return;
    if (press && Math.hypot(event.clientX - press.x, event.clientY - press.y) > CLICK_SLOP_PX) return;
    const rect = this.lane().nativeElement.getBoundingClientRect();
    if (rect.width <= 0) return;
    this.seek.emit(clamp((event.clientX - rect.left) / rect.width, 0, 1));
  }

  private schedulePaint(): void {
    if (this.paintFrame !== 0) return;
    this.zone.runOutsideAngular(() => {
      this.paintFrame = requestAnimationFrame(() => {
        this.paintFrame = 0;
        this.paint();
      });
    });
  }

  /**
   * Sizes the canvas to its box in device pixels and repaints. Exact device pixels keep the
   * bars crisp at fractional pixel ratios and zoom levels; browsers that cannot report them
   * throw on `observe` and size from CSS pixels instead.
   */
  private observeSize(): void {
    const canvas = this.canvas().nativeElement;
    const observer = new ResizeObserver((entries) => {
      const entry = entries[entries.length - 1];
      const exact = entry.devicePixelContentBoxSize?.[0];
      const ratio = pixelRatio();
      const width = exact?.inlineSize ?? Math.round(entry.contentRect.width * ratio);
      const height = exact?.blockSize ?? Math.round(entry.contentRect.height * ratio);
      // Assigning a size clears the bitmap even when it is unchanged.
      if (canvas.width === width && canvas.height === height) return;
      canvas.width = width;
      canvas.height = height;
      this.paint();
    });
    try {
      observer.observe(canvas, { box: 'device-pixel-content-box' });
    } catch {
      observer.observe(canvas);
    }
    this.destroyRef.onDestroy(() => observer.disconnect());
  }

  /**
   * Lays out bars across `width` device pixels and keeps the peak of each: the loudest of the
   * track's peak slices it covers.
   */
  private measureBars(analysis: TrackAnalysis, width: number): void {
    const ratio = pixelRatio();
    const barWidth = Math.max(1, Math.round(BAR_WIDTH_PX * ratio));
    const gap = Math.max(1, Math.round(BAR_GAP_PX * ratio));
    const pitch = barWidth + gap;
    const count = Math.max(0, Math.floor((width + gap) / pitch));
    const source = analysis.peaks;
    const length = source.length;
    if (this.barPeaks.length !== count) this.barPeaks = new Float32Array(count);
    const peaks = this.barPeaks;
    for (let i = 0; i < count; i++) {
      const start = Math.floor((i * length) / count);
      const end = Math.min(length, Math.max(start + 1, Math.floor(((i + 1) * length) / count)));
      let peak = 0;
      for (let j = start; j < end; j++) if (source[j] > peak) peak = source[j];
      peaks[i] = peak;
    }
    this.barCount = count;
    this.barWidth = barWidth;
    this.barPitch = pitch;
    // The width left over by whole bars splits evenly between both ends.
    this.barOffset = count > 0 ? Math.floor((width - (count * pitch - gap)) / 2) : 0;
    this.layoutFor = analysis;
    this.layoutWidth = width;
  }

  /**
   * Paints the bars, each in the colour of its segment as analysed so far, moved along the
   * scale by the semitone shift, then softens their tips with one `destination-in` pass. Bars
   * of one colour share a single fill. Silent segments stay at the bottom of the scale.
   */
  private paint(): void {
    const ctx = this.ctx;
    if (!ctx) return;
    const { width, height } = ctx.canvas;
    ctx.clearRect(0, 0, width, height);
    const analysis = this.analysis();
    if (!analysis || width === 0 || height === 0) return;
    if (analysis !== this.layoutFor || width !== this.layoutWidth) this.measureBars(analysis, width);
    const count = this.barCount;
    if (count === 0) return;

    const peaks = this.barPeaks;
    const barWidth = this.barWidth;
    const pitch = this.barPitch;
    const offset = this.barOffset;
    const centre = height / 2;
    const span = height * BAR_SPAN;
    const minHeight = Math.min(span, Math.max(1, Math.round(MIN_BAR_HEIGHT_PX * pixelRatio())));
    const radius = barWidth / 2;
    const rounded = typeof ctx.roundRect === 'function';
    const frequencies = this.tracks.frequencyBySegment();
    const segments = this.tracks.segmentCount;
    const shift = this.semitoneShift() * SPECTRAL_POSITION_PER_SEMITONE;

    let color = '';
    ctx.beginPath();
    for (let i = 0; i < count; i++) {
      const hz = frequencies[Math.min(segments - 1, Math.floor((i * segments) / count))];
      const barColor =
        hz !== undefined && Number.isFinite(hz)
          ? spectralColor(hz > 0 ? frequencyToSpectralPosition(hz) + shift : 0)
          : UNANALYSED_BAR_COLOR;
      if (barColor !== color) {
        if (color) {
          ctx.fillStyle = color;
          ctx.fill();
          ctx.beginPath();
        }
        color = barColor;
      }
      const barHeight = Math.max(minHeight, peaks[i] * span);
      const x = offset + i * pitch;
      const y = centre - barHeight / 2;
      if (rounded) ctx.roundRect(x, y, barWidth, barHeight, radius);
      else ctx.rect(x, y, barWidth, barHeight);
    }
    ctx.fillStyle = color;
    ctx.fill();

    ctx.globalCompositeOperation = 'destination-in';
    ctx.fillStyle = this.fadeFor(ctx, height);
    ctx.fillRect(0, 0, width, height);
    ctx.globalCompositeOperation = 'source-over';
  }

  private fadeFor(ctx: CanvasRenderingContext2D, height: number): CanvasGradient {
    if (this.fade && this.fadeHeight === height) return this.fade;
    const fade = ctx.createLinearGradient(0, 0, 0, height);
    for (const [stop, stopColor] of FADE_STOPS) fade.addColorStop(stop, stopColor);
    this.fade = fade;
    this.fadeHeight = height;
    return fade;
  }

  /**
   * Pointer moves arrive several times a frame. They place the hover line and time directly,
   * outside the Angular zone, so hovering never runs change detection; clicks go through the
   * template, inside the zone, so the parent's `seek` handler runs change detection as usual.
   */
  private listenToPointer(): void {
    const lane = this.lane().nativeElement;
    const onPointerDown = (event: PointerEvent) => {
      this.pressAt = event.button === 0 ? { x: event.clientX, y: event.clientY } : null;
    };
    const onPointerMove = (event: PointerEvent) => this.trackHover(event);
    const onPointerLeave = () => this.hideHover();
    lane.addEventListener('pointerdown', onPointerDown);
    lane.addEventListener('pointermove', onPointerMove);
    lane.addEventListener('pointerleave', onPointerLeave);
    this.destroyRef.onDestroy(() => {
      lane.removeEventListener('pointerdown', onPointerDown);
      lane.removeEventListener('pointermove', onPointerMove);
      lane.removeEventListener('pointerleave', onPointerLeave);
    });
  }

  /** Shows the hover line under a mouse or pen and the time there, kept inside the lane. */
  private trackHover(event: PointerEvent): void {
    if (event.pointerType === 'touch' || !this.ready()) {
      this.hideHover();
      return;
    }
    const rect = this.lane().nativeElement.getBoundingClientRect();
    if (rect.width <= 0) return;
    const x = clamp(event.clientX - rect.left, 0, rect.width);
    const label = this.hoverTime().nativeElement;
    const text = this.formatTime.transform((x / rect.width) * this.timelineSeconds());
    if (text !== this.hoverText) {
      label.textContent = text;
      this.hoverText = text;
    }
    // The time is set in fixed-width digits, so its width changes only with its length.
    if (text.length !== this.hoverTimeChars) {
      this.hoverTimeWidth = label.offsetWidth;
      this.hoverTimeChars = text.length;
    }
    const labelLeft = clamp(
      x - this.hoverTimeWidth / 2,
      HOVER_TIME_INSET_PX,
      rect.width - this.hoverTimeWidth - HOVER_TIME_INSET_PX,
    );
    this.hoverLine().nativeElement.style.transform = `translateX(${x}px)`;
    label.style.transform = `translateX(${labelLeft}px)`;
    this.hover().nativeElement.classList.add('hover--visible');
  }

  private hideHover(): void {
    if (!this.viewReady) return;
    // Measured again on the next hover, in case the display font has loaded since.
    this.hoverTimeChars = 0;
    this.hover().nativeElement.classList.remove('hover--visible');
  }

  /** Duration of the timeline: the input, or the decoded duration while the input is unknown. */
  private timelineSeconds(): number {
    const seconds = this.durationSeconds();
    if (Number.isFinite(seconds) && seconds > 0) return seconds;
    return this.analysis()?.durationSeconds ?? 0;
  }
}

/** Device pixels per CSS pixel. */
function pixelRatio(): number {
  return Math.max(1, window.devicePixelRatio || 1);
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(Math.max(value, min), max);
}
