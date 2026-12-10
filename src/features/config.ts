import { DEFAULT_POSE_PROTOTYPES, type PosePrototype } from './prototypes';

/** One Euro filter parameters. Units of `beta` are 1 / (units of the value per second). */
export interface FilterParams {
  /** Cutoff (Hz) when the value is still. Lower = steadier at rest, more lag on slow moves. */
  minCutoff: number;
  /** How fast the cutoff rises with speed. Higher = less lag on fast moves, more jitter while moving. */
  beta: number;
  /** Cutoff (Hz) for the speed estimate that drives the adaptive cutoff. */
  dCutoff: number;
}

export interface FeatureConfig {
  presence: {
    /** A new hand must be detected continuously this long before it is present. Higher = fewer phantom hands, later entry. */
    appearMs: number;
    /**
     * Longest gap between detections a present hand survives (filters and states are kept).
     * 180 ms = 4 missed frames at 30 fps. Higher = steadier, slower to notice a real exit.
     */
    holdMs: number;
  };
  discontinuity: {
    /** A gap between frames longer than this resets all state (stale filters would swing). */
    gapMs: number;
    /** mediaTime going back by more than this (s) means the video looped or was seeked: reset. */
    mediaTimeBackSec: number;
  };
  slots: {
    /** Cost of putting a detection in the slot its handedness label disagrees with (gate units). Lower = trust labels less. */
    labelPenalty: number;
    /** Cost of starting a new track. Must exceed 1 + labelPenalty so a label flip never moves a tracked hand. */
    newTrackCost: number;
    /** Cost of continuing a track with an implausible jump (which then resets that hand's filters). */
    teleportCost: number;
    /** Jitter allowance for a match, in palm lengths. */
    gateBasePalms: number;
    /** Fastest plausible palm speed, palm lengths per second (40 is about 3.5 m/s). Faster jumps count as teleports. */
    gateMaxSpeedPalms: number;
    /** A hand labelled as the other side this long moves to that slot if it is free. Higher = more tolerant of label noise. */
    correctionMs: number;
    /** Time constant of the smoothed handedness label used for palm facing. */
    labelTauMs: number;
    /** Two detections whose palms are closer than this (palm lengths) are one hand reported twice. */
    duplicatePalms: number;
  };
  filters: {
    /** Palm centre, filtered in fh. */
    position: FilterParams;
    /** Roll, filtered in degrees (wrap safe). */
    roll: FilterParams;
    /** Finger extension 0..1 (the continuous `extension` outputs; also feeds the thumb's up/down trigger). */
    finger: FilterParams;
    /** Index curl in degrees for the pinch gate (beta per degree/s). The pose classifier takes unfiltered curls. */
    pinchGate: FilterParams;
    /** 2D pinch distance in palm lengths. */
    pinch: FilterParams;
    spread: FilterParams;
    /** Natural log of the apparent palm size, so the filter is distance independent. */
    size: FilterParams;
    facing: FilterParams;
    /** Pitch in degrees. */
    pitch: FilterParams;
  };
  fingers: {
    /** Curl (PIP + DIP + mcpWeight x MCP flexion, degrees) that reads as extension 1. */
    straightCurlDeg: number;
    /** Curl that reads as extension 0. */
    curledCurlDeg: number;
    /**
     * Weight of the knuckle (MCP) flexion. Low because the palm plane from three points is noisy.
     * The pose prototypes were measured with this weight: recalibrate after changing it.
     */
    mcpWeight: number;
    /** Thumb tip offset beyond the index knuckle, along the pinky-to-index axis, in palm lengths: value that reads 0 ... */
    thumbOffsetFolded: number;
    /** ... and value that reads 1. */
    thumbOffsetOut: number;
    /** Cosine between the thumb's direction and the pinky-to-index axis: value that reads 0 ... */
    thumbDirFolded: number;
    /** ... and value that reads 1. */
    thumbDirOut: number;
    /**
     * Thumb only (index..pinky up/down come from the chord pose classifier):
     * extension at or above which the thumb goes up.
     */
    upThreshold: number;
    /** Thumb extension at or below which it goes down. The gap to upThreshold absorbs jitter. */
    downThreshold: number;
    /** After a change the thumb keeps its state at least this long. Higher = no flicker, slower to undo a mistake. */
    minHoldMs: number;
  };
  /**
   * Chord pose (index..pinky as one 4-bit mask) by nearest prototype. Each
   * finger's curl is saturated to 0..1 between satLowDeg and satHighDeg; the
   * pose is the mask of the nearest prototype in that 4-D space (distance with a
   * discounted common mode, see commonModeWeight; a mask with several prototypes
   * counts its nearest). Prototypes of both hands are pooled: curl does not
   * depend on chirality, and on the owner's capture pooling the left hand's
   * tighter-curled poses cost the right hand nothing while the right-hand
   * prototypes alone read the left hand's ring-up pose only 90% right. The
   * curls are not filtered: on the capture a filter only added latency, while
   * the switch margin and the debounce already gave no spurious changes.
   */
  pose: {
    /** Curl at or below which a finger reads fully straight (0). */
    satLowDeg: number;
    /** Curl at or above which a finger reads fully curled (1). Anything tighter is the same "down". */
    satHighDeg: number;
    /**
     * Weight of the common mode (all four fingers more, or less, bent than the
     * prototype by the same amount) in the distance, see poseDistance; 1 = plain
     * Euclidean. Below 1 the pose survives a uniform drift in curl (fatigue,
     * another hand, tracker bias): at 0.25 an offset of +-15 degrees or a scale of
     * 0.85..1.15 on every curl still classified the whole capture, and a relaxed
     * open hand (realHands woman_hands) reads as open instead of index-down.
     */
    commonModeWeight: number;
    /**
     * The pose only leaves its current mask when another mask's prototype is
     * closer by at least this much (distance units). Higher = steadier, but a
     * pose held between two close prototypes may not register: at 0.2 one
     * change between capture poses took 300 ms instead of 100.
     */
    switchMargin: number;
    /** A new mask must then persist this long to become stable. 60 ms rejects 1-2 frame transients at 30 fps. */
    stableMs: number;
    /** Margin (nearest other mask minus current) that reads as confidence 1. */
    confidentMargin: number;
    /** Reference curls per mask; generated by `npm run calibrate` (see prototypes.ts). */
    prototypes: readonly PosePrototype[];
  };
  /**
   * Pinch from the image: thumb-tip to index-tip distance in the 2D image,
   * divided by the apparent palm length. Only counts while the index curl is in
   * a pinching range, because in a fist the thumb lies over the curled index
   * and the 2D tips are also close. The 3D tip distance is not used: on the
   * owner's capture it overlapped between real pinches and near misses.
   */
  pinch: {
    /** 2D distance (palm lengths) that reads as amount 1. */
    closedRatio: number;
    /** 2D distance that reads as amount 0. */
    openRatio: number;
    /**
     * Pinch turns on at or below this 2D distance ... (capture: real pinches
     * peaked at 0.15, the near miss never went below 0.24).
     */
    onRatio: number;
    /** ... and off at or above this one. */
    offRatio: number;
    /**
     * Index curl range (filtered, degrees) in which a pinch can be active;
     * outside it the pinch is off. Capture: 77-118 in real pinches, 164+ in a
     * fist, 62 or less with the index straight.
     */
    minIndexCurlDeg: number;
    maxIndexCurlDeg: number;
    minHoldMs: number;
  };
  openness: {
    /** Weight of the thumb relative to each other finger. */
    thumbWeight: number;
  };
  spread: {
    /** Sum of the three adjacent-finger angles (degrees) that reads 0 ... */
    togetherDeg: number;
    /** ... and that reads 1. */
    splayedDeg: number;
  };
  depth: {
    /** Camera vertical field of view. Only scales distanceM; wrong FOV = proportionally wrong metres. */
    vFovDeg: number;
    /** Assumed real wrist-to-knuckle length. Bigger hands read closer than they are. */
    palmLengthM: number;
    /** Distance that maps to depth 0. depth is linear in metres between nearM and farM. */
    nearM: number;
    /** Distance that maps to depth 1. 0.15..0.60 m covers the owner's capture (hands at 0.21-0.25 m) and a stretched arm. */
    farM: number;
  };
  velocity: {
    /**
     * Low-pass cutoff on the frame-to-frame palm and knuckle velocities. Lower =
     * less jitter, smaller and later flick peaks.
     */
    cutoffHz: number;
  };
  /**
   * Flick = a quick wrist snap or swipe. Measured as palm speed plus
   * knuckleWeight x the speed of the knuckles relative to the wrist (the latter
   * does not see translation, so a wrist snap counts even when the palm barely
   * travels), both in palm lengths/s. A flick is an out-and-back movement:
   * it fires on the outward peak, and the return stroke falls in the refractory time.
   * The movement must also be sustained over consecutive frames
   * (minSustainedSpeed), so a one-frame jump of the landmarks does not fire.
   */
  flick: {
    /** Weight of the knuckle-relative-to-wrist speed in the flick measure. */
    knuckleWeight: number;
    /**
     * Peak flick measure that counts as a flick. On the owner's capture the 12
     * real flicks peaked at 9.2 or more, everything else at 4.1 or less.
     */
    onSpeed: number;
    /** The measure must drop below this before another flick can fire. */
    offSpeed: number;
    /**
     * A peak only fires if, from the frame the measure rose above offSpeed to
     * the firing frame, some frame had VelocityFeatures.sustainedSpeed (the
     * motion two consecutive unfiltered steps share) at or above this, palm
     * lengths/s. Rejects a one-frame jump of the landmarks (hard video cut,
     * tracker glitch: the low-pass smears it into a flick-like peak) and a jump
     * there and straight back, which leave only the jitter of the frames beside
     * them. Owner's capture: the 12 real flicks reached 5.2 to 11.8; next to a
     * 30 or 90 degree turn, a halving or doubling of size, or a one-frame glitch
     * injected into its still holds, at most 2.9 (3.6 where the hand was really
     * moving, at 1.5 palm lengths/s, and the size halved).
     */
    minSustainedSpeed: number;
    /**
     * Step (ms) of the two consecutive velocities sustainedSpeed compares, each
     * taken over the run of frames whose span is nearest this: one frame at
     * 30 fps (the owner's webcam: 20-45 ms intervals), two at 60 fps. Keeps the
     * jitter of the raw velocities, which grows as the step shrinks, at the
     * 30 fps level at any frame rate.
     */
    sustainStepMs: number;
    /** Peak measure that gives strength 1. */
    fullSpeed: number;
    /** Minimum time between flicks of one hand. Covers the return stroke (within ~170 ms of the peak on the capture). */
    refractoryMs: number;
    /** No flicks until a hand has been tracked continuously this long (after appearing, a dropout or a reset). */
    warmupMs: number;
  };
}

export const DEFAULT_FEATURE_CONFIG: FeatureConfig = {
  presence: { appearMs: 25, holdMs: 180 },
  discontinuity: { gapMs: 500, mediaTimeBackSec: 0.05 },
  slots: {
    labelPenalty: 0.3,
    newTrackCost: 1.5,
    teleportCost: 1.3,
    gateBasePalms: 0.5,
    gateMaxSpeedPalms: 40,
    correctionMs: 500,
    labelTauMs: 250,
    duplicatePalms: 0.5,
  },
  filters: {
    position: { minCutoff: 1.5, beta: 4, dCutoff: 1 },
    roll: { minCutoff: 1.5, beta: 0.05, dCutoff: 1 },
    finger: { minCutoff: 2, beta: 1.5, dCutoff: 1 },
    pinchGate: { minCutoff: 2, beta: 0.01, dCutoff: 1 },
    pinch: { minCutoff: 2, beta: 2, dCutoff: 1 },
    spread: { minCutoff: 1, beta: 0.5, dCutoff: 1 },
    size: { minCutoff: 1, beta: 1, dCutoff: 1 },
    facing: { minCutoff: 1, beta: 0.5, dCutoff: 1 },
    pitch: { minCutoff: 1, beta: 0.02, dCutoff: 1 },
  },
  fingers: {
    straightCurlDeg: 45,
    curledCurlDeg: 195,
    mcpWeight: 0.5,
    thumbOffsetFolded: -0.3,
    thumbOffsetOut: 0.5,
    thumbDirFolded: -0.3,
    thumbDirOut: 0.7,
    upThreshold: 0.6,
    downThreshold: 0.45,
    minHoldMs: 80,
  },
  pose: {
    satLowDeg: 20,
    satHighDeg: 150,
    commonModeWeight: 0.25,
    switchMargin: 0.15,
    stableMs: 60,
    confidentMargin: 0.3,
    prototypes: DEFAULT_POSE_PROTOTYPES,
  },
  pinch: {
    closedRatio: 0.1,
    openRatio: 0.5,
    onRatio: 0.18,
    offRatio: 0.22,
    minIndexCurlDeg: 65,
    maxIndexCurlDeg: 130,
    minHoldMs: 80,
  },
  openness: { thumbWeight: 0.5 },
  spread: { togetherDeg: 15, splayedDeg: 75 },
  depth: { vFovDeg: 55, palmLengthM: 0.09, nearM: 0.15, farM: 0.6 },
  velocity: { cutoffHz: 6 },
  flick: {
    knuckleWeight: 1,
    onSpeed: 6,
    offSpeed: 3.5,
    minSustainedSpeed: 3.5,
    sustainStepMs: 33,
    fullSpeed: 15,
    refractoryMs: 300,
    warmupMs: 150,
  },
};

export type FeatureConfigOverrides = { [K in keyof FeatureConfig]?: Partial<FeatureConfig[K]> };

/** Defaults with per-group overrides (one level deep; filter params are replaced whole). */
export function makeFeatureConfig(overrides: FeatureConfigOverrides = {}): FeatureConfig {
  const out = structuredClone(DEFAULT_FEATURE_CONFIG);
  for (const key of Object.keys(overrides) as Array<keyof FeatureConfig>) {
    Object.assign(out[key], overrides[key]);
  }
  return out;
}
