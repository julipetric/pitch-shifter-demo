import { signal, WritableSignal } from '@angular/core';
import { fakeAsync, TestBed, tick } from '@angular/core/testing';
import { AUDIO_API_BASE_URL } from '../audio-api.token';
import { BackendStatus, BackendStatusService } from '../services/backend-status.service';
import { applyPlaybackParams, DEFAULT_VOLUME, PlaybackEngine, PlaybackRateTarget } from './playback-engine.service';
import { SERVER_PITCH_SETTLE_MS } from './server-pitch-route';

/**
 * An audio element whose media state the test controls: its duration, position and ready
 * state are plain values, so no audio has to load for the engine to see them.
 */
function controllableAudio(): HTMLAudioElement & { metadata(duration: number): void } {
  const element = document.createElement('audio');
  // A plain `src` value keeps the element from loading anything, so no network event arrives.
  Object.defineProperty(element, 'src', { value: '', writable: true });
  Object.defineProperty(element, 'currentTime', { value: 0, writable: true });
  Object.defineProperty(element, 'readyState', { value: HTMLMediaElement.HAVE_NOTHING, writable: true });
  Object.defineProperty(element, 'duration', { value: Number.NaN, writable: true });
  const media = element as { -readonly [K in 'duration' | 'readyState']: number };
  return Object.assign(element, {
    metadata(duration: number) {
      media.duration = duration;
      media.readyState = HTMLMediaElement.HAVE_METADATA;
      element.dispatchEvent(new Event('loadedmetadata'));
    },
  });
}

describe('applyPlaybackParams', () => {
  const target = (extra: Partial<PlaybackRateTarget> = {}): PlaybackRateTarget => ({
    playbackRate: 1,
    defaultPlaybackRate: 1,
    ...extra,
  });

  it('sets the rate and its default, which survives a source change', () => {
    const element = target({ preservesPitch: true });

    applyPlaybackParams(element, 0.75, true);

    expect(element.playbackRate).toBe(0.75);
    expect(element.defaultPlaybackRate).toBe(0.75);
  });

  it('switches the standard pitch preservation', () => {
    const element = target({ preservesPitch: true });

    expect(applyPlaybackParams(element, 0.6, false)).toBeTrue();
    expect(element.preservesPitch).toBeFalse();
  });

  it('falls back to the prefixed properties', () => {
    const webkit = target({ webkitPreservesPitch: true });
    const moz = target({ mozPreservesPitch: true });

    applyPlaybackParams(webkit, 1.25, false);
    applyPlaybackParams(moz, 1.25, false);

    expect(webkit.webkitPreservesPitch).toBeFalse();
    expect(moz.mozPreservesPitch).toBeFalse();
  });

  it('reports an element without pitch preservation', () => {
    expect(applyPlaybackParams(target(), 0.5, false)).toBeFalse();
  });

  it('drives a real audio element', () => {
    const element = document.createElement('audio');

    applyPlaybackParams(element, 0.5, false);

    expect(element.playbackRate).toBe(0.5);
    expect(element.defaultPlaybackRate).toBe(0.5);
    expect(element.preservesPitch).toBeFalse();
  });
});

describe('PlaybackEngine', () => {
  let engine: PlaybackEngine;
  let audio: ReturnType<typeof controllableAudio>;
  let backend: WritableSignal<BackendStatus>;
  let reportFailure: jasmine.Spy;
  let fetchSpy: jasmine.Spy;

  const srcUrl = () => new URL(audio.src, document.baseURI);

  beforeEach(() => {
    backend = signal<BackendStatus>({ kind: 'unknown' });
    reportFailure = jasmine.createSpy('reportFailure').and.callFake(() => backend.set({ kind: 'unavailable' }));
    fetchSpy = spyOn(window, 'fetch').and.rejectWith(new Error('No network in unit tests'));
    TestBed.configureTestingModule({
      providers: [
        { provide: AUDIO_API_BASE_URL, useValue: 'https://api.example.com' },
        { provide: BackendStatusService, useValue: { status: backend.asReadonly(), reportFailure } },
      ],
    });
    engine = TestBed.inject(PlaybackEngine);
    audio = controllableAudio();
    engine.attach(audio);
    TestBed.flushEffects();
  });

  describe('attaching', () => {
    it('plays the track file from the app origin, requested with CORS', () => {
      expect(srcUrl().origin).toBe(window.location.origin);
      expect(srcUrl().pathname).toMatch(/\/audio\/maple-leaf-rag\.mp3$/);
      expect(audio.crossOrigin).toBe('anonymous');
      expect(audio.volume).toBeCloseTo(DEFAULT_VOLUME, 5);
    });

    it('takes the source duration from the track file', () => {
      audio.metadata(125);

      expect(engine.sourceDuration()).toBe(125);
      expect(engine.duration()).toBe(125);
    });
  });

  describe('processing parameters', () => {
    it('applies the tempo as the playback rate, without any request', () => {
      engine.setTempoPercent(80);

      expect(audio.playbackRate).toBe(0.8);
      expect(audio.defaultPlaybackRate).toBe(0.8);
      expect(audio.preservesPitch).toBeTrue();
      expect(srcUrl().pathname).toMatch(/maple-leaf-rag\.mp3$/);
      expect(fetchSpy).not.toHaveBeenCalled();
    });

    it('plays tape mode by switching pitch preservation off', () => {
      engine.setPitchSemitones(3);
      engine.setPreservePitch(false);

      expect(audio.preservesPitch).toBeFalse();
      expect(engine.pitchSemitones()).toBe(0);
      expect(engine.route()).toBe('native');
    });

    it('applies a whole parameter set, dropping the offset of tape mode', () => {
      engine.setParams({ tempoPercent: 60, preservePitch: false, pitchSemitones: 5 });

      expect(engine.params()).toEqual({ tempoPercent: 60, preservePitch: false, pitchSemitones: 0 });
      expect(audio.playbackRate).toBe(0.6);
      expect(audio.preservesPitch).toBeFalse();
      expect(engine.effectiveSemitones()).toBeCloseTo(12 * Math.log2(0.6), 9);
    });

    it('ignores a pitch offset in tape mode', () => {
      engine.setPreservePitch(false);

      engine.setPitchSemitones(4);

      expect(engine.pitchSemitones()).toBe(0);
    });

    it('reports processing when tempo or pitch differ from the original', () => {
      expect(engine.isProcessingActive()).toBeFalse();

      engine.setTempoPercent(90);
      expect(engine.isProcessingActive()).toBeTrue();

      engine.setParams({ tempoPercent: 100, preservePitch: true, pitchSemitones: 0.5 });
      expect(engine.isProcessingActive()).toBeTrue();
    });
  });

  describe('timeline', () => {
    beforeEach(() => audio.metadata(100));

    it('shows time and duration on the playback timeline', () => {
      audio.currentTime = 40;
      audio.dispatchEvent(new Event('timeupdate'));

      engine.setTempoPercent(50);

      expect(engine.sourceTime()).toBe(40);
      expect(engine.currentTime()).toBe(80);
      expect(engine.duration()).toBe(200);
      expect(engine.progress()).toBe(0.4);
    });

    it('seeks on the source timeline by setting the element position', () => {
      engine.setTempoPercent(50);

      engine.seek(25);

      expect(audio.currentTime).toBe(25);
      expect(engine.currentTime()).toBe(50);
      expect(srcUrl().pathname).toMatch(/maple-leaf-rag\.mp3$/);
    });

    it('keeps seeks inside the recording', () => {
      engine.seek(250);
      expect(audio.currentTime).toBe(100);

      engine.seek(-5);
      expect(audio.currentTime).toBe(0);
    });

    it('reads the live position straight from the element', () => {
      audio.currentTime = 12.5;

      expect(engine.livePosition()).toBe(12.5);
      expect(engine.liveProgress()).toBe(0.125);
    });

    it('rests at the end once playback ends', () => {
      audio.dispatchEvent(new Event('ended'));

      expect(engine.progress()).toBe(1);
      expect(engine.isPlaying()).toBeFalse();
    });
  });

  describe('volume', () => {
    it('sets the element volume and mutes at 0', () => {
      engine.setVolume(0.25);
      expect(audio.volume).toBeCloseTo(0.25, 5);

      engine.setVolume(0);
      expect(engine.isMuted()).toBeTrue();
    });

    it('mutes and restores the previous volume', () => {
      engine.setVolume(0.4);

      engine.toggleMute();
      expect(audio.volume).toBe(0);

      engine.toggleMute();
      expect(audio.volume).toBeCloseTo(0.4, 5);
    });

    it('restores the default volume when unmuting from 0', () => {
      engine.setVolume(0);

      engine.toggleMute();

      expect(audio.volume).toBeCloseTo(DEFAULT_VOLUME, 5);
    });
  });

  describe('playback errors', () => {
    it('reports an error of the track file and loads it again from the same position on retry', () => {
      audio.metadata(100);
      engine.seek(30);
      audio.dispatchEvent(new Event('error'));
      expect(engine.hasPlaybackError()).toBeTrue();

      engine.retry();

      expect(engine.hasPlaybackError()).toBeFalse();
      expect(srcUrl().pathname).toMatch(/maple-leaf-rag\.mp3$/);
      audio.metadata(100);
      expect(audio.currentTime).toBe(30);
    });
  });

  describe('pitch at constant tempo', () => {
    beforeEach(() => audio.metadata(100));

    const shiftPitch = (semitones: number) => {
      engine.setPitchSemitones(semitones);
      TestBed.flushEffects();
    };

    it('keeps playing the track file while the API wakes up', fakeAsync(() => {
      backend.set({ kind: 'waking', attempt: 1 });

      shiftPitch(5);
      tick(SERVER_PITCH_SETTLE_MS);

      expect(engine.route()).toBe('server-pitch');
      expect(engine.serverPitchState()).toBe('waiting');
      expect(srcUrl().pathname).toMatch(/maple-leaf-rag\.mp3$/);
    }));

    it('plays the API render once the pitch settles, from the current position', fakeAsync(() => {
      backend.set({ kind: 'ready' });
      audio.currentTime = 20;
      engine.setTempoPercent(80);

      shiftPitch(4);
      shiftPitch(5);
      tick(SERVER_PITCH_SETTLE_MS - 1);
      expect(srcUrl().pathname).toMatch(/maple-leaf-rag\.mp3$/);

      tick(1);
      const url = srcUrl();
      expect(url.origin).toBe('https://api.example.com');
      expect(url.pathname).toBe('/api/audio/stream');
      // The render keeps the source timeline; the element still applies the tempo itself.
      expect(url.searchParams.get('tempoPercent')).toBe('100');
      expect(url.searchParams.get('pitchSemitones')).toBe('5');
      expect(url.searchParams.get('startSeconds')).toBe('20');
      expect(audio.playbackRate).toBe(0.8);
      expect(audio.preservesPitch).toBeTrue();
      expect(engine.serverPitchState()).toBe('streaming');
    }));

    it('measures the position of a render from where it starts', fakeAsync(() => {
      backend.set({ kind: 'ready' });
      audio.currentTime = 20;
      shiftPitch(5);
      tick(SERVER_PITCH_SETTLE_MS);

      audio.currentTime = 3;
      audio.dispatchEvent(new Event('timeupdate'));

      expect(engine.sourceTime()).toBe(23);
      expect(engine.sourceDuration()).toBe(100);
    }));

    it('seeks within a render by requesting one from the target', fakeAsync(() => {
      backend.set({ kind: 'ready' });
      shiftPitch(5);
      tick(SERVER_PITCH_SETTLE_MS);

      engine.seek(60);

      expect(srcUrl().searchParams.get('startSeconds')).toBe('60');
      expect(engine.sourceTime()).toBe(60);
    }));

    it('returns to the track file at the same position when the shift is removed', fakeAsync(() => {
      backend.set({ kind: 'ready' });
      shiftPitch(5);
      tick(SERVER_PITCH_SETTLE_MS);
      audio.currentTime = 10;

      shiftPitch(0);

      expect(srcUrl().pathname).toMatch(/maple-leaf-rag\.mp3$/);
      expect(engine.serverPitchState()).toBe('off');
      audio.metadata(100);
      expect(audio.currentTime).toBe(10);
    }));

    it('falls back to the track file and marks the API unavailable when the render fails', fakeAsync(() => {
      backend.set({ kind: 'ready' });
      shiftPitch(5);
      tick(SERVER_PITCH_SETTLE_MS);

      audio.dispatchEvent(new Event('error'));
      TestBed.flushEffects();

      expect(reportFailure).toHaveBeenCalled();
      expect(srcUrl().pathname).toMatch(/maple-leaf-rag\.mp3$/);
      expect(engine.hasPlaybackError()).toBeFalse();
      expect(engine.serverPitchState()).toBe('unavailable');
    }));
  });
});
