import { effect, inject, signal, Signal, untracked } from '@angular/core';
import { AudioApiService } from '../services/audio-api.service';
import { BackendStatus, BackendStatusService } from '../services/backend-status.service';

/**
 * What the server pitch route is doing, for the processed lane to explain:
 *
 * - `off`: the parameters play natively; the route is idle.
 * - `waiting`: a pitch shift at constant tempo is set and the API is still starting. The track
 *   file keeps playing, at the chosen tempo but without the shift.
 * - `streaming`: the element plays the API's render of the shift.
 * - `unavailable`: the API is down, so the shift cannot play. The track file keeps playing.
 */
export type ServerPitchState = 'off' | 'waiting' | 'streaming' | 'unavailable';

/** What the route needs from the playback engine. */
export interface ServerPitchHost {
  /** True while the parameters ask for a pitch shift at constant tempo. */
  readonly active: Signal<boolean>;
  readonly pitchSemitones: Signal<number>;
  /** Current position on the source timeline, read straight from the element. */
  position(): number;
  /** Plays `url`, a render whose first sample lies `startSeconds` into the source timeline. */
  loadRender(url: string, startSeconds: number): void;
  /** Plays the track file again from `atSeconds` on the source timeline. */
  loadTrack(atSeconds: number): void;
}

/**
 * Time (ms) a new pitch must hold before it is requested. Every value is a separate SoundTouch
 * job on the server, so the turns of a knob gesture are not each sent.
 */
export const SERVER_PITCH_SETTLE_MS = 250;

/**
 * Plays a pitch shift at constant tempo from the API, the one combination of parameters that
 * the media element cannot produce: `playbackRate` changes pitch only together with speed.
 *
 * The API renders the shift at 100% tempo, so its stream shares the source timeline and the
 * element still applies the tempo natively, with pitch preserved. A render cannot be seeked
 * with range requests: seeking requests a new render from the target position. When the shift
 * returns to 0, pitch preservation is switched off, or the render fails, the element goes back
 * to the track file at the same position.
 */
export class ServerPitchRoute {
  private readonly api = inject(AudioApiService);
  private readonly backend = inject(BackendStatusService);
  private readonly status = signal<ServerPitchState>('off');

  readonly state = this.status.asReadonly();

  /** Pitch of the render the element plays; null while it plays the track file. */
  private renderedPitch: number | null = null;
  private settleTimer: ReturnType<typeof setTimeout> | null = null;

  constructor(private readonly host: ServerPitchHost) {
    effect(() => {
      const active = host.active();
      const pitch = host.pitchSemitones();
      const backend = this.backend.status().kind;
      untracked(() => this.update(active, pitch, backend));
    });
  }

  /** Seeks within the render by requesting a new one from `sourceSeconds`; false while no render plays. */
  seek(sourceSeconds: number): boolean {
    if (this.renderedPitch === null) return false;
    this.clearSettleTimer();
    this.render(this.renderedPitch, sourceSeconds);
    return true;
  }

  /**
   * Takes a media error of the render: plays the track file from the same position and marks
   * the API unavailable. False when no render plays, so the error belongs to the track file.
   */
  handleMediaError(): boolean {
    if (this.renderedPitch === null) return false;
    this.renderedPitch = null;
    this.host.loadTrack(this.host.position());
    this.backend.reportFailure();
    return true;
  }

  dispose(): void {
    this.clearSettleTimer();
  }

  private update(active: boolean, pitch: number, backend: BackendStatus['kind']): void {
    this.clearSettleTimer();
    if (!active || backend === 'unavailable') {
      this.backToTrack();
      this.status.set(active ? 'unavailable' : 'off');
      return;
    }
    if (backend !== 'ready') {
      this.status.set('waiting');
      return;
    }
    this.status.set('streaming');
    if (pitch === this.renderedPitch) return;
    this.settleTimer = setTimeout(() => {
      this.settleTimer = null;
      this.render(pitch, this.host.position());
    }, SERVER_PITCH_SETTLE_MS);
  }

  private render(pitch: number, startSeconds: number): void {
    this.renderedPitch = pitch;
    const url = this.api.buildStreamUrl({ tempoPercent: 100, preservePitch: true, pitchSemitones: pitch }, startSeconds);
    this.host.loadRender(url, startSeconds);
  }

  private backToTrack(): void {
    if (this.renderedPitch === null) return;
    this.renderedPitch = null;
    this.host.loadTrack(this.host.position());
  }

  private clearSettleTimer(): void {
    if (this.settleTimer === null) return;
    clearTimeout(this.settleTimer);
    this.settleTimer = null;
  }
}
