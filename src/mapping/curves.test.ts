import { describe, expect, it } from 'vitest';
import { applyDeadband, evalRange, zoneIndex, zoneValue, type RangeCurve, type ZoneCurve } from './curves';

describe('range curve', () => {
  it('maps linearly and clamps', () => {
    const c: RangeCurve = { in: [0.2, 0.6], out: [0, 1] };
    expect(evalRange(c, 0.2)).toBe(0);
    expect(evalRange(c, 0.4)).toBeCloseTo(0.5);
    expect(evalRange(c, 0.9)).toBe(1);
    expect(evalRange(c, -1)).toBe(0);
  });

  it('inverts', () => {
    const c: RangeCurve = { in: [0.25, 0.85], out: [0, 1], invert: true };
    expect(evalRange(c, 0.25)).toBe(1);
    expect(evalRange(c, 0.85)).toBe(0);
  });

  it('bipolar with a dead zone around the resting value', () => {
    const c: RangeCurve = { in: [-41, 49], out: [-1, 1], deadZone: { centre: 4, halfWidth: 10 } };
    for (const v of [-6, 0, 4, 10, 14]) expect(evalRange(c, v)).toBe(0);
    expect(evalRange(c, -41)).toBe(-1);
    expect(evalRange(c, 49)).toBe(1);
    expect(evalRange(c, -23.5)).toBeCloseTo(-0.5);
    expect(evalRange(c, 31.5)).toBeCloseTo(0.5);
    expect(evalRange({ ...c, invert: true }, 49)).toBe(-1);
  });

  it('deadband holds the last output until the input moves more than d; anchors always pass', () => {
    const c: RangeCurve = { in: [0, 1], out: [0, 1], deadband: 0.05 };
    expect(applyDeadband(c, 0.5, null)).toBe(0.5);
    expect(applyDeadband(c, 0.54, 0.5)).toBe(0.5);
    expect(applyDeadband(c, 0.46, 0.5)).toBe(0.5);
    expect(applyDeadband(c, 0.56, 0.5)).toBe(0.56);
    expect(applyDeadband(c, 0, 0.03)).toBe(0);
    expect(applyDeadband(c, 1, 0.98)).toBe(1);
    const bip: RangeCurve = { in: [-1, 1], out: [-1, 1], deadZone: { centre: 0, halfWidth: 0.1 }, deadband: 0.05 };
    expect(applyDeadband(bip, 0, 0.02)).toBe(0);
  });
});

describe('zone curve', () => {
  const c: ZoneCurve = { in: [0.05, 0.45], out: [0, 1], zones: 4, hysteresis: 0.25 };

  it('splits the range into equal zones, outputs their middles', () => {
    expect([0.06, 0.16, 0.26, 0.34, 0.44].map((v) => zoneIndex(c, v, null))).toEqual([0, 1, 2, 2, 3]);
    expect([0, 1, 2, 3].map((i) => zoneValue(c, i))).toEqual([0.125, 0.375, 0.625, 0.875]);
  });

  it('keeps the zone until the input is a quarter zone past the edge', () => {
    // Zone edge between 0 and 1 at x = 0.15; a quarter zone is 0.025.
    expect(zoneIndex(c, 0.16, 0)).toBe(0);
    expect(zoneIndex(c, 0.174, 0)).toBe(0);
    expect(zoneIndex(c, 0.176, 0)).toBe(1);
    expect(zoneIndex(c, 0.14, 1)).toBe(1);
    expect(zoneIndex(c, 0.124, 1)).toBe(0);
    // Jitter across the edge never flips.
    let z = zoneIndex(c, 0.149, null);
    for (const v of [0.151, 0.149, 0.153, 0.147, 0.16, 0.14]) {
      const next = zoneIndex(c, v, z);
      expect(next).toBe(z);
      z = next;
    }
  });
});
