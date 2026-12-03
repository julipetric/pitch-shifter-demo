import {
  afterNextRender,
  ChangeDetectionStrategy,
  Component,
  computed,
  DestroyRef,
  ElementRef,
  inject,
  Injector,
  signal,
  viewChild,
} from '@angular/core';
import { AudioContextService } from '../services/audio-context.service';
import { KnobComponent } from '../ui/knob/knob.component';
import { spectralColor } from '../visual/spectral-palette';
import { readBestScore, recordScore, SCORE_STORAGE } from './best-score';
import { GameAudio, MIN_TARGET_SECONDS } from './game-audio';
import {
  describeCents,
  formatHz,
  KNOB_RANGE,
  KNOB_STEP,
  midiToHz,
  notePosition,
  RoundResult,
  tierLabel,
} from './pitch-match';
import { GAME_RANDOM, PitchMatchSession } from './pitch-match-session';
import { CountUpDirective } from './ui/count-up.directive';
import { GameSummaryComponent } from './ui/game-summary.component';
import { ParticleBurstComponent } from './ui/particle-burst.component';
import { RoundPipsComponent } from './ui/round-pips.component';
import { RoundResultComponent } from './ui/round-result.component';
import { tierColor } from './ui/tier-color';

/** How long the target sounds at the start of a round. */
export const LISTEN_SECONDS = 1.4;
/** From the start of a round to the knob being handed over: the target plus a short breath. */
export const LISTEN_PHASE_MS = 1700;
/** Pointer travel over the knob's whole range: about 4 cents per pixel, fine enough for a finger. */
const KNOB_TRAVEL_PX = 600;
/** Particles in the burst of each celebrated rating. */
const BURST_PARTICLES = { perfect: 150, great: 80 } as const;
/** The finishing chime of a new best plays on this pitch (A4). */
const FANFARE_HZ = 440;

/** Elements where typed characters are text input, so the game's keys stay off. */
const TEXT_ENTRY_SELECTOR = 'textarea, select, [contenteditable="true"], input';
/** Elements that give Enter and the arrow keys their own meaning. */
const INTERACTIVE_SELECTOR = 'button, a[href], [role="slider"]';

/**
 * Pitch Match: hear a target note, then turn the knob until your own note matches it.
 *
 * {@link PitchMatchSession} holds the rules and the state; this view adds the sound
 * ({@link GameAudio}), the timing of each round, the keyboard and the feedback. Sound starts
 * from the Start click, the user gesture browsers require, in the app's shared audio context.
 *
 * The knob takes focus when tuning begins, so the arrow keys work at once. Its focus ring shows
 * while the last input was a key, and stays hidden after a pointer press, where a ring around a
 * control the player did not ask to focus only distracts.
 *
 * Keys: T plays the target while held, the arrow keys tune by 5 cents (Page Up and Page Down
 * by a semitone) and Enter locks the note in, then moves on.
 */
@Component({
  selector: 'app-pitch-match',
  imports: [CountUpDirective, GameSummaryComponent, KnobComponent, ParticleBurstComponent, RoundPipsComponent, RoundResultComponent],
  templateUrl: './pitch-match.component.html',
  styleUrl: './pitch-match.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: {
    '[attr.data-phase]': 'phase()',
    '[style.--note]': 'noteColor()',
    '[style.--knob-focus-opacity]': 'keyboardActive() ? null : 0',
    '(document:pointerdown)': 'keyboardActive.set(false)',
    '(document:keydown)': 'onKeydown($event)',
    '(document:keyup)': 'onKeyup($event)',
  },
})
export class PitchMatchComponent {
  private readonly contexts = inject(AudioContextService);
  private readonly storage = inject(SCORE_STORAGE);
  private readonly injector = inject(Injector);

  readonly session = new PitchMatchSession(inject(GAME_RANDOM));
  readonly phase = this.session.phase;

  readonly knobMin = -KNOB_RANGE;
  readonly knobMax = KNOB_RANGE;
  readonly knobStep = KNOB_STEP;
  readonly knobTravel = KNOB_TRAVEL_PX;

  private readonly knob = viewChild<KnobComponent, ElementRef<HTMLElement>>(KnobComponent, { read: ElementRef });
  private readonly nextButton = viewChild<ElementRef<HTMLButtonElement>>('nextButton');
  private readonly summary = viewChild(GameSummaryComponent);
  private readonly particles = viewChild(ParticleBurstComponent);

  private readonly bestScore = signal(readBestScore(this.storage));
  private readonly newBest = signal(false);
  private readonly announcementText = signal('');
  private readonly targetSounding = signal(false);
  /** True from a key press until the next pointer press: whether the focus ring should show. */
  readonly keyboardActive = signal(false);
  private readonly soundAvailable = signal(true);

  readonly best = this.bestScore.asReadonly();
  readonly isNewBest = this.newBest.asReadonly();
  /** Text for the polite live region: each phase change and result, for screen readers. */
  readonly announcement = this.announcementText.asReadonly();
  /** True while the target note sounds, which the view shows as ripples around the knob. */
  readonly isTargetSounding = this.targetSounding.asReadonly();
  readonly hasSound = this.soundAvailable.asReadonly();

  readonly canTune = computed(() => this.phase() === 'tuning');
  readonly canHearTarget = computed(() => this.phase() === 'tuning' || this.phase() === 'result');

  /**
   * Colour of the player's note, which tints the knob and its halo. It appears once the knob
   * is the player's and never shows the target's colour before the round is locked in.
   */
  readonly noteColor = computed(() => {
    const phase = this.phase();
    if (phase !== 'tuning' && phase !== 'result') return null;
    return spectralColor(notePosition(this.session.guessMidi()));
  });
  readonly knobReadout = computed(() => (this.phase() === 'listening' ? '···' : formatHz(midiToHz(this.session.guessMidi()))));
  readonly knobCaption = computed(() => {
    switch (this.phase()) {
      case 'listening':
        return 'Listen…';
      case 'tuning':
        return 'Turn to match';
      default:
        return 'Locked in';
    }
  });
  readonly knobValueText = computed(() => `Your note, ${Math.round(midiToHz(this.session.guessMidi()))} hertz`);
  readonly prompt = computed(() => {
    const round = `Round ${this.session.roundIndex() + 1}`;
    switch (this.phase()) {
      case 'listening':
        return `${round} · Listen to the target`;
      case 'tuning':
        return `${round} · Match the target`;
      default:
        return `${round} · Locked in`;
    }
  });
  readonly result = this.session.currentResult;
  readonly nextLabel = computed(() => (this.session.isLastRound() ? 'See results' : 'Next round'));

  private audio: GameAudio | null = null;
  private listenTimer: ReturnType<typeof setTimeout> | undefined;
  private soundingTimer: ReturnType<typeof setTimeout> | undefined;
  private targetHeld = false;

  constructor() {
    inject(DestroyRef).onDestroy(() => {
      clearTimeout(this.listenTimer);
      clearTimeout(this.soundingTimer);
      this.audio?.dispose();
      this.audio = null;
    });
  }

  /** Starts a game. Called from the Start or Play again click, so it may start the sound. */
  start(): void {
    this.prepareAudio();
    if (!this.session.start()) return;
    this.newBest.set(false);
    this.enterRound();
  }

  /** Sets the player's note from the knob. */
  onKnobChange(value: number): void {
    if (!this.session.setOffset(value)) return;
    this.audio?.setPlayerHz(midiToHz(this.session.guessMidi()));
  }

  /** Moves the player's note by `steps` knob steps, on the knob's grid. */
  nudge(steps: number): void {
    const value = Math.round((this.session.offset() + steps * KNOB_STEP) / KNOB_STEP) * KNOB_STEP;
    this.onKnobChange(Number(value.toFixed(2)));
  }

  hearTargetStart(): void {
    const round = this.session.round();
    if (!this.canHearTarget() || !round || this.targetHeld) return;
    this.targetHeld = true;
    clearTimeout(this.soundingTimer);
    this.targetSounding.set(true);
    this.audio?.startTarget(midiToHz(round.targetMidi));
  }

  hearTargetEnd(): void {
    if (!this.targetHeld) return;
    this.targetHeld = false;
    this.audio?.stopTarget();
    this.soundingTimer = setTimeout(() => this.targetSounding.set(false), MIN_TARGET_SECONDS * 1000);
  }

  /** Pointer presses on "Hear target" hold the note; a keyboard click plays it once. */
  onHearTargetClick(event: MouseEvent): void {
    if (event.detail !== 0) return;
    this.hearTargetStart();
    this.hearTargetEnd();
  }

  lockIn(): void {
    const result = this.session.lockIn();
    if (!result) return;
    this.targetHeld = false;
    this.audio?.stopPlayer();
    this.audio?.stopTarget();
    this.audio?.playFeedback(result.tier, midiToHz(result.round.targetMidi));
    this.announce(
      `${tierLabel(result.tier)}! ${describeCents(result.cents)}. ${result.points} points. ` +
        `Score ${this.session.totalScore()}.`,
    );
    this.afterRender(() => {
      this.celebrate(result);
      this.nextButton()?.nativeElement.focus();
    });
  }

  /** Moves on from a result: the next round, or the summary after the last one. */
  next(): void {
    if (!this.session.next()) return;
    if (this.phase() === 'summary') this.finish();
    else this.enterRound();
  }

  onKeydown(event: KeyboardEvent): void {
    this.keyboardActive.set(true);
    if (event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey) return;
    const target = event.target instanceof Element ? event.target : null;
    if (target?.closest(TEXT_ENTRY_SELECTOR)) return;
    const onControl = !!target?.closest(INTERACTIVE_SELECTOR);
    const phase = this.phase();

    switch (event.key) {
      case 't':
      case 'T':
        if (!this.canHearTarget()) return;
        if (!event.repeat) this.hearTargetStart();
        break;
      case 'Enter':
        // A focused button or link handles Enter itself, as a click.
        if (target?.closest('button, a[href]')) return;
        if (phase === 'tuning') this.lockIn();
        else if (phase === 'result') this.next();
        else if (phase === 'intro' || phase === 'summary') this.start();
        else return;
        break;
      case 'ArrowUp':
      case 'ArrowRight':
      case 'ArrowDown':
      case 'ArrowLeft':
      case 'PageUp':
      case 'PageDown': {
        if (!this.canTune() || onControl) return;
        const direction = event.key === 'ArrowUp' || event.key === 'ArrowRight' || event.key === 'PageUp' ? 1 : -1;
        const steps = event.key.startsWith('Page') ? Math.round(1 / KNOB_STEP) : 1;
        this.nudge(direction * steps);
        break;
      }
      default:
        return;
    }
    event.preventDefault();
  }

  onKeyup(event: KeyboardEvent): void {
    if (event.key === 't' || event.key === 'T') this.hearTargetEnd();
  }

  /** Creates the game's sound in the shared context; called from a user gesture. */
  private prepareAudio(): void {
    if (!this.audio) {
      const context = this.contexts.acquire();
      if (context) {
        try {
          this.audio = new GameAudio(context);
        } catch {
          this.audio = null;
        }
      }
      this.soundAvailable.set(this.audio !== null);
    }
    void this.contexts.resume();
  }

  /** Plays the round's target, then hands the knob over. */
  private enterRound(): void {
    const round = this.session.round();
    if (!round) return;
    clearTimeout(this.listenTimer);
    clearTimeout(this.soundingTimer);
    this.targetHeld = false;
    this.targetSounding.set(true);
    this.audio?.playTarget(midiToHz(round.targetMidi), LISTEN_SECONDS);
    this.announce(`Round ${this.session.roundIndex() + 1} of ${this.session.roundCount}. Listen to the target note.`);
    this.listenTimer = setTimeout(() => this.beginTuning(), LISTEN_PHASE_MS);
  }

  private beginTuning(): void {
    this.targetSounding.set(false);
    if (!this.session.beginTuning()) return;
    this.audio?.startPlayer(midiToHz(this.session.guessMidi()));
    this.announce('Your turn. Turn the knob until your note matches, then press Enter. Hold T to hear the target.');
    this.afterRender(() => this.dial()?.focus());
  }

  private finish(): void {
    const total = this.session.totalScore();
    const { best, isNewBest } = recordScore(this.storage, total);
    this.bestScore.set(best);
    this.newBest.set(isNewBest);
    if (isNewBest) this.audio?.playFeedback('perfect', FANFARE_HZ);
    this.announce(`Game over. ${total} points${isNewBest ? ', a new best' : `. Best ${best}`}.`);
    this.afterRender(() => this.summary()?.focus());
  }

  /** Bursts confetti from the knob for a Great or a Perfect. */
  private celebrate(result: RoundResult): void {
    if (result.tier !== 'perfect' && result.tier !== 'great') return;
    const origin = this.dial();
    if (origin) this.particles()?.burst(origin, BURST_PARTICLES[result.tier], tierColor(result.tier));
  }

  /** The knob's dial, the element that takes focus and the slider keys. */
  private dial(): HTMLElement | null {
    return this.knob()?.nativeElement.querySelector<HTMLElement>('[role="slider"]') ?? null;
  }

  private announce(text: string): void {
    this.announcementText.set(text);
  }

  private afterRender(callback: () => void): void {
    afterNextRender(callback, { injector: this.injector });
  }
}
