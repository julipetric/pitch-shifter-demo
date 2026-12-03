import { ComponentFixture, fakeAsync, flush, TestBed, tick } from '@angular/core/testing';
import { provideRouter, Router } from '@angular/router';
import { midiToHz, noteName } from '../music/notes';
import { AudioContextService } from '../services/audio-context.service';
import { spectralColor } from '../visual/spectral-palette';
import { BEST_SCORE_KEY, bestScoreKey, LAST_DIFFICULTY_KEY, SCORE_STORAGE, ScoreStorage } from './best-score';
import { DifficultyId, listenPhaseMs } from './difficulty';
import { GameAudio } from './game-audio';
import { formatHz, notePosition, ROUND_COUNT, seededRandom } from './pitch-match';
import { PitchMatchComponent } from './pitch-match.component';
import { GAME_RANDOM } from './pitch-match-session';

describe('PitchMatchComponent', () => {
  let fixture: ComponentFixture<PitchMatchComponent>;
  let component: PitchMatchComponent;
  let stored: Record<string, string>;
  let acquire: jasmine.Spy;

  const host = () => fixture.nativeElement as HTMLElement;
  const query = <T extends Element = HTMLElement>(selector: string) => host().querySelector(selector) as T | null;
  const text = () => host().textContent ?? '';
  const dial = () => query('[role="slider"]')!;
  const announcement = () => query('[role="status"][aria-live="polite"]')?.textContent ?? '';
  const button = (label: string) =>
    Array.from(host().querySelectorAll('button')).find((candidate) => candidate.textContent?.includes(label)) ?? null;
  const radios = () => Array.from(host().querySelectorAll<HTMLElement>('[role="radio"]'));
  const radio = (level: DifficultyId) => host().querySelector<HTMLElement>(`[role="radio"][data-level="${level}"]`)!;
  const checkedLevel = () => radios().find((candidate) => candidate.getAttribute('aria-checked') === 'true')?.dataset['level'];
  const listenMs = () => listenPhaseMs(component.difficulty());

  function render(): void {
    fixture.detectChanges();
  }

  /** Replaces the view with a fresh one, so only one game listens to the keyboard. */
  function reopen(): void {
    fixture.destroy();
    fixture = TestBed.createComponent(PitchMatchComponent);
    component = fixture.componentInstance;
    render();
  }

  function key(type: 'keydown' | 'keyup', name: string, target: EventTarget = document.body): KeyboardEvent {
    const event = new KeyboardEvent(type, { key: name, bubbles: true, cancelable: true });
    target.dispatchEvent(event);
    render();
    return event;
  }

  /** Chooses a difficulty on the title screen. */
  function choose(level: DifficultyId): void {
    radio(level).click();
    render();
  }

  /** Chooses a difficulty, starts a game and waits for the knob of the first round. */
  function startAndListen(level: DifficultyId = 'hard'): void {
    choose(level);
    button('Start')!.click();
    render();
    tick(listenMs());
    render();
  }

  /** Tunes the round in play to `cents` from the target. */
  function tuneTo(cents: number): void {
    const round = component.session.round()!;
    component.onKnobChange(-round.startOffset + cents / 100);
    render();
  }

  /** Tunes the round in play to `semitones` from the target, on the notes. */
  function tuneToNote(semitones: number): void {
    const round = component.session.round()!;
    component.onKnobChange(-round.startOffset + semitones);
    render();
  }

  beforeEach(() => {
    stored = {};
    const storage: ScoreStorage = {
      getItem: (name) => stored[name] ?? null,
      setItem: (name, value) => (stored[name] = value),
    };
    // An offline context builds the game's graph like a live one, without a sound device.
    const context = new OfflineAudioContext({ numberOfChannels: 1, length: 128, sampleRate: 48_000 });
    TestBed.configureTestingModule({
      imports: [PitchMatchComponent],
      providers: [
        provideRouter([]),
        { provide: GAME_RANDOM, useValue: seededRandom(7) },
        { provide: SCORE_STORAGE, useValue: storage },
      ],
    });
    const contexts = TestBed.inject(AudioContextService);
    acquire = spyOn(contexts, 'acquire').and.returnValue(context as unknown as AudioContext);
    spyOn(contexts, 'resume').and.resolveTo();
    fixture = TestBed.createComponent(PitchMatchComponent);
    component = fixture.componentInstance;
    render();
  });

  describe('intro', () => {
    it('invites the player to start, without touching audio', () => {
      expect(query('.intro-title')?.textContent).toContain('Pitch Match');
      expect(button('Start')).not.toBeNull();
      expect(acquire).not.toHaveBeenCalled();
      expect(query('app-knob')).toBeNull();
    });

    it('shows the best score of the difficulty kept from earlier visits', () => {
      stored[bestScoreKey('medium')] = '612';
      reopen();

      expect((fixture.nativeElement as HTMLElement).textContent).toContain('Best 612');
    });

    it('shows the best of each difficulty as it is chosen', () => {
      stored[bestScoreKey('easy')] = '300';
      stored[bestScoreKey('hard')] = '480';
      reopen();
      expect(text()).not.toContain('Best 300');

      choose('easy');
      expect(query('.intro-foot')?.textContent).toContain('Best 300');
      choose('hard');
      expect(query('.intro-foot')?.textContent).toContain('Best 480');
    });

    it('counts a score saved before the difficulties as the best of Hard', () => {
      stored[BEST_SCORE_KEY] = '612';
      reopen();
      expect(query('.intro-foot')?.textContent).not.toContain('612');

      choose('hard');

      expect(query('.intro-foot')?.textContent).toContain('Best 612');
    });
  });

  describe('difficulty selector', () => {
    it('offers Easy, Medium and Hard as a radio group, with Medium chosen', () => {
      expect(query('[role="radiogroup"]')?.getAttribute('aria-label')).toBe('Difficulty');
      expect(radios().map((candidate) => candidate.textContent?.trim())).toEqual(['Easy', 'Medium', 'Hard']);
      expect(checkedLevel()).toBe('medium');
      expect(query('.description')?.textContent).toContain('You hear the target once');
    });

    it('keeps only the chosen option in the tab order', () => {
      expect(radios().map((candidate) => candidate.getAttribute('tabindex'))).toEqual(['-1', '0', '-1']);

      choose('hard');

      expect(radios().map((candidate) => candidate.getAttribute('tabindex'))).toEqual(['-1', '-1', '0']);
    });

    it('chooses on a click and describes the choice', () => {
      choose('easy');

      expect(checkedLevel()).toBe('easy');
      expect(component.session.difficultyId()).toBe('easy');
      expect(query('.description')?.textContent).toContain('Replay the target as often as you like');
      choose('hard');
      expect(query('.description')?.textContent).toContain('Any frequency');
    });

    it('moves the choice and the focus with the arrow keys, wrapping at the ends', () => {
      radio('medium').focus();

      key('keydown', 'ArrowRight', radio('medium'));
      expect(checkedLevel()).toBe('hard');
      expect(document.activeElement).toBe(radio('hard'));

      key('keydown', 'ArrowRight', radio('hard'));
      expect(checkedLevel()).toBe('easy');
      expect(document.activeElement).toBe(radio('easy'));

      key('keydown', 'ArrowLeft', radio('easy'));
      expect(checkedLevel()).toBe('hard');

      key('keydown', 'ArrowUp', radio('hard'));
      expect(checkedLevel()).toBe('medium');

      key('keydown', 'ArrowDown', radio('medium'));
      expect(checkedLevel()).toBe('hard');
    });

    it('jumps to the first and last option with Home and End', () => {
      key('keydown', 'End', radio('medium'));
      expect(checkedLevel()).toBe('hard');

      key('keydown', 'Home', radio('hard'));
      expect(checkedLevel()).toBe('easy');
    });

    it('chooses the focused option with Space and does not scroll the page', () => {
      radio('hard').focus();

      const event = key('keydown', ' ', radio('hard'));

      expect(checkedLevel()).toBe('hard');
      expect(event.defaultPrevented).toBeTrue();
    });

    it('leaves other keys and modified arrows alone', () => {
      key('keydown', 'a', radio('medium'));
      const modified = new KeyboardEvent('keydown', { key: 'ArrowRight', ctrlKey: true, bubbles: true, cancelable: true });
      radio('medium').dispatchEvent(modified);
      render();

      expect(checkedLevel()).toBe('medium');
      expect(modified.defaultPrevented).toBeFalse();
    });

    it('starts the game with Enter from a focused option, on the chosen difficulty', fakeAsync(() => {
      radio('medium').focus();
      key('keydown', 'ArrowRight', radio('medium'));

      key('keydown', 'Enter', radio('hard'));

      expect(component.phase()).toBe('listening');
      expect(component.session.difficultyId()).toBe('hard');
      flush();
    }));

    it('shows the keys that apply to the chosen difficulty', () => {
      expect(query('.steps')?.textContent).toContain('Hear the target once');
      expect(query('.steps kbd')?.textContent).not.toBe('T');

      choose('easy');

      expect(query('.steps')?.textContent).not.toContain('once');
      expect(query('.steps kbd')?.textContent).toBe('T');
    });
  });

  describe('difficulty and the route', () => {
    let router: Router;

    function open(url: string): Promise<void> {
      return router.navigateByUrl(url).then(() => reopen());
    }

    beforeEach(() => {
      router = TestBed.inject(Router);
    });

    for (const level of ['easy', 'medium', 'hard'] as const) {
      it(`preselects ${level} from ?level=${level}`, async () => {
        await open(`/?level=${level}`);

        expect(checkedLevel()).toBe(level);
        expect(component.session.difficultyId()).toBe(level);
      });
    }

    it('ignores a level that does not exist', async () => {
      await open('/?level=nightmare');

      expect(checkedLevel()).toBe('medium');
    });

    it('prefers the query parameter to the difficulty played last', async () => {
      stored[LAST_DIFFICULTY_KEY] = 'hard';

      await open('/?level=easy');

      expect(checkedLevel()).toBe('easy');
    });

    it('opens on the difficulty played last when the route names none', async () => {
      stored[LAST_DIFFICULTY_KEY] = 'hard';

      await open('/');

      expect(checkedLevel()).toBe('hard');
    });

    it('writes the choice to the query parameter without adding a history entry', async () => {
      const navigate = spyOn(router, 'navigate').and.callThrough();

      choose('easy');
      await fixture.whenStable();

      expect(navigate).toHaveBeenCalledWith(
        [],
        jasmine.objectContaining({ queryParams: { level: 'easy' }, queryParamsHandling: 'merge', replaceUrl: true }),
      );
      expect(router.url).toContain('level=easy');
    });

    it('keeps the other query parameters when it writes the choice', async () => {
      await router.navigateByUrl('/?utm=demo');

      choose('hard');
      await fixture.whenStable();

      expect(router.url).toContain('utm=demo');
      expect(router.url).toContain('level=hard');
    });

    it('remembers a difficulty once it is played, and not before', fakeAsync(() => {
      choose('easy');
      expect(stored[LAST_DIFFICULTY_KEY]).toBeUndefined();

      button('Start')!.click();
      render();

      expect(stored[LAST_DIFFICULTY_KEY]).toBe('easy');
      flush();
    }));
  });

  describe('a round', () => {
    it('starts sound from the Start click and plays the target while the knob waits', fakeAsync(() => {
      const playTarget = spyOn(GameAudio.prototype, 'playTarget').and.callThrough();

      button('Start')!.click();
      render();

      const round = component.session.round()!;
      expect(acquire).toHaveBeenCalled();
      expect(component.phase()).toBe('listening');
      expect(playTarget).toHaveBeenCalledWith(midiToHz(round.targetMidi), jasmine.any(Number));
      expect(query('app-knob')?.classList).toContain('is-disabled');
      expect(query('.dial-zone')?.classList).toContain('is-sounding');
      expect(announcement()).toContain('Round 1 of 5');
      expect(query('app-round-pips')?.getAttribute('aria-label')).toBe('Round 1 of 5');
      flush();
    }));

    it("hands the knob over with the player's note sounding and focused", fakeAsync(() => {
      const startPlayer = spyOn(GameAudio.prototype, 'startPlayer').and.callThrough();

      startAndListen();

      expect(component.phase()).toBe('tuning');
      expect(query('app-knob')?.classList).not.toContain('is-disabled');
      expect(startPlayer).toHaveBeenCalledWith(midiToHz(component.session.guessMidi()));
      expect(document.activeElement).toBe(dial());
      flush();
    }));

    it("keeps the knob's focus ring off after a pointer press and shows it from the next key press", fakeAsync(() => {
      const ringOpacity = () => host().style.getPropertyValue('--knob-focus-opacity');
      expect(ringOpacity()).toBe('0');

      document.body.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }));
      startAndListen();

      expect(document.activeElement).toBe(dial());
      expect(ringOpacity()).toBe('0');

      key('keydown', 'ArrowUp');
      expect(ringOpacity()).toBe('');

      document.body.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }));
      render();
      expect(ringOpacity()).toBe('0');
      flush();
    }));

    it('shows the focus ring when the game was started from the keyboard', fakeAsync(() => {
      key('keydown', 'Enter');
      render();
      tick(listenMs());
      render();

      expect(component.phase()).toBe('tuning');
      expect(document.activeElement).toBe(dial());
      expect(host().style.getPropertyValue('--knob-focus-opacity')).toBe('');
      flush();
    }));

    it('never shows the target before lock-in, only the colour of the player\'s note', fakeAsync(() => {
      startAndListen();
      const round = component.session.round()!;

      tuneTo(3);

      expect(text()).not.toContain(formatHz(midiToHz(round.targetMidi)));
      expect(host().style.getPropertyValue('--note')).toBe(spectralColor(notePosition(component.session.guessMidi())));
      expect(query('app-round-result')).toBeNull();
      flush();
    }));

    it("follows the knob with the player's note", fakeAsync(() => {
      const setPlayerHz = spyOn(GameAudio.prototype, 'setPlayerHz').and.callThrough();
      startAndListen();

      component.onKnobChange(1.5);

      expect(setPlayerHz).toHaveBeenCalledWith(midiToHz(component.session.guessMidi()));
      flush();
    }));

    it('tunes by 5 cents with the arrow keys and by a semitone with Page Up and Page Down', fakeAsync(() => {
      startAndListen();
      (document.activeElement as HTMLElement | null)?.blur();

      key('keydown', 'ArrowUp');
      key('keydown', 'ArrowUp');
      key('keydown', 'ArrowLeft');
      expect(component.session.offset()).toBeCloseTo(0.05, 9);

      key('keydown', 'PageDown');
      expect(component.session.offset()).toBeCloseTo(-0.95, 9);
      flush();
    }));

    it('plays the target while T is held, on Easy', fakeAsync(() => {
      const startTarget = spyOn(GameAudio.prototype, 'startTarget').and.callThrough();
      const stopTarget = spyOn(GameAudio.prototype, 'stopTarget').and.callThrough();
      startAndListen('easy');
      stopTarget.calls.reset();

      key('keydown', 't');
      expect(startTarget).toHaveBeenCalledTimes(1);
      expect(query('.dial-zone')?.classList).toContain('is-sounding');

      key('keyup', 't');
      expect(stopTarget).toHaveBeenCalledTimes(1);
      flush();
    }));

    it('locks in with Enter and reveals the result', fakeAsync(() => {
      const feedback = spyOn(GameAudio.prototype, 'playFeedback').and.callThrough();
      startAndListen();
      tuneTo(12);

      key('keydown', 'Enter', dial());

      expect(component.phase()).toBe('result');
      expect(query('app-round-result .rating')?.textContent).toContain('Great');
      expect(query('app-round-result')?.textContent).toContain('12 ¢ sharp');
      expect(text()).toContain(formatHz(midiToHz(component.session.round()!.targetMidi)));
      expect(announcement()).toContain('Great! 12 cents sharp. 113 points.');
      expect(feedback).toHaveBeenCalledWith('great', jasmine.any(Number));
      expect(document.activeElement?.textContent).toContain('Next round');
      flush();
    }));

    it('ignores Enter on a focused button, which clicks it itself', fakeAsync(() => {
      startAndListen('easy');

      key('keydown', 'Enter', button('Hear target')!);

      expect(component.phase()).toBe('tuning');
      flush();
    }));
  });

  describe('a whole game', () => {
    function playGame(cents: number, level: DifficultyId = 'hard'): void {
      startAndListen(level);
      for (let round = 0; round < ROUND_COUNT; round++) {
        if (level === 'hard') tuneTo(cents);
        else tuneToNote(cents / 100);
        key('keydown', 'Enter', dial());
        button(round === ROUND_COUNT - 1 ? 'See results' : 'Next round')!.click();
        render();
        tick(listenMs());
        render();
      }
    }

    it('ends on a summary with the total, a bar per round and the best score saved', fakeAsync(() => {
      playGame(0);

      expect(component.phase()).toBe('summary');
      expect(query('.verdict')?.textContent).toContain('Golden ear');
      expect(host().querySelectorAll('.bar').length).toBe(ROUND_COUNT);
      expect(query('.best-badge')?.textContent).toContain('New best');
      expect(stored[bestScoreKey('hard')]).toBe('750');
      expect(announcement()).toContain('750 points, a new best');
      expect(document.activeElement?.textContent).toContain('Play again');
      flush();
    }));

    it('shows the difficulty played and its own best on the summary', fakeAsync(() => {
      stored[bestScoreKey('easy')] = '900';
      stored[bestScoreKey('medium')] = '700';
      reopen();

      playGame(100, 'medium');

      expect(component.phase()).toBe('summary');
      const summary = query('app-game-summary')!;
      expect(summary.querySelector('app-difficulty-badge')?.textContent).toContain('Medium');
      expect(summary.querySelector('.best-score')?.textContent).toContain('Best 700');
      expect(summary.textContent).not.toContain('New best');
      expect(stored[bestScoreKey('medium')]).toBe('700');
      expect(stored[bestScoreKey('easy')]).toBe('900');
      flush();
    }));

    it('records a best for the difficulty played and leaves the others alone', fakeAsync(() => {
      stored[bestScoreKey('hard')] = '740';

      playGame(0, 'easy');

      expect(stored[bestScoreKey('easy')]).toBe('750');
      expect(stored[bestScoreKey('hard')]).toBe('740');
      expect(query('.best-badge')?.textContent).toContain('New best');
      flush();
    }));

    it('plays another game on the same difficulty from "Play again"', fakeAsync(() => {
      playGame(0, 'easy');

      button('Play again')!.click();
      render();
      tick(listenMs());
      render();

      expect(component.session.difficultyId()).toBe('easy');
      expect(component.phase()).toBe('tuning');
      expect(host().querySelector('app-difficulty-badge')?.textContent).toContain('Easy');
      expect(button('Hear target')).not.toBeNull();
      flush();
    }));

    it('goes back to the title from "Change difficulty", with the chosen option focused', fakeAsync(() => {
      playGame(0, 'easy');

      button('Change difficulty')!.click();
      render();

      expect(component.phase()).toBe('intro');
      expect(query('[role="radiogroup"]')).not.toBeNull();
      expect(checkedLevel()).toBe('easy');
      expect(document.activeElement).toBe(radio('easy'));

      choose('hard');
      button('Start')!.click();
      render();

      expect(component.phase()).toBe('listening');
      expect(component.session.difficultyId()).toBe('hard');
      expect(component.session.totalScore()).toBe(0);
      flush();
    }));

    it('starts over from the summary', fakeAsync(() => {
      playGame(40);

      button('Play again')!.click();
      render();

      expect(component.phase()).toBe('listening');
      expect(component.session.totalScore()).toBe(0);
      expect(query('app-round-pips')?.getAttribute('aria-label')).toBe('Round 1 of 5');
      flush();
    }));
  });

  describe('on the notes (Easy and Medium)', () => {
    it('hands the knob over after the target has sounded for 1.4 s', fakeAsync(() => {
      const playTarget = spyOn(GameAudio.prototype, 'playTarget').and.callThrough();
      choose('medium');
      button('Start')!.click();
      render();

      expect(playTarget).toHaveBeenCalledWith(jasmine.any(Number), 1.4);
      tick(listenPhaseMs(component.difficulty()) - 1);
      expect(component.phase()).toBe('listening');
      tick(1);
      expect(component.phase()).toBe('tuning');
      flush();
    }));

    it('names the note under the knob and speaks it', fakeAsync(() => {
      startAndListen('easy');
      const midi = component.session.guessMidi();

      expect(Number.isInteger(midi)).toBeTrue();
      expect(query('.readout')?.textContent).toBe(`${noteName(midi)} · ${formatHz(midiToHz(midi))}`);
      expect(dial().getAttribute('aria-valuetext')).toContain(noteName(midi).replace('#', ' sharp '));
      expect(dial().getAttribute('aria-valuetext')).toContain(`${Math.round(midiToHz(midi))} hertz`);
      flush();
    }));

    it('moves the note a semitone at a time and names each one', fakeAsync(() => {
      startAndListen('medium');
      const start = component.session.guessMidi();

      component.onKnobChange(1);
      render();
      expect(component.session.guessMidi()).toBe(start + 1);
      expect(query('.readout')?.textContent).toContain(noteName(start + 1));

      component.onKnobChange(-2);
      render();
      expect(query('.readout')?.textContent).toContain(noteName(start - 2));
      flush();
    }));

    it('keeps the knob on the notes whatever value it proposes', fakeAsync(() => {
      startAndListen('easy');

      component.onKnobChange(2.4);

      expect(component.session.offset()).toBe(2);
      expect(Number.isInteger(component.session.guessMidi())).toBeTrue();
      flush();
    }));

    it('steps by a semitone with the arrow keys and by three with Page Up and Page Down', fakeAsync(() => {
      startAndListen('medium');
      (document.activeElement as HTMLElement | null)?.blur();

      key('keydown', 'ArrowUp');
      key('keydown', 'ArrowUp');
      key('keydown', 'ArrowLeft');
      expect(component.session.offset()).toBe(1);

      key('keydown', 'PageUp');
      expect(component.session.offset()).toBe(4);
      key('keydown', 'PageDown');
      key('keydown', 'PageDown');
      expect(component.session.offset()).toBe(-2);
      flush();
    }));

    it('steps with the knob\'s own keys on the same grid', fakeAsync(() => {
      startAndListen('easy');

      key('keydown', 'ArrowRight', dial());

      expect(component.session.offset()).toBe(1);
      expect(dial().getAttribute('aria-valuenow')).toBe('1');
      flush();
    }));

    it('labels the nudge buttons in semitones and steps by one', fakeAsync(() => {
      startAndListen('easy');
      const nudges = Array.from(host().querySelectorAll<HTMLButtonElement>('.nudge'));

      expect(nudges.map((candidate) => candidate.getAttribute('aria-label'))).toEqual([
        'A semitone lower',
        'A semitone higher',
      ]);
      nudges[1].click();
      expect(component.session.offset()).toBe(1);
      nudges[0].click();
      nudges[0].click();
      expect(component.session.offset()).toBe(-1);
      flush();
    }));

    it('ticks as the knob settles on each note, and only when the note changes', fakeAsync(() => {
      const detent = spyOn(GameAudio.prototype, 'playDetent').and.callThrough();
      startAndListen('easy');

      component.onKnobChange(1);
      component.onKnobChange(1);
      component.onKnobChange(0);

      expect(detent).toHaveBeenCalledTimes(2);
      flush();
    }));

    it('rates the right note Perfect and says it is on the note', fakeAsync(() => {
      const feedback = spyOn(GameAudio.prototype, 'playFeedback').and.callThrough();
      startAndListen('easy');
      tuneToNote(0);

      key('keydown', 'Enter', dial());

      const round = component.session.round()!;
      expect(query('app-round-result .rating')?.textContent).toContain('Perfect');
      expect(query('app-round-result .points')?.textContent).toContain('+150');
      expect(query('app-round-result .error')?.textContent).toContain('On the note');
      expect(query('app-round-result')?.textContent).toContain(`${noteName(round.targetMidi)} · ${formatHz(midiToHz(round.targetMidi))}`);
      expect(announcement()).toContain('Perfect! on the note. 150 points.');
      expect(feedback).toHaveBeenCalledWith('perfect', jasmine.any(Number));
      flush();
    }));

    it('rates a semitone off Close, worth 50 points', fakeAsync(() => {
      startAndListen('easy');
      tuneToNote(1);

      key('keydown', 'Enter', dial());

      expect(query('app-round-result .rating')?.textContent).toContain('Close');
      expect(query('app-round-result .points')?.textContent).toContain('+50');
      expect(query('app-round-result .error')?.textContent).toContain('1 semitone sharp');
      expect(announcement()).toContain('Close! 1 semitone sharp. 50 points.');
      flush();
    }));

    it('rates two semitones off Off, worth nothing', fakeAsync(() => {
      startAndListen('medium');
      tuneToNote(-2);

      key('keydown', 'Enter', dial());

      expect(query('app-round-result .rating')?.textContent).toContain('Off');
      expect(query('app-round-result .error')?.textContent).toContain('2 semitones flat');
      expect(component.session.totalScore()).toBe(0);
      flush();
    }));

    it('reads the meter in semitones', fakeAsync(() => {
      startAndListen('easy');
      tuneToNote(1);

      key('keydown', 'Enter', dial());

      const result = query('app-round-result')!;
      expect(result.getAttribute('data-kind')).toBe('tempered');
      expect(result.style.getPropertyValue('--offset')).toBe('0.5');
      expect(result.querySelectorAll('.meter-mark').length).toBe(2);
      flush();
    }));
  });

  describe('replaying the target', () => {
    it('offers "Hear target" on Easy', fakeAsync(() => {
      startAndListen('easy');

      expect(button('Hear target')).not.toBeNull();
      expect(component.session.canReplayTarget()).toBeTrue();
      flush();
    }));

    for (const level of ['medium', 'hard'] as const) {
      it(`has no "Hear target" button on ${level}, and T does nothing`, fakeAsync(() => {
        const startTarget = spyOn(GameAudio.prototype, 'startTarget').and.callThrough();
        startAndListen(level);

        const event = key('keydown', 't');
        key('keyup', 't');

        expect(button('Hear target')).toBeNull();
        expect(query('.hear-button')).toBeNull();
        expect(startTarget).not.toHaveBeenCalled();
        expect(event.defaultPrevented).toBeFalse();
        expect(component.session.canReplayTarget()).toBeFalse();
        flush();
      }));

      it(`refuses to replay the target on ${level} even when asked directly`, fakeAsync(() => {
        const startTarget = spyOn(GameAudio.prototype, 'startTarget').and.callThrough();
        startAndListen(level);

        component.hearTargetStart();
        component.hearTargetEnd();

        expect(startTarget).not.toHaveBeenCalled();
        expect(component.isTargetSounding()).toBeFalse();
        flush();
      }));
    }

    it('does not offer the hint about T in the spoken prompt where it is not allowed', fakeAsync(() => {
      startAndListen('medium');
      expect(announcement()).not.toContain('Hold T');
      flush();
    }));

    it('offers the hint about T on Easy', fakeAsync(() => {
      startAndListen('easy');
      expect(announcement()).toContain('Hold T to hear the target');
      flush();
    }));
  });

  describe('Hard', () => {
    it('plays a shorter target and hands the knob over sooner', fakeAsync(() => {
      const playTarget = spyOn(GameAudio.prototype, 'playTarget').and.callThrough();
      choose('hard');
      button('Start')!.click();
      render();

      expect(playTarget).toHaveBeenCalledWith(jasmine.any(Number), 0.8);
      tick(1099);
      expect(component.phase()).toBe('listening');
      tick(1);
      expect(component.phase()).toBe('tuning');
      flush();
    }));

    it('reads the frequency alone under the knob and moves in 5 cents', fakeAsync(() => {
      startAndListen('hard');
      const midi = component.session.guessMidi();

      expect(query('.readout')?.textContent).toBe(formatHz(midiToHz(midi)));
      expect(dial().getAttribute('aria-valuetext')).toBe(`Your note, ${Math.round(midiToHz(midi))} hertz`);
      expect(host().querySelector('.nudge')?.getAttribute('aria-label')).toBe('5 cents lower');
      flush();
    }));

    it('does not tick as the knob moves', fakeAsync(() => {
      const detent = spyOn(GameAudio.prototype, 'playDetent').and.callThrough();
      startAndListen('hard');

      component.onKnobChange(1.3);

      expect(detent).not.toHaveBeenCalled();
      flush();
    }));

    it('reads the meter in cents', fakeAsync(() => {
      startAndListen('hard');
      tuneTo(25);

      key('keydown', 'Enter', dial());

      const result = query('app-round-result')!;
      expect(result.getAttribute('data-kind')).toBe('continuous');
      expect(result.style.getPropertyValue('--offset')).toBe('0.5');
      expect(result.querySelectorAll('.meter-mark').length).toBe(0);
      flush();
    }));
  });

  describe('header', () => {
    it('shows the difficulty as a badge once a game is under way', fakeAsync(() => {
      expect(query('.game-head')).toBeNull();

      startAndListen('easy');

      expect(query('.game-head app-difficulty-badge')?.textContent).toContain('Easy');
      flush();
    }));
  });

  it('plays silently, and says so, where Web Audio is unavailable', fakeAsync(() => {
    acquire.and.returnValue(null);

    startAndListen();

    expect(component.phase()).toBe('tuning');
    expect(query('.no-sound')?.textContent).toContain('Sound isn’t available');
    flush();
  }));

  it('silences its sound when the view goes away', fakeAsync(() => {
    const dispose = spyOn(GameAudio.prototype, 'dispose').and.callThrough();
    startAndListen();

    fixture.destroy();

    expect(dispose).toHaveBeenCalled();
    flush();
  }));
});
