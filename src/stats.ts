/** Events per second over a sliding window. */
export class RateMeter {
  private readonly times: number[] = [];
  private readonly windowMs: number;

  constructor(windowMs = 1000) {
    this.windowMs = windowMs;
  }

  tick(now: number): void {
    this.times.push(now);
    this.prune(now);
  }

  rate(now: number): number {
    this.prune(now);
    const first = this.times[0];
    if (this.times.length < 2 || first === undefined) return 0;
    const span = now - first;
    return span > 0 ? ((this.times.length - 1) * 1000) / span : 0;
  }

  reset(): void {
    this.times.length = 0;
  }

  private prune(now: number): void {
    while (this.times.length > 0 && (this.times[0] ?? 0) < now - this.windowMs) this.times.shift();
  }
}

/** Exponential moving average. */
export class Ema {
  value = 0;
  private primed = false;
  private readonly alpha: number;

  constructor(alpha = 0.1) {
    this.alpha = alpha;
  }

  push(x: number): number {
    this.value = this.primed ? this.value + this.alpha * (x - this.value) : x;
    this.primed = true;
    return this.value;
  }
}
