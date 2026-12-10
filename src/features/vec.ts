import type { Point3 } from '../tracking/types';

export type Vec3 = Point3;

export const sub = (a: Vec3, b: Vec3): Vec3 => ({ x: a.x - b.x, y: a.y - b.y, z: a.z - b.z });
export const add = (a: Vec3, b: Vec3): Vec3 => ({ x: a.x + b.x, y: a.y + b.y, z: a.z + b.z });
export const scale = (a: Vec3, k: number): Vec3 => ({ x: a.x * k, y: a.y * k, z: a.z * k });
export const dot = (a: Vec3, b: Vec3): number => a.x * b.x + a.y * b.y + a.z * b.z;
export const cross = (a: Vec3, b: Vec3): Vec3 => ({
  x: a.y * b.z - a.z * b.y,
  y: a.z * b.x - a.x * b.z,
  z: a.x * b.y - a.y * b.x,
});
export const length = (a: Vec3): number => Math.hypot(a.x, a.y, a.z);
export const distance = (a: Vec3, b: Vec3): number => length(sub(a, b));

/** Unit vector, or the zero vector for a degenerate input. */
export function normalize(a: Vec3): Vec3 {
  const l = length(a);
  return l > 1e-12 ? scale(a, 1 / l) : { x: 0, y: 0, z: 0 };
}

export function mean(points: readonly Vec3[]): Vec3 {
  let x = 0;
  let y = 0;
  let z = 0;
  for (const p of points) {
    x += p.x;
    y += p.y;
    z += p.z;
  }
  const n = Math.max(points.length, 1);
  return { x: x / n, y: y / n, z: z / n };
}

/** Unsigned angle between two vectors in degrees (0 for a degenerate input). */
export function angleDeg(a: Vec3, b: Vec3): number {
  const la = length(a);
  const lb = length(b);
  if (la < 1e-12 || lb < 1e-12) return 0;
  return (Math.acos(clamp(dot(a, b) / (la * lb), -1, 1)) * 180) / Math.PI;
}

/** Distance from point `p` to the segment from `a` to `b`. */
export function pointSegmentDistance(p: Vec3, a: Vec3, b: Vec3): number {
  const ab = sub(b, a);
  const len2 = dot(ab, ab);
  const t = len2 > 1e-24 ? clamp(dot(sub(p, a), ab) / len2, 0, 1) : 0;
  return distance(p, add(a, scale(ab, t)));
}

/** Component of `v` perpendicular to the unit vector `n`. */
export function projectOntoPlane(v: Vec3, n: Vec3): Vec3 {
  return sub(v, scale(n, dot(v, n)));
}

export function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

/** Linear map of v from [from, to] onto [0, 1], clamped. `from` may be greater than `to`. */
export function ramp(v: number, from: number, to: number): number {
  if (from === to) return v >= to ? 1 : 0;
  return clamp((v - from) / (to - from), 0, 1);
}

/** Wraps degrees into (-180, 180]. */
export function wrapDeg(a: number): number {
  const r = ((((a + 180) % 360) + 360) % 360) - 180;
  return r === -180 ? 180 : r;
}
