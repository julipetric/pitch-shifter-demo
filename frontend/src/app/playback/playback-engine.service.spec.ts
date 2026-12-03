import { TestBed } from '@angular/core/testing';
import { AUDIO_API_BASE_URL } from '../audio-api.token';
import { cents, peakFrequency } from '../dsp/testing/signal-analysis';
import { AudioAnalysisService, AudioStageFactory } from '../services/audio-analysis.service';
import { applyPlaybackParams, DEFAULT_VOLUME, PlaybackEngine, PlaybackRateTarget } from './playback-engine.service';
import { PitchShiftStage } from './pitch-shift-stage';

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
  let fetchSpy: jasmine.Spy;
  let setStage: jasmine.Spy<AudioAnalysisService['setStage']>;

  const srcUrl = () => new URL(audio.src, document.baseURI);

  beforeEach(() => {
    fetchSpy = spyOn(window, 'fetch').and.rejectWith(new Error('No network in unit tests'));
    TestBed.configureTestingModule({
      providers: [{ provide: AUDIO_API_BASE_URL, useValue: 'https://api.example.com' }],
    });
    setStage = spyOn(TestBed.inject(AudioAnalysisService), 'setStage').and.callThrough();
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

  describe('first play', () => {
    it('reports that playback has started from the first play on, across element changes', () => {
      expect(engine.hasStarted()).toBeFalse();
      spyOn(audio, 'play').and.resolveTo();

      engine.play();
      expect(engine.hasStarted()).toBeFalse();
      audio.dispatchEvent(new Event('play'));
      expect(engine.hasStarted()).toBeTrue();

      engine.detach();
      expect(engine.hasStarted()).toBeTrue();
    });
  });

  describe('leaving and returning to the player', () => {
    it('stops playback when the element is released', () => {
      spyOn(audio, 'play').and.resolveTo();
      const pause = spyOn(audio, 'pause').and.callThrough();
      engine.play();
      audio.dispatchEvent(new Event('play'));
      expect(engine.isPlaying()).toBeTrue();

      engine.detach();

      expect(pause).toHaveBeenCalled();
      expect(engine.isPlaying()).toBeFalse();
      expect(engine.isBuffering()).toBeFalse();
    });

    it('loads a new element paused, at the position and with the parameters it kept', () => {
      audio.metadata(100);
      spyOn(audio, 'play').and.resolveTo();
      engine.play();
      audio.currentTime = 42;
      audio.dispatchEvent(new Event('timeupdate'));
      engine.setTempoPercent(80);
      engine.detach();

      const next = controllableAudio();
      const play = spyOn(next, 'play').and.resolveTo();
      engine.attach(next);
      next.metadata(100);

      expect(play).not.toHaveBeenCalled();
      expect(next.currentTime).toBe(42);
      expect(next.playbackRate).toBe(0.8);
      expect(engine.isPlaying()).toBeFalse();
    });

    it('ignores the events of a released element', () => {
      const released = audio;
      engine.detach();

      released.dispatchEvent(new Event('play'));

      expect(engine.isPlaying()).toBeFalse();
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
    const SAMPLE_RATE = 48_000;
    const A4 = 440;

    /** The stage the engine builds in the analysis graph, here built in an offline context. */
    const buildStage = (context: BaseAudioContext) => {
      const factory = setStage.calls.mostRecent().args[0] as AudioStageFactory;
      return factory(context) as PitchShiftStage;
    };

    /** Plays a 440 Hz tone through the engine's stage while `adjust` changes the parameters. */
    const renderTone = async (adjust: () => void) => {
      const context = new OfflineAudioContext({ numberOfChannels: 2, length: 1.5 * SAMPLE_RATE, sampleRate: SAMPLE_RATE });
      const stage = buildStage(context);
      expect(await stage.ready).toBeTrue();
      adjust();
      const tone = new OscillatorNode(context, { frequency: A4 });
      tone.connect(new GainNode(context, { gain: 0.5 })).connect(stage.input);
      stage.output.connect(context.destination);
      tone.start();
      const rendered = await context.startRendering();
      return peakFrequency(rendered.getChannelData(0), SAMPLE_RATE, SAMPLE_RATE / 2);
    };

    it('hosts the pitch shifter in the analysis graph', () => {
      expect(setStage).toHaveBeenCalledTimes(1);
      expect(engine.canShiftPitch()).toBeTrue();
    });

    it('shifts the audio on every change of the pitch, without any request', async () => {
      const hz = await renderTone(() => {
        engine.setPitchSemitones(3);
        engine.setPitchSemitones(7);
      });

      expect(Math.abs(cents(hz, A4 * Math.pow(2, 7 / 12)))).toBeLessThan(10);
      expect(srcUrl().pathname).toMatch(/maple-leaf-rag\.mp3$/);
      expect(fetchSpy).not.toHaveBeenCalled();
    });

    it('builds the stage with the pitch already set', async () => {
      engine.setPitchSemitones(-5);

      const hz = await renderTone(() => undefined);

      expect(Math.abs(cents(hz, A4 * Math.pow(2, -5 / 12)))).toBeLessThan(10);
    });

    it('composes the shift with the tempo, which stays the playback rate with pitch preserved', async () => {
      const hz = await renderTone(() => engine.setParams({ tempoPercent: 80, preservePitch: true, pitchSemitones: 12 }));

      expect(Math.abs(cents(hz, 2 * A4))).toBeLessThan(10);
      expect(audio.playbackRate).toBe(0.8);
      expect(audio.preservesPitch).toBeTrue();
    });

    it('leaves the shifter at 0 in tape mode, where the playback rate moves the pitch', async () => {
      const hz = await renderTone(() => {
        engine.setPitchSemitones(7);
        engine.setPreservePitch(false);
      });

      expect(Math.abs(cents(hz, A4))).toBeLessThan(10);
    });

    it('turns pitch shifting off where the processor cannot load', async () => {
      const context = new OfflineAudioContext({ numberOfChannels: 2, length: 128, sampleRate: SAMPLE_RATE });
      spyOn(context.audioWorklet, 'addModule').and.rejectWith(new DOMException('Blocked', 'AbortError'));
      engine.setPitchSemitones(5);

      await buildStage(context).ready;
      await Promise.resolve();

      expect(engine.canShiftPitch()).toBeFalse();
      expect(engine.pitchSemitones()).toBe(0);
      engine.setPitchSemitones(3);
      engine.setParams({ tempoPercent: 100, preservePitch: true, pitchSemitones: 12 });
      expect(engine.pitchSemitones()).toBe(0);
    });

    it('turns pitch shifting off where Web Audio cannot start', () => {
      spyOn(TestBed.inject(AudioAnalysisService), 'attach').and.returnValue(false);
      spyOn(audio, 'play').and.resolveTo();

      engine.play();

      expect(engine.canShiftPitch()).toBeFalse();
    });
  });
});
