import { describe, expect, it } from 'vitest';
import { bandEnergies, computeStats, fft, highpassRmsDb, measureDucking, peakAndRms, windowRmsDb } from './stats';

const SR = 48000;

function sine(hz: number, amp: number, seconds: number, sr = SR): Float32Array {
  const out = new Float32Array(Math.round(seconds * sr));
  for (let i = 0; i < out.length; i++) out[i] = amp * Math.sin((2 * Math.PI * hz * i) / sr);
  return out;
}

describe('fft', () => {
  it('finds a pure tone in its bin', () => {
    const n = 1024;
    const re = new Float64Array(n);
    const im = new Float64Array(n);
    for (let i = 0; i < n; i++) re[i] = Math.cos((2 * Math.PI * 10 * i) / n);
    fft(re, im);
    const mag = Array.from(re, (r, i) => Math.hypot(r, im[i] as number));
    expect(mag[10]).toBeCloseTo(n / 2, 6);
    expect(mag[11]).toBeLessThan(1e-6);
    expect(mag[0]).toBeLessThan(1e-6);
  });
});

describe('level stats', () => {
  it('peak and RMS of a full-scale sine', () => {
    const s = computeStats([sine(1000, 1, 1), sine(1000, 1, 1)], SR);
    expect(s.peakDb).toBeCloseTo(0, 2);
    expect(s.rmsDb).toBeCloseTo(-3.01, 2);
    expect(s.durationSec).toBe(1);
  });

  it('counts samples at or above full scale', () => {
    const x = new Float32Array([0, 0.5, 1, -1, 1.2, -0.99]);
    expect(peakAndRms([x]).clipped).toBe(3);
  });

  it('silence is -Infinity', () => {
    const s = computeStats([new Float32Array(4800)], SR);
    expect(s.peakDb).toBe(-Infinity);
    expect(s.rmsDb).toBe(-Infinity);
  });
});

describe('bandEnergies', () => {
  it('puts each tone in its band', () => {
    const cases: [number, string][] = [
      [50, '<100'],
      [200, '100-300'],
      [1000, '300-2k'],
      [4000, '2k-8k'],
      [12000, '>8k'],
    ];
    for (const [hz, label] of cases) {
      const b = bandEnergies([sine(hz, 0.5, 0.5)], SR);
      const top = b.reduce((a, c) => (c.share > a.share ? c : a));
      expect(top.label).toBe(label);
      expect(top.share).toBeGreaterThan(0.95);
    }
  });

  it('splits a two-tone mix by power', () => {
    const a = sine(50, 0.5, 0.5);
    const b = sine(1000, 0.25, 0.5);
    const mix = a.map((x, i) => x + (b[i] as number));
    const bands = bandEnergies([mix], SR);
    const low = bands.find((x) => x.label === '<100')?.share as number;
    const mid = bands.find((x) => x.label === '300-2k')?.share as number;
    expect(low / mid).toBeCloseTo(4, 0);
    expect(bands.reduce((s, x) => s + x.share, 0)).toBeCloseTo(1, 9);
  });
});

describe('measureDucking', () => {
  it('measures a synthetic -6 dB duck that recovers', () => {
    const seconds = 2;
    const x = sine(300, 0.5, seconds);
    const kicks = [0.5, 1.0, 1.5];
    for (let i = 0; i < x.length; i++) {
      const t = i / SR;
      let g = 1;
      for (const k of kicks) {
        const dt = t - k;
        if (dt >= 0 && dt < 0.4) g = Math.min(g, 1 - 0.5 * Math.exp(-dt / 0.08));
      }
      x[i] = (x[i] as number) * g;
    }
    const r = measureDucking([x], SR, kicks);
    expect(r.kicks).toBe(3);
    expect(r.depthDb).toBeGreaterThan(5);
    expect(r.depthDb).toBeLessThan(7);
    expect(r.recoverySec).toBeGreaterThan(0.05);
    expect(r.recoverySec).toBeLessThan(0.3);
    expect(windowRmsDb([x], SR, 0.2, 0.4)).toBeCloseTo(-9.03, 1);
  });
});

describe('laptop stand-in (high-pass RMS)', () => {
  it('passes tones well above the corner, -3 dB at it, and cuts the sub by 12 dB per octave', () => {
    const full = (hz: number) => computeStats([sine(hz, 0.5, 1)], SR).rmsDb;
    const hp = (hz: number) => highpassRmsDb([sine(hz, 0.5, 1)], SR, 180);
    expect(hp(2000) - full(2000)).toBeGreaterThan(-0.1);
    expect(hp(180) - full(180)).toBeCloseTo(-3.01, 0);
    // 45 Hz is two octaves below: about -24 dB.
    expect(hp(45) - full(45)).toBeLessThan(-22);
    expect(hp(45) - full(45)).toBeGreaterThan(-26);
  });
});
