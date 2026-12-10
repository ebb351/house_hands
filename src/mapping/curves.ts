// The curve shapes a mapping row can use, as pure functions over plain data.

/** Continuous input range -> output range. */
export interface RangeCurve {
  /** Input range [low, high] in the feature's units (low < high). Outside it the output clamps. */
  in: readonly [number, number];
  /** Output at in[0] and at in[1] (swapped when `invert`). */
  out: readonly [number, number];
  /** Higher input = lower output (e.g. y grows downwards, but a higher hand means more). */
  invert?: boolean;
  /**
   * Bipolar rows: inputs within centre +- halfWidth give the middle of `out`
   * (e.g. a hand's natural resting roll = filter off); the two sides scale
   * linearly from the dead zone's edge to the range's ends.
   */
  deadZone?: { centre: number; halfWidth: number };
  /**
   * Output units. The output only moves once the new value is more than this
   * away from the value last output (stops jitter at a note or pattern
   * boundary). The ends of `out` and the dead zone's middle always pass.
   */
  deadband?: number;
}

/** Continuous input split into equal zones with hysteresis; outputs the middle of the zone's slice of `out`. */
export interface ZoneCurve {
  in: readonly [number, number];
  out: readonly [number, number];
  invert?: boolean;
  zones: number;
  /** Fraction of a zone width the input must go past an edge before the zone changes. */
  hysteresis: number;
}

const clamp01 = (v: number): number => Math.min(1, Math.max(0, v));
const lerp = (a: number, b: number, t: number): number => a + (b - a) * t;

/** Position 0..1 of `v` in the range, after inversion. */
function unit(v: number, range: readonly [number, number], invert: boolean | undefined): number {
  const [lo, hi] = range;
  const t = hi > lo ? clamp01((v - lo) / (hi - lo)) : 0;
  return invert ? 1 - t : t;
}

/** The curve without deadband. */
export function evalRange(c: RangeCurve, v: number): number {
  const [o0, o1] = c.out;
  const dz = c.deadZone;
  if (!dz) return lerp(o0, o1, unit(v, c.in, c.invert));
  const [lo, hi] = c.in;
  const mid = (o0 + o1) / 2;
  const a = dz.centre - dz.halfWidth;
  const b = dz.centre + dz.halfWidth;
  if (v >= a && v <= b) return mid;
  // Side 0..1 away from the dead zone, towards in[0] (below) or in[1] (above).
  const below = v < a;
  const t = below ? (a > lo ? clamp01((a - v) / (a - lo)) : 1) : hi > b ? clamp01((v - b) / (hi - b)) : 1;
  const towardsLow = below !== !!c.invert;
  return lerp(mid, towardsLow ? o0 : o1, t);
}

/** Apply a deadband: keep `last` unless `next` moved more than `deadband` from it (anchors always pass). */
export function applyDeadband(c: RangeCurve, next: number, last: number | null): number {
  const d = c.deadband ?? 0;
  if (last === null || d <= 0) return next;
  const anchors = [c.out[0], c.out[1], ...(c.deadZone ? [(c.out[0] + c.out[1]) / 2] : [])];
  if (anchors.includes(next)) return next;
  return Math.abs(next - last) > d ? next : last;
}

/** Zone index for `v`, keeping `previous` until the input is `hysteresis` of a zone past its edges. */
export function zoneIndex(c: ZoneCurve, v: number, previous: number | null): number {
  const n = Math.max(1, Math.floor(c.zones));
  const u = unit(v, c.in, c.invert);
  const raw = Math.min(n - 1, Math.floor(u * n));
  if (previous === null || previous < 0 || previous >= n) return raw;
  const lo = (previous - c.hysteresis) / n;
  const hi = (previous + 1 + c.hysteresis) / n;
  return u >= lo && u < hi ? previous : raw;
}

/** The output value of zone `i`: the middle of its slice of `out`. */
export function zoneValue(c: ZoneCurve, i: number): number {
  const n = Math.max(1, Math.floor(c.zones));
  return lerp(c.out[0], c.out[1], (i + 0.5) / n);
}
