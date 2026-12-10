// Every tunable of the edge light in one place (same style as
// src/audio/config.ts). Tune by eye here; nothing else holds a light number.
//
// Units:
// - colours: OKLCH, l 0..1, c (chroma) about 0..0.37, h degrees.
// - lengths: fractions of the picture HEIGHT (so a circle stays round and a
//   band has the same thickness on every side); positions x, y: 0..1 of the
//   picture width / height.
// - alpha: 0..1 peak opacity at the edge / centre of a glow, after the
//   strength control and before additive blending.
// - times: seconds of audio time (the light follows what is heard).
//
// Flash safety (OVERVIEW section 6): only the kick and the clap may make a
// large-area pulse; hats stay a thin faint shimmer; the kick stays in the
// bottom of the picture. The caps below are asserted by src/light/model.test.ts.

import type { Oklch } from './colour';

export type DrumSource = 'kick' | 'clap' | 'hats' | 'perc' | 'shaker' | 'bass';

export interface LightConfig {
  palette: {
    /** Hue of the key note (line-of-fifths position 0): cyan. */
    homeHue: number;
    /** Hue step per fifth: +1 (a fifth up, sharp side) = homeHue - step. */
    stepHue: number;
    /**
     * Positions are clamped to this range before turning into a hue, so even
     * an out-of-scale note can never reach the warm hues reserved for the kick
     * and the percussion. Every scale note of every mood lies in -5..+4.
     */
    minPosition: number;
    maxPosition: number;
    /** Harmony lightness per mood, darkest .. brightest. */
    moodLightness: readonly [number, number, number, number];
    chroma: number;
    /** Voicing height 0..1 adds up to this much lightness (a lighter tint) ... */
    tintLightness: number;
    /** ... and takes this fraction of the chroma away. */
    tintChroma: number;
    maxLightness: number;
  };
  /** Fixed colours of the unpitched sounds (the reserved warm hues and white). */
  colours: { kick: Oklch; perc: Oklch; noise: Oklch };
  chord: {
    /** Side glow peak alpha at full cutoff, at envelope 1. */
    alpha: number;
    /** Share of `alpha` that stays while a chord sounds (the steady colour, not scaled by strength). */
    floor: number;
    /** Share of `alpha` driven by the note envelopes (scaled by strength). floor + pulse <= 1. */
    pulse: number;
    /** Cutoff 0 multiplies the alpha by this (1 at cutoff 1). */
    cutoffAlphaMin: number;
    /** Reach of the side glows into the picture at cutoff 0 and 1. */
    depthMin: number;
    depthMax: number;
    /** Half height of each side glow. */
    sideHalfHeight: number;
    /** Vertical centre of the side glows at voicing height 0 and 1 (moves up with the voicing). */
    sideYLow: number;
    sideYHigh: number;
    /** Top band: reach and alpha relative to the side glows. */
    topDepthScale: number;
    topAlphaScale: number;
    /** Drifting patches for the chord's other notes: weight by position in the chord (root first). */
    patchWeights: readonly number[];
    patchAlpha: number;
    patchRadius: number;
    /** Rim positions per second (1 = once round the left/top/right rim). */
    patchDrift: number;
    /** Floor follows a chord starting / stopping with this time constant. */
    floorTauSec: number;
    /** Colour crossfade when the chord changes on the bar line. */
    crossfadeSec: number;
    /** Light release never faster than this (the audio stab release is ~50 ms: a flicker). */
    minReleaseSec: number;
    /** send 1 adds this much to the release (the reverb's afterglow). */
    sendAfterglowSec: number;
    /** send 1 makes the glow this much softer (0..1, see Glow.soft). */
    sendSoft: number;
  };
  /** Sidechain look: share of the audio duck depth the light follows, per target. */
  duck: { chords: number; bass: number; lead: number };
  kick: {
    alpha: number;
    /** Reach of the bottom band. */
    depth: number;
    cornerAlpha: number;
    cornerRadius: number;
    attackSec: number;
    decaySec: number;
    /** No kick glow may extend above this y (0 = top, 1 = bottom of the picture). */
    maxTop: number;
  };
  bass: { lightness: number; chroma: number; alpha: number; depth: number; attackSec: number; decaySec: number; sustain: number; releaseSec: number };
  clap: { alpha: number; radius: number; attackSec: number; decaySec: number };
  hats: {
    /** Hard cap on the shimmer's alpha (hats land ~8 times a second). */
    alphaMax: number;
    closedAlpha: number;
    openAlpha: number;
    depth: number;
    closedDecaySec: number;
    /** Open hat decay: this fraction of its gate, at least openMinDecaySec. */
    openDecayShare: number;
    openMinDecaySec: number;
  };
  perc: {
    alpha: number;
    radius: number;
    decaySec: number;
    /** Spark height (y) per sound: rim, low conga, high conga. */
    soundY: readonly [number, number, number];
    /** +- this much y jitter per hit (deterministic from the hit's step). */
    jitter: number;
    /** Sparks kept (the most recent hits). */
    maxSparks: number;
  };
  shaker: { alpha: number; decaySec: number };
  lead: {
    lightness: number;
    chroma: number;
    alpha: number;
    radius: number;
    /** y of the lowest and highest riff note (model.ts leadY). */
    yLow: number;
    yHigh: number;
    attackSec: number;
    releaseSec: number;
    /** Glide of the spot between legato notes (a little slower than the audio's 30 ms so it reads). */
    glideSec: number;
  };
  fill: {
    /** Alpha of each chase head (constant: movement, not strobing). */
    alpha: number;
    radius: number;
    /** Tail spots behind each head and their spacing along the rim. */
    tail: number;
    spacing: number;
    /** Progress exponent (>1: the heads accelerate into the bar line). */
    ease: number;
    /** Fade-out after the bar line, s. */
    fadeSec: number;
    lightness: number;
    chroma: number;
  };
  /** Groove filter (drums and bass, outside its dead zone). */
  grooveFilter: {
    deadZone: number;
    /** Dimming at a fully closed low-pass / high-pass, per source. */
    lpDim: Record<DrumSource, number>;
    hpDim: Record<DrumSource, number>;
    /** High-pass: reach shrinks by this share. */
    hpThin: number;
    /** Low-pass: glows this much softer. */
    lpSoft: number;
  };
  /** Light fades out over this when the transport stops (wall clock), s. */
  stopFadeSec: number;
  /**
   * Flash-safety limits, in "coverage" (model.ts glowCoverage: about how much
   * of the picture a glow lights, alpha x area). Asserted at maximum settings
   * by model.test.ts; keep them when tuning.
   */
  flash: {
    /** Everything at once never covers more than this: no full-frame flash. */
    maxCoverage: number;
    /** Peak coverage of the kick (the one large pulse, ~2 a second, confined to the bottom). */
    kickMax: number;
    /** Peak coverage of the clap (top corners). */
    clapMax: number;
    /** Window for "how fast may a glow brighten", s. */
    riseWindowSec: number;
    /**
     * Largest rise within the window, per source group, in steady playing.
     * Harmony (chord + patches) swells and pumps but stays well under the kick.
     */
    maxRise: { harmony: number; bass: number; hats: number; perc: number; lead: number; fill: number };
  };
}

export const DEFAULT_LIGHT_CONFIG: LightConfig = {
  palette: {
    homeHue: 208,
    stepHue: 27,
    minPosition: -5,
    maxPosition: 4,
    moodLightness: [0.62, 0.68, 0.74, 0.8],
    chroma: 0.2,
    tintLightness: 0.08,
    tintChroma: 0.25,
    maxLightness: 0.88,
  },
  colours: {
    kick: { l: 0.62, c: 0.25, h: 27 },
    perc: { l: 0.78, c: 0.17, h: 70 },
    noise: { l: 0.97, c: 0.01, h: 90 },
  },
  chord: {
    alpha: 0.85,
    floor: 0.5,
    pulse: 0.5,
    cutoffAlphaMin: 0.45,
    depthMin: 0.16,
    depthMax: 0.34,
    sideHalfHeight: 0.62,
    sideYLow: 0.62,
    sideYHigh: 0.3,
    topDepthScale: 0.75,
    topAlphaScale: 0.75,
    patchWeights: [1, 0.55, 0.5, 0.42, 0.34, 0.28],
    patchAlpha: 0.7,
    patchRadius: 0.36,
    patchDrift: 0.012,
    floorTauSec: 0.12,
    crossfadeSec: 0.06,
    minReleaseSec: 0.14,
    sendAfterglowSec: 0.9,
    sendSoft: 0.6,
  },
  duck: { chords: 0.6, bass: 0.8, lead: 0.6 },
  kick: { alpha: 0.85, depth: 0.32, cornerAlpha: 0.55, cornerRadius: 0.42, attackSec: 0.004, decaySec: 0.16, maxTop: 0.5 },
  bass: { lightness: 0.45, chroma: 0.17, alpha: 0.7, depth: 0.2, attackSec: 0.006, decaySec: 0.25, sustain: 0.55, releaseSec: 0.12 },
  clap: { alpha: 0.45, radius: 0.36, attackSec: 0.003, decaySec: 0.09 },
  hats: {
    alphaMax: 0.22,
    closedAlpha: 0.16,
    openAlpha: 0.22,
    depth: 0.035,
    closedDecaySec: 0.035,
    openDecayShare: 0.45,
    openMinDecaySec: 0.08,
  },
  perc: { alpha: 0.6, radius: 0.05, decaySec: 0.12, soundY: [0.5, 0.68, 0.34], jitter: 0.07, maxSparks: 6 },
  shaker: { alpha: 0.28, decaySec: 0.06 },
  lead: { lightness: 0.86, chroma: 0.12, alpha: 0.85, radius: 0.11, yLow: 0.82, yHigh: 0.14, attackSec: 0.012, releaseSec: 0.15, glideSec: 0.06 },
  fill: { alpha: 0.5, radius: 0.07, tail: 5, spacing: 0.055, ease: 1.4, fadeSec: 0.18, lightness: 0.9, chroma: 0.06 },
  grooveFilter: {
    deadZone: 0.06,
    lpDim: { kick: 0.45, bass: 0.55, clap: 0.85, hats: 0.95, perc: 0.8, shaker: 0.95 },
    hpDim: { kick: 0.85, bass: 0.9, clap: 0.35, hats: 0.15, perc: 0.4, shaker: 0.2 },
    hpThin: 0.6,
    lpSoft: 0.6,
  },
  stopFadeSec: 0.25,
  flash: {
    maxCoverage: 0.3,
    kickMax: 0.14,
    clapMax: 0.02,
    riseWindowSec: 0.1,
    maxRise: { harmony: 0.07, bass: 0.05, hats: 0.004, perc: 0.005, lead: 0.01, fill: 0.01 },
  },
};
