import { ChangeDetectionStrategy, Component, computed, inject } from '@angular/core';
import { MatTooltipModule } from '@angular/material/tooltip';
import { PlaybackEngine } from '../../playback/playback-engine.service';
import { BackendStatusService } from '../../services/backend-status.service';
import { HqRenderService } from '../../services/hq-render.service';

/**
 * Saves the server's SoundTouch render of the current settings as an MP3.
 *
 * The button stays focusable while the API is unavailable, marked `aria-disabled`, so its
 * tooltip can still say why it does nothing. A status line announces the render and a failure.
 */
@Component({
  selector: 'app-hq-download',
  imports: [MatTooltipModule],
  templateUrl: './hq-download.component.html',
  styleUrl: './hq-download.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class HqDownloadComponent {
  private readonly engine = inject(PlaybackEngine);
  private readonly backend = inject(BackendStatusService);
  private readonly renders = inject(HqRenderService);

  protected readonly busy = computed(() => this.renders.state() === 'busy');
  protected readonly disabled = computed(() => this.backend.isUnavailable() && !this.busy());

  protected readonly label = computed(() => {
    if (this.busy()) return 'Rendering…';
    return this.renders.state() === 'failed' ? 'Retry HQ download' : 'Download HQ';
  });

  protected readonly tooltip = computed(() => {
    if (this.disabled()) return 'The server renderer is resting, so HQ downloads are off for now.';
    if (this.busy()) return 'The server is rendering the whole track; it arrives as one file.';
    if (this.renders.state() === 'failed') return 'The server renderer didn’t answer. Try again.';
    if (this.backend.status().kind === 'ready') return 'A SoundTouch render of the current settings, as an MP3.';
    return 'A SoundTouch render of the current settings, as an MP3. The server is waking up: free hosting, about 20 s.';
  });

  /** Announced to assistive technology; empty while nothing is happening. */
  protected readonly announcement = computed(() => {
    if (this.busy()) return 'Rendering the HQ file on the server.';
    return this.renders.state() === 'failed' ? 'The HQ download failed.' : '';
  });

  protected download(): void {
    if (this.disabled() || this.busy()) return;
    void this.renders.download(this.engine.track.fileStem, this.engine.params());
  }
}
