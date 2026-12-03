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
import { ActivatedRoute, Router } from '@angular/router';
import { midiToHz, noteName, spokenNoteName } from '../music/notes';
import { AudioContextService } from '../services/audio-context.service';
import { KnobComponent } from '../ui/knob/knob.component';
import { spectralColor } from '../visual/spectral-palette';
import { readBestScore, readLastDifficulty, recordScore, rememberDifficulty, SCORE_STORAGE } from './best-score';
import { DifficultyId, isDifficultyId, listenPhaseMs } from './difficulty';
import { GameAudio, MIN_TARGET_SECONDS } from './game-audio';
import { describeError, formatHz, KNOB_RANGE, notePosition, ROUND_COUNT, RoundResult, tierLabel } from './pitch-match';
import { GAME_RANDOM, PitchMatchSession } from './pitch-match-session';
import { CountUpDirective } from './ui/count-up.directive';
import { DifficultyBadgeComponent } from './ui/difficulty-badge.component';
import { DifficultySelectorComponent } from './ui/difficulty-selector.component';
import { GameSummaryComponent } from './ui/game-summary.component';
import { ParticleBurstComponent } from './ui/particle-burst.component';
import { RoundPipsComponent } from './ui/round-pips.component';
import { RoundResultComponent } from './ui/round-result.component';
import { tierColor } from './ui/tier-color';

/** Query parameter of the route that preselects a difficulty: `/play?level=easy`. */
export const LEVEL_PARAM = 'level';
/** Particles in the burst of each celebrated rating. */
const BURST_PARTICLES = { perfect: 150, great: 80 } as const;
/** The finishing chime of a new best plays on this pitch (A4). */
const FANFARE_HZ = 440;

/** Elements where typed characters are text input, so the game's keys stay off. */
const TEXT_ENTRY_SELECTOR = 'textarea, select, [contenteditable="true"], input';
/** Elements that give Enter and the arrow keys their own meaning. */
const INTERACTIVE_SELECTOR = 'button, a[href], [role="slider"], [role="radio"]';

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
 * The title screen chooses the difficulty, which `/play?level=easy|medium|hard` can preselect;
 * the route keeps the query parameter in step with the choice. The difficulty decides how the
 * knob moves (in whole semitones on the notes, in 5 cents on any frequency), how long the
 * target sounds and whether it can be heard again.
 *
 * Keys: T plays the target while held, where the difficulty allows it, the arrow keys tune by
 * one knob step (Page Up and Page Down by a larger one) and Enter locks the note in, then
 * moves on.
 */
@Component({
  selector: 'app-pitch-match',
  imports: [
    CountUpDirective,
    DifficultyBadgeComponent,
    DifficultySelectorComponent,
    GameSummaryComponent,
    KnobComponent,
    ParticleBurstComponent,
    RoundPipsComponent,
    RoundResultComponent,
  ],
  templateUrl: './pitch-match.component.html',
  styleUrl: './pitch-match.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: {
    '[attr.data-phase]': 'phase()',
    '[attr.data-difficulty]': 'session.difficultyId()',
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
  private readonly router = inject(Router);
  private readonly route = inject(ActivatedRoute);

  readonly session = new PitchMatchSession(inject(GAME_RANDOM), ROUND_COUNT, this.initialDifficulty());
  readonly phase = this.session.phase;
  readonly difficulty = this.session.difficulty;

  readonly knobMin = -KNOB_RANGE;
  readonly knobMax = KNOB_RANGE;

  private readonly knob = viewChild<KnobComponent, ElementRef<HTMLElement>>(KnobComponent, { read: ElementRef });
  private readonly nextButton = viewChild<ElementRef<HTMLButtonElement>>('nextButton');
  private readonly summary = viewChild(GameSummaryComponent);
  private readonly selector = viewChild<DifficultySelectorComponent, ElementRef<HTMLElement>>(DifficultySelectorComponent, {
    read: ElementRef,
  });
  private readonly particles = viewChild(ParticleBurstComponent);

  private readonly bestScore = signal(readBestScore(this.storage, this.session.difficultyId()));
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
  /** Whether the target can sound again; some difficulties never allow it. */
  readonly canHearTarget = this.session.canReplayTarget;
  private readonly tempered = computed(() => this.difficulty().targetKind === 'tempered');

  /**
   * Colour of the player's note, which tints the knob and its halo. It appears once the knob
   * is the player's and never shows the target's colour before the round is locked in.
   */
  readonly noteColor = computed(() => {
    const phase = this.phase();
    if (phase !== 'tuning' && phase !== 'result') return null;
    return spectralColor(notePosition(this.session.guessMidi()));
  });
  /** The player's note as written under the knob: the note name before its frequency on the notes. */
  readonly knobReadout = computed(() => {
    if (this.phase() === 'listening') return '···';
    const midi = this.session.guessMidi();
    const hz = formatHz(midiToHz(midi));
    return this.tempered() ? `${noteName(midi)} · ${hz}` : hz;
  });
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
  readonly knobValueText = computed(() => {
    const midi = this.session.guessMidi();
    const hertz = `${Math.round(midiToHz(midi))} hertz`;
    return this.tempered() ? `Your note, ${spokenNoteName(midi)}, ${hertz}` : `Your note, ${hertz}`;
  });
  readonly nudgeDownLabel = computed(() => (this.tempered() ? 'A semitone lower' : '5 cents lower'));
  readonly nudgeUpLabel = computed(() => (this.tempered() ? 'A semitone higher' : '5 cents higher'));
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

  /** Chooses the difficulty of the next game on the title screen and keeps the route's query in step. */
  chooseDifficulty(id: DifficultyId): void {
    if (!this.session.setDifficulty(id)) return;
    this.bestScore.set(readBestScore(this.storage, id));
    void this.router.navigate([], {
      relativeTo: this.route,
      queryParams: { [LEVEL_PARAM]: id },
      queryParamsHandling: 'merge',
      replaceUrl: true,
    });
  }

  /** Starts a game. Called from the Start or Play again click, so it may start the sound. */
  start(): void {
    this.prepareAudio();
    if (!this.session.start()) return;
    rememberDifficulty(this.storage, this.session.difficultyId());
    this.newBest.set(false);
    this.enterRound();
  }

  /** Returns from the summary to the title to pick the difficulty again. */
  changeDifficulty(): void {
    if (!this.session.backToIntro()) return;
    this.newBest.set(false);
    this.afterRender(() =>
      this.selector()?.nativeElement.querySelector<HTMLElement>('[role="radio"][tabindex="0"]')?.focus(),
    );
  }

  /** Sets the player's note from the knob. */
  onKnobChange(value: number): void {
    const before = this.session.offset();
    if (!this.session.setOffset(value)) return;
    this.audio?.setPlayerHz(midiToHz(this.session.guessMidi()));
    if (this.tempered() && this.session.offset() !== before) this.audio?.playDetent();
  }

  /** Moves the player's note by `steps` knob steps, on the knob's grid. */
  nudge(steps: number): void {
    const step = this.difficulty().knobStep;
    const value = Math.round((this.session.offset() + steps * step) / step) * step;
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
      `${tierLabel(result.tier)}! ${describeError(result)}. ${result.points} points. ` +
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
        const { knobStep, knobLargeStep } = this.difficulty();
        const steps = event.key.startsWith('Page') ? Math.round(knobLargeStep / knobStep) : 1;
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

  /** The difficulty a visit opens on: the `level` query parameter, else the one played last. */
  private initialDifficulty(): DifficultyId {
    const level = this.route.snapshot.queryParamMap.get(LEVEL_PARAM);
    return isDifficultyId(level) ? level : readLastDifficulty(this.storage);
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
    const difficulty = this.difficulty();
    this.audio?.playTarget(midiToHz(round.targetMidi), difficulty.targetDurationMs / 1000);
    this.announce(`Round ${this.session.roundIndex() + 1} of ${this.session.roundCount}. Listen to the target note.`);
    this.listenTimer = setTimeout(() => this.beginTuning(), listenPhaseMs(difficulty));
  }

  private beginTuning(): void {
    this.targetSounding.set(false);
    if (!this.session.beginTuning()) return;
    this.audio?.startPlayer(midiToHz(this.session.guessMidi()));
    this.announce(
      'Your turn. Turn the knob until your note matches, then press Enter.' +
        (this.canHearTarget() ? ' Hold T to hear the target.' : ''),
    );
    this.afterRender(() => this.dial()?.focus());
  }

  private finish(): void {
    const total = this.session.totalScore();
    const { best, isNewBest } = recordScore(this.storage, this.session.difficultyId(), total);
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
