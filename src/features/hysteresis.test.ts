import { describe, expect, it } from 'vitest';
import { MarginSwitch, Schmitt, StableValue } from './hysteresis';
import { gaussian, seededRng } from './testing/syntheticHand';

describe('Schmitt', () => {
  it('initialises from the band midpoint', () => {
    expect(new Schmitt(0.6, 0.4, 0).update(0.51, 0)).toBe(true);
    expect(new Schmitt(0.6, 0.4, 0).update(0.49, 0)).toBe(false);
  });

  it('switches only at the thresholds', () => {
    const s = new Schmitt(0.6, 0.4, 0);
    s.update(0.3, 0);
    expect(s.update(0.59, 1)).toBe(false);
    expect(s.update(0.6, 2)).toBe(true);
    expect(s.update(0.41, 3)).toBe(true);
    expect(s.update(0.4, 4)).toBe(false);
  });

  it('supports an inverted band (on for low values)', () => {
    const s = new Schmitt(0.2, 0.3, 0);
    expect(s.update(0.5, 0)).toBe(false);
    expect(s.update(0.25, 1)).toBe(false);
    expect(s.update(0.19, 2)).toBe(true);
    expect(s.update(0.29, 3)).toBe(true);
    expect(s.update(0.31, 4)).toBe(false);
  });

  it('does not flicker under noise around one threshold', () => {
    const rng = seededRng(11);
    const s = new Schmitt(0.6, 0.45, 80);
    s.update(0.3, 0);
    let flips = 0;
    let prev = s.state;
    for (let i = 1; i < 600; i++) {
      const v = s.update(0.6 + 0.03 * gaussian(rng), i * 33);
      if (v !== prev) flips++;
      prev = v;
    }
    // It may go up once when noise first crosses 0.6, but never back down.
    expect(flips).toBeLessThanOrEqual(1);
  });

  it('enforces the minimum hold time after a change', () => {
    const s = new Schmitt(0.6, 0.4, 100);
    s.update(0, 0);
    expect(s.update(1, 150)).toBe(true);
    expect(s.update(0, 200)).toBe(true); // 50 ms after the change: held
    expect(s.update(0, 250)).toBe(false); // 100 ms: released
  });
});

describe('StableValue', () => {
  it('ignores excursions shorter than stableMs', () => {
    const v = new StableValue<number>(60);
    expect(v.update(3, 0)).toBe(3);
    expect(v.update(7, 33)).toBe(3);
    expect(v.update(7, 66)).toBe(3); // 33 ms of 7 so far
    expect(v.update(3, 100)).toBe(3);
    expect(v.update(5, 133)).toBe(3);
    expect(v.update(3, 166)).toBe(3);
  });

  it('accepts a value held for stableMs', () => {
    const v = new StableValue<number>(60);
    v.update(3, 0);
    v.update(7, 33);
    v.update(7, 66);
    expect(v.update(7, 100)).toBe(7);
    expect(v.heldMs(150)).toBe(50);
  });

  it('restarts the candidate when it changes', () => {
    const v = new StableValue<number>(60);
    v.update(0, 0);
    v.update(1, 10);
    v.update(2, 50);
    expect(v.update(2, 100)).toBe(0);
    expect(v.update(2, 110)).toBe(2);
  });
});

describe('MarginSwitch', () => {
  it('starts on the nearest label', () => {
    expect(new MarginSwitch(0.2).update([0.5, 0.1, 0.3])).toBe(1);
  });

  it('only switches when another label is closer by the margin', () => {
    const m = new MarginSwitch(0.2);
    m.update([0.1, 0.5]);
    expect(m.update([0.4, 0.3])).toBe(0); // 1 is nearer, but only by 0.1
    expect(m.update([0.5, 0.31])).toBe(0);
    expect(m.update([0.5, 0.3])).toBe(1); // nearer by 0.2
    expect(m.update([0.3, 0.4])).toBe(1);
  });

  it('switches to the nearest label, not the first one past the margin', () => {
    const m = new MarginSwitch(0.1);
    m.update([0, 1, 1]);
    expect(m.update([0.5, 0.3, 0.1])).toBe(2);
  });

  it('resets', () => {
    const m = new MarginSwitch(1);
    m.update([0, 0.5]);
    m.reset();
    expect(m.value).toBeNull();
    expect(m.update([0.5, 0])).toBe(1);
  });
});
