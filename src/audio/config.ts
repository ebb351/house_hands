// Every tunable of the audio engine in one place (same style as
// src/features/config.ts and src/music/config.ts). Units are stated per field:
// seconds, Hz, dB (dBFS for absolute levels), linear 0..1 gains. Voice sound
// design lives in patches.ts; this file holds the mix, the effects, the
// sidechain and the scheduler.

import type { Layer } from '../music/types';

/**
 * Mixer channels (one per playable sound). The two hat layers of the core
 * (closed and open) share one channel. Also the names of the voice kinds a
 * patch is chosen for.
 */
export type MixChannel = 'kick' | 'clap' | 'hats' | 'perc' | 'shaker' | 'bass' | 'chords' | 'lead';
export const MIX_CHANNELS: readonly MixChannel[] = ['kick', 'clap', 'hats', 'perc', 'shaker', 'bass', 'chords', 'lead'];

/** Channels that go through the groove bus (DJ filter). */
export const GROOVE_CHANNELS: readonly MixChannel[] = ['kick', 'clap', 'hats', 'perc', 'shaker', 'bass'];

/** Channels ducked by the kick (plus the effect returns). */
export type DuckTarget = 'bass' | 'chords' | 'lead' | 'fx';

export function channelOfLayer(layer: Layer): MixChannel {
  return layer === 'hatClosed' || layer === 'hatOpen' ? 'hats' : layer;
}

export interface CompressorParams {
  thresholdDb: number;
  kneeDb: number;
  ratio: number;
  attackSec: number;
  releaseSec: number;
}

export interface AudioConfig {
  scheduler: {
    /** How far ahead of the audio clock steps are scheduled. */
    lookaheadSec: number;
    /** Lookahead while the page is hidden (timers are throttled; latency does not matter). */
    hiddenLookaheadSec: number;
    /** Timer tick interval (Web Worker, setInterval fallback). */
    tickMs: number;
    /** Nothing is ever scheduled closer to "now" than this (a late tick clamps or drops). */
    minLeadSec: number;
    /**
     * A tick later than this behind the grid does not try to catch up step by
     * step: the grid is moved to "now" (the music pauses for the gap instead
     * of skipping a stretch of it).
     */
    resyncAfterSec: number;
    /** Delay from start() to the first downbeat. */
    startDelaySec: number;
  };
  /**
   * Time constant of the smoothing on audio-only controls (filter, cutoff,
   * send, delay time). Settles to within 5% in 3x this.
   */
  controlTauSec: number;
  mix: {
    /**
     * Fixed lane levels in dB, applied on top of the patch output, chosen so
     * any combination of layers is balanced. The user's mixer level trims on
     * top of this.
     */
    levelDb: Record<MixChannel, number>;
    /** Pan of each drum channel bus, -1..1 (voices may add their own pan). */
    pan: Record<MixChannel, number>;
  };
  sidechain: {
    /** How far each target is pulled down at a full-velocity kick, dB (negative). */
    depthDb: Record<DuckTarget, number>;
    /** Time constant of the duck going down, s. */
    attackTauSec: number;
    /** How long the duck holds at depth before recovering, s. */
    holdSec: number;
    /** Time constant of the recovery, s (within 1 dB after ~2.2x this for -8 dB). */
    releaseTauSec: number;
  };
  djFilter: {
    /** |grooveFilter| below this: the filter is out of the signal path entirely. */
    deadZone: number;
    /** Width (in control units) of the crossfade from bypass into the filter just outside the dead zone. */
    fadeWidth: number;
    /** Low-pass cutoff at the dead-zone edge and fully closed (grooveFilter = -1), Hz. Exponential in between. */
    lpOpenHz: number;
    lpClosedHz: number;
    /** High-pass cutoff at the dead-zone edge and fully open (grooveFilter = +1), Hz. */
    hpOpenHz: number;
    hpClosedHz: number;
    /** Resonance (Q) at the edge of the dead zone and at the extreme. */
    qMin: number;
    qMax: number;
  };
  chordCutoff: {
    /** Chord filter cutoff at chordCutoff 0 and 1, Hz (exponential in between). */
    minHz: number;
    maxHz: number;
  };
  /**
   * Chords entering from rest (the sequencer's entryBeats, src/music/chordPart.ts):
   * a ramp on the chord channel's level and on the chord cutoff, from
   * (startDb, cutoffOctaves down) to (0 dB, the cutoff) over the entry's beats.
   */
  chordEntry: {
    /** Level at the start of the ramp, dB. */
    startDb: number;
    /** Cutoff at the start of the ramp, octaves below the chord cutoff ... */
    cutoffOctaves: number;
    /**
     * ... but not below the cutoff of this chordCutoff control value (no
     * cutoff ramp at all from there down: the hand has it dark already, and
     * lower still the chords vanish under the channel's low cut).
     */
    floorCutoff: number;
    /**
     * Shape: progress^shape, on dB and on octaves. 1 = straight lines in dB
     * and octaves; above 1 the rise starts slowly and speeds up into the end.
     */
    shape: number;
    /** Release time constant of a swell note let go with a quick noteOff (fist, new chord, stab rhythm), s. */
    quickReleaseTauSec: number;
  };
  /**
   * Dark chords: with the chord cutoff control low, each chord note's own
   * filter envelope (which rides on top of the cutoff) is scaled down and its
   * attack slowed, so the darkest hand position gives soft, dark hits on every
   * patch. Smooth (smoothstep) between the two control values; during an
   * entry ramp the ramp's lower cutoff counts too.
   */
  chordDark: {
    /** chordCutoff control at and above which notes are untouched ... */
    fromCutoff: number;
    /** ... and at and below which they are fully dark. */
    fullCutoff: number;
    /** Filter envelope depth when fully dark, as a fraction of the patch's. */
    filterEnvScale: number;
    /** Attack time constant when fully dark, s (a patch's slower attack is kept). */
    attackTauSec: number;
    /** Percussion pings and the FM attack brightness (index above sustain) when fully dark, fraction of the patch's. */
    transientScale: number;
  };
  sends: {
    /** Send level to the reverb and to the delay at send = 1 (linear). */
    reverbMax: number;
    delayMax: number;
    /** Shape exponents: level = max * send^curve. */
    reverbCurve: number;
    delayCurve: number;
    /** Lead sends relative to the chords' (the lead stays a little drier). */
    leadScale: number;
    /** Fixed send from the clap into its short room (linear). */
    clapRoom: number;
  };
  reverb: {
    /** RT60 of the generated hall, s. */
    decaySec: number;
    preDelaySec: number;
    /** Brightness of the impulse at its start and at its end (one-pole low-pass cutoff), Hz. */
    brightHz: number;
    darkHz: number;
    /** Filters on the reverb input, Hz. */
    lowCutHz: number;
    highCutHz: number;
    /** Return level, dB. */
    returnDb: number;
  };
  clapRoom: { decaySec: number; brightHz: number; darkHz: number; returnDb: number };
  delay: {
    /** Delay time in beats (0.75 = dotted 8th). Follows the tempo. */
    beats: number;
    /** Feedback per repeat (linear, < 1). */
    feedback: number;
    /** Filters inside the feedback loop, Hz: repeats get thinner and darker. */
    lowCutHz: number;
    highCutHz: number;
    returnDb: number;
    /** Maximum delay line length, s. */
    maxDelaySec: number;
  };
  master: {
    /** Gentle glue compression on the mix bus. */
    glue: CompressorParams;
    /** Fast limiter (DynamicsCompressor) after the glue. */
    limiter: CompressorParams;
    /** Gain into the limiter, dB (gain staging). */
    trimDb: number;
    /** Soft clipper after the limiter: identity up to `clipKnee`, then saturates smoothly to `clipCeiling` (linear). */
    clipKnee: number;
    clipCeiling: number;
    /** Default master volume 0..1 (after the clipper, so it never adds clipping). */
    volume: number;
  };
  meters: {
    /** Samples per meter reading (AnalyserNode fftSize). */
    fftSize: number;
    /** How long the master clip light stays on, ms. */
    clipHoldMs: number;
  };
  /** High-pass on each channel, Hz (0 = none): keeps chords and lead out of the bass's register (and removes FM DC). */
  lowCutHz: Record<MixChannel, number>;
  /** Each channel's saturation drive (1 = none; tanh). Kick and bass get a little. */
  drive: Record<MixChannel, number>;
  /**
   * Scale on every bass patch's upper layer (patches.ts BassUpperLayer: the
   * harmonics in ~150-600 Hz that make the bass line audible on laptop
   * speakers). 1 = as designed, 0 = off (the phase 3 sound, inaudible on a
   * laptop). Turn down if the bass sounds buzzy in headphones, up if it
   * disappears on the laptop.
   */
  bassHarmonics: number;
  /** Length of the seeded white-noise buffer the noise voices share, s. */
  noiseSec: number;
  /** Fade used when a voice is cut (stop, mono steal, choke), s (time constant). */
  killTauSec: number;
}

export const DEFAULT_AUDIO_CONFIG: AudioConfig = {
  scheduler: {
    lookaheadSec: 0.12,
    hiddenLookaheadSec: 0.6,
    tickMs: 25,
    minLeadSec: 0.012,
    resyncAfterSec: 0.4,
    startDelaySec: 0.08,
  },
  controlTauSec: 0.008,
  mix: {
    levelDb: { kick: -12, clap: -10.5, hats: -11, perc: -9.5, shaker: -14, bass: -17.5, chords: -5, lead: -12 },
    pan: { kick: 0, clap: 0, hats: 0.12, perc: 0, shaker: -0.22, bass: 0, chords: 0, lead: 0 },
  },
  sidechain: {
    depthDb: { bass: -9, chords: -7, lead: -4.5, fx: -6 },
    attackTauSec: 0.0025,
    holdSec: 0.035,
    releaseTauSec: 0.1,
  },
  djFilter: {
    deadZone: 0.06,
    fadeWidth: 0.06,
    lpOpenHz: 18000,
    lpClosedHz: 180,
    hpOpenHz: 20,
    hpClosedHz: 2200,
    qMin: 0.75,
    qMax: 1.8,
  },
  chordCutoff: { minHz: 200, maxHz: 8000 },
  chordEntry: { startDb: -12, cutoffOctaves: 2, floorCutoff: 0.12, shape: 1, quickReleaseTauSec: 0.06 },
  // Lower third of the control: 0.35 = about 730 Hz, 0.12 = about 310 Hz (the right hand's lowest is 0.1).
  chordDark: { fromCutoff: 0.35, fullCutoff: 0.12, filterEnvScale: 0.1, attackTauSec: 0.005, transientScale: 0.3 },
  sends: {
    reverbMax: 1,
    delayMax: 0.6,
    reverbCurve: 0.8,
    delayCurve: 1.2,
    leadScale: 0.85,
    clapRoom: 0.35,
  },
  reverb: {
    decaySec: 2.8,
    preDelaySec: 0.022,
    brightHz: 7000,
    darkHz: 1400,
    lowCutHz: 280,
    highCutHz: 7500,
    returnDb: 0,
  },
  clapRoom: { decaySec: 0.55, brightHz: 9000, darkHz: 3000, returnDb: -6 },
  delay: { beats: 0.75, feedback: 0.36, lowCutHz: 380, highCutHz: 3400, returnDb: -2, maxDelaySec: 2 },
  master: {
    glue: { thresholdDb: -14, kneeDb: 8, ratio: 2, attackSec: 0.015, releaseSec: 0.18 },
    limiter: { thresholdDb: -4, kneeDb: 0, ratio: 20, attackSec: 0.001, releaseSec: 0.1 },
    trimDb: -1.5,
    clipKnee: 0.6,
    clipCeiling: 0.88,
    volume: 1,
  },
  meters: { fftSize: 1024, clipHoldMs: 1200 },
  lowCutHz: { kick: 0, clap: 0, hats: 0, perc: 0, shaker: 0, bass: 0, chords: 110, lead: 140 },
  drive: { kick: 1.7, clap: 1, hats: 1, perc: 1, shaker: 1, bass: 2.6, chords: 1, lead: 1 },
  bassHarmonics: 1,
  noiseSec: 2,
  killTauSec: 0.006,
};
