// Output of the feature layer. Everything here is plain JSON-serialisable data
// (numbers, booleans, strings, null), produced once per HandFrame.
//
// Units used throughout:
// - "display units": x, y in 0..1 of the displayed video (x left-to-right as
//   shown on screen, already mirrored when the display is; y top-to-bottom).
// - "fh" (frame heights): aspect-corrected image distance, i.e. 1 fh = the
//   height of the video frame, and the frame is `aspect` fh wide. Used for any
//   length or velocity so that x and y are measured in the same unit.
// - "palm lengths": a length divided by the hand's apparent palm length
//   (wrist to knuckles, see DepthFeatures.size), so thresholds do not depend on
//   how far the hand is from the camera.

import type { Handedness } from '../tracking/types';

/** Feature slot. Normally the user's physical hand, kept stable over label flips. */
export type Slot = 'left' | 'right';
export const SLOTS: readonly Slot[] = ['left', 'right'];

export type FingerName = 'thumb' | 'index' | 'middle' | 'ring' | 'pinky';
export const FINGER_NAMES: readonly FingerName[] = ['thumb', 'index', 'middle', 'ring', 'pinky'];

export interface FingerState {
  /** Smoothed extension, 0 = fully curled (thumb: folded across palm/fingers), 1 = straight (thumb: out from the palm). */
  extension: number;
  /**
   * Debounced up/down. Index..pinky: the bit of `pose.stableMask`, so it always
   * agrees with the chord pose (and is not a threshold on `extension`).
   * Thumb: Schmitt trigger on `extension` plus a minimum hold time.
   */
  up: boolean;
}

/**
 * Chord pose: which of index/middle/ring/pinky are up (thumb excluded),
 * classified as a whole by the nearest prototype of the four finger curls.
 * Bit 0 = index, bit 1 = middle, bit 2 = ring, bit 3 = pinky; 0 = fist, 15 = all four.
 */
export interface PoseState {
  /** This frame's nearest-prototype mask, after the switch margin but before the stability debounce. */
  mask: number;
  /** Number of bits set in `mask`, 0..4. */
  count: number;
  /** Mask after the stability debounce (a new mask must persist for `pose.stableMs`). Use this one. */
  stableMask: number;
  stableCount: number;
  /** ms since `stableMask` last changed (or since the hand appeared). */
  stableForMs: number;
  /**
   * Distance from this frame's saturated curls to the nearest prototype of
   * `stableMask`, 0..2. Large = the hand is in a shape unlike any calibrated pose.
   */
  distance: number;
  /**
   * Distance of the nearest other mask minus `distance`, -2..2. Negative while
   * another mask is closer (a change is pending or the pose is ambiguous).
   */
  margin: number;
  /** `margin` as 0..1: 0 at or below 0, 1 at or above pose.confidentMargin. */
  confidence: number;
}

export interface PinchState {
  /**
   * Smoothed 2D image distance from thumb tip to index tip, divided by the
   * apparent palm length (palm lengths): about 0.02-0.15 touching, 0.25+ a near
   * miss, 0.7+ open. What `active` and `amount` use.
   */
  distance: number;
  /**
   * Unfiltered 3D thumb-tip to index-tip distance in palm lengths, for
   * debugging only (it overlaps between touching and near misses).
   */
  distance3d: number;
  /**
   * 0 = apart (distance >= pinch.openRatio), 1 = touching (distance <= pinch.closedRatio).
   * Geometry only: not gated by the index curl, so a fist can also read high.
   */
  amount: number;
  /**
   * Debounced pinch: Schmitt trigger on `distance` plus a minimum hold time,
   * only while the index curl is within pinch.minIndexCurlDeg..maxIndexCurlDeg.
   */
  active: boolean;
}

export interface DepthFeatures {
  /**
   * Raw apparent size: least-squares scale of a 2D similarity fit from the
   * world landmarks' x/y (metres) onto the aspect-corrected image landmarks,
   * in frame heights per metre. Robust to rotation, finger curl and tilt, but
   * it also contains the model's own estimate of the hand's metric size.
   */
  scale: number;
  /** Smoothed apparent palm length in fh: `scale` x the world wrist-to-knuckle length. Halves when distance doubles. */
  size: number;
  /** Approximate camera distance in metres, from `size`, depth.vFovDeg and depth.palmLengthM. Medium reliability. */
  distanceM: number;
  /** 0 = at depth.nearM or closer, 1 = at depth.farM or further. */
  depth: number;
}

export interface VelocityFeatures {
  /** Palm velocity in fh per second, display space (x right, y down). Frame-rate independent. */
  x: number;
  y: number;
  /** |velocity| in fh per second. */
  speed: number;
  /** |velocity| in palm lengths per second (distance independent; ~11 palm lengths/s is about 1 m/s). */
  speedNorm: number;
  /**
   * Speed of the knuckle centroid relative to the wrist in the image, palm
   * lengths per second. Translation free: high for a wrist snap, low for a
   * stiff-wristed move.
   */
  knuckleSpeed: number;
  /** The flick measure: speedNorm + flick.knuckleWeight x knuckleSpeed, palm lengths/s. */
  flickSpeed: number;
  /**
   * The flick measure from unfiltered velocities, counting only the motion the
   * latest ~33 ms step (flick.sustainStepMs: one frame at 30 fps, two at 60)
   * shares with the step before it: the smaller speed times the cosine between
   * them, palm and knuckles separately, palm lengths/s. Close to flickSpeed for
   * a real movement; only the jitter level for a one-frame jump of the
   * landmarks (hard cut, tracker glitch), however large. Gates flicks, see
   * flick.minSustainedSpeed.
   */
  sustainedSpeed: number;
}

export interface HandFeatures {
  slot: Slot;
  /**
   * Debounced presence. True from `presence.appearMs` after the first detection
   * until no detection for `presence.holdMs`. During a short dropout the hand
   * stays present and all values hold their last state (velocity reads 0).
   */
  present: boolean;
  /** Whether the hand was actually detected in this frame. */
  detected: boolean;
  /** ms since `present` became true (0 while not yet present). */
  presentMs: number;
  /** ms since the last detection (0 when detected this frame). */
  lostMs: number;
  /** Last detection's handedness label (can flip for a frame; `slot` is the stable one). */
  handedness: Handedness;
  /** Last detection's handedness confidence, 0..1. */
  score: number;

  /** Smoothed palm centre (mean of wrist and the four finger MCP joints), display units 0..1. */
  x: number;
  y: number;

  fingers: Record<FingerName, FingerState>;
  pose: PoseState;
  pinch: PinchState;
  /** In-plane rotation in degrees, -180..180: 0 = fingers up on screen, positive = clockwise on screen. */
  rollDeg: number;
  /** 0 = fist, 1 = fully open hand (weighted mean of finger extensions, thumb weighted lower). */
  openness: number;
  /**
   * 0 = fingers together, 1 = splayed. From the angles between adjacent
   * proximal finger bones in the palm plane; most meaningful with the fingers extended.
   */
  spread: number;
  depth: DepthFeatures;
  /**
   * +1 = palm faces the camera, -1 = back of the hand faces the camera, 0 = edge on.
   * LOWER RELIABILITY: relies on the model's depth estimate and its handedness label.
   */
  facing: number;
  /**
   * Fingers tilted toward (+) or away from (-) the camera, degrees, -90..90; 0 = hand in the image plane.
   * LOWER RELIABILITY: from the model's depth (z) estimate.
   */
  pitchDeg: number;
  velocity: VelocityFeatures;
}

export type FlickDirection = 'up' | 'down' | 'left' | 'right';

/** One-shot event for a quick wrist snap or swipe (one per out-and-back movement). */
export interface FlickEvent {
  slot: Slot;
  /** Dominant screen direction of the outward movement (palm plus knuckle-relative velocity). */
  direction: FlickDirection;
  /** Movement direction in degrees on screen: 0 = up, 90 = right (clockwise positive), -180..180. */
  angleDeg: number;
  /** 0 at flick.onSpeed, 1 at flick.fullSpeed or faster. */
  strength: number;
  /** Peak flick measure (VelocityFeatures.flickSpeed), palm lengths per second. */
  peakSpeed: number;
  /** HandFrame timestamp (ms) of the frame on which the event fired. */
  timestamp: number;
}

export type ResetReason = 'loop' | 'gap' | 'mirror' | 'aspect' | 'manual';

export interface FeatureFrame {
  /** HandFrame timestamp in ms. */
  timestamp: number;
  mediaTime: number;
  /** Video width / height used for aspect correction. */
  aspect: number;
  mirrored: boolean;
  /** Set when state was reset before processing this frame (e.g. a looping video jumped back). */
  reset: ResetReason | null;
  /** null when no hand is tracked in that slot (not present and not appearing). */
  hands: Record<Slot, HandFeatures | null>;
  /** Distance between the two palm centres in fh; null unless both hands are present. */
  handDistance: number | null;
  /** Flicks fired on this frame. */
  flicks: FlickEvent[];
  /** Most recent flick per slot (kept until a reset), so a sampled frame still shows it. */
  lastFlick: Record<Slot, FlickEvent | null>;
}

/** e.g. 0b0011 -> "IM..", 0 -> "....". */
export function poseLabel(mask: number): string {
  return ['I', 'M', 'R', 'P'].map((c, i) => ((mask >> i) & 1 ? c : '.')).join('');
}

export function popcount4(mask: number): number {
  return (mask & 1) + ((mask >> 1) & 1) + ((mask >> 2) & 1) + ((mask >> 3) & 1);
}
