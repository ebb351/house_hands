// Reads a capture as text; a .gz file (a compact test fixture) is gunzipped first.
import { readFile } from 'node:fs/promises';
import { gunzipSync } from 'node:zlib';

export async function readCaptureText(path) {
  const bytes = await readFile(path);
  return (path.endsWith('.gz') ? gunzipSync(bytes) : bytes).toString('utf8');
}
