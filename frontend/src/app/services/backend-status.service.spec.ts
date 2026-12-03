import { discardPeriodicTasks, fakeAsync, flushMicrotasks, TestBed, tick } from '@angular/core/testing';
import { AUDIO_API_BASE_URL } from '../audio-api.token';
import {
  BackendStatusService,
  MAX_PING_ATTEMPTS,
  retryDelayMs,
  RETRY_MAX_DELAY_MS,
  WAKING_NOTICE_DELAY_MS,
} from './backend-status.service';

describe('BackendStatusService', () => {
  let service: BackendStatusService;
  let fetchSpy: jasmine.Spy<typeof fetch>;

  const ok = () => Promise.resolve(new Response('{"status":"ok"}', { status: 200, headers: { 'Content-Type': 'application/json' } }));
  const appShell = () =>
    Promise.resolve(new Response('<!doctype html>', { status: 200, headers: { 'Content-Type': 'text/html' } }));
  const quotaExceeded = () => Promise.resolve(new Response('<html>Site disabled</html>', { status: 403 }));
  const networkError = () => Promise.reject(new TypeError('Failed to fetch'));

  /** A ping that settles only when the returned function is called. */
  const pendingPing = () => {
    let answer: (response: Response) => void = () => undefined;
    fetchSpy.and.returnValue(new Promise<Response>((resolve) => (answer = resolve)));
    return () => answer(new Response('{"status":"ok"}', { status: 200, headers: { 'Content-Type': 'application/json' } }));
  };

  beforeEach(() => {
    TestBed.configureTestingModule({
      providers: [{ provide: AUDIO_API_BASE_URL, useValue: 'https://api.example.com' }],
    });
    fetchSpy = spyOn(window, 'fetch');
    service = TestBed.inject(BackendStatusService);
  });

  it('starts unknown and sends nothing until started', () => {
    expect(service.status()).toEqual({ kind: 'unknown' });
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('pings /health once, with a timeout, and reports ready on a 2xx answer', fakeAsync(() => {
    fetchSpy.and.callFake(ok);

    service.start();
    flushMicrotasks();

    expect(fetchSpy).toHaveBeenCalledTimes(1);
    const [url, init] = fetchSpy.calls.mostRecent().args;
    expect(url).toBe('https://api.example.com/health');
    expect(init?.signal).toEqual(jasmine.any(AbortSignal));
    expect(service.status()).toEqual({ kind: 'ready' });
    expect(service.isReady()).toBeTrue();
    tick(WAKING_NOTICE_DELAY_MS);
  }));

  it('sends one check however many times it is started', fakeAsync(() => {
    fetchSpy.and.callFake(ok);

    service.start();
    service.start();
    flushMicrotasks();

    expect(fetchSpy).toHaveBeenCalledTimes(1);
    tick(WAKING_NOTICE_DELAY_MS);
  }));

  it('reports waking only once the first check takes longer than a warm API would', fakeAsync(() => {
    const answer = pendingPing();

    service.start();
    tick(WAKING_NOTICE_DELAY_MS - 1);
    expect(service.status().kind).toBe('unknown');

    tick(1);
    expect(service.status()).toEqual({ kind: 'waking', attempt: 1 });

    answer();
    flushMicrotasks();
    expect(service.status()).toEqual({ kind: 'ready' });
  }));

  it('retries with capped exponential backoff and becomes ready when the API answers', fakeAsync(() => {
    let calls = 0;
    fetchSpy.and.callFake(() => (++calls < 3 ? networkError() : ok()));

    service.start();
    flushMicrotasks();
    expect(service.status()).toEqual({ kind: 'waking', attempt: 2 });

    tick(retryDelayMs(0));
    expect(service.status()).toEqual({ kind: 'waking', attempt: 3 });

    tick(retryDelayMs(1));
    expect(service.status()).toEqual({ kind: 'ready' });
    expect(fetchSpy).toHaveBeenCalledTimes(3);
  }));

  it('gives up as unavailable after the last attempt, without reading the error page', fakeAsync(() => {
    fetchSpy.and.callFake(quotaExceeded);

    service.start();
    for (let attempt = 0; attempt < MAX_PING_ATTEMPTS; attempt++) tick(retryDelayMs(attempt));

    expect(fetchSpy).toHaveBeenCalledTimes(MAX_PING_ATTEMPTS);
    expect(service.status()).toEqual({ kind: 'unavailable' });

    tick(60_000);
    expect(fetchSpy).toHaveBeenCalledTimes(MAX_PING_ATTEMPTS);
    discardPeriodicTasks();
  }));

  it('does not take an HTML page answered with 200 for the API', fakeAsync(() => {
    fetchSpy.and.callFake(appShell);

    service.start();
    for (let attempt = 0; attempt < MAX_PING_ATTEMPTS; attempt++) tick(retryDelayMs(attempt));

    expect(service.status()).toEqual({ kind: 'unavailable' });
    discardPeriodicTasks();
  }));

  it('caps the backoff', () => {
    expect(retryDelayMs(0)).toBeLessThan(retryDelayMs(1));
    expect(retryDelayMs(20)).toBe(RETRY_MAX_DELAY_MS);
  });

  it('checks again on retry, reporting waking meanwhile', fakeAsync(() => {
    fetchSpy.and.callFake(networkError);
    service.start();
    for (let attempt = 0; attempt < MAX_PING_ATTEMPTS; attempt++) tick(retryDelayMs(attempt));
    expect(service.status().kind).toBe('unavailable');

    fetchSpy.and.callFake(ok);
    service.retry();
    expect(service.status().kind).toBe('waking');

    flushMicrotasks();
    expect(service.status()).toEqual({ kind: 'ready' });
  }));

  it('ignores retry while a check is under way', fakeAsync(() => {
    const answer = pendingPing();
    service.start();

    service.retry();

    expect(fetchSpy).toHaveBeenCalledTimes(1);
    answer();
    flushMicrotasks();
    tick(WAKING_NOTICE_DELAY_MS);
  }));

  it('becomes unavailable when a request fails, dropping the check under way', fakeAsync(() => {
    const answer = pendingPing();
    service.start();

    service.reportFailure();
    answer();
    flushMicrotasks();
    tick(WAKING_NOTICE_DELAY_MS);

    expect(service.status()).toEqual({ kind: 'unavailable' });
  }));
});
