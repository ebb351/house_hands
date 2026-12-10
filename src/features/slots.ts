// Which detection feeds which hand slot. Position continuity is the main
// evidence; the handedness label is a weaker hint, so a label that flips for a
// frame or two never moves a tracked hand, and two hands with the same label
// still get one slot each.

import type { Handedness } from '../tracking/types';
import type { FeatureConfig } from './config';
import type { Slot } from './types';

/** What the assigner needs to know about an existing track. Positions in fh (aspect-corrected). */
export interface SlotTrack {
  x: number;
  y: number;
  /** Apparent palm length in fh, sets the gate radius. */
  size: number;
  /** Timestamp (ms) of the track's last detection. */
  lastSeenMs: number;
}

export interface SlotDetection {
  handedness: Handedness;
  /** Palm centre in fh (x = display x times aspect). */
  x: number;
  y: number;
}

export interface SlotMatch {
  /** Index into the detections array. */
  detection: number;
  /**
   * True when the detection continues the slot's existing track within the
   * plausible-motion gate. False for a new track or an implausible jump; the
   * caller resets that slot's filters.
   */
  continuous: boolean;
}

export type SlotAssignment = Record<Slot, SlotMatch | null>;

export interface SlotContext {
  tMs: number;
  /** Frame width in fh. */
  aspect: number;
  mirrored: boolean;
}

const UNASSIGNED_COST = 100;
/** Tie-breaker for new tracks: in a selfie view the left hand is on the left of the screen. */
const SIDE_PRIOR_COST = 0.05;
const MIN_GATE_SIZE = 0.02;

export const otherSlot = (s: Slot): Slot => (s === 'left' ? 'right' : 'left');

function matchCost(
  slot: Slot,
  track: SlotTrack | null,
  det: SlotDetection,
  ctx: SlotContext,
  cfg: FeatureConfig['slots'],
): { cost: number; continuous: boolean } {
  const label = det.handedness === slot ? 0 : cfg.labelPenalty;
  if (!track) {
    const onLeftOfScreen = det.x < ctx.aspect / 2;
    const expectedLeftOfScreen = slot === 'left' ? ctx.mirrored : !ctx.mirrored;
    const side = onLeftOfScreen === expectedLeftOfScreen ? 0 : SIDE_PRIOR_COST;
    return { cost: cfg.newTrackCost + label + side, continuous: false };
  }
  const dtSec = Math.max(0, (ctx.tMs - track.lastSeenMs) / 1000);
  const gate = Math.max(track.size, MIN_GATE_SIZE) * (cfg.gateBasePalms + cfg.gateMaxSpeedPalms * dtSec);
  const d = Math.hypot(det.x - track.x, det.y - track.y);
  if (d <= gate) return { cost: d / gate + label, continuous: true };
  return { cost: cfg.teleportCost + label, continuous: false };
}

/**
 * Picks the cheapest assignment of detections to the two slots. Every
 * detection that can get a slot gets one; with more than two detections the
 * extras are dropped. Costs (in units of the motion gate): distance/gate for a
 * continued track, `teleportCost` for a jump beyond the gate, `newTrackCost`
 * for an empty slot, plus `labelPenalty` when the label disagrees with the slot.
 */
export function assignSlots(
  tracks: Readonly<Record<Slot, SlotTrack | null>>,
  detections: readonly SlotDetection[],
  ctx: SlotContext,
  cfg: FeatureConfig['slots'],
): SlotAssignment {
  const n = detections.length;
  const costs: Record<Slot, Array<{ cost: number; continuous: boolean }>> = {
    left: detections.map((d) => matchCost('left', tracks.left, d, ctx, cfg)),
    right: detections.map((d) => matchCost('right', tracks.right, d, ctx, cfg)),
  };
  let best: SlotAssignment = { left: null, right: null };
  let bestCost = Infinity;
  for (let l = -1; l < n; l++) {
    for (let r = -1; r < n; r++) {
      if (l >= 0 && l === r) continue;
      const assigned = (l >= 0 ? 1 : 0) + (r >= 0 ? 1 : 0);
      let cost = (Math.min(n, 2) - assigned) * UNASSIGNED_COST;
      const lc = l >= 0 ? costs.left[l] : undefined;
      const rc = r >= 0 ? costs.right[r] : undefined;
      cost += (lc?.cost ?? 0) + (rc?.cost ?? 0);
      if (cost < bestCost - 1e-9) {
        bestCost = cost;
        best = {
          left: lc ? { detection: l, continuous: lc.continuous } : null,
          right: rc ? { detection: r, continuous: rc.continuous } : null,
        };
      }
    }
  }
  return best;
}

/**
 * Indices of detections to keep: the tracker sometimes reports one hand twice,
 * so a detection whose palm lies within `duplicatePalms` palm lengths of a
 * higher-scoring one is dropped. Positions and sizes in fh.
 */
export function dedupeDetections(
  dets: ReadonlyArray<{ x: number; y: number; size: number; score: number }>,
  cfg: FeatureConfig['slots'],
): number[] {
  const order = dets.map((_, i) => i).sort((a, b) => dets[b]!.score - dets[a]!.score);
  const kept: number[] = [];
  for (const i of order) {
    const d = dets[i]!;
    const dup = kept.some((k) => {
      const o = dets[k]!;
      return Math.hypot(d.x - o.x, d.y - o.y) < cfg.duplicatePalms * Math.max(d.size, o.size);
    });
    if (!dup) kept.push(i);
  }
  return kept.sort((a, b) => a - b);
}

/**
 * Time (ms) a track has carried the other side's label without interruption.
 * Any frame with the matching label clears it.
 */
export function nextMismatchMs(previousMs: number, slot: Slot, label: Handedness, dtMs: number): number {
  return label === slot ? 0 : previousMs + Math.max(0, dtMs);
}

/** A track persistently labelled as the other hand moves there, but only into a free slot. */
export function shouldMoveSlot(mismatchMs: number, otherSlotOccupied: boolean, cfg: FeatureConfig['slots']): boolean {
  return mismatchMs >= cfg.correctionMs && !otherSlotOccupied;
}
