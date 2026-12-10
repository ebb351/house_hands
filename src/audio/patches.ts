// Patches as data: every voice is built by a factory (src/audio/voices/) from
// one of these plain objects. Each voice has a list of patches (first =
// default); the drums are chosen together as a kit (KITS below). The engine
// takes a selection (PatchSelection) and the control panel picks from
// patchOptions() / kitOptions().
//
// Units: Hz, seconds, cents, linear gains (1 = the voice's nominal full
// level). "Tau" fields are exponential time constants (setTargetAtTime):
// the envelope has fallen to 37% after one tau, 5% after three.
//
// Levels: every patch's `level` / `noteLevel` was set by offline render so
// that switching patch (or kit) does not change the voice's loudness: each is
// within about 1.5 dB RMS of its voice's default on the same material
// (`npm run render -- out.wav --compare` prints the table).

import type { MixChannel } from './config';

export interface KickPatch {
  id: string;
  label: string;
  /** Body sine: pitch sweeps from start to end with this time constant. */
  pitchStartHz: number;
  pitchEndHz: number;
  pitchTauSec: number;
  /** Body amplitude: held at full for holdSec, then decays with decayTauSec. */
  holdSec: number;
  decayTauSec: number;
  /** Click: a short filtered noise burst at the attack. */
  clickLevel: number;
  clickHz: number;
  clickTauSec: number;
  /** Second, faster-falling sine an octave up that thickens the attack ("knock"). */
  knockLevel: number;
  knockTauSec: number;
  level: number;
}

export interface ClapPatch {
  id: string;
  label: string;
  /** Number of quick noise bursts before the tail, and their spacing. */
  bursts: number;
  spacingSec: number;
  burstTauSec: number;
  /** Peak of the bursts relative to the tail's. */
  burstLevel: number;
  tailTauSec: number;
  tailLevel: number;
  /** Band-pass centre (moves up with velocity by velocityBrightness octaves) and Q. */
  bandHz: number;
  bandQ: number;
  lowCutHz: number;
  /** Optional low-pass on top (a darker, duller clap); none when absent. */
  highCutHz?: number;
  velocityBrightness: number;
  level: number;
}

export interface HatPatch {
  id: string;
  label: string;
  /** Square-wave partials of the metallic bank (808-style ratios), Hz. */
  metalHz: readonly number[];
  metalLevel: number;
  noiseLevel: number;
  /** High-pass on each hit; rises with velocity by velocityBrightness octaves. */
  lowCutHz: number;
  /** Optional low-pass on each hit (takes the fizz off); none when absent. */
  highCutHz?: number;
  velocityBrightness: number;
  closedTauSec: number;
  /** Extra closed decay at full velocity. */
  closedVelocityTauSec: number;
  /** Open hat: decays with openTauSec until the hit's gate (duration) ends, then releaseTauSec. */
  openTauSec: number;
  releaseTauSec: number;
  /** Time constant of the cut when a closed hat chokes an open one. */
  chokeTauSec: number;
  level: number;
  openLevel: number;
}

export interface PercSound {
  label: string;
  /** Tone: sine partials (Hz) with their levels; the first one sweeps down from sweepRatio x its pitch. */
  partials: readonly { hz: number; level: number; tauSec: number }[];
  sweepRatio: number;
  sweepTauSec: number;
  /** Noise slap through a band-pass. */
  noiseLevel: number;
  noiseHz: number;
  noiseTauSec: number;
  pan: number;
  level: number;
}

export interface PercPatch {
  id: string;
  label: string;
  /** Index = DrumHit.sound: 0 rim/click, 1 low conga, 2 high conga. */
  sounds: readonly [PercSound, PercSound, PercSound];
}

export interface ShakerPatch {
  id: string;
  label: string;
  bandHz: number;
  bandQ: number;
  lowCutHz: number;
  /** Optional low-pass (a duller, softer shaker); none when absent. */
  highCutHz?: number;
  velocityBrightness: number;
  /** Soft attack (time constant) and decay. */
  attackTauSec: number;
  decayTauSec: number;
  level: number;
}

export interface OscSpec {
  type: OscillatorType;
  /** Detune in cents. */
  detune: number;
  /** Octave offset (-1 = one octave down). */
  octave: number;
  /** Extra frequency ratio on top of the octave (organ drawbars: 3 = a twelfth up). Default 1. */
  ratio?: number;
  level: number;
  /** Stereo position -1..1. */
  pan: number;
}

/**
 * A two-operator FM pair: a sine modulator into a sine carrier's frequency.
 * The modulation index (deviation / modulator frequency) starts at
 * indexAttack and falls to indexSustain, so the sound starts bright and
 * mellows, like a struck tine or bell.
 */
export interface FmPair {
  /** Carrier and modulator frequency as ratios of the note. */
  carrierRatio: number;
  modRatio: number;
  indexAttack: number;
  indexSustain: number;
  indexTauSec: number;
  /**
   * Velocity sensitivity of the attack index, 0..1: 0 = every note equally
   * bright; 1 = the attack index scales with velocity (soft notes are mellow).
   */
  velocityIndex: number;
  level: number;
  /** Cents (carrier and modulator together, so the ratio stays exact). */
  detune: number;
  pan: number;
}

/** A short sine "ping" at a ratio of the note: organ percussion and key click. */
export interface PercussionSpec {
  ratio: number;
  level: number;
  tauSec: number;
}

/**
 * The bass's upper layer: harmonics 2..(1 + partials) of the note (no
 * fundamental, amplitude 1/n) band-passed into roughly 150-600 Hz. Small
 * speakers cannot play the sub itself; these harmonics let the ear follow the
 * bass line there (the "missing fundamental"), at a level too low to make the
 * bass boomy in headphones. Scaled globally by AudioConfig.bassHarmonics.
 */
export interface BassUpperLayer {
  level: number;
  partials: number;
  /** Band edges (2nd-order high-pass and low-pass), Hz. */
  lowCutHz: number;
  highCutHz: number;
}

export interface BassPatch {
  id: string;
  label: string;
  /** Clean sine at the fundamental (the sub). */
  subLevel: number;
  /** Harmonic layer (filtered), heard on small speakers. */
  oscs: readonly OscSpec[];
  /** Optional FM pairs into the same filter as the oscillators. */
  fm?: readonly FmPair[];
  /** Harmonic-layer low-pass: base cutoff = note Hz x cutoffRatio (+ envelope). */
  cutoffRatio: number;
  cutoffMinHz: number;
  q: number;
  /** Filter envelope: starts envCents above the base (scaled by velocity), decays to sustainCents. */
  envCents: number;
  sustainCents: number;
  envTauSec: number;
  /** Pitch envelope on every source: starts pitchEnvCents off and settles with pitchTauSec (0 = none). */
  pitchEnvCents?: number;
  pitchTauSec?: number;
  upper: BassUpperLayer;
  attackTauSec: number;
  releaseTauSec: number;
  level: number;
}

/** One end of the chord envelope; stabPad 0 uses `stab`, 1 uses `pad`, interpolated in between. */
export interface ChordEnvelope {
  attackTauSec: number;
  decayTauSec: number;
  sustain: number;
  releaseTauSec: number;
  /** Filter envelope: cents above the chord cutoff at the attack, decaying with filterTauSec. */
  filterEnvCents: number;
  filterTauSec: number;
}

/**
 * A chord patch is a stack of layers into one low-pass that follows the
 * engine's chord cutoff: oscillators (saws, drawbar sines), FM pairs,
 * percussion pings. Every layer is optional except `oscs` (may be empty).
 */
export interface ChordPatch {
  id: string;
  label: string;
  oscs: readonly OscSpec[];
  fm?: readonly FmPair[];
  /** Decaying sine pings at the attack (organ percussion / key click), scaled by velocity. */
  percussion?: readonly PercussionSpec[];
  /** Slow pitch wobble on the oscillators (organ chorus / tape drift). */
  vibrato?: { hz: number; cents: number };
  /** Slow filter movement per note (pad breathing), cents around the cutoff. */
  filterLfo?: { hz: number; cents: number };
  /** This patch's filter sits this many cents from the engine's chord cutoff (negative = darker). Default 0. */
  cutoffCents?: number;
  q: number;
  /** Per-note level (a 5-note voicing sums to roughly 5x this). */
  noteLevel: number;
  /** Extra slow detune spread at the pad end (cents added to each osc's detune, signed with it). */
  padExtraDetune: number;
  stab: ChordEnvelope;
  pad: ChordEnvelope;
}

export interface LeadPatch {
  id: string;
  label: string;
  oscs: readonly OscSpec[];
  fm?: readonly FmPair[];
  /** Low-pass at note Hz x cutoffRatio (capped at cutoffMaxHz), plus a filter envelope. */
  cutoffRatio: number;
  cutoffMaxHz: number;
  q: number;
  envCents: number;
  envTauSec: number;
  attackTauSec: number;
  decayTauSec: number;
  sustain: number;
  releaseTauSec: number;
  /**
   * What a legato note change does (a riff note that starts while the
   * previous, different note still sounds: long notes at the pad end):
   * 'glide' slides the sounding note (mono synth); 'retrigger' starts a fresh
   * attack and lets the old note ring out with its release (plucked and
   * struck sounds have nothing to slide).
   */
  legato: 'glide' | 'retrigger';
  /** Portamento time constant for legato notes ('glide' only). */
  glideTauSec: number;
  vibratoHz: number;
  vibratoCents: number;
  vibratoDelaySec: number;
  level: number;
}

export interface PatchByVoice {
  kick: KickPatch;
  clap: ClapPatch;
  hats: HatPatch;
  perc: PercPatch;
  shaker: ShakerPatch;
  bass: BassPatch;
  chords: ChordPatch;
  lead: LeadPatch;
}

export type VoiceKind = MixChannel;

/** The chosen patch id per voice. */
export type PatchSelection = { [K in VoiceKind]: string };

/** The voices chosen as a kit (one switch for all of them). */
export type DrumKind = 'kick' | 'clap' | 'hats' | 'perc' | 'shaker';
export const DRUM_KINDS: readonly DrumKind[] = ['kick', 'clap', 'hats', 'perc', 'shaker'];
/** The voices with their own patch chooser. */
export type PitchedKind = 'bass' | 'chords' | 'lead';
export const PITCHED_KINDS: readonly PitchedKind[] = ['bass', 'chords', 'lead'];

// ===========================================================================
// Drums. Three kits (KITS below); within a voice the patches are listed in
// kit order: deep (phase 3, default), punch, dusty.

// --- deep (the phase 3 kit, unchanged) ---

export const DEEP_KICK: KickPatch = {
  id: 'deep',
  label: 'deep round',
  pitchStartHz: 165,
  pitchEndHz: 49,
  pitchTauSec: 0.03,
  holdSec: 0.03,
  decayTauSec: 0.145,
  clickLevel: 0.22,
  clickHz: 3600,
  clickTauSec: 0.0022,
  knockLevel: 0.25,
  knockTauSec: 0.018,
  level: 1,
};

export const HOUSE_CLAP: ClapPatch = {
  id: 'house',
  label: 'house clap',
  bursts: 3,
  spacingSec: 0.0105,
  burstTauSec: 0.0032,
  burstLevel: 0.7,
  tailTauSec: 0.075,
  tailLevel: 1,
  bandHz: 1250,
  bandQ: 1.1,
  lowCutHz: 650,
  velocityBrightness: 0.35,
  level: 1,
};

export const METAL_HATS: HatPatch = {
  id: 'metal',
  label: 'metallic',
  // The 808's six square oscillators, scaled up for a brighter, smaller hat.
  metalHz: [205.3, 304.4, 369.6, 522.7, 540, 800].map((f) => f * 1.7),
  metalLevel: 0.5,
  noiseLevel: 0.75,
  lowCutHz: 7200,
  velocityBrightness: 0.5,
  closedTauSec: 0.016,
  closedVelocityTauSec: 0.012,
  openTauSec: 0.17,
  releaseTauSec: 0.035,
  chokeTauSec: 0.007,
  level: 2.5,
  openLevel: 0.8,
};

export const HOUSE_PERC: PercPatch = {
  id: 'house',
  label: 'rim + congas',
  sounds: [
    {
      label: 'rim',
      partials: [
        { hz: 1680, level: 0.55, tauSec: 0.009 },
        { hz: 470, level: 0.5, tauSec: 0.012 },
      ],
      sweepRatio: 1,
      sweepTauSec: 0.01,
      noiseLevel: 0.35,
      noiseHz: 3200,
      noiseTauSec: 0.004,
      pan: 0.25,
      level: 1.7,
    },
    {
      label: 'low conga',
      partials: [
        { hz: 196, level: 1, tauSec: 0.11 },
        { hz: 196 * 1.5, level: 0.18, tauSec: 0.04 },
      ],
      sweepRatio: 1.22,
      sweepTauSec: 0.014,
      noiseLevel: 0.18,
      noiseHz: 1900,
      noiseTauSec: 0.005,
      pan: -0.3,
      level: 1.9,
    },
    {
      label: 'high conga',
      partials: [
        { hz: 293, level: 1, tauSec: 0.085 },
        { hz: 293 * 1.5, level: 0.18, tauSec: 0.03 },
      ],
      sweepRatio: 1.2,
      sweepTauSec: 0.012,
      noiseLevel: 0.2,
      noiseHz: 2600,
      noiseTauSec: 0.004,
      pan: 0.32,
      level: 1.8,
    },
  ],
};

export const SOFT_SHAKER: ShakerPatch = {
  id: 'soft',
  label: 'soft shaker',
  bandHz: 7000,
  bandQ: 1.1,
  lowCutHz: 4200,
  velocityBrightness: 0.4,
  attackTauSec: 0.0065,
  decayTauSec: 0.03,
  level: 3,
};

// --- punch: crisper and punchier (higher, faster kick sweep with more click;
// tighter, brighter clap, hats and shaker; shorter, higher percussion) ---

export const PUNCH_KICK: KickPatch = {
  id: 'punch',
  label: 'punchy',
  pitchStartHz: 215,
  pitchEndHz: 52,
  pitchTauSec: 0.021,
  holdSec: 0.022,
  decayTauSec: 0.12,
  clickLevel: 0.42,
  clickHz: 4800,
  clickTauSec: 0.0018,
  knockLevel: 0.4,
  knockTauSec: 0.013,
  level: 1.12,
};

export const TIGHT_CLAP: ClapPatch = {
  id: 'tight',
  label: 'tight clap',
  bursts: 3,
  spacingSec: 0.0082,
  burstTauSec: 0.0026,
  burstLevel: 0.85,
  tailTauSec: 0.056,
  tailLevel: 1,
  bandHz: 1650,
  bandQ: 1.35,
  lowCutHz: 900,
  velocityBrightness: 0.4,
  level: 1.12,
};

export const CRISP_HATS: HatPatch = {
  id: 'crisp',
  label: 'crisp',
  metalHz: [205.3, 304.4, 369.6, 522.7, 540, 800].map((f) => f * 1.95),
  metalLevel: 0.58,
  noiseLevel: 0.7,
  lowCutHz: 8400,
  velocityBrightness: 0.55,
  closedTauSec: 0.011,
  closedVelocityTauSec: 0.009,
  openTauSec: 0.13,
  releaseTauSec: 0.028,
  chokeTauSec: 0.006,
  level: 3,
  openLevel: 0.8,
};

export const TIGHT_PERC: PercPatch = {
  id: 'tight',
  label: 'tight rim + congas',
  sounds: [
    {
      label: 'rim',
      partials: [
        { hz: 1900, level: 0.6, tauSec: 0.007 },
        { hz: 540, level: 0.45, tauSec: 0.009 },
      ],
      sweepRatio: 1,
      sweepTauSec: 0.01,
      noiseLevel: 0.45,
      noiseHz: 3800,
      noiseTauSec: 0.003,
      pan: 0.25,
      level: 2,
    },
    {
      label: 'low conga',
      partials: [
        { hz: 212, level: 1, tauSec: 0.085 },
        { hz: 212 * 1.5, level: 0.2, tauSec: 0.03 },
      ],
      sweepRatio: 1.28,
      sweepTauSec: 0.011,
      noiseLevel: 0.26,
      noiseHz: 2300,
      noiseTauSec: 0.004,
      pan: -0.3,
      level: 2.1,
    },
    {
      label: 'high conga',
      partials: [
        { hz: 318, level: 1, tauSec: 0.065 },
        { hz: 318 * 1.5, level: 0.2, tauSec: 0.024 },
      ],
      sweepRatio: 1.25,
      sweepTauSec: 0.01,
      noiseLevel: 0.28,
      noiseHz: 3100,
      noiseTauSec: 0.0035,
      pan: 0.32,
      level: 2,
    },
  ],
};

export const CRISP_SHAKER: ShakerPatch = {
  id: 'crisp',
  label: 'crisp shaker',
  bandHz: 8800,
  bandQ: 1.3,
  lowCutHz: 5600,
  velocityBrightness: 0.45,
  attackTauSec: 0.0042,
  decayTauSec: 0.022,
  level: 3.6,
};

// --- dusty: softer and duller (rounder, lower kick with almost no click;
// darker, looser clap; low-passed hats and shaker with more noise than metal;
// lower, longer, softer percussion) ---

export const DUSTY_KICK: KickPatch = {
  id: 'dusty',
  label: 'soft round',
  pitchStartHz: 128,
  pitchEndHz: 47,
  pitchTauSec: 0.04,
  holdSec: 0.035,
  decayTauSec: 0.165,
  clickLevel: 0.07,
  clickHz: 1800,
  clickTauSec: 0.003,
  knockLevel: 0.12,
  knockTauSec: 0.024,
  level: 0.95,
};

export const DUSTY_CLAP: ClapPatch = {
  id: 'dusty',
  label: 'dusty clap',
  bursts: 4,
  spacingSec: 0.0128,
  burstTauSec: 0.0042,
  burstLevel: 0.55,
  tailTauSec: 0.1,
  tailLevel: 1,
  bandHz: 1000,
  bandQ: 0.85,
  lowCutHz: 480,
  highCutHz: 3600,
  velocityBrightness: 0.3,
  level: 0.83,
};

export const DUSTY_HATS: HatPatch = {
  id: 'dusty',
  label: 'dusty',
  metalHz: [205.3, 304.4, 369.6, 522.7, 540, 800].map((f) => f * 1.45),
  metalLevel: 0.28,
  noiseLevel: 0.9,
  lowCutHz: 5400,
  highCutHz: 9500,
  velocityBrightness: 0.4,
  closedTauSec: 0.02,
  closedVelocityTauSec: 0.014,
  openTauSec: 0.2,
  releaseTauSec: 0.045,
  chokeTauSec: 0.009,
  level: 2.2,
  openLevel: 0.75,
};

export const DUSTY_PERC: PercPatch = {
  id: 'dusty',
  label: 'soft rim + congas',
  sounds: [
    {
      label: 'rim',
      partials: [
        { hz: 1260, level: 0.5, tauSec: 0.011 },
        { hz: 380, level: 0.55, tauSec: 0.016 },
      ],
      sweepRatio: 1,
      sweepTauSec: 0.01,
      noiseLevel: 0.22,
      noiseHz: 2400,
      noiseTauSec: 0.005,
      pan: 0.25,
      level: 1.6,
    },
    {
      label: 'low conga',
      partials: [
        { hz: 180, level: 1, tauSec: 0.135 },
        { hz: 180 * 1.5, level: 0.14, tauSec: 0.05 },
      ],
      sweepRatio: 1.15,
      sweepTauSec: 0.018,
      noiseLevel: 0.1,
      noiseHz: 1500,
      noiseTauSec: 0.006,
      pan: -0.3,
      level: 1.6,
    },
    {
      label: 'high conga',
      partials: [
        { hz: 268, level: 1, tauSec: 0.105 },
        { hz: 268 * 1.5, level: 0.14, tauSec: 0.04 },
      ],
      sweepRatio: 1.14,
      sweepTauSec: 0.016,
      noiseLevel: 0.12,
      noiseHz: 2000,
      noiseTauSec: 0.005,
      pan: 0.32,
      level: 1.5,
    },
  ],
};

export const DUSTY_SHAKER: ShakerPatch = {
  id: 'dusty',
  label: 'dusty shaker',
  bandHz: 5200,
  bandQ: 0.9,
  lowCutHz: 3200,
  highCutHz: 9000,
  velocityBrightness: 0.35,
  attackTauSec: 0.009,
  decayTauSec: 0.04,
  level: 2.4,
};

// ===========================================================================
// Bass. Every bass patch has an upper layer (BassUpperLayer) so the line can
// be followed on laptop speakers; its level is per patch (a pure sub needs
// more of it than a saw bass, which already has harmonics up there).

export const DEEP_BASS: BassPatch = {
  id: 'deep',
  label: 'deep',
  subLevel: 0.75,
  oscs: [
    { type: 'sawtooth', detune: -4, octave: 0, level: 0.85, pan: 0 },
    { type: 'square', detune: 5, octave: 0, level: 0.35, pan: 0 },
  ],
  cutoffRatio: 3.5,
  cutoffMinHz: 140,
  q: 2.4,
  envCents: 3100,
  sustainCents: 1300,
  envTauSec: 0.075,
  upper: { level: 1.6, partials: 9, lowCutHz: 150, highCutHz: 600 },
  attackTauSec: 0.0018,
  releaseTauSec: 0.018,
  level: 1,
};

/** Almost all sine: a soft triangle for a little body, a short pitch drop for definition, the upper layer for small speakers. */
export const SUB_BASS: BassPatch = {
  id: 'sub',
  label: 'sub',
  subLevel: 1,
  oscs: [{ type: 'triangle', detune: 3, octave: 0, level: 0.3, pan: 0 }],
  cutoffRatio: 2,
  cutoffMinHz: 100,
  q: 0.7,
  envCents: 1200,
  sustainCents: 0,
  envTauSec: 0.05,
  pitchEnvCents: 220,
  pitchTauSec: 0.012,
  upper: { level: 1.5, partials: 9, lowCutHz: 150, highCutHz: 600 },
  attackTauSec: 0.0025,
  releaseTauSec: 0.025,
  level: 1.2,
};

/**
 * FM organ bass: a ratio-1 FM pair (saw-like, steady), an octave pair for the
 * drawbar sound, a sine an octave up, and the sub underneath. The index
 * spike at the attack is the organ's key click.
 */
export const FM_ORGAN_BASS: BassPatch = {
  id: 'fmOrgan',
  label: 'FM organ',
  subLevel: 0.6,
  oscs: [{ type: 'sine', detune: 2, octave: 1, level: 0.22, pan: 0 }],
  fm: [
    { carrierRatio: 1, modRatio: 1, indexAttack: 2.4, indexSustain: 1.05, indexTauSec: 0.06, velocityIndex: 0.5, level: 0.62, detune: 0, pan: 0 },
    { carrierRatio: 2, modRatio: 1, indexAttack: 1, indexSustain: 0.45, indexTauSec: 0.05, velocityIndex: 0.5, level: 0.22, detune: -3, pan: 0 },
  ],
  cutoffRatio: 7,
  cutoffMinHz: 280,
  q: 0.8,
  envCents: 900,
  sustainCents: 0,
  envTauSec: 0.04,
  upper: { level: 1.05, partials: 9, lowCutHz: 150, highCutHz: 600 },
  attackTauSec: 0.0015,
  releaseTauSec: 0.02,
  level: 1.5,
};

/** Two detuned saws through a resonant low-pass whose envelope sweeps from high to just above the note ("dwow"), with a slight pitch drop. */
export const RUBBER_BASS: BassPatch = {
  id: 'rubber',
  label: 'rubber saw',
  subLevel: 0.5,
  oscs: [
    { type: 'sawtooth', detune: -7, octave: 0, level: 0.75, pan: 0 },
    { type: 'sawtooth', detune: 7, octave: 0, level: 0.6, pan: 0 },
  ],
  cutoffRatio: 1.7,
  cutoffMinHz: 90,
  q: 7,
  envCents: 4300,
  sustainCents: 350,
  envTauSec: 0.11,
  pitchEnvCents: 70,
  pitchTauSec: 0.03,
  upper: { level: 1.5, partials: 9, lowCutHz: 150, highCutHz: 600 },
  attackTauSec: 0.0018,
  releaseTauSec: 0.02,
  level: 1.15,
};

// ===========================================================================
// Chords

export const DEEP_STAB: ChordPatch = {
  id: 'deepStab',
  label: 'saw stab',
  oscs: [
    { type: 'sawtooth', detune: -9, octave: 0, level: 0.5, pan: -0.5 },
    { type: 'sawtooth', detune: 9, octave: 0, level: 0.5, pan: 0.5 },
    { type: 'square', detune: 0, octave: 0, level: 0.16, pan: 0 },
  ],
  q: 1.4,
  noteLevel: 0.35,
  padExtraDetune: 6,
  stab: { attackTauSec: 0.0012, decayTauSec: 0.16, sustain: 0.38, releaseTauSec: 0.05, filterEnvCents: 2600, filterTauSec: 0.075 },
  pad: { attackTauSec: 0.16, decayTauSec: 1.4, sustain: 0.82, releaseTauSec: 0.45, filterEnvCents: 500, filterTauSec: 0.9 },
};

/**
 * Deep-house FM electric piano (DX-style): two ratio-1 body pairs detuned
 * against each other and panned apart (the slow beating between them is the
 * chorus), plus a ratio-14 "tine" pair whose bark is gone in ~100 ms. Harder
 * notes are brighter (velocity sets the attack index). The level dies away
 * like a struck key even at the pad end.
 */
export const FM_KEYS: ChordPatch = {
  id: 'fmKeys',
  label: 'electric piano',
  oscs: [],
  fm: [
    { carrierRatio: 1, modRatio: 1, indexAttack: 1.6, indexSustain: 0.32, indexTauSec: 0.42, velocityIndex: 0.75, level: 0.5, detune: -6, pan: -0.5 },
    { carrierRatio: 1, modRatio: 1, indexAttack: 1.4, indexSustain: 0.3, indexTauSec: 0.5, velocityIndex: 0.75, level: 0.5, detune: 6, pan: 0.5 },
    { carrierRatio: 1, modRatio: 14, indexAttack: 1.3, indexSustain: 0, indexTauSec: 0.03, velocityIndex: 1, level: 0.32, detune: 0, pan: 0 },
  ],
  cutoffCents: 500,
  q: 0.7,
  noteLevel: 0.207,
  padExtraDetune: 0,
  stab: { attackTauSec: 0.0008, decayTauSec: 0.5, sustain: 0.28, releaseTauSec: 0.09, filterEnvCents: 900, filterTauSec: 0.2 },
  pad: { attackTauSec: 0.012, decayTauSec: 3, sustain: 0.8, releaseTauSec: 0.6, filterEnvCents: 200, filterTauSec: 0.8 },
};

/**
 * House organ stab: drawbar sines (8', 4', 2 2/3', 2', 1 3/5', 1') with a
 * decaying third-harmonic percussion and a short high key click, and a slow
 * chorus wobble. Holds at full level like an organ; the stab rhythm does the
 * chopping.
 */
export const ORGAN_STAB: ChordPatch = {
  id: 'organ',
  label: 'organ stab',
  oscs: [
    { type: 'sine', detune: 0, octave: 0, level: 0.7, pan: 0 },
    { type: 'sine', detune: 2, octave: 1, level: 0.5, pan: -0.25 },
    { type: 'sine', detune: -2, octave: 0, ratio: 3, level: 0.38, pan: 0.25 },
    { type: 'sine', detune: 1, octave: 2, level: 0.26, pan: -0.15 },
    { type: 'sine', detune: 0, octave: 2, ratio: 1.25, level: 0.1, pan: 0.15 },
    { type: 'sine', detune: -1, octave: 3, level: 0.12, pan: 0 },
  ],
  percussion: [
    { ratio: 3, level: 0.55, tauSec: 0.11 },
    { ratio: 12, level: 0.12, tauSec: 0.004 },
  ],
  vibrato: { hz: 6.2, cents: 6 },
  cutoffCents: 300,
  q: 0.9,
  noteLevel: 0.153,
  padExtraDetune: 3,
  stab: { attackTauSec: 0.0012, decayTauSec: 0.22, sustain: 0.72, releaseTauSec: 0.03, filterEnvCents: 500, filterTauSec: 0.05 },
  pad: { attackTauSec: 0.05, decayTauSec: 1.5, sustain: 0.9, releaseTauSec: 0.3, filterEnvCents: 0, filterTauSec: 0.5 },
};

/**
 * Warm pad: three detuned saws (wide stereo) and a quiet triangle an octave
 * up, a filter set below the chord cutoff with a slow breathing LFO, and soft
 * attacks even at the stab end.
 */
export const WARM_PAD: ChordPatch = {
  id: 'warmPad',
  label: 'warm pad',
  oscs: [
    { type: 'sawtooth', detune: -13, octave: 0, level: 0.45, pan: -0.65 },
    { type: 'sawtooth', detune: 13, octave: 0, level: 0.45, pan: 0.65 },
    { type: 'sawtooth', detune: 3, octave: 0, level: 0.3, pan: 0 },
    { type: 'triangle', detune: -4, octave: 1, level: 0.22, pan: 0 },
  ],
  filterLfo: { hz: 0.23, cents: 260 },
  cutoffCents: -500,
  q: 0.9,
  noteLevel: 0.305,
  padExtraDetune: 8,
  stab: { attackTauSec: 0.012, decayTauSec: 0.4, sustain: 0.6, releaseTauSec: 0.16, filterEnvCents: 1200, filterTauSec: 0.16 },
  pad: { attackTauSec: 0.35, decayTauSec: 2, sustain: 0.85, releaseTauSec: 0.9, filterEnvCents: 300, filterTauSec: 1.2 },
};

// ===========================================================================
// Lead (the riff). Pluck is the default: the riff is rhythmic, and a pluck
// decays on its own, so the riff speaks in short notes whatever the roll.

/** Saw + triangle + sub with delayed vibrato; holds while the note is held and slides between legato riff notes. */
export const SOFT_LEAD: LeadPatch = {
  id: 'soft',
  label: 'soft mono',
  oscs: [
    { type: 'sawtooth', detune: -5, octave: 0, level: 0.38, pan: -0.15 },
    { type: 'triangle', detune: 5, octave: 0, level: 0.6, pan: 0.15 },
    { type: 'sine', detune: 0, octave: -1, level: 0.25, pan: 0 },
  ],
  cutoffRatio: 2.6,
  cutoffMaxHz: 5200,
  q: 1.2,
  envCents: 1100,
  envTauSec: 0.12,
  attackTauSec: 0.007,
  decayTauSec: 0.4,
  sustain: 0.78,
  releaseTauSec: 0.09,
  legato: 'glide',
  glideTauSec: 0.03,
  vibratoHz: 5.3,
  vibratoCents: 11,
  vibratoDelaySec: 0.35,
  // 1.4 (+2.9 dB over its hand-played level): riff notes are mostly short, which cut this sustaining
  // voice off early; matched to the pluck on riffScript material (render --compare).
  level: 1.4,
};

/** Saw + square + a quiet octave sine through a snappy filter envelope; decays to silence; retriggers on every new note. */
export const PLUCK_LEAD: LeadPatch = {
  id: 'pluck',
  label: 'pluck',
  oscs: [
    { type: 'sawtooth', detune: -4, octave: 0, level: 0.5, pan: -0.2 },
    { type: 'square', detune: 4, octave: 0, level: 0.28, pan: 0.2 },
    { type: 'sine', detune: 0, octave: 1, level: 0.14, pan: 0 },
  ],
  cutoffRatio: 1.5,
  cutoffMaxHz: 6000,
  q: 2.2,
  envCents: 3600,
  envTauSec: 0.07,
  attackTauSec: 0.001,
  decayTauSec: 0.26,
  sustain: 0,
  releaseTauSec: 0.12,
  legato: 'retrigger',
  glideTauSec: 0.03,
  vibratoHz: 5,
  vibratoCents: 0,
  vibratoDelaySec: 0.3,
  level: 2.3,
};

/**
 * FM bell: an inharmonic pair (modulator at 3.5x) for the strike, a
 * ratio-1 pair for the warm body, a sine an octave up for shimmer. Long ring;
 * retriggers on every new note (the old one rings out under it).
 */
export const BELL_LEAD: LeadPatch = {
  id: 'bell',
  label: 'bell',
  oscs: [{ type: 'sine', detune: 4, octave: 1, level: 0.12, pan: 0.1 }],
  fm: [
    { carrierRatio: 1, modRatio: 3.5, indexAttack: 2.4, indexSustain: 0.35, indexTauSec: 0.5, velocityIndex: 0.4, level: 0.55, detune: 0, pan: -0.12 },
    { carrierRatio: 1, modRatio: 1, indexAttack: 0.8, indexSustain: 0.15, indexTauSec: 0.3, velocityIndex: 0.3, level: 0.45, detune: 5, pan: 0.12 },
  ],
  cutoffRatio: 8,
  cutoffMaxHz: 12000,
  q: 0.7,
  envCents: 0,
  envTauSec: 0.1,
  attackTauSec: 0.0012,
  decayTauSec: 1.1,
  sustain: 0,
  releaseTauSec: 0.45,
  legato: 'retrigger',
  glideTauSec: 0.03,
  vibratoHz: 5,
  vibratoCents: 0,
  vibratoDelaySec: 0.3,
  level: 0.85,
};

/** Every patch per voice, first = default. */
export const PATCHES: { readonly [K in VoiceKind]: readonly PatchByVoice[K][] } = {
  kick: [DEEP_KICK, PUNCH_KICK, DUSTY_KICK],
  clap: [HOUSE_CLAP, TIGHT_CLAP, DUSTY_CLAP],
  hats: [METAL_HATS, CRISP_HATS, DUSTY_HATS],
  perc: [HOUSE_PERC, TIGHT_PERC, DUSTY_PERC],
  shaker: [SOFT_SHAKER, CRISP_SHAKER, DUSTY_SHAKER],
  bass: [DEEP_BASS, SUB_BASS, FM_ORGAN_BASS, RUBBER_BASS],
  chords: [DEEP_STAB, FM_KEYS, ORGAN_STAB, WARM_PAD],
  lead: [PLUCK_LEAD, SOFT_LEAD, BELL_LEAD],
};

export function defaultPatchSelection(): PatchSelection {
  return {
    kick: DEEP_KICK.id,
    clap: HOUSE_CLAP.id,
    hats: METAL_HATS.id,
    perc: HOUSE_PERC.id,
    shaker: SOFT_SHAKER.id,
    bass: DEEP_BASS.id,
    chords: DEEP_STAB.id,
    lead: PLUCK_LEAD.id,
  };
}

/** The patch with `id` for a voice, or the voice's default when the id is unknown. */
export function findPatch<K extends VoiceKind>(kind: K, id: string): PatchByVoice[K] {
  const list = PATCHES[kind] as readonly PatchByVoice[K][];
  return list.find((p) => p.id === id) ?? (list[0] as PatchByVoice[K]);
}

/** Patch ids and labels per voice, for a selection UI. */
export function patchOptions(): Record<VoiceKind, { id: string; label: string }[]> {
  const out = {} as Record<VoiceKind, { id: string; label: string }[]>;
  for (const k of Object.keys(PATCHES) as VoiceKind[]) out[k] = PATCHES[k].map((p) => ({ id: p.id, label: p.label }));
  return out;
}

// ===========================================================================
// Kits: one switch for all five drum voices (OVERVIEW section 3: no choice
// per drum). Internally a kit is just a patch id per drum voice; the engine
// keeps the per-voice selection (PatchSelection) as before.

export interface DrumKit {
  id: string;
  label: string;
  patches: { readonly [K in DrumKind]: string };
}

export const KITS: readonly DrumKit[] = [
  { id: 'deep', label: 'deep', patches: { kick: DEEP_KICK.id, clap: HOUSE_CLAP.id, hats: METAL_HATS.id, perc: HOUSE_PERC.id, shaker: SOFT_SHAKER.id } },
  { id: 'punch', label: 'crisp punch', patches: { kick: PUNCH_KICK.id, clap: TIGHT_CLAP.id, hats: CRISP_HATS.id, perc: TIGHT_PERC.id, shaker: CRISP_SHAKER.id } },
  { id: 'dusty', label: 'soft dusty', patches: { kick: DUSTY_KICK.id, clap: DUSTY_CLAP.id, hats: DUSTY_HATS.id, perc: DUSTY_PERC.id, shaker: DUSTY_SHAKER.id } },
];

export const DEFAULT_KIT = 'deep';

/** The kit with `id`, or the default kit when the id is unknown. */
export function findKit(id: string): DrumKit {
  return KITS.find((k) => k.id === id) ?? (KITS[0] as DrumKit);
}

export function kitOptions(): { id: string; label: string }[] {
  return KITS.map((k) => ({ id: k.id, label: k.label }));
}

/** The kit's drum patches as a partial selection. */
export function kitSelection(id: string): Pick<PatchSelection, DrumKind> {
  return { ...findKit(id).patches };
}
