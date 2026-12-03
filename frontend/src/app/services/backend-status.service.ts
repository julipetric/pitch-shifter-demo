import { computed, inject, Injectable, OnDestroy, signal } from '@angular/core';
import { AudioApiService } from './audio-api.service';

/**
 * What the app knows about the API that renders audio on the server.
 *
 * - `unknown`: the first check is under way and has not taken long yet.
 * - `waking`: the API has not answered yet. A free App Service plan unloads the API when idle
 *   and takes about 20 s to start it again on the next request. `attempt` counts the pings
 *   sent so far.
 * - `ready`: the API answered its health check.
 * - `unavailable`: every attempt failed, or a request to the API failed since. On a free plan
 *   this also covers the daily CPU quota running out, when the API answers 403 until the next
 *   day.
 */
export type BackendStatus =
  | { readonly kind: 'unknown' }
  | { readonly kind: 'waking'; readonly attempt: number }
  | { readonly kind: 'ready' }
  | { readonly kind: 'unavailable' };

/** Longest wait for one health check: long enough for a cold start. */
export const PING_TIMEOUT_MS = 30_000;
/** Health checks per check cycle, the first one included. */
export const MAX_PING_ATTEMPTS = 4;
/** Delay before the second attempt; each later attempt waits twice as long, up to the cap. */
export const RETRY_BASE_DELAY_MS = 2_000;
export const RETRY_MAX_DELAY_MS = 10_000;
/**
 * A first check still running after this long reports `waking`. A warm API answers well
 * within it, so the status does not flash "waking up" on every visit.
 */
export const WAKING_NOTICE_DELAY_MS = 1_500;

/** Wait (ms) after failed attempt number `attempt` (0-based) before the next one. */
export function retryDelayMs(attempt: number): number {
  return Math.min(RETRY_MAX_DELAY_MS, RETRY_BASE_DELAY_MS * 2 ** Math.max(0, attempt));
}

/**
 * Tracks whether the API is up, without ever making the player wait for it: the player plays,
 * shows and changes tempo from static files in the browser, and only pitch shifts at constant
 * tempo and HQ downloads use the API.
 *
 * {@link start} sends one health check and retries a few times with capped exponential
 * backoff. There are no periodic pings: on a free plan they would not keep the API loaded
 * and would spend its CPU quota. Any answer other than 2xx, a network error or a timeout
 * counts as a failed attempt; the body is never read, since a plan over its quota answers
 * with an HTML error page.
 */
@Injectable({ providedIn: 'root' })
export class BackendStatusService implements OnDestroy {
  private readonly api = inject(AudioApiService);
  private readonly state = signal<BackendStatus>({ kind: 'unknown' });

  readonly status = this.state.asReadonly();
  readonly isReady = computed(() => this.state().kind === 'ready');
  readonly isUnavailable = computed(() => this.state().kind === 'unavailable');

  private started = false;
  private checking = false;
  /** Identifies the current check cycle; results of a superseded cycle are dropped. */
  private cycle = 0;
  private retryTimer: ReturnType<typeof setTimeout> | null = null;
  private noticeTimer: ReturnType<typeof setTimeout> | null = null;

  /** Starts the first check. Later calls do nothing. */
  start(): void {
    if (this.started) return;
    this.started = true;
    this.check();
    this.noticeTimer = setTimeout(() => {
      this.noticeTimer = null;
      if (this.state().kind === 'unknown') this.state.set({ kind: 'waking', attempt: 1 });
    }, WAKING_NOTICE_DELAY_MS);
  }

  /** Checks again from the first attempt, reporting `waking` meanwhile. Does nothing while a check runs. */
  retry(): void {
    if (this.checking) return;
    this.started = true;
    this.state.set({ kind: 'waking', attempt: 1 });
    this.check();
  }

  /** Marks the API unavailable after a request to it failed, ending any check under way. */
  reportFailure(): void {
    this.cancel();
    this.state.set({ kind: 'unavailable' });
  }

  ngOnDestroy(): void {
    this.cancel();
  }

  private check(): void {
    this.cancel();
    this.checking = true;
    void this.attempt(this.cycle, 0);
  }

  private async attempt(cycle: number, attempt: number): Promise<void> {
    const ok = await this.ping();
    if (cycle !== this.cycle) return;
    if (ok) {
      this.finish({ kind: 'ready' });
      return;
    }
    if (attempt + 1 >= MAX_PING_ATTEMPTS) {
      this.finish({ kind: 'unavailable' });
      return;
    }
    this.state.set({ kind: 'waking', attempt: attempt + 2 });
    this.retryTimer = setTimeout(() => {
      this.retryTimer = null;
      void this.attempt(cycle, attempt + 1);
    }, retryDelayMs(attempt));
  }

  private async ping(): Promise<boolean> {
    try {
      const response = await fetch(this.api.buildHealthUrl(), {
        cache: 'no-store',
        signal: typeof AbortSignal.timeout === 'function' ? AbortSignal.timeout(PING_TIMEOUT_MS) : undefined,
      });
      // The API answers JSON. A static host that falls back to index.html for unknown paths
      // answers 200 with HTML, which means the API is not behind this address.
      return response.ok && (response.headers.get('content-type') ?? '').includes('application/json');
    } catch {
      return false;
    }
  }

  private finish(status: BackendStatus): void {
    this.checking = false;
    this.clearNoticeTimer();
    this.state.set(status);
  }

  /** Ends the current cycle: its pending retry is cleared and its late results are dropped. */
  private cancel(): void {
    this.cycle += 1;
    this.checking = false;
    this.clearNoticeTimer();
    if (this.retryTimer !== null) {
      clearTimeout(this.retryTimer);
      this.retryTimer = null;
    }
  }

  private clearNoticeTimer(): void {
    if (this.noticeTimer === null) return;
    clearTimeout(this.noticeTimer);
    this.noticeTimer = null;
  }
}
