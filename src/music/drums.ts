// Drum generator: the hits of one 16th step, as a pure function of the step,
// the groove controls, the fill window and the seed.

import { DEFAULT_MUSIC_CONFIG, type MusicConfig } from './config';
import type { GrooveLayers } from './controls';
import { DRUM_VARIANTS, PHRASE_END_VARIATIONS, type DrumFill, type FillMuteLayer, type PhraseEndVariation, type StepPattern } from './patterns';
import { hash01 } from './rng';
import { stepInBar, stepToBeats, STEPS_PER_BAR } from './time';
import { DRUM_LAYERS, type DrumHit, type DrumLayer } from './types';

/** A manual fill: steps start..end-1 (absolute); `end` is always a bar line. */
export interface FillWindow {
  start: number;
  end: number;
  /** The fill playing in this window (one of FILLS). */
  pattern: DrumFill;
}

/**
 * Position of `step` in the fill's final bar (0..15), or null when the step
 * is outside the window or one of the plain-groove leading steps of a window
 * longer than a bar.
 */
export function fillPosition(fill: FillWindow | null, step: number): number | null {
  if (!fill || step < fill.start || step >= fill.end) return null;
  const pos = step - (fill.end - STEPS_PER_BAR);
  return pos >= 0 ? pos : null;
}

/** True when the fill silences the normal pattern of `layer` (or new bass notes) at `step`. */
export function fillMutes(fill: FillWindow | null, step: number, layer: FillMuteLayer): boolean {
  const pos = fillPosition(fill, step);
  const from = fill?.pattern.mute[layer];
  return pos !== null && from !== undefined && pos >= from;
}

export interface DrumContext {
  /** Absolute step. */
  step: number;
  seed: number;
  layers: GrooveLayers;
  /** 0..1 */
  intensity: number;
  /** Variant index 0..DRUM_VARIANTS.length-1. */
  variant: number;
  /** 0..1 */
  swing: number;
  /** The manual fill covering this step, if any. */
  fill: FillWindow | null;
  /** Automatic variation for this bar (last bar of a phrase), if any. */
  phraseEnd: PhraseEndVariation | null;
}

const SALT: Record<DrumLayer, number> = { kick: 11, clap: 12, hatClosed: 13, hatOpen: 14, perc: 15, shaker: 16 };
const PHRASE_END_FROM = 12;

/** Pick the phrase-end variation for a phrase (seeded, stateless). */
export function phraseEndVariation(seed: number, phrase: number): PhraseEndVariation {
  const i = Math.floor(hash01(seed, 0x5e, phrase) * PHRASE_END_VARIATIONS.length);
  return PHRASE_END_VARIATIONS[Math.min(i, PHRASE_END_VARIATIONS.length - 1)] as PhraseEndVariation;
}

function digit(s: string | undefined): number | null {
  if (s === undefined || s === '.') return null;
  const d = s.charCodeAt(0) - 48;
  return d >= 0 && d <= 9 ? d : null;
}

/** Velocity digit (1..9) of a pattern hit at stepInBar, or null if there is none at this intensity. */
export function patternHit(p: StepPattern, sib: number, intensity: number): { vel: number; sound: number } | null {
  const v = digit(p.vel[sib]);
  const m = digit(p.min[sib]);
  if (v === null || m === null) return null;
  if (intensity + 1e-9 < m / 10) return null;
  return { vel: v / 9, sound: digit(p.sound?.[sib]) ?? 0 };
}

function layerOn(layer: DrumLayer, layers: GrooveLayers): boolean {
  switch (layer) {
    case 'kick':
      return true;
    case 'clap':
      return layers.clap;
    case 'hatClosed':
    case 'hatOpen':
      return layers.hats;
    case 'perc':
      return layers.perc;
    case 'shaker':
      return layers.shaker;
  }
}

export function drumHits(ctx: DrumContext, config: MusicConfig = DEFAULT_MUSIC_CONFIG): DrumHit[] {
  const d = config.drums;
  const sib = stepInBar(ctx.step);
  const variant = DRUM_VARIANTS[Math.min(Math.max(0, ctx.variant), DRUM_VARIANTS.length - 1)];
  if (!variant) return [];
  const inWindow = ctx.fill !== null && ctx.step >= ctx.fill.start && ctx.step < ctx.fill.end;
  const pos = fillPosition(ctx.fill, ctx.step);
  const phraseEnd = !inWindow && sib >= PHRASE_END_FROM ? ctx.phraseEnd : null;

  // Raw hits per layer: [velocity 0..1 before gain, sound, fill flag].
  const raw = new Map<DrumLayer, { vel: number; sound: number; fill: boolean }>();
  for (const layer of DRUM_LAYERS) {
    const h = patternHit(variant.layers[layer], sib, ctx.intensity);
    if (h) raw.set(layer, { ...h, fill: false });
  }

  if (phraseEnd) {
    for (const m of phraseEnd.mute) if (sib >= m.from && sib <= m.to) raw.delete(m.layer);
    for (const h of phraseEnd.hits) if (h.step === sib) raw.set(h.layer, { vel: h.velocity, sound: h.sound ?? 0, fill: true });
  }

  const fillLayers = new Set<DrumLayer>();
  if (pos !== null && ctx.fill) {
    const f = ctx.fill.pattern;
    for (const layer of DRUM_LAYERS) {
      const from = f.mute[layer];
      if (from !== undefined && pos >= from) raw.delete(layer);
    }
    for (const layer of DRUM_LAYERS) {
      const h = f.hits[layer];
      const v = digit(h?.vel[pos]);
      if (!h || v === null || v === 0) continue;
      raw.set(layer, { vel: v / 9, sound: digit(h.sound?.[pos]) ?? 0, fill: true });
      fillLayers.add(layer);
    }
  }

  // An open hat replaces the closed hat on its step.
  if (raw.has('hatOpen')) raw.delete('hatClosed');

  const out: DrumHit[] = [];
  for (const layer of DRUM_LAYERS) {
    const h = raw.get(layer);
    if (!h) continue;
    const forced = fillLayers.has(layer) && config.fill.overridesLayerToggles;
    if (!layerOn(layer, ctx.layers) && !forced) continue;
    const salt = SALT[layer];
    const scaled = layer === 'kick' || layer === 'clap' ? 1 : d.intensityVelocityFloor + (1 - d.intensityVelocityFloor) * ctx.intensity;
    const jitter = 1 + d.velocityJitter[layer] * (2 * hash01(ctx.seed, ctx.step, salt) - 1);
    const velocity = Math.min(1, Math.max(0, h.vel * d.gain[layer] * scaled * jitter));
    const micro = d.humanize[layer] * hash01(ctx.seed, ctx.step, salt, 1);
    out.push({
      kind: 'drum',
      layer,
      step: ctx.step,
      time: stepToBeats(ctx.step, ctx.swing, micro, config.time.maxSwing),
      velocity,
      duration: layer === 'hatOpen' ? d.openHatMin + (d.openHatMax - d.openHatMin) * ctx.intensity : d.duration[layer],
      sound: layer === 'perc' ? h.sound : 0,
      choke: layer === 'hatClosed',
      fill: h.fill,
    });
  }
  return out;
}
