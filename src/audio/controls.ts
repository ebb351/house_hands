// Partial control updates for the engine (nested layers merge).

import { sanitizeControls, type GrooveLayers, type MusicControls } from '../music/controls';

/** A partial MusicControls whose `layers` may also be partial. */
export type ControlsPatch = Partial<Omit<MusicControls, 'layers'>> & { layers?: Partial<GrooveLayers> };

/** `base` with `patch` applied (layers merged, not replaced), sanitised. */
export function mergeControls(base: MusicControls, patch: ControlsPatch): MusicControls {
  const layers = { ...base.layers, ...(patch.layers ?? {}) };
  return sanitizeControls({ ...base, ...patch, layers });
}
