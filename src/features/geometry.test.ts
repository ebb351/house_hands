import { describe, expect, it } from 'vitest';
import { DEFAULT_FEATURE_CONFIG as CFG, makeFeatureConfig } from './config';
import {
  distanceFromSize,
  fingerCurlDeg,
  fingerCurlParts,
  imagePinchTipDistance,
  imageThumbToIndexDistance,
  knuckleOffset,
  measureHand,
  openness,
  pinchTipDistance,
  thumbToIndexDistance,
  worldPalmLength,
  type HandMeasures,
} from './geometry';
import { classifyCurls } from './pose';
import { curlForMask, makeHand, seededRng, type HandPose, type HandView } from './testing/syntheticHand';
import { pointSegmentDistance, wrapDeg } from './vec';

const ASPECT = 16 / 9;

function measure(pose: HandPose, view: HandView = {}, cfg = CFG): HandMeasures {
  const hand = makeHand(pose, view);
  return measureHand(hand, { aspect: view.aspect ?? ASPECT, mirrored: !!view.mirrored, handedness: hand.handedness }, cfg);
}

/** Up/down by the midpoint of the hysteresis band (what a fresh trigger decides on its first sample). */
function upStates(m: HandMeasures): boolean[] {
  const mid = (CFG.fingers.upThreshold + CFG.fingers.downThreshold) / 2;
  return m.extension.map((e) => e >= mid);
}

function maskOf(m: HandMeasures): number {
  const up = upStates(m);
  return (up[1] ? 1 : 0) | (up[2] ? 2 : 0) | (up[3] ? 4 : 0) | (up[4] ? 8 : 0);
}

const VIEWS: Array<[string, HandView]> = [
  ['plain', {}],
  ['roll +40', { rollDeg: 40 }],
  ['roll -120', { rollDeg: -120 }],
  ['roll 180', { rollDeg: 180 }],
  ['far 1.2 m', { distanceM: 1.2 }],
  ['near 0.35 m, corner', { distanceM: 0.35, centerX: 0.2, centerY: 0.75 }],
  ['mirrored', { mirrored: true }],
  ['left hand', { handedness: 'left' }],
  ['left hand mirrored, rolled', { handedness: 'left', mirrored: true, rollDeg: -60 }],
  ['tilted toward camera 35', { pitchDeg: 35 }],
  ['tilted away 30', { pitchDeg: -30 }],
  ['back of hand', { yawDeg: 180 }],
  ['yawed 40', { yawDeg: 40 }],
  ['small hand', { handScale: 0.8 }],
  ['square video', { aspect: 1 }],
];

describe('chord poses (synthetic)', () => {
  it('all 16 masks are distinguished, in every view', () => {
    for (const [name, view] of VIEWS) {
      for (let mask = 0; mask < 16; mask++) {
        const m = measure({ curl: curlForMask(mask), thumbFold: 1 }, view);
        expect(maskOf(m), `${name} mask ${mask}`).toBe(mask);
        // Every finger is clearly on its side of the band, not just of the midpoint.
        for (let f = 1; f <= 4; f++) {
          const e = m.extension[f]!;
          if ((mask >> (f - 1)) & 1) expect(e, `${name} mask ${mask} finger ${f}`).toBeGreaterThan(CFG.fingers.upThreshold);
          else expect(e, `${name} mask ${mask} finger ${f}`).toBeLessThan(CFG.fingers.downThreshold);
        }
      }
    }
  });

  it('all 16 masks are classified by the owner-calibrated prototypes, in every view', () => {
    // The synthetic hand's fingers are straight (0 degrees) or fully curled (about 210),
    // the owner's prototypes have "down" fingers at 92-215 and "up" ones at 15-73.
    let smallest = Infinity;
    for (const [name, view] of VIEWS) {
      for (let mask = 0; mask < 16; mask++) {
        const c = classifyCurls(measure({ curl: curlForMask(mask), thumbFold: 1 }, view).curlDeg, CFG.pose);
        expect(c.mask, `${name} mask ${mask}`).toBe(mask);
        smallest = Math.min(smallest, c.margin);
      }
    }
    // Smallest (0.17): index + ring, whose owner prototype has the index at 73 and the middle at 104 degrees.
    expect(smallest).toBeGreaterThan(CFG.pose.switchMargin);
  });

  it('thumb out vs folded across the palm, in every view', () => {
    for (const [name, view] of VIEWS) {
      expect(measure({ thumbFold: 0 }, view).extension[0], name).toBeGreaterThan(CFG.fingers.upThreshold);
      expect(measure({ thumbFold: 1 }, view).extension[0], name).toBeLessThan(CFG.fingers.downThreshold);
      // Thumbs-up: fist with the thumb out.
      expect(measure({ curl: [1, 1, 1, 1], thumbFold: 0 }, view).extension[0], name).toBeGreaterThan(CFG.fingers.upThreshold);
    }
  });

  it('a half-curled finger lands between the thresholds', () => {
    const e = measure({ curl: [0.5, 0, 0, 0] }).extension[1];
    expect(e).toBeGreaterThan(0.2);
    expect(e).toBeLessThan(0.8);
  });
});

describe('invariance (synthetic)', () => {
  const pose: HandPose = { curl: [0.2, 0.6, 0.9, 0.4], thumbFold: 0.5, spreadDeg: 10 };
  const ref = measure(pose);

  it('finger extension, pinch, spread do not change with rotation, scale, translation or mirroring', () => {
    const views = VIEWS.filter(([n]) => !n.includes('tilted') && !n.includes('back') && !n.includes('yawed'));
    for (const [name, view] of views) {
      const m = measure(pose, view);
      m.extension.forEach((e, i) => expect(e, `${name} finger ${i}`).toBeCloseTo(ref.extension[i]!, 6));
      m.curlDeg.forEach((c, i) => expect(c, `${name} curl ${i}`).toBeCloseTo(ref.curlDeg[i]!, 4));
      expect(m.pinchDistance, name).toBeCloseTo(ref.pinchDistance, 6);
      expect(m.spreadDeg, name).toBeCloseTo(ref.spreadDeg, 4);
    }
  });

  it('finger extension also survives tilt toward/away from the camera and showing the back', () => {
    for (const view of [{ pitchDeg: 35 }, { pitchDeg: -30 }, { yawDeg: 180 }, { yawDeg: 40 }, { yawDeg: 70, pitchDeg: 20 }]) {
      const m = measure(pose, view);
      m.extension.forEach((e, i) => expect(e).toBeCloseTo(ref.extension[i]!, 6));
    }
  });

  it('palm centre does not move when fingers curl', () => {
    const open = measure({ curl: [0, 0, 0, 0] });
    const fist = measure({ curl: [1, 1, 1, 1], thumbFold: 1 });
    expect(fist.palmX).toBeCloseTo(open.palmX, 9);
    expect(fist.palmY).toBeCloseTo(open.palmY, 9);
  });

  it('mirroring flips palm x about the centre and negates roll', () => {
    const view = { rollDeg: 25, centerX: 0.3 };
    const a = measure(pose, view);
    const b = measure(pose, { ...view, mirrored: true });
    expect(b.palmX).toBeCloseTo(1 - a.palmX, 9);
    expect(b.palmY).toBeCloseTo(a.palmY, 9);
    expect(b.rollDeg).toBeCloseTo(-a.rollDeg, 6);
  });
});

describe('roll', () => {
  it('follows the in-image rotation (clockwise positive), through +-180', () => {
    const base = measure({}).rollDeg;
    for (let r = -180; r <= 180; r += 15) {
      for (const aspect of [16 / 9, 4 / 3, 1]) {
        const m = measure({}, { rollDeg: r, aspect, centerX: 0.4 });
        expect(Math.abs(wrapDeg(m.rollDeg - base - r)), `roll ${r} aspect ${aspect}`).toBeLessThan(1.5);
      }
    }
  });

  it('is 0 with fingers up and +90 with fingers pointing right on screen', () => {
    expect(Math.abs(measure({}).rollDeg)).toBeLessThan(6);
    expect(measure({}, { rollDeg: 90 }).rollDeg).toBeGreaterThan(84);
  });
});

describe('depth', () => {
  const palmLen = worldPalmLength(makeHand().worldLandmarks);
  const cfg = makeFeatureConfig({ depth: { palmLengthM: palmLen } });

  it('estimates the true distance when the assumed palm length and FOV match', () => {
    for (const d of [0.3, 0.5, 0.8, 1.2]) {
      const m = measure({}, { distanceM: d }, cfg);
      expect(distanceFromSize(m.size, cfg.depth) / d, `distance ${d}`).toBeCloseTo(1, 1);
    }
  });

  it('size halves when the distance doubles', () => {
    const a = measure({}, { distanceM: 0.4 });
    const b = measure({}, { distanceM: 0.8 });
    expect(b.size / a.size).toBeCloseTo(0.5, 2);
  });

  it('does not change with roll, finger curl, mirroring or moderate tilt', () => {
    const ref = measure({}, { distanceM: 0.6 }).size;
    const cases: Array<[HandPose, HandView]> = [
      [{}, { distanceM: 0.6, rollDeg: 90 }],
      [{}, { distanceM: 0.6, rollDeg: -135, aspect: 4 / 3 }],
      [{ curl: [1, 1, 1, 1], thumbFold: 1 }, { distanceM: 0.6 }],
      [{ curl: [0, 1, 1, 0] }, { distanceM: 0.6, rollDeg: 30 }],
      [{}, { distanceM: 0.6, mirrored: true }],
      [{}, { distanceM: 0.6, pitchDeg: 30 }],
      [{}, { distanceM: 0.6, yawDeg: 45 }],
      [{}, { distanceM: 0.6, yawDeg: 180 }],
    ];
    for (const [pose, view] of cases) {
      expect(measure(pose, view).size / ref, JSON.stringify([pose, view])).toBeCloseTo(1, 1);
    }
  });

  it('is robust to landmark noise', () => {
    const rng = seededRng(7);
    const ref = measure({}).size;
    for (let i = 0; i < 50; i++) {
      const m = measure({}, { noise: { image: 0.002, world: 0.002, rng } });
      expect(Math.abs(m.size / ref - 1)).toBeLessThan(0.08);
    }
  });
});

describe('facing and pitch', () => {
  it('palm vs back of hand for both hands, mirrored or not', () => {
    for (const handedness of ['left', 'right'] as const) {
      for (const mirrored of [false, true]) {
        for (const rollDeg of [0, 70, -150]) {
          const view = { handedness, mirrored, rollDeg };
          expect(measure({}, view).facing, JSON.stringify(view)).toBeGreaterThan(0.9);
          expect(measure({}, { ...view, yawDeg: 180 }).facing, JSON.stringify(view)).toBeLessThan(-0.9);
          expect(Math.abs(measure({}, { ...view, yawDeg: 90 }).facing)).toBeLessThan(0.2);
        }
      }
    }
  });

  it('pitch follows tilt toward (+) and away from (-) the camera', () => {
    expect(Math.abs(measure({}).pitchDeg)).toBeLessThan(2);
    expect(measure({}, { pitchDeg: 30 }).pitchDeg).toBeCloseTo(30, 0);
    expect(measure({}, { pitchDeg: -40, mirrored: true, handedness: 'left' }).pitchDeg).toBeCloseTo(-40, 0);
  });
});

describe('pinch, spread, openness', () => {
  it('pinch distance is small when the tips touch and large when apart', () => {
    expect(measure({ pinch: 1 }).pinchDistance).toBeLessThan(CFG.pinch.onRatio);
    expect(measure({ pinch: 0 }).pinchDistance).toBeGreaterThan(CFG.pinch.offRatio);
    expect(measure({ pinch: 1 }, { distanceM: 1.1, rollDeg: 60 }).pinchDistance).toBeLessThan(CFG.pinch.onRatio);
  });

  it('spread grows with finger splay and is independent of curl for straight fingers', () => {
    const together = measure({ spreadDeg: 2 }).spreadDeg;
    const apart = measure({ spreadDeg: 20 }).spreadDeg;
    expect(together).toBeLessThan(CFG.spread.togetherDeg);
    expect(apart).toBeGreaterThan(CFG.spread.splayedDeg - 20);
    expect(measure({ spreadDeg: 20 }, { rollDeg: 77, mirrored: true }).spreadDeg).toBeCloseTo(apart, 4);
  });

  it('openness is ~0 for a fist and ~1 for an open hand', () => {
    const fist = measure({ curl: [1, 1, 1, 1], thumbFold: 1 });
    const open = measure({ curl: [0, 0, 0, 0], thumbFold: 0 });
    expect(openness(fist.extension, CFG.openness.thumbWeight)).toBeLessThan(0.1);
    expect(openness(open.extension, CFG.openness.thumbWeight)).toBeGreaterThan(0.9);
    const half = openness(measure({ curl: [0.5, 0.5, 0.5, 0.5], thumbFold: 0.5 }).extension, CFG.openness.thumbWeight);
    expect(half).toBeGreaterThan(0.25);
    expect(half).toBeLessThan(0.75);
  });
});

describe('analysis measures', () => {
  it('pointSegmentDistance: perpendicular inside the segment, endpoint distance outside', () => {
    const a = { x: 0, y: 0, z: 0 };
    const b = { x: 2, y: 0, z: 0 };
    expect(pointSegmentDistance({ x: 1, y: 1, z: 0 }, a, b)).toBeCloseTo(1, 9);
    expect(pointSegmentDistance({ x: 3, y: 0, z: 1 }, a, b)).toBeCloseTo(Math.SQRT2, 9);
    expect(pointSegmentDistance({ x: -1, y: 0, z: 0 }, a, b)).toBeCloseTo(1, 9);
    expect(pointSegmentDistance({ x: 1, y: 2, z: 0 }, a, a)).toBeCloseTo(Math.sqrt(5), 9);
  });

  it('curl parts add up to the curl the extension uses, and track the bend', () => {
    for (const mask of [0, 5, 15]) {
      const hand = makeHand({ curl: curlForMask(mask) }, { rollDeg: 30 });
      for (const f of [0, 1, 2, 3] as const) {
        const p = fingerCurlParts(hand.worldLandmarks, f);
        const curl = fingerCurlDeg(hand.worldLandmarks, f, CFG.fingers.mcpWeight);
        expect(p.pip + p.dip + CFG.fingers.mcpWeight * p.mcp).toBeCloseTo(curl, 9);
        if ((mask >> f) & 1) {
          expect(p.pip, `mask ${mask} finger ${f}`).toBeLessThan(5);
          expect(p.dip).toBeLessThan(5);
        } else {
          expect(p.pip).toBeGreaterThan(80);
          expect(p.dip).toBeGreaterThan(60);
        }
      }
    }
  });

  it('pinchTipDistance is what measureHand reports as pinchDistance', () => {
    const hand = makeHand({ pinch: 0.5, curl: [0.2, 0, 0, 0] }, { rollDeg: -40 });
    const m = measureHand(hand, { aspect: ASPECT, mirrored: false, handedness: 'right' }, CFG);
    expect(pinchTipDistance(hand.worldLandmarks)).toBe(m.pinchDistance);
  });

  it('thumb-to-index-end is never larger than the tip-to-tip distance', () => {
    for (const pinch of [0, 0.5, 1]) {
      const hand = makeHand({ pinch, curl: [0.3, 1, 1, 1] }, { rollDeg: 20, pitchDeg: 15 });
      const m = measureHand(hand, { aspect: ASPECT, mirrored: false, handedness: 'right' }, CFG);
      expect(thumbToIndexDistance(hand.worldLandmarks)).toBeLessThanOrEqual(pinchTipDistance(hand.worldLandmarks) + 1e-12);
      expect(imageThumbToIndexDistance(hand.landmarks, ASPECT, m.size)).toBeLessThanOrEqual(
        imagePinchTipDistance(hand.landmarks, ASPECT, m.size) + 1e-12,
      );
    }
  });

  it('image pinch distance matches the 3D one for a hand in the image plane, at any distance and roll', () => {
    for (const view of [{}, { distanceM: 0.3 }, { distanceM: 0.9, rollDeg: 70 }, { mirrored: true, centerX: 0.3 }] as HandView[]) {
      for (const pinch of [0, 0.6, 1]) {
        const hand = makeHand({ pinch }, view);
        const m = measureHand(hand, { aspect: ASPECT, mirrored: !!view.mirrored, handedness: 'right' }, CFG);
        const img = imagePinchTipDistance(hand.landmarks, ASPECT, m.size);
        // Perspective makes the image slightly different from the weak-perspective fit; within 10%.
        expect(img / m.pinchDistance, `pinch ${pinch} ${JSON.stringify(view)}`).toBeCloseTo(1, 0);
        expect(Math.abs(img - m.pinchDistance)).toBeLessThan(0.1 * m.pinchDistance + 0.02);
      }
    }
  });

  it('image measures read 0 for a degenerate palm size', () => {
    const hand = makeHand();
    expect(imagePinchTipDistance(hand.landmarks, ASPECT, 0)).toBe(0);
    expect(imageThumbToIndexDistance(hand.landmarks, ASPECT, Number.NaN)).toBe(0);
  });

  it('knuckle offset points from the wrist toward the fingers on screen, about one palm long', () => {
    const up = makeHand();
    const size = measureHand(up, { aspect: ASPECT, mirrored: false, handedness: 'right' }, CFG).size;
    const k = knuckleOffset(up.landmarks, ASPECT);
    expect(k.y).toBeLessThan(0);
    expect(Math.abs(k.x)).toBeLessThan(0.2 * Math.abs(k.y));
    expect(Math.hypot(k.x, k.y) / size).toBeCloseTo(1, 1);
    const right = knuckleOffset(makeHand({}, { rollDeg: 90 }).landmarks, ASPECT);
    expect(right.x).toBeGreaterThan(0);
    expect(Math.abs(right.y)).toBeLessThan(0.2 * right.x);
  });

  it('measureHand carries the 2D pinch distance in fh and the knuckle offset', () => {
    const hand = makeHand({ curl: [0.5, 1, 1, 1], pinch: 0.6 }, { rollDeg: 30, distanceM: 0.4 });
    const m = measureHand(hand, { aspect: ASPECT, mirrored: false, handedness: 'right' }, CFG);
    expect(m.pinchImageFh / m.size).toBeCloseTo(imagePinchTipDistance(hand.landmarks, ASPECT, m.size), 9);
    expect(m.knuckle).toEqual(knuckleOffset(hand.landmarks, ASPECT));
  });
});
