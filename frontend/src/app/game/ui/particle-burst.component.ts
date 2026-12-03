import { afterNextRender, ChangeDetectionStrategy, Component, DestroyRef, ElementRef, inject, NgZone, viewChild } from '@angular/core';
import { spectralColor } from '../../visual/spectral-palette';

/** Particles alive at once; a burst beyond this reuses the oldest slots. */
const CAPACITY = 220;
/** Colours a particle can take, sampled evenly along the spectral scale. */
const PALETTE = Array.from({ length: 24 }, (_, i) => spectralColor(i / 23));

const GRAVITY_PX_S2 = 620;
/** Share of its velocity a particle keeps after one second of air drag. */
const DRAG_PER_SECOND = 0.18;
/** Longest frame step the simulation takes, so a stalled tab does not teleport particles. */
const MAX_STEP_S = 1 / 30;
const RING_SECONDS = 0.55;

/**
 * A canvas overlay that bursts spectral confetti from a point, for celebrations.
 *
 * Particles live in preallocated typed arrays and the frame loop is one bound function, so a
 * running burst allocates nothing per frame. Frames run outside the Angular zone and stop as
 * soon as the last particle fades. With reduced motion requested, bursts do not play at all.
 */
@Component({
  selector: 'app-particle-burst',
  template: '<canvas #canvas></canvas>',
  styles: `
    :host {
      position: absolute;
      inset: 0;
      pointer-events: none;
      overflow: hidden;
      border-radius: inherit;
    }

    canvas {
      display: block;
      width: 100%;
      height: 100%;
    }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { 'aria-hidden': 'true' },
})
export class ParticleBurstComponent {
  private readonly canvas = viewChild.required<ElementRef<HTMLCanvasElement>>('canvas');
  private readonly zone = inject(NgZone);

  private readonly x = new Float32Array(CAPACITY);
  private readonly y = new Float32Array(CAPACITY);
  private readonly vx = new Float32Array(CAPACITY);
  private readonly vy = new Float32Array(CAPACITY);
  private readonly age = new Float32Array(CAPACITY);
  private readonly life = new Float32Array(CAPACITY);
  private readonly size = new Float32Array(CAPACITY);
  private readonly colour = new Uint8Array(CAPACITY);
  private next = 0;
  private alive = 0;

  private ringX = 0;
  private ringY = 0;
  private ringAge = RING_SECONDS;
  private ringColour = PALETTE[PALETTE.length - 1];

  private ctx: CanvasRenderingContext2D | null = null;
  private ratio = 1;
  private width = 0;
  private height = 0;
  private reducedMotion = false;
  private frameId = 0;
  private lastFrameAt: number | null = null;

  constructor() {
    const destroyRef = inject(DestroyRef);
    afterNextRender(() => this.zone.runOutsideAngular(() => this.setUp(destroyRef)));
    destroyRef.onDestroy(() => {
      cancelAnimationFrame(this.frameId);
      this.frameId = 0;
      this.ctx = null;
    });
  }

  /**
   * Bursts `count` particles from the centre of `origin`, an element on top of the overlay,
   * with a ring in `ringColour` expanding behind them.
   */
  burst(origin: Element, count: number, ringColour: string): void {
    if (this.reducedMotion || !this.ctx) return;
    const box = this.canvas().nativeElement.getBoundingClientRect();
    const target = origin.getBoundingClientRect();
    const cx = target.left + target.width / 2 - box.left;
    const cy = target.top + target.height / 2 - box.top;
    const spread = Math.min(target.width, target.height) * 0.25;
    for (let n = 0; n < count; n++) {
      const i = this.next;
      this.next = (this.next + 1) % CAPACITY;
      const angle = Math.random() * Math.PI * 2;
      // Biased upwards, so the confetti rises before gravity takes it.
      const speed = 220 + Math.random() * 420;
      this.x[i] = cx + Math.cos(angle) * spread;
      this.y[i] = cy + Math.sin(angle) * spread;
      this.vx[i] = Math.cos(angle) * speed;
      this.vy[i] = Math.sin(angle) * speed - 260;
      this.age[i] = 0;
      this.life[i] = 0.8 + Math.random() * 0.7;
      this.size[i] = 1.6 + Math.random() * 3.2;
      this.colour[i] = Math.floor(Math.random() * PALETTE.length);
    }
    this.alive = Math.min(CAPACITY, this.alive + count);
    this.ringX = cx;
    this.ringY = cy;
    this.ringAge = 0;
    this.ringColour = ringColour;
    this.zone.runOutsideAngular(() => this.wake());
  }

  private setUp(destroyRef: DestroyRef): void {
    const canvas = this.canvas().nativeElement;
    this.ctx = canvas.getContext('2d');

    const motion = matchMedia('(prefers-reduced-motion: reduce)');
    const onMotionChange = (event: MediaQueryListEvent) => (this.reducedMotion = event.matches);
    this.reducedMotion = motion.matches;
    motion.addEventListener('change', onMotionChange);

    const resizer = new ResizeObserver((entries) => {
      const box = entries[entries.length - 1].contentRect;
      this.ratio = window.devicePixelRatio || 1;
      this.width = box.width;
      this.height = box.height;
      canvas.width = Math.round(box.width * this.ratio);
      canvas.height = Math.round(box.height * this.ratio);
    });
    resizer.observe(canvas);

    destroyRef.onDestroy(() => {
      resizer.disconnect();
      motion.removeEventListener('change', onMotionChange);
    });
  }

  private wake(): void {
    if (this.frameId !== 0) return;
    this.lastFrameAt = null;
    this.frameId = requestAnimationFrame(this.frame);
  }

  private readonly frame = (now: number): void => {
    this.frameId = 0;
    const ctx = this.ctx;
    if (!ctx) return;
    const step = this.lastFrameAt === null ? 1 / 60 : Math.min(MAX_STEP_S, (now - this.lastFrameAt) / 1000);
    this.lastFrameAt = now;

    ctx.setTransform(this.ratio, 0, 0, this.ratio, 0, 0);
    ctx.clearRect(0, 0, this.width, this.height);
    ctx.globalCompositeOperation = 'lighter';

    const live = this.drawParticles(ctx, step) + this.drawRing(ctx, step);
    ctx.globalAlpha = 1;
    ctx.globalCompositeOperation = 'source-over';

    if (live > 0) {
      this.frameId = requestAnimationFrame(this.frame);
    } else {
      this.alive = 0;
      this.lastFrameAt = null;
    }
  };

  /** Moves and draws every live particle; returns how many are still alive. */
  private drawParticles(ctx: CanvasRenderingContext2D, step: number): number {
    if (this.alive === 0) return 0;
    const drag = Math.pow(DRAG_PER_SECOND, step);
    let live = 0;
    for (let i = 0; i < CAPACITY; i++) {
      const life = this.life[i];
      if (life === 0) continue;
      const age = this.age[i] + step;
      if (age >= life) {
        this.life[i] = 0;
        continue;
      }
      live++;
      this.age[i] = age;
      this.vx[i] *= drag;
      this.vy[i] = this.vy[i] * drag + GRAVITY_PX_S2 * step;
      this.x[i] += this.vx[i] * step;
      this.y[i] += this.vy[i] * step;
      const fade = age / life;
      ctx.globalAlpha = 1 - fade * fade;
      ctx.fillStyle = PALETTE[this.colour[i]];
      const radius = this.size[i] * (1 - 0.4 * fade);
      ctx.beginPath();
      ctx.arc(this.x[i], this.y[i], radius, 0, Math.PI * 2);
      ctx.fill();
    }
    return live;
  }

  /** Draws the expanding ring; returns 1 while it shows, 0 once it has faded. */
  private drawRing(ctx: CanvasRenderingContext2D, step: number): number {
    if (this.ringAge >= RING_SECONDS) return 0;
    this.ringAge += step;
    const t = Math.min(1, this.ringAge / RING_SECONDS);
    const eased = 1 - Math.pow(1 - t, 3);
    ctx.globalAlpha = 0.7 * (1 - t);
    ctx.strokeStyle = this.ringColour;
    ctx.lineWidth = 3 * (1 - t) + 1;
    ctx.beginPath();
    ctx.arc(this.ringX, this.ringY, 40 + eased * 140, 0, Math.PI * 2);
    ctx.stroke();
    return t < 1 ? 1 : 0;
  }
}
