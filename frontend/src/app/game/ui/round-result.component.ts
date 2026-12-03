import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core';
import { midiToHz, noteName } from '../../music/notes';
import { spectralColor } from '../../visual/spectral-palette';
import { difficultyById } from '../difficulty';
import { formatError, formatHz, notePosition, RoundResult, tierLabel } from '../pitch-match';
import { tierColor } from './tier-color';

/** Error, in cents, at either end of the tuning meter; larger errors pin the marker there. */
const METER_RANGE_CENTS = 50;
/** The same, in semitones, for the tempered levels, where the error is a whole number of them. */
const METER_RANGE_SEMITONES = 2;
/** Half-width of the shaded band, in cents: the Great tier. */
const ZONE_CENTS = 15;
/** The same, in semitones: the Close tier reaches a semitone either side of the note. */
const ZONE_SEMITONES = 1;

/**
 * A locked-in round: the rating pops in, then the error, the points and a tuning meter that
 * reveals the target, centred, against the player's note. The meter reads in cents on the
 * continuous level and in semitones, with a mark at each, on the tempered ones; the notes
 * below it carry their names there.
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
    '[style.--zone]': 'zoneHalfWidth()',
    '[attr.data-kind]': 'kind()',
  },
})
export class RoundResultComponent {
  readonly result = input.required<RoundResult>();

  protected readonly kind = computed(() => difficultyById(this.result().difficulty).targetKind);
  protected readonly label = computed(() => tierLabel(this.result().tier));
  protected readonly error = computed(() => formatError(this.result()));
  protected readonly points = computed(() => this.result().points);
  protected readonly targetReadout = computed(() => this.readout(this.result().round.targetMidi));
  protected readonly guessReadout = computed(() => this.readout(this.result().guessMidi));
  protected readonly tierColor = computed(() => tierColor(this.result().tier));
  protected readonly targetColor = computed(() => spectralColor(notePosition(this.result().round.targetMidi)));
  protected readonly guessColor = computed(() => spectralColor(notePosition(this.result().guessMidi)));
  private readonly meterRangeCents = computed(() =>
    this.kind() === 'tempered' ? METER_RANGE_SEMITONES * 100 : METER_RANGE_CENTS,
  );
  /** Marker position on the meter, from -1 (a meter range flat or more) to 1 (sharp or more). */
  protected readonly meterOffset = computed(() => {
    return Math.max(-1, Math.min(1, this.result().cents / this.meterRangeCents()));
  });
  /** Half-width of the shaded band as a share of the meter's half-width. */
  protected readonly zoneHalfWidth = computed(() => {
    const cents = this.kind() === 'tempered' ? ZONE_SEMITONES * 100 : ZONE_CENTS;
    return cents / this.meterRangeCents();
  });

  /** A pitch as the card shows it: the note name before the frequency on the tempered levels. */
  private readout(midi: number): string {
    const hz = formatHz(midiToHz(midi));
    return this.kind() === 'tempered' ? `${noteName(midi)} · ${hz}` : hz;
  }
}
