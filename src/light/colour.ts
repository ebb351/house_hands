// Note colours for the edge light and the HUD: the line of fifths turned into
// OKLCH hue (OVERVIEW section 6, rule 1). Pure.
//
// A pitch class's position on the line of fifths is counted from the key note
// (+1 = a fifth up, -1 = a fifth down) and folded to -5..+6. Each step is a
// fixed step of hue: the home note is cyan, the flat side (4th, 7th, 3rd, 6th
// of a minor key) runs blue -> violet -> magenta -> pink, the sharp side (5th,
// 2nd, major 6th, major 3rd) runs teal -> green -> yellow-green. Red, orange
// and amber are never reached by harmony: they belong to the kick and the
// percussion.

import { mod12 } from '../music/theory';
import { DEFAULT_LIGHT_CONFIG, type LightConfig } from './config';

/** An OKLCH colour as plain data. */
export interface Oklch {
  l: number;
  c: number;
  h: number;
}

/** Position of `pc` on the line of fifths relative to `key`, -5..+6 (+1 = a fifth up). */
export function fifthsPosition(pc: number, key: number): number {
  const p = (mod12(pc - key) * 7) % 12;
  return p > 6 ? p - 12 : p;
}

/** Hue for a line-of-fifths position (clamped to the harmony range, so never warm). */
export function positionHue(pos: number, cfg: LightConfig['palette'] = DEFAULT_LIGHT_CONFIG.palette): number {
  const p = Math.min(cfg.maxPosition, Math.max(cfg.minPosition, pos));
  return wrapHue(cfg.homeHue - cfg.stepHue * p);
}

export function wrapHue(h: number): number {
  return ((h % 360) + 360) % 360;
}

/** Harmony lightness for a mood index 0..3 (darkest .. brightest). */
export function moodLightness(mood: number, cfg: LightConfig['palette'] = DEFAULT_LIGHT_CONFIG.palette): number {
  const i = Math.min(3, Math.max(0, Math.round(Number.isFinite(mood) ? mood : 1)));
  return cfg.moodLightness[i] as number;
}

/**
 * The colour of pitch class `pc` in `key` at `mood`; `tint` 0..1 (voicing
 * height) gives a lighter, less saturated shade.
 */
export function noteColour(pc: number, key: number, mood: number, tint = 0, cfg: LightConfig['palette'] = DEFAULT_LIGHT_CONFIG.palette): Oklch {
  const t = Math.min(1, Math.max(0, tint));
  return {
    l: Math.min(cfg.maxLightness, moodLightness(mood, cfg) + cfg.tintLightness * t),
    c: cfg.chroma * (1 - cfg.tintChroma * t),
    h: positionHue(fifthsPosition(pc, key), cfg),
  };
}

/**
 * Hues reserved for the unpitched sounds: from just below the kick's red
 * (about 27°) round through orange to just past the percussion's amber
 * (about 70°) and the noise white's hue (90°). Harmony never lands here.
 */
export const WARM_GAP = { from: 350, to: 92 } as const;

export function inWarmGap(h: number): boolean {
  const x = wrapHue(h);
  return x >= WARM_GAP.from || x <= WARM_GAP.to;
}

/** CSS colour string, e.g. "oklch(0.68 0.2 208 / 0.5)" (Chrome's canvas accepts it). */
export function cssOklch(c: Oklch, alpha = 1): string {
  const a = Math.min(1, Math.max(0, alpha));
  return `oklch(${c.l.toFixed(3)} ${c.c.toFixed(3)} ${c.h.toFixed(1)} / ${a.toFixed(3)})`;
}

/** Component-wise interpolation (hue linearly, without wrapping: harmony hues all lie in one arc). */
export function mixOklch(a: Oklch, b: Oklch, t: number): Oklch {
  const k = Math.min(1, Math.max(0, t));
  return { l: a.l + (b.l - a.l) * k, c: a.c + (b.c - a.c) * k, h: a.h + (b.h - a.h) * k };
}
