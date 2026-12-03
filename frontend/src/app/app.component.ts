import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { NavigationEnd, Router, RouterLink, RouterLinkActive, RouterOutlet } from '@angular/router';
import { filter, map } from 'rxjs';
import { AudioApiService } from './services/audio-api.service';
import { BackendStatusService } from './services/backend-status.service';
import { DEFAULT_TRACK } from './track';
import { BackendStatusComponent } from './ui/backend-status/backend-status.component';

/** Path of the player route, the app's home. */
const PLAYER_PATH = '/';

/**
 * The app shell: the top bar with the section switch (the player and the Pitch Match game),
 * the routed view, and the footer with the recording's credit and project links.
 *
 * Each view owns its own audio and keyboard handling. The shortcuts button, the HQ renderer
 * status, the recording credit and the API reference link belong to the player (the game uses
 * no recording and no server), so they show on the player route only.
 */
@Component({
  selector: 'app-root',
  imports: [BackendStatusComponent, RouterLink, RouterLinkActive, RouterOutlet],
  templateUrl: './app.component.html',
  styleUrl: './app.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class AppComponent {
  private readonly router = inject(Router);

  readonly title = 'Pitch Shifter';
  readonly track = DEFAULT_TRACK;
  readonly docsUrl = inject(AudioApiService).buildDocsUrl();
  readonly sourceCodeUrl = 'https://github.com/julipetric/pitch-shifter-demo';

  /** True while the player is the routed view. */
  readonly isPlayerRoute = toSignal(
    this.router.events.pipe(
      filter((event): event is NavigationEnd => event instanceof NavigationEnd),
      map(() => this.onPlayer()),
    ),
    { initialValue: this.onPlayer() },
  );

  constructor() {
    inject(BackendStatusService).start();
  }

  private onPlayer(): boolean {
    return this.router.isActive(PLAYER_PATH, {
      paths: 'exact',
      queryParams: 'ignored',
      fragment: 'ignored',
      matrixParams: 'ignored',
    });
  }
}
