// Replays a guided-capture recording through the feature extractor and prints
// a per-step report: `npm run analyze -- recordings/capture-....json`.
// Loads the TypeScript sources through Vite's module runner (no build step).
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { runnerImport } from 'vite';
import { readCaptureText } from './readCapture.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const { module } = await runnerImport(join(root, 'src', 'analysis', 'cli.ts'), {
  root,
  configFile: false,
  logLevel: 'error',
});
const result = await module.runAnalyze(process.argv.slice(2), readCaptureText);
process.stdout.write(result.output);
process.exitCode = result.code;
