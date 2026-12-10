// Checks the geometry and the extractor against real MediaPipe output
// (see __fixtures__/realHands.json: sample photos at several rotations/scales).

import { describe, expect, it } from 'vitest';
import type { HandFrame, Handedness, Point3, TrackedHand } from '../tracking/types';
import fixture from './__fixtures__/realHands.json';
import { DEFAULT_FEATURE_CONFIG as CFG } from './config';
import { FeatureExtractor } from './extractor';
import { measureHand, openness, similarityScale, type HandMeasures } from './geometry';
import { classifyCurls } from './pose';
import { FINGER_NAMES } from './types';
import { wrapDeg } from './vec';

interface FixtureEntry {
  image: string;
  rotationDeg: number;
  scale: number;
  aspect: number;
  mirrored: boolean;
  expectedFingers: Array<boolean | null>;
  hands: Array<{ handedness: string; score: number; landmarks: Point3[]; worldLandmarks: Point3[] }>;
}

const entries = (fixture as { entries: FixtureEntry[] }).entries;
const images = [...new Set(entries.map((e) => e.image))];

function hands(e: FixtureEntry): TrackedHand[] {
  return e.hands.map((h) => ({ ...h, handedness: h.handedness as Handedness }));
}

function measureEntry(e: FixtureEntry, mirrored = false): HandMeasures[] {
  return hands(e).map((h) => {
    const hand = mirrored ? mirror(h) : h;
    return measureHand(hand, { aspect: e.aspect, mirrored, handedness: hand.handedness }, CFG);
  });
}

/** What normalize.ts does to a hand when the display is mirrored. */
function mirror(h: TrackedHand): TrackedHand {
  return {
    ...h,
    landmarks: h.landmarks.map((p) => ({ x: 1 - p.x, y: p.y, z: p.z })),
    worldLandmarks: h.worldLandmarks.map((p) => ({ x: -p.x, y: p.y, z: p.z })),
  };
}

/**
 * Finger states, thumb..pinky, as a fresh extractor would report them: the
 * thumb from its trigger (band midpoint), index..pinky from the pose classifier.
 */
function states(m: HandMeasures): boolean[] {
  const mid = (CFG.fingers.upThreshold + CFG.fingers.downThreshold) / 2;
  const mask = classifyCurls(m.curlDeg, CFG.pose).mask;
  return [m.extension[0] >= mid, ...[0, 1, 2, 3].map((i) => ((mask >> i) & 1) === 1)];
}

const base = (image: string) => entries.find((e) => e.image === image && e.rotationDeg === 0 && e.scale === 1)!;
const variants = (image: string) => entries.filter((e) => e.image === image);

/**
 * Hand order differs between variants, so pair each hand of a variant with a
 * hand of the base entry: by label when the labels differ, otherwise by the
 * roll the rotation should produce.
 */
function pairWithBase(e: FixtureEntry): Array<[number, number]> {
  const b = base(e.image);
  const bm = measureEntry(b);
  const vm = measureEntry(e);
  return vm.map((m, vi) => {
    const label = e.hands[vi]!.handedness;
    const candidates = b.hands.map((h, bi) => ({ h, bi })).filter(({ h }) => h.handedness === label);
    const best = candidates
      .map(({ bi }) => ({ bi, err: Math.abs(wrapDeg(m.rollDeg - bm[bi]!.rollDeg - e.rotationDeg)) }))
      .sort((p, q) => p.err - q.err)[0]!;
    return [vi, best.bi];
  });
}

describe('real fixtures: data sanity', () => {
  it('has the expected images and only the two known incomplete entries', () => {
    expect(images).toEqual(['fist', 'pointing_up', 'thumb_up', 'victory', 'left_hands', 'right_hands', 'woman_hands']);
    const twoHanded = new Set(['left_hands', 'right_hands', 'woman_hands']);
    const incomplete = entries
      .filter((e) => e.hands.length !== (twoHanded.has(e.image) ? 2 : 1))
      .map((e) => `${e.image}@${e.scale}:${e.hands.length}`);
    // The detector missed at half scale; kept to document it, skipped by the per-hand tests.
    expect(incomplete).toEqual(['thumb_up@0.5:0', 'woman_hands@0.5:1']);
  });

  it('pairs every variant hand with a distinct base hand', () => {
    for (const e of entries) {
      const pairs = pairWithBase(e);
      expect(new Set(pairs.map(([, b]) => b)).size, `${e.image} ${e.rotationDeg} ${e.scale}`).toBe(pairs.length);
    }
  });
});

describe('real fixtures: fingers', () => {
  for (const e of entries) {
    const tag = `${e.image} rot ${e.rotationDeg} scale ${e.scale}`;
    if (e.hands.length === 0) {
      it.skip(`${tag}: no hand detected in this fixture entry`, () => {});
      continue;
    }
    it(`${tag}: index..pinky match the expected pose`, () => {
      measureEntry(e).forEach((m, i) => {
        const got = states(m).slice(1);
        const want = e.expectedFingers.slice(1);
        want.forEach((w, f) => {
          if (w !== null) expect(got[f], `hand ${i} ${FINGER_NAMES[f + 1]} curl ${m.curlDeg[f]!.toFixed(0)}`).toBe(w);
        });
      });
    });
    const thumb = e.expectedFingers[0];
    if (thumb === null || thumb === undefined) continue;
    it(`${tag}: thumb is ${thumb ? 'up' : 'down'}`, () => {
      measureEntry(e).forEach((m, i) => {
        expect(states(m)[0], `hand ${i} thumb ext ${m.extension[0].toFixed(2)}`).toBe(thumb);
      });
    });
  }

  it('finger states are identical across all variants of an image', () => {
    for (const image of images) {
      const ref = measureEntry(base(image)).map(states);
      for (const e of variants(image)) {
        const vm = measureEntry(e);
        for (const [vi, bi] of pairWithBase(e)) {
          expect(states(vm[vi]!), `${image} rot ${e.rotationDeg} scale ${e.scale} hand ${vi}`).toEqual(ref[bi]);
        }
      }
    }
  });

  it('every pose is classified with a clear margin over the next mask', () => {
    // The closest is woman_hands (relaxed open hands, index at about 76 degrees): about
    // 0.08 ahead of index-down (.MRP), which the owner holds with the index at 92 degrees.
    for (const e of entries) {
      for (const m of measureEntry(e)) {
        const c = classifyCurls(m.curlDeg, CFG.pose);
        expect(c.margin, `${e.image} rot ${e.rotationDeg} scale ${e.scale}`).toBeGreaterThan(0.05);
      }
    }
  });
});

describe('real fixtures: continuous features', () => {
  it('roll differs from the rotation-0 variant by the rotation angle', () => {
    for (const image of images) {
      const bm = measureEntry(base(image));
      for (const e of variants(image)) {
        const vm = measureEntry(e);
        for (const [vi, bi] of pairWithBase(e)) {
          const delta = wrapDeg(vm[vi]!.rollDeg - bm[bi]!.rollDeg);
          expect(Math.abs(wrapDeg(delta - e.rotationDeg)), `${image} rot ${e.rotationDeg} delta ${delta.toFixed(1)}`).toBeLessThan(3);
        }
      }
    }
  });

  it('at half scale the apparent size halves and the distance doubles', () => {
    for (const image of images) {
      const half = entries.find((e) => e.image === image && e.scale === 0.5)!;
      const bm = measureEntry(base(image));
      const hm = measureEntry(half);
      for (const [vi, bi] of pairWithBase(half)) {
        const ratio = hm[vi]!.size / bm[bi]!.size;
        expect(ratio, `${image} size ratio`).toBeGreaterThan(0.46);
        expect(ratio, `${image} size ratio`).toBeLessThan(0.54);
      }
    }
  });

  it('under rotation the apparent size follows only the photo’s own scale', () => {
    // Rotated variants were shrunk to fit the frame. The 2D similarity scale
    // between the two sets of image landmarks is that photo scale; the depth
    // size must change by the same factor and nothing more.
    for (const image of images) {
      const b = base(image);
      const bm = measureEntry(b);
      for (const e of variants(image)) {
        const vm = measureEntry(e);
        for (const [vi, bi] of pairWithBase(e)) {
          const photoScale = imageScaleBetween(b.hands[bi]!.landmarks, e.hands[vi]!.landmarks, e.aspect);
          const ratio = vm[vi]!.size / bm[bi]!.size / photoScale;
          expect(ratio, `${image} rot ${e.rotationDeg} scale ${e.scale}`).toBeGreaterThan(0.95);
          expect(ratio, `${image} rot ${e.rotationDeg} scale ${e.scale}`).toBeLessThan(1.05);
        }
      }
    }
  });

  it('openness: fist near 0, open hands near 1', () => {
    const o = (e: FixtureEntry) => measureEntry(e).map((m) => openness(m.extension, CFG.openness.thumbWeight));
    for (const e of variants('fist')) for (const v of o(e)) expect(v).toBeLessThan(0.1);
    for (const image of ['left_hands', 'right_hands']) {
      for (const e of variants(image)) for (const v of o(e)) expect(v, image).toBeGreaterThan(0.85);
    }
    for (const e of variants('woman_hands')) for (const v of o(e)) expect(v, 'woman_hands').toBeGreaterThan(0.7);
  });

  it('palm side faces the camera for fist/pointing_up/victory, the back for left_hands/right_hands', () => {
    for (const mirrored of [false, true]) {
      for (const image of ['fist', 'pointing_up', 'victory', 'thumb_up']) {
        for (const e of variants(image)) for (const m of measureEntry(e, mirrored)) expect(m.facing, image).toBeGreaterThan(0.5);
      }
      for (const image of ['left_hands', 'right_hands']) {
        for (const e of variants(image)) for (const m of measureEntry(e, mirrored)) expect(m.facing, image).toBeLessThan(-0.5);
      }
    }
  });

  it('woman_hands: the hand that is upper in the unrotated photo shows its palm', () => {
    const bm = measureEntry(base('woman_hands'));
    const upperBase = bm.indexOf(bm.reduce((a, b) => (b.palmY < a.palmY ? b : a)));
    for (const e of variants('woman_hands')) {
      const vm = measureEntry(e);
      for (const [vi, bi] of pairWithBase(e)) {
        if (bi === upperBase) expect(vm[vi]!.facing, `rot ${e.rotationDeg} scale ${e.scale}`).toBeGreaterThan(0.5);
      }
    }
  });

  it('mirroring the display changes nothing but x and the sign of roll', () => {
    for (const e of entries) {
      const a = measureEntry(e, false);
      const b = measureEntry(e, true);
      a.forEach((m, i) => {
        const n = b[i]!;
        m.extension.forEach((x, f) => expect(n.extension[f]).toBeCloseTo(x, 9));
        expect(n.rollDeg).toBeCloseTo(-m.rollDeg, 6);
        expect(n.size).toBeCloseTo(m.size, 9);
        expect(n.facing).toBeCloseTo(m.facing, 9);
        expect(n.pinchDistance).toBeCloseTo(m.pinchDistance, 9);
        expect(n.pinchImageFh).toBeCloseTo(m.pinchImageFh, 9);
        expect(n.knuckle.x).toBeCloseTo(-m.knuckle.x, 9);
        expect(n.knuckle.y).toBeCloseTo(m.knuckle.y, 9);
        n.curlDeg.forEach((c, f) => expect(c).toBeCloseTo(m.curlDeg[f]!, 9));
        expect(n.palmX).toBeCloseTo(1 - m.palmX, 9);
      });
    }
  });
});

describe('real fixtures through the extractor', () => {
  function run(e: FixtureEntry, frames = 6) {
    const fx = new FeatureExtractor();
    let out = null as ReturnType<FeatureExtractor['update']> | null;
    for (let i = 0; i < frames; i++) {
      const frame: HandFrame = { timestamp: 1000 + i * 33, mediaTime: i / 30, mirrored: e.mirrored, hands: hands(e) };
      out = fx.update(frame, e.aspect);
    }
    return out!;
  }

  it('every detected hand gets its own slot, also when both carry the same label', () => {
    for (const e of entries) {
      const out = run(e);
      const slots = [out.hands.left, out.hands.right].filter((h) => h?.present);
      expect(slots.length, `${e.image} rot ${e.rotationDeg} scale ${e.scale}`).toBe(e.hands.length);
    }
  });

  it('stable pose and finger states match the geometry for a steady hand', () => {
    for (const e of entries) {
      const out = run(e);
      for (const h of [out.hands.left, out.hands.right]) {
        if (!h) continue;
        const want = e.expectedFingers;
        FINGER_NAMES.forEach((name, f) => {
          if (want[f] !== null && want[f] !== undefined) {
            expect(h.fingers[name].up, `${e.image} rot ${e.rotationDeg} ${name}`).toBe(want[f]);
          }
        });
        expect(h.pose.stableMask).toBe(h.pose.mask);
      }
    }
  });
});

describe('real fixtures: hard cuts between stills', () => {
  // Like a slideshow video (or a tracker that misreads the hand's orientation or
  // size for a moment): one photo's variants back to back, each held still for
  // about a second at 30 fps, with a hard cut between them. Every ordered pair of
  // variants occurs as a cut. The knuckles jump relative to the wrist in one frame
  // while the palm barely moves, which must not read as a flick.
  const FRAME_MS = 1000 / 30;
  const HOLD = 30;

  /** Each variant followed by each other one: every ordered pair is a cut. */
  function slideshow(image: string): FixtureEntry[] {
    const vs = variants(image);
    return vs.flatMap((a) => vs.filter((b) => b !== a).flatMap((b) => [a, b]));
  }

  function replay(stills: readonly FixtureEntry[], mirrored: boolean, cfg = CFG) {
    const fx = new FeatureExtractor(cfg);
    let flicks = 0;
    let peak = 0;
    let presentFrames = 0;
    let i = 0;
    for (const e of stills) {
      const hs = mirrored ? hands(e).map(mirror) : hands(e);
      for (let k = 0; k < HOLD; k++, i++) {
        const frame: HandFrame = { timestamp: 1000 + i * FRAME_MS, mediaTime: i / 30, mirrored, hands: hs };
        const out = fx.update(frame, e.aspect);
        flicks += out.flicks.length;
        for (const h of [out.hands.left, out.hands.right]) {
          if (h?.present) presentFrames++;
          if (h?.detected) peak = Math.max(peak, h.velocity.flickSpeed);
        }
      }
    }
    return { flicks, peak, presentFrames, frames: i };
  }

  it('no flick fires at any cut, mirrored or not, although the filtered measure peaks like a flick', () => {
    const ungated = { ...CFG, flick: { ...CFG.flick, minSustainedSpeed: 0 } };
    let ungatedFlicks = 0;
    let fooled = 0;
    for (const image of images) {
      const stills = slideshow(image);
      expect(stills).toHaveLength(40);
      for (const mirrored of [false, true]) {
        const r = replay(stills, mirrored);
        expect(r.flicks, `${image} mirrored ${mirrored}`).toBe(0);
        // Hands are tracked for most of it (only thumb_up at half scale has no detection).
        expect(r.presentFrames, image).toBeGreaterThan(r.frames * 0.75);
        if (r.peak > CFG.flick.onSpeed) fooled++;
        ungatedFlicks += replay(stills, mirrored, ungated).flicks;
      }
    }
    // Without the sustained-motion gate these cuts do fire.
    expect(fooled).toBeGreaterThanOrEqual(images.length);
    expect(ungatedFlicks).toBeGreaterThan(images.length * 10);
  });
});

function imageScaleBetween(a: Point3[], b: Point3[], aspect: number): number {
  // similarityScale maps its second argument (x, y) onto aspect-corrected first-argument points.
  const aFh = a.map((p) => ({ x: p.x * aspect, y: p.y, z: 0 }));
  return similarityScale(b, aFh, aspect);
}
