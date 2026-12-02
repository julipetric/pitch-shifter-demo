import { computed, signal, WritableSignal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideNoopAnimations } from '@angular/platform-browser/animations';
import { AUDIO_API_BASE_URL } from '../../audio-api.token';
import { PlaybackEngine } from '../../playback/playback-engine.service';
import { BackendStatus, BackendStatusService } from '../../services/backend-status.service';
import { HqRenderService, HqRenderState } from '../../services/hq-render.service';
import { HqDownloadComponent } from './hq-download.component';

describe('HqDownloadComponent', () => {
  let fixture: ComponentFixture<HqDownloadComponent>;
  let status: WritableSignal<BackendStatus>;
  let renderState: WritableSignal<HqRenderState>;
  let download: jasmine.Spy;

  const button = () => (fixture.nativeElement as HTMLElement).querySelector('button') as HTMLButtonElement;

  beforeEach(() => {
    status = signal<BackendStatus>({ kind: 'ready' });
    renderState = signal<HqRenderState>('idle');
    download = jasmine.createSpy('download').and.resolveTo();
    TestBed.configureTestingModule({
      imports: [HqDownloadComponent],
      providers: [
        provideNoopAnimations(),
        { provide: AUDIO_API_BASE_URL, useValue: '' },
        {
          provide: BackendStatusService,
          useValue: { status, isUnavailable: computed(() => status().kind === 'unavailable') },
        },
        { provide: HqRenderService, useValue: { state: renderState, download } },
      ],
    });
    TestBed.inject(PlaybackEngine).setParams({ tempoPercent: 80, preservePitch: true, pitchSemitones: 5 });
    fixture = TestBed.createComponent(HqDownloadComponent);
    fixture.detectChanges();
  });

  it('downloads the render of the current settings under the track name', () => {
    button().click();

    expect(download).toHaveBeenCalledOnceWith('maple-leaf-rag', {
      tempoPercent: 80,
      preservePitch: true,
      pitchSemitones: 5,
    });
  });

  it('is marked disabled and does nothing while the server renderer is unavailable', () => {
    status.set({ kind: 'unavailable' });
    fixture.detectChanges();

    button().click();

    expect(button().getAttribute('aria-disabled')).toBe('true');
    expect(button().disabled).toBeFalse();
    expect(download).not.toHaveBeenCalled();
  });

  it('shows and announces a render in progress', () => {
    renderState.set('busy');
    fixture.detectChanges();

    expect(button().textContent).toContain('Rendering…');
    expect(button().getAttribute('aria-disabled')).toBe('true');
    expect((fixture.nativeElement as HTMLElement).querySelector('[role="status"]')?.textContent).toContain(
      'Rendering the HQ file',
    );
  });

  it('offers a retry after a failed download', () => {
    renderState.set('failed');
    fixture.detectChanges();

    expect(button().textContent).toContain('Retry HQ download');
  });
});
