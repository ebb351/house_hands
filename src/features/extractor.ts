// Turns each HandFrame into a FeatureFrame. All per-hand state (filters,
// triggers, presence, velocity, flicks) lives here, keyed by slot.

import type { HandFrame, Handedness, TrackedHand } from '../tracking/types';
import { DEFAULT_FEATURE_CONFIG, type FeatureConfig } from './config';
import { FlickDetector, SustainedMotion } from './flick';
import { AngleFilter, LowPass, OneEuroFilter } from './filters';
import { distanceFromSize, isUsableHand, measureHand, openness, type HandMeasures } from './geometry';
import { Schmitt } from './hysteresis';
import { PoseTracker, preparePrototypes, type PreparedPrototype } from './pose';
import {
  assignSlots,
  dedupeDetections,
  nextMismatchMs,
  otherSlot,
  shouldMoveSlot,
  type SlotDetection,
  type SlotTrack,
} from './slots';
import {
  FINGER_NAMES,
  SLOTS,
  popcount4,
  type FeatureFrame,
  type FingerName,
  type FingerState,
  type FlickEvent,
  type HandFeatures,
  type ResetReason,
  type Slot,
} from './types';
import { clamp, ramp } from './vec';

const DEFAULT_ASPECT = 16 / 9;
const MAX_HANDS = 2;

/** Per-hand smoothing and trigger state; rebuilt on a reset or an implausible jump. */
class MotionState {
  readonly posX: OneEuroFilter;
  readonly posY: OneEuroFilter;
  readonly roll: AngleFilter;
  readonly ext: OneEuroFilter[];
  readonly thumbUp: Schmitt;
  /** Index curl in degrees for the pinch gate. */
  readonly pinchCurl: OneEuroFilter;
  readonly pose: PoseTracker;
  readonly pinch: OneEuroFilter;
  readonly pinchOn: Schmitt;
  readonly spread: OneEuroFilter;
  readonly logSize: OneEuroFilter;
  readonly facing: OneEuroFilter;
  readonly pitch: OneEuroFilter;
  readonly vx: LowPass;
  readonly vy: LowPass;
  /** Knuckle centroid velocity relative to the wrist. */
  readonly kx: LowPass;
  readonly ky: LowPass;
  readonly flick: FlickDetector;
  /** Unfiltered recent motion for the flick's sustained-motion gate. */
  readonly sustained: SustainedMotion;
  /** Last raw palm position and knuckle offset (fh) used for velocity, and its time. */
  velPrev: { x: number; y: number; kx: number; ky: number; tMs: number } | null = null;
  velValidSinceMs = 0;

  constructor(cfg: FeatureConfig, prototypes: readonly PreparedPrototype[]) {
    const f = cfg.filters;
    this.posX = new OneEuroFilter(f.position);
    this.posY = new OneEuroFilter(f.position);
    this.roll = new AngleFilter(f.roll);
    this.ext = FINGER_NAMES.map(() => new OneEuroFilter(f.finger));
    this.thumbUp = new Schmitt(cfg.fingers.upThreshold, cfg.fingers.downThreshold, cfg.fingers.minHoldMs);
    this.pinchCurl = new OneEuroFilter(f.pinchGate);
    this.pose = new PoseTracker(cfg.pose, prototypes);
    this.pinch = new OneEuroFilter(f.pinch);
    this.pinchOn = new Schmitt(cfg.pinch.onRatio, cfg.pinch.offRatio, cfg.pinch.minHoldMs);
    this.spread = new OneEuroFilter(f.spread);
    this.logSize = new OneEuroFilter(f.size);
    this.facing = new OneEuroFilter(f.facing);
    this.pitch = new OneEuroFilter(f.pitch);
    this.vx = new LowPass(cfg.velocity.cutoffHz);
    this.vy = new LowPass(cfg.velocity.cutoffHz);
    this.kx = new LowPass(cfg.velocity.cutoffHz);
    this.ky = new LowPass(cfg.velocity.cutoffHz);
    this.flick = new FlickDetector(cfg.flick);
    this.sustained = new SustainedMotion(cfg.flick);
  }
}

class HandTrack {
  slot: Slot;
  readonly firstSeenMs: number;
  lastSeenMs: number;
  present = false;
  presentSinceMs = 0;
  detected = false;
  /** Smoothed handedness label: +1 right, -1 left. */
  labelSign: number;
  mismatchMs = 0;
  /** Raw palm centre (fh) and size of the last detection, for slot matching. */
  rawX = 0;
  rawY = 0;
  rawSize = 0;
  motion: MotionState;
  last: HandFeatures | null = null;

  constructor(
    slot: Slot,
    tMs: number,
    label: Handedness,
    private readonly cfg: FeatureConfig,
    private readonly prototypes: readonly PreparedPrototype[],
  ) {
    this.slot = slot;
    this.firstSeenMs = tMs;
    this.lastSeenMs = tMs;
    this.labelSign = label === 'right' ? 1 : -1;
    this.motion = new MotionState(cfg, this.prototypes);
  }

  get chirality(): Handedness {
    return this.labelSign >= 0 ? 'right' : 'left';
  }

  asSlotTrack(): SlotTrack {
    return { x: this.rawX, y: this.rawY, size: this.rawSize, lastSeenMs: this.lastSeenMs };
  }

  /** Updates presence and the label; call before measuring so facing uses the updated label. */
  observe(hand: TrackedHand, tMs: number, dtFrameMs: number): void {
    const cfg = this.cfg;
    if (dtFrameMs > 0) {
      const a = 1 - Math.exp(-dtFrameMs / cfg.slots.labelTauMs);
      this.labelSign += a * ((hand.handedness === 'right' ? 1 : -1) - this.labelSign);
    }
    this.mismatchMs = nextMismatchMs(this.mismatchMs, this.slot, hand.handedness, dtFrameMs);
    if (!this.present && tMs - this.firstSeenMs >= cfg.presence.appearMs) {
      this.present = true;
      this.presentSinceMs = tMs;
    }
  }

  ingest(m: HandMeasures, hand: TrackedHand, tMs: number, aspect: number, continuous: boolean): FlickEvent | null {
    const cfg = this.cfg;
    const wasDetected = this.detected;
    if (!continuous) this.motion = new MotionState(cfg, this.prototypes);
    const s = this.motion;
    this.detected = true;
    this.lastSeenMs = tMs;
    const rawX = m.palmX * aspect;
    const rawY = m.palmY;
    this.rawX = rawX;
    this.rawY = rawY;
    this.rawSize = m.size;

    const x = s.posX.filter(rawX, tMs) / aspect;
    const y = s.posY.filter(rawY, tMs);
    const rollDeg = s.roll.filter(m.rollDeg, tMs);

    const ext = m.extension.map((e, i) => clamp(s.ext[i]!.filter(e, tMs), 0, 1));
    const pose = s.pose.update(m.curlDeg, tMs);
    const { mask, stableMask } = pose;
    const fingers = {} as Record<FingerName, FingerState>;
    FINGER_NAMES.forEach((name, i) => {
      // Index..pinky follow the classified pose so they can never contradict it.
      const up = i === 0 ? s.thumbUp.update(ext[0]!, tMs) : ((stableMask >> (i - 1)) & 1) === 1;
      fingers[name] = { extension: ext[i]!, up };
    });

    const spread = clamp(s.spread.filter(ramp(m.spreadDeg, cfg.spread.togetherDeg, cfg.spread.splayedDeg), tMs), 0, 1);
    const size = Math.exp(s.logSize.filter(Math.log(Math.max(m.size, 1e-6)), tMs));
    const distanceM = distanceFromSize(size, cfg.depth);

    const pinchDistance = Math.max(0, s.pinch.filter(m.pinchImageFh / size, tMs));
    const indexCurl = s.pinchCurl.filter(m.curlDeg[0], tMs);
    const pinchable = indexCurl >= cfg.pinch.minIndexCurlDeg && indexCurl <= cfg.pinch.maxIndexCurlDeg;
    // Outside the index curl range the trigger sees "far apart", so the minimum hold time still applies.
    const pinchActive = s.pinchOn.update(pinchable ? pinchDistance : Infinity, tMs);

    // Velocity only from consecutive, continuous detections: no derivative across a dropout or jump.
    let vx = 0;
    let vy = 0;
    let kvx = 0;
    let kvy = 0;
    if (continuous && wasDetected && s.velPrev && tMs > s.velPrev.tMs) {
      const dt = (tMs - s.velPrev.tMs) / 1000;
      vx = s.vx.filter((rawX - s.velPrev.x) / dt, dt);
      vy = s.vy.filter((rawY - s.velPrev.y) / dt, dt);
      kvx = s.kx.filter((m.knuckle.x - s.velPrev.kx) / dt, dt);
      kvy = s.ky.filter((m.knuckle.y - s.velPrev.ky) / dt, dt);
    } else {
      s.vx.reset();
      s.vy.reset();
      s.kx.reset();
      s.ky.reset();
      s.sustained.reset();
      s.velValidSinceMs = tMs;
    }
    s.velPrev = { x: rawX, y: rawY, kx: m.knuckle.x, ky: m.knuckle.y, tMs };
    const speed = Math.hypot(vx, vy);
    const norm = size > 1e-6 ? 1 / size : 0;
    const speedNorm = speed * norm;
    const knuckleSpeed = Math.hypot(kvx, kvy) * norm;
    const flickSpeed = speedNorm + cfg.flick.knuckleWeight * knuckleSpeed;
    const sustainedSpeed = s.sustained.update({ tMs, x: rawX, y: rawY, kx: m.knuckle.x, ky: m.knuckle.y, size: m.size });
    const eligible = this.present && tMs - s.velValidSinceMs >= cfg.flick.warmupMs;
    // Direction of the knuckles' own image motion: palm travel plus the bend at the wrist.
    const flick = s.flick.update(flickSpeed, sustainedSpeed, vx + kvx, vy + kvy, tMs, eligible);

    this.last = {
      slot: this.slot,
      present: this.present,
      detected: true,
      presentMs: this.present ? tMs - this.presentSinceMs : 0,
      lostMs: 0,
      handedness: hand.handedness,
      score: hand.score,
      x,
      y,
      fingers,
      pose: {
        mask,
        count: popcount4(mask),
        stableMask,
        stableCount: popcount4(stableMask),
        stableForMs: s.pose.heldMs(tMs),
        distance: pose.distance,
        margin: pose.margin,
        confidence: pose.confidence,
      },
      pinch: {
        distance: pinchDistance,
        distance3d: m.pinchDistance,
        amount: ramp(pinchDistance, cfg.pinch.openRatio, cfg.pinch.closedRatio),
        active: pinchActive,
      },
      rollDeg,
      openness: openness(ext, cfg.openness.thumbWeight),
      spread,
      depth: {
        scale: m.scale,
        size,
        distanceM,
        depth: ramp(distanceM, cfg.depth.nearM, cfg.depth.farM),
      },
      facing: clamp(s.facing.filter(m.facing, tMs), -1, 1),
      pitchDeg: s.pitch.filter(m.pitchDeg, tMs),
      velocity: { x: vx, y: vy, speed, speedNorm, knuckleSpeed, flickSpeed, sustainedSpeed },
    };
    if (!flick) return null;
    return { slot: this.slot, ...flick, timestamp: tMs };
  }

  /** No detection this frame but still within the hold time: values hold, velocity reads 0. */
  miss(tMs: number): void {
    this.detected = false;
    this.motion.flick.update(0, 0, 0, 0, tMs, false);
  }

  features(tMs: number): HandFeatures | null {
    if (!this.last) return null;
    return {
      ...this.last,
      slot: this.slot,
      detected: this.detected,
      presentMs: this.present ? tMs - this.presentSinceMs : 0,
      lostMs: this.detected ? 0 : tMs - this.lastSeenMs,
      pose: { ...this.last.pose, stableForMs: this.motion.pose.heldMs(tMs) },
      velocity: this.detected
        ? this.last.velocity
        : { x: 0, y: 0, speed: 0, speedNorm: 0, knuckleSpeed: 0, flickSpeed: 0, sustainedSpeed: 0 },
    };
  }
}

export class FeatureExtractor {
  private readonly cfg: FeatureConfig;
  private readonly prototypes: readonly PreparedPrototype[];
  private tracks: Record<Slot, HandTrack | null> = { left: null, right: null };
  private lastFlick: Record<Slot, FlickEvent | null> = { left: null, right: null };
  private prev: { tMs: number; mediaTime: number; mirrored: boolean; aspect: number } | null = null;
  private pendingReset: ResetReason | null = null;

  constructor(cfg: FeatureConfig = DEFAULT_FEATURE_CONFIG) {
    this.cfg = cfg;
    this.prototypes = preparePrototypes(cfg.pose);
  }

  /** Drops all state, e.g. on a source change. The next frame reports reset = 'manual'. */
  reset(): void {
    this.clear();
    this.prev = null;
    this.pendingReset = 'manual';
  }

  /** `aspect` = video width / height (display pixels), needed to make x and y comparable. */
  update(frame: HandFrame, aspect: number): FeatureFrame {
    const cfg = this.cfg;
    const t = frame.timestamp;
    const asp = aspect > 0 && Number.isFinite(aspect) ? aspect : DEFAULT_ASPECT;

    const reason = this.pendingReset ?? this.discontinuity(frame, asp);
    this.pendingReset = null;
    if (reason) this.clear();
    const dtFrameMs = this.prev && !reason ? t - this.prev.tMs : 0;
    this.prev = { tMs: t, mediaTime: frame.mediaTime, mirrored: frame.mirrored, aspect: asp };

    for (const slot of SLOTS) {
      const tr = this.tracks[slot];
      if (tr && t - tr.lastSeenMs > cfg.presence.holdMs) this.tracks[slot] = null;
    }

    const usable = frame.hands.filter(isUsableHand);
    const allMeasures = usable.map((h) =>
      measureHand(h, { aspect: asp, mirrored: frame.mirrored, handedness: h.handedness }, cfg),
    );
    const candidates = usable.map((h, i) => {
      const m = allMeasures[i]!;
      return { x: m.palmX * asp, y: m.palmY, size: m.size, score: h.score };
    });
    const keep = dedupeDetections(candidates, cfg.slots)
      .sort((a, b) => usable[b]!.score - usable[a]!.score)
      .slice(0, MAX_HANDS);
    const hands = keep.map((i) => usable[i]!);
    const measures = keep.map((i) => allMeasures[i]!);
    const dets: SlotDetection[] = keep.map((i) => {
      const c = candidates[i]!;
      return { handedness: usable[i]!.handedness, x: c.x, y: c.y };
    });
    const assignment = assignSlots(
      { left: this.tracks.left?.asSlotTrack() ?? null, right: this.tracks.right?.asSlotTrack() ?? null },
      dets,
      { tMs: t, aspect: asp, mirrored: frame.mirrored },
      cfg.slots,
    );

    const fired: Array<{ track: HandTrack; event: FlickEvent }> = [];
    for (const slot of SLOTS) {
      const match = assignment[slot];
      let tr = this.tracks[slot];
      if (!match) {
        if (!tr) continue;
        // A hand that is still appearing must be detected on consecutive frames.
        if (!tr.present) this.tracks[slot] = null;
        else tr.miss(t);
        continue;
      }
      const hand = hands[match.detection]!;
      const continuous = !!tr && match.continuous;
      if (!tr) {
        tr = new HandTrack(slot, t, hand.handedness, cfg, this.prototypes);
        this.tracks[slot] = tr;
      }
      tr.observe(hand, t, dtFrameMs);
      const measured = measures[match.detection]!;
      // Facing was measured with this frame's label; the track's smoothed label rides out flips.
      const m = tr.chirality === hand.handedness ? measured : { ...measured, facing: -measured.facing };
      const event = tr.ingest(m, hand, t, asp, continuous);
      if (event) fired.push({ track: tr, event });
    }

    for (const slot of SLOTS) {
      const tr = this.tracks[slot];
      const other = otherSlot(slot);
      if (tr && tr.detected && shouldMoveSlot(tr.mismatchMs, this.tracks[other] !== null, cfg.slots)) {
        this.tracks[other] = tr;
        this.tracks[slot] = null;
        tr.slot = other;
        tr.mismatchMs = 0;
      }
    }

    const flicks: FlickEvent[] = fired.map(({ track, event }) => {
      // Use the slot after any correction above.
      const f = { ...event, slot: track.slot };
      this.lastFlick[f.slot] = f;
      return f;
    });

    const left = this.tracks.left?.features(t) ?? null;
    const right = this.tracks.right?.features(t) ?? null;
    const handDistance =
      left?.present && right?.present ? Math.hypot((left.x - right.x) * asp, left.y - right.y) : null;

    return {
      timestamp: t,
      mediaTime: frame.mediaTime,
      aspect: asp,
      mirrored: frame.mirrored,
      reset: reason,
      hands: { left, right },
      handDistance,
      flicks,
      lastFlick: { ...this.lastFlick },
    };
  }

  private discontinuity(frame: HandFrame, aspect: number): ResetReason | null {
    const p = this.prev;
    if (!p) return null;
    const d = this.cfg.discontinuity;
    if (frame.mediaTime < p.mediaTime - d.mediaTimeBackSec) return 'loop';
    if (frame.timestamp - p.tMs > d.gapMs || frame.timestamp <= p.tMs) return 'gap';
    if (frame.mirrored !== p.mirrored) return 'mirror';
    if (Math.abs(aspect - p.aspect) > 1e-3) return 'aspect';
    return null;
  }

  private clear(): void {
    this.tracks = { left: null, right: null };
    this.lastFlick = { left: null, right: null };
  }
}
