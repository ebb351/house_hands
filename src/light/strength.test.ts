import { describe, expect, it } from 'vitest';
import { defaultStrength, formatStrength, LIGHT_STRENGTH_KEY, LightStrength, parseStrength, REDUCED_MOTION_STRENGTH } from './strength';

function memory(initial: Record<string, string> = {}) {
  const data = { ...initial };
  return { data, getItem: (k: string) => data[k] ?? null, setItem: (k: string, v: string) => void (data[k] = v) };
}

describe('light strength', () => {
  it('defaults to full, lower with reduced motion', () => {
    expect(defaultStrength(false)).toBe(1);
    expect(defaultStrength(true)).toBe(REDUCED_MOTION_STRENGTH);
    expect(REDUCED_MOTION_STRENGTH).toBeLessThan(0.5);
    expect(new LightStrength(memory(), true).value).toBe(REDUCED_MOTION_STRENGTH);
  });

  it('a stored value wins over the default, and is clamped; junk falls back', () => {
    expect(parseStrength('0.4', false)).toBe(0.4);
    expect(parseStrength('0.4', true)).toBe(0.4);
    expect(parseStrength('7', false)).toBe(1);
    expect(parseStrength('-1', false)).toBe(0);
    expect(parseStrength('abc', true)).toBe(REDUCED_MOTION_STRENGTH);
    expect(parseStrength(null, false)).toBe(1);
  });

  it('persists changes; storage errors are ignored', () => {
    const m = memory();
    const s = new LightStrength(m, false);
    s.set(0.25);
    expect(m.data[LIGHT_STRENGTH_KEY]).toBe('0.25');
    expect(new LightStrength(m, false).value).toBe(0.25);
    const broken = { getItem: () => { throw new Error('no'); }, setItem: () => { throw new Error('no'); } };
    const b = new LightStrength(broken, false);
    expect(b.value).toBe(1);
    b.set(0.5);
    expect(b.value).toBe(0.5);
    expect(formatStrength(0.456)).toBe('46%');
  });
});
