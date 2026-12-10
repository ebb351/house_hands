/**
 * Schmitt trigger with a minimum hold time. Turns on when the input reaches
 * `onAt` and off when it reaches `offAt`; values in between keep the current
 * state. If `onAt` < `offAt` the trigger is inverted (on for low values, e.g. a
 * distance). After any change the state is kept for at least `minHoldMs`.
 * The first sample decides the initial state by the midpoint of the band.
 */
export class Schmitt {
  private on: boolean | null = null;
  private changedAt = 0;

  constructor(
    private readonly onAt: number,
    private readonly offAt: number,
    private readonly minHoldMs: number,
  ) {}

  get state(): boolean {
    return this.on ?? false;
  }

  reset(): void {
    this.on = null;
  }

  update(value: number, tMs: number): boolean {
    const rising = this.onAt >= this.offAt;
    const reachesOn = rising ? value >= this.onAt : value <= this.onAt;
    const reachesOff = rising ? value <= this.offAt : value >= this.offAt;
    if (this.on === null) {
      const mid = (this.onAt + this.offAt) / 2;
      this.on = rising ? value >= mid : value <= mid;
      this.changedAt = tMs;
    } else if (tMs - this.changedAt >= this.minHoldMs) {
      if (!this.on && reachesOn) {
        this.on = true;
        this.changedAt = tMs;
      } else if (this.on && reachesOff) {
        this.on = false;
        this.changedAt = tMs;
      }
    }
    return this.on;
  }
}

/**
 * Nearest-label choice with hysteresis: given a distance per label, keeps the
 * current label until another label is closer by at least `margin`. The first
 * update takes the nearest label.
 */
export class MarginSwitch {
  private current: number | null = null;

  constructor(private readonly margin: number) {}

  get value(): number | null {
    return this.current;
  }

  reset(): void {
    this.current = null;
  }

  /** `distances[label]` for every label; returns the current label (an index into it). */
  update(distances: readonly number[]): number {
    let best = 0;
    for (let i = 1; i < distances.length; i++) if (distances[i]! < distances[best]!) best = i;
    const cur = this.current;
    if (cur !== null && (best === cur || distances[cur]! - distances[best]! < this.margin)) return cur;
    this.current = best;
    return best;
  }
}

/**
 * Reports a value only after it has been seen continuously for `stableMs`;
 * shorter excursions to other values are ignored. The first value is accepted
 * immediately.
 */
export class StableValue<T> {
  private stableValue: T | null = null;
  private stableSince = 0;
  private candidate: T | null = null;
  private candidateSince = 0;

  constructor(private readonly stableMs: number) {}

  get value(): T | null {
    return this.stableValue;
  }

  /** ms the current stable value has been held at time `tMs`. */
  heldMs(tMs: number): number {
    return this.stableValue === null ? 0 : tMs - this.stableSince;
  }

  reset(): void {
    this.stableValue = null;
    this.candidate = null;
  }

  update(value: T, tMs: number): T {
    if (this.stableValue === null) {
      this.stableValue = value;
      this.stableSince = tMs;
      this.candidate = null;
    } else if (value === this.stableValue) {
      this.candidate = null;
    } else {
      if (value !== this.candidate) {
        this.candidate = value;
        this.candidateSince = tMs;
      }
      if (tMs - this.candidateSince >= this.stableMs) {
        this.stableValue = value;
        this.stableSince = tMs;
        this.candidate = null;
      }
    }
    return this.stableValue;
  }
}
