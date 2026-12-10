import { describe, expect, it } from 'vitest';
import { DEFAULT_FEATURE_CONFIG as CFG } from './config';
import {
  MAX_POSE_DISTANCE,
  PoseTracker,
  classifyCurls,
  maskDistances,
  maskMargin,
  nearestMask,
  poseDistance,
  preparePrototypes,
  saturateCurl,
} from './pose';
import type { PosePrototype } from './prototypes';

const proto = (mask: number, curlDeg: [number, number, number, number]): PosePrototype => ({ mask, curlDeg, step: 't', hand: 'right', frames: 1 });
/** Saturation 0..100 degrees keeps the arithmetic readable. */
const POSE = { ...CFG.pose, satLowDeg: 0, satHighDeg: 100, commonModeWeight: 1, switchMargin: 0.2, stableMs: 60 };

describe('pose distance', () => {
  it('saturates curls to 0..1', () => {
    expect(saturateCurl(-10, POSE)).toBe(0);
    expect(saturateCurl(25, POSE)).toBe(0.25);
    expect(saturateCurl(250, POSE)).toBe(1);
  });

  it('is Euclidean at common-mode weight 1 and discounts a uniform offset below 1', () => {
    expect(poseDistance([0, 0, 0, 0], [0.3, 0.4, 0, 0], 1)).toBeCloseTo(0.5, 12);
    const offset = [0.2, 0.2, 0.2, 0.2];
    expect(poseDistance([0, 0, 0, 0], offset, 1)).toBeCloseTo(0.4, 12);
    expect(poseDistance([0, 0, 0, 0], offset, 0.25)).toBeCloseTo(0.2, 12);
    expect(poseDistance([0, 0, 0, 0], offset, 0)).toBeCloseTo(0, 12);
    // A difference with no common mode is unaffected.
    expect(poseDistance([0, 0, 0, 0], [0.3, -0.3, 0, 0], 0.25)).toBeCloseTo(Math.hypot(0.3, 0.3), 12);
  });

  it('takes the nearest prototype of each mask; masks without one are infinitely far', () => {
    const protos = preparePrototypes({ ...POSE, prototypes: [proto(0, [100, 100, 100, 100]), proto(1, [0, 100, 100, 100]), proto(1, [20, 100, 100, 100])] });
    const d = maskDistances([0.3, 1, 1, 1], protos);
    expect(d[0]).toBeCloseTo(0.7, 12);
    expect(d[1]).toBeCloseTo(0.1, 12);
    expect(d[2]).toBe(Infinity);
    expect(nearestMask(d)).toBe(1);
    expect(maskMargin(d, 1)).toBeCloseTo(0.6, 12);
    expect(maskMargin(d, 0)).toBeCloseTo(-0.6, 12);
    // Finite even when no other mask has a prototype.
    expect(maskMargin([0.1, ...new Array<number>(15).fill(Infinity)], 0)).toBe(MAX_POSE_DISTANCE);
  });

  it('classifies single frames of curls in degrees', () => {
    const pose = { ...POSE, prototypes: [proto(0, [100, 100, 100, 100]), proto(15, [0, 0, 0, 0]), proto(3, [0, 0, 100, 100])] };
    expect(classifyCurls([10, 5, 95, 120], pose)).toMatchObject({ mask: 3 });
    expect(classifyCurls([180, 200, 190, 170], pose)).toMatchObject({ mask: 0, distance: 0 });
  });
});

describe('PoseTracker', () => {
  const pose = { ...POSE, prototypes: [proto(15, [0, 0, 0, 0]), proto(14, [60, 0, 0, 0]), proto(0, [100, 100, 100, 100])] };
  const DT = 1000 / 30;

  it('a clear change is stable on the third frame (100 ms at 30 fps)', () => {
    const t = new PoseTracker(pose);
    for (let i = 0; i < 5; i++) t.update([0, 0, 0, 0], i * DT);
    const out = [5, 6, 7, 8].map((i) => t.update([100, 100, 100, 100], i * DT));
    expect(out.map((o) => o.mask)).toEqual([0, 0, 0, 0]);
    expect(out.map((o) => o.stableMask)).toEqual([15, 15, 0, 0]);
    expect(out[0]!.margin).toBeLessThan(0);
    expect(out[2]!.confidence).toBe(1);
  });

  it('stays put between two prototypes until one is nearer by the switch margin', () => {
    const t = new PoseTracker(pose);
    t.update([0, 0, 0, 0], 0);
    // Index at 35: nearer to index-down (60) by 0.1 only.
    for (let i = 1; i < 10; i++) expect(t.update([35, 0, 0, 0], i * DT).stableMask).toBe(15);
    // Index at 45: nearer by 0.3.
    const out = [10, 11, 12].map((i) => t.update([45, 0, 0, 0], i * DT).stableMask);
    expect(out).toEqual([15, 15, 14]);
  });

  it('ignores a two-frame excursion', () => {
    const t = new PoseTracker(pose);
    const seq = [0, 0, 100, 100, 0, 0, 0].map((c, i) => t.update([c, c, c, c], i * DT).stableMask);
    expect(seq.every((m) => m === 15)).toBe(true);
  });
});
