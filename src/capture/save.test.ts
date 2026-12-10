import { describe, expect, it } from 'vitest';
import { saveCapture, type SaveDeps } from './save';

function deps(response: { ok: boolean; status: number; body: unknown } | Error, downloadThrows = false) {
  const calls: { posted: Array<{ url: string; body: string; type: string | undefined }>; downloads: string[] } = {
    posted: [],
    downloads: [],
  };
  const d: SaveDeps = {
    async fetch(url, init) {
      calls.posted.push({ url, body: init.body, type: init.headers['Content-Type'] });
      if (response instanceof Error) throw response;
      return {
        ok: response.ok,
        status: response.status,
        json: async () => {
          if (response.body === undefined) throw new Error('no json');
          return response.body;
        },
      };
    },
    download(fileName) {
      if (downloadThrows) throw new Error('blocked');
      calls.downloads.push(fileName);
    },
  };
  return { d, calls };
}

describe('saveCapture', () => {
  it('posts JSON to the dev endpoint and reports the saved path', async () => {
    const { d, calls } = deps({ ok: true, status: 200, body: { ok: true, path: 'recordings/capture-1.json' } });
    expect(await saveCapture('{"a":1}', 'capture-1.json', d)).toEqual({ via: 'server', path: 'recordings/capture-1.json' });
    expect(calls.posted).toEqual([{ url: '/__capture', body: '{"a":1}', type: 'application/json' }]);
    expect(calls.downloads).toEqual([]);
  });

  it('falls back to a download when the endpoint is missing or fails', async () => {
    for (const r of [
      { ok: false, status: 404, body: undefined },
      { ok: false, status: 413, body: { ok: false, error: 'too big' } },
      { ok: true, status: 200, body: '<html>' },
      new Error('network down'),
    ]) {
      const { d, calls } = deps(r);
      const res = await saveCapture('{}', 'capture-x.json', d);
      expect(res.via).toBe('download');
      expect(calls.downloads).toEqual(['capture-x.json']);
    }
    const { d } = deps({ ok: false, status: 413, body: { ok: false, error: 'too big' } });
    expect(await saveCapture('{}', 'f.json', d)).toEqual({ via: 'download', fileName: 'f.json', serverError: '413: too big' });
  });

  it('reports failure when both ways fail', async () => {
    const { d } = deps(new Error('offline'), true);
    const res = await saveCapture('{}', 'f.json', d);
    expect(res.via).toBe('failed');
    expect(res.via === 'failed' && res.error).toContain('offline');
  });
});
