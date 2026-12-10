// Light strength: one 0..1 setting that scales how deep the light pulses
// (0 = only the steady harmony colour; 1 = the designed look). Remembered in
// localStorage; defaults lower when the system asks for reduced motion.

export const LIGHT_STRENGTH_KEY = 'gesture-synth.lightStrength';

export const DEFAULT_STRENGTH = 1;
export const REDUCED_MOTION_STRENGTH = 0.35;

export function defaultStrength(reducedMotion: boolean): number {
  return reducedMotion ? REDUCED_MOTION_STRENGTH : DEFAULT_STRENGTH;
}

export function clampStrength(v: number): number {
  return Number.isFinite(v) ? Math.min(1, Math.max(0, v)) : DEFAULT_STRENGTH;
}

/** A stored value (a number 0..1 as text) or the default when missing / invalid. */
export function parseStrength(stored: string | null, reducedMotion: boolean): number {
  if (stored === null || stored.trim() === '') return defaultStrength(reducedMotion);
  const v = Number(stored);
  return Number.isFinite(v) ? clampStrength(v) : defaultStrength(reducedMotion);
}

export function formatStrength(v: number): string {
  return `${Math.round(clampStrength(v) * 100)}%`;
}

export interface StrengthStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

/** The setting with its persistence; storage errors (private mode) are ignored. */
export class LightStrength {
  private v: number;

  constructor(
    private readonly storage: StrengthStorage | null,
    reducedMotion: boolean,
  ) {
    let stored: string | null = null;
    try {
      stored = storage?.getItem(LIGHT_STRENGTH_KEY) ?? null;
    } catch {
      stored = null;
    }
    this.v = parseStrength(stored, reducedMotion);
  }

  get value(): number {
    return this.v;
  }

  set(v: number): void {
    this.v = clampStrength(v);
    try {
      this.storage?.setItem(LIGHT_STRENGTH_KEY, String(Math.round(this.v * 100) / 100));
    } catch {
      // Not remembered.
    }
  }
}
