import { describe, expect, it } from 'vitest';
import { depthMetres, formatControl, formatFeature, formatLimitValue, scalePos } from './model';

describe('tuning drawer model', () => {
  it('scale position clamps to the ends', () => {
    expect(scalePos(0.5, { min: 0, max: 1 })).toBe(0.5);
    expect(scalePos(0, { min: -90, max: 90 })).toBe(0.5);
    expect(scalePos(120, { min: -90, max: 90 })).toBe(1);
    expect(scalePos(-5, { min: 0, max: 1 })).toBe(0);
    expect(scalePos(NaN, { min: 0, max: 1 })).toBe(0);
  });

  it('formats features and controls in plain units', () => {
    expect(depthMetres(0)).toBeCloseTo(0.15);
    expect(depthMetres(1)).toBeCloseTo(0.6);
    expect(formatFeature('roll', 4.4)).toBe('+4°');
    expect(formatFeature('roll', -12)).toBe('-12°');
    expect(formatFeature('depth', 0.5)).toBe('0.50 (0.38 m)');
    expect(formatFeature('x', 0.123)).toBe('0.12');
    expect(formatControl('chordCutoff', 0)).toBe('200 Hz');
    expect(formatControl('variant', 0.125)).toBe('classic');
    expect(formatControl('riffDensity', 1 / 6)).toBe('sparse');
    expect(formatControl('riffDensity', 5 / 6)).toBe('busy');
    expect(formatControl('grooveFilter', 0)).toBe('off');
    expect(formatControl('grooveFilter', -0.5)).toBe('LP 50%');
    expect(formatControl('send', 0.8)).toBe('80%');
    expect(formatLimitValue(0.25, 0.005)).toBe('0.250');
    expect(formatLimitValue(-41, 1)).toBe('-41');
  });
});
