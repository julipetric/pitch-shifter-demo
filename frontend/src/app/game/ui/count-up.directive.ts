import { DestroyRef, Directive, effect, ElementRef, inject, input, NgZone, untracked } from '@angular/core';

const DURATION_MS = 700;

/**
 * Shows a whole number that counts up (or down) to each new value with an ease-out, like a
 * score tally. Frames run outside the Angular zone and write the element's text directly, so
 * the count never triggers change detection. With reduced motion the value is shown at once.
 */
@Directive({
  selector: '[appCountUp]',
})
export class CountUpDirective {
  readonly value = input.required<number>({ alias: 'appCountUp' });

  private readonly element = inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;
  private readonly zone = inject(NgZone);
  private readonly reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');

  private shown = Number.NaN;
  private from = 0;
  private to = 0;
  private startedAt: number | null = null;
  private frameId = 0;

  constructor() {
    effect(() => {
      const value = Math.round(this.value());
      untracked(() => this.countTo(value));
    });
    inject(DestroyRef).onDestroy(() => cancelAnimationFrame(this.frameId));
  }

  private countTo(value: number): void {
    if (Number.isNaN(this.shown) || this.reducedMotion.matches || value === this.shown) {
      cancelAnimationFrame(this.frameId);
      this.frameId = 0;
      this.write(value);
      return;
    }
    this.from = this.shown;
    this.to = value;
    this.startedAt = null;
    if (this.frameId === 0) this.zone.runOutsideAngular(() => (this.frameId = requestAnimationFrame(this.frame)));
  }

  private readonly frame = (now: number): void => {
    this.startedAt ??= now;
    const t = Math.min(1, (now - this.startedAt) / DURATION_MS);
    const eased = 1 - Math.pow(1 - t, 3);
    this.write(Math.round(this.from + (this.to - this.from) * eased));
    this.frameId = t < 1 ? requestAnimationFrame(this.frame) : 0;
  };

  private write(value: number): void {
    if (value === this.shown) return;
    this.shown = value;
    this.element.textContent = String(value);
  }
}
