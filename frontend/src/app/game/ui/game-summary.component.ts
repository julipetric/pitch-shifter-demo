import { ChangeDetectionStrategy, Component, computed, ElementRef, input, output, viewChild } from '@angular/core';
import { RouterLink } from '@angular/router';
import { spectralColor } from '../../visual/spectral-palette';
import { DifficultyId } from '../difficulty';
import { describeError, formatErrorShort, MAX_ROUND_POINTS, notePosition, RoundResult, tierLabel, verdict } from '../pitch-match';
import { CountUpDirective } from './count-up.directive';
import { DifficultyBadgeComponent } from './difficulty-badge.component';

interface Bar {
  readonly label: string;
  readonly error: string;
  readonly points: number;
  /** Bar height as a share of the most a round can score. */
  readonly fill: number;
  /** Colour of the round's target note. */
  readonly color: string;
  readonly spoken: string;
}

/**
 * End of a game: a verdict, the total counting up, the difficulty played with its best score,
 * and one bar per round in the colour of its target note, as tall as its points. It offers
 * another game on the same difficulty, a return to the title to change it, and the way back
 * to the player.
 */
@Component({
  selector: 'app-game-summary',
  imports: [CountUpDirective, DifficultyBadgeComponent, RouterLink],
  templateUrl: './game-summary.component.html',
  styleUrl: './game-summary.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class GameSummaryComponent {
  readonly results = input.required<readonly RoundResult[]>();
  readonly total = input.required<number>();
  readonly difficulty = input.required<DifficultyId>();
  /** Best score of the difficulty played. */
  readonly best = input.required<number>();
  readonly isNewBest = input(false);

  readonly playAgain = output<void>();
  readonly changeDifficulty = output<void>();

  private readonly playAgainButton = viewChild.required<ElementRef<HTMLButtonElement>>('playAgainButton');

  protected readonly maxTotal = computed(() => this.results().length * MAX_ROUND_POINTS);
  protected readonly verdict = computed(() => verdict(this.total(), this.results().length));
  protected readonly bars = computed<Bar[]>(() =>
    this.results().map((result, i) => ({
      label: tierLabel(result.tier),
      error: formatErrorShort(result),
      points: result.points,
      fill: Math.max(0.04, result.points / MAX_ROUND_POINTS),
      color: spectralColor(notePosition(result.round.targetMidi)),
      spoken: `Round ${i + 1}: ${tierLabel(result.tier)}, ${describeError(result)}, ${result.points} points`,
    })),
  );

  /** Moves keyboard focus to "Play again", the next thing to do. */
  focus(): void {
    this.playAgainButton().nativeElement.focus();
  }
}
