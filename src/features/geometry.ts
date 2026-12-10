// Pure per-frame measurements from one hand's landmarks. No smoothing, no state.
//
// Finger measures use the 3D world landmarks only: joint angles do not change
// with rotation in the image, distance to the camera, mirroring (a reflection
// preserves angles and lengths) or tilt toward the camera. Position, roll, the
// knuckle offset and the pinch use the image landmarks: the model's 3D
// fingertip positions are too uncertain to tell touching from nearly touching.

import type { Handedness, Point3, TrackedHand } from '../tracking/types';
import type { FeatureConfig } from './config';
import {
  angleDeg,
  clamp,
  cross,
  distance,
  dot,
  mean,
  normalize,
  pointSegmentDistance,
  projectOntoPlane,
  ramp,
  sub,
  type Vec3,
} from './vec';

export const LANDMARK_COUNT = 21;
const WRIST = 0;
const THUMB = [1, 2, 3, 4] as const;
/** [MCP, PIP, DIP, TIP] for index, middle, ring, pinky. */
const FINGERS = [
  [5, 6, 7, 8],
  [9, 10, 11, 12],
  [13, 14, 15, 16],
  [17, 18, 19, 20],
] as const;
const INDEX_MCP = 5;
const THUMB_TIP = 4;
const INDEX_TIP = 8;
const PINKY_MCP = 17;
const MCPS = [5, 9, 13, 17] as const;
const PALM_POINTS = [WRIST, ...MCPS] as const;

export interface HandMeasures {
  /** Palm centre (wrist + four MCPs), display units. */
  palmX: number;
  palmY: number;
  rollDeg: number;
  /** Curl per finger (index..pinky) in degrees: PIP + DIP + mcpWeight x MCP flexion. */
  curlDeg: [number, number, number, number];
  /** Thumb tip offset beyond the index MCP along the pinky-to-index axis, palm lengths. */
  thumbOffset: number;
  /** Cosine between the thumb (MCP to tip) and the pinky-to-index axis. */
  thumbDir: number;
  /** Unfiltered extension, thumb..pinky, 0..1. */
  extension: [number, number, number, number, number];
  /** 3D thumb-tip to index-tip distance in palm lengths (debug only). */
  pinchDistance: number;
  /** 2D image thumb-tip to index-tip distance in fh; the extractor divides it by the smoothed palm size. */
  pinchImageFh: number;
  /** Knuckle centroid minus wrist in the image, fh (see knuckleOffset). */
  knuckle: { x: number; y: number };
  /** Sum of the angles between adjacent proximal finger bones in the palm plane, degrees. */
  spreadDeg: number;
  /** Similarity-fit scale, fh per world metre. */
  scale: number;
  /** World wrist-to-knuckle length (mean over the four MCPs), metres. */
  worldPalmLength: number;
  /** Apparent palm length in fh (scale x worldPalmLength). */
  size: number;
  facing: number;
  pitchDeg: number;
}

export interface MeasureOptions {
  /** Video width / height. */
  aspect: number;
  /** Whether x was flipped for display (flips the chirality of the world landmarks). */
  mirrored: boolean;
  /** Physical hand to assume for palm facing. */
  handedness: Handedness;
}

export function isUsableHand(hand: TrackedHand): boolean {
  if (hand.landmarks.length < LANDMARK_COUNT || hand.worldLandmarks.length < LANDMARK_COUNT) return false;
  for (const p of [...hand.landmarks, ...hand.worldLandmarks]) {
    if (!Number.isFinite(p.x) || !Number.isFinite(p.y) || !Number.isFinite(p.z)) return false;
  }
  return true;
}

function at(points: readonly Point3[], i: number): Point3 {
  const p = points[i];
  if (!p) throw new Error(`landmark ${i} missing`);
  return p;
}

/** Palm centre in display units: wrist and MCP joints only, so it does not move when fingers curl. */
export function palmCentre(landmarks: readonly Point3[]): { x: number; y: number } {
  const c = mean(PALM_POINTS.map((i) => at(landmarks, i)));
  return { x: c.x, y: c.y };
}

/**
 * Roll in degrees from the image landmarks, aspect-corrected: direction from the
 * wrist to the mean of the MCPs. 0 = up on screen, positive = clockwise on screen.
 */
export function rollDeg(landmarks: readonly Point3[], aspect: number): number {
  const w = at(landmarks, WRIST);
  const k = mean(MCPS.map((i) => at(landmarks, i)));
  const dx = (k.x - w.x) * aspect;
  const dy = k.y - w.y;
  return (Math.atan2(dx, -dy) * 180) / Math.PI;
}

/**
 * Knuckle centroid (mean of the four MCPs) minus the wrist, aspect-corrected
 * image space in fh. Changes when the hand bends at the wrist even if the palm
 * centre hardly moves, so its rate of change shows wrist flicks.
 */
export function knuckleOffset(landmarks: readonly Point3[], aspect: number): { x: number; y: number } {
  const w = at(landmarks, WRIST);
  const k = mean(MCPS.map((i) => at(landmarks, i)));
  return { x: (k.x - w.x) * aspect, y: k.y - w.y };
}

/** Unit palm normal from world landmarks: cross(index MCP - wrist, pinky MCP - wrist). */
function palmNormal(world: readonly Point3[]): Vec3 {
  const w = at(world, WRIST);
  return normalize(cross(sub(at(world, INDEX_MCP), w), sub(at(world, PINKY_MCP), w)));
}

export function worldPalmLength(world: readonly Point3[]): number {
  const w = at(world, WRIST);
  let sum = 0;
  for (const i of MCPS) sum += distance(at(world, i), w);
  return sum / MCPS.length;
}

export type FingerIndex = 0 | 1 | 2 | 3;

/** Joint flexion angles of one finger in degrees (0 = straight at that joint). */
export interface CurlParts {
  pip: number;
  dip: number;
  /** Proximal bone out of the palm plane (unsigned). */
  mcp: number;
}

/** Flexion at the PIP, DIP and MCP joints of one finger (index..pinky as 0..3). */
export function fingerCurlParts(world: readonly Point3[], finger: FingerIndex): CurlParts {
  const chain = FINGERS[finger];
  const [m, p, d, t] = chain.map((i) => at(world, i)) as [Point3, Point3, Point3, Point3];
  const prox = sub(p, m);
  const pip = angleDeg(prox, sub(d, p));
  const dip = angleDeg(sub(d, p), sub(t, d));
  // MCP flexion as the angle of the proximal bone out of the palm plane. Unsigned so it
  // does not depend on the handedness label; hyperextension at the knuckle is small.
  const n = palmNormal(world);
  const mcp = (Math.asin(clamp(Math.abs(dot(normalize(prox), n)), 0, 1)) * 180) / Math.PI;
  return { pip, dip, mcp };
}

/** Curl in degrees of one finger (index..pinky as 0..3): PIP + DIP + mcpWeight x MCP. */
export function fingerCurlDeg(world: readonly Point3[], finger: FingerIndex, mcpWeight: number): number {
  const c = fingerCurlParts(world, finger);
  return c.pip + c.dip + mcpWeight * c.mcp;
}

/**
 * Thumb measures in the palm's own frame. `offset`: how far the thumb tip lies
 * beyond the index MCP on the side away from the pinky (negative when folded
 * across the palm or fingers), in palm lengths. `dir`: cosine between the thumb
 * (MCP to tip) and the pinky-to-index axis (negative when it points across the palm).
 */
export function thumbMeasures(world: readonly Point3[]): { offset: number; dir: number } {
  const across = normalize(sub(at(world, INDEX_MCP), at(world, PINKY_MCP)));
  const tip = at(world, THUMB_TIP);
  const palmLen = worldPalmLength(world);
  const offset = palmLen > 1e-9 ? dot(sub(tip, at(world, INDEX_MCP)), across) / palmLen : 0;
  const dir = dot(normalize(sub(tip, at(world, THUMB[1]))), across);
  return { offset, dir };
}

/** Sum of angles between adjacent proximal bones (MCP to PIP) projected onto the palm plane. */
export function spreadDeg(world: readonly Point3[]): number {
  const n = palmNormal(world);
  const dirs = FINGERS.map(([m, p]) => projectOntoPlane(sub(at(world, p), at(world, m)), n));
  let sum = 0;
  for (let i = 0; i < 3; i++) sum += angleDeg(dirs[i]!, dirs[i + 1]!);
  return sum;
}

/**
 * Least-squares scale s of the 2D similarity (rotation + uniform scale +
 * translation, no reflection) that maps world (x, y) onto aspect-corrected image
 * points. Both sets are mirrored together, so no reflection is needed. With a
 * weak-perspective camera, s = focal length / distance, in fh per metre; it does
 * not change when the hand rotates or curls, because the world landmarks move with it.
 */
export function similarityScale(image: readonly Point3[], world: readonly Point3[], aspect: number): number {
  const n = Math.min(image.length, world.length);
  if (n < 2) return 0;
  let ax = 0;
  let ay = 0;
  let bx = 0;
  let by = 0;
  for (let i = 0; i < n; i++) {
    ax += at(image, i).x * aspect;
    ay += at(image, i).y;
    bx += at(world, i).x;
    by += at(world, i).y;
  }
  ax /= n;
  ay /= n;
  bx /= n;
  by /= n;
  let sDot = 0;
  let sCross = 0;
  let bb = 0;
  for (let i = 0; i < n; i++) {
    const a = { x: at(image, i).x * aspect - ax, y: at(image, i).y - ay };
    const b = { x: at(world, i).x - bx, y: at(world, i).y - by };
    sDot += a.x * b.x + a.y * b.y;
    sCross += b.x * a.y - b.y * a.x;
    bb += b.x * b.x + b.y * b.y;
  }
  return bb > 1e-12 ? Math.hypot(sDot, sCross) / bb : 0;
}

/** Camera focal length in fh for a vertical field of view. */
export function focalFh(vFovDeg: number): number {
  return 0.5 / Math.tan((vFovDeg * Math.PI) / 360);
}

/** Distance in metres of a palm of `palmLengthM` that appears `sizeFh` long. */
export function distanceFromSize(sizeFh: number, cfg: FeatureConfig['depth']): number {
  return sizeFh > 1e-9 ? (focalFh(cfg.vFovDeg) * cfg.palmLengthM) / sizeFh : cfg.farM;
}

/**
 * Palm facing, -1..1 (+1 = palm toward the camera). World z grows away from the
 * camera. For a right hand in unmirrored coordinates the palm normal as defined
 * here points out of the palm; a left hand or a mirrored display flips chirality.
 */
export function facing(world: readonly Point3[], handedness: Handedness, mirrored: boolean): number {
  const chirality = (handedness === 'right' ? 1 : -1) * (mirrored ? -1 : 1);
  return -palmNormal(world).z * chirality;
}

/** Tilt of the wrist-to-knuckles axis out of the image plane, degrees, positive = fingers toward the camera. */
export function pitchDeg(world: readonly Point3[]): number {
  const axis = normalize(sub(mean(MCPS.map((i) => at(world, i))), at(world, WRIST)));
  return (Math.asin(clamp(-axis.z, -1, 1)) * 180) / Math.PI;
}

export function fingerExtension(curl: number, cfg: FeatureConfig['fingers']): number {
  return ramp(curl, cfg.curledCurlDeg, cfg.straightCurlDeg);
}

export function thumbExtension(offset: number, dir: number, cfg: FeatureConfig['fingers']): number {
  return 0.5 * ramp(offset, cfg.thumbOffsetFolded, cfg.thumbOffsetOut) + 0.5 * ramp(dir, cfg.thumbDirFolded, cfg.thumbDirOut);
}

export function measureHand(hand: TrackedHand, opts: MeasureOptions, cfg: FeatureConfig): HandMeasures {
  const img = hand.landmarks;
  const world = hand.worldLandmarks;
  const palm = palmCentre(img);
  const curl = ([0, 1, 2, 3] as const).map((f) => fingerCurlDeg(world, f, cfg.fingers.mcpWeight)) as HandMeasures['curlDeg'];
  const thumb = thumbMeasures(world);
  const palmLen = worldPalmLength(world);
  const s = similarityScale(img, world, opts.aspect);
  return {
    palmX: palm.x,
    palmY: palm.y,
    rollDeg: rollDeg(img, opts.aspect),
    curlDeg: curl,
    thumbOffset: thumb.offset,
    thumbDir: thumb.dir,
    extension: [
      thumbExtension(thumb.offset, thumb.dir, cfg.fingers),
      ...curl.map((c) => fingerExtension(c, cfg.fingers)),
    ] as HandMeasures['extension'],
    pinchDistance: pinchTipDistance(world),
    pinchImageFh: imagePinchTipDistance(img, opts.aspect, 1),
    knuckle: knuckleOffset(img, opts.aspect),
    spreadDeg: spreadDeg(world),
    scale: s,
    worldPalmLength: palmLen,
    size: s * palmLen,
    facing: facing(world, opts.handedness, opts.mirrored),
    pitchDeg: pitchDeg(world),
  };
}

/** 3D thumb-tip to index-tip distance in palm lengths (PinchState.distance3d). */
export function pinchTipDistance(world: readonly Point3[]): number {
  const palmLen = worldPalmLength(world);
  return palmLen > 1e-9 ? distance(at(world, THUMB_TIP), at(world, INDEX_TIP)) / palmLen : 0;
}

/** 3D distance from the thumb tip to the nearest point on the index finger's last two bones, palm lengths. */
export function thumbToIndexDistance(world: readonly Point3[]): number {
  const palmLen = worldPalmLength(world);
  return palmLen > 1e-9 ? thumbToIndexEnd(world) / palmLen : 0;
}

/** Image points as aspect-corrected 2D positions in fh (z dropped). */
function imageFh(image: readonly Point3[], aspect: number): Point3[] {
  return image.map((p) => ({ x: p.x * aspect, y: p.y, z: 0 }));
}

/**
 * 2D image-space thumb-tip to index-tip distance divided by the apparent palm
 * length `sizeFh` (DepthFeatures.size), so it reads in palm lengths like the 3D
 * one. What the extractor's pinch uses.
 */
export function imagePinchTipDistance(image: readonly Point3[], aspect: number, sizeFh: number): number {
  if (!(sizeFh > 1e-9)) return 0;
  const pts = imageFh(image, aspect);
  return distance(at(pts, THUMB_TIP), at(pts, INDEX_TIP)) / sizeFh;
}

/** 2D image-space thumb tip to the nearest point on the index finger's last two bones, divided by `sizeFh`. */
export function imageThumbToIndexDistance(image: readonly Point3[], aspect: number, sizeFh: number): number {
  if (!(sizeFh > 1e-9)) return 0;
  return thumbToIndexEnd(imageFh(image, aspect)) / sizeFh;
}

/** Thumb tip to the nearer of the index PIP-DIP and DIP-TIP segments, in the points' own unit. */
function thumbToIndexEnd(points: readonly Point3[]): number {
  const tip = at(points, THUMB_TIP);
  const [, pip, dip, end] = FINGERS[0].map((i) => at(points, i)) as [Point3, Point3, Point3, Point3];
  return Math.min(pointSegmentDistance(tip, pip, dip), pointSegmentDistance(tip, dip, end));
}

/** Weighted mean of extensions (thumb..pinky) as openness, 0..1. */
export function openness(extension: readonly number[], thumbWeight: number): number {
  let sum = 0;
  let weight = 0;
  extension.forEach((e, i) => {
    const w = i === 0 ? thumbWeight : 1;
    sum += e * w;
    weight += w;
  });
  return weight > 0 ? sum / weight : 0;
}
