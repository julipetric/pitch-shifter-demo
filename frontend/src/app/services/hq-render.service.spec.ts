import { fakeAsync, flushMicrotasks, TestBed, tick } from '@angular/core/testing';
import { AUDIO_API_BASE_URL } from '../audio-api.token';
import { AudioProcessingParams } from './audio-api.service';
import { hqRenderFileName, HqRenderService, OBJECT_URL_LIFETIME_MS } from './hq-render.service';

const PARAMS: AudioProcessingParams = { tempoPercent: 80, preservePitch: true, pitchSemitones: 5 };

/** A response whose body resolves as a plain promise, so fakeAsync controls when it arrives. */
function response(status: number, body: Blob): Response {
  return { ok: status >= 200 && status < 300, status, blob: () => Promise.resolve(body) } as Response;
}

describe('hqRenderFileName', () => {
  it('names the changes from the original', () => {
    expect(hqRenderFileName('rag', PARAMS)).toBe('rag_tempo-80_pitch-up-5st.mp3');
    expect(hqRenderFileName('rag', { tempoPercent: 100, preservePitch: true, pitchSemitones: -2.5 })).toBe(
      'rag_pitch-down-2.5st.mp3',
    );
    expect(hqRenderFileName('rag', { tempoPercent: 60, preservePitch: false, pitchSemitones: 0 })).toBe(
      'rag_tempo-60_tape.mp3',
    );
  });

  it('marks the original', () => {
    expect(hqRenderFileName('rag', { tempoPercent: 100, preservePitch: false, pitchSemitones: 0 })).toBe(
      'rag_original.mp3',
    );
  });
});

describe('HqRenderService', () => {
  let service: HqRenderService;
  let fetchSpy: jasmine.Spy<typeof fetch>;
  let clicked: HTMLAnchorElement[];
  let revoke: jasmine.Spy;

  beforeEach(() => {
    TestBed.configureTestingModule({
      providers: [{ provide: AUDIO_API_BASE_URL, useValue: 'https://api.example.com' }],
    });
    service = TestBed.inject(HqRenderService);
    fetchSpy = spyOn(window, 'fetch');
    spyOn(URL, 'createObjectURL').and.returnValue('blob:render');
    revoke = spyOn(URL, 'revokeObjectURL');
    clicked = [];
    spyOn(HTMLAnchorElement.prototype, 'click').and.callFake(function (this: HTMLAnchorElement) {
      clicked.push(this);
    });
  });

  it('fetches the whole render for the parameters and saves it under a descriptive name', fakeAsync(() => {
    fetchSpy.and.resolveTo(response(200, new Blob(['mp3'], { type: 'audio/mpeg' })));

    void service.download('rag', PARAMS);
    expect(service.state()).toBe('busy');
    flushMicrotasks();

    const url = new URL(fetchSpy.calls.mostRecent().args[0] as string);
    expect(url.origin).toBe('https://api.example.com');
    expect(url.searchParams.get('tempoPercent')).toBe('80');
    expect(url.searchParams.get('pitchSemitones')).toBe('5');
    expect(url.searchParams.has('startSeconds')).toBeFalse();
    expect(clicked.length).toBe(1);
    expect(clicked[0].download).toBe('rag_tempo-80_pitch-up-5st.mp3');
    expect(clicked[0].href).toBe('blob:render');
    expect(clicked[0].isConnected).toBeFalse();
    expect(service.state()).toBe('idle');

    expect(revoke).not.toHaveBeenCalled();
    tick(OBJECT_URL_LIFETIME_MS);
    expect(revoke).toHaveBeenCalledOnceWith('blob:render');
  }));

  it('reports a failed render and saves nothing', fakeAsync(() => {
    fetchSpy.and.resolveTo(response(403, new Blob(['<html>Site disabled</html>'])));

    void service.download('rag', PARAMS);
    flushMicrotasks();

    expect(service.state()).toBe('failed');
    expect(clicked).toEqual([]);
  }));

  it('treats a successful response that is not audio as a failure and saves nothing', fakeAsync(() => {
    fetchSpy.and.resolveTo(response(200, new Blob(['<!doctype html>'], { type: 'text/html' })));

    void service.download('rag', PARAMS);
    flushMicrotasks();

    expect(clicked.length).toBe(0);
    expect(service.state()).toBe('failed');
  }));

  it('reports a network error', fakeAsync(() => {
    fetchSpy.and.rejectWith(new TypeError('Failed to fetch'));

    void service.download('rag', PARAMS);
    flushMicrotasks();

    expect(service.state()).toBe('failed');
  }));

  it('ignores a second request while a download runs', fakeAsync(() => {
    fetchSpy.and.returnValue(new Promise<Response>(() => undefined));

    void service.download('rag', PARAMS);
    void service.download('rag', PARAMS);

    expect(fetchSpy).toHaveBeenCalledTimes(1);
  }));
});
