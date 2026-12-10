import { describe, expect, it } from 'vitest';
import { parseCaptureFile, type CaptureFile } from '../capture/format';
import { decodeCompact, encodeCompact, isCompactCapture, parseAnyCapture } from './compactCapture';
import { syntheticCapture } from './testing/syntheticCapture';

describe('compact capture', () => {
  const base = syntheticCapture({ stopAfter: 3, drop: (id, phase, t) => id === 'chord-R' && phase === 'hold' && t > 1000 && t < 1100 });
  // A second hand on a few frames, so the per-slot differences see the hand count change.
  const file: CaptureFile = {
    ...base,
    frames: base.frames.map((f, i) => (i % 40 < 3 && f.hands.length === 1 ? { ...f, hands: [...f.hands, { ...f.hands[0]!, handedness: 'left' as const }] } : f)),
  };

  it('round-trips the selected phases within the quantisation, image z dropped', () => {
    const compact = encodeCompact(file, { source: 'x.json', note: 'test' });
    expect(isCompactCapture(compact)).toBe(true);
    const back = parseCaptureFile(JSON.parse(JSON.stringify(decodeCompact(compact))));
    const hold = file.frames.filter((f) => f.phase === 'hold').sort((a, b) => a.timestamp - b.timestamp);
    expect(back.frames).toHaveLength(hold.length);
    expect(back.schedule.every((s) => s.phase === 'hold')).toBe(true);
    expect(back.steps).toEqual(file.steps);
    expect(back.frames.some((f) => f.hands.length === 0)).toBe(true);
    expect(back.frames.some((f) => f.hands.length === 2)).toBe(true);
    back.frames.forEach((g, i) => {
      const f = hold[i]!;
      expect(g.step).toBe(f.step);
      expect(g.mirrored).toBe(f.mirrored);
      expect(g.aspect).toBe(f.aspect);
      expect(Math.abs(g.timestamp - f.timestamp)).toBeLessThan(0.006);
      expect(Math.abs(g.mediaTime - f.mediaTime)).toBeLessThan(1e-5);
      expect(g.hands.map((h) => h.handedness)).toEqual(f.hands.map((h) => h.handedness));
      g.hands.forEach((h, j) => {
        const o = f.hands[j]!;
        h.landmarks.forEach((p, k) => {
          expect(Math.abs(p[0] - o.landmarks[k]![0])).toBeLessThanOrEqual(0.5e-4 + 1e-9);
          expect(Math.abs(p[1] - o.landmarks[k]![1])).toBeLessThanOrEqual(0.5e-4 + 1e-9);
          expect(p[2]).toBe(0);
        });
        h.worldLandmarks.forEach((p, k) => p.forEach((v, c) => expect(Math.abs(v - o.worldLandmarks[k]![c]!)).toBeLessThanOrEqual(0.5e-4 + 1e-9)));
      });
    });
  });

  it('can keep other phases, and parseAnyCapture reads both kinds', () => {
    const all = encodeCompact(file, { source: 'x.json', note: '', phases: ['ready', 'hold'] });
    expect(parseAnyCapture(JSON.parse(JSON.stringify(all))).frames).toHaveLength(file.frames.length);
    expect(parseAnyCapture(JSON.parse(JSON.stringify(file))).frames).toHaveLength(file.frames.length);
  });
});
