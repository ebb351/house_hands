import { describe, expect, it } from 'vitest';
import { bucket, DEFAULT_CONTROLS, defaultControls, sanitizeControls } from './controls';
import { COLOUR_LABELS, MOOD_LABELS } from './theory';

describe('controls', () => {
  it('defaults are valid and stable under sanitising', () => {
    expect(sanitizeControls(DEFAULT_CONTROLS)).toEqual(defaultControls());
    expect(DEFAULT_CONTROLS.bpm).toBe(122);
    expect(DEFAULT_CONTROLS.key).toBe(5);
    expect(Object.isFrozen(DEFAULT_CONTROLS)).toBe(true);
  });

  it('fills missing fields from the defaults', () => {
    expect(sanitizeControls({})).toEqual(defaultControls());
    expect(sanitizeControls({ layers: { bass: false } as never }).layers.bass).toBe(false);
    expect(sanitizeControls({ layers: { bass: false } as never }).layers.hats).toBe(DEFAULT_CONTROLS.layers.hats);
  });

  it('clamps, rounds and wraps', () => {
    const c = sanitizeControls({
      key: -1,
      mood: 7.2,
      colour: -3,
      bpm: 300,
      swing: 2,
      intensity: -1,
      variant: 1.5,
      grooveFilter: -9,
      pose: 99,
      voicingHeight: 0.42,
      stabPad: Number.NaN,
      riffDensity: Infinity,
    });
    expect(c.key).toBe(11);
    expect(c.mood).toBe(3);
    expect(c.colour).toBe(0);
    expect(c.bpm).toBe(135);
    expect(c.swing).toBe(1);
    expect(c.intensity).toBe(0);
    expect(c.variant).toBe(1);
    expect(c.grooveFilter).toBe(-1);
    expect(c.pose).toBe(15);
    expect(c.voicingHeight).toBe(0.42);
    expect(c.stabPad).toBe(DEFAULT_CONTROLS.stabPad);
    expect(c.riffDensity).toBe(DEFAULT_CONTROLS.riffDensity);
    expect(c.riffFollowsRoll).toBe(true);
    expect(sanitizeControls({ riffFollowsRoll: false }).riffFollowsRoll).toBe(false);
    expect(sanitizeControls({ key: 14.4 }).key).toBe(2);
    expect(sanitizeControls({ bpm: 50 }).bpm).toBe(100);
  });

  it('does not mutate its input', () => {
    const input = { ...defaultControls(), key: 30 };
    sanitizeControls(input);
    expect(input.key).toBe(30);
  });

  it('buckets 0..1 into equal slices without hysteresis', () => {
    expect([0, 0.24, 0.25, 0.5, 0.74, 0.75, 0.99, 1].map((v) => bucket(v, 4))).toEqual([0, 0, 1, 2, 2, 3, 3, 3]);
    expect(bucket(0.5, 1)).toBe(0);
  });

  it('labels are user-facing, never mode names', () => {
    expect(MOOD_LABELS).toEqual(['darkest', 'dark', 'warm', 'bright']);
    expect(COLOUR_LABELS).toHaveLength(4);
    for (const l of MOOD_LABELS) expect(l).not.toMatch(/phryg|aeol|dor|mixo|minor/i);
  });
});
