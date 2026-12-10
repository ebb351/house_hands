import { describe, expect, it } from 'vitest';
import { mergeControls } from './controls';
import { reverbImpulse, whiteNoise } from './impulse';
import { defaultControls } from '../music/controls';

const P = { decaySec: 2, preDelaySec: 0.02, brightHz: 7000, darkHz: 1500 };

describe('whiteNoise', () => {
  it('is deterministic per seed and within -1..1', () => {
    const a = whiteNoise(1000, 7);
    expect(Array.from(a)).toEqual(Array.from(whiteNoise(1000, 7)));
    expect(Array.from(a)).not.toEqual(Array.from(whiteNoise(1000, 8)));
    for (const x of a) expect(Math.abs(x)).toBeLessThanOrEqual(1);
  });
});

describe('reverbImpulse', () => {
  const sr = 8000;
  const ir = reverbImpulse(sr, P, 3, 2);

  it('is deterministic, stereo and decorrelated', () => {
    expect(ir).toHaveLength(2);
    expect(Array.from(ir[0] as Float32Array)).toEqual(Array.from(reverbImpulse(sr, P, 3, 2)[0] as Float32Array));
    expect(Array.from(ir[0] as Float32Array)).not.toEqual(Array.from(ir[1] as Float32Array));
  });

  it('has unit energy per channel, silence during the pre-delay and an exponential decay', () => {
    for (const ch of ir) {
      let e = 0;
      for (const x of ch) e += x * x;
      expect(e).toBeCloseTo(1, 6);
      const pre = Math.round(P.preDelaySec * sr);
      for (let i = 0; i < pre; i++) expect(ch[i]).toBe(0);
      const energy = (from: number, to: number): number => {
        let s = 0;
        for (let i = Math.round(from * sr); i < Math.round(to * sr); i++) s += (ch[i] as number) ** 2;
        return s;
      };
      // -60 dB over decaySec -> about -30 dB per second of energy... check the ordering and rough slope.
      const early = energy(P.preDelaySec, P.preDelaySec + 0.2);
      const late = energy(P.preDelaySec + 1, P.preDelaySec + 1.2);
      expect(10 * Math.log10(late / early)).toBeLessThan(-20);
      expect(10 * Math.log10(late / early)).toBeGreaterThan(-45);
    }
  });
});

describe('mergeControls', () => {
  it('merges layers instead of replacing them, and sanitises', () => {
    const base = defaultControls();
    const c = mergeControls(base, { layers: { perc: true }, intensity: 7, pose: 3 });
    expect(c.layers).toEqual({ ...base.layers, perc: true });
    expect(c.intensity).toBe(1);
    expect(c.pose).toBe(3);
    expect(base.layers.perc).toBe(false);
  });
});
