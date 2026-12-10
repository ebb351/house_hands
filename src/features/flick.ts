import type { FeatureConfig } from './config';
import type { FlickDirection } from './types';
import { ramp } from './vec';

export interface FlickDetection {
  direction: FlickDirection;
  angleDeg: number;
  strength: number;
  peakSpeed: number;
}

type Vec2 = { x: number; y: number };

/**
 * The motion two consecutive velocities `a` and `b` have in common: the
 * smaller speed times the cosine of the angle between them, 0 when they point
 * apart. Equals the speed for steady motion, and stays at the level of the
 * neighbouring step for a one-step jump (however large) or a jump there and
 * straight back.
 */
export function sharedSpeed(a: Vec2, b: Vec2): number {
  const d = a.x * b.x + a.y * b.y;
  const m = Math.max(Math.hypot(a.x, a.y), Math.hypot(b.x, b.y));
  return d > 0 && m > 0 ? d / m : 0;
}

/** Unfiltered per-frame measures the sustained flick measure is built from (all fh, display space). */
export interface MotionSample {
  tMs: number;
  /** Palm centre. */
  x: number;
  y: number;
  /** Knuckle centroid minus wrist. */
  kx: number;
  ky: number;
  /** Apparent palm length of this frame. */
  size: number;
}

/**
 * The flick measure from unfiltered landmarks, counting only motion that is
 * sustained (VelocityFeatures.sustainedSpeed): the palm and knuckle-relative
 * velocities over the latest step and over the step before it, each in palm
 * lengths/s at the size of its later frame, combined with sharedSpeed. A step
 * is the run of frames whose span is nearest `sustainStepMs`: one frame at
 * 30 fps (also with a webcam's irregular 20-45 ms intervals), two at 60 fps.
 * That keeps the jitter of the velocities, and so the level a one-frame jump
 * leaves, the same at any frame rate.
 */
export class SustainedMotion {
  private samples: MotionSample[] = [];

  constructor(private readonly cfg: FeatureConfig['flick']) {}

  /** Forget the history (no detection, restart): the next frames have nothing to compare with. */
  reset(): void {
    this.samples = [];
  }

  /** Adds this frame's measures; returns the sustained measure in palm lengths/s (0 until there are two steps of history). */
  update(s: MotionSample): number {
    const h = this.samples;
    h.push(s);
    const a = stepBack(h, h.length - 1, this.cfg.sustainStepMs);
    const b = a < 0 ? -1 : stepBack(h, a, this.cfg.sustainStepMs);
    if (b < 0) return 0;
    const v0 = velocity(h[b]!, h[a]!);
    const v1 = velocity(h[a]!, s);
    h.splice(0, b);
    return sharedSpeed(v0.palm, v1.palm) + this.cfg.knuckleWeight * sharedSpeed(v0.knuckle, v1.knuckle);
  }
}

/** Index of the sample before index `end` whose time is nearest `stepMs` before it (at least one frame back), or -1. */
function stepBack(h: readonly MotionSample[], end: number, stepMs: number): number {
  let best = -1;
  let bestErr = Infinity;
  for (let i = end - 1; i >= 0; i--) {
    const err = Math.abs(h[end]!.tMs - h[i]!.tMs - stepMs);
    if (err >= bestErr) break;
    best = i;
    bestErr = err;
  }
  return best;
}

/** Palm and knuckle-relative velocity from `p` to `q`, palm lengths/s at `q`'s size. */
function velocity(p: MotionSample, q: MotionSample): { palm: Vec2; knuckle: Vec2 } {
  const k = q.size > 1e-6 && q.tMs > p.tMs ? 1000 / (q.tMs - p.tMs) / q.size : 0;
  return {
    palm: { x: (q.x - p.x) * k, y: (q.y - p.y) * k },
    knuckle: { x: (q.kx - p.kx) * k, y: (q.ky - p.ky) * k },
  };
}

/**
 * Fires once per quick movement: when the flick measure (palm lengths/s, see
 * FeatureConfig.flick) has risen above `onSpeed` and then starts to fall (one
 * frame after the peak), using the peak's velocity for direction and strength.
 * It then disarms until the measure drops below `offSpeed` and `refractoryMs`
 * has passed, so the return stroke of an out-and-back flick does not fire
 * again. Frames where the velocity is not trustworthy (`eligible` false:
 * warm-up, dropout, teleport) disarm it too, so a hand that appears or
 * reappears already moving fast cannot fire.
 *
 * A peak only fires if the movement behind it was sustained: from the frame the
 * measure rose above `offSpeed` to the firing frame, some frame must have had
 * an unfiltered sustained measure (see `sustained` below) of at least
 * `minSustainedSpeed`. A one-frame jump of the landmarks (a hard cut, a tracker
 * glitch) makes a filtered peak like a flick but no sustained motion, so it is
 * dropped: no event, and the detector disarms as after a flick (without
 * starting the refractory time).
 */
export class FlickDetector {
  private armed = false;
  private lastFireMs = -Infinity;
  private peak: { speed: number; vx: number; vy: number } | null = null;
  /** Largest `sustained` since the measure was last below offSpeed (excluding the current frame). */
  private support = 0;

  constructor(private readonly cfg: FeatureConfig['flick']) {}

  reset(): void {
    this.armed = false;
    this.peak = null;
    this.lastFireMs = -Infinity;
    this.support = 0;
  }

  /**
   * `speed`: the flick measure in palm lengths/s. `sustained`: the same measure
   * from unfiltered velocities, counting only the motion the latest step shares
   * with the one before (VelocityFeatures.sustainedSpeed, see SustainedMotion).
   * `vx`, `vy` give the direction (any unit, display space, y down).
   */
  update(speed: number, sustained: number, vx: number, vy: number, tMs: number, eligible: boolean): FlickDetection | null {
    const cfg = this.cfg;
    if (!eligible) {
      this.armed = false;
      this.peak = null;
      this.support = 0;
      return null;
    }
    // This frame counts even if the measure has already fallen below offSpeed (the firing frame often has).
    const support = Math.max(this.support, sustained);
    this.support = speed < cfg.offSpeed ? 0 : support;
    if (!this.armed) {
      if (speed < cfg.offSpeed && tMs - this.lastFireMs >= cfg.refractoryMs) this.armed = true;
      return null;
    }
    if (speed >= cfg.onSpeed && (this.peak === null || speed >= this.peak.speed)) {
      this.peak = { speed, vx, vy };
      return null;
    }
    if (this.peak === null) return null;
    const p = this.peak;
    this.peak = null;
    this.armed = false;
    if (support < cfg.minSustainedSpeed) return null;
    this.lastFireMs = tMs;
    const angleDeg = (Math.atan2(p.vx, -p.vy) * 180) / Math.PI;
    const direction: FlickDirection =
      Math.abs(p.vx) > Math.abs(p.vy) ? (p.vx > 0 ? 'right' : 'left') : p.vy > 0 ? 'down' : 'up';
    return { direction, angleDeg, strength: ramp(p.speed, cfg.onSpeed, cfg.fullSpeed), peakSpeed: p.speed };
  }
}
