import { TestBed } from '@angular/core/testing';
import { AudioContextService } from './audio-context.service';

describe('AudioContextService', () => {
  let service: AudioContextService;

  beforeEach(() => {
    service = TestBed.inject(AudioContextService);
  });

  it('creates no context until one is acquired', () => {
    const create = spyOn(window, 'AudioContext').and.callThrough();

    expect(service.current()).toBeNull();
    expect(create).not.toHaveBeenCalled();
  });

  it('hands every caller the same context', () => {
    const first = service.acquire();

    expect(first).toBeInstanceOf(AudioContext);
    expect(service.acquire()).toBe(first);
    expect(service.current()).toBe(first);
  });

  it('reports no context where Web Audio is unavailable', () => {
    spyOn(window, 'AudioContext').and.throwError(new ReferenceError('AudioContext is not defined'));

    expect(service.acquire()).toBeNull();
  });

  it('resumes without rejecting, with or without a context', async () => {
    await expectAsync(service.resume()).toBeResolved();
  });

  it('closes the context when the app is torn down', () => {
    const context = service.acquire() as AudioContext;
    const close = spyOn(context, 'close').and.callThrough();

    service.ngOnDestroy();

    expect(close).toHaveBeenCalled();
    expect(service.current()).toBeNull();
  });
});
