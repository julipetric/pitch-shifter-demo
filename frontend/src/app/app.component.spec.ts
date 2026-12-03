import { ComponentFixture, DeferBlockBehavior, fakeAsync, flushMicrotasks, TestBed, tick } from '@angular/core/testing';
import { provideNoopAnimations } from '@angular/platform-browser/animations';
import { provideRouter, Router } from '@angular/router';
import { AppComponent } from './app.component';
import { routes } from './app.routes';
import { AUDIO_API_BASE_URL } from './audio-api.token';
import { PlaybackEngine } from './playback/playback-engine.service';
import { MAX_PING_ATTEMPTS, retryDelayMs } from './services/backend-status.service';

describe('AppComponent', () => {
  let fixture: ComponentFixture<AppComponent>;
  let router: Router;
  let fetchSpy: jasmine.Spy<typeof fetch>;

  const host = () => fixture.nativeElement as HTMLElement;
  const query = <T extends Element = HTMLElement>(selector: string) => host().querySelector(selector) as T | null;

  const footerLinks = () => Array.from(host().querySelectorAll('.footer-links a'), (link) => link.textContent?.trim());

  function setUp(apiBaseUrl = 'https://api.example.com'): void {
    TestBed.configureTestingModule({
      imports: [AppComponent],
      deferBlockBehavior: DeferBlockBehavior.Manual,
      providers: [provideNoopAnimations(), provideRouter(routes), { provide: AUDIO_API_BASE_URL, useValue: apiBaseUrl }],
    });
    router = TestBed.inject(Router);
    fixture = TestBed.createComponent(AppComponent);
    fixture.detectChanges();
  }

  async function navigate(url: string): Promise<void> {
    await fixture.ngZone!.run(() => router.navigateByUrl(url));
    await fixture.whenStable();
    fixture.detectChanges();
  }

  beforeEach(() => {
    fetchSpy = spyOn(window, 'fetch').and.returnValue(new Promise<Response>(() => undefined));
    // The src setter only records each source, so no audio is fetched in these tests.
    spyOnProperty(HTMLMediaElement.prototype, 'src', 'set');
  });

  describe('sections', () => {
    beforeEach(() => setUp());

    it('shows the brand, the section switch and the player at the root', async () => {
      await navigate('/');

      expect(query('.brand-name')?.textContent).toContain('Pitch Shifter');
      expect(query('app-player')).not.toBeNull();
      expect(query('.section-link[aria-current="page"]')?.textContent).toContain('Player');
      expect(query('.game-link')?.getAttribute('href')).toBe('/play');
      expect(query('.shortcuts-button')).not.toBeNull();
      expect(query('app-backend-status')).not.toBeNull();
      expect(query('.footer cite')?.textContent).toContain('Commercial');
      expect(footerLinks()).toEqual(['API reference', 'Source code']);
    });

    it('opens the game on /play, with a way back to the player', async () => {
      await navigate('/play');

      expect(query('app-pitch-match')).not.toBeNull();
      expect(query('app-player')).toBeNull();
      expect(query('.game-link')?.getAttribute('aria-current')).toBe('page');
      expect(query('.section-link:not(.game-link)')?.getAttribute('href')).toBe('/');
      expect(query('.shortcuts-button')).toBeNull();
    });

    it('keeps the player-only details off the game: HQ renderer status, recording credit and API link', async () => {
      await navigate('/play');

      expect(query('app-backend-status')).toBeNull();
      expect(query('.footer cite')).toBeNull();
      expect(footerLinks()).toEqual(['Source code']);

      await navigate('/');

      expect(query('app-backend-status')).not.toBeNull();
      expect(query('.footer cite')).not.toBeNull();
      expect(footerLinks()).toEqual(['API reference', 'Source code']);
    });

    it('stops the track when the player is left, and returns to a paused player', async () => {
      await navigate('/');
      const engine = TestBed.inject(PlaybackEngine);
      const firstAudio = query<HTMLAudioElement>('app-player audio')!;
      spyOn(firstAudio, 'play').and.resolveTo();
      const pause = spyOn(firstAudio, 'pause').and.callThrough();
      engine.play();
      firstAudio.dispatchEvent(new Event('play'));
      expect(engine.isPlaying()).toBeTrue();

      await navigate('/play');

      expect(pause).toHaveBeenCalled();
      expect(engine.isPlaying()).toBeFalse();

      await navigate('/');

      const secondAudio = query<HTMLAudioElement>('app-player audio')!;
      expect(secondAudio).not.toBe(firstAudio);
      expect(secondAudio.paused).toBeTrue();
      expect(engine.isPlaying()).toBeFalse();
      // A released element does not drive the engine.
      firstAudio.dispatchEvent(new Event('play'));
      expect(engine.isPlaying()).toBeFalse();
    });

    it('sends unknown paths to the player', async () => {
      await navigate('/nowhere');

      expect(router.url).toBe('/');
      expect(query('app-player')).not.toBeNull();
    });
  });

  describe('HQ renderer status', () => {
    it('reports the renderer ready once its health check answers', fakeAsync(() => {
      fetchSpy.and.resolveTo(
        new Response('{"status":"ok"}', { status: 200, headers: { 'Content-Type': 'application/json' } }),
      );
      setUp('');
      expect(query('.server-status')?.textContent).toContain('Checking HQ renderer');

      flushMicrotasks();
      fixture.detectChanges();

      expect(query('.server-status')?.textContent).toContain('HQ renderer ready');
      expect(query('.server-status')?.getAttribute('data-state')).toBe('ready');
      tick(5000);
    }));

    it('reports the renderer waking up, then resting when it never answers', fakeAsync(() => {
      fetchSpy.and.rejectWith(new TypeError('Failed to fetch'));
      setUp('');
      flushMicrotasks();
      fixture.detectChanges();
      expect(query('.server-status')?.textContent).toContain('HQ renderer waking up');

      for (let attempt = 0; attempt < MAX_PING_ATTEMPTS; attempt++) tick(retryDelayMs(attempt));
      fixture.detectChanges();

      expect(query('.server-status')?.textContent).toContain('HQ renderer resting');
      expect(query('[role="alert"]')).toBeNull();
    }));
  });
});
