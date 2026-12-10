import { describe, expect, it } from 'vitest';
import { AngleFilter, LowPass, OneEuroFilter, lowPassAlpha } from './filters';
import { gaussian, seededRng } from './testing/syntheticHand';
import { wrapDeg } from './vec';

const P = { minCutoff: 1, beta: 0.5, dCutoff: 1 };

function std(xs: number[]): number {
  const m = xs.reduce((a, b) => a + b, 0) / xs.length;
  return Math.sqrt(xs.reduce((a, b) => a + (b - m) ** 2, 0) / xs.length);
}

describe('OneEuroFilter', () => {
  it('passes the first sample through and keeps a constant input constant', () => {
    const f = new OneEuroFilter(P);
    expect(f.filter(0.42, 0)).toBe(0.42);
    for (let i = 1; i < 100; i++) expect(f.filter(0.42, i * 33)).toBeCloseTo(0.42, 12);
    expect(f.derivative).toBeCloseTo(0, 12);
  });

  it('converges after a step', () => {
    const f = new OneEuroFilter(P);
    f.filter(0, 0);
    let y = 0;
    for (let i = 1; i <= 60; i++) y = f.filter(1, i * 33);
    expect(y).toBeGreaterThan(0.999);
  });

  it('reduces noise on a still input', () => {
    const rng = seededRng(1);
    const f = new OneEuroFilter(P);
    const raw: number[] = [];
    const out: number[] = [];
    for (let i = 0; i < 300; i++) {
      const x = 0.5 + 0.01 * gaussian(rng);
      raw.push(x);
      out.push(f.filter(x, i * 33));
    }
    expect(std(out.slice(30))).toBeLessThan(std(raw.slice(30)) * 0.4);
  });

  it('adapts its cutoff: a fast ramp lags less with beta > 0', () => {
    const slow = new OneEuroFilter({ ...P, beta: 0 });
    const fast = new OneEuroFilter({ ...P, beta: 2 });
    let a = 0;
    let b = 0;
    for (let i = 0; i <= 15; i++) {
      a = slow.filter(i * 0.1, i * 33);
      b = fast.filter(i * 0.1, i * 33);
    }
    expect(1.5 - b).toBeLessThan((1.5 - a) * 0.5);
  });

  it('uses real dt: 30 fps and 60 fps give the same response over time', () => {
    const run = (stepMs: number) => {
      const f = new OneEuroFilter({ minCutoff: 2, beta: 0, dCutoff: 1 });
      f.filter(0, 0);
      let y = 0;
      for (let i = 1; i * stepMs <= 200 + 1e-6; i++) y = f.filter(1, i * stepMs);
      return y;
    };
    expect(Math.abs(run(1000 / 30) - run(1000 / 60))).toBeLessThan(1e-9);
    expect(Math.abs(run(1000 / 30) - run(1000 / 25))).toBeLessThan(1e-9);
  });

  it('handles irregular dt and ignores a non-advancing timestamp', () => {
    const f = new OneEuroFilter(P);
    f.filter(0, 0);
    const a = f.filter(1, 10);
    expect(f.filter(5, 10)).toBe(a);
    const b = f.filter(1, 200);
    expect(b).toBeGreaterThan(a);
    expect(Number.isFinite(b)).toBe(true);
  });

  it('reset starts over from the next sample', () => {
    const f = new OneEuroFilter(P);
    f.filter(0, 0);
    f.filter(1, 33);
    f.reset();
    expect(f.value).toBeNull();
    expect(f.filter(7, 66)).toBe(7);
  });
});

describe('AngleFilter', () => {
  it('crosses +-180 without swinging through 0', () => {
    const f = new AngleFilter({ minCutoff: 1, beta: 0.05, dCutoff: 1 });
    // Steady rotation from 150 to 210 (= -150), 2 degrees per frame.
    let prev = f.filter(150, 0);
    for (let i = 1; i <= 30; i++) {
      const out = f.filter(wrapDeg(150 + 2 * i), i * 33);
      expect(Math.abs(out)).toBeGreaterThan(120);
      expect(Math.abs(wrapDeg(out - prev))).toBeLessThan(5);
      prev = out;
    }
  });

  it('holds still on noisy input centred on 180 (no swing at the wrap)', () => {
    const rng = seededRng(3);
    const f = new AngleFilter({ minCutoff: 1, beta: 0.05, dCutoff: 1 });
    const errs: number[] = [];
    for (let i = 0; i < 200; i++) {
      const out = f.filter(wrapDeg(180 + 3 * gaussian(rng)), i * 33);
      if (i > 10) errs.push(wrapDeg(out - 180));
    }
    // Raw noise is 3 degrees; a wrap glitch would show up as an error near 180.
    expect(Math.max(...errs.map(Math.abs))).toBeLessThan(6);
    expect(std(errs)).toBeLessThan(1.5);
  });

  it('output stays in (-180, 180] after many turns', () => {
    const f = new AngleFilter({ minCutoff: 5, beta: 0, dCutoff: 1 });
    let out = 0;
    for (let i = 0; i < 400; i++) out = f.filter(wrapDeg(i * 10), i * 33);
    expect(out).toBeGreaterThan(-180);
    expect(out).toBeLessThanOrEqual(180);
  });
});

describe('LowPass', () => {
  it('starts at the first value and follows with the configured cutoff', () => {
    const lp = new LowPass(5);
    expect(lp.filter(2, 0.033)).toBe(2);
    const y = lp.filter(0, 0.033);
    expect(y).toBeCloseTo(2 * (1 - lowPassAlpha(0.033, 5)), 9);
    lp.reset();
    expect(lp.value).toBe(0);
  });
});
