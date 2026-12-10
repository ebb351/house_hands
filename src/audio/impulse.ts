// Seeded sample data: white noise and generated reverb impulse responses.
// Pure (plain Float32Arrays), so offline renders are deterministic and the
// shapes are testable.

import { mulberry32 } from '../music/rng';

/** White noise in -1..1 from a seed. */
export function whiteNoise(length: number, seed: number): Float32Array<ArrayBuffer> {
  const rnd = mulberry32(seed);
  const out = new Float32Array(length);
  for (let i = 0; i < length; i++) out[i] = rnd() * 2 - 1;
  return out;
}

export interface ImpulseParams {
  /** RT60: time for the tail to fall 60 dB, s. */
  decaySec: number;
  preDelaySec: number;
  /** One-pole low-pass cutoff at the start of the tail and at decaySec, Hz (the tail darkens over time). */
  brightHz: number;
  darkHz: number;
}

/**
 * Stereo reverb impulse: decorrelated noise per channel with an exponential
 * decay (-60 dB at decaySec), progressively low-passed, a short fade-in
 * after the pre-delay. Each channel is normalised to unit energy, so a
 * sustained broadband input comes out of the convolver at about its own RMS
 * and the return gain alone sets the level.
 */
export function reverbImpulse(sampleRate: number, p: ImpulseParams, seed: number, channels = 2): Float32Array<ArrayBuffer>[] {
  const pre = Math.round(p.preDelaySec * sampleRate);
  const tail = Math.round(p.decaySec * 1.1 * sampleRate);
  const length = pre + tail;
  const out: Float32Array<ArrayBuffer>[] = [];
  const fadeIn = Math.max(1, Math.round(0.004 * sampleRate));
  for (let c = 0; c < channels; c++) {
    const rnd = mulberry32((seed * 7919 + c * 104729) >>> 0);
    const ch = new Float32Array(length);
    let lp = 0;
    let energy = 0;
    for (let i = 0; i < tail; i++) {
      const t = i / sampleRate;
      const amp = Math.pow(10, (-3 * t) / p.decaySec); // -60 dB at decaySec
      const fc = p.brightHz * Math.pow(p.darkHz / p.brightHz, Math.min(1, t / p.decaySec));
      const a = Math.exp((-2 * Math.PI * fc) / sampleRate);
      lp = (1 - a) * (rnd() * 2 - 1) + a * lp;
      const fade = i < fadeIn ? i / fadeIn : 1;
      const x = lp * amp * fade;
      ch[pre + i] = x;
      energy += x * x;
    }
    const norm = energy > 0 ? 1 / Math.sqrt(energy) : 0;
    for (let i = 0; i < length; i++) ch[i] = (ch[i] as number) * norm;
    out.push(ch);
  }
  return out;
}
