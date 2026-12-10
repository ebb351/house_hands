export interface AppConfig {
  /** `?video=<url>`: use this video instead of the camera. */
  videoUrl: string | null;
  /** `?mirror=0|1`: overrides the source's default mirroring. */
  mirror: boolean | null;
  /** `?captureSpeed=<number>`: multiplies the guided-capture lead-in, hold and auto delay (default 1). */
  captureSpeed: number;
  /** `?captureAuto=1`: the guided capture presses start by itself in each waiting state (default off). */
  captureAuto: boolean;
}

export function parseConfig(search: string): AppConfig {
  const params = new URLSearchParams(search);
  const video = params.get('video')?.trim();
  return {
    videoUrl: video ? video : null,
    mirror: parseBool(params.get('mirror')),
    captureSpeed: parseSpeed(params.get('captureSpeed')),
    captureAuto: parseBool(params.get('captureAuto')) ?? false,
  };
}

function parseSpeed(v: string | null): number {
  const n = v === null || v.trim() === '' ? Number.NaN : Number(v);
  return Number.isFinite(n) && n > 0 ? Math.min(Math.max(n, 0.01), 10) : 1;
}

function parseBool(v: string | null): boolean | null {
  if (v === null) return null;
  const s = v.trim().toLowerCase();
  if (s === '1' || s === 'true') return true;
  if (s === '0' || s === 'false') return false;
  return null;
}

export function resolveMirror(override: boolean | null, sourceDefault: boolean): boolean {
  return override ?? sourceDefault;
}
