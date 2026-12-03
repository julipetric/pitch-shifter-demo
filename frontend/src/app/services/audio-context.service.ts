import { Injectable, OnDestroy } from '@angular/core';

/**
 * The app's one Web Audio context, shared by the player's analysis graph and the game.
 *
 * Browsers cap the number of live audio contexts per page and keep each new one suspended
 * until a user gesture, so the context is created lazily, by the first {@link acquire} call,
 * which must run inside a gesture such as a Play or Start click. Nothing creates it at start-up.
 * The context lives as long as the app: routes come and go, the context stays.
 */
@Injectable({ providedIn: 'root' })
export class AudioContextService implements OnDestroy {
  private context: AudioContext | null = null;

  /** The context if one exists; never creates it. */
  current(): AudioContext | null {
    return this.context;
  }

  /**
   * The shared context, created on the first call. Call it from a user gesture. Returns null
   * where Web Audio is unavailable or the browser refuses another context.
   */
  acquire(): AudioContext | null {
    if (this.context && this.context.state !== 'closed') return this.context;
    try {
      this.context = new AudioContext();
    } catch {
      this.context = null;
    }
    return this.context;
  }

  /**
   * Starts the context if it is suspended. Call it from every gesture that starts sound. The
   * promise never rejects, but without a gesture the browser may hold it pending until the
   * next one, so start sound without waiting for it.
   */
  async resume(): Promise<void> {
    const context = this.context;
    if (!context || context.state === 'running' || context.state === 'closed') return;
    try {
      await context.resume();
    } catch {
      // The context stays suspended; the next gesture tries again.
    }
  }

  ngOnDestroy(): void {
    const context = this.context;
    this.context = null;
    void context?.close().catch(() => undefined);
  }
}
