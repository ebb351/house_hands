// The hand features a mapping row can read, by name. Pure getters over
// HandFeatures (see src/features/types.ts for units), so the table refers to
// features as data.

import type { HandFeatures } from '../features/types';

/**
 * Continuous features:
 * - x, y: palm centre, display units 0..1 (x left to right on screen, y top to bottom).
 * - roll: in-plane rotation in degrees, positive = clockwise on screen.
 * - openness: 0 fist .. 1 open hand (weighted mean of finger extensions).
 * - spread: 0 fingers together .. 1 splayed.
 * - depth: 0 near (0.15 m) .. 1 far (0.60 m).
 * - pose: chord pose mask 0..15 (the debounced stableMask).
 */
export type NumFeature = 'x' | 'y' | 'roll' | 'openness' | 'spread' | 'depth' | 'pose';
/** Debounced finger up/down (index..pinky agree with the pose). */
export type BoolFeature = 'thumbUp' | 'indexUp' | 'middleUp' | 'ringUp' | 'pinkyUp';

export const NUM_FEATURES: Readonly<Record<NumFeature, (h: HandFeatures) => number>> = {
  x: (h) => h.x,
  y: (h) => h.y,
  roll: (h) => h.rollDeg,
  openness: (h) => h.openness,
  spread: (h) => h.spread,
  depth: (h) => h.depth.depth,
  pose: (h) => h.pose.stableMask,
};

export const BOOL_FEATURES: Readonly<Record<BoolFeature, (h: HandFeatures) => boolean>> = {
  thumbUp: (h) => h.fingers.thumb.up,
  indexUp: (h) => h.fingers.index.up,
  middleUp: (h) => h.fingers.middle.up,
  ringUp: (h) => h.fingers.ring.up,
  pinkyUp: (h) => h.fingers.pinky.up,
};
