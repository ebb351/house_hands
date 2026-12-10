// Pattern DATA for drums, bass and chord rhythms. Edit freely; patterns.test.ts
// checks the format.
//
// Step strings are 16 characters, one per 16th step of the bar (step 0 = the
// downbeat; the kick's beats are steps 0, 4, 8, 12):
// - vel: '.' = no hit, '1'..'9' = velocity d/9 (before layer gain).
// - min: the groove intensity the hit needs, '0'..'9' = d/10 ('.' where vel is '.').
//   This is the density control: higher intensity unlocks more hits, never removes any.
// - sound (perc only): '0' rim, '1' low conga/tom, '2' high conga/tom.
//
// Variants: the variant control (0..1) is bucketed into DRUM_VARIANTS.length
// equal slices; slice k selects DRUM_VARIANTS[k] and BASS_VARIANTS[k] together,
// so the bass always fits the drums.

import type { DrumLayer } from './types';

export interface StepPattern {
  vel: string;
  min: string;
  sound?: string;
}

export interface DrumVariant {
  name: string;
  layers: Record<DrumLayer, StepPattern>;
}

// The kick is four on the floor in every variant at every intensity; extras
// only add. The open hat is on every off-beat 8th ("and"); a closed hat on the
// same step is skipped. Clap on 2 and 4 (steps 4 and 12).
export const DRUM_VARIANTS: readonly DrumVariant[] = [
  {
    // Closed hats on the beat, then "a" and "e" 16ths fill in with intensity.
    name: 'classic',
    layers: {
      kick: { vel: '9...9...9...9...', min: '0...0...0...0...' },
      clap: { vel: '....9.......9...', min: '....0.......0...' },
      hatClosed: { vel: '63.463.463.463.4', min: '06.306.306.306.3' },
      hatOpen: { vel: '..8...8...8...8.', min: '..0...0...0...0.' },
      perc: { vel: '...6...3..5...4.', min: '...0...8..2...6.', sound: '...0...2..1...2.' },
      shaker: { vel: '3536353635363536', min: '5030503050305030' },
    },
  },
  {
    // Skippy: hats on the "a" 16ths, a ghost kick pushing into the next bar.
    name: 'skippy',
    layers: {
      kick: { vel: '9...9...9...9..3', min: '0...0...0...0..8' },
      clap: { vel: '....9..3....9...', min: '....0..7....0...' },
      hatClosed: { vel: '35.635.635.635.6', min: '74.074.074.074.0' },
      hatOpen: { vel: '..8...8...8...8.', min: '..0...0...0...0.' },
      perc: { vel: '...5..6...5..4.3', min: '...0..0...3..6.8', sound: '...1..2...1..2.0' },
      shaker: { vel: '3253325332533253', min: '4706470647064706' },
    },
  },
  {
    // Driving: busier closed hats from the start, an extra open hat at the end of the bar.
    name: 'driving',
    layers: {
      kick: { vel: '9...9...9...9...', min: '0...0...0...0...' },
      clap: { vel: '....9.......9.3.', min: '....0.......0.7.' },
      hatClosed: { vel: '74.574.574.574.5', min: '03.003.003.003.0' },
      hatOpen: { vel: '..8...8...8...85', min: '..0...0...0...07' },
      perc: { vel: '.....5..4..5...3', min: '.....0..4..0...7', sound: '.....1..0..2...0' },
      shaker: { vel: '5646564656465646', min: '2020202020202020' },
    },
  },
  {
    // Broken: 3-3-2 closed hats, open hats on 1-and and 3-and first.
    name: 'broken',
    layers: {
      kick: { vel: '9...9...9.3.9...', min: '0...0...0.8.0...' },
      clap: { vel: '....9.......9..4', min: '....0.......0..6' },
      hatClosed: { vel: '5..64..55..643.5', min: '0..05..00..057.6' },
      hatOpen: { vel: '..8...7...8...7.', min: '..0...4...0...4.' },
      perc: { vel: '......5..4....5.', min: '......0..3....5.', sound: '......1..2....0.' },
      shaker: { vel: '..5..3.5..5..3.5', min: '..0..5.0..0..5.0' },
    },
  },
];

/**
 * Bass line per variant. notes: '.' rest, 'R' root, '5' fifth, 'O' octave,
 * '7' flat seventh (of the current chord). A '5' or '7' that is not in the
 * scale for this chord (the fifth of a m7♭5, the ♭7 of a maj7 chord) plays the
 * root / octave instead. len: note length in steps ('1'..'9'), cut short at
 * the next bass note and at the bar line. Lines sit around the kick: off the
 * beats except one downbeat root in 'broken'.
 */
export interface BassPattern {
  name: string;
  notes: string;
  vel: string;
  min: string;
  len: string;
}

export const BASS_VARIANTS: readonly BassPattern[] = [
  { name: 'offbeat', notes: '..R...RO..R...RO', vel: '..8...74..8...75', min: '..0...07..0...06', len: '..3...21..3...11' },
  { name: 'syncopated', notes: '...R..R...O..5.7', vel: '...8..7...7..6.5', min: '...0..0...3..0.7', len: '...2..3...2..2.1' },
  { name: 'rolling', notes: '..RR..RO..RR..5R', vel: '..86..85..86..75', min: '..05..05..05..05', len: '..11..11..11..11' },
  { name: 'broken', notes: 'R..5...R..R..O..', vel: '8..6...7..6..6..', min: '0..5...0..0..6..', len: '3..3...3..3..2..' },
];

/**
 * Chord rhythms from stab (index 0) to pad (last). The stabPad control is
 * bucketed into CHORD_RHYTHMS.length slices and read at each bar line.
 * Each rhythm is a 2-bar cycle of [step, length in steps] hits; `held` = one
 * note per voice held from the bar line (noteOn / noteOff) and not
 * retriggered while the voicing stays the same. Hits get fewer and longer
 * towards the pad end.
 */
export interface ChordRhythm {
  name: string;
  bars: readonly (readonly (readonly [number, number])[])[];
  velocity: number;
  held: boolean;
}

export const CHORD_RHYTHMS: readonly ChordRhythm[] = [
  { name: 'stabs', velocity: 0.85, held: false, bars: [[[3, 1], [6, 1], [10, 1], [13, 1]], [[3, 1], [6, 1], [10, 1], [14, 1]]] },
  { name: 'long stabs', velocity: 0.8, held: false, bars: [[[3, 2], [6, 3], [10, 3]], [[3, 2], [6, 2], [11, 3]]] },
  { name: 'chops', velocity: 0.75, held: false, bars: [[[0, 4], [6, 4], [11, 4]], [[3, 5], [10, 5]]] },
  { name: 'swells', velocity: 0.7, held: false, bars: [[[0, 10], [10, 6]], [[3, 13]]] },
  { name: 'pad', velocity: 0.6, held: true, bars: [[[0, 16]]] },
];

/**
 * Automatic variation on the last beat (steps 12..15) of the last bar of each
 * phrase, picked by the seeded hash per phrase. It respects the layer
 * switches. `mute` silences the normal pattern of a layer on those steps.
 */
export interface PhraseEndVariation {
  name: string;
  hits: readonly { layer: DrumLayer; step: number; velocity: number; sound?: number }[];
  mute: readonly { layer: DrumLayer; from: number; to: number }[];
}

export const PHRASE_END_VARIATIONS: readonly PhraseEndVariation[] = [
  { name: 'clap pickup', hits: [{ layer: 'clap', step: 14, velocity: 0.45 }, { layer: 'clap', step: 15, velocity: 0.6 }], mute: [] },
  { name: 'open hat lift', hits: [{ layer: 'hatOpen', step: 15, velocity: 0.75 }], mute: [{ layer: 'hatClosed', from: 15, to: 15 }] },
  {
    name: 'perc run',
    hits: [
      { layer: 'perc', step: 13, velocity: 0.55, sound: 2 },
      { layer: 'perc', step: 14, velocity: 0.6, sound: 2 },
      { layer: 'perc', step: 15, velocity: 0.7, sound: 1 },
    ],
    mute: [],
  },
  { name: 'hat drop', hits: [], mute: [{ layer: 'hatClosed', from: 12, to: 15 }, { layer: 'hatOpen', from: 12, to: 15 }] },
];

/**
 * Manual fills. Each trigger plays one of these, picked at random (seeded,
 * never the same one twice in a row; see Sequencer.triggerFill).
 *
 * A fill is written as the last bar before the bar line it ends on: step
 * strings are 16 characters, position 0..15 in that final bar (beats on 0, 4,
 * 8, 12). A fill triggered late plays only the tail of its pattern (from its
 * first step on); in a window longer than a bar (a trigger with fewer than
 * config.fill.minSteps steps left) the leading steps are plain groove.
 * - hits: per drum layer, vel '.' = no hit, '1'..'9' = velocity d/9 (before
 *   layer gain), plus sound for perc ('0' rim, '1' low conga/tom, '2' high).
 *   Fill hits replace the normal hit of their layer on their step and play
 *   even when the layer is switched off (config.fill.overridesLayerToggles).
 * - mute: from this position on (to the bar line) the layer's normal pattern
 *   is silent; 'bass' skips new bass notes (one already sounding rings out).
 *   Fill hits still play on muted layers.
 */
export type FillMuteLayer = DrumLayer | 'bass';

export interface FillHits {
  vel: string;
  sound?: string;
}

export interface DrumFill {
  name: string;
  hits: Partial<Record<DrumLayer, FillHits>>;
  mute: Partial<Record<FillMuteLayer, number>>;
}

export const FILLS: readonly DrumFill[] = [
  {
    // Snare-style claps getting denser and louder into the bar line, toms
    // running down (high, then low), hats out for the last beat.
    name: 'clap roll',
    hits: {
      clap: { vel: '3...4.5.6.677889' },
      perc: { vel: '.........6.6.6.6', sound: '.........2.2.1.1' },
    },
    mute: { clap: 0, perc: 0, hatClosed: 12, hatOpen: 12 },
  },
  {
    // Two soft high congas announce it; then the kick, bass and hats drop out
    // for the last beat (clap on 12, a pickup on 14/15, an open hat) so the
    // returning kick lands hard.
    name: 'kick drop',
    hits: {
      clap: { vel: '............9.47' },
      hatOpen: { vel: '..............7.' },
      perc: { vel: '.......4..4.....', sound: '.......2..2.....' },
    },
    mute: { kick: 12, bass: 12, hatClosed: 12, hatOpen: 12, perc: 12 },
  },
  {
    // Conga run over the whole bar on top of the groove (kick, clap and bass
    // carry on), getting busier and louder in the second half.
    name: 'conga run',
    hits: {
      perc: { vel: '5..5..5.6.667778', sound: '2..2..1.2.212211' },
    },
    mute: { perc: 0, hatClosed: 12, hatOpen: 12 },
  },
  {
    // Kicks building from beat 3: 8ths, then 16ths for the last beat, soft to
    // firm (not hammering). Bass and hats out for the last beat.
    name: 'kick build',
    hits: {
      kick: { vel: '........4.5.6678' },
    },
    mute: { kick: 8, perc: 8, bass: 12, hatClosed: 12, hatOpen: 12 },
  },
  {
    // Everything stops at beat 3 except three unison hits (kick + clap + low
    // tom, an open hat on the last); chords and lead carry on.
    name: 'stop hits',
    hits: {
      kick: { vel: '........9..9..9.' },
      clap: { vel: '........9..9..9.' },
      perc: { vel: '........8..8..8.', sound: '........1..1..1.' },
      hatOpen: { vel: '..............7.' },
    },
    mute: { kick: 8, clap: 8, hatClosed: 8, hatOpen: 8, perc: 8, shaker: 8, bass: 8 },
  },
];
