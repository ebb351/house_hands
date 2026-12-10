import { describe, expect, it } from 'vitest';
import { createCaptureHandler, type EndpointDeps, type EndpointRequest } from './endpoint';
import { captureFileName, parseCaptureFile } from './format';

type Listener = (arg: never) => void;

class FakeRequest implements EndpointRequest {
  private readonly listeners = new Map<string, Listener[]>();
  constructor(
    public method: string,
    public url: string,
    public headers: Record<string, string | undefined>,
  ) {}
  on(event: string, listener: Listener): this {
    this.listeners.set(event, [...(this.listeners.get(event) ?? []), listener]);
    return this;
  }
  emit(event: string, arg?: unknown): void {
    for (const l of this.listeners.get(event) ?? []) (l as (a: unknown) => void)(arg);
  }
  send(body: string, chunkSize = 1 << 20): void {
    const bytes = new TextEncoder().encode(body);
    for (let i = 0; i < bytes.length; i += chunkSize) this.emit('data', bytes.subarray(i, i + chunkSize));
    this.emit('end');
  }
}

class FakeResponse {
  statusCode = 200;
  headers: Record<string, string> = {};
  body: string | null = null;
  private resolve!: () => void;
  readonly ended = new Promise<void>((r) => (this.resolve = r));
  setHeader(name: string, value: string): void {
    this.headers[name.toLowerCase()] = value;
  }
  end(body?: string): void {
    this.body = body ?? '';
    this.resolve();
  }
  json(): Record<string, unknown> {
    return JSON.parse(this.body ?? 'null');
  }
}

const CAPTURE = JSON.stringify({
  format: 'gesture-synth-capture',
  version: 2,
  createdAt: '2026-12-09T10:00:00.000Z',
  speed: 1,
  steps: [],
  schedule: [],
  frames: [],
});
const NOW = new Date(2026, 11, 9, 18, 4, 5);
const JSON_HEADERS = { 'content-type': 'application/json', host: 'localhost:5173' };

function setup(overrides: Partial<EndpointDeps> = {}) {
  const files = new Map<string, string>();
  const deps: EndpointDeps = {
    now: () => NOW,
    fileName: captureFileName,
    validate: parseCaptureFile,
    async writeNew(name, text) {
      if (files.has(name)) throw Object.assign(new Error('exists'), { code: 'EEXIST' });
      files.set(name, text);
    },
    ...overrides,
  };
  return { files, handler: createCaptureHandler(deps) };
}

async function post(handler: ReturnType<typeof createCaptureHandler>, body: string, headers: Record<string, string | undefined> = JSON_HEADERS, url = '/__capture') {
  const req = new FakeRequest('POST', url, headers);
  const res = new FakeResponse();
  handler(req, res, () => res.end('NEXT'));
  req.send(body);
  await res.ended;
  return res;
}

describe('capture endpoint', () => {
  it('writes a server-named file under recordings/ and returns its relative path', async () => {
    const { files, handler } = setup();
    const res = await post(handler, CAPTURE, JSON_HEADERS, '/__capture?name=../../etc/passwd');
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ ok: true, path: 'recordings/capture-20261209-180405.json' });
    expect([...files.keys()]).toEqual(['capture-20261209-180405.json']);
    expect(files.get('capture-20261209-180405.json')).toBe(CAPTURE);
  });

  it('never overwrites: a second capture in the same second gets a suffix', async () => {
    const { files, handler } = setup();
    await post(handler, CAPTURE);
    const res = await post(handler, CAPTURE);
    expect(res.json()).toEqual({ ok: true, path: 'recordings/capture-20261209-180405-2.json' });
    expect(files.size).toBe(2);
  });

  it('passes other paths on', async () => {
    const { handler } = setup();
    const res = await post(handler, CAPTURE, JSON_HEADERS, '/__capture/x');
    expect(res.body).toBe('NEXT');
  });

  it('rejects non-POST methods with 405', async () => {
    const { files, handler } = setup();
    for (const method of ['GET', 'PUT', 'DELETE']) {
      const req = new FakeRequest(method, '/__capture', JSON_HEADERS);
      const res = new FakeResponse();
      handler(req, res, () => res.end('NEXT'));
      await res.ended;
      expect(res.statusCode).toBe(405);
      expect(res.headers.allow).toBe('POST');
    }
    expect(files.size).toBe(0);
  });

  it('rejects bodies over the limit, by header or by actual size', async () => {
    const { files, handler } = setup({ maxBytes: 100 });
    const declared = await post(handler, CAPTURE, { ...JSON_HEADERS, 'content-length': '101' });
    expect(declared.statusCode).toBe(413);
    const actual = await post(handler, CAPTURE + ' '.repeat(200), JSON_HEADERS, '/__capture');
    expect(actual.statusCode).toBe(413);
    expect(files.size).toBe(0);
  });

  it('rejects other content types, cross-origin pages and non-capture JSON', async () => {
    const { files, handler } = setup();
    expect((await post(handler, CAPTURE, { host: 'localhost:5173', 'content-type': 'text/plain' })).statusCode).toBe(415);
    expect((await post(handler, CAPTURE, { ...JSON_HEADERS, origin: 'https://evil.example' })).statusCode).toBe(403);
    expect((await post(handler, CAPTURE, { ...JSON_HEADERS, origin: 'http://localhost:5173' })).statusCode).toBe(200);
    expect((await post(handler, '{"format":"x"}')).statusCode).toBe(400);
    expect((await post(handler, 'not json')).statusCode).toBe(400);
    expect(files.size).toBe(1);
  });

  it('reports a write failure as 500', async () => {
    const { handler } = setup({ writeNew: () => Promise.reject(new Error('disk full')) });
    const res = await post(handler, CAPTURE);
    expect(res.statusCode).toBe(500);
    expect(String(res.json().error)).toContain('disk full');
  });
});
