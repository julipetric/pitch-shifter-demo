import { ChangeDetectionStrategy, Component, computed, ElementRef, input, output, viewChildren } from '@angular/core';
import { DIFFICULTIES, DifficultyId, difficultyById } from '../difficulty';
import { DifficultyBadgeComponent } from './difficulty-badge.component';
import { difficultyColor } from './difficulty-color';

/**
 * The difficulty choice of the title screen: a segmented control that follows the WAI-ARIA
 * radio group pattern, with a line under it that describes the chosen level.
 *
 * One segment is in the tab order, the chosen one. The arrow keys move the choice, and with it
 * the focus, to the next segment, wrapping at the ends; Home and End jump to the first and the
 * last; Space chooses the focused segment. A click or a tap chooses a segment too.
 */
@Component({
  selector: 'app-difficulty-selector',
  imports: [DifficultyBadgeComponent],
  templateUrl: './difficulty-selector.component.html',
  styleUrl: './difficulty-selector.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: {
    '[style.--level]': 'color()',
    '[style.--index]': 'index()',
  },
})
export class DifficultySelectorComponent {
  readonly value = input.required<DifficultyId>();
  readonly valueChange = output<DifficultyId>();

  protected readonly options = DIFFICULTIES;
  /** The description one sentence to a line, which keeps each statement whole on a narrow screen. */
  protected readonly description = computed(() => difficultyById(this.value()).description.split(/(?<=\.)\s+/));
  protected readonly color = computed(() => difficultyColor(this.value()));
  protected readonly index = computed(() => DIFFICULTIES.findIndex((option) => option.id === this.value()));

  private readonly segments = viewChildren<ElementRef<HTMLElement>>('segment');

  protected select(id: DifficultyId): void {
    if (id !== this.value()) this.valueChange.emit(id);
  }

  protected onKeydown(event: KeyboardEvent): void {
    if (event.altKey || event.ctrlKey || event.metaKey) return;
    const count = DIFFICULTIES.length;
    const current = this.index();
    let target: number;
    switch (event.key) {
      case 'ArrowRight':
      case 'ArrowDown':
        target = (current + 1) % count;
        break;
      case 'ArrowLeft':
      case 'ArrowUp':
        target = (current + count - 1) % count;
        break;
      case 'Home':
        target = 0;
        break;
      case 'End':
        target = count - 1;
        break;
      case ' ': {
        event.preventDefault();
        const focused = this.segments().findIndex((segment) => segment.nativeElement === event.target);
        if (focused >= 0) this.select(DIFFICULTIES[focused].id);
        return;
      }
      default:
        return;
    }
    event.preventDefault();
    this.select(DIFFICULTIES[target].id);
    this.segments()[target]?.nativeElement.focus();
  }
}
