import { ComponentFixture, DeferBlockBehavior, fakeAsync, flushMicrotasks, TestBed, tick } from '@angular/core/testing';
import { MatSlideToggleChange } from '@angular/material/slide-toggle';
import { provideNoopAnimations } from '@angular/platform-browser/animations';
import { AppComponent } from './app.component';
import { AUDIO_API_BASE_URL } from './audio-api.token';
import { PRESETS } from './music/presets';
import { PlaybackEngine } from './playback/playback-engine.service';
import { AudioAnalysisService } from './services/audio-analysis.service';
import { MAX_PING_ATTEMPTS, retryDelayMs } from './services/backend-status.service';

/** Minimal stand-in for the DOM event emitted by a range input. */
function sliderEvent(value: number): Event {
  return { target: { valueAsNumber: value, value: `${value}` } } as unknown as Event;
}

function preset(id: string) {
  const match = PRESETS.find((candidate) => candidate.id === id);
  if (!match) throw new Error(`Unknown preset ${id}`);
  return match;
}

describe('AppComponent', () => {
  let fixture: ComponentFixture<AppComponent>;
  let component: AppComponent;
  let engine: PlaybackEngine;
  let fetchSpy: jasmine.Spy<typeof fetch>;
  let srcSetter: jasmine.Spy;

  const host = () => fixture.nativeElement as HTMLElement;
  const text = () => host().textContent ?? '';
  const query = <T extends Element = HTMLElement>(selector: string) => host().querySelector(selector) as T;
  const audio = () => query<HTMLAudioElement>('audio');
  /** The last source given to the audio element, resolved against the page. */
  const audioSrc = () => new URL(srcSetter.calls.mostRecent().args[0] as string, document.baseURI);
  const render = () => {
    TestBed.flushEffects();
    fixture.detectChanges();
  };

  /** Gives the audio element the metadata of a track `duration` seconds long. */
  const loadMetadata = (duration: number) => {
    Object.defineProperty(audio(), 'duration', { value: duration, configurable: true });
    Object.defineProperty(audio(), 'readyState', { value: HTMLMediaElement.HAVE_METADATA, configurable: true });
    audio().dispatchEvent(new Event('loadedmetadata'));
    render();
  };

  /** Moves the element to `seconds` on the source timeline, as playback does. */
  const playTo = (seconds: number) => {
    audio().currentTime = seconds;
    audio().dispatchEvent(new Event('timeupdate'));
    render();
  };

  const press = (key: string, target: EventTarget = document.body) => {
    const event = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true });
    target.dispatchEvent(event);
    render();
    return event;
  };

  beforeEach(() => {
    fetchSpy = spyOn(window, 'fetch').and.returnValue(new Promise<Response>(() => undefined));
    // The src setter only records each source, so no audio is fetched in these tests.
    srcSetter = spyOnProperty(HTMLMediaElement.prototype, 'src', 'set');
    TestBed.configureTestingModule({
      imports: [AppComponent],
      // Deferred waveform blocks stay on their placeholders, so no audio is decoded in these tests.
      deferBlockBehavior: DeferBlockBehavior.Manual,
      providers: [provideNoopAnimations(), { provide: AUDIO_API_BASE_URL, useValue: 'https://api.example.com' }],
    });
    fixture = TestBed.createComponent(AppComponent);
    component = fixture.componentInstance;
    engine = TestBed.inject(PlaybackEngine);
    fixture.detectChanges();
    // A plain value the tests can set: the element has no media to seek in.
    Object.defineProperty(audio(), 'currentTime', { value: 0, writable: true });
  });

  it('shows the application title and the track', () => {
    expect(query('.brand-name').textContent).toContain('Pitch Shifter');
    expect(query('.track-title').textContent).toContain('Maple Leaf Rag');
  });

  it('starts paused with neutral controls and an empty processed lane', () => {
    expect(query('.play-button').getAttribute('aria-label')).toBe('Play');
    expect(text()).toContain('100%');
    expect(text()).toContain('0 st');
    expect(text()).toContain('Turn a knob or pick a preset to hear the processed version.');
    expect(engine.isProcessingActive()).toBeFalse();
  });

  it('plays the track file from its own origin, without the API', () => {
    expect(audioSrc().origin).toBe(window.location.origin);
    expect(audioSrc().pathname).toMatch(/\/audio\/maple-leaf-rag\.mp3$/);
    expect(audio().crossOrigin).toBe('anonymous');
    const apiCalls = fetchSpy.calls.allArgs().map(([url]) => String(url));
    expect(apiCalls).toEqual(['https://api.example.com/health']);
  });

  it('shows the source duration from the track file', () => {
    loadMetadata(125);

    expect(query('.lane-time').textContent).toContain('2:05');
    expect(query('.timecode-total').textContent).toContain('2:05');
  });

  describe('HQ renderer status', () => {
    it('reports the renderer ready once its health check answers', fakeAsync(() => {
      TestBed.resetTestingModule();
      fetchSpy.and.resolveTo(new Response(null, { status: 200 }));
      TestBed.configureTestingModule({
        imports: [AppComponent],
        deferBlockBehavior: DeferBlockBehavior.Manual,
        providers: [provideNoopAnimations(), { provide: AUDIO_API_BASE_URL, useValue: '' }],
      });
      fixture = TestBed.createComponent(AppComponent);
      fixture.detectChanges();
      expect(query('.server-status').textContent).toContain('Checking HQ renderer');

      flushMicrotasks();
      fixture.detectChanges();

      expect(query('.server-status').textContent).toContain('HQ renderer ready');
      expect(query('.server-status').getAttribute('data-state')).toBe('ready');
      tick(5000);
    }));

    it('reports the renderer waking up, then resting when it never answers', fakeAsync(() => {
      TestBed.resetTestingModule();
      fetchSpy.and.rejectWith(new TypeError('Failed to fetch'));
      TestBed.configureTestingModule({
        imports: [AppComponent],
        deferBlockBehavior: DeferBlockBehavior.Manual,
        providers: [provideNoopAnimations(), { provide: AUDIO_API_BASE_URL, useValue: '' }],
      });
      fixture = TestBed.createComponent(AppComponent);
      fixture.detectChanges();
      flushMicrotasks();
      fixture.detectChanges();
      expect(query('.server-status').textContent).toContain('HQ renderer waking up');

      for (let attempt = 0; attempt < MAX_PING_ATTEMPTS; attempt++) tick(retryDelayMs(attempt));
      fixture.detectChanges();

      expect(query('.server-status').textContent).toContain('HQ renderer resting');
      expect(query('.play-button')).not.toBeNull();
      expect(query('[role="alert"]')).toBeNull();
    }));
  });

  describe('playback errors', () => {
    it('explains a failed load in plain words and loads the track again on retry', () => {
      loadMetadata(100);
      audio().dispatchEvent(new Event('error'));
      render();

      const notice = query('[role="alert"]');
      expect(notice.textContent).toContain('The recording didn’t load');
      expect(text()).not.toContain('docker');
      const loads = srcSetter.calls.count();

      (notice.querySelector('button') as HTMLButtonElement).click();
      render();

      expect(srcSetter.calls.count()).toBe(loads + 1);
      expect(audioSrc().pathname).toMatch(/maple-leaf-rag\.mp3$/);
      expect(query('[role="alert"]')).toBeNull();
    });
  });

  describe('tempo', () => {
    it('changes the playback rate at once, without a request or a new source', () => {
      loadMetadata(100);
      const loads = srcSetter.calls.count();

      component.onTempoInput(50);
      render();

      expect(audio().playbackRate).toBe(0.5);
      expect(audio().defaultPlaybackRate).toBe(0.5);
      expect(srcSetter.calls.count()).toBe(loads);
      expect(fetchSpy).toHaveBeenCalledTimes(1);
    });

    it('stretches the displayed duration when the tempo is lowered', () => {
      loadMetadata(100);

      component.onTempoInput(50);
      render();

      expect(query('.timecode-total').textContent).toContain('3:20');
      expect(text()).toContain('50%');
      expect(text()).toContain('0.50× speed');
    });

    it('keeps the musical position when the tempo changes', () => {
      loadMetadata(100);
      playTo(40);

      component.onTempoInput(50);
      render();

      // 40 s of source is 80 s into playback at half speed.
      expect(query('.timecode-current').textContent).toContain('1:20');
      expect(audio().currentTime).toBe(40);
    });

    it('shows the processed lane with the processed duration as soon as the tempo changes', () => {
      loadMetadata(100);

      component.onTempoInput(80);
      render();

      expect(text()).not.toContain('Turn a knob or pick a preset');
      expect(text()).toContain('Loading processed waveform');
      expect(query('.lane-summary').textContent).toContain('80% tempo');
      const laneTimes = host().querySelectorAll('.lane-time');
      expect(laneTimes[1].textContent).toContain('2:05');
    });
  });

  describe('pitch', () => {
    it('snaps the pitch to half-semitone steps', () => {
      component.onPitchInput(3.3);
      expect(engine.pitchSemitones()).toBe(3.5);

      component.onPitchInput(-0.2);
      expect(engine.pitchSemitones()).toBe(0);
    });

    it('names the interval of the pitch shift', () => {
      component.onPitchInput(7);
      render();

      expect(text()).toContain('+7 st');
      expect(text()).toContain('Perfect fifth up');
    });

    it('lets the pitch follow the tempo when pitch preservation is switched off', () => {
      component.onPitchInput(5);
      component.onTempoInput(50);

      component.onPreservePitchChange({ checked: false } as MatSlideToggleChange);
      render();

      expect(engine.preservePitch()).toBeFalse();
      expect(engine.pitchSemitones()).toBe(0);
      expect(audio().preservesPitch).toBeFalse();
      expect(component.pitchDisplayValue()).toBeCloseTo(-12, 6);
      expect(text()).toContain('Follows tempo');
    });

    it('shifts the pitch of the track file in the browser, without the API', () => {
      component.onPitchInput(5);
      render();

      expect(engine.pitchSemitones()).toBe(5);
      expect(audioSrc().pathname).toMatch(/maple-leaf-rag\.mp3$/);
      const apiCalls = fetchSpy.calls.allArgs().map(([url]) => String(url));
      expect(apiCalls).toEqual(['https://api.example.com/health']);
    });

    it('disables the pitch control and explains why where the browser cannot shift pitch', () => {
      spyOn(TestBed.inject(AudioAnalysisService), 'attach').and.returnValue(false);
      spyOn(audio(), 'play').and.resolveTo();
      component.togglePlay();
      render();

      const pitchKnob = query('app-knob[label="Pitch"]');
      expect(engine.canShiftPitch()).toBeFalse();
      expect(pitchKnob.classList).toContain('is-disabled');
      expect(pitchKnob.textContent).toContain('Not supported here');
      expect(pitchKnob.querySelector('[role="slider"]')?.getAttribute('aria-valuetext')).toContain('unavailable in this browser');

      expect(press(']').defaultPrevented).toBeFalse();
      component.applyPreset(preset('chipmunk'));
      expect(engine.pitchSemitones()).toBe(0);
    });
  });

  describe('presets', () => {
    it('applies a preset in one step and marks it active', () => {
      component.applyPreset(preset('chipmunk'));
      render();

      expect(engine.params()).toEqual({ tempoPercent: 100, preservePitch: true, pitchSemitones: 12 });
      expect(query('.preset[aria-pressed="true"]').textContent).toContain('Chipmunk');
    });

    it('keeps the musical position when a preset changes the tempo', () => {
      loadMetadata(100);
      playTo(30);

      component.applyPreset(preset('slow-motion'));
      render();

      expect(engine.currentTime()).toBeCloseTo(50, 6);
      expect(audio().currentTime).toBe(30);
      expect(audio().playbackRate).toBe(0.6);
      expect(audio().preservesPitch).toBeFalse();
    });
  });

  describe('seeking and playheads', () => {
    it('seeks to the position clicked on a waveform, on the source timeline', () => {
      loadMetadata(100);
      component.onTempoInput(50);

      component.seekToFraction(0.25);
      render();

      expect(audio().currentTime).toBe(25);
      expect(query('.timecode-current').textContent).toContain('0:50');
    });

    it('seeks with the slider in playback seconds', () => {
      loadMetadata(100);
      component.onTempoInput(50);
      render();

      component.onSeekInput(sliderEvent(100));
      render();
      expect(component.seekValue()).toBe(100);
      expect(audio().currentTime).toBe(0);

      component.onSeekCommit(sliderEvent(100));
      render();
      expect(audio().currentTime).toBe(50);
    });

    it('writes one playhead fraction for both lanes, aligned by musical position', () => {
      loadMetadata(100);
      component.onTempoInput(50);
      playTo(25);

      expect(query('.lanes').style.getPropertyValue('--wf-progress')).toBe('0.25000');
    });
  });

  describe('keyboard shortcuts', () => {
    it('toggles playback with Space or K', () => {
      const toggle = spyOn(component, 'togglePlay');

      expect(press(' ').defaultPrevented).toBeTrue();
      press('k');

      expect(toggle).toHaveBeenCalledTimes(2);
    });

    it('leaves Space to the focused control', () => {
      const toggle = spyOn(component, 'togglePlay');

      press(' ', query('.preset'));

      expect(toggle).not.toHaveBeenCalled();
    });

    it('seeks 5 seconds of playback with the arrow keys', () => {
      loadMetadata(100);
      component.onTempoInput(50);
      playTo(20);

      press('ArrowRight');

      // 5 s of playback at half speed is 2.5 s of source.
      expect(audio().currentTime).toBe(22.5);
    });

    it('moves the pitch by a semitone with the bracket keys', () => {
      press(']');
      press(']');
      press('[');

      expect(engine.pitchSemitones()).toBe(1);
    });

    it('moves the tempo in steps of 5% with - and +', () => {
      press('-');
      expect(engine.tempoPercent()).toBe(95);

      press('+');
      press('=');
      expect(engine.tempoPercent()).toBe(105);
    });

    it('selects presets with the number keys and returns to the original with 0', () => {
      press('4');
      expect(component.activePresetId()).toBe('chipmunk');

      press('0');
      expect(component.activePresetId()).toBe('original');
      expect(engine.isProcessingActive()).toBeFalse();
    });

    it('opens and closes the shortcut list with ?', () => {
      const dialog = query('app-shortcuts-dialog');

      press('?');
      expect(dialog.matches(':popover-open')).toBeTrue();

      press('?');
      expect(dialog.matches(':popover-open')).toBeFalse();
    });

    it('ignores shortcuts combined with modifier keys', () => {
      const event = new KeyboardEvent('keydown', { key: '4', ctrlKey: true, bubbles: true, cancelable: true });
      document.body.dispatchEvent(event);

      expect(component.activePresetId()).toBe('original');
      expect(event.defaultPrevented).toBeFalse();
    });
  });

  describe('volume', () => {
    it('tracks the volume slider on the audio element', () => {
      component.onVolumeInput(sliderEvent(0.25));

      expect(audio().volume).toBeCloseTo(0.25, 2);
    });

    it('mutes and restores the previous volume', () => {
      component.onVolumeInput(sliderEvent(0.4));

      component.toggleMute();
      expect(audio().volume).toBe(0);

      component.toggleMute();
      expect(audio().volume).toBeCloseTo(0.4, 2);
    });
  });

  it('offers the HQ download in the deck', () => {
    expect(query('.deck app-hq-download button').textContent).toContain('Download HQ');
  });
});
