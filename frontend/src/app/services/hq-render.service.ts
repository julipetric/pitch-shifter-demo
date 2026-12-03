import { inject, Injectable, signal, DOCUMENT } from '@angular/core';
import { AudioApiService, AudioProcessingParams } from './audio-api.service';

/**
 * - `idle`: no download under way.
 * - `busy`: the server is rendering; a cold API adds its start-up time.
 * - `failed`: the last download did not arrive.
 */
export type HqRenderState = 'idle' | 'busy' | 'failed';

/**
 * Time (ms) an object URL stays valid after its download starts. The browser reads the blob
 * asynchronously, and revoking the URL at once can cancel the download in some browsers.
 */
export const OBJECT_URL_LIFETIME_MS = 10_000;

/**
 * File name of a render: the track's stem and what was changed, for example
 * `commercial_tempo-80_pitch-up-5st.mp3` or `commercial_tempo-60_tape.mp3`.
 */
export function hqRenderFileName(stem: string, params: AudioProcessingParams): string {
  const parts = [stem];
  if (params.tempoPercent !== 100) parts.push(`tempo-${params.tempoPercent}`);
  if (!params.preservePitch && params.tempoPercent !== 100) {
    parts.push('tape');
  } else if (params.preservePitch && params.pitchSemitones !== 0) {
    const direction = params.pitchSemitones > 0 ? 'up' : 'down';
    parts.push(`pitch-${direction}-${Math.abs(params.pitchSemitones)}st`);
  }
  if (parts.length === 1) parts.push('original');
  return `${parts.join('_')}.mp3`;
}

/**
 * Downloads the server's SoundTouch render of the track for a set of processing parameters,
 * as an MP3 file. The render is fetched whole into a blob and saved through a temporary link,
 * so the file gets a descriptive name whatever the API calls it. The API answers the app's
 * origin with CORS headers, which `fetch` needs to read the response.
 */
@Injectable({ providedIn: 'root' })
export class HqRenderService {
  private readonly api = inject(AudioApiService);
  private readonly document = inject(DOCUMENT);
  private readonly status = signal<HqRenderState>('idle');

  readonly state = this.status.asReadonly();

  /** Renders `params` and saves the result as `<stem>_….mp3`. Ignored while a download runs. */
  async download(stem: string, params: AudioProcessingParams): Promise<void> {
    if (this.status() === 'busy') return;
    this.status.set('busy');
    try {
      const response = await fetch(this.api.buildStreamUrl(params));
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const render = await response.blob();
      // Only audio is saved. A host that answers unknown paths with the app's index.html
      // returns 200 with an HTML page, which must not reach the user as an .mp3 file.
      if (!render.type.startsWith('audio/')) throw new Error(`Unexpected ${render.type || 'untyped'} response`);
      this.save(render, hqRenderFileName(stem, params));
      this.status.set('idle');
    } catch {
      this.status.set('failed');
    }
  }

  private save(blob: Blob, fileName: string): void {
    const url = URL.createObjectURL(blob);
    const link = this.document.createElement('a');
    link.href = url;
    link.download = fileName;
    link.hidden = true;
    this.document.body.append(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), OBJECT_URL_LIFETIME_MS);
  }
}
