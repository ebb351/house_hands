// Builder for synthetic FeatureFrames / HandFeatures: unit tests use it, and the
// camera app exposes it as window.__gs.makeFeatures for scripting presence and
// ownership in the browser without a camera (see __gs.setFeatureOverride).
// Pure: pass the time in.
//
//   makeFeatures({ t: 1000, left: { fingers: 'TI', y: 0.4 }, right: { fingers: 'IM' } })
//   makeFeatures({ t: 2000, left: {}, flick: 'left' })   // a flick fired on this frame

import {
  FINGER_NAMES,
  popcount4,
  type FeatureFrame,
  type FingerName,
  type FlickEvent,
  type HandFeatures,
  type Slot,
} from '../../features/types';

export interface HandSpec {
  /** Palm centre, display units. Default: left 0.20, right 0.79 (the owner's resting x in the capture). */
  x?: number;
  /** Default 0.57 (left) / 0.60 (right), the capture's resting heights. */
  y?: number;
  /** Degrees, clockwise positive. Default: the capture's resting roll (left +4, right -1). */
  roll?: number;
  /** Default 0.6. */
  openness?: number;
  /** 0..1, default 0.17 (the capture's resting depth). */
  depth?: number;
  spread?: number;
  /**
   * Fingers up: a string of letters T I M R P (thumb, index, middle, ring,
   * pinky), e.g. 'TIM'; or a record. Default: none (fist). Index..pinky also
   * set the chord pose mask, as the feature layer does.
   */
  fingers?: string | Partial<Record<FingerName, boolean>>;
  /** Default true (false = still appearing). */
  present?: boolean;
}

const LETTERS: Record<string, FingerName> = { T: 'thumb', I: 'index', M: 'middle', R: 'ring', P: 'pinky' };

export const REST_SPEC: Readonly<Record<Slot, Required<Pick<HandSpec, 'x' | 'y' | 'roll' | 'openness' | 'depth'>>>> = {
  left: { x: 0.2, y: 0.57, roll: 4, openness: 0.6, depth: 0.17 },
  right: { x: 0.79, y: 0.6, roll: -1, openness: 0.6, depth: 0.17 },
};

function fingersUp(f: HandSpec['fingers']): Record<FingerName, boolean> {
  const out = { thumb: false, index: false, middle: false, ring: false, pinky: false };
  if (typeof f === 'string') {
    for (const ch of f.toUpperCase()) {
      const name = LETTERS[ch];
      if (name) out[name] = true;
    }
  } else if (f) Object.assign(out, f);
  return out;
}

export function makeHand(slot: Slot, spec: HandSpec = {}): HandFeatures {
  const rest = REST_SPEC[slot];
  const up = fingersUp(spec.fingers);
  const mask = (up.index ? 1 : 0) | (up.middle ? 2 : 0) | (up.ring ? 4 : 0) | (up.pinky ? 8 : 0);
  const present = spec.present ?? true;
  const depth = spec.depth ?? rest.depth;
  const fingers = {} as HandFeatures['fingers'];
  for (const f of FINGER_NAMES) fingers[f] = { up: up[f], extension: up[f] ? 0.95 : 0.05 };
  return {
    slot,
    present,
    detected: true,
    presentMs: present ? 1000 : 0,
    lostMs: 0,
    handedness: slot,
    score: 0.95,
    x: spec.x ?? rest.x,
    y: spec.y ?? rest.y,
    fingers,
    pose: {
      mask,
      count: popcount4(mask),
      stableMask: mask,
      stableCount: popcount4(mask),
      stableForMs: 1000,
      distance: 0.1,
      margin: 0.5,
      confidence: 1,
    },
    pinch: { distance: 0.8, distance3d: 0.8, amount: 0, active: false },
    rollDeg: spec.roll ?? rest.roll,
    openness: spec.openness ?? rest.openness,
    spread: spec.spread ?? 0.5,
    depth: { scale: 1, size: 0.2, distanceM: 0.15 + depth * 0.45, depth },
    facing: 1,
    pitchDeg: 0,
    velocity: { x: 0, y: 0, speed: 0, speedNorm: 0, knuckleSpeed: 0, flickSpeed: 0, sustainedSpeed: 0 },
  };
}

export interface FrameSpec {
  /** Frame timestamp, ms (performance.now() clock). Default 0. */
  t?: number;
  /** A hand spec, or null / omitted for no hand in that slot. */
  left?: HandSpec | null;
  right?: HandSpec | null;
  /** Fire a flick of this hand on this frame (timestamp = flickAt ?? t). */
  flick?: Slot | null;
  flickAt?: number;
}

export function makeFeatures(spec: FrameSpec = {}): FeatureFrame {
  const t = spec.t ?? 0;
  const left = spec.left ? makeHand('left', spec.left) : null;
  const right = spec.right ? makeHand('right', spec.right) : null;
  const flicks: FlickEvent[] = spec.flick
    ? [{ slot: spec.flick, direction: 'up', angleDeg: 0, strength: 1, peakSpeed: 12, timestamp: spec.flickAt ?? t }]
    : [];
  return {
    timestamp: t,
    mediaTime: t / 1000,
    aspect: 16 / 9,
    mirrored: true,
    reset: null,
    hands: { left, right },
    handDistance: left?.present && right?.present ? Math.hypot((left.x - right.x) * (16 / 9), left.y - right.y) : null,
    flicks,
    lastFlick: { left: flicks.find((f) => f.slot === 'left') ?? null, right: flicks.find((f) => f.slot === 'right') ?? null },
  };
}

/** The same frame stamped with another time (flick events keep theirs, so they still fire only once). */
export function restamp(frame: FeatureFrame, t: number): FeatureFrame {
  return { ...frame, timestamp: t, mediaTime: t / 1000 };
}
