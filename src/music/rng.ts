// Deterministic randomness for the music core. Math.random is never used.
//
// Two flavours:
// - `mulberry32(seed)`: a small stateful generator (tests, random walks).
// - `hash01(seed, ...ints)`: stateless, a pure function of its integer inputs.
//   The sequencer uses only this one, keyed by (seed, step, layer, ...), so a
//   value never depends on how many random numbers were drawn before it: the
//   same seed and the same control history always give the same events, and
//   switching a layer on or off does not reshuffle any other layer.

/** Stateful 32-bit generator; returns floats in [0, 1). */
export function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Stateless hash of integers to a float in [0, 1). Non-integers are truncated. */
export function hash01(seed: number, ...values: number[]): number {
  let h = (seed ^ 0x9e3779b9) >>> 0;
  for (const v of values) {
    h = Math.imul(h ^ (v | 0), 0x85ebca6b) >>> 0;
    h = (h ^ (h >>> 13)) >>> 0;
    h = Math.imul(h, 0xc2b2ae35) >>> 0;
    h = (h ^ (h >>> 16)) >>> 0;
  }
  // Final avalanche so that consecutive inputs give unrelated outputs.
  h = Math.imul(h ^ (h >>> 15), 0x2c1b3c6d) >>> 0;
  h = Math.imul(h ^ (h >>> 12), 0x297a2d39) >>> 0;
  h = (h ^ (h >>> 15)) >>> 0;
  return h / 4294967296;
}
