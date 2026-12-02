import { computed, inject, Injectable, OnDestroy, signal } from '@angular/core';
import { effectivePitchSemitones } from '../music/intervals';
import { AudioAnalysisService } from '../services/audio-analysis.service';
import { AudioProcessingParams } from '../services/audio-api.service';
import { DEFAULT_TRACK } from '../track';
import { ServerPitchRoute } from './server-pitch-route';
import { clampToSource, progressFraction, tempoToRate, toPlaybackSeconds } from './timeline';

/** Volume of a new session, and the volume unmuting restores after the slider reached 0. */
export const DEFAULT_VOLUME = 0.8;

export const NEUTRAL_PARAMS: AudioProcessingParams = { tempoPercent: 100, preservePitch: true, pitchSemitones: 0 };

/**
 * How the current parameters are rendered:
 * - `native`: the element plays the track file; `playbackRate` and `preservesPitch` give the
 *   tempo and the tape mode, with no request to any server.
 * - `server-pitch`: a pitch shift at constant tempo, which no media-element API produces;
 *   {@link ServerPitchRoute} plays it from the API's render.
 */
export type PlaybackRoute = 'native' | 'server-pitch';

/** The media-element properties the processing parameters set. */
export interface PlaybackRateTarget {
  playbackRate: number;
  defaultPlaybackRate: number;
  preservesPitch?: boolean;
  webkitPreservesPitch?: boolean;
  mozPreservesPitch?: boolean;
}

/**
 * Applies a playback rate and a pitch mode to a media element. `defaultPlaybackRate` is set
 * too, because loading a new source resets `playbackRate` to it. Pitch preservation uses the
 * standard `preservesPitch` or, where only that exists, a prefixed variant. Returns false when
 * the element has none of them: it then always preserves pitch, the default of every browser.
 */
export function applyPlaybackParams(element: PlaybackRateTarget, rate: number, preservePitch: boolean): boolean {
  element.defaultPlaybackRate = rate;
  element.playbackRate = rate;
  if ('preservesPitch' in element) {
    element.preservesPitch = preservePitch;
  } else if ('webkitPreservesPitch' in element) {
    element.webkitPreservesPitch = preservePitch;
  } else if ('mozPreservesPitch' in element) {
    element.mozPreservesPitch = preservePitch;
  } else {
    return false;
  }
  return true;
}

type MediaEventName = 'play' | 'pause' | 'playing' | 'waiting' | 'canplay' | 'timeupdate' | 'loadedmetadata' | 'ended' | 'error';

/**
 * The player's audio: the only code that touches the `<audio>` element.
 *
 * It plays the track file from the app's own origin and applies the processing parameters as
 * soon as they change. Tempo is the element's playback rate and tape mode switches off its
 * pitch preservation, so neither needs a request. A pitch shift at constant tempo goes through
 * {@link ServerPitchRoute}. On the first play the element is routed through
 * {@link AudioAnalysisService}, which feeds the live spectrum and the stage light and can host
 * a processing stage between the element and the speakers.
 *
 * Positions are kept on the source timeline, where the element reports `currentTime` at any
 * rate; {@link currentTime} and {@link duration} convert them to the playback timeline.
 */
@Injectable({ providedIn: 'root' })
export class PlaybackEngine implements OnDestroy {
  private readonly analysis = inject(AudioAnalysisService);

  readonly track = DEFAULT_TRACK;

  // ---- Processing parameters -----------------------------------------------------------

  private readonly tempo = signal(NEUTRAL_PARAMS.tempoPercent);
  private readonly preserve = signal(NEUTRAL_PARAMS.preservePitch);
  private readonly pitch = signal(NEUTRAL_PARAMS.pitchSemitones);

  readonly tempoPercent = this.tempo.asReadonly();
  readonly preservePitch = this.preserve.asReadonly();
  /** Semitone offset applied while pitch is preserved; always 0 in tape mode. */
  readonly pitchSemitones = this.pitch.asReadonly();
  readonly params = computed<AudioProcessingParams>(() => ({
    tempoPercent: this.tempo(),
    preservePitch: this.preserve(),
    pitchSemitones: this.pitch(),
  }));
  readonly playbackRate = computed(() => tempoToRate(this.tempo()));
  /** True when tempo or pitch differ from the original. */
  readonly isProcessingActive = computed(() => this.tempo() !== 100 || this.pitch() !== 0);
  /** Semitones the processed audio sits above the original, whichever mode produces them. */
  readonly effectiveSemitones = computed(() => effectivePitchSemitones(this.params()));
  readonly route = computed<PlaybackRoute>(() => (this.preserve() && this.pitch() !== 0 ? 'server-pitch' : 'native'));

  // ---- Element state -------------------------------------------------------------------

  private readonly playing = signal(false);
  private readonly buffering = signal(false);
  private readonly failed = signal(false);
  /** Playback position on the source timeline, updated on the element's timeupdate events. */
  private readonly position = signal(0);
  private readonly length = signal(0);
  private readonly level = signal(DEFAULT_VOLUME);
  private readonly muted = signal(false);

  readonly isPlaying = this.playing.asReadonly();
  /** True while playback waits for data. */
  readonly isBuffering = this.buffering.asReadonly();
  /** True when the track file failed to load or play; {@link retry} loads it again. */
  readonly hasPlaybackError = this.failed.asReadonly();
  readonly sourceTime = this.position.asReadonly();
  /** Duration of the recording (s); 0 until the track file's metadata has loaded. */
  readonly sourceDuration = this.length.asReadonly();
  readonly volume = this.level.asReadonly();
  readonly isMuted = this.muted.asReadonly();
  readonly effectiveVolume = computed(() => (this.muted() ? 0 : this.level()));
  /** Position heard so far, on the playback timeline. */
  readonly currentTime = computed(() => toPlaybackSeconds(this.position(), this.playbackRate()));
  /** Length of the track at the current tempo. */
  readonly duration = computed(() => toPlaybackSeconds(this.length(), this.playbackRate()));
  /** Fraction (0 to 1) of the recording played, the same on both waveform lanes. */
  readonly progress = computed(() => progressFraction(this.position(), this.length()));

  private element: HTMLAudioElement | null = null;
  private removeListeners: (() => void) | null = null;
  /** Source position where the loaded media starts: 0 for the track file, later for a render. */
  private mediaOffset = 0;
  /** True while the element plays the track file, whose metadata gives the source duration. */
  private onTrackFile = true;
  /** Element position to seek to once newly loaded media has its metadata. */
  private pendingSeek: number | null = null;
  /** True while a new source loads; pauses the browser reports meanwhile are not the listener's. */
  private switching = false;
  /** Whether the listener wants playback running, across source changes. */
  private wantsPlayback = false;

  /** Pitch shifts at constant tempo, served by the API. */
  private readonly serverPitch = new ServerPitchRoute({
    active: computed(() => this.route() === 'server-pitch'),
    pitchSemitones: this.pitch,
    position: () => this.livePosition(),
    loadRender: (url, startSeconds) => this.load(url, startSeconds, startSeconds, false),
    loadTrack: (atSeconds) => this.load(this.track.url, 0, atSeconds, true),
  });

  /** State of the server pitch route, for the processed lane. */
  readonly serverPitchState = this.serverPitch.state;

  /**
   * Takes control of `element`: it plays the track file with the current parameters, and its
   * events drive the state signals. Attaching the same element again does nothing.
   */
  attach(element: HTMLAudioElement): void {
    if (element === this.element) return;
    this.detach();
    this.element = element;
    // The analyser reads a cross-origin render only when the element requested it with CORS.
    element.crossOrigin = 'anonymous';
    element.preload = 'metadata';
    element.volume = this.effectiveVolume();
    this.listen(element);
    this.load(this.track.url, 0, 0, true);
  }

  /** Releases the element: playback stops and its events no longer reach the engine. */
  detach(): void {
    this.removeListeners?.();
    this.removeListeners = null;
    this.element?.pause();
    this.element = null;
    this.playing.set(false);
    this.buffering.set(false);
  }

  togglePlay(): void {
    if (this.playing()) this.pause();
    else this.play();
  }

  /**
   * Starts playback. Call it from a user gesture: the first call creates the audio context of
   * the analysis, and browsers start an audio context only after one.
   */
  play(): void {
    const element = this.element;
    if (!element) return;
    this.analysis.attach(element);
    void this.analysis.resume();
    this.wantsPlayback = true;
    this.buffering.set(true);
    this.startElement(element);
  }

  pause(): void {
    this.wantsPlayback = false;
    this.element?.pause();
  }

  /** Moves playback to `sourceSeconds` on the source timeline, kept inside the recording. */
  seek(sourceSeconds: number): void {
    const element = this.element;
    if (!element || this.length() <= 0) return;
    const target = clampToSource(sourceSeconds, this.length());
    this.position.set(target);
    if (this.serverPitch.seek(target)) return;
    if (element.readyState < HTMLMediaElement.HAVE_METADATA) {
      this.pendingSeek = target - this.mediaOffset;
      return;
    }
    element.currentTime = target - this.mediaOffset;
  }

  /** Loads the track file again from the current position, after a playback error. */
  retry(): void {
    this.load(this.track.url, 0, this.position(), true);
  }

  setTempoPercent(tempoPercent: number): void {
    this.tempo.set(tempoPercent);
    this.applyParams();
  }

  /** Switches pitch preservation. In tape mode the pitch follows the tempo, so the offset returns to 0. */
  setPreservePitch(preservePitch: boolean): void {
    this.preserve.set(preservePitch);
    if (!preservePitch) this.pitch.set(0);
    this.applyParams();
  }

  /** Sets the semitone offset; ignored in tape mode, where the pitch follows the tempo. */
  setPitchSemitones(pitchSemitones: number): void {
    if (!this.preserve()) return;
    this.pitch.set(pitchSemitones);
  }

  /** Applies a whole parameter set at once, as a preset does. */
  setParams(params: AudioProcessingParams): void {
    this.tempo.set(params.tempoPercent);
    this.preserve.set(params.preservePitch);
    this.pitch.set(params.preservePitch ? params.pitchSemitones : 0);
    this.applyParams();
  }

  setVolume(volume: number): void {
    const value = Math.min(1, Math.max(0, volume));
    this.level.set(value);
    this.muted.set(value === 0);
    this.applyVolume();
  }

  /** Mutes, or unmutes to the previous volume; unmuting from a volume of 0 restores the default. */
  toggleMute(): void {
    this.muted.update((muted) => !muted);
    if (!this.muted() && this.level() === 0) this.level.set(DEFAULT_VOLUME);
    this.applyVolume();
  }

  /**
   * Position on the source timeline read straight from the element, which advances between
   * its timeupdate events. Allocation-free, for animation frames.
   */
  livePosition(): number {
    const element = this.element;
    if (!element || this.pendingSeek !== null) return this.position();
    return this.mediaOffset + element.currentTime;
  }

  /** {@link progress} read straight from the element, for animation frames. */
  liveProgress(): number {
    return progressFraction(this.livePosition(), this.length());
  }

  ngOnDestroy(): void {
    this.serverPitch.dispose();
    this.detach();
  }

  private applyParams(): void {
    if (this.element) applyPlaybackParams(this.element, this.playbackRate(), this.preserve());
  }

  private applyVolume(): void {
    if (this.element) this.element.volume = this.effectiveVolume();
  }

  /**
   * Points the element at `url`, media whose first sample lies `offsetSeconds` into the source
   * timeline, and continues from `startSeconds` there, playing on if the listener was.
   */
  private load(url: string, offsetSeconds: number, startSeconds: number, trackFile: boolean): void {
    const element = this.element;
    if (!element) return;
    this.mediaOffset = offsetSeconds;
    this.onTrackFile = trackFile;
    this.pendingSeek = startSeconds > offsetSeconds ? startSeconds - offsetSeconds : null;
    this.switching = true;
    this.failed.set(false);
    this.position.set(startSeconds);
    element.src = url;
    this.applyParams();
    if (this.wantsPlayback) {
      this.buffering.set(true);
      this.startElement(element);
    }
  }

  private startElement(element: HTMLAudioElement): void {
    element.play().catch((error: unknown) => {
      // A source change interrupts the pending play() with an AbortError; load() plays again.
      if (error instanceof DOMException && error.name === 'AbortError') return;
      this.wantsPlayback = false;
      this.buffering.set(false);
    });
  }

  private listen(element: HTMLAudioElement): void {
    const handlers: Record<MediaEventName, () => void> = {
      play: () => this.playing.set(true),
      pause: () => {
        this.playing.set(false);
        this.buffering.set(false);
        if (!this.switching) this.wantsPlayback = false;
      },
      playing: () => {
        this.buffering.set(false);
        this.failed.set(false);
      },
      waiting: () => this.buffering.set(true),
      canplay: () => {
        this.failed.set(false);
        if (element.paused) this.buffering.set(false);
      },
      timeupdate: () => {
        if (this.pendingSeek === null) this.position.set(this.mediaOffset + element.currentTime);
      },
      loadedmetadata: () => this.onMetadata(element),
      ended: () => {
        this.wantsPlayback = false;
        this.playing.set(false);
        this.buffering.set(false);
        this.position.set(this.length());
      },
      error: () => this.onError(),
    };
    const names = Object.keys(handlers) as MediaEventName[];
    for (const name of names) element.addEventListener(name, handlers[name]);
    this.removeListeners = () => {
      for (const name of names) element.removeEventListener(name, handlers[name]);
    };
  }

  private onMetadata(element: HTMLAudioElement): void {
    this.switching = false;
    if (this.onTrackFile && Number.isFinite(element.duration) && element.duration > 0) {
      this.length.set(element.duration);
    }
    if (this.pendingSeek !== null) {
      element.currentTime = this.pendingSeek;
      this.pendingSeek = null;
    }
  }

  private onError(): void {
    this.switching = false;
    this.pendingSeek = null;
    this.buffering.set(false);
    if (this.serverPitch.handleMediaError()) return;
    this.failed.set(true);
  }
}
