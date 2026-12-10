// Pure control -> audio parameter mappings (no Web Audio here, so all of it
// is unit-tested). The graph and the voices call these.

import type { AudioConfig, DuckTarget } from './config';
import type { ChordEnvelope, ChordPatch } from './patches';

export function dbToGain(db: number): number {
  return Math.pow(10, db / 20);
}

/** dBFS of a linear amplitude; -Infinity for 0. */
export function gainToDb(gain: number): number {
  return gain > 0 ? 20 * Math.log10(gain) : -Infinity;
}

export function midiToHz(note: number): number {
  return 440 * Math.pow(2, (note - 69) / 12);
}

function clamp(x: number, lo: number, hi: number): number {
  return Math.min(hi, Math.max(lo, Number.isFinite(x) ? x : lo));
}

/** Exponential interpolation a -> b for t in 0..1. */
export function expLerp(a: number, b: number, t: number): number {
  return a * Math.pow(b / a, clamp(t, 0, 1));
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

/** controls.chordCutoff 0..1 -> low-pass cutoff in Hz, exponential (equal steps = equal musical intervals). */
export function chordCutoffHz(x: number, cfg: AudioConfig['chordCutoff']): number {
  return expLerp(cfg.minHz, cfg.maxHz, x);
}

export interface DjFilterParams {
  /** Low-pass cutoff, Hz. */
  lpHz: number;
  /** High-pass cutoff, Hz. */
  hpHz: number;
  /** Resonance of the active side. */
  q: number;
  /** 0 = filter out of the path (dry), 1 = fully through the filter. */
  wet: number;
}

/**
 * DJ filter on the groove bus. grooveFilter -1..1: negative closes a
 * low-pass down from lpOpenHz to lpClosedHz, positive raises a high-pass from
 * hpOpenHz to hpClosedHz, both exponentially. Inside the dead zone the
 * filter is bypassed (wet 0). Just outside it the path crossfades into the
 * filter while the cutoffs are still at their transparent ends, so there is
 * no step in the sound.
 */
export function djFilterParams(x: number, cfg: AudioConfig['djFilter']): DjFilterParams {
  const v = clamp(x, -1, 1);
  const a = Math.abs(v);
  if (a <= cfg.deadZone) return { lpHz: cfg.lpOpenHz, hpHz: cfg.hpOpenHz, q: cfg.qMin, wet: 0 };
  const u = (a - cfg.deadZone) / (1 - cfg.deadZone);
  const wet = cfg.fadeWidth > 0 ? Math.min(1, (a - cfg.deadZone) / cfg.fadeWidth) : 1;
  const q = lerp(cfg.qMin, cfg.qMax, u);
  if (v < 0) return { lpHz: expLerp(cfg.lpOpenHz, cfg.lpClosedHz, u), hpHz: cfg.hpOpenHz, q, wet };
  return { lpHz: cfg.lpOpenHz, hpHz: expLerp(cfg.hpOpenHz, cfg.hpClosedHz, u), q, wet };
}

export interface SendLevels {
  chordsReverb: number;
  chordsDelay: number;
  leadReverb: number;
  leadDelay: number;
}

/** controls.send 0..1 -> send gains (0 = completely dry). */
export function sendLevels(send: number, cfg: AudioConfig['sends']): SendLevels {
  const s = clamp(send, 0, 1);
  const reverb = cfg.reverbMax * Math.pow(s, cfg.reverbCurve);
  const delay = cfg.delayMax * Math.pow(s, cfg.delayCurve);
  return { chordsReverb: reverb, chordsDelay: delay, leadReverb: reverb * cfg.leadScale, leadDelay: delay * cfg.leadScale };
}

/** Tempo-synced delay time. */
export function delayTimeSec(bpm: number, beats: number): number {
  return (beats * 60) / Math.max(1, bpm);
}

/** One setTargetAtTime call. */
export interface TargetStep {
  value: number;
  time: number;
  tau: number;
}

/** Linear gain at the bottom of a duck for a kick of `velocity` (0..1). */
export function duckFloor(depthDb: number, velocity: number): number {
  return dbToGain(depthDb * clamp(velocity, 0, 1));
}

/**
 * Sidechain duck for a kick at `time`: the gain falls towards the floor with
 * attackTau, holds, then recovers towards 1 with releaseTau. Only
 * setTargetAtTime, so overlapping ducks and cancellation are click-free.
 */
export function sidechainAutomation(time: number, velocity: number, depthDb: number, cfg: AudioConfig['sidechain']): TargetStep[] {
  const floor = duckFloor(depthDb, velocity);
  return [
    { value: floor, time, tau: cfg.attackTauSec },
    { value: 1, time: time + cfg.holdSec, tau: cfg.releaseTauSec },
  ];
}

/** Gain `dt` seconds after a kick (starting from 1), evaluating sidechainAutomation analytically. */
export function sidechainGainAt(dt: number, velocity: number, depthDb: number, cfg: AudioConfig['sidechain']): number {
  if (dt < 0) return 1;
  const floor = duckFloor(depthDb, velocity);
  const down = (t: number): number => floor + (1 - floor) * Math.exp(-t / cfg.attackTauSec);
  if (dt < cfg.holdSec) return down(dt);
  const atHold = down(cfg.holdSec);
  return 1 + (atHold - 1) * Math.exp(-(dt - cfg.holdSec) / cfg.releaseTauSec);
}

export type DuckDepths = Record<DuckTarget, number>;

/** Velocity -> gain curve for one-shots (a little steeper than linear so soft ghost notes sit back). */
export function velocityGain(velocity: number, curve = 1.3): number {
  return Math.pow(clamp(velocity, 0, 1), curve);
}

/** Filter brightness from velocity: `hz` at full velocity, `octaves` lower at velocity 0. */
export function velocityHz(hz: number, velocity: number, octaves: number): number {
  return hz * Math.pow(2, octaves * (clamp(velocity, 0, 1) - 1));
}

/**
 * The chord envelope for controls.stabPad 0..1: times interpolate
 * geometrically between the patch's stab and pad ends, levels linearly.
 */
export function chordEnvelope(stabPad: number, patch: Pick<ChordPatch, 'stab' | 'pad'>): ChordEnvelope {
  const t = clamp(stabPad, 0, 1);
  const a = patch.stab;
  const b = patch.pad;
  return {
    attackTauSec: expLerp(a.attackTauSec, b.attackTauSec, t),
    decayTauSec: expLerp(a.decayTauSec, b.decayTauSec, t),
    sustain: lerp(a.sustain, b.sustain, t),
    releaseTauSec: expLerp(a.releaseTauSec, b.releaseTauSec, t),
    filterEnvCents: lerp(a.filterEnvCents, b.filterEnvCents, t),
    filterTauSec: expLerp(a.filterTauSec, b.filterTauSec, t),
  };
}

/**
 * How far (octaves) an entry ramp lowers the chord cutoff for a chordCutoff
 * control value: cfg.cutoffOctaves, but never below the cutoff of
 * cfg.floorCutoff (none at all from there down: that is dark already).
 */
export function entryCutoffOctaves(chordCutoff: number, cfg: AudioConfig['chordEntry'], cutoff: AudioConfig['chordCutoff']): number {
  const room = (clamp(chordCutoff, 0, 1) - cfg.floorCutoff) * Math.log2(cutoff.maxHz / cutoff.minHz);
  return clamp(room, 0, Math.max(0, cfg.cutoffOctaves));
}

/**
 * The chord entry ramp at progress p (0..1): the chord channel's gain and the
 * multiplier on the chord cutoff (Hz), which starts `cutoffOctaves` down.
 */
export function entryRampAt(p: number, cfg: AudioConfig['chordEntry'], cutoffOctaves = cfg.cutoffOctaves): { gain: number; cutoffScale: number } {
  const u = Math.pow(clamp(p, 0, 1), Math.max(0.05, cfg.shape));
  return { gain: dbToGain(cfg.startDb * (1 - u)), cutoffScale: Math.pow(2, -cutoffOctaves * (1 - u)) };
}

export interface EntryRampPoint {
  /** Seconds from the start of the ramp. */
  time: number;
  gain: number;
  cutoffScale: number;
}

/**
 * The entry ramp over durSec as `segments` straight pieces: points for
 * linearRampToValueAtTime, the first at 0 (the start values), the last at
 * durSec (gain 1, cutoff scale 1).
 */
export function entryRampPoints(durSec: number, cfg: AudioConfig['chordEntry'], cutoffOctaves = cfg.cutoffOctaves, segments = 24): EntryRampPoint[] {
  const n = Math.max(1, Math.round(segments));
  const d = Math.max(0, durSec);
  return Array.from({ length: n + 1 }, (_, i) => ({ time: (d * i) / n, ...entryRampAt(i / n, cfg, cutoffOctaves) }));
}

/** The chordCutoff control value whose cutoff is `scale` x the cutoff of `x` (e.g. under the entry ramp); may go below 0. */
export function scaledCutoffControl(x: number, scale: number, cfg: AudioConfig['chordCutoff']): number {
  return x + Math.log(Math.max(1e-6, scale)) / Math.log(cfg.maxHz / cfg.minHz);
}

/** How dark chord notes are for a chordCutoff control value: 0 at fromCutoff and above, 1 at fullCutoff and below, smoothstep between. */
export function chordDarkness(chordCutoff: number, cfg: AudioConfig['chordDark']): number {
  const span = cfg.fromCutoff - cfg.fullCutoff;
  if (!(span > 0)) return chordCutoff <= cfg.fullCutoff ? 1 : 0;
  const u = clamp((cfg.fromCutoff - chordCutoff) / span, 0, 1);
  return u * u * (3 - 2 * u);
}

/**
 * A chord envelope at `darkness` (0..1): the filter envelope scaled towards
 * cfg.filterEnvScale and the attack slowed towards cfg.attackTauSec
 * (geometrically; a slower attack of the patch's own is kept).
 */
export function darkenChordEnvelope(env: ChordEnvelope, darkness: number, cfg: AudioConfig['chordDark']): ChordEnvelope {
  const d = clamp(darkness, 0, 1);
  return {
    ...env,
    filterEnvCents: env.filterEnvCents * lerp(1, cfg.filterEnvScale, d),
    attackTauSec: expLerp(env.attackTauSec, Math.max(env.attackTauSec, cfg.attackTauSec), d),
  };
}

/** Scale on a chord note's percussion pings and FM attack brightness at `darkness`. */
export function chordTransientScale(darkness: number, cfg: AudioConfig['chordDark']): number {
  return lerp(1, cfg.transientScale, clamp(darkness, 0, 1));
}

/** WaveShaper curve: tanh saturation normalised so +-1 maps to +-1. drive <= 1 gives a straight line. */
export function saturationCurve(drive: number, n = 2048): Float32Array<ArrayBuffer> {
  const out = new Float32Array(n);
  const d = Math.max(1e-3, drive);
  const norm = Math.tanh(d);
  for (let i = 0; i < n; i++) {
    const x = (i / (n - 1)) * 2 - 1;
    out[i] = drive <= 1 ? x : Math.tanh(d * x) / norm;
  }
  return out;
}

/**
 * WaveShaper curve for the master soft clipper. The curve's input range
 * -1..1 stands for -inputRange..inputRange (the shaper is fed through a gain
 * of 1/inputRange), so signals above full scale are caught too. Identity up
 * to `knee`, then a tanh shoulder that never exceeds `ceiling`.
 */
export function softClipCurve(knee: number, ceiling: number, inputRange = 4, n = 8192): Float32Array<ArrayBuffer> {
  const out = new Float32Array(n);
  const room = Math.max(1e-6, ceiling - knee);
  for (let i = 0; i < n; i++) {
    const x = ((i / (n - 1)) * 2 - 1) * inputRange;
    const a = Math.abs(x);
    const y = a <= knee ? a : knee + room * Math.tanh((a - knee) / room);
    out[i] = Math.sign(x) * y;
  }
  return out;
}

/** Stereo pan position helper: clamps to -1..1. */
export function panValue(p: number): number {
  return clamp(p, -1, 1);
}
