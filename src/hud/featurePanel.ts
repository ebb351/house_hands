// Per-slot feature readout for the debug HUD: pure formatting plus a small
// canvas draw routine. Phase 5 replaces this view.

import { DEFAULT_FEATURE_CONFIG, type FeatureConfig } from '../features/config';
import { FINGER_NAMES, poseLabel, type FlickEvent, type HandFeatures, type Slot } from '../features/types';
import type { PanelLayout } from './layout';

export interface PanelBar {
  /** 0..1, or -1..1 when `signed` (drawn from the centre). */
  value: number;
  signed?: boolean;
  /** Optional tick at this position, 0..1 (e.g. a threshold). */
  mark?: number;
}

export interface PanelLine {
  text: string;
  bar?: PanelBar;
  /** Draw this line in the slot colour. */
  accent?: boolean;
}

export interface PanelContent {
  title: string;
  lines: PanelLine[];
  /** Hand not detected this frame (held values) or absent. */
  dim: boolean;
  /** A flick fired recently. */
  flash: boolean;
}

/** Text columns before the bar; the bar takes the rest of PANEL_CHARS. */
export const TEXT_CHARS = 21;
export const PANEL_CHARS = 30;
export const SLOT_LINES = 16;
const FLASH_MS = 300;
/** Speed (palm lengths/s) that fills the speed bar. */
const SPEED_BAR_FULL = 30;

const pad = (s: string, n: number) => (s.length >= n ? s.slice(0, n) : s + ' '.repeat(n - s.length));
const num = (v: number, digits = 2) => v.toFixed(digits);
const signed = (v: number, digits = 2) => (v >= 0 ? '+' : '') + v.toFixed(digits);

/** `flickCfg` scales the flick bar: full at fullSpeed, tick at onSpeed. */
export function formatPanel(
  slot: Slot,
  h: HandFeatures | null,
  lastFlick: FlickEvent | null,
  nowMs: number,
  flickCfg: FeatureConfig['flick'] = DEFAULT_FEATURE_CONFIG.flick,
): PanelContent {
  const name = slot === 'left' ? 'LEFT ' : 'RIGHT';
  const flash = !!lastFlick && nowMs - lastFlick.timestamp >= 0 && nowMs - lastFlick.timestamp < FLASH_MS;
  if (!h) {
    return { title: `${name} --  no hand`, lines: [], dim: true, flash: false };
  }
  const state = !h.present
    ? 'appearing'
    : h.detected
      ? `${(h.presentMs / 1000).toFixed(1)}s`
      : `held ${Math.round(h.lostMs)}ms`;
  const title = `${name} ${h.handedness === 'left' ? 'L' : 'R'} ${num(h.score)} ${state}`;

  const lines: PanelLine[] = FINGER_NAMES.map((f) => ({
    text: `${pad(f, 7)}${h.fingers[f].up ? 'UP' : '--'} ${num(h.fingers[f].extension)}`,
    bar: { value: h.fingers[f].extension },
    accent: h.fingers[f].up,
  }));
  const p = h.pose;
  lines.push({
    text: `pose   ${poseLabel(p.stableMask)} ${p.stableCount} c${num(p.confidence)}${p.mask !== p.stableMask ? ` >${poseLabel(p.mask)}` : ''}`,
    accent: true,
  });
  lines.push({
    text: `pinch  ${h.pinch.active ? 'ON ' : 'off'} ${num(h.pinch.distance)}`,
    bar: { value: h.pinch.amount },
    accent: h.pinch.active,
  });
  lines.push({ text: `roll   ${signed(h.rollDeg, 0)}deg`, bar: { value: h.rollDeg / 180, signed: true } });
  lines.push({ text: `open   ${num(h.openness)}`, bar: { value: h.openness } });
  lines.push({ text: `spread ${num(h.spread)}`, bar: { value: h.spread } });
  lines.push({ text: `depth  ${num(h.depth.depth)} ${num(h.depth.distanceM)}m`, bar: { value: h.depth.depth } });
  lines.push({ text: `facing ${signed(h.facing)} p${signed(h.pitchDeg, 0)}`, bar: { value: h.facing, signed: true } });
  lines.push({ text: `xy     ${num(h.x)} ${num(h.y)}` });
  lines.push({
    text: `speed  ${num(h.velocity.speedNorm, 1)} p/s`,
    bar: { value: Math.min(1, h.velocity.speedNorm / SPEED_BAR_FULL) },
  });
  // Live flick measure, then the last flick's direction and peak; capped so the text stays clear of the bar.
  const live = num(Math.min(h.velocity.flickSpeed, 99.9), 1);
  const flickBar: PanelBar = { value: h.velocity.flickSpeed / flickCfg.fullSpeed, mark: flickCfg.onSpeed / flickCfg.fullSpeed };
  lines.push(
    flash && lastFlick
      ? { text: `FLICK  ${live} ${lastFlick.direction.toUpperCase()} ${num(Math.min(lastFlick.peakSpeed, 99), 0)}`, bar: flickBar, accent: true }
      : { text: `flick  ${live} ${lastFlick ? `${lastFlick.direction} ${num(Math.min(lastFlick.peakSpeed, 99), 0)}` : '-'}`, bar: flickBar },
  );
  return { title, lines, dim: !h.detected, flash };
}

export function drawPanel(
  ctx: CanvasRenderingContext2D,
  content: PanelContent,
  at: { x: number; y: number },
  layout: PanelLayout,
  colour: string,
): void {
  const { lineH, pad: p, panelWidth, fontPx } = layout;
  const rows = 1 + content.lines.length;
  const height = rows * lineH + 2 * p;
  ctx.fillStyle = 'rgba(0, 0, 0, 0.6)';
  ctx.fillRect(at.x, at.y, panelWidth, height);
  if (content.flash) {
    ctx.fillStyle = colour;
    ctx.globalAlpha = 0.3;
    ctx.fillRect(at.x, at.y, panelWidth, height);
    ctx.globalAlpha = 1;
  }
  ctx.strokeStyle = colour;
  ctx.lineWidth = 1;
  ctx.strokeRect(at.x + 0.5, at.y + 0.5, panelWidth - 1, height - 1);

  ctx.font = `${fontPx}px ui-monospace, Menlo, Consolas, monospace`;
  ctx.textBaseline = 'top';
  ctx.textAlign = 'left';
  const charW = ctx.measureText('M').width;
  const textTop = (row: number) => at.y + p + row * lineH + Math.round((lineH - fontPx) / 2);

  ctx.fillStyle = colour;
  ctx.fillText(content.title, at.x + p, textTop(0));
  const textColour = content.dim ? '#8a8a8a' : '#e8e8e8';
  const barX = at.x + p + TEXT_CHARS * charW;
  const barW = Math.max(0, at.x + panelWidth - p - barX);
  const barH = Math.max(3, Math.round(lineH * 0.5));

  content.lines.forEach((line, i) => {
    const row = i + 1;
    ctx.fillStyle = line.accent && !content.dim ? colour : textColour;
    ctx.fillText(line.text, at.x + p, textTop(row));
    if (!line.bar || barW <= 0) return;
    const y = at.y + p + row * lineH + Math.round((lineH - barH) / 2);
    ctx.fillStyle = 'rgba(255, 255, 255, 0.15)';
    ctx.fillRect(barX, y, barW, barH);
    ctx.fillStyle = content.dim ? '#8a8a8a' : colour;
    const v = Number.isFinite(line.bar.value) ? line.bar.value : 0;
    if (line.bar.signed) {
      const mid = barX + barW / 2;
      const w = (Math.max(-1, Math.min(1, v)) * barW) / 2;
      ctx.fillRect(Math.min(mid, mid + w), y, Math.abs(w), barH);
      ctx.fillStyle = 'rgba(255, 255, 255, 0.6)';
      ctx.fillRect(Math.round(mid), y - 1, 1, barH + 2);
    } else {
      ctx.fillRect(barX, y, Math.max(0, Math.min(1, v)) * barW, barH);
    }
    if (line.bar.mark !== undefined) {
      ctx.fillStyle = 'rgba(255, 255, 255, 0.8)';
      ctx.fillRect(Math.round(barX + Math.max(0, Math.min(1, line.bar.mark)) * barW), y - 2, 1, barH + 4);
    }
  });
}
