import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core';
import { spectralColor } from '../../visual/spectral-palette';
import { formatCents, formatHz, midiToHz, notePosition, RoundResult, tierLabel } from '../pitch-match';
import { tierColor } from './tier-color';

/** Error, in cents, at either end of the tuning meter; larger errors pin the marker there. */
const METER_RANGE_CENTS = 50;

/**
 * A locked-in round: the rating pops in, then the error, the points and a tuning meter that
 * reveals the target, centred, against the player's note.
 */
@Component({
  selector: 'app-round-result',
  templateUrl: './round-result.component.html',
  styleUrl: './round-result.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: {
    '[attr.data-tier]': 'result().tier',
    '[style.--tier]': 'tierColor()',
    '[style.--target]': 'targetColor()',
    '[style.--guess]': 'guessColor()',
    '[style.--offset]': 'meterOffset()',
  },
})
export class RoundResultComponent {
  readonly result = input.required<RoundResult>();

  protected readonly label = computed(() => tierLabel(this.result().tier));
  protected readonly error = computed(() => formatCents(this.result().cents));
  protected readonly points = computed(() => this.result().points);
  protected readonly targetHz = computed(() => formatHz(midiToHz(this.result().round.targetMidi)));
  protected readonly guessHz = computed(() => formatHz(midiToHz(this.result().guessMidi)));
  protected readonly tierColor = computed(() => tierColor(this.result().tier));
  protected readonly targetColor = computed(() => spectralColor(notePosition(this.result().round.targetMidi)));
  protected readonly guessColor = computed(() => spectralColor(notePosition(this.result().guessMidi)));
  /** Marker position on the meter, from -1 (50 cents flat or more) to 1 (50 cents sharp or more). */
  protected readonly meterOffset = computed(() => {
    const cents = this.result().cents;
    return Math.max(-1, Math.min(1, cents / METER_RANGE_CENTS));
  });
}
