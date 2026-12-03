import { ComponentFixture, fakeAsync, flush, TestBed, tick } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { AudioContextService } from '../services/audio-context.service';
import { spectralColor } from '../visual/spectral-palette';
import { BEST_SCORE_KEY, SCORE_STORAGE, ScoreStorage } from './best-score';
import { GameAudio } from './game-audio';
import { formatHz, midiToHz, notePosition, ROUND_COUNT, seededRandom } from './pitch-match';
import { LISTEN_PHASE_MS, PitchMatchComponent } from './pitch-match.component';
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

  function render(): void {
    fixture.detectChanges();
  }

  function key(type: 'keydown' | 'keyup', name: string, target: EventTarget = document.body): KeyboardEvent {
    const event = new KeyboardEvent(type, { key: name, bubbles: true, cancelable: true });
    target.dispatchEvent(event);
    render();
    return event;
  }

  /** Starts a game and waits for the knob of the first round. */
  function startAndListen(): void {
    button('Start')!.click();
    render();
    tick(LISTEN_PHASE_MS);
    render();
  }

  /** Tunes the round in play to `cents` from the target. */
  function tuneTo(cents: number): void {
    const round = component.session.round()!;
    component.onKnobChange(-round.startOffset + cents / 100);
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

    it('shows the best score kept from earlier visits', () => {
      stored[BEST_SCORE_KEY] = '612';
      fixture = TestBed.createComponent(PitchMatchComponent);
      fixture.detectChanges();

      expect((fixture.nativeElement as HTMLElement).textContent).toContain('Best 612');
    });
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
      tick(LISTEN_PHASE_MS);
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

    it('plays the target while T is held', fakeAsync(() => {
      const startTarget = spyOn(GameAudio.prototype, 'startTarget').and.callThrough();
      const stopTarget = spyOn(GameAudio.prototype, 'stopTarget').and.callThrough();
      startAndListen();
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
      startAndListen();

      key('keydown', 'Enter', button('Hear target')!);

      expect(component.phase()).toBe('tuning');
      flush();
    }));
  });

  describe('a whole game', () => {
    function playGame(cents: number): void {
      startAndListen();
      for (let round = 0; round < ROUND_COUNT; round++) {
        tuneTo(cents);
        key('keydown', 'Enter', dial());
        button(round === ROUND_COUNT - 1 ? 'See results' : 'Next round')!.click();
        render();
        tick(LISTEN_PHASE_MS);
        render();
      }
    }

    it('ends on a summary with the total, a bar per round and the best score saved', fakeAsync(() => {
      playGame(0);

      expect(component.phase()).toBe('summary');
      expect(query('.verdict')?.textContent).toContain('Golden ear');
      expect(host().querySelectorAll('.bar').length).toBe(ROUND_COUNT);
      expect(query('.best-badge')?.textContent).toContain('New best');
      expect(stored[BEST_SCORE_KEY]).toBe('750');
      expect(announcement()).toContain('750 points, a new best');
      expect(document.activeElement?.textContent).toContain('Play again');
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
