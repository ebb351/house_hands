// Chord pose classification: the four finger curls (index..pinky) as one
// point, assigned to the mask of the nearest prototype. Pure functions plus
// PoseTracker, the per-hand state the extractor keeps.

import type { FeatureConfig } from './config';
import { MarginSwitch, StableValue } from './hysteresis';
import { clamp, ramp } from './vec';

export const MASK_COUNT = 16;
/** Largest possible distance in the saturated 4-D unit cube; margins are clamped to +-this. */
export const MAX_POSE_DISTANCE = 2;

type SatRange = Pick<FeatureConfig['pose'], 'satLowDeg' | 'satHighDeg'>;

/** Curl in degrees to 0 (straight) .. 1 (curled), clamped at the saturation range. */
export function saturateCurl(curlDeg: number, cfg: SatRange): number {
  const span = cfg.satHighDeg - cfg.satLowDeg;
  return span > 0 ? clamp((curlDeg - cfg.satLowDeg) / span, 0, 1) : curlDeg >= cfg.satHighDeg ? 1 : 0;
}

export interface PreparedPrototype {
  mask: number;
  /** Saturated curls, index..pinky. */
  v: readonly number[];
}

export function preparePrototypes(cfg: FeatureConfig['pose']): PreparedPrototype[] {
  return cfg.prototypes.map((p) => ({ mask: p.mask, v: p.curlDeg.map((c) => saturateCurl(c, cfg)) }));
}

/**
 * Distance between saturated curl vectors with the common mode (the mean
 * difference over the four fingers) weighted by `commonModeWeight`: 1 is plain
 * Euclidean distance, lower discounts "every finger a bit more (or less) bent".
 */
export function poseDistance(a: readonly number[], b: readonly number[], commonModeWeight: number): number {
  const e = [0, 1, 2, 3].map((i) => (a[i] ?? 0) - (b[i] ?? 0));
  const m = (e[0]! + e[1]! + e[2]! + e[3]!) / 4;
  let s = 4 * commonModeWeight * m * m;
  for (const v of e) s += (v - m) * (v - m);
  return Math.sqrt(s);
}

/**
 * Distance from saturated curls (index..pinky) to the nearest prototype of
 * each of the 16 masks; Infinity for a mask without a prototype.
 */
export function maskDistances(sat: readonly number[], protos: readonly PreparedPrototype[], commonModeWeight = 1): number[] {
  const d = new Array<number>(MASK_COUNT).fill(Infinity);
  for (const p of protos) {
    const dist = poseDistance(sat, p.v, commonModeWeight);
    if (dist < d[p.mask]!) d[p.mask] = dist;
  }
  return d;
}

export function nearestMask(d: readonly number[]): number {
  let best = 0;
  for (let m = 1; m < d.length; m++) if (d[m]! < d[best]!) best = m;
  return best;
}

/**
 * Distance of the nearest other mask minus the distance of `mask`: positive
 * when `mask` is the nearest (by that much), negative when another is closer.
 * Clamped to +-MAX_POSE_DISTANCE so it stays finite.
 */
export function maskMargin(d: readonly number[], mask: number): number {
  let other = Infinity;
  for (let m = 0; m < d.length; m++) if (m !== mask && d[m]! < other) other = d[m]!;
  return clamp(other - (d[mask] ?? Infinity), -MAX_POSE_DISTANCE, MAX_POSE_DISTANCE);
}

export interface PoseClassification {
  mask: number;
  /** Distance to the nearest prototype of `mask`. */
  distance: number;
  /** maskMargin for `mask` (>= 0 here, since `mask` is the nearest). */
  margin: number;
}

/** Single-frame classification of curls in degrees (no filtering, no hysteresis). */
export function classifyCurls(curlDeg: readonly number[], cfg: FeatureConfig['pose'], protos = preparePrototypes(cfg)): PoseClassification {
  const d = maskDistances(curlDeg.map((c) => saturateCurl(c, cfg)), protos, cfg.commonModeWeight);
  const mask = nearestMask(d);
  return { mask, distance: d[mask]!, margin: maskMargin(d, mask) };
}

export interface PoseUpdate {
  /** Nearest mask after the switch margin, before the debounce. */
  mask: number;
  stableMask: number;
  /** Distance to the nearest prototype of stableMask. */
  distance: number;
  /** maskMargin of stableMask. */
  margin: number;
  /** margin as 0..1 (1 at pose.confidentMargin). */
  confidence: number;
}

/**
 * The extractor's per-hand pose state: unfiltered curls, nearest prototype,
 * switch margin (MarginSwitch), then the stability debounce (StableValue).
 */
export class PoseTracker {
  private readonly switch: MarginSwitch;
  private readonly stable: StableValue<number>;

  constructor(
    private readonly cfg: FeatureConfig['pose'],
    private readonly protos: readonly PreparedPrototype[] = preparePrototypes(cfg),
  ) {
    this.switch = new MarginSwitch(cfg.switchMargin);
    this.stable = new StableValue<number>(cfg.stableMs);
  }

  /** ms the stable mask has been held at `tMs`. */
  heldMs(tMs: number): number {
    return this.stable.heldMs(tMs);
  }

  /** `curlDeg`: index..pinky curl in degrees, this frame. */
  update(curlDeg: readonly number[], tMs: number): PoseUpdate {
    const d = maskDistances(curlDeg.map((c) => saturateCurl(c, this.cfg)), this.protos, this.cfg.commonModeWeight);
    const mask = this.switch.update(d);
    const stableMask = this.stable.update(mask, tMs);
    const margin = maskMargin(d, stableMask);
    return { mask, stableMask, distance: d[stableMask]!, margin, confidence: ramp(margin, 0, this.cfg.confidentMargin) };
  }
}
