// MusicControls: the ONLY input that steers the music core. In phase 3 a
// keyboard/mouse panel writes it; in phase 4 the hand features will. It is
// plain data, read by Sequencer.advance() once per 16th step. Write any
// numbers: sanitizeControls (applied by the sequencer) rounds, wraps and
// clamps them, and replaces NaN with the default.
//
// The fill is not here: it is a one-shot, see Sequencer.triggerFill().
//
// When a change is heard:
// - key, mood, colour, pose: at the next bar line (pose: only its value AT
//   the bar line counts; poses passed through mid-bar have no effect).
// - stabPad: at the next bar line for the chords (the chord rhythm is chosen
//   per bar), at the next step for the riff's note length.
// - voicingHeight: when the next voicing is made, i.e. at the next bar line
//   (the riff's register follows the voicing, so it moves then too).
// - layers, intensity, variant, leadOn, riffDensity, riffFollowsRoll: at the next step.
// - bpm, swing: whenever the audio scheduler uses them (swing is also
//   baked into each event's time by the sequencer, step by step).
//
// AUDIO-ONLY fields: the core passes them through untouched and ignores them:
//   bpm (the core works in beats), grooveFilter, chordCutoff, send.

import { DEFAULT_MUSIC_CONFIG, type MusicConfig } from './config';
import { asColour, asKey, asMood } from './theory';

/** Left-hand groove layers that can be switched. The kick always plays while the engine runs. */
export interface GrooveLayers {
  bass: boolean;
  hats: boolean;
  clap: boolean;
  /** Percussion (rim, congas). */
  perc: boolean;
  shaker: boolean;
}

export interface MusicControls {
  // --- Selection (panel) ---
  /** Key: pitch class of the tonic, integer 0..11 (0 = C, 5 = F). Wraps. */
  key: number;
  /** Mood, integer 0..3: 0 darkest, 1 dark, 2 warm, 3 bright (labels: MOOD_LABELS). */
  mood: number;
  /** Tempo in BPM, 100..135 (design range 118-124, default 122). Audio-only: the core works in beats. */
  bpm: number;
  /** Swing 0..1: 0 = straight 16ths, 1 = triplet shuffle (config.time.maxSwing). Default 0.4 (56.7%). */
  swing: number;
  /** Chord colour, integer 0..3: plain triad, 7th, 9th, 11th (labels: COLOUR_LABELS). */
  colour: number;
  /** The riff's note length follows stabPad (true), or is a fixed medium length (config.riff.fixedArticulation). */
  riffFollowsRoll: boolean;

  // --- Left hand: groove ---
  layers: GrooveLayers;
  /** Groove intensity 0..1: pattern density, ghost notes, hat openness, and a little level. */
  intensity: number;
  /** Pattern variant 0..1 (continuous position); split into equal buckets, one per variant. */
  variant: number;
  /** -1..1: DJ filter on the groove, negative = low-pass, positive = high-pass, 0 = off. AUDIO-ONLY. */
  grooveFilter: number;

  // --- Right hand: harmony and riff ---
  /**
   * Chord pose mask 0..15 (bit 0 index, 1 middle, 2 ring, 3 pinky; same as
   * PoseState.stableMask). 0 = fist = chords rest from the next bar.
   */
  pose: number;
  /** Voicing height 0..1: moves the chord voicing's register down/up (config.voicing.centreLow..centreHigh). */
  voicingHeight: number;
  /** Chord filter cutoff 0..1 (0 = closed, 1 = open). AUDIO-ONLY. */
  chordCutoff: number;
  /** 0 = short syncopated stabs ... 1 = held pad. Also the riff's note length (short ... long) while riffFollowsRoll. */
  stabPad: number;
  /** Reverb / delay send 0..1. AUDIO-ONLY. */
  send: number;
  /** The lead layer's riff plays (right thumb out). */
  leadOn: boolean;
  /** Riff density 0..1, split into RIFF_DENSITY_LABELS.length equal zones: sparse, medium, busy. */
  riffDensity: number;
}

export function defaultControls(config: MusicConfig = DEFAULT_MUSIC_CONFIG): MusicControls {
  return {
    key: 5,
    mood: 1,
    bpm: config.tempo.defaultBpm,
    swing: config.time.defaultSwing,
    colour: 2,
    riffFollowsRoll: true,
    layers: { bass: true, hats: true, clap: true, perc: false, shaker: false },
    intensity: 0.5,
    variant: 0,
    grooveFilter: 0,
    pose: 1,
    voicingHeight: 0.5,
    chordCutoff: 0.6,
    stabPad: 0.3,
    send: 0.3,
    leadOn: false,
    riffDensity: 0.5,
  };
}

/** F, dark (natural minor), 122 BPM, 9th chords, home chord, bass + hats + clap. */
export const DEFAULT_CONTROLS: Readonly<MusicControls> = Object.freeze(defaultControls());

function num(v: unknown, fallback: number): number {
  return typeof v === 'number' && Number.isFinite(v) ? v : fallback;
}

function clamp(v: number, lo: number, hi: number): number {
  return Math.min(hi, Math.max(lo, v));
}

/**
 * A complete, valid copy of `input`: missing fields take the default, numbers
 * are clamped to their ranges, integer fields are rounded (key wraps mod 12),
 * NaN / non-numbers become the default. Never mutates its input.
 */
export function sanitizeControls(input: Partial<MusicControls> = {}, config: MusicConfig = DEFAULT_MUSIC_CONFIG): MusicControls {
  const d = defaultControls(config);
  const l: Partial<GrooveLayers> = input.layers ?? {};
  const unit = (v: unknown, def: number): number => clamp(num(v, def), 0, 1);
  return {
    key: asKey(num(input.key, d.key)),
    mood: asMood(num(input.mood, d.mood)),
    bpm: clamp(num(input.bpm, d.bpm), config.tempo.minBpm, config.tempo.maxBpm),
    swing: unit(input.swing, d.swing),
    colour: asColour(num(input.colour, d.colour)),
    riffFollowsRoll: Boolean(input.riffFollowsRoll ?? d.riffFollowsRoll),
    layers: {
      bass: Boolean(l.bass ?? d.layers.bass),
      hats: Boolean(l.hats ?? d.layers.hats),
      clap: Boolean(l.clap ?? d.layers.clap),
      perc: Boolean(l.perc ?? d.layers.perc),
      shaker: Boolean(l.shaker ?? d.layers.shaker),
    },
    intensity: unit(input.intensity, d.intensity),
    variant: unit(input.variant, d.variant),
    grooveFilter: clamp(num(input.grooveFilter, d.grooveFilter), -1, 1),
    pose: clamp(Math.round(num(input.pose, d.pose)), 0, 15),
    voicingHeight: unit(input.voicingHeight, d.voicingHeight),
    chordCutoff: unit(input.chordCutoff, d.chordCutoff),
    stabPad: unit(input.stabPad, d.stabPad),
    send: unit(input.send, d.send),
    leadOn: Boolean(input.leadOn ?? d.leadOn),
    riffDensity: unit(input.riffDensity, d.riffDensity),
  };
}

/** Bucket a continuous 0..1 value into `count` equal slices (no hysteresis). */
export function bucket(value: number, count: number): number {
  if (count <= 1) return 0;
  return clamp(Math.floor(clamp(value, 0, 1) * count), 0, count - 1);
}
