// Light envelopes, evaluated analytically at a time (no per-frame state, so a
// dropped animation frame never changes what is drawn). Pure.

/** A one-shot: 0 before `at`, linear rise over `attackSec`, then exponential decay with time constant `decaySec`. */
export function hitEnv(t: number, at: number, attackSec: number, decaySec: number): number {
  const dt = t - at;
  if (dt < 0) return 0;
  if (attackSec > 0 && dt < attackSec) return dt / attackSec;
  return Math.exp(-(dt - Math.max(0, attackSec)) / Math.max(1e-4, decaySec));
}

export interface NoteEnvParams {
  /** Attack time constant, s. */
  attackSec: number;
  /** Decay from the peak towards `sustain`, time constant, s. */
  decaySec: number;
  /** Held level 0..1. */
  sustain: number;
  /** Release after the note ends, time constant, s. */
  releaseSec: number;
}

function held(dt: number, p: NoteEnvParams): number {
  const attack = p.attackSec > 0 ? 1 - Math.exp(-dt / p.attackSec) : 1;
  const decay = p.sustain + (1 - p.sustain) * Math.exp(-dt / Math.max(1e-4, p.decaySec));
  return attack * decay;
}

/**
 * A note: 0 before `at`; attack and decay to the sustain level while held
 * (until `end`, or for as long as `end` is null); then an exponential release
 * from wherever it was at `end`.
 */
export function noteEnv(t: number, at: number, end: number | null, p: NoteEnvParams): number {
  const dt = t - at;
  if (dt < 0) return 0;
  if (end === null || t <= end) return held(dt, p);
  return held(Math.max(0, end - at), p) * Math.exp(-(t - end) / Math.max(1e-4, p.releaseSec));
}

/** A small deterministic hash of an integer to 0..1 (spark placement, grain offset). */
export function hash01(n: number, salt = 0): number {
  let x = (Math.imul(n | 0, 0x9e3779b1) ^ Math.imul(salt | 0, 0x85ebca6b)) >>> 0;
  x = Math.imul(x ^ (x >>> 16), 0x7feb352d) >>> 0;
  x = Math.imul(x ^ (x >>> 15), 0x846ca68b) >>> 0;
  return ((x ^ (x >>> 16)) >>> 0) / 4294967296;
}
