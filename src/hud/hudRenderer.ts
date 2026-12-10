// The phase 5 HUD, drawn on the overlay canvas above the edge light
// (OVERVIEW section 6): per hand a targeting bracket, a wireframe skeleton,
// fingertip tags, a header tag and a readout block pinned beside the hand; a
// hand that is not in frame docks its readout in the bottom corner on its
// side. White lines, monospace caps; the left hand's accent is kick red, the
// right hand's the current chord colour. The phase 2 feature panels and the
// tracking stats are drawn too while `debug` is set (the I key).
//
// Thin: content comes from handReadout.ts, geometry from geometry.ts.

import { SLOTS, type FeatureFrame, type FingerName, type Slot } from '../features/types';
import { HAND_CONNECTIONS, type HandFrame, type Point3 } from '../tracking/types';
import { drawPanel, formatPanel, PANEL_CHARS, SLOT_LINES } from './featurePanel';
import { BoxSmoother, bracketBox, clampCentred, dockPosition, fingertipTags, outerSide, placeHeader, placeReadout, type Pt, type Size } from './geometry';
import type { FingerTag, HudReadout, HudRow } from './handReadout';
import { panelLayout, type Rect } from './layout';

export interface HudStats {
  fps: number;
  inferenceMs: number;
  hands: number;
  delegate: string;
  source: string;
}

export interface HudHand {
  slot: Slot;
  /** This slot's landmarks in display units (0..1), or null: not pinned, the readout docks. */
  landmarks: readonly Point3[] | null;
  readout: HudReadout;
  tags: Record<FingerName, FingerTag>;
}

export interface HudScene {
  nowMs: number;
  hands: readonly HudHand[];
  /** CSS colours. */
  accent: Record<Slot, string>;
  /** Transport readout items (handReadout.transportReadout). */
  transport: readonly string[];
  /** Feature panels and tracking stats (the I key); null = hidden. */
  debug: { frame: HandFrame | null; stats: HudStats; features: FeatureFrame | null } | null;
}

const FONT_STACK = 'ui-monospace, SFMono-Regular, Menlo, Consolas, monospace';
const WHITE = 'rgba(236, 240, 244, 0.95)';
const WHITE_DIM = 'rgba(220, 226, 232, 0.55)';
const LINE = 'rgba(240, 244, 248, 0.9)';
const BACKING = 'rgba(3, 5, 8, 0.64)';
const AMBER = '#f0b030';
const DEBUG_COLOURS: Record<Slot, string> = { left: '#3fd0ff', right: '#ffb03f' };
/** Columns of a readout block, in characters: label, value, gauge. */
const COLS = { label: 10, value: 10, gauge: 7 } as const;
/** A pinned hand keeps its last landmarks this long through a tracking dropout. */
const HOLD_MS = 200;
/** Space kept free under docked readouts, px. */
const DOCK_BOTTOM_CLEAR = 22;

export class HudRenderer {
  private readonly ctx: CanvasRenderingContext2D;
  private w = 0;
  private h = 0;
  private font = 11;
  private cw = 6.6;
  private lineH = 16;
  private readonly smoothers: Record<Slot, BoxSmoother> = { left: new BoxSmoother(), right: new BoxSmoother() };
  private readonly held: Record<Slot, { pts: readonly Point3[]; ms: number } | null> = { left: null, right: null };
  private lastMs: number | null = null;

  constructor(private readonly canvas: HTMLCanvasElement) {
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('2D canvas context unavailable');
    this.ctx = ctx;
  }

  /** Size of the picture in CSS px; the backing store is scaled by dpr. */
  resize(cssWidth: number, cssHeight: number, dpr: number): void {
    this.w = cssWidth;
    this.h = cssHeight;
    this.canvas.width = Math.round(cssWidth * dpr);
    this.canvas.height = Math.round(cssHeight * dpr);
    this.ctx.setTransform(this.canvas.width / Math.max(cssWidth, 1), 0, 0, this.canvas.height / Math.max(cssHeight, 1), 0, 0);
    this.font = Math.round(Math.min(13, Math.max(10, cssHeight / 40)));
    this.lineH = Math.round(this.font * 1.45);
    this.ctx.font = this.fontSpec();
    this.cw = this.ctx.measureText('M').width || this.font * 0.6;
  }

  clear(): void {
    this.ctx.clearRect(0, 0, this.w, this.h);
  }

  draw(scene: HudScene): void {
    const { ctx, w, h } = this;
    ctx.clearRect(0, 0, w, h);
    if (w <= 0 || h <= 0) return;
    const dt = this.lastMs === null ? 0 : scene.nowMs - this.lastMs;
    this.lastMs = scene.nowMs;
    const bounds: Rect = { x: 4, y: 4, width: w - 8, height: h - 8 };
    ctx.textBaseline = 'middle';
    ctx.textAlign = 'left';
    ctx.lineCap = 'butt';
    ctx.lineJoin = 'miter';

    for (const hand of scene.hands) {
      const pts = this.pinned(hand, scene.nowMs);
      const accent = scene.accent[hand.slot];
      if (pts) this.drawPinned(hand, pts, accent, bounds, dt);
      else {
        this.smoothers[hand.slot].reset();
        this.drawDocked(hand, accent, bounds);
      }
    }
    if (scene.debug) this.drawDebug(scene.debug);
    this.drawTransport(scene.transport, scene.debug !== null);
  }

  // -------------------------------------------------------------------------

  private fontSpec(bold = false): string {
    return `${bold ? '600 ' : ''}${this.font}px ${FONT_STACK}`;
  }

  /** Landmarks in px for a pinned hand (holding the last ones through a short dropout), else null. */
  private pinned(hand: HudHand, nowMs: number): Pt[] | null {
    let lm = hand.landmarks;
    if (lm && lm.length >= 21) this.held[hand.slot] = { pts: lm, ms: nowMs };
    else {
      const held = this.held[hand.slot];
      lm = held && nowMs - held.ms <= HOLD_MS && hand.readout.state !== 'OUT' ? held.pts : null;
    }
    if (!lm) return null;
    return lm.map((p) => ({ x: p.x * this.w, y: p.y * this.h }));
  }

  private drawPinned(hand: HudHand, pts: Pt[], accent: string, bounds: Rect, dt: number): void {
    const { ctx } = this;
    const r = hand.readout;
    const dim = r.state === 'OVERRIDE' || r.state === 'OUT';
    const box = this.smoothers[hand.slot].update(bracketBox(pts, 0.12, 10, 48), dt);
    ctx.save();
    ctx.globalAlpha = dim ? 0.45 : 1;
    this.drawSkeleton(pts);
    this.drawBracket(box, accent);
    this.drawFingerTags(hand, pts, accent, bounds);

    const side = outerSide(hand.slot);
    const header = this.headerSize(r);
    const hp = placeHeader(box, header, side, bounds);
    this.drawHeader(r, hp, accent);

    const size = this.blockSize(r);
    const p = placeReadout(box, size, side, bounds, 12);
    // Leader from the bracket's edge to the block.
    const ly = Math.min(Math.max(p.y + this.lineH / 2 + 4, box.y), box.y + box.height);
    const bx = p.side === 'left' ? box.x : box.x + box.width;
    const blockEdge = p.side === 'left' ? p.x + size.width : p.x;
    if (!p.overlaps) {
      ctx.strokeStyle = 'rgba(240, 244, 248, 0.45)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(Math.round(bx) + 0.5, Math.round(ly) + 0.5);
      ctx.lineTo(Math.round(blockEdge) + 0.5, Math.round(ly) + 0.5);
      ctx.stroke();
    }
    this.drawBlock(r, p, size, accent, p.side);
    ctx.restore();
  }

  private drawDocked(hand: HudHand, accent: string, bounds: Rect): void {
    const { ctx } = this;
    const r = hand.readout;
    const header = this.headerSize(r);
    const size = this.blockSize(r);
    const total: Size = { width: Math.max(size.width, header.width), height: size.height + header.height + 3 };
    // Leave the bottom strip free for the guided-capture key hint (bottom right of the camera view).
    const dockBounds: Rect = { ...bounds, height: bounds.height - DOCK_BOTTOM_CLEAR };
    const at = dockPosition(hand.slot, total, dockBounds, 8);
    ctx.save();
    ctx.globalAlpha = r.state === 'OUT' ? 0.5 : r.state === 'OVERRIDE' ? 0.6 : 1;
    const hx = hand.slot === 'left' ? at.x : at.x + total.width - header.width;
    this.drawHeader(r, { x: hx, y: at.y }, accent);
    const bx = hand.slot === 'left' ? at.x : at.x + total.width - size.width;
    this.drawBlock(r, { x: bx, y: at.y + header.height + 3 }, size, accent, hand.slot === 'left' ? 'right' : 'left');
    ctx.restore();
  }

  // --- skeleton, bracket, tags ----------------------------------------------

  private drawSkeleton(pts: Pt[]): void {
    const { ctx } = this;
    ctx.strokeStyle = 'rgba(236, 240, 244, 0.5)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    for (const [a, b] of HAND_CONNECTIONS) {
      const pa = pts[a];
      const pb = pts[b];
      if (!pa || !pb) continue;
      ctx.moveTo(pa.x, pa.y);
      ctx.lineTo(pb.x, pb.y);
    }
    ctx.stroke();
    ctx.fillStyle = 'rgba(240, 244, 248, 0.85)';
    for (let i = 0; i < pts.length; i++) {
      const p = pts[i] as Pt;
      const s = i === 4 || i === 8 || i === 12 || i === 16 || i === 20 ? 2.4 : 1.6;
      ctx.fillRect(p.x - s / 2, p.y - s / 2, s, s);
    }
  }

  private drawBracket(b: Rect, accent: string): void {
    const { ctx } = this;
    const x0 = Math.round(b.x) + 0.5;
    const y0 = Math.round(b.y) + 0.5;
    const x1 = Math.round(b.x + b.width) - 0.5;
    const y1 = Math.round(b.y + b.height) - 0.5;
    const len = Math.round(Math.min(26, Math.max(9, Math.min(b.width, b.height) * 0.2)));
    ctx.strokeStyle = LINE;
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    for (const [cx, cy, dx, dy] of [
      [x0, y0, 1, 1],
      [x1, y0, -1, 1],
      [x0, y1, 1, -1],
      [x1, y1, -1, -1],
    ] as const) {
      ctx.moveTo(cx + dx * len, cy);
      ctx.lineTo(cx, cy);
      ctx.lineTo(cx, cy + dy * len);
    }
    ctx.stroke();
    // Tick marks at the middle of each edge, pointing in.
    const mx = Math.round((x0 + x1) / 2) + 0.5;
    const my = Math.round((y0 + y1) / 2) + 0.5;
    const t = 5;
    ctx.lineWidth = 1;
    ctx.strokeStyle = 'rgba(240, 244, 248, 0.6)';
    ctx.beginPath();
    ctx.moveTo(mx, y0);
    ctx.lineTo(mx, y0 + t);
    ctx.moveTo(mx, y1);
    ctx.lineTo(mx, y1 - t);
    ctx.moveTo(x0, my);
    ctx.lineTo(x0 + t, my);
    ctx.moveTo(x1, my);
    ctx.lineTo(x1 - t, my);
    ctx.stroke();
    // Accent pips on the corners.
    ctx.fillStyle = accent;
    for (const [cx, cy] of [
      [x0, y0],
      [x1, y0],
      [x0, y1],
      [x1, y1],
    ] as const) {
      ctx.fillRect(cx - 1.5, cy - 1.5, 3, 3);
    }
  }

  private drawFingerTags(hand: HudHand, pts: Pt[], accent: string, bounds: Rect): void {
    const { ctx } = this;
    const anchors = fingertipTags(pts, Math.round(this.font * 1.1));
    const small = Math.max(9, this.font - 2);
    ctx.font = `600 ${small}px ${FONT_STACK}`;
    ctx.textAlign = 'center';
    for (const f of ['thumb', 'index', 'middle', 'ring', 'pinky'] as FingerName[]) {
      const a = anchors[f];
      const tag = hand.tags[f];
      if (!a) continue;
      if (tag.label === '') {
        // A diamond marker (right hand: chord-pose fingers).
        const s = 4;
        ctx.beginPath();
        ctx.moveTo(a.x, a.y - s);
        ctx.lineTo(a.x + s, a.y);
        ctx.lineTo(a.x, a.y + s);
        ctx.lineTo(a.x - s, a.y);
        ctx.closePath();
        if (tag.lit) {
          ctx.fillStyle = accent;
          ctx.fill();
        } else {
          ctx.fillStyle = 'rgba(3, 5, 8, 0.55)';
          ctx.fill();
          ctx.strokeStyle = 'rgba(236, 240, 244, 0.5)';
          ctx.lineWidth = 1;
          ctx.stroke();
        }
        continue;
      }
      const tw = Math.ceil(ctx.measureText(tag.label).width) + 6;
      const size: Size = { width: tw, height: small + 5 };
      const p = clampCentred(a, size, bounds);
      if (tag.lit) {
        ctx.fillStyle = accent;
        ctx.fillRect(p.x, p.y, size.width, size.height);
        ctx.fillStyle = '#07090c';
      } else {
        ctx.fillStyle = 'rgba(3, 5, 8, 0.6)';
        ctx.fillRect(p.x, p.y, size.width, size.height);
        ctx.strokeStyle = 'rgba(236, 240, 244, 0.35)';
        ctx.lineWidth = 1;
        ctx.strokeRect(Math.round(p.x) + 0.5, Math.round(p.y) + 0.5, size.width - 1, size.height - 1);
        ctx.fillStyle = WHITE_DIM;
      }
      ctx.fillText(tag.label, p.x + size.width / 2, p.y + size.height / 2 + 0.5);
    }
    ctx.textAlign = 'left';
  }

  // --- header and readout block ---------------------------------------------

  private headerParts(r: HudReadout): { id: string; role: string; state: string } {
    return { id: ` ${r.hand} `, role: ` ${r.role} `, state: r.state === 'OUT' ? ' NO HAND ' : ` ${r.state} ` };
  }

  private headerSize(r: HudReadout): Size {
    const p = this.headerParts(r);
    return { width: Math.ceil((p.id.length + p.role.length + p.state.length) * this.cw), height: this.lineH };
  }

  private drawHeader(r: HudReadout, at: Pt, accent: string): void {
    const { ctx, cw, lineH } = this;
    const p = this.headerParts(r);
    const x = Math.round(at.x);
    const y = Math.round(at.y);
    const idW = p.id.length * cw;
    const roleW = p.role.length * cw;
    const stateW = p.state.length * cw;
    ctx.font = this.fontSpec(true);
    ctx.fillStyle = BACKING;
    ctx.fillRect(x, y, idW + roleW + stateW, lineH);
    ctx.fillStyle = accent;
    ctx.fillRect(x, y, idW, lineH);
    ctx.fillStyle = '#07090c';
    ctx.fillText(p.id, x, y + lineH / 2 + 0.5);
    ctx.fillStyle = WHITE;
    ctx.fillText(p.role, x + idW, y + lineH / 2 + 0.5);
    const stateColour = r.state === 'ACTIVE' ? accent : r.state === 'OVERRIDE' ? AMBER : r.state === 'DECAY' ? WHITE : WHITE_DIM;
    ctx.fillStyle = stateColour;
    ctx.fillText(p.state, x + idW + roleW, y + lineH / 2 + 0.5);
    // Underline in the state colour.
    ctx.fillRect(x + idW + roleW, y + lineH - 1, stateW, 1);
  }

  private blockSize(r: HudReadout): Size {
    const pad = Math.round(this.font * 0.6);
    const rows = r.rows.length + (r.decay !== null ? 1 : 0);
    return {
      width: Math.ceil((COLS.label + COLS.value + COLS.gauge) * this.cw + 2 * pad),
      height: rows * this.lineH + 2 * pad,
    };
  }

  private drawBlock(r: HudReadout, at: Pt, size: Size, accent: string, edge: 'left' | 'right'): void {
    const { ctx, cw, lineH } = this;
    const pad = Math.round(this.font * 0.6);
    const x = Math.round(at.x);
    const y = Math.round(at.y);
    ctx.fillStyle = BACKING;
    ctx.fillRect(x, y, size.width, size.height);
    // Accent bar on the side facing the hand, corner ticks.
    ctx.fillStyle = accent;
    ctx.fillRect(edge === 'right' ? x + size.width - 2 : x, y, 2, size.height);
    this.cornerTicks(x, y, size.width, size.height);

    ctx.font = this.fontSpec();
    const labelX = x + pad;
    const valueX = labelX + COLS.label * cw;
    const gaugeX = valueX + COLS.value * cw;
    const gaugeW = COLS.gauge * cw - 2;
    r.rows.forEach((row, i) => {
      const cy = y + pad + i * lineH + lineH / 2;
      ctx.fillStyle = WHITE_DIM;
      ctx.fillText(row.label, labelX, cy + 0.5);
      this.drawValue(row, valueX, cy, accent, row.gauge ? COLS.value - 1 : COLS.value + COLS.gauge - 1);
      if (row.gauge) this.drawGauge(row, gaugeX, cy, gaugeW, accent);
    });
    if (r.decay !== null) {
      const cy = y + pad + r.rows.length * lineH + lineH / 2;
      ctx.fillStyle = WHITE;
      ctx.fillText('DECAY', labelX, cy + 0.5);
      const bw = size.width - 2 * pad - COLS.label * cw;
      const bh = Math.max(3, Math.round(lineH * 0.32));
      ctx.strokeStyle = 'rgba(240, 244, 248, 0.5)';
      ctx.lineWidth = 1;
      ctx.strokeRect(Math.round(valueX) + 0.5, Math.round(cy - bh / 2) + 0.5, Math.round(bw) - 1, bh);
      ctx.fillStyle = WHITE;
      ctx.fillRect(Math.round(valueX) + 1, Math.round(cy - bh / 2) + 1, Math.max(0, (bw - 2) * r.decay), bh - 1);
      // Tick at the landing.
      ctx.fillRect(Math.round(valueX + bw) - 1, Math.round(cy - bh / 2) - 2, 1, bh + 4);
    }
  }

  private drawValue(row: HudRow, x: number, cy: number, accent: string, maxChars: number): void {
    const { ctx, cw } = this;
    if (row.segments) {
      row.segments.forEach((s, i) => {
        ctx.fillStyle = s.on ? accent : 'rgba(220, 226, 232, 0.28)';
        ctx.font = this.fontSpec(s.on);
        ctx.fillText(s.text, x + i * cw * 1.6, cy + 0.5);
      });
      ctx.font = this.fontSpec();
      return;
    }
    const text = row.value.length > maxChars ? `${row.value.slice(0, maxChars - 1)}…` : row.value;
    ctx.fillStyle = row.lit ? accent : WHITE;
    if (row.lit) ctx.font = this.fontSpec(true);
    ctx.fillText(text, x, cy + 0.5);
    if (row.lit) ctx.font = this.fontSpec();
  }

  private drawGauge(row: HudRow, x: number, cy: number, w: number, accent: string): void {
    const { ctx } = this;
    const g = row.gauge;
    if (!g) return;
    const h = Math.max(4, Math.round(this.lineH * 0.34));
    const y = Math.round(cy - h / 2);
    const x0 = Math.round(x);
    const v = Number.isFinite(g.value) ? g.value : 0;
    if (g.cells && g.cells > 1) {
      const gap = 2;
      const cwid = (w - gap * (g.cells - 1)) / g.cells;
      const on = Math.min(g.cells - 1, Math.max(0, Math.floor(v * g.cells)));
      for (let i = 0; i < g.cells; i++) {
        const cx = Math.round(x0 + i * (cwid + gap));
        if (i === on) {
          ctx.fillStyle = accent;
          ctx.fillRect(cx, y, Math.round(cwid), h);
        } else {
          ctx.strokeStyle = 'rgba(240, 244, 248, 0.35)';
          ctx.lineWidth = 1;
          ctx.strokeRect(cx + 0.5, y + 0.5, Math.round(cwid) - 1, h - 1);
        }
      }
      return;
    }
    ctx.strokeStyle = 'rgba(240, 244, 248, 0.4)';
    ctx.lineWidth = 1;
    ctx.strokeRect(x0 + 0.5, y + 0.5, Math.round(w) - 1, h - 1);
    ctx.fillStyle = accent;
    const inner = Math.round(w) - 2;
    if (g.signed) {
      const mid = x0 + 1 + inner / 2;
      const fw = (Math.max(-1, Math.min(1, v)) * inner) / 2;
      ctx.fillRect(Math.min(mid, mid + fw), y + 1, Math.abs(fw), h - 2);
      ctx.fillStyle = WHITE;
      ctx.fillRect(Math.round(mid), y - 2, 1, h + 4);
    } else {
      ctx.fillRect(x0 + 1, y + 1, Math.max(0, Math.min(1, v)) * inner, h - 2);
    }
  }

  private cornerTicks(x: number, y: number, w: number, h: number): void {
    const { ctx } = this;
    const t = 5;
    ctx.strokeStyle = 'rgba(240, 244, 248, 0.7)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    const x0 = x + 0.5;
    const y0 = y + 0.5;
    const x1 = x + w - 0.5;
    const y1 = y + h - 0.5;
    ctx.moveTo(x0, y0 + t);
    ctx.lineTo(x0, y0);
    ctx.lineTo(x0 + t, y0);
    ctx.moveTo(x1 - t, y0);
    ctx.lineTo(x1, y0);
    ctx.lineTo(x1, y0 + t);
    ctx.moveTo(x0, y1 - t);
    ctx.lineTo(x0, y1);
    ctx.lineTo(x0 + t, y1);
    ctx.moveTo(x1 - t, y1);
    ctx.lineTo(x1, y1);
    ctx.lineTo(x1, y1 - t);
    ctx.stroke();
  }

  // --- transport and debug ----------------------------------------------------

  private drawTransport(items: readonly string[], debugShown: boolean): void {
    if (items.length === 0) return;
    const { ctx, cw, lineH } = this;
    const sep = '  ·  ';
    const text = items.join(sep);
    const pad = Math.round(this.font * 0.6);
    const width = Math.ceil(text.length * cw + 2 * pad);
    // Top-left; with the debug panels up (they own the top corners) it moves to the bottom centre.
    const x = debugShown ? Math.round((this.w - width) / 2) : 8;
    const y = debugShown ? Math.round(this.h - lineH - 8) : 8;
    ctx.font = this.fontSpec();
    ctx.fillStyle = BACKING;
    ctx.fillRect(x, y, width, lineH);
    this.cornerTicks(x, y, width, lineH);
    let cx = x + pad;
    items.forEach((it, i) => {
      ctx.fillStyle = i === 0 ? WHITE : WHITE_DIM;
      if (i === 0) ctx.font = this.fontSpec(true);
      ctx.fillText(it, cx, y + lineH / 2 + 0.5);
      if (i === 0) ctx.font = this.fontSpec();
      cx += it.length * cw;
      if (i < items.length - 1) {
        ctx.fillStyle = 'rgba(220, 226, 232, 0.3)';
        ctx.fillText(sep, cx, y + lineH / 2 + 0.5);
        cx += sep.length * cw;
      }
    });
  }

  private drawDebug(d: NonNullable<HudScene['debug']>): void {
    const ctx = this.ctx;
    ctx.font = `100px ${FONT_STACK}`;
    const charRatio = ctx.measureText('M').width / 100 || 0.6;
    const layout = panelLayout(this.w, this.h, { statsLines: 5, slotLines: SLOT_LINES, panelChars: PANEL_CHARS, charRatio });
    const s = d.stats;
    const lines = [`fps    ${s.fps.toFixed(1)}`, `infer  ${s.inferenceMs.toFixed(1)} ms`, `hands  ${s.hands}`, `deleg  ${s.delegate}`, `source ${s.source}`];
    const { fontPx, lineH, pad, stats } = layout;
    ctx.font = `${fontPx}px ${FONT_STACK}`;
    ctx.textBaseline = 'top';
    const width = Math.min(layout.panelWidth, Math.max(...lines.map((l) => ctx.measureText(l).width)) + 2 * pad);
    ctx.fillStyle = 'rgba(0, 0, 0, 0.6)';
    ctx.fillRect(stats.x, stats.y, width, lines.length * lineH + 2 * pad);
    ctx.fillStyle = '#e8e8e8';
    const offset = Math.round((lineH - fontPx) / 2);
    lines.forEach((l, i) => ctx.fillText(l, stats.x + pad, stats.y + pad + i * lineH + offset));
    if (d.features) {
      for (const slot of SLOTS) {
        const content = formatPanel(slot, d.features.hands[slot], d.features.lastFlick[slot], d.features.timestamp);
        drawPanel(ctx, content, layout[slot], layout, DEBUG_COLOURS[slot]);
      }
    }
    ctx.textBaseline = 'middle';
  }
}
