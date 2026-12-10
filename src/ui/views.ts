// The camera app's two views of one engine: which is shown. Pure.
// both = camera left, panel right; camera = camera only; panel = panel only
// (tracking keeps running underneath).

export type View = 'both' | 'camera' | 'panel';
export const VIEWS: readonly View[] = ['both', 'camera', 'panel'];
export const DEFAULT_VIEW: View = 'both';
export const VIEW_STORAGE_KEY = 'gesture-synth.view';

export const VIEW_LABELS: Readonly<Record<View, string>> = { camera: 'CAM', both: 'BOTH', panel: 'PANEL' };

export function parseView(v: string | null | undefined): View | null {
  const s = (v ?? '').trim().toLowerCase();
  return (VIEWS as readonly string[]).includes(s) ? (s as View) : null;
}

/** `?view=` wins, then the remembered choice, then the default. */
export function initialView(search: string, stored: string | null): View {
  return parseView(new URLSearchParams(search).get('view')) ?? parseView(stored) ?? DEFAULT_VIEW;
}

/** The key P cycles both -> camera -> panel -> both. */
export function nextView(v: View): View {
  return VIEWS[(VIEWS.indexOf(v) + 1) % VIEWS.length] as View;
}
