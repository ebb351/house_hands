// Saves a finished capture: to the dev server's /__capture endpoint, or, if
// that fails (e.g. a production build), as a browser download.

export type SaveResult =
  | { via: 'server'; path: string }
  | { via: 'download'; fileName: string; serverError: string }
  | { via: 'failed'; error: string };

export interface SaveDeps {
  fetch: (url: string, init: { method: string; headers: Record<string, string>; body: string }) => Promise<{
    ok: boolean;
    status: number;
    json(): Promise<unknown>;
  }>;
  /** Starts a browser download of `text` as `fileName`. */
  download(fileName: string, text: string): void;
}

export const CAPTURE_URL = '/__capture';

export async function saveCapture(json: string, fileName: string, deps: SaveDeps): Promise<SaveResult> {
  let serverError: string;
  try {
    const res = await deps.fetch(CAPTURE_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: json,
    });
    const body = (await res.json().catch(() => null)) as { path?: unknown; error?: unknown } | null;
    if (res.ok && typeof body?.path === 'string') return { via: 'server', path: body.path };
    serverError = typeof body?.error === 'string' ? `${res.status}: ${body.error}` : `HTTP ${res.status}`;
  } catch (err) {
    serverError = err instanceof Error ? err.message : String(err);
  }
  try {
    deps.download(fileName, json);
    return { via: 'download', fileName, serverError };
  } catch (err) {
    return { via: 'failed', error: `server: ${serverError}; download: ${err instanceof Error ? err.message : String(err)}` };
  }
}

export function browserDownload(fileName: string, text: string): void {
  const url = URL.createObjectURL(new Blob([text], { type: 'application/json' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName;
  document.body.append(a);
  a.click();
  a.remove();
  // Revoking immediately can cancel the download in some browsers.
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

export const browserSaveDeps = (): SaveDeps => ({
  fetch: (url, init) => window.fetch(url, init),
  download: browserDownload,
});
