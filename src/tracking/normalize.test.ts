import { describe, expect, it } from 'vitest';
import { handednessFromLabel, nextTimestamp, normalizeHand, type RawHand } from './normalize';

function rawHand(label: string, xs: number[] = [0.2, 0.7]): RawHand {
  return {
    label,
    score: 0.9,
    landmarks: xs.map((x, i) => ({ x, y: 0.1 * i, z: -0.01 * i })),
    worldLandmarks: xs.map((x, i) => ({ x: x - 0.5, y: 0.02 * i, z: 0.03 })),
  };
}

describe('handednessFromLabel', () => {
  it('uses the model label as-is for unmirrored input pixels', () => {
    expect(handednessFromLabel('Right', false)).toBe('right');
    expect(handednessFromLabel('Left', false)).toBe('left');
  });

  it('swaps the label when the input pixels are a mirror image', () => {
    expect(handednessFromLabel('Right', true)).toBe('left');
    expect(handednessFromLabel('Left', true)).toBe('right');
  });

  it('rejects unknown labels', () => {
    expect(handednessFromLabel('', false)).toBeNull();
    expect(handednessFromLabel('Unknown', true)).toBeNull();
  });
});

describe('normalizeHand', () => {
  it('flips image x about 1 and world x about 0 when mirroring the display', () => {
    const hand = normalizeHand(rawHand('Right'), { mirrorDisplay: true, inputPixelsMirrored: false });
    expect(hand).not.toBeNull();
    const [a, b] = hand!.landmarks;
    expect(a!.x).toBeCloseTo(0.8);
    expect(b!.x).toBeCloseTo(0.3);
    expect(b!.y).toBeCloseTo(0.1);
    expect(b!.z).toBeCloseTo(-0.01);
    const [wa, wb] = hand!.worldLandmarks;
    expect(wa!.x).toBeCloseTo(0.3);
    expect(wb!.x).toBeCloseTo(-0.2);
    expect(wb!.z).toBeCloseTo(0.03);
  });

  it('keeps the physical hand when mirroring the display (mirroring is display only)', () => {
    const opts = { mirrorDisplay: true, inputPixelsMirrored: false };
    expect(normalizeHand(rawHand('Right'), opts)!.handedness).toBe('right');
    expect(normalizeHand(rawHand('Left'), opts)!.handedness).toBe('left');
  });

  it('a right hand on the camera image left appears on the display right in selfie view', () => {
    // Raw camera frame: the user's right hand is on the image's left side.
    const hand = normalizeHand(rawHand('Right', [0.25]), { mirrorDisplay: true, inputPixelsMirrored: false })!;
    expect(hand.handedness).toBe('right');
    expect(hand.landmarks[0]!.x).toBeCloseTo(0.75);
  });

  it('leaves coordinates and labels untouched with mirroring off', () => {
    const raw = rawHand('Left');
    const hand = normalizeHand(raw, { mirrorDisplay: false, inputPixelsMirrored: false })!;
    expect(hand.handedness).toBe('left');
    expect(hand.score).toBe(0.9);
    expect(hand.landmarks).toEqual(raw.landmarks);
    expect(hand.worldLandmarks).toEqual(raw.worldLandmarks);
    expect(hand.landmarks[0]).not.toBe(raw.landmarks[0]);
  });

  it('drops hands with an unrecognised label', () => {
    expect(normalizeHand(rawHand('?'), { mirrorDisplay: false, inputPixelsMirrored: false })).toBeNull();
  });
});

describe('nextTimestamp', () => {
  it('rounds to integer ms', () => {
    expect(nextTimestamp(-1, 100.4)).toBe(100);
  });

  it('is strictly increasing even if the clock repeats or goes back', () => {
    expect(nextTimestamp(100, 100.2)).toBe(101);
    expect(nextTimestamp(100, 50)).toBe(101);
    let t = -1;
    for (const now of [10, 10, 10.4, 9, 30]) {
      const next = nextTimestamp(t, now);
      expect(next).toBeGreaterThan(t);
      t = next;
    }
  });
});
