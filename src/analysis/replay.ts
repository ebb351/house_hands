// Replays a capture through the real FeatureExtractor and the raw geometry
// measures, one row per recorded frame, for the step's expected hand.

import { decodeFrame, type CaptureFile, type CapturePhaseName } from '../capture/format';
import type { CaptureStep } from '../capture/steps';
import { DEFAULT_FEATURE_CONFIG, type FeatureConfig } from '../features/config';
import { FeatureExtractor } from '../features/extractor';
import {
  fingerCurlParts,
  imagePinchTipDistance,
  imageThumbToIndexDistance,
  isUsableHand,
  knuckleOffset,
  measureHand,
  palmCentre,
  thumbToIndexDistance,
  type CurlParts,
  type HandMeasures,
} from '../features/geometry';
import type { FeatureFrame, FlickEvent, HandFeatures } from '../features/types';
import type { TrackedHand } from '../tracking/types';

/** Unfiltered per-frame measures of the expected hand. */
export interface RawSample {
  measures: HandMeasures;
  /** Index..pinky. */
  curl: [CurlParts, CurlParts, CurlParts, CurlParts];
  /** Thumb tip to index tip, 3D, palm lengths (= measures.pinchDistance). */
  pinchTip3d: number;
  /** Thumb tip to index tip in the image, divided by the extractor's depth.size. */
  pinchTip2d: number;
  /** Thumb tip to the index finger's last two bones, 3D, palm lengths. */
  thumbIndex3d: number;
  /** The same in the image, divided by depth.size. */
  thumbIndex2d: number;
  /** Knuckle centroid minus wrist in the image, fh. */
  knuckle: { x: number; y: number };
  /** Apparent palm size used for the 2D measures (extractor's smoothed depth.size), fh. */
  sizeFh: number;
}

export interface ReplayRow {
  stepIndex: number;
  step: CaptureStep;
  phase: CapturePhaseName;
  t: number;
  /** Whole extractor output for the frame. */
  frame: FeatureFrame;
  /** Extractor output for the step's hand (slot), null when not tracked. */
  hand: HandFeatures | null;
  /** The expected hand was detected in this frame. */
  detected: boolean;
  raw: RawSample | null;
  /** Flicks the extractor fired on this frame for the expected hand. */
  flicks: FlickEvent[];
  /** Flicks fired for the other hand. */
  otherFlicks: number;
}

/** The detection the extractor most likely put in the slot: nearest palm centre to the slot's position. */
function pickHand(hands: readonly TrackedHand[], hand: HandFeatures, aspect: number): TrackedHand | null {
  let best: TrackedHand | null = null;
  let bestD = Infinity;
  for (const h of hands) {
    if (!isUsableHand(h)) continue;
    const c = palmCentre(h.landmarks);
    const d = Math.hypot((c.x - hand.x) * aspect, c.y - hand.y);
    if (d < bestD) {
      bestD = d;
      best = h;
    }
  }
  return best;
}

export function rawSample(h: TrackedHand, aspect: number, mirrored: boolean, sizeFh: number, cfg: FeatureConfig): RawSample {
  const w = h.worldLandmarks;
  const measures = measureHand(h, { aspect, mirrored, handedness: h.handedness }, cfg);
  return {
    measures,
    curl: ([0, 1, 2, 3] as const).map((f) => fingerCurlParts(w, f)) as RawSample['curl'],
    pinchTip3d: measures.pinchDistance,
    pinchTip2d: imagePinchTipDistance(h.landmarks, aspect, sizeFh),
    thumbIndex3d: thumbToIndexDistance(w),
    thumbIndex2d: imageThumbToIndexDistance(h.landmarks, aspect, sizeFh),
    knuckle: knuckleOffset(h.landmarks, aspect),
    sizeFh,
  };
}

export function replayCapture(file: CaptureFile, cfg: FeatureConfig = DEFAULT_FEATURE_CONFIG): ReplayRow[] {
  const extractor = new FeatureExtractor(cfg);
  const index = new Map(file.steps.map((s, i) => [s.id, i]));
  const rows: ReplayRow[] = [];
  // Time order, whatever order the takes were saved in (a retaken step's frames come later).
  const frames = [...file.frames].sort((x, y) => x.timestamp - y.timestamp);
  for (const f of frames) {
    const stepIndex = index.get(f.step);
    if (stepIndex === undefined) continue;
    const step = file.steps[stepIndex]!;
    const frame = decodeFrame(f);
    const out = extractor.update(frame, f.aspect);
    const hand = out.hands[step.hand];
    const detected = !!hand?.detected;
    const picked = hand && detected ? pickHand(frame.hands, hand, out.aspect) : null;
    rows.push({
      stepIndex,
      step,
      phase: f.phase,
      t: f.timestamp,
      frame: out,
      hand,
      detected,
      raw: picked && hand ? rawSample(picked, out.aspect, frame.mirrored, hand.depth.size, cfg) : null,
      flicks: out.flicks.filter((e) => e.slot === step.hand),
      otherFlicks: out.flicks.filter((e) => e.slot !== step.hand).length,
    });
  }
  return rows;
}
