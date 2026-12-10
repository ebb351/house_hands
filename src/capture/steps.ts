// The guided capture sequence as a plain data table. Edit freely: the capture
// file stores the table it was recorded with, so old recordings stay readable.
// Each step waits for the owner to press a start key, then runs a short
// lead-in (session.ts, LEAD_IN_MS) and records for `holdMs`.

import type { Slot } from '../features/types';

export type StepKind = 'chord' | 'pinch' | 'layer' | 'motion';

/** Thumb, index, middle, ring, pinky: true = up, false = down, null = not asserted. */
export type FingerExpectation = readonly [boolean | null, boolean | null, boolean | null, boolean | null, boolean | null];

export interface CaptureStep {
  /** Unique, stable id; used to tag recorded frames. */
  id: string;
  /** The owner's physical hand (the feature slot). */
  hand: Slot;
  kind: StepKind;
  /** Shown large on screen. Worded for the owner's own hand (the video is mirrored). */
  instruction: string;
  /** Expected finger states during the hold, or null when fingers are not part of the step. */
  fingers: FingerExpectation | null;
  /** Expected pinch state during the hold (pinch steps). */
  pinch?: boolean;
  /** Expected number of flicks during the hold (motion steps). */
  flicks?: number;
  /** Ask the owner to slowly tilt and turn the hand during the hold, keeping the pose. */
  tilt: boolean;
  /** Recorded "hold / do it" length, ms (before the speed multiplier). */
  holdMs: number;
}

const U = true;
const D = false;
const _ = null;

const HOLD = 3000;
const MOTION = 5000;

const THUMB_ANY = 'Thumb wherever is comfortable.';

export const CAPTURE_STEPS: readonly CaptureStep[] = [
  // Right hand chord poses. Comfortable ones first; the awkward ones (R, IR, MR, MP, IRP)
  // are separated by easier poses so the hand never gets two in a row.
  { id: 'chord-fist', hand: 'right', kind: 'chord', instruction: `Fist: all four fingers curled. ${THUMB_ANY}`, fingers: [_, D, D, D, D], tilt: true, holdMs: HOLD },
  { id: 'chord-IMRP', hand: 'right', kind: 'chord', instruction: `Open hand: all four fingers up. ${THUMB_ANY}`, fingers: [_, U, U, U, U], tilt: true, holdMs: HOLD },
  { id: 'chord-I', hand: 'right', kind: 'chord', instruction: `INDEX up, the other three curled. ${THUMB_ANY}`, fingers: [_, U, D, D, D], tilt: true, holdMs: HOLD },
  { id: 'chord-IM', hand: 'right', kind: 'chord', instruction: `INDEX + MIDDLE up, ring + pinky curled. ${THUMB_ANY}`, fingers: [_, U, U, D, D], tilt: true, holdMs: HOLD },
  { id: 'chord-IMR', hand: 'right', kind: 'chord', instruction: `INDEX + MIDDLE + RING up, pinky curled. ${THUMB_ANY}`, fingers: [_, U, U, U, D], tilt: true, holdMs: HOLD },
  { id: 'chord-P', hand: 'right', kind: 'chord', instruction: `PINKY up, the other three curled. ${THUMB_ANY}`, fingers: [_, D, D, D, U], tilt: true, holdMs: HOLD },
  { id: 'chord-IP', hand: 'right', kind: 'chord', instruction: `INDEX + PINKY up, middle + ring curled. ${THUMB_ANY}`, fingers: [_, U, D, D, U], tilt: true, holdMs: HOLD },
  { id: 'chord-R', hand: 'right', kind: 'chord', instruction: `RING finger up alone, the other three curled. ${THUMB_ANY}`, fingers: [_, D, D, U, D], tilt: true, holdMs: HOLD },
  { id: 'chord-MRP', hand: 'right', kind: 'chord', instruction: `MIDDLE + RING + PINKY up, index curled. ${THUMB_ANY}`, fingers: [_, D, U, U, U], tilt: true, holdMs: HOLD },
  { id: 'chord-IR', hand: 'right', kind: 'chord', instruction: `INDEX + RING up, middle + pinky curled. ${THUMB_ANY}`, fingers: [_, U, D, U, D], tilt: true, holdMs: HOLD },
  { id: 'chord-IMP', hand: 'right', kind: 'chord', instruction: `INDEX + MIDDLE + PINKY up, ring curled. ${THUMB_ANY}`, fingers: [_, U, U, D, U], tilt: true, holdMs: HOLD },
  { id: 'chord-MR', hand: 'right', kind: 'chord', instruction: `MIDDLE + RING up, index + pinky curled. ${THUMB_ANY}`, fingers: [_, D, U, U, D], tilt: true, holdMs: HOLD },
  { id: 'chord-M', hand: 'right', kind: 'chord', instruction: `MIDDLE finger up alone, the other three curled. ${THUMB_ANY}`, fingers: [_, D, U, D, D], tilt: true, holdMs: HOLD },
  { id: 'chord-MP', hand: 'right', kind: 'chord', instruction: `MIDDLE + PINKY up, index + ring curled. ${THUMB_ANY}`, fingers: [_, D, U, D, U], tilt: true, holdMs: HOLD },
  { id: 'chord-RP', hand: 'right', kind: 'chord', instruction: `RING + PINKY up, index + middle curled. ${THUMB_ANY}`, fingers: [_, D, D, U, U], tilt: true, holdMs: HOLD },
  { id: 'chord-IRP', hand: 'right', kind: 'chord', instruction: `INDEX + RING + PINKY up, middle curled. ${THUMB_ANY}`, fingers: [_, U, D, U, U], tilt: true, holdMs: HOLD },

  // Right hand pinch (thumb tip to index tip). The last one is a negative.
  { id: 'pinch-curled', hand: 'right', kind: 'pinch', instruction: 'PINCH: thumb tip on index tip, other fingers curled, palm side toward the camera.', fingers: [_, _, D, D, D], pinch: true, tilt: true, holdMs: HOLD },
  { id: 'pinch-ok', hand: 'right', kind: 'pinch', instruction: 'PINCH with the other three fingers up (OK sign).', fingers: [_, _, U, U, U], pinch: true, tilt: true, holdMs: HOLD },
  { id: 'pinch-toward', hand: 'right', kind: 'pinch', instruction: 'PINCH, other fingers curled, and turn the hand so the fingertips point at the camera.', fingers: [_, _, D, D, D], pinch: true, tilt: false, holdMs: HOLD },
  { id: 'pinch-moving', hand: 'right', kind: 'pinch', instruction: 'PINCH, other fingers curled, and move the whole hand slowly up and down.', fingers: [_, _, D, D, D], pinch: true, tilt: false, holdMs: MOTION },
  { id: 'pinch-near-miss', hand: 'right', kind: 'pinch', instruction: 'NOT a pinch: thumb tip and index tip close, about 2 cm apart, NOT touching. Other fingers curled.', fingers: [_, _, D, D, D], pinch: false, tilt: true, holdMs: HOLD },

  // Left hand layer fingers (all five fingers count).
  { id: 'layer-fist', hand: 'left', kind: 'layer', instruction: 'Fist with the THUMB TUCKED in (no finger up).', fingers: [D, D, D, D, D], tilt: true, holdMs: HOLD },
  { id: 'layer-T', hand: 'left', kind: 'layer', instruction: 'THUMB out only, the four fingers curled.', fingers: [U, D, D, D, D], tilt: true, holdMs: HOLD },
  { id: 'layer-I', hand: 'left', kind: 'layer', instruction: 'INDEX up only, thumb tucked, the rest curled.', fingers: [D, U, D, D, D], tilt: true, holdMs: HOLD },
  { id: 'layer-M', hand: 'left', kind: 'layer', instruction: 'MIDDLE up only, thumb tucked, the rest curled.', fingers: [D, D, U, D, D], tilt: true, holdMs: HOLD },
  { id: 'layer-R', hand: 'left', kind: 'layer', instruction: 'RING up only, thumb tucked, the rest curled.', fingers: [D, D, D, U, D], tilt: true, holdMs: HOLD },
  { id: 'layer-P', hand: 'left', kind: 'layer', instruction: 'PINKY up only, thumb tucked, the rest curled.', fingers: [D, D, D, D, U], tilt: true, holdMs: HOLD },
  { id: 'layer-open', hand: 'left', kind: 'layer', instruction: 'All FIVE fingers open, thumb out.', fingers: [U, U, U, U, U], tilt: true, holdMs: HOLD },
  { id: 'layer-TIM', hand: 'left', kind: 'layer', instruction: 'THUMB + INDEX + MIDDLE out, ring + pinky curled.', fingers: [U, U, U, D, D], tilt: true, holdMs: HOLD },

  // Left hand motion. The last one is a negative.
  { id: 'motion-fill', hand: 'left', kind: 'motion', instruction: 'The quick motion you would naturally use to trigger a DRUM FILL, 4 times, about once a second.', fingers: null, flicks: 4, tilt: false, holdMs: MOTION },
  { id: 'motion-swipe', hand: 'left', kind: 'motion', instruction: 'Quick SIDEWAYS SWIPE, 4 times, about once a second.', fingers: null, flicks: 4, tilt: false, holdMs: MOTION },
  { id: 'motion-wrist', hand: 'left', kind: 'motion', instruction: 'WRIST FLICK with the arm still, 4 times, about once a second.', fingers: null, flicks: 4, tilt: false, holdMs: MOTION },
  { id: 'motion-none', hand: 'left', kind: 'motion', instruction: 'Move your hand around at normal playing speed. NO flicks.', fingers: null, flicks: 0, tilt: false, holdMs: MOTION },
];
