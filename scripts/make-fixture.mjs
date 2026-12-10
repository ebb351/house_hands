// Builds the committed test fixture from a guided-capture recording: hold
// frames only, quantised, gzipped (src/analysis/compactCapture.ts).
// `npm run make-fixture -- recordings/capture-....json [--out <file.json.gz>]`
import { readFile, writeFile } from 'node:fs/promises';
import { basename, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gzipSync } from 'node:zlib';
import { runnerImport } from 'vite';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2);
const outAt = args.indexOf('--out');
const out = outAt >= 0 ? args.splice(outAt, 2)[1] : join(root, 'src', 'features', '__fixtures__', 'ownerCapture.json.gz');
const path = args[0];
if (!path || !out) {
  process.stdout.write('usage: npm run make-fixture -- <recordings/capture-....json> [--out <file.json.gz>]\n');
  process.exit(2);
}
const load = (file) => runnerImport(join(root, 'src', file), { root, configFile: false, logLevel: 'error' }).then((r) => r.module);
const { parseCaptureFile } = await load('capture/format.ts');
const { encodeCompact } = await load('analysis/compactCapture.ts');
const capture = parseCaptureFile(JSON.parse(await readFile(path, 'utf8')));
const compact = encodeCompact(capture, {
  source: basename(path),
  note: 'Hold frames of the owner guided capture, quantised; see src/analysis/compactCapture.ts. Regenerate with npm run make-fixture.',
});
const bytes = gzipSync(JSON.stringify(compact), { level: 9 });
await writeFile(out, bytes);
const frames = compact.takes.reduce((n, t) => n + t.frames, 0);
process.stdout.write(`wrote ${out}: ${compact.takes.length} takes, ${frames} frames, ${bytes.length} bytes\n`);
