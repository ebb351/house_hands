// Pure HUD geometry: the targeting bracket around a hand, where its readout
// block goes (beside the bracket on the hand's outer side, flipped and
// clamped so it stays in the picture), fingertip tag positions, the docked
// position of a hand that is out of frame, and which tracked hand belongs to
// which slot. All lengths in CSS px unless stated.

import type { FeatureFrame, FingerName, Slot } from '../features/types';
import type { Point3, TrackedHand } from '../tracking/types';
import type { Rect } from './layout';

export interface Pt {
  x: number;
  y: number;
}

export interface Size {
  width: number;
  height: number;
}

/**
 * Bounding box of `pts`, padded by `padFrac` of its larger side (at least
 * `minPad`), and grown to at least `minSize` square around its centre.
 */
export function bracketBox(pts: readonly Pt[], padFrac = 0.12, minPad = 10, minSize = 40): Rect {
  if (pts.length === 0) return { x: 0, y: 0, width: 0, height: 0 };
  let x0 = Infinity;
  let y0 = Infinity;
  let x1 = -Infinity;
  let y1 = -Infinity;
  for (const p of pts) {
    if (p.x < x0) x0 = p.x;
    if (p.x > x1) x1 = p.x;
    if (p.y < y0) y0 = p.y;
    if (p.y > y1) y1 = p.y;
  }
  const pad = Math.max(minPad, padFrac * Math.max(x1 - x0, y1 - y0));
  let w = x1 - x0 + 2 * pad;
  let h = y1 - y0 + 2 * pad;
  const cx = (x0 + x1) / 2;
  const cy = (y0 + y1) / 2;
  w = Math.max(w, minSize);
  h = Math.max(h, minSize);
  return { x: cx - w / 2, y: cy - h / 2, width: w, height: h };
}

/**
 * Exponential smoothing of a box's edges, so the bracket does not jitter
 * with the landmarks. Snaps when the box jumps by more than its own size (a
 * hand re-acquired elsewhere) or after a gap.
 */
export class BoxSmoother {
  private box: Rect | null = null;

  constructor(private readonly tauMs = 70) {}

  update(target: Rect, dtMs: number): Rect {
    const b = this.box;
    if (!b || dtMs > 500 || Math.abs(target.x + target.width / 2 - (b.x + b.width / 2)) > Math.max(b.width, target.width) || Math.abs(target.y + target.height / 2 - (b.y + b.height / 2)) > Math.max(b.height, target.height)) {
      this.box = { ...target };
      return this.box;
    }
    const k = 1 - Math.exp(-Math.max(0, dtMs) / this.tauMs);
    const x0 = b.x + (target.x - b.x) * k;
    const y0 = b.y + (target.y - b.y) * k;
    const x1 = b.x + b.width + (target.x + target.width - (b.x + b.width)) * k;
    const y1 = b.y + b.height + (target.y + target.height - (b.y + b.height)) * k;
    this.box = { x: x0, y: y0, width: x1 - x0, height: y1 - y0 };
    return this.box;
  }

  reset(): void {
    this.box = null;
  }

  get current(): Rect | null {
    return this.box;
  }
}

export type HSide = 'left' | 'right';

export interface Placement extends Pt {
  /** Side of the bracket the block ended up on. */
  side: HSide;
  /** True when it fitted on neither side and was clamped over the bracket. */
  overlaps: boolean;
}

/** The outer side of a hand in a selfie view: the left hand's readout goes left, the right's right. */
export function outerSide(slot: Slot): HSide {
  return slot === 'left' ? 'left' : 'right';
}

/**
 * Where to put a `size` block beside `box`: on `prefer` side with `gap`, top
 * aligned with the box; on the other side if it does not fit; clamped
 * vertically, and horizontally as a last resort, to stay inside `bounds`.
 */
export function placeReadout(box: Rect, size: Size, prefer: HSide, bounds: Rect, gap = 10): Placement {
  const leftX = box.x - gap - size.width;
  const rightX = box.x + box.width + gap;
  const fitsLeft = leftX >= bounds.x;
  const fitsRight = rightX + size.width <= bounds.x + bounds.width;
  let side: HSide = prefer;
  if (prefer === 'left' && !fitsLeft && fitsRight) side = 'right';
  if (prefer === 'right' && !fitsRight && fitsLeft) side = 'left';
  const fits = side === 'left' ? fitsLeft : fitsRight;
  let x = side === 'left' ? leftX : rightX;
  x = clamp(x, bounds.x, bounds.x + bounds.width - size.width);
  const y = clamp(box.y, bounds.y, bounds.y + bounds.height - size.height);
  return { x, y, side, overlaps: !fits };
}

/** A tag of `size` placed above the box at its outer corner, or below it when there is no room above; clamped to bounds. */
export function placeHeader(box: Rect, size: Size, side: HSide, bounds: Rect, gap = 4): Pt & { below: boolean } {
  const above = box.y - gap - size.height;
  const below = above < bounds.y;
  const y = below ? Math.min(box.y + box.height + gap, bounds.y + bounds.height - size.height) : above;
  const x = side === 'left' ? box.x : box.x + box.width - size.width;
  return { x: clamp(x, bounds.x, bounds.x + bounds.width - size.width), y: clamp(y, bounds.y, bounds.y + bounds.height - size.height), below };
}

/** Bottom corner on the slot's side for a docked readout of `size`. */
export function dockPosition(slot: Slot, size: Size, bounds: Rect, margin = 10): Pt {
  const x = slot === 'left' ? bounds.x + margin : bounds.x + bounds.width - margin - size.width;
  return { x: Math.max(bounds.x, x), y: Math.max(bounds.y, bounds.y + bounds.height - margin - size.height) };
}

/** Fingertip and the joint below it (MediaPipe hand landmark indices). */
export const FINGERTIPS: Readonly<Record<FingerName, { tip: number; below: number }>> = {
  thumb: { tip: 4, below: 3 },
  index: { tip: 8, below: 7 },
  middle: { tip: 12, below: 11 },
  ring: { tip: 16, below: 15 },
  pinky: { tip: 20, below: 19 },
};

/**
 * Tag anchor for each fingertip: `offset` beyond the tip along the finger's
 * last bone (tip minus the joint below it), so tags sit past the fingertips
 * whatever the hand's rotation. null for a finger whose landmarks are missing.
 */
export function fingertipTags(pts: readonly Pt[], offset: number): Record<FingerName, Pt | null> {
  const out = {} as Record<FingerName, Pt | null>;
  for (const [name, idx] of Object.entries(FINGERTIPS) as Array<[FingerName, { tip: number; below: number }]>) {
    const tip = pts[idx.tip];
    const below = pts[idx.below];
    if (!tip || !below) {
      out[name] = null;
      continue;
    }
    const dx = tip.x - below.x;
    const dy = tip.y - below.y;
    const len = Math.hypot(dx, dy);
    out[name] = len > 1e-6 ? { x: tip.x + (dx / len) * offset, y: tip.y + (dy / len) * offset } : { x: tip.x, y: tip.y - offset };
  }
  return out;
}

/** Keep a `size` box centred on `p` inside `bounds` (returns its top-left). */
export function clampCentred(p: Pt, size: Size, bounds: Rect): Pt {
  return {
    x: clamp(p.x - size.width / 2, bounds.x, bounds.x + bounds.width - size.width),
    y: clamp(p.y - size.height / 2, bounds.y, bounds.y + bounds.height - size.height),
  };
}

/** Palm centre as the feature layer defines it: mean of the wrist and the four finger knuckles (display units). */
export function palmCentre(landmarks: readonly Point3[]): Pt | null {
  let x = 0;
  let y = 0;
  let n = 0;
  for (const i of [0, 5, 9, 13, 17]) {
    const p = landmarks[i];
    if (!p) continue;
    x += p.x;
    y += p.y;
    n++;
  }
  return n > 0 ? { x: x / n, y: y / n } : null;
}

/**
 * Which tracked hand belongs to which slot: the slots come from the feature
 * layer (stable over handedness-label flips), so the HUD pins by slot, not by
 * the tracker's label. Each slot whose hand was detected this frame gets the
 * tracked hand whose palm centre is nearest its (smoothed) palm centre; with
 * two of each, the pairing with the smaller total distance wins. Returns
 * indices into `hands`.
 */
export function matchSlots(hands: readonly TrackedHand[], features: FeatureFrame | null, aspect = 16 / 9): Record<Slot, number | null> {
  const out: Record<Slot, number | null> = { left: null, right: null };
  if (!features || hands.length === 0) return out;
  const centres = hands.map((h) => palmCentre(h.landmarks));
  const dist = (slot: Slot, i: number): number => {
    const f = features.hands[slot];
    const c = centres[i];
    if (!f || !c) return Infinity;
    return Math.hypot((f.x - c.x) * aspect, f.y - c.y);
  };
  const want = (['left', 'right'] as Slot[]).filter((s) => features.hands[s]?.detected);
  if (want.length === 0) return out;
  if (want.length === 1 || hands.length === 1) {
    const used = new Set<number>();
    // Closest pairs first.
    const pairs: Array<{ s: Slot; i: number; d: number }> = [];
    for (const s of want) for (let i = 0; i < hands.length; i++) pairs.push({ s, i, d: dist(s, i) });
    pairs.sort((a, b) => a.d - b.d);
    for (const p of pairs) {
      if (out[p.s] !== null || used.has(p.i) || !Number.isFinite(p.d)) continue;
      out[p.s] = p.i;
      used.add(p.i);
    }
    return out;
  }
  // Two slots, two or more hands: try both pairings of the two nearest.
  let best = Infinity;
  for (let a = 0; a < hands.length; a++) {
    for (let b = 0; b < hands.length; b++) {
      if (a === b) continue;
      const d = dist('left', a) + dist('right', b);
      if (d < best) {
        best = d;
        out.left = a;
        out.right = b;
      }
    }
  }
  return out;
}

function clamp(v: number, lo: number, hi: number): number {
  return hi < lo ? lo : Math.min(hi, Math.max(lo, v));
}
