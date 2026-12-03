import { booleanAttribute, ChangeDetectionStrategy, Component, computed, input } from '@angular/core';
import { DIFFICULTIES, DifficultyId, difficultyById, difficultyRank } from '../difficulty';
import { difficultyColor } from './difficulty-color';

/**
 * A difficulty as a small pill: three level bars, lit up to the difficulty's rank, in the
 * difficulty's colour, and its name. With `compact` the name leaves and only the bars show.
 */
@Component({
  selector: 'app-difficulty-badge',
  template: `
    <span class="bars" aria-hidden="true">
      @for (bar of bars(); track $index) {
        <span class="level" [class.is-lit]="bar"></span>
      }
    </span>
    @if (!compact()) {
      <span class="name">{{ label() }}</span>
    }
  `,
  styles: `
    :host {
      display: inline-flex;
      align-items: center;
      gap: 7px;
      color: var(--c-text-dim);
      font-family: var(--font-display);
      font-size: var(--fs-xs);
      font-weight: 600;
      letter-spacing: 0.08em;
      text-transform: uppercase;
      white-space: nowrap;
    }

    :host(:not([compact])) {
      padding: 3px 10px 3px 8px;
      border: 1px solid color-mix(in srgb, var(--level) 45%, var(--c-line));
      border-radius: 999px;
      background: color-mix(in srgb, var(--level) 10%, transparent);
    }

    .bars {
      display: inline-flex;
      align-items: flex-end;
      gap: 2px;
    }

    .level {
      width: 3px;
      border-radius: 1px;
      background: var(--c-line-strong);
      transition: background-color var(--dur-med) var(--ease-out);
    }

    .level:nth-child(1) {
      height: 6px;
    }

    .level:nth-child(2) {
      height: 9px;
    }

    .level:nth-child(3) {
      height: 12px;
    }

    .level.is-lit {
      background: var(--level);
    }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: {
    '[style.--level]': 'color()',
    '[attr.compact]': 'compact() ? "" : null',
  },
})
export class DifficultyBadgeComponent {
  readonly difficulty = input.required<DifficultyId>();
  readonly compact = input(false, { transform: booleanAttribute });

  protected readonly label = computed(() => difficultyById(this.difficulty()).label);
  protected readonly color = computed(() => difficultyColor(this.difficulty()));
  protected readonly bars = computed(() => {
    const rank = difficultyRank(this.difficulty());
    return DIFFICULTIES.map((_, i) => i < rank);
  });
}
