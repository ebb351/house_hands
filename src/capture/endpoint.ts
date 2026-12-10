// Dev-server request handler for saving a capture: POST /__capture with the
// JSON body writes recordings/capture-<YYYYMMDD-HHMMSS>.json. Used only by the
// plugin in vite.config.ts (apply: 'serve'), never by the app bundle. File
// system access, naming and validation are injected so the handler can be
// tested without Node types, and so this module has no imports (the Vite
// config loader warns about extensionless imports).

export const CAPTURE_ROUTE = '/__capture';
export const RECORDINGS_DIR = 'recordings';
export const MAX_CAPTURE_BYTES = 64 * 1024 * 1024;

/** The parts of Node's IncomingMessage the handler uses. */
export interface EndpointRequest {
  method?: string;
  url?: string;
  headers: Record<string, string | string[] | undefined>;
  on(event: string, listener: (arg: never) => void): unknown;
}

/** The parts of Node's ServerResponse the handler uses. */
export interface EndpointResponse {
  statusCode: number;
  setHeader(name: string, value: string): unknown;
  end(body?: string): unknown;
}

export interface EndpointDeps {
  /**
   * Creates RECORDINGS_DIR/<fileName> with `text`, creating the directory if
   * needed. Must reject with an error whose `code` is 'EEXIST' if the file exists.
   */
  writeNew(fileName: string, text: string): Promise<void>;
  now(): Date;
  /** File name for a capture saved at `now`, e.g. capture-20261209-180405.json. Never derived from the request. */
  fileName(now: Date): string;
  /** Throws (with a readable message) if the parsed body is not a capture file. */
  validate(data: unknown): void;
  maxBytes?: number;
}

const header = (req: EndpointRequest, name: string): string | undefined => {
  const v = req.headers[name];
  return Array.isArray(v) ? v[0] : v;
};

function reply(res: EndpointResponse, status: number, body: Record<string, unknown>): void {
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json');
  res.end(JSON.stringify(body));
}

/** Pages from another origin may not write files (Origin, when sent, must match Host). */
function sameOrigin(req: EndpointRequest): boolean {
  const origin = header(req, 'origin');
  if (origin === undefined) return true;
  try {
    return new URL(origin).host === header(req, 'host');
  } catch {
    return false;
  }
}

function concat(chunks: Uint8Array[], total: number): Uint8Array {
  const out = new Uint8Array(total);
  let at = 0;
  for (const c of chunks) {
    out.set(c, at);
    at += c.length;
  }
  return out;
}

/** Connect-style middleware: handles CAPTURE_ROUTE, passes everything else on. */
export function createCaptureHandler(deps: EndpointDeps) {
  const maxBytes = deps.maxBytes ?? MAX_CAPTURE_BYTES;

  async function save(text: string): Promise<string> {
    const base = deps.fileName(deps.now()).replace(/\.json$/, '');
    for (let n = 1; n <= 20; n++) {
      const name = n === 1 ? `${base}.json` : `${base}-${n}.json`;
      try {
        await deps.writeNew(name, text);
        return `${RECORDINGS_DIR}/${name}`;
      } catch (err) {
        if ((err as { code?: unknown } | null)?.code !== 'EEXIST') throw err;
      }
    }
    throw new Error('too many captures in the same second');
  }

  return (req: EndpointRequest, res: EndpointResponse, next: () => void): void => {
    const path = (req.url ?? '').split('?')[0];
    if (path !== CAPTURE_ROUTE) {
      next();
      return;
    }
    if (req.method !== 'POST') {
      res.setHeader('Allow', 'POST');
      reply(res, 405, { ok: false, error: 'POST only' });
      return;
    }
    if (!sameOrigin(req)) {
      reply(res, 403, { ok: false, error: 'cross-origin request refused' });
      return;
    }
    if (!(header(req, 'content-type') ?? '').toLowerCase().startsWith('application/json')) {
      reply(res, 415, { ok: false, error: 'Content-Type must be application/json' });
      return;
    }
    const declared = Number(header(req, 'content-length'));
    if (Number.isFinite(declared) && declared > maxBytes) {
      reply(res, 413, { ok: false, error: `body over ${maxBytes} bytes` });
      return;
    }

    const chunks: Uint8Array[] = [];
    let total = 0;
    let done = false;
    const finish = (status: number, body: Record<string, unknown>) => {
      if (done) return;
      done = true;
      chunks.length = 0;
      reply(res, status, body);
    };
    req.on('data', (chunk: Uint8Array) => {
      if (done) return;
      total += chunk.length;
      if (total > maxBytes) finish(413, { ok: false, error: `body over ${maxBytes} bytes` });
      else chunks.push(chunk);
    });
    req.on('error', (err: unknown) => finish(400, { ok: false, error: `request failed: ${String(err)}` }));
    req.on('end', () => {
      if (done) return;
      let text: string;
      let data: unknown;
      try {
        text = new TextDecoder('utf-8', { fatal: true }).decode(concat(chunks, total));
        data = JSON.parse(text);
      } catch {
        finish(400, { ok: false, error: 'body is not valid UTF-8 JSON' });
        return;
      }
      try {
        deps.validate(data);
      } catch (err) {
        finish(400, { ok: false, error: `not a capture file: ${err instanceof Error ? err.message : String(err)}` });
        return;
      }
      save(text).then(
        (savedPath) => finish(200, { ok: true, path: savedPath }),
        (err: unknown) => finish(500, { ok: false, error: `could not write the file: ${String(err)}` }),
      );
    });
  };
}
