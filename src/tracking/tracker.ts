import { FilesetResolver, HandLandmarker, type HandLandmarkerResult } from '@mediapipe/tasks-vision';
import { nextTimestamp, normalizeHand, type RawHand } from './normalize';
import type { Delegate, HandFrame, TrackedHand } from './types';

export interface TrackerOptions {
  /** Directory serving vision_wasm_internal.{js,wasm}, without trailing slash. */
  wasmBase: string;
  modelUrl: string;
  numHands?: number;
}

export interface DetectOptions {
  /** Flip x into a selfie view. */
  mirror: boolean;
  /** Set if the source pixels are already a mirror image of the scene. */
  inputPixelsMirrored?: boolean;
}

export class TrackerInitError extends Error {
  constructor(message: string, options?: { cause?: unknown }) {
    super(message, options);
    this.name = 'TrackerInitError';
  }
}

export class HandTracker {
  readonly delegate: Delegate;
  private readonly landmarker: HandLandmarker;
  private lastTimestamp = -1;

  private constructor(landmarker: HandLandmarker, delegate: Delegate) {
    this.landmarker = landmarker;
    this.delegate = delegate;
  }

  /** Loads WASM and model; tries the GPU delegate first and falls back to CPU. */
  static async create(opts: TrackerOptions): Promise<HandTracker> {
    let fileset;
    try {
      fileset = await FilesetResolver.forVisionTasks(opts.wasmBase);
    } catch (err) {
      throw new TrackerInitError(`Could not resolve MediaPipe WASM files: ${String(err)}`, { cause: err });
    }
    const make = (delegate: Delegate) =>
      HandLandmarker.createFromOptions(fileset, {
        baseOptions: { modelAssetPath: opts.modelUrl, delegate },
        runningMode: 'VIDEO',
        numHands: opts.numHands ?? 2,
      });
    try {
      return new HandTracker(await make('GPU'), 'GPU');
    } catch (gpuErr) {
      console.warn('[tracker] GPU delegate failed, falling back to CPU', gpuErr);
      try {
        return new HandTracker(await make('CPU'), 'CPU');
      } catch (cpuErr) {
        throw new TrackerInitError(`Hand landmarker failed to load: ${errorMessage(cpuErr)}`, { cause: cpuErr });
      }
    }
  }

  /** Runs detection on the video's current frame. Call once per new frame. */
  detect(video: HTMLVideoElement, opts: DetectOptions): HandFrame {
    const timestamp = nextTimestamp(this.lastTimestamp, performance.now());
    this.lastTimestamp = timestamp;
    const result = this.landmarker.detectForVideo(video, timestamp);
    return {
      timestamp,
      mediaTime: video.currentTime,
      mirrored: opts.mirror,
      hands: toTrackedHands(result, opts),
    };
  }

  close(): void {
    this.landmarker.close();
  }
}

function toTrackedHands(result: HandLandmarkerResult, opts: DetectOptions): TrackedHand[] {
  const hands: TrackedHand[] = [];
  result.landmarks.forEach((landmarks, i) => {
    const category = result.handedness[i]?.[0];
    const raw: RawHand = {
      label: category?.categoryName ?? '',
      score: category?.score ?? 0,
      landmarks,
      worldLandmarks: result.worldLandmarks[i] ?? [],
    };
    const hand = normalizeHand(raw, {
      mirrorDisplay: opts.mirror,
      inputPixelsMirrored: opts.inputPixelsMirrored ?? false,
    });
    if (hand) hands.push(hand);
  });
  return hands;
}

function errorMessage(err: unknown): string {
  // MediaPipe appends a long C++ source-location trace; the full error is logged by the caller.
  if (err instanceof Error) return err.message.split('\n=== Source Location Trace')[0] ?? err.message;
  if (err instanceof Event) return `${err.type} event (asset could not be fetched?)`;
  return String(err);
}
