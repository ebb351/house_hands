import { describe, expect, it } from 'vitest';
import type { HandFrame, TrackedHand } from '../tracking/types';
import { DEFAULT_FEATURE_CONFIG as CFG, makeFeatureConfig } from './config';
import { FeatureExtractor } from './extractor';
import { sharedSpeed } from './flick';
import { measureHand, worldPalmLength } from './geometry';
import { maskDistances, preparePrototypes, saturateCurl } from './pose';
import { curlForMask, makeHand, seededRng, type HandPose, type HandView } from './testing/syntheticHand';
import type { FeatureFrame, HandFeatures } from './types';
import { wrapDeg } from './vec';

const ASPECT = 16 / 9;
const DT = 1000 / 30;
const F = 0.5 / Math.tan((55 * Math.PI) / 360);

/** Drives an extractor with frames at a fixed rate. */
class Sim {
  readonly fx: FeatureExtractor;
  t = 1000;
  mediaTime = 0;
  mirrored = true;
  readonly frames: FeatureFrame[] = [];

  constructor(cfg = CFG) {
    this.fx = new FeatureExtractor(cfg);
  }

  step(hands: TrackedHand[], dtMs = DT): FeatureFrame {
    this.t += dtMs;
    this.mediaTime += dtMs / 1000;
    const frame: HandFrame = { timestamp: this.t, mediaTime: this.mediaTime, mirrored: this.mirrored, hands };
    const out = this.fx.update(frame, ASPECT);
    this.frames.push(out);
    return out;
  }

  run(n: number, hands: (i: number) => TrackedHand[], dtMs = DT): FeatureFrame[] {
    const out: FeatureFrame[] = [];
    for (let i = 0; i < n; i++) out.push(this.step(hands(i), dtMs));
    return out;
  }
}

/** A hand in a mirrored (selfie) display; centerX and rollDeg are as seen on screen. */
const hand = (pose: HandPose = {}, view: HandView = {}) =>
  makeHand(pose, {
    ...view,
    mirrored: true,
    centerX: 1 - (view.centerX ?? 0.5),
    rollDeg: -(view.rollDeg ?? 0),
  });
const right = (f: FeatureFrame): HandFeatures => {
  const h = f.hands.right;
  if (!h) throw new Error('no right hand');
  return h;
};
/** Display-x change for a lateral movement of `m` metres at distance `d`. */
const dxForMetres = (m: number, d = 0.6) => (m * F) / d / ASPECT;

describe('presence', () => {
  it('appears after a second consecutive detection', () => {
    const sim = new Sim();
    const a = sim.step([hand()]);
    expect(a.hands.right?.present).toBe(false);
    expect(a.hands.right?.detected).toBe(true);
    const b = sim.step([hand()]);
    expect(right(b).present).toBe(true);
    expect(right(b).presentMs).toBe(0);
  });

  it('a single spurious detection never becomes present', () => {
    const sim = new Sim();
    sim.step([hand()]);
    expect(sim.step([]).hands.right).toBeNull();
  });

  it('holds through a short dropout without resetting state, and drops after holdMs', () => {
    const sim = new Sim();
    sim.run(20, () => [hand({ curl: curlForMask(0b0011) })]);
    const before = right(sim.frames.at(-1)!);
    const held = sim.run(4, () => []); // reappears 167 ms after the last detection
    for (const f of held) {
      const h = right(f);
      expect(h.present).toBe(true);
      expect(h.detected).toBe(false);
      expect(h.x).toBe(before.x);
      expect(h.pose.stableMask).toBe(0b0011);
      expect(h.velocity.speed).toBe(0);
    }
    expect(right(held.at(-1)!).lostMs).toBeCloseTo(4 * DT, 6);
    const back = right(sim.step([hand({ curl: curlForMask(0b0011) })]));
    expect(back.detected).toBe(true);
    expect(back.presentMs).toBeGreaterThan(before.presentMs);

    sim.run(6, () => []); // 200 ms > holdMs
    expect(sim.frames.at(-1)!.hands.right).toBeNull();
    const again = sim.step([hand()]);
    expect(again.hands.right?.present).toBe(false);
  });

  it('keeps filter state across a dropout (no jump back to the raw value)', () => {
    const sim = new Sim();
    sim.run(30, () => [hand({}, { centerX: 0.5 })]);
    sim.run(3, () => []);
    // Reappears slightly moved: the smoothed x continues from its old value instead of snapping.
    const f = right(sim.step([hand({}, { centerX: 0.52 })]));
    expect(f.x).toBeGreaterThan(0.5);
    expect(f.x).toBeLessThan(0.52 - 0.002);
  });
});

describe('fingers and pose through the extractor', () => {
  it('a finger change registers within 100 ms at 30 fps, with noise', () => {
    const rng = seededRng(5);
    const noise = { image: 0.0015, world: 0.0015, rng };
    const sim = new Sim();
    sim.run(30, () => [hand({ curl: curlForMask(0b1111) }, { noise })]);
    expect(right(sim.frames.at(-1)!).fingers.index.up).toBe(true);
    const after = sim.run(6, () => [hand({ curl: curlForMask(0b1110) }, { noise })]);
    const idx = after.findIndex((f) => !right(f).fingers.index.up);
    expect(idx).toBeGreaterThanOrEqual(0);
    expect((idx + 1) * DT).toBeLessThanOrEqual(100);
    // and back up again
    sim.run(10, () => [hand({ curl: curlForMask(0b1110) }, { noise })]);
    const up = sim.run(6, () => [hand({ curl: curlForMask(0b1111) }, { noise })]);
    const upIdx = up.findIndex((f) => right(f).fingers.index.up);
    expect((upIdx + 1) * DT).toBeLessThanOrEqual(100);
  });

  it('all 16 chord poses are reported as distinct stable masks', () => {
    const sim = new Sim();
    for (let mask = 0; mask < 16; mask++) {
      const frames = sim.run(10, () => [hand({ curl: curlForMask(mask), thumbFold: 1 }, { rollDeg: 20 })]);
      const h = right(frames.at(-1)!);
      expect(h.pose.stableMask, `mask ${mask}`).toBe(mask);
      expect(h.pose.stableCount).toBe([0, 1, 2, 3].filter((i) => (mask >> i) & 1).length);
      expect(h.fingers.thumb.up).toBe(false);
    }
  });

  it('does not flicker when the pose sits halfway between two prototypes, with tracking noise', () => {
    // Index curl where open (IMRP) and index-down (.MRP) are about equally near.
    const curl = [0.3, 0, 0, 0] as const;
    const still = measureHand(hand({ curl }), { aspect: ASPECT, mirrored: true, handedness: 'right' }, CFG);
    const d = maskDistances(still.curlDeg.map((c) => saturateCurl(c, CFG.pose)), preparePrototypes(CFG.pose), CFG.pose.commonModeWeight);
    expect(Math.abs(d[0b1111]! - d[0b1110]!)).toBeLessThan(0.05);
    expect(Math.min(...d.filter((_, m) => m !== 0b1111 && m !== 0b1110))).toBeGreaterThan(d[0b1111]! + 0.1);

    // 1 mm of landmark noise gives 4-8 degrees of curl noise per frame, 2-4x what the
    // owner's capture shows in a held pose (about 2 degrees).
    const rng = seededRng(9);
    const sim = new Sim();
    const frames = sim.run(300, () => [hand({ curl }, { noise: { image: 0.001, world: 0.001, rng } })]);
    const masks = frames.map((f) => right(f).pose.stableMask);
    expect(new Set(masks).size).toBeLessThanOrEqual(2);
    let flips = 0;
    for (let i = 1; i < frames.length; i++) {
      if (right(frames[i]!).fingers.index.up !== right(frames[i - 1]!).fingers.index.up) flips++;
    }
    expect(flips).toBeLessThanOrEqual(1);
  });

  it('passing through an intermediate pose for two frames does not change the stable pose', () => {
    const sim = new Sim();
    sim.run(15, () => [hand({ curl: curlForMask(0b0011) })]);
    // Ring comes up two frames before index goes down: instantaneous mask passes through 0b0111.
    const frames = [
      ...sim.run(2, () => [hand({ curl: curlForMask(0b0111) })]),
      ...sim.run(15, () => [hand({ curl: curlForMask(0b0110) })]),
    ];
    const stable = frames.map((f) => right(f).pose.stableMask);
    expect(stable).not.toContain(0b0111);
    expect(stable.at(-1)).toBe(0b0110);
    const changedAt = stable.indexOf(0b0110);
    expect(changedAt * DT).toBeLessThanOrEqual(200);
  });

  it('pinch turns on and off with hysteresis', () => {
    // Index half curled (about 106 degrees), as in a real pinch.
    const curl = [0.5, 1, 1, 1] as const;
    const sim = new Sim();
    sim.run(10, () => [hand({ curl, pinch: 0 })]);
    expect(right(sim.frames.at(-1)!).pinch.active).toBe(false);
    sim.run(6, () => [hand({ curl, pinch: 1 })]);
    const on = right(sim.frames.at(-1)!);
    expect(on.pinch.active).toBe(true);
    expect(on.pinch.amount).toBeGreaterThan(0.8);
    expect(on.pinch.distance).toBeLessThan(CFG.pinch.onRatio);
    expect(on.pinch.distance3d).toBeGreaterThan(0);
    sim.run(10, () => [hand({ curl, pinch: 0 })]);
    expect(right(sim.frames.at(-1)!).pinch.active).toBe(false);
  });

  it('tips together do not count as a pinch with the index straight or fully curled', () => {
    for (const index of [0, 1]) {
      const sim = new Sim();
      const frames = sim.run(15, () => [hand({ curl: [index, 1, 1, 1], pinch: 1 })]);
      expect(right(frames.at(-1)!).pinch.distance, `index curl ${index}`).toBeLessThan(CFG.pinch.onRatio);
      expect(frames.some((f) => right(f).pinch.active), `index curl ${index}`).toBe(false);
    }
  });
});

describe('continuous features through the extractor', () => {
  it('roll is continuous through +-180', () => {
    const sim = new Sim();
    const frames = sim.run(60, (i) => [hand({}, { rollDeg: 150 + i * 2 })]);
    let prev = right(frames[0]!).rollDeg;
    for (const f of frames.slice(1)) {
      const r = right(f).rollDeg;
      expect(Math.abs(wrapDeg(r - prev))).toBeLessThan(6);
      prev = r;
    }
    // 60 frames of 2 degrees: ended near 150 + 118 = 268 = -92 (plus the hand's own small offset).
    expect(Math.abs(wrapDeg(prev + 92))).toBeLessThan(15);
  });

  it('depth stays put while the hand rotates and curls', () => {
    const sim = new Sim();
    const frames = sim.run(90, (i) => [
      hand({ curl: [i % 30 < 15 ? 1 : 0, 0.5, 0, 1], thumbFold: (i % 20) / 20 }, { rollDeg: i * 4, distanceM: 0.7 }),
    ]);
    const d = frames.slice(5).map((f) => right(f).depth.distanceM);
    expect(Math.max(...d) / Math.min(...d)).toBeLessThan(1.06);
  });

  it('depth responds to real distance changes in the right direction', () => {
    const sim = new Sim();
    sim.run(20, () => [hand({}, { distanceM: 0.4 })]);
    const near = right(sim.frames.at(-1)!).depth;
    sim.run(30, () => [hand({}, { distanceM: 0.8 })]);
    const far = right(sim.frames.at(-1)!).depth;
    expect(far.distanceM / near.distanceM).toBeCloseTo(2, 1);
    expect(far.depth).toBeGreaterThan(near.depth);
  });

  it('default depth spans 0.15 m to 0.60 m, linear in metres', () => {
    expect(CFG.depth.nearM).toBe(0.15);
    expect(CFG.depth.farM).toBe(0.6);
    // Match the assumed palm length to the synthetic hand so distanceM is the true distance.
    const palmLen = worldPalmLength(makeHand().worldLandmarks);
    const cfg = makeFeatureConfig({ depth: { palmLengthM: palmLen } });
    const depthAt = (d: number) => {
      const sim = new Sim(cfg);
      sim.run(20, () => [hand({}, { distanceM: d })]);
      return right(sim.frames.at(-1)!).depth.depth;
    };
    expect(depthAt(0.12)).toBe(0);
    expect(depthAt(0.15)).toBeCloseTo(0, 1);
    // The owner's hands sat at 0.21-0.25 m in the capture: well inside the range.
    expect(depthAt(0.23)).toBeCloseTo(0.178, 1);
    expect(depthAt(0.375)).toBeCloseTo(0.5, 1);
    expect(depthAt(0.6)).toBeCloseTo(1, 1);
    expect(depthAt(0.9)).toBe(1);
  });

  it('velocity is frame-rate independent', () => {
    const speedFh = 1.0; // fh per second, to the right
    const measure = (dtMs: number) => {
      const sim = new Sim();
      const n = Math.round(400 / dtMs);
      const frames = sim.run(n, (i) => [hand({}, { centerX: 0.3 + (speedFh * (i * dtMs)) / 1000 / ASPECT })], dtMs);
      return right(frames.at(-1)!);
    };
    const h30 = measure(1000 / 30);
    const h60 = measure(1000 / 60);
    expect(h30.velocity.x).toBeCloseTo(speedFh, 1);
    expect(h60.velocity.x).toBeCloseTo(speedFh, 1);
    expect(Math.abs(h30.velocity.y)).toBeLessThan(0.05);
    expect(h30.velocity.speedNorm).toBeCloseTo(h30.velocity.speed / h30.depth.size, 6);
  });

  it('two-hand distance only when both are present', () => {
    const sim = new Sim();
    const one = sim.run(3, () => [hand({}, { centerX: 0.7 })]);
    expect(one.at(-1)!.handDistance).toBeNull();
    const two = sim.run(10, () => [
      hand({}, { centerX: 0.7 }),
      hand({}, { handedness: 'left', centerX: 0.3 }),
    ]);
    const d = two.at(-1)!.handDistance!;
    expect(d).toBeCloseTo(0.4 * ASPECT, 1);
  });

  it('produces plain JSON-serialisable frames', () => {
    const sim = new Sim();
    sim.run(10, () => [hand({}, { centerX: 0.7 }), hand({}, { handedness: 'left', centerX: 0.3 })]);
    const f = sim.frames.at(-1)!;
    expect(JSON.parse(JSON.stringify(f))).toEqual(f);
  });
});

describe('flicks', () => {
  /** Smooth bell-shaped lateral movement of `metres` over `durMs`, starting at frame `start`. */
  function flickPath(i: number, start: number, metres: number, durMs: number, x0 = 0.5): number {
    const t = (i - start) * DT;
    const u = Math.min(Math.max(t / durMs, 0), 1);
    const s = u - Math.sin(2 * Math.PI * u) / (2 * Math.PI); // 0..1, zero speed at both ends
    return x0 + dxForMetres(metres * s);
  }

  it('fires exactly once for a fast short movement, with direction and strength', () => {
    const sim = new Sim();
    // 0.25 m in 200 ms: peak about 2.5 m/s.
    const frames = sim.run(40, (i) => [hand({}, { centerX: flickPath(i, 15, 0.25, 200) })]);
    const flicks = frames.flatMap((f) => f.flicks);
    expect(flicks).toHaveLength(1);
    const ev = flicks[0]!;
    expect(ev.slot).toBe('right');
    expect(ev.direction).toBe('right');
    expect(ev.angleDeg).toBeCloseTo(90, -1);
    expect(ev.strength).toBeGreaterThan(0);
    expect(ev.strength).toBeLessThanOrEqual(1);
    // Fires shortly after the peak (mid-movement at frame 15 + 3).
    const firedAt = frames.findIndex((f) => f.flicks.length > 0);
    expect(firedAt).toBeGreaterThanOrEqual(17);
    expect(firedAt).toBeLessThanOrEqual(21);
    expect(frames.at(-1)!.lastFlick.right).toEqual(ev);
  });

  it('fires once per movement for two separate flicks, in their directions', () => {
    const sim = new Sim();
    const frames = sim.run(60, (i) => {
      const x = i < 30 ? flickPath(i, 10, 0.25, 200) : flickPath(i, 35, -0.25, 200, flickPath(29, 10, 0.25, 200));
      return [hand({}, { centerX: x })];
    });
    const dirs = frames.flatMap((f) => f.flicks.map((e) => e.direction));
    expect(dirs).toEqual(['right', 'left']);
  });

  it('a slow movement does not fire', () => {
    const sim = new Sim();
    // 0.25 m in 1.2 s: peak about 0.42 m/s, a flick measure of about 4.8 (onSpeed 6).
    const frames = sim.run(60, (i) => [hand({}, { centerX: flickPath(i, 10, 0.25, 1200) })]);
    expect(frames.flatMap((f) => f.flicks)).toHaveLength(0);
  });

  it('jitter does not fire', () => {
    const rng = seededRng(21);
    const sim = new Sim();
    const frames = sim.run(600, () => [hand({}, { noise: { image: 0.003, world: 0.002, rng } })]);
    expect(frames.flatMap((f) => f.flicks)).toHaveLength(0);
    const maxSpeed = Math.max(...frames.slice(10).map((f) => right(f).velocity.speedNorm));
    expect(maxSpeed).toBeLessThan(CFG.flick.offSpeed);
  });

  it('a hand that appears while moving fast does not fire', () => {
    const sim = new Sim();
    const frames = sim.run(20, (i) => [hand({}, { centerX: flickPath(i + 3, 0, 0.25, 200) })]);
    expect(frames.flatMap((f) => f.flicks)).toHaveLength(0);
  });

  it('a tracking teleport does not fire and resets the filters', () => {
    const sim = new Sim();
    sim.run(20, () => [hand({}, { centerX: 0.3 })]);
    const frames = sim.run(20, () => [hand({}, { centerX: 0.75 })]);
    expect(frames.flatMap((f) => f.flicks)).toHaveLength(0);
    // Filters restarted at the new position: no slow swing across the screen.
    expect(right(frames[0]!).x).toBeCloseTo(0.75, 2);
    expect(right(frames[0]!).present).toBe(true);
  });

  it('a video loop resets state and does not fire', () => {
    const sim = new Sim();
    sim.run(20, () => [hand({}, { centerX: 0.3 })]);
    sim.mediaTime = 0; // looped
    const frames = sim.run(20, () => [hand({}, { centerX: 0.7 })]);
    expect(frames[0]!.reset).toBe('loop');
    expect(frames[0]!.hands.right?.present).toBe(false);
    expect(frames.flatMap((f) => f.flicks)).toHaveLength(0);
    expect(frames.slice(1).every((f) => f.reset === null)).toBe(true);
  });

  it('respects the refractory period', () => {
    const cfg = makeFeatureConfig({ flick: { refractoryMs: 2000 } });
    const sim = new Sim(cfg);
    const frames = sim.run(60, (i) => {
      const x = i < 30 ? flickPath(i, 10, 0.25, 200) : flickPath(i, 35, -0.25, 200, flickPath(29, 10, 0.25, 200));
      return [hand({}, { centerX: x })];
    });
    expect(frames.flatMap((f) => f.flicks)).toHaveLength(1);
  });
});

describe('discontinuities', () => {
  it('a long frame gap resets', () => {
    const sim = new Sim();
    sim.run(10, () => [hand()]);
    const f = sim.step([hand()], 600);
    expect(f.reset).toBe('gap');
    expect(f.hands.right?.present).toBe(false);
  });

  it('toggling the mirror resets', () => {
    const sim = new Sim();
    sim.run(10, () => [hand()]);
    sim.mirrored = false;
    expect(sim.step([makeHand()]).reset).toBe('mirror');
  });

  it('reset() is reported on the next frame', () => {
    const sim = new Sim();
    sim.run(10, () => [hand()]);
    sim.fx.reset();
    const f = sim.step([hand()]);
    expect(f.reset).toBe('manual');
    expect(f.hands.right?.present).toBe(false);
  });
});

describe('slots through the extractor', () => {
  it('a two-frame handedness flip keeps the slot and its state', () => {
    const sim = new Sim();
    sim.run(20, () => [hand({ curl: curlForMask(0b0001) })]);
    const before = right(sim.frames.at(-1)!);
    const flipped = sim.run(2, () => [{ ...hand({ curl: curlForMask(0b0001) }), handedness: 'left' as const }]);
    for (const f of flipped) {
      expect(f.hands.left).toBeNull();
      expect(right(f).presentMs).toBeGreaterThan(before.presentMs);
      expect(right(f).pose.stableMask).toBe(0b0001);
    }
    // Facing uses the smoothed label, so it does not flip with it.
    expect(right(flipped.at(-1)!).facing).toBeGreaterThan(0.5);
  });

  it('two hands with the same label get both slots and keep them', () => {
    const sim = new Sim();
    const frames = sim.run(30, () => [
      hand({}, { centerX: 0.75 }),
      { ...hand({}, { handedness: 'left', centerX: 0.25 }), handedness: 'right' as const },
    ]);
    const last = frames.at(-1)!;
    expect(last.hands.left?.present).toBe(true);
    expect(last.hands.right?.present).toBe(true);
    expect(last.hands.left!.x).toBeLessThan(0.5);
    expect(last.hands.right!.x).toBeGreaterThan(0.5);
  });

  it('a hand persistently in the wrong slot moves to the free one', () => {
    const sim = new Sim();
    // Starts with a wrong label, then the classifier settles on 'left'.
    sim.run(5, () => [{ ...hand({}, { handedness: 'left', centerX: 0.3 }), handedness: 'right' as const }]);
    expect(sim.frames.at(-1)!.hands.right?.present).toBe(true);
    const frames = sim.run(25, () => [hand({}, { handedness: 'left', centerX: 0.3 })]);
    const movedAt = frames.findIndex((f) => f.hands.left !== null);
    expect(movedAt * DT).toBeGreaterThanOrEqual(CFG.slots.correctionMs - DT);
    expect(movedAt * DT).toBeLessThanOrEqual(CFG.slots.correctionMs + 2 * DT);
    const moved = frames[movedAt]!;
    expect(moved.hands.right).toBeNull();
    expect(moved.hands.left!.present).toBe(true);
    expect(moved.hands.left!.presentMs).toBeGreaterThan(CFG.slots.correctionMs);
  });

  it('one hand reported twice by the tracker fills only one slot', () => {
    const sim = new Sim();
    const frames = sim.run(10, () => [hand({}, { centerX: 0.7 }), { ...hand({}, { centerX: 0.705 }), score: 0.6 }]);
    const last = frames.at(-1)!;
    expect(last.hands.right?.present).toBe(true);
    expect(last.hands.left).toBeNull();
  });

  it('a wrongly placed hand does not move while the other slot is occupied', () => {
    const sim = new Sim();
    const frames = sim.run(40, () => [hand({}, { centerX: 0.75 }), hand({}, { centerX: 0.25 })]);
    const last = frames.at(-1)!;
    expect(last.hands.left?.x).toBeLessThan(0.5);
    expect(last.hands.right?.x).toBeGreaterThan(0.5);
  });
});

describe('flick threshold', () => {
  // The owner's real flicks are gentle (palm 0.4-1 m/s, partly wrist rotation), so the
  // threshold sits at about 0.55 m/s of stiff-wristed palm travel. Normal playing movement
  // in the capture peaked at a flick measure of 2.5 (about 0.2 m/s).
  const reposition = (durMs: number) => {
    const sim = new Sim();
    return sim.run(Math.round(durMs / DT) + 30, (i) => {
      const u = Math.min(Math.max(((i - 10) * DT) / durMs, 0), 1);
      return [hand({}, { centerX: 0.5 + dxForMetres(0.25 * (u - Math.sin(2 * Math.PI * u) / (2 * Math.PI))) })];
    });
  };

  it('a smooth reposition at playing speed (0.25 m in 1.5 s, peak 0.33 m/s) is not a flick', () => {
    const frames = reposition(1500);
    expect(frames.flatMap((f) => f.flicks)).toHaveLength(0);
    expect(Math.max(...frames.map((f) => right(f).velocity.flickSpeed))).toBeLessThan(CFG.flick.onSpeed * 0.75);
  });

  it('a brisk 1.25 m/s reposition (0.25 m in 400 ms) counts as a flick: the known cost of the low threshold', () => {
    expect(reposition(400).flatMap((f) => f.flicks)).toHaveLength(1);
  });
});

describe('wrist flicks', () => {
  /** Out-and-back bump 0 -> 1 -> 0 over `durMs`, starting `startMs` into the run. */
  const bump = (tMs: number, startMs: number, durMs: number) => {
    const u = (tMs - startMs) / durMs;
    return u >= 0 && u <= 1 ? (1 - Math.cos(2 * Math.PI * u)) / 2 : 0;
  };

  for (const fps of [30, 60]) {
    const dt = 1000 / fps;
    const n = Math.round(1333 / dt);

    it(`a quick out-and-back wrist snap fires once, from the knuckles moving relative to the wrist (${fps} fps)`, () => {
      // Roll out by 40 degrees and back in 250 ms, palm centre fixed.
      const sim = new Sim();
      const frames = sim.run(n, (i) => [hand({}, { rollDeg: 40 * bump(i * dt, 500, 250) })], dt);
      expect(frames.flatMap((f) => f.flicks)).toHaveLength(1);
      const peak = frames.reduce((m, f) => (right(f).velocity.flickSpeed > right(m).velocity.flickSpeed ? f : m));
      expect(right(peak).velocity.knuckleSpeed).toBeGreaterThan(right(peak).velocity.speedNorm);
      // Spread over several frames, so the movement is sustained well above the gate
      // (6.9 palm lengths/s at both frame rates).
      const sustained = Math.max(...frames.map((f) => right(f).velocity.sustainedSpeed));
      expect(sustained).toBeGreaterThan(CFG.flick.minSustainedSpeed * 1.5);
      expect(sustained).toBeCloseTo(6.9, 1);
    });

    it(`an out-and-back swipe fires once, not again on the return stroke (${fps} fps)`, () => {
      const sim = new Sim();
      const frames = sim.run(n, (i) => [hand({}, { centerX: 0.5 + dxForMetres(0.12 * bump(i * dt, 333, 300)) })], dt);
      const flicks = frames.flatMap((f) => f.flicks);
      expect(flicks).toHaveLength(1);
      expect(flicks[0]!.direction).toBe('right');
    });
  }

  it('a slow tilt back and forth does not fire', () => {
    const sim = new Sim();
    const frames = sim.run(120, (i) => [hand({}, { rollDeg: 20 * Math.sin((2 * Math.PI * i * DT) / 1000) })]);
    expect(frames.flatMap((f) => f.flicks)).toHaveLength(0);
  });
});

describe('flicks: one-frame jumps of the landmarks do not fire', () => {
  // A hard video cut (the same photo rotated or rescaled in place) or a one-frame
  // tracker glitch moves the knuckles relative to the wrist in a single frame. The
  // palm stays put, so it is no teleport, and the 6 Hz low-pass smears the jump
  // into a peak like a real flick's. Only the sustained-motion gate stops it.
  const ungated = makeFeatureConfig({ flick: { minSustainedSpeed: 0 } });

  /**
   * One second still with `before`, then `after` from the next frame on (or for
   * that frame only, when `once`), then still for another second.
   */
  function cut(fps: number, before: HandView, after: HandView, opts: { once?: boolean; noise?: boolean; cfg?: typeof CFG } = {}) {
    const dt = 1000 / fps;
    const n = Math.round(1000 / dt);
    const rng = seededRng(fps * 7 + 3);
    const noise = opts.noise ? { image: 0.001, world: 0.001, rng } : undefined;
    const sim = new Sim(opts.cfg);
    return sim.run(2 * n, (i) => [hand({ curl: curlForMask(0b0011) }, { ...(i === n || (!opts.once && i > n) ? after : before), noise })], dt);
  }
  const flicks = (frames: FeatureFrame[]) => frames.flatMap((f) => f.flicks);
  const peak = (frames: FeatureFrame[]) => Math.max(...frames.map((f) => right(f).velocity.flickSpeed));

  const cases: Array<[string, HandView, HandView, boolean]> = [
    ['rotates by 30 degrees in one frame', { rollDeg: 0 }, { rollDeg: 30 }, false],
    ['rotates by -30 degrees in one frame', { rollDeg: 0 }, { rollDeg: -30 }, false],
    ['rotates by 90 degrees in one frame', { rollDeg: 0 }, { rollDeg: 90 }, false],
    ['halves its apparent size in one frame', { distanceM: 0.4 }, { distanceM: 0.8 }, false],
    ['doubles its apparent size in one frame', { distanceM: 0.8 }, { distanceM: 0.4 }, false],
    ['is rotated by 30 degrees for one frame (glitch), then back', { rollDeg: 0 }, { rollDeg: 30 }, true],
    ['is rotated by 90 degrees for one frame (glitch), then back', { rollDeg: 0 }, { rollDeg: 90 }, true],
    ['is shown at half size for one frame (glitch), then back', { distanceM: 0.4 }, { distanceM: 0.8 }, true],
  ];

  for (const fps of [30, 60]) {
    for (const [name, before, after, once] of cases) {
      it(`a still hand that ${name} fires no flick (${fps} fps)`, () => {
        for (const noise of [false, true]) {
          const frames = cut(fps, before, after, { once, noise });
          expect(flicks(frames), `noise ${noise}`).toHaveLength(0);
          // The hand stays tracked throughout (no teleport reset) ...
          expect(frames.slice(5).every((f) => f.reset === null && f.hands.right?.present === true)).toBe(true);
          // ... and the filtered measure is fooled: without the gate the jump would fire.
          expect(peak(frames), `noise ${noise}`).toBeGreaterThan(CFG.flick.onSpeed);
          expect(flicks(cut(fps, before, after, { once, noise, cfg: ungated })).length, `noise ${noise}`).toBeGreaterThan(0);
        }
      });
    }
  }

  it('sharedSpeed: the speed for steady motion, 0 for a reversal, the smaller speed beside a jump', () => {
    expect(sharedSpeed({ x: 3, y: 4 }, { x: 3, y: 4 })).toBeCloseTo(5, 9);
    expect(sharedSpeed({ x: 3, y: 4 }, { x: -3, y: -4 })).toBe(0);
    expect(sharedSpeed({ x: 1, y: 0 }, { x: 0, y: 1 })).toBeCloseTo(0, 9);
    expect(sharedSpeed({ x: 0.5, y: 0 }, { x: 40, y: 0 })).toBeCloseTo(0.5, 9);
    expect(sharedSpeed({ x: 0, y: 0 }, { x: 40, y: 0 })).toBe(0);
  });

  it('a real movement sustains about its own speed; a one-frame jump sustains nothing', () => {
    const sim = new Sim();
    // Steady 1 fh/s to the right: sustainedSpeed = speedNorm once the filter has settled.
    const frames = sim.run(30, (i) => [hand({}, { centerX: 0.3 + (i * DT) / 1000 / ASPECT })]);
    const v = right(frames.at(-1)!).velocity;
    expect(v.sustainedSpeed).toBeCloseTo(v.speedNorm, 1);
    const jump = cut(30, { rollDeg: 0 }, { rollDeg: 30 });
    expect(Math.max(...jump.map((f) => right(f).velocity.sustainedSpeed))).toBeLessThan(0.01);
  });
});
