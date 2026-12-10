import type { Handedness, Point3, TrackedHand } from './types';

/** One hand as the model reports it, before any app-level normalisation. */
export interface RawHand {
  /** Model's category name, 'Left' or 'Right'. */
  label: string;
  score: number;
  /** Normalised image coordinates of the frame given to the model. */
  landmarks: readonly Point3[];
  worldLandmarks: readonly Point3[];
}

export interface NormalizeOptions {
  /** Flip x so the result matches a selfie (mirrored) display. */
  mirrorDisplay: boolean;
  /**
   * Whether the pixels given to the model are themselves a mirror image of
   * the scene (e.g. a video recorded with a mirrored preview baked in). We
   * always feed the raw frame, so this is false for the webcam.
   */
  inputPixelsMirrored: boolean;
}

/*
 * Handedness: for @mediapipe/tasks-vision 1.3.0 with the float16/1
 * hand_landmarker.task model, the label describes the hand as it appears in
 * the pixels it was given (it does NOT assume a pre-mirrored selfie image, as
 * the legacy MediaPipe Hands solution did). Checked by running the model on
 * MediaPipe's right_hands.jpg / pointing_up.jpg / thumb_up.jpg / victory.jpg:
 * every hand was labelled 'Right' (score 0.94-0.995), and every horizontally
 * flipped copy 'Left'. The chirality of the model's own 3D world landmarks
 * agreed in every case, and right_hands.jpg / pointing_up.jpg visibly show
 * right hands. getUserMedia frames are not mirrored, so the label is the
 * user's physical hand; only pixels that are already a mirror image need a swap.
 * Display mirroring is done on our data afterwards and does not affect it.
 */
export function handednessFromLabel(label: string, inputPixelsMirrored: boolean): Handedness | null {
  const l = label.toLowerCase();
  if (l !== 'left' && l !== 'right') return null;
  if (!inputPixelsMirrored) return l;
  return l === 'left' ? 'right' : 'left';
}

function flipX(p: Point3, about: number): Point3 {
  return { x: about - p.x, y: p.y, z: p.z };
}

/** Returns null if the model label is not recognised. */
export function normalizeHand(raw: RawHand, opts: NormalizeOptions): TrackedHand | null {
  const handedness = handednessFromLabel(raw.label, opts.inputPixelsMirrored);
  if (handedness === null) return null;
  const copy = (p: Point3): Point3 => ({ x: p.x, y: p.y, z: p.z });
  return {
    handedness,
    score: raw.score,
    // Image coords are 0..1, so mirror about 1; world coords are centred on the hand, so about 0.
    landmarks: raw.landmarks.map((p) => (opts.mirrorDisplay ? flipX(p, 1) : copy(p))),
    worldLandmarks: raw.worldLandmarks.map((p) => (opts.mirrorDisplay ? flipX(p, 0) : copy(p))),
  };
}

/** MediaPipe VIDEO mode requires strictly increasing integer-ms timestamps. */
export function nextTimestamp(previous: number, now: number): number {
  const t = Math.round(now);
  return t > previous ? t : previous + 1;
}
