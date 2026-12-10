import { describe, expect, it } from 'vitest';
import { hash01, mulberry32 } from './rng';

describe('rng', () => {
  it('mulberry32 is deterministic and in [0, 1)', () => {
    const a = mulberry32(7);
    const b = mulberry32(7);
    for (let i = 0; i < 1000; i++) {
      const x = a();
      expect(x).toBe(b());
      expect(x).toBeGreaterThanOrEqual(0);
      expect(x).toBeLessThan(1);
    }
  });

  it('hash01 is a pure function of its inputs, roughly uniform', () => {
    expect(hash01(1, 2, 3)).toBe(hash01(1, 2, 3));
    expect(hash01(1, 2, 3)).not.toBe(hash01(1, 2, 4));
    expect(hash01(1, 2, 3)).not.toBe(hash01(2, 2, 3));
    const bins = new Array<number>(10).fill(0);
    for (let i = 0; i < 10000; i++) {
      const x = hash01(5, i, 13);
      expect(x).toBeGreaterThanOrEqual(0);
      expect(x).toBeLessThan(1);
      bins[Math.floor(x * 10)]!++;
    }
    for (const b of bins) expect(b).toBeGreaterThan(850);
  });
});
