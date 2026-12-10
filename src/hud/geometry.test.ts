import { describe, expect, it } from 'vitest';
import { makeFeatures } from '../mapping/testing/features';
import type { Point3, TrackedHand } from '../tracking/types';
import { BoxSmoother, bracketBox, clampCentred, dockPosition, fingertipTags, matchSlots, outerSide, palmCentre, placeHeader, placeReadout } from './geometry';
import type { Rect } from './layout';

const BOUNDS: Rect = { x: 0, y: 0, width: 640, height: 360 };

describe('bracket box', () => {
  it('pads the landmarks bounding box by a share of its larger side', () => {
    const b = bracketBox([{ x: 100, y: 100 }, { x: 200, y: 150 }], 0.1, 4);
    expect(b).toEqual({ x: 90, y: 90, width: 120, height: 70 });
  });

  it('never smaller than minPad / minSize', () => {
    const b = bracketBox([{ x: 50, y: 50 }], 0.1, 10, 40);
    expect(b.width).toBe(40);
    expect(b.height).toBe(40);
    expect(b.x + b.width / 2).toBe(50);
    expect(bracketBox([])).toEqual({ x: 0, y: 0, width: 0, height: 0 });
  });

  it('smoothing follows small moves gradually and snaps on a jump', () => {
    const s = new BoxSmoother(70);
    const a = { x: 100, y: 100, width: 80, height: 80 };
    expect(s.update(a, 16)).toEqual(a);
    const moved = s.update({ ...a, x: 110 }, 16);
    expect(moved.x).toBeGreaterThan(100);
    expect(moved.x).toBeLessThan(110);
    expect(moved.width).toBeCloseTo(80, 6);
    const jumped = s.update({ ...a, x: 400 }, 16);
    expect(jumped.x).toBe(400);
    // Converges.
    let b = jumped;
    for (let i = 0; i < 100; i++) b = s.update({ ...a, x: 405 }, 16);
    expect(b.x).toBeCloseTo(405, 3);
  });
});

describe('readout placement', () => {
  const size = { width: 180, height: 100 };

  it('goes beside the bracket on the outer side: left hand left, right hand right', () => {
    expect(outerSide('left')).toBe('left');
    expect(outerSide('right')).toBe('right');
    const box = { x: 300, y: 100, width: 100, height: 120 };
    const l = placeReadout(box, size, 'left', BOUNDS, 10);
    expect(l).toMatchObject({ x: 110, y: 100, side: 'left', overlaps: false });
    const r = placeReadout(box, size, 'right', BOUNDS, 10);
    expect(r).toMatchObject({ x: 410, y: 100, side: 'right', overlaps: false });
  });

  it('flips to the other side when the outer side has no room', () => {
    const nearLeft = { x: 40, y: 100, width: 100, height: 120 };
    expect(placeReadout(nearLeft, size, 'left', BOUNDS, 10)).toMatchObject({ side: 'right', x: 150, overlaps: false });
    const nearRight = { x: 500, y: 100, width: 100, height: 120 };
    expect(placeReadout(nearRight, size, 'right', BOUNDS, 10)).toMatchObject({ side: 'left', x: 310, overlaps: false });
  });

  it('is clamped inside the picture vertically, and horizontally when it fits on neither side', () => {
    const low = { x: 300, y: 320, width: 100, height: 120 };
    const p = placeReadout(low, size, 'right', BOUNDS, 10);
    expect(p.y + size.height).toBeLessThanOrEqual(360);
    const huge = { x: 100, y: -50, width: 440, height: 300 };
    const q = placeReadout(huge, size, 'left', BOUNDS, 10);
    expect(q.overlaps).toBe(true);
    expect(q.x).toBeGreaterThanOrEqual(0);
    expect(q.x + size.width).toBeLessThanOrEqual(640);
    expect(q.y).toBeGreaterThanOrEqual(0);
  });

  it('always inside the picture for any box position (property)', () => {
    for (let x = -100; x <= 700; x += 37) {
      for (let y = -100; y <= 420; y += 29) {
        for (const prefer of ['left', 'right'] as const) {
          const p = placeReadout({ x, y, width: 120, height: 140 }, size, prefer, BOUNDS, 12);
          expect(p.x).toBeGreaterThanOrEqual(0);
          expect(p.y).toBeGreaterThanOrEqual(0);
          expect(p.x + size.width).toBeLessThanOrEqual(640 + 1e-9);
          expect(p.y + size.height).toBeLessThanOrEqual(360 + 1e-9);
        }
      }
    }
  });

  it('header tag sits above the bracket at its outer corner, below it at the top of the picture', () => {
    const box = { x: 300, y: 100, width: 100, height: 120 };
    const h = { width: 120, height: 16 };
    expect(placeHeader(box, h, 'left', BOUNDS, 4)).toEqual({ x: 300, y: 80, below: false });
    expect(placeHeader(box, h, 'right', BOUNDS, 4)).toEqual({ x: 280, y: 80, below: false });
    expect(placeHeader({ ...box, y: 5 }, h, 'left', BOUNDS, 4)).toMatchObject({ y: 129, below: true });
  });

  it('docks in the bottom corner on its side', () => {
    expect(dockPosition('left', size, BOUNDS, 10)).toEqual({ x: 10, y: 250 });
    expect(dockPosition('right', size, BOUNDS, 10)).toEqual({ x: 450, y: 250 });
  });
});

describe('fingertip tags', () => {
  // A hand pointing up: each finger's tip straight above the joint below it.
  const pts = Array.from({ length: 21 }, (_, i) => ({ x: 100 + (i % 5) * 10, y: 300 - i * 10 }));

  it('sit beyond each fingertip along the last bone', () => {
    const tags = fingertipTags(pts, 12);
    // index tip = 8, below = 7
    const tip = pts[8]!;
    const below = pts[7]!;
    const dx = tip.x - below.x;
    const dy = tip.y - below.y;
    const len = Math.hypot(dx, dy);
    expect(tags.index!.x).toBeCloseTo(tip.x + (dx / len) * 12, 9);
    expect(tags.index!.y).toBeCloseTo(tip.y + (dy / len) * 12, 9);
    expect(Math.hypot(tags.thumb!.x - pts[4]!.x, tags.thumb!.y - pts[4]!.y)).toBeCloseTo(12, 9);
  });

  it('follow the hand when it rotates (a hand pointing down puts tags below the tips)', () => {
    const down = pts.map((p) => ({ x: p.x, y: 600 - p.y }));
    const tags = fingertipTags(down, 10);
    expect(tags.middle!.y).toBeGreaterThan(down[12]!.y);
  });

  it('missing landmarks give no tag; labels are clamped into the picture', () => {
    expect(fingertipTags([], 10).pinky).toBeNull();
    expect(clampCentred({ x: -5, y: 400 }, { width: 20, height: 12 }, BOUNDS)).toEqual({ x: 0, y: 348 });
  });
});

describe('slot matching', () => {
  const hand = (cx: number, cy: number, handedness: 'left' | 'right'): TrackedHand => {
    const lm: Point3[] = Array.from({ length: 21 }, () => ({ x: cx, y: cy, z: 0 }));
    return { handedness, score: 0.9, landmarks: lm, worldLandmarks: lm };
  };

  it('pins by slot (nearest palm centre), not by the tracker’s handedness label', () => {
    const features = makeFeatures({ t: 0, left: { x: 0.2, y: 0.5 }, right: { x: 0.8, y: 0.5 } });
    // Both labelled 'right', given in reverse order.
    const hands = [hand(0.79, 0.52, 'right'), hand(0.21, 0.48, 'right')];
    expect(matchSlots(hands, features)).toEqual({ left: 1, right: 0 });
    expect(palmCentre(hands[0]!.landmarks)).toEqual({ x: 0.79, y: 0.52 });
  });

  it('one hand: only the slot that has it; no features: nothing', () => {
    const features = makeFeatures({ t: 0, right: { x: 0.7, y: 0.4 } });
    expect(matchSlots([hand(0.68, 0.42, 'left')], features)).toEqual({ left: null, right: 0 });
    expect(matchSlots([hand(0.68, 0.42, 'left')], null)).toEqual({ left: null, right: null });
  });
});
