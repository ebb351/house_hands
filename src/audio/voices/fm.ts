// Building blocks shared by the pitched voices: two-operator FM pairs,
// percussion pings, and the bass's upper-harmonic wave.

import type { FmPair, PercussionSpec } from '../patches';
import type { Voice } from './voice';

export interface FmPairNodes {
  carrier: OscillatorNode;
  modulator: OscillatorNode;
  pair: FmPair;
}

/**
 * Attack index of an FM pair for a note's velocity (0..1): velocityIndex 0 =
 * indexAttack for every note, 1 = proportional to velocity. Pure.
 */
export function fmAttackIndex(pair: Pick<FmPair, 'indexAttack' | 'velocityIndex'>, velocity: number): number {
  const v = Math.min(1, Math.max(0, Number.isFinite(velocity) ? velocity : 0));
  const k = Math.min(1, Math.max(0, pair.velocityIndex));
  return pair.indexAttack * (1 - k * (1 - v));
}

/**
 * One FM pair for a note at `hz`, started at `t`, into `dest`. The index is a
 * deviation in Hz on the carrier's frequency (index x modulator Hz), falling
 * from the attack index to indexSustain. Pairs whose carrier would be above
 * Nyquist are skipped (null); a modulator above Nyquist is left out (the
 * carrier then plays a plain sine).
 */
export function playFmPair(v: Voice, hz: number, pair: FmPair, t: number, velocity: number, dest: AudioNode, phase = 0): FmPairNodes | null {
  const nyquist = v.ctx.sampleRate / 2;
  const cHz = hz * pair.carrierRatio;
  const mHz = hz * pair.modRatio;
  if (cHz >= nyquist) return null;
  const carrier = v.osc('sine', cHz, pair.detune, phase);
  const modulator = v.osc('sine', mHz, pair.detune);
  if (mHz < nyquist) {
    const depth = v.gain(0);
    modulator.connect(depth).connect(carrier.frequency);
    depth.gain.setValueAtTime(fmAttackIndex(pair, velocity) * mHz, t);
    depth.gain.setTargetAtTime(pair.indexSustain * mHz, t, pair.indexTauSec);
  }
  const g = v.gain(pair.level);
  if (pair.pan !== 0) carrier.connect(g).connect(v.panner(pair.pan)).connect(dest);
  else carrier.connect(g).connect(dest);
  return { carrier, modulator, pair };
}

/** Move an FM pair to a new note (glide), keeping its ratios. */
export function glideFmPair(n: FmPairNodes, toHz: number, t: number, tau: number): void {
  n.carrier.frequency.setTargetAtTime(toHz * n.pair.carrierRatio, t, tau);
  n.modulator.frequency.setTargetAtTime(toHz * n.pair.modRatio, t, tau);
}

/** A decaying sine ping at `ratio` x the note (organ percussion, key click); skipped above Nyquist. */
export function playPercussion(v: Voice, hz: number, spec: PercussionSpec, t: number, velocity: number, dest: AudioNode): void {
  const f = hz * spec.ratio;
  if (f >= v.ctx.sampleRate / 2 || spec.level <= 0) return;
  const o = v.osc('sine', f);
  const g = v.gain(0);
  o.connect(g).connect(dest);
  g.gain.setTargetAtTime(spec.level * Math.min(1, Math.max(0, velocity)), t, 0.0005);
  g.gain.setTargetAtTime(0, t + 0.0015, spec.tauSec);
}

/**
 * Fourier coefficients (sine terms) of the bass's upper wave: harmonics
 * 2..(1 + partials) at 1/n, no fundamental (the sub has it). Index = harmonic
 * number, as createPeriodicWave expects. The signs alternate like a sawtooth
 * oscillator's series, so the layer adds to a saw bass's own harmonics
 * instead of cancelling its even ones. Pure.
 */
export function upperHarmonics(partials: number): { real: Float32Array<ArrayBuffer>; imag: Float32Array<ArrayBuffer> } {
  const n = Math.max(1, Math.floor(partials));
  const real = new Float32Array(n + 2);
  const imag = new Float32Array(n + 2);
  for (let h = 2; h <= n + 1; h++) imag[h] = (h % 2 === 0 ? -1 : 1) / h;
  return { real, imag };
}

const waveCache = new WeakMap<BaseAudioContext, Map<number, PeriodicWave>>();

/** The upper wave for a context (built once per partial count). */
export function upperWave(ctx: BaseAudioContext, partials: number): PeriodicWave {
  let m = waveCache.get(ctx);
  if (!m) waveCache.set(ctx, (m = new Map()));
  const key = Math.max(1, Math.floor(partials));
  let w = m.get(key);
  if (!w) {
    const { real, imag } = upperHarmonics(key);
    w = ctx.createPeriodicWave(real, imag);
    m.set(key, w);
  }
  return w;
}
