// Reading and writing MusicControls by target name, and building patches. Pure.

import type { ControlsPatch } from '../audio/controls';
import type { MusicControls } from '../music/controls';
import type { ControlTarget, LayerName, NumberTarget, TargetValues } from './types';

export function isLayerTarget(t: ControlTarget): t is `layers.${LayerName}` {
  return t.startsWith('layers.');
}

const layerOf = (t: `layers.${LayerName}`): LayerName => t.slice(7) as LayerName;

export function readTarget(c: Readonly<MusicControls>, t: ControlTarget): number | boolean {
  return isLayerTarget(t) ? c.layers[layerOf(t)] : c[t];
}

/** Set one target on a patch (layers merge). */
export function setTarget(p: ControlsPatch, t: ControlTarget, v: number | boolean): void {
  if (isLayerTarget(t)) p.layers = { ...(p.layers ?? {}), [layerOf(t)]: Boolean(v) };
  else if (t === 'leadOn') p.leadOn = Boolean(v);
  else p[t as NumberTarget] = Number(v);
}

/** A patch from per-target values. */
export function patchFromValues(values: TargetValues): ControlsPatch {
  const p: ControlsPatch = {};
  for (const [t, v] of Object.entries(values) as Array<[ControlTarget, number | boolean | undefined]>) {
    if (v !== undefined) setTarget(p, t, v);
  }
  return p;
}

/** Only the values that differ from `c`, as a patch; null when nothing differs. */
export function diffPatch(c: Readonly<MusicControls>, values: TargetValues): ControlsPatch | null {
  const p: ControlsPatch = {};
  let any = false;
  for (const [t, v] of Object.entries(values) as Array<[ControlTarget, number | boolean | undefined]>) {
    if (v === undefined || readTarget(c, t) === v) continue;
    setTarget(p, t, v);
    any = true;
  }
  return any ? p : null;
}

/** Merge b into a (b wins; layers merge). */
export function mergePatches(a: ControlsPatch | null, b: ControlsPatch | null): ControlsPatch | null {
  if (!a) return b;
  if (!b) return a;
  const layers = a.layers || b.layers ? { ...(a.layers ?? {}), ...(b.layers ?? {}) } : undefined;
  return { ...a, ...b, ...(layers ? { layers } : {}) };
}
