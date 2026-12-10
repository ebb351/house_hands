// Every tunable of the music core in one place, same style as
// src/features/config.ts. Units are stated per field. Musical time is in
// 16th-note steps or beats (quarter notes), never seconds.
//
// The pattern data (drum / bass / chord rhythms, see patterns.ts) and the
// chord-pose table (chordTable.ts) are data tables of their own; their
// per-hit intensity thresholds are the "pattern densities".

import type { DrumLayer } from './types';

export interface VoicingStyleParams {
  /** Span (top note minus bottom note, semitones) the voicing aims for. */
  preferredSpan: number;
  /** Hard limit on the span. */
  maxSpan: number;
  /** Cost per pair of neighbouring notes 2 semitones or less apart (spreads an open voicing out evenly). */
  clusterCost: number;
}

export interface MusicConfig {
  tempo: {
    /** Default tempo. The design range is 118-124. */
    defaultBpm: number;
    /** sanitizeControls clamps bpm to minBpm..maxBpm. */
    minBpm: number;
    maxBpm: number;
  };
  time: {
    /** Default swing amount (controls.swing, 0..1). 0.4 -> off 16ths at 56.7%. */
    defaultSwing: number;
    /**
     * Delay of the off 16ths (steps 1, 3, 5, ...) at swing 1, as a fraction of
     * a 16th. 1/3 = full triplet shuffle (the second 16th of each 8th at 66.7%).
     */
    maxSwing: number;
    /** Bars per phrase (4, 8 or 16). Automatic drum variation lands on the last bar of each phrase. */
    phraseBars: 4 | 8 | 16;
  };
  drums: {
    /** Output velocity of every hit = pattern velocity x this layer gain (kick and clap are the anchors). */
    gain: Record<DrumLayer, number>;
    /**
     * Velocity multiplier at intensity 0 for hats, perc and shaker (1 at intensity 1),
     * so the groove also gets louder, not only denser, as intensity rises.
     */
    intensityVelocityFloor: number;
    /** Random velocity variation per hit, +- this fraction (seeded, see rng.ts). */
    velocityJitter: Record<DrumLayer, number>;
    /**
     * Random late micro-timing per hit, 0..this fraction of a 16th (only ever
     * late, so no event lands before its own grid step). 0.04 of a 16th is
     * about 5 ms at 122 BPM.
     */
    humanize: Record<DrumLayer, number>;
    /** Gate length in beats per drum layer (the audio layer may treat drums as one-shots). */
    duration: Record<Exclude<DrumLayer, 'hatOpen'>, number>;
    /** Open hat gate in beats at intensity 0 ... */
    openHatMin: number;
    /** ... and at intensity 1 ("hat openness"). A closed hat chokes it earlier. */
    openHatMax: number;
    /** Add a small automatic variation on the last beat of every phrase. */
    phraseEndVariation: boolean;
  };
  fill: {
    /**
     * A fill always ends on a bar line. If fewer than this many steps are left
     * in the bar when it is triggered, it runs on through the following bar.
     */
    minSteps: number;
    /**
     * Fill hits (FILLS in patterns.ts) play on their layers even when those
     * layers are off, so a flick is always heard (even in a kick-only groove).
     */
    overridesLayerToggles: boolean;
  };
  bass: {
    /** Lowest MIDI note the bass root may take; the root sits in rootLow..rootLow+11. 28 = E1. */
    rootLow: number;
    /** Velocity multiplier on the pattern velocities. */
    gain: number;
    /** Gap left before the next bass note or the bar line, in steps (keeps notes detached). */
    releaseGapSteps: number;
  };
  voicing: {
    /** Lowest MIDI note any chord voicing may use (above the highest bass note, rootLow + 23). 52 = E3. */
    minNote: number;
    /** Highest MIDI note any chord voicing may use. 84 = C6. */
    maxNote: number;
    /** Target mean pitch (MIDI) of the voicing at voicing height 0 ... */
    centreLow: number;
    /** ... and at voicing height 1. In between it moves linearly. */
    centreHigh: number;
    /** At most this many notes per voicing (an 11th chord drops its fifth). */
    maxNotes: number;
    close: VoicingStyleParams;
    open: VoicingStyleParams;
    /** Cost per semitone of total voice movement from the previous voicing. */
    moveWeight: number;
    /** Cost per semitone between the voicing's mean pitch and the target centre. */
    centreWeight: number;
    /** Cost per semitone between the span and the style's preferred span. */
    spanWeight: number;
    /**
     * Cost of an extension (9th, 11th, 13th) or sus2 as the lowest voicing
     * note: the bottom of a voicing should be a root, 3rd, 4th, 5th or 7th, or
     * the colour tones muddy the bass (a ♯11 at the bottom sounds like a tritone over it).
     */
    bottomExtensionCost: number;
    /**
     * A voicing of 4+ chord tones may leave out the root and/or the perfect
     * fifth (the bass has the root); each omitted note costs this much. Gives
     * the voice leading room, e.g. the rootless m9 (♭3 5 ♭7 9).
     */
    omitCost: number;
    /** Below this MIDI note the two lowest voicing notes must be at least lowIntervalMin apart (no mud). */
    lowIntervalNote: number;
    lowIntervalMin: number;
  };
  chords: {
    /** Velocity multiplier on the chord rhythm velocities. */
    gain: number;
    /**
     * Entry from rest: a pose formed mid-bar while the chords rest starts a
     * swell (a held pad of the queued chord, fading in) on that step, if at
     * least this many steps are left before the bar line. With fewer, the
     * entry starts on the bar line (a swell that short is only a smear).
     */
    swellMinSteps: number;
    /**
     * Entry from rest: the chords' level and brightness ramp up over at least
     * this many beats from the swell's start (or from the bar's first notes),
     * and over the whole swell when it is longer. So a pose formed just before
     * the bar line keeps opening through the first beats, and one formed early
     * has finished rising when beat 1 lands.
     */
    entryBeats: number;
  };
  /** The lead layer's riff (riff.ts; motifs and articulations in patterns.ts). */
  riff: {
    /**
     * The riff's lowest note (rung 0) is the first ladder note above the top
     * of the bar's chord voicing, with that floor clamped to floorLow..floorHigh
     * (MIDI). A close voicing at height 0 tops out near E4 (64), so the floor
     * rarely needs the low clamp; the high clamp G5 (79) keeps the riff out of
     * the shrill octave above a high open voicing (it then overlaps the
     * voicing's top notes instead of sitting above them).
     */
    floorLow: number;
    floorHigh: number;
    /** The ladder runs this many semitones up from the floor (an octave and a fifth: 8+ rungs for the motifs' 0..7). */
    span: number;
    /** Steps within the bar that are strong beats: a riff note there is always a chord tone. */
    strongSteps: readonly number[];
    /** Velocity multiplier on the motif velocities. */
    gain: number;
    /** Random velocity variation per note, +- this fraction (seeded, see rng.ts). */
    velocityJitter: number;
    /** RIFF_ARTICULATIONS entry used whatever the roll when the riff does not follow it (controls.riffFollowsRoll off). */
    fixedArticulation: string;
  };
}

export const DEFAULT_MUSIC_CONFIG: MusicConfig = {
  tempo: { defaultBpm: 122, minBpm: 100, maxBpm: 135 },
  time: { defaultSwing: 0.4, maxSwing: 1 / 3, phraseBars: 8 },
  drums: {
    gain: { kick: 1, clap: 0.85, hatClosed: 0.6, hatOpen: 0.6, perc: 0.7, shaker: 0.45 },
    intensityVelocityFloor: 0.75,
    velocityJitter: { kick: 0, clap: 0.04, hatClosed: 0.12, hatOpen: 0.06, perc: 0.1, shaker: 0.15 },
    humanize: { kick: 0, clap: 0.02, hatClosed: 0.04, hatOpen: 0.03, perc: 0.05, shaker: 0.06 },
    duration: { kick: 0.5, clap: 0.25, hatClosed: 0.1, perc: 0.2, shaker: 0.1 },
    openHatMin: 0.15,
    openHatMax: 0.45,
    phraseEndVariation: true,
  },
  fill: { minSteps: 4, overridesLayerToggles: true },
  bass: { rootLow: 28, gain: 1, releaseGapSteps: 0.25 },
  voicing: {
    minNote: 52,
    maxNote: 84,
    centreLow: 58,
    centreHigh: 71,
    maxNotes: 5,
    close: { preferredSpan: 12, maxSpan: 19, clusterCost: 0 },
    open: { preferredSpan: 24, maxSpan: 31, clusterCost: 2.5 },
    moveWeight: 1,
    centreWeight: 2.5,
    spanWeight: 0.3,
    bottomExtensionCost: 6,
    omitCost: 3,
    lowIntervalNote: 57,
    lowIntervalMin: 3,
  },
  chords: { gain: 1, swellMinSteps: 4, entryBeats: 2 },
  riff: {
    floorLow: 64,
    floorHigh: 79,
    span: 19,
    strongSteps: [0, 4, 8, 12],
    gain: 0.9,
    velocityJitter: 0.06,
    fixedArticulation: 'medium',
  },
};

export type MusicConfigOverrides = { [K in keyof MusicConfig]?: Partial<MusicConfig[K]> };

/** Defaults with per-group overrides (one level deep; nested records are replaced whole). */
export function makeMusicConfig(overrides: MusicConfigOverrides = {}): MusicConfig {
  const out = structuredClone(DEFAULT_MUSIC_CONFIG);
  for (const key of Object.keys(overrides) as Array<keyof MusicConfig>) {
    Object.assign(out[key], overrides[key]);
  }
  return out;
}
