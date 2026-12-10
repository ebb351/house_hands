// App-level tracking types. Nothing outside src/tracking/ should import MediaPipe.

export type Handedness = 'left' | 'right';

export interface Point3 {
  x: number;
  y: number;
  z: number;
}

export interface TrackedHand {
  /** The user's physical hand, independent of whether the display is mirrored. */
  handedness: Handedness;
  /** Handedness classifier confidence, 0..1. */
  score: number;
  /**
   * 21 landmarks in display space: x and y in 0..1 of the displayed video,
   * x left-to-right as shown on screen, y top-to-bottom. z is MediaPipe's
   * relative depth (smaller = closer to the camera), roughly in units of x.
   */
  landmarks: Point3[];
  /**
   * 21 landmarks in metres, origin at the hand's centre. Same axis
   * convention as `landmarks` (x mirrored with the display).
   */
  worldLandmarks: Point3[];
}

export interface HandFrame {
  /** Monotonic timestamp in ms (performance.now() clock), strictly increasing. */
  timestamp: number;
  /** Position in the source video in seconds; wraps when a file video loops. */
  mediaTime: number;
  /** Whether x was flipped into a selfie view for this frame. */
  mirrored: boolean;
  hands: TrackedHand[];
}

export type Delegate = 'GPU' | 'CPU';

/** Landmark indices, see MediaPipe hand landmark model. */
export const WRIST = 0;

/** Bone pairs for drawing a hand skeleton (same as MediaPipe's HAND_CONNECTIONS). */
export const HAND_CONNECTIONS: ReadonlyArray<readonly [number, number]> = [
  [0, 1], [1, 2], [2, 3], [3, 4],
  [0, 5], [5, 6], [6, 7], [7, 8],
  [5, 9], [9, 10], [10, 11], [11, 12],
  [9, 13], [13, 14], [14, 15], [15, 16],
  [13, 17], [0, 17], [17, 18], [18, 19], [19, 20],
];
