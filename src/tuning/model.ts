// Pure helpers for the mapping tuning drawer (drawer.ts): where things sit on
// a row's scale and how values read. No DOM.

import { DEFAULT_AUDIO_CONFIG } from '../audio/config';
import { chordCutoffHz } from '../audio/mapping';
import { DEFAULT_FEATURE_CONFIG } from '../features/config';
import type { FeatureLimits } from '../mapping/tableOverrides';
import type { NumFeature } from '../mapping/features';
import type { NumberTarget } from '../mapping/types';
import { DRUM_VARIANTS } from '../music/patterns';
import { RIFF_DENSITY_LABELS, riffDensityZone } from '../music/riff';

/** Position 0..1 of `v` on a scale running from limits.min to limits.max (clamped: an out-of-scale hand pins to the end). */
export function scalePos(v: number, limits: Pick<FeatureLimits, 'min' | 'max'>): number {
  const span = limits.max - limits.min;
  if (!(span > 0) || !Number.isFinite(v)) return 0;
  return Math.min(1, Math.max(0, (v - limits.min) / span));
}

/** Distance in metres for a normalised depth (the feature is linear in metres between nearM and farM). */
export function depthMetres(depth: number, cfg: { nearM: number; farM: number } = DEFAULT_FEATURE_CONFIG.depth): number {
  return cfg.nearM + depth * (cfg.farM - cfg.nearM);
}

/** A raw feature value as the drawer prints it. */
export function formatFeature(feature: NumFeature, v: number): string {
  if (!Number.isFinite(v)) return '—';
  switch (feature) {
    case 'roll':
      return `${v >= 0 ? '+' : ''}${v.toFixed(0)}°`;
    case 'depth':
      return `${v.toFixed(2)} (${depthMetres(v).toFixed(2)} m)`;
    default:
      return v.toFixed(2);
  }
}

/** A control value in the units the panel uses for it. */
export function formatControl(target: NumberTarget, v: number): string {
  if (!Number.isFinite(v)) return '—';
  switch (target) {
    case 'chordCutoff':
      return `${Math.round(chordCutoffHz(v, DEFAULT_AUDIO_CONFIG.chordCutoff))} Hz`;
    case 'variant': {
      const i = Math.min(DRUM_VARIANTS.length - 1, Math.max(0, Math.floor(v * DRUM_VARIANTS.length)));
      return DRUM_VARIANTS[i]?.name ?? v.toFixed(2);
    }
    case 'riffDensity':
      return RIFF_DENSITY_LABELS[riffDensityZone(v)] ?? v.toFixed(2);
    case 'grooveFilter':
      return Math.abs(v) < DEFAULT_AUDIO_CONFIG.djFilter.deadZone ? 'off' : `${v < 0 ? 'LP' : 'HP'} ${Math.round(Math.abs(v) * 100)}%`;
    default:
      return `${Math.round(v * 100)}%`;
  }
}

/** Slider step decimals, for value labels next to the sliders. */
export function formatLimitValue(v: number, step: number): string {
  const decimals = Math.max(0, Math.ceil(-Math.log10(step)));
  return v.toFixed(decimals);
}
