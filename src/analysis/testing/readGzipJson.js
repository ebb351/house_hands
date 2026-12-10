// Test-only Node helper, kept in plain JavaScript so the app's type check does
// not need Node's types (the declaration is in readGzipJson.d.ts).
import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';

export function readGzipJson(url) {
  return JSON.parse(gunzipSync(readFileSync(url)).toString('utf8'));
}
