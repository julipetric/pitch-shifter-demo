import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core';
import { RoundResult, Tier } from '../pitch-match';
import { tierColor } from './tier-color';

type PipState = 'done' | 'current' | 'pending';

interface Pip {
  readonly state: PipState;
  readonly tier: Tier | null;
  readonly color: string | null;
}

/**
 * Progress through a game: one pip per round. Played rounds light up in the colour of their
 * rating, the round in play pulses, and the rest wait as outlines.
 */
@Component({
  selector: 'app-round-pips',
  template: `
    @for (pip of pips(); track $index) {
      <span class="pip" [attr.data-state]="pip.state" [style.--pip]="pip.color"></span>
    }
  `,
  styles: `
    :host {
      display: inline-flex;
      align-items: center;
      gap: 6px;
    }

    .pip {
      width: 22px;
      height: 6px;
      border-radius: 999px;
      background: var(--c-line);
      transition:
        background-color var(--dur-med) var(--ease-out),
        box-shadow var(--dur-med) var(--ease-out),
        width var(--dur-med) var(--ease-out);
    }

    .pip[data-state='current'] {
      width: 34px;
      background: var(--c-text-dim);
      animation: pip-pulse 1.4s ease-in-out infinite;
    }

    .pip[data-state='done'] {
      background: var(--pip);
      box-shadow: 0 0 10px -2px var(--pip);
      animation: pip-fill var(--dur-slow) cubic-bezier(0.34, 1.56, 0.64, 1);
    }

    // Narrow screens share the header with the difficulty badge and the score.
    @media (max-width: 480px) {
      .pip {
        width: 18px;
      }

      .pip[data-state='current'] {
        width: 28px;
      }
    }

    @keyframes pip-pulse {
      50% {
        opacity: 0.45;
      }
    }

    @keyframes pip-fill {
      from {
        transform: scaleY(0.4);
      }
    }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: {
    role: 'img',
    '[attr.aria-label]': 'label()',
  },
})
export class RoundPipsComponent {
  readonly count = input.required<number>();
  /** Index of the round in play (0-based); past `count` once the game is over. */
  readonly current = input.required<number>();
  readonly results = input.required<readonly RoundResult[]>();

  protected readonly pips = computed<Pip[]>(() => {
    const results = this.results();
    return Array.from({ length: this.count() }, (_, i) => {
      const result = results[i];
      if (result) return { state: 'done', tier: result.tier, color: tierColor(result.tier) };
      return { state: i === this.current() ? 'current' : 'pending', tier: null, color: null };
    });
  });

  protected readonly label = computed(() => {
    const played = this.results().length;
    if (played >= this.count()) return `All ${this.count()} rounds played`;
    return `Round ${Math.min(this.count(), this.current() + 1)} of ${this.count()}`;
  });
}
