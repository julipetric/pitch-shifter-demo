import { ChangeDetectionStrategy, Component, computed, inject } from '@angular/core';
import { BackendStatusService } from '../../services/backend-status.service';

/**
 * Status of the API in the top bar, named for what it does for the listener: it is the HQ
 * renderer, used for pitch shifts at constant tempo and HQ downloads. Everything else plays
 * in the browser, so a resting renderer reads as a state, not as an error.
 */
@Component({
  selector: 'app-backend-status',
  template: `<span class="server-dot" aria-hidden="true"></span>{{ label() }}`,
  styleUrl: './backend-status.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: {
    class: 'server-status',
    role: 'status',
    '[attr.data-state]': 'backend.status().kind',
  },
})
export class BackendStatusComponent {
  protected readonly backend = inject(BackendStatusService);

  protected readonly label = computed(() => {
    switch (this.backend.status().kind) {
      case 'ready':
        return 'HQ renderer ready';
      case 'waking':
        return 'HQ renderer waking up';
      case 'unavailable':
        return 'HQ renderer resting';
      default:
        return 'Checking HQ renderer…';
    }
  });
}
