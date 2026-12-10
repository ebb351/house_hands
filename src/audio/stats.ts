// Level and spectrum statistics of rendered audio (pure, works on plain
// Float32Arrays so it runs in Node tests and in the browser).

import { gainToDb } from './mapping';

export interface BandEnergy {
  label: string;
  loHz: number;
  hiHz: number;
  /** Share of the total spectral energy, 0..1. */
  share: number;
  /** Band energy relative to the total, dB (0 = all energy in this band). */
  relDb: number;
}

export interface AudioStats {
  durationSec: number;
  sampleRate: number;
  /** Highest absolute sample over all channels, dBFS. */
  peakDb: number;
  /** RMS over all channels and samples, dBFS. */
  rmsDb: number;
  /** Samples with |x| >= 1 (at or above full scale). */
  clipped: number;
  bands: BandEnergy[];
}

export const BAND_EDGES: readonly { label: string; loHz: number; hiHz: number }[] = [
  { label: '<100', loHz: 0, hiHz: 100 },
  { label: '100-300', loHz: 100, hiHz: 300 },
  { label: '300-2k', loHz: 300, hiHz: 2000 },
  { label: '2k-8k', loHz: 2000, hiHz: 8000 },
  { label: '>8k', loHz: 8000, hiHz: Infinity },
];

export function peakAndRms(channels: readonly Float32Array[]): { peak: number; rms: number; clipped: number } {
  let peak = 0;
  let sum = 0;
  let n = 0;
  let clipped = 0;
  for (const ch of channels) {
    for (let i = 0; i < ch.length; i++) {
      const x = ch[i] as number;
      const a = Math.abs(x);
      if (a > peak) peak = a;
      if (a >= 1) clipped++;
      sum += x * x;
    }
    n += ch.length;
  }
  return { peak, rms: n > 0 ? Math.sqrt(sum / n) : 0, clipped };
}

/** In-place iterative radix-2 FFT. `re` and `im` have the same power-of-two length. */
export function fft(re: Float64Array, im: Float64Array): void {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) {
      const tr = re[i] as number;
      re[i] = re[j] as number;
      re[j] = tr;
      const ti = im[i] as number;
      im[i] = im[j] as number;
      im[j] = ti;
    }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const ang = (-2 * Math.PI) / len;
    const wr = Math.cos(ang);
    const wi = Math.sin(ang);
    for (let i = 0; i < n; i += len) {
      let cr = 1;
      let ci = 0;
      for (let k = 0; k < len / 2; k++) {
        const a = i + k;
        const b = a + len / 2;
        const xr = (re[b] as number) * cr - (im[b] as number) * ci;
        const xi = (re[b] as number) * ci + (im[b] as number) * cr;
        re[b] = (re[a] as number) - xr;
        im[b] = (im[a] as number) - xi;
        re[a] = (re[a] as number) + xr;
        im[a] = (im[a] as number) + xi;
        const ncr = cr * wr - ci * wi;
        ci = cr * wi + ci * wr;
        cr = ncr;
      }
    }
  }
}

/** Energy per band of the mono sum, from Hann-windowed FFT frames (50% overlap). */
export function bandEnergies(channels: readonly Float32Array[], sampleRate: number, frameSize = 4096): BandEnergy[] {
  const len = Math.min(...channels.map((c) => c.length));
  const totals = BAND_EDGES.map(() => 0);
  const re = new Float64Array(frameSize);
  const im = new Float64Array(frameSize);
  const win = new Float64Array(frameSize);
  for (let i = 0; i < frameSize; i++) win[i] = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (frameSize - 1));
  const hop = frameSize / 2;
  for (let start = 0; start + frameSize <= Math.max(len, frameSize); start += hop) {
    for (let i = 0; i < frameSize; i++) {
      let s = 0;
      for (const ch of channels) s += ch[start + i] ?? 0;
      re[i] = (s / channels.length) * (win[i] as number);
      im[i] = 0;
    }
    fft(re, im);
    for (let k = 1; k < frameSize / 2; k++) {
      const hz = (k * sampleRate) / frameSize;
      const p = (re[k] as number) ** 2 + (im[k] as number) ** 2;
      const b = BAND_EDGES.findIndex((e) => hz >= e.loHz && hz < e.hiHz);
      if (b >= 0) totals[b] = (totals[b] as number) + p;
    }
    if (start + frameSize >= len) break;
  }
  const total = totals.reduce((a, b) => a + b, 0);
  return BAND_EDGES.map((e, i) => {
    const share = total > 0 ? (totals[i] as number) / total : 0;
    return { ...e, share, relDb: share > 0 ? 10 * Math.log10(share) : -Infinity };
  });
}

export function computeStats(channels: readonly Float32Array[], sampleRate: number): AudioStats {
  const { peak, rms, clipped } = peakAndRms(channels);
  const len = channels[0]?.length ?? 0;
  return {
    durationSec: len / sampleRate,
    sampleRate,
    peakDb: gainToDb(peak),
    rmsDb: gainToDb(rms),
    clipped,
    bands: bandEnergies(channels, sampleRate),
  };
}

/** RMS (dBFS) of `samples` over [from, to) seconds, all channels. */
export function windowRmsDb(channels: readonly Float32Array[], sampleRate: number, from: number, to: number): number {
  const a = Math.max(0, Math.floor(from * sampleRate));
  let sum = 0;
  let n = 0;
  for (const ch of channels) {
    const b = Math.min(ch.length, Math.floor(to * sampleRate));
    for (let i = a; i < b; i++) sum += (ch[i] as number) ** 2;
    n += Math.max(0, b - a);
  }
  return gainToDb(n > 0 ? Math.sqrt(sum / n) : 0);
}

export interface DuckingReport {
  /** Median level drop right after the kicks vs just before them, dB (positive = ducked). */
  depthDb: number;
  /** Median time after the kick until the level is back within 1 dB of the pre-kick level, s (Infinity if never within the window). */
  recoverySec: number;
  kicks: number;
}

/**
 * How much a sustained signal (e.g. a soloed pad) is pulled down by the
 * sidechain around each kick time. Uses 5 ms RMS windows.
 */
export function measureDucking(channels: readonly Float32Array[], sampleRate: number, kickTimes: readonly number[], maxRecoverySec = 0.5): DuckingReport {
  const w = 0.005;
  const depths: number[] = [];
  const recoveries: number[] = [];
  for (const k of kickTimes) {
    const before = windowRmsDb(channels, sampleRate, k - 0.025, k - 0.003);
    if (!Number.isFinite(before) || before < -70) continue;
    let minDb = Infinity;
    for (let t = k; t < k + 0.08; t += w) minDb = Math.min(minDb, windowRmsDb(channels, sampleRate, t, t + w));
    depths.push(before - minDb);
    let rec = Infinity;
    for (let t = k + 0.04; t < k + maxRecoverySec; t += w) {
      if (windowRmsDb(channels, sampleRate, t, t + w) >= before - 1) {
        rec = t + w - k;
        break;
      }
    }
    recoveries.push(rec);
  }
  return { depthDb: median(depths), recoverySec: median(recoveries), kicks: depths.length };
}

function median(xs: number[]): number {
  if (xs.length === 0) return NaN;
  const s = [...xs].sort((a, b) => a - b);
  return s[Math.floor(s.length / 2)] as number;
}

/** One line per stat, for logs. */
export function formatStats(s: AudioStats): string {
  const f = (x: number): string => (Number.isFinite(x) ? x.toFixed(1) : '-inf');
  const bands = s.bands.map((b) => `${b.label}:${(b.share * 100).toFixed(1)}%`).join(' ');
  return `peak ${f(s.peakDb)} dBFS  rms ${f(s.rmsDb)} dBFS  clipped ${s.clipped}  bands ${bands}`;
}

/**
 * `channels` through a 2nd-order (12 dB/octave) Butterworth-style high-pass
 * at `hz` (RBJ biquad, Q 0.707), per channel. Pure; for measurements.
 */
export function highpass(channels: readonly Float32Array[], sampleRate: number, hz: number, q = Math.SQRT1_2): Float32Array[] {
  const w0 = (2 * Math.PI * Math.min(hz, sampleRate * 0.49)) / sampleRate;
  const cos = Math.cos(w0);
  const alpha = Math.sin(w0) / (2 * q);
  const a0 = 1 + alpha;
  const b0 = (1 + cos) / 2 / a0;
  const b1 = -(1 + cos) / a0;
  const b2 = b0;
  const a1 = (-2 * cos) / a0;
  const a2 = (1 - alpha) / a0;
  return channels.map((ch) => {
    const out = new Float32Array(ch.length);
    let x1 = 0;
    let x2 = 0;
    let y1 = 0;
    let y2 = 0;
    for (let i = 0; i < ch.length; i++) {
      const x = ch[i] as number;
      const y = b0 * x + b1 * x1 + b2 * x2 - a1 * y1 - a2 * y2;
      out[i] = y;
      x2 = x1;
      x1 = x;
      y2 = y1;
      y1 = y;
    }
    return out;
  });
}

/**
 * Laptop-speaker stand-in: RMS (dBFS) after a 2nd-order high-pass at `hz`
 * (default 180 Hz, roughly where small laptop speakers stop playing). The
 * difference between this and the full-range RMS says how much of a sound a
 * laptop can reproduce.
 */
export function highpassRmsDb(channels: readonly Float32Array[], sampleRate: number, hz = 180): number {
  return gainToDb(peakAndRms(highpass(channels, sampleRate, hz)).rms);
}
