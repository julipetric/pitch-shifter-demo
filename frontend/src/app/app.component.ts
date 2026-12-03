import {
  AfterViewInit,
  ChangeDetectionStrategy,
  Component,
  computed,
  DestroyRef,
  effect,
  ElementRef,
  inject,
  NgZone,
  signal,
  untracked,
  viewChild,
} from '@angular/core';
import { MatSlideToggleChange, MatSlideToggleModule } from '@angular/material/slide-toggle';
import { MatTooltipModule } from '@angular/material/tooltip';
import {
  describePitchForScreenReader,
  describePitchShift,
  describeTempo,
  effectivePitchSemitones,
  formatSemitones,
  formatSpeed,
  formatTempo,
} from './music/intervals';
import { findPreset, PRESETS, ProcessingPreset } from './music/presets';
import { FormatTimePipe } from './pipes/format-time.pipe';
import { PlaybackEngine } from './playback/playback-engine.service';
import { progressFraction, toSourceSeconds } from './playback/timeline';
import { AudioAnalysisService } from './services/audio-analysis.service';
import { AudioApiService } from './services/audio-api.service';
import { BackendStatusService } from './services/backend-status.service';
import { BackendStatusComponent } from './ui/backend-status/backend-status.component';
import { HqDownloadComponent } from './ui/hq-download/hq-download.component';
import { KnobComponent } from './ui/knob/knob.component';
import { ShortcutsDialogComponent } from './ui/shortcuts/shortcuts-dialog.component';
import { SpectrumAnalyzerComponent } from './ui/spectrum/spectrum-analyzer.component';
import { StageLightDirective } from './ui/stage-light/stage-light.directive';
import { spectralColor } from './visual/spectral-palette';
import { WaveformViewComponent } from './waveform/waveform-view.component';

/** Seconds of playback moved by the arrow-key shortcuts. */
const SEEK_STEP_SECONDS = 5;
/** Tempo change, in percent, of the tempo shortcuts. */
const TEMPO_STEP_PERCENT = 5;

/** Elements where typed characters are text input, so letter and number shortcuts stay off. */
const TEXT_ENTRY_SELECTOR = 'textarea, select, [contenteditable="true"], input:not([type="range"])';
/** Elements that give Space and the arrow keys their own meaning. */
const INTERACTIVE_SELECTOR = `${TEXT_ENTRY_SELECTOR}, input, button, a[href], [role="slider"], [role="switch"]`;

/**
 * The player: track, live spectrum, both waveform lanes and the transport on the stage, and
 * the processing controls on the deck. {@link PlaybackEngine} owns the audio; this component
 * turns its signals into readouts and the user's input into engine calls.
 *
 * The playheads move without change detection: while the track plays, a frame loop outside
 * the Angular zone writes the playback fraction to `--wf-progress` on the lanes, which both
 * waveforms inherit. While it is paused, an effect writes it whenever it changes.
 */
@Component({
  selector: 'app-root',
  imports: [
    BackendStatusComponent,
    FormatTimePipe,
    HqDownloadComponent,
    KnobComponent,
    MatSlideToggleModule,
    MatTooltipModule,
    ShortcutsDialogComponent,
    SpectrumAnalyzerComponent,
    StageLightDirective,
    WaveformViewComponent,
  ],
  templateUrl: './app.component.html',
  styleUrl: './app.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: {
    '(document:keydown)': 'onDocumentKeydown($event)',
  },
})
export class AppComponent implements AfterViewInit {
  private readonly audioRef = viewChild.required<ElementRef<HTMLAudioElement>>('audio');
  private readonly lanesRef = viewChild<ElementRef<HTMLElement>>('lanes');
  private readonly shortcutsDialog = viewChild.required(ShortcutsDialogComponent);

  protected readonly engine = inject(PlaybackEngine);
  private readonly backend = inject(BackendStatusService);
  private readonly zone = inject(NgZone);
  private readonly destroyRef = inject(DestroyRef);

  readonly title = 'Pitch Shifter';
  readonly track = this.engine.track;
  readonly docsUrl = inject(AudioApiService).buildDocsUrl();
  readonly sourceCodeUrl = 'https://github.com/julipetric/pitch-shifter-demo';

  readonly tempoMin = 50;
  readonly tempoMax = 125;
  readonly pitchMin = -12;
  readonly pitchMax = 12;
  readonly pitchStep = 0.5;
  readonly presets = PRESETS;
  /** LED colour of each preset: the colour of the pitch it produces. */
  readonly presetColors = PRESETS.map((preset) => pitchColor(effectivePitchSemitones(preset.params)));

  readonly analyser = inject(AudioAnalysisService).analyser;

  /** Position (playback seconds) of the seek slider while it is dragged; null otherwise. */
  private readonly seekPreview = signal<number | null>(null);
  readonly seekValue = computed(() => this.seekPreview() ?? this.engine.currentTime());
  readonly seekFraction = computed(() => {
    const duration = this.engine.duration();
    return duration > 0 ? Math.min(1, this.seekValue() / duration) : 0;
  });
  /** Playhead fraction while paused: the slider being dragged, or the playback position. */
  private readonly restingProgress = computed(() => {
    const preview = this.seekPreview();
    if (preview === null) return this.engine.progress();
    return progressFraction(toSourceSeconds(preview, this.engine.playbackRate()), this.engine.sourceDuration());
  });

  readonly tempoReadout = computed(() => formatTempo(this.engine.tempoPercent()));
  readonly tempoCaption = computed(() => formatSpeed(this.engine.tempoPercent()));
  readonly tempoValueText = computed(() => describeTempo(this.engine.tempoPercent()));

  /**
   * Pitch shown by the pitch control. With preservation off the control is read-only and shows
   * the shift that the speed change itself causes.
   */
  readonly pitchDisplayValue = this.engine.effectiveSemitones;
  readonly pitchReadout = computed(() => formatSemitones(this.pitchDisplayValue()));
  readonly pitchCaption = computed(() => {
    if (!this.engine.preservePitch()) return 'Follows tempo';
    if (!this.engine.canShiftPitch()) return 'Not supported here';
    return describePitchShift(this.engine.pitchSemitones());
  });
  readonly pitchValueText = computed(() => {
    const spoken = describePitchForScreenReader(this.pitchDisplayValue());
    if (!this.engine.preservePitch()) return `${spoken}, follows tempo`;
    if (!this.engine.canShiftPitch()) return `${spoken}, unavailable in this browser`;
    return spoken;
  });
  /** Tooltip of the pitch control where the browser cannot shift pitch at constant tempo. */
  readonly pitchUnavailableReason =
    'Pitch shifting runs in an AudioWorklet, which this browser doesn’t offer. Tempo and tape mode still work.';
  /** The pitch control spans the whole spectral scale: an octave down is violet, an octave up gold. */
  readonly pitchAccent = computed(() => pitchColor(this.pitchDisplayValue()));
  readonly preserveHint = computed(() =>
    this.engine.preservePitch() ? 'Tempo changes keep the original key.' : 'Pitch follows tempo, like a tape machine.',
  );
  readonly activePresetId = computed(() => findPreset(this.engine.params())?.id ?? null);

  /** Short description of the processing in effect, for the processed waveform's header. */
  readonly processingSummary = computed(() => {
    const { tempoPercent, preservePitch, pitchSemitones } = this.engine.params();
    const parts: string[] = [];
    if (tempoPercent !== 100) parts.push(`${formatTempo(tempoPercent)} tempo`);
    if (preservePitch && pitchSemitones !== 0) parts.push(formatSemitones(pitchSemitones));
    if (!preservePitch && tempoPercent !== 100) parts.push(`${formatSemitones(this.pitchDisplayValue())} from speed`);
    return parts.join(', ');
  });

  private frameId = 0;
  private paintedProgress = Number.NaN;

  constructor() {
    this.backend.start();
    effect(() => {
      if (this.engine.isPlaying()) untracked(() => this.startFrameLoop());
    });
    effect(() => {
      const progress = this.restingProgress();
      if (!this.engine.isPlaying()) untracked(() => this.paintProgress(progress));
    });
    this.destroyRef.onDestroy(() => {
      this.stopFrameLoop();
      this.engine.detach();
    });
  }

  ngAfterViewInit(): void {
    this.engine.attach(this.audioRef().nativeElement);
  }

  togglePlay(): void {
    this.engine.togglePlay();
  }

  onSeekInput(event: Event): void {
    this.seekPreview.set(readSliderValue(event));
  }

  onSeekCommit(event: Event): void {
    this.seekToPlaybackSeconds(readSliderValue(event));
  }

  /** Seeks to a fraction of the track, as clicked on either waveform. */
  seekToFraction(fraction: number): void {
    this.engine.seek(Math.min(1, Math.max(0, fraction)) * this.engine.sourceDuration());
  }

  onVolumeInput(event: Event): void {
    this.engine.setVolume(readSliderValue(event));
  }

  toggleMute(): void {
    this.engine.toggleMute();
  }

  /** Tempo from the tempo control, applied on every change. */
  onTempoInput(value: number): void {
    this.engine.setTempoPercent(Math.round(value));
  }

  /** Pitch from the pitch control, applied on every change in half-semitone steps. */
  onPitchInput(value: number): void {
    this.engine.setPitchSemitones(normalizePitch(value, this.pitchStep));
  }

  onPreservePitchChange(event: MatSlideToggleChange): void {
    this.engine.setPreservePitch(event.checked);
  }

  applyPreset(preset: ProcessingPreset): void {
    this.engine.setParams(preset.params);
  }

  toggleShortcuts(): void {
    this.shortcutsDialog().toggle();
  }

  onDocumentKeydown(event: KeyboardEvent): void {
    if (event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey) return;
    const target = event.target instanceof Element ? event.target : null;
    if (target?.closest(TEXT_ENTRY_SELECTOR)) return;
    const onControl = !!target?.closest(INTERACTIVE_SELECTOR);

    switch (event.key) {
      case ' ':
        if (onControl) return;
        this.togglePlay();
        break;
      case 'k':
      case 'K':
        this.togglePlay();
        break;
      case 'ArrowLeft':
      case 'ArrowRight':
        if (onControl) return;
        this.seekToPlaybackSeconds(
          this.engine.currentTime() + (event.key === 'ArrowLeft' ? -SEEK_STEP_SECONDS : SEEK_STEP_SECONDS),
        );
        break;
      case '[':
      case ']':
        if (!this.engine.preservePitch() || !this.engine.canShiftPitch()) return;
        this.onPitchInput(clamp(this.engine.pitchSemitones() + (event.key === '[' ? -1 : 1), this.pitchMin, this.pitchMax));
        break;
      case '-':
      case '=':
      case '+':
        this.onTempoInput(
          clamp(
            this.engine.tempoPercent() + (event.key === '-' ? -TEMPO_STEP_PERCENT : TEMPO_STEP_PERCENT),
            this.tempoMin,
            this.tempoMax,
          ),
        );
        break;
      case 'm':
      case 'M':
        this.toggleMute();
        break;
      case '?':
        this.toggleShortcuts();
        break;
      default: {
        // 1 to 6 pick the presets in display order; 0 returns to the original.
        if (!/^[0-6]$/.test(event.key)) return;
        const digit = Number(event.key);
        this.applyPreset(this.presets[Math.max(0, digit - 1)]);
      }
    }
    event.preventDefault();
  }

  private seekToPlaybackSeconds(seconds: number): void {
    this.seekPreview.set(null);
    this.engine.seek(toSourceSeconds(seconds, this.engine.playbackRate()));
  }

  private startFrameLoop(): void {
    if (this.frameId !== 0) return;
    this.zone.runOutsideAngular(() => {
      const frame = () => {
        if (!this.engine.isPlaying()) {
          this.frameId = 0;
          return;
        }
        this.paintProgress(this.seekPreview() === null ? this.engine.liveProgress() : this.restingProgress());
        this.frameId = requestAnimationFrame(frame);
      };
      this.frameId = requestAnimationFrame(frame);
    });
  }

  private stopFrameLoop(): void {
    if (this.frameId !== 0) {
      cancelAnimationFrame(this.frameId);
      this.frameId = 0;
    }
  }

  /**
   * Writes the playhead position as a CSS custom property on the waveform container. Both lanes
   * are aligned by musical position, so they share it, and read it in CSS: the playheads move
   * every frame without change detection.
   */
  private paintProgress(progress: number): void {
    const lanes = this.lanesRef()?.nativeElement;
    if (!lanes || progress === this.paintedProgress) return;
    lanes.style.setProperty('--wf-progress', progress.toFixed(5));
    this.paintedProgress = progress;
  }
}

/** Colour of a pitch shift: ±12 semitones span the spectral scale around its middle. */
function pitchColor(semitones: number): string {
  return spectralColor(0.5 + semitones / 24);
}

/** `value` on the grid of `step`, with -0 and float noise around 0 read as 0. */
function normalizePitch(value: number, step: number): number {
  if (!Number.isFinite(value)) return 0;
  const rounded = Math.round(value / step) * step;
  return Math.abs(rounded) < 0.001 ? 0 : rounded;
}

function readSliderValue(event: Event): number {
  const input = event.target as HTMLInputElement | null;
  if (!input) return 0;
  const value = Number.isFinite(input.valueAsNumber) ? input.valueAsNumber : Number(input.value);
  return Number.isFinite(value) ? value : 0;
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}
