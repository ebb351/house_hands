import { describe, expect, it } from 'vitest';
import { angleRange, countLabels, distribution, dropouts, localPeaks, percentile } from './stats';

describe('analysis stats', () => {
  it('percentile interpolates linearly', () => {
    expect(percentile([0, 10], 0.5)).toBe(5);
    expect(percentile([1, 2, 3, 4, 5], 0.1)).toBeCloseTo(1.4, 9);
    expect(percentile([7], 0.9)).toBe(7);
    expect(percentile([], 0.5)).toBeNaN();
  });

  it('distribution ignores non-finite values and is null when empty', () => {
    expect(distribution([3, 1, Number.NaN, 2])).toEqual({ n: 3, min: 1, p10: 1.2, median: 2, p90: 2.8, max: 3 });
    expect(distribution([Number.NaN])).toBeNull();
  });

  it('localPeaks finds maxima above the floor, one per window', () => {
    const s = [0, 1, 5, 2, 0, 0, 0, 6, 6, 1, 3].map((v, i) => ({ t: i * 100, v }));
    expect(localPeaks(s, 150, 2)).toEqual([
      { t: 200, v: 5 },
      { t: 700, v: 6 },
      { t: 1000, v: 3 },
    ]);
    expect(localPeaks(s, 1000, 2)).toEqual([{ t: 700, v: 6 }]);
  });

  it('countLabels counts frames per label and changes', () => {
    const c = countLabels(['a', 'a', 'b', 'a', 'a']);
    expect([...c.counts]).toEqual([
      ['a', 4],
      ['b', 1],
    ]);
    expect(c.changes).toBe(2);
  });

  it('dropouts span from the last detection to the next one', () => {
    const rows = [true, false, false, true, true, false].map((detected, i) => ({ t: i * 33, detected }));
    expect(dropouts(rows)).toEqual([
      { startT: 0, durationMs: 99, frames: 2 },
      { startT: 132, durationMs: 33, frames: 1 },
    ]);
    expect(dropouts([{ t: 5, detected: false }])).toEqual([{ startT: 5, durationMs: 0, frames: 1 }]);
  });

  it('angleRange unwraps around the circular mean', () => {
    const r = angleRange([170, -170, 180])!;
    expect(r.max - r.min).toBeCloseTo(20, 6);
    const s = angleRange([-10, 25, 5])!;
    expect(s.min).toBeCloseTo(-10, 6);
    expect(s.max).toBeCloseTo(25, 6);
    expect(angleRange([])).toBeNull();
  });
});
