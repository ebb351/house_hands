import type { FilterParams } from './config';
import { wrapDeg } from './vec';

/**
 * Smoothing factor of a first-order low-pass with cutoff `hz` for a step of
 * `dtSec`. The exact exponential form (rather than the paper's dt / (dt + tau))
 * makes the response over time the same at any frame rate.
 */
export function lowPassAlpha(dtSec: number, hz: number): number {
  return 1 - Math.exp(-dtSec * 2 * Math.PI * hz);
}

/**
 * One Euro filter (Casiez et al. 2012): a low-pass whose cutoff rises with the
 * signal's speed, so it is steady at rest and keeps up when moving. Uses the
 * real time between samples, so frame-rate changes are handled.
 */
export class OneEuroFilter {
  private x: number | null = null;
  private dx = 0;
  private lastMs = 0;

  constructor(private readonly params: FilterParams) {}

  get value(): number | null {
    return this.x;
  }

  /** Smoothed rate of change, units per second. */
  get derivative(): number {
    return this.dx;
  }

  reset(): void {
    this.x = null;
    this.dx = 0;
  }

  filter(value: number, tMs: number): number {
    if (this.x === null) {
      this.x = value;
      this.dx = 0;
      this.lastMs = tMs;
      return value;
    }
    const dt = (tMs - this.lastMs) / 1000;
    if (!(dt > 0)) return this.x;
    this.lastMs = tMs;
    const { minCutoff, beta, dCutoff } = this.params;
    this.dx += lowPassAlpha(dt, dCutoff) * ((value - this.x) / dt - this.dx);
    const cutoff = minCutoff + beta * Math.abs(this.dx);
    this.x += lowPassAlpha(dt, cutoff) * (value - this.x);
    return this.x;
  }
}

/**
 * One Euro filter for angles in degrees. Each input is unwrapped to the nearest
 * equivalent of the previous estimate, so crossing +-180 is a small step, not a
 * 360 degree jump. Output is wrapped to (-180, 180].
 */
export class AngleFilter {
  private readonly inner: OneEuroFilter;

  constructor(params: FilterParams) {
    this.inner = new OneEuroFilter(params);
  }

  get value(): number | null {
    const v = this.inner.value;
    return v === null ? null : wrapDeg(v);
  }

  reset(): void {
    this.inner.reset();
  }

  filter(deg: number, tMs: number): number {
    const prev = this.inner.value;
    const unwrapped = prev === null ? deg : prev + wrapDeg(deg - prev);
    return wrapDeg(this.inner.filter(unwrapped, tMs));
  }
}

/** First-order low-pass with a fixed cutoff, using real dt. */
export class LowPass {
  private x: number | null = null;

  constructor(private readonly cutoffHz: number) {}

  get value(): number {
    return this.x ?? 0;
  }

  reset(): void {
    this.x = null;
  }

  filter(value: number, dtSec: number): number {
    if (this.x === null) this.x = value;
    else if (dtSec > 0) this.x += lowPassAlpha(dtSec, this.cutoffHz) * (value - this.x);
    return this.x;
  }
}
