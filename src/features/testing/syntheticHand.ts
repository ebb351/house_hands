// Test helper: a simple kinematic hand that produces TrackedHand landmarks in
// the same conventions as src/tracking (display-space image landmarks, world
// landmarks in metres centred on the hand, camera-oriented, z away from the camera).

import type { Handedness, Point3, TrackedHand } from '../../tracking/types';
import { add, cross, dot, mean, normalize, scale, sub, type Vec3 } from '../vec';

export interface HandPose {
  /** Curl of index, middle, ring, pinky: 0 = straight, 1 = fully curled into a fist. */
  curl?: readonly [number, number, number, number];
  /** 0 = thumb out from the palm, 1 = folded across the palm. */
  thumbFold?: number;
  /** Angle between adjacent fingers in the palm plane, degrees. */
  spreadDeg?: number;
  /** 0..1: moves the thumb tip onto the index tip. */
  pinch?: number;
}

export interface HandView {
  handedness?: Handedness;
  /** In-image rotation, clockwise on screen. */
  rollDeg?: number;
  /** Fingers tilted toward the camera. */
  pitchDeg?: number;
  /** Rotation about the vertical axis; 180 shows the back of the hand. */
  yawDeg?: number;
  distanceM?: number;
  /** Palm position in display units. */
  centerX?: number;
  centerY?: number;
  aspect?: number;
  vFovDeg?: number;
  /** Display mirroring, applied like src/tracking/normalize.ts does. */
  mirrored?: boolean;
  /** Uniform scale of the hand's skeleton (1 = an average adult hand). */
  handScale?: number;
  noise?: { image: number; world: number; rng: () => number };
  score?: number;
}

const DEG = Math.PI / 180;

/** Rodrigues rotation of v about unit axis k by angle a (radians). */
function rotate(v: Vec3, k: Vec3, a: number): Vec3 {
  const c = Math.cos(a);
  const s = Math.sin(a);
  return add(add(scale(v, c), scale(cross(k, v), s)), scale(k, dot(k, v) * (1 - c)));
}

const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
const lerpV = (a: Vec3, b: Vec3, t: number): Vec3 => ({ x: lerp(a.x, b.x, t), y: lerp(a.y, b.y, t), z: lerp(a.z, b.z, t) });
const v = (x: number, y: number, z: number): Vec3 => ({ x, y, z });

const MCP_POS = [v(0.025, -0.085, 0), v(0.004, -0.09, 0), v(-0.016, -0.085, 0), v(-0.034, -0.075, 0)];
const BONES = [
  [0.04, 0.024, 0.02],
  [0.045, 0.028, 0.021],
  [0.041, 0.027, 0.021],
  [0.032, 0.019, 0.019],
];
const FLEX_DEG = [85, 100, 70];
/** Abduction of each finger in units of spreadDeg, positive toward the thumb (+x). */
const SPREAD_UNITS = [1.2, 0.2, -0.8, -1.8];
/** Palm faces the camera (-z) in the canonical pose; fingers flex toward the palm side. */
const PALM_SIDE = v(0, 0, -1);

/** Canonical right hand: palm toward the camera, fingers up (-y), thumb toward +x. Metres. */
export function canonicalRightHand(pose: HandPose = {}): Vec3[] {
  const curl = pose.curl ?? [0, 0, 0, 0];
  const fold = pose.thumbFold ?? 0;
  const spread = pose.spreadDeg ?? 8;
  const pts: Vec3[] = new Array<Vec3>(21);
  pts[0] = v(0, 0, 0);

  const cmc = v(0.02, -0.02, 0);
  const outDirs = [v(0.7, -0.7, 0), v(0.6, -0.8, 0), v(0.6, -0.8, 0)];
  const foldDirs = [v(0.25, -0.85, -0.45), v(-0.7, -0.3, -0.3), v(-0.9, 0.1, -0.1)];
  const thumbLen = [0.04, 0.032, 0.028];
  pts[1] = cmc;
  let p = cmc;
  for (let i = 0; i < 3; i++) {
    p = add(p, scale(normalize(lerpV(outDirs[i]!, foldDirs[i]!, fold)), thumbLen[i]!));
    pts[2 + i] = p;
  }

  for (let f = 0; f < 4; f++) {
    const mcp = MCP_POS[f]!;
    const a = SPREAD_UNITS[f]! * spread * DEG;
    const d0 = v(Math.sin(a), -Math.cos(a), 0);
    const axis = normalize(cross(d0, PALM_SIDE));
    let q = mcp;
    let bend = 0;
    pts[5 + f * 4] = mcp;
    for (let j = 0; j < 3; j++) {
      bend += FLEX_DEG[j]! * curl[f]! * DEG;
      q = add(q, scale(rotate(d0, axis, bend), BONES[f]![j]!));
      pts[6 + f * 4 + j] = q;
    }
  }

  const pinch = pose.pinch ?? 0;
  if (pinch > 0) {
    const target = add(pts[8]!, v(0.004, 0.004, 0));
    pts[4] = lerpV(pts[4]!, target, pinch);
    pts[3] = lerpV(pts[3]!, lerpV(pts[2]!, target, 0.6), pinch);
  }
  return pts;
}

function rotationMatrix(rollDeg: number, pitchDeg: number, yawDeg: number): (p: Vec3) => Vec3 {
  const r = rollDeg * DEG;
  const pi = pitchDeg * DEG;
  const y = yawDeg * DEG;
  return (p) => {
    // yaw about the vertical (y) axis
    const p1 = v(p.x * Math.cos(y) + p.z * Math.sin(y), p.y, -p.x * Math.sin(y) + p.z * Math.cos(y));
    // pitch about x: positive tips the fingers (-y) toward the camera (-z)
    const p2 = v(p1.x, p1.y * Math.cos(pi) - p1.z * Math.sin(pi), p1.y * Math.sin(pi) + p1.z * Math.cos(pi));
    // roll about z: clockwise on screen with y down
    return v(p2.x * Math.cos(r) - p2.y * Math.sin(r), p2.x * Math.sin(r) + p2.y * Math.cos(r), p2.z);
  };
}

/** Builds a TrackedHand as the tracker would report it. */
export function makeHand(pose: HandPose = {}, view: HandView = {}): TrackedHand {
  const handedness = view.handedness ?? 'right';
  const aspect = view.aspect ?? 16 / 9;
  const dist = view.distanceM ?? 0.6;
  const f = 0.5 / Math.tan(((view.vFovDeg ?? 55) * DEG) / 2);
  const rot = rotationMatrix(view.rollDeg ?? 0, view.pitchDeg ?? 0, view.yawDeg ?? 0);
  const k = view.handScale ?? 1;

  let pts = canonicalRightHand(pose).map((p) => scale(p, k));
  if (handedness === 'left') pts = pts.map((p) => v(-p.x, p.y, p.z));
  pts = pts.map(rot);
  const centre = mean([0, 5, 9, 13, 17].map((i) => pts[i]!));
  const world = pts.map((p) => sub(p, centre));

  const cx = view.centerX ?? 0.5;
  const cy = view.centerY ?? 0.5;
  const offset = v(((cx * aspect - aspect / 2) * dist) / f, ((cy - 0.5) * dist) / f, dist);
  let image: Point3[] = world.map((p) => {
    const c = add(p, offset);
    return { x: (aspect / 2 + (f * c.x) / c.z) / aspect, y: 0.5 + (f * c.y) / c.z, z: (f * p.z) / dist / aspect };
  });
  let worldOut: Point3[] = world;

  const noise = view.noise;
  if (noise) {
    const g = () => gaussian(noise.rng);
    image = image.map((p) => ({ x: p.x + g() * noise.image, y: p.y + g() * noise.image, z: p.z }));
    worldOut = worldOut.map((p) => ({ x: p.x + g() * noise.world, y: p.y + g() * noise.world, z: p.z + g() * noise.world }));
  }
  if (view.mirrored) {
    image = image.map((p) => ({ x: 1 - p.x, y: p.y, z: p.z }));
    worldOut = worldOut.map((p) => ({ x: -p.x, y: p.y, z: p.z }));
  }
  return { handedness, score: view.score ?? 0.95, landmarks: image, worldLandmarks: worldOut };
}

/** Deterministic PRNG (mulberry32) for reproducible noise. */
export function seededRng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function gaussian(rng: () => number): number {
  const u = Math.max(rng(), 1e-12);
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * rng());
}

/** Curl values for a chord mask (bit 0 = index ... bit 3 = pinky): up = straight, down = fully curled. */
export function curlForMask(mask: number): [number, number, number, number] {
  return [0, 1, 2, 3].map((i) => ((mask >> i) & 1 ? 0 : 1)) as [number, number, number, number];
}

