// Measures chord pose prototypes from a guided-capture recording and writes
// them to src/features/posePrototypes.json: `npm run calibrate -- recordings/capture-....json`.
// Loads the TypeScript sources through Vite's module runner (no build step).
import { writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { runnerImport } from 'vite';
import { readCaptureText } from './readCapture.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const { module } = await runnerImport(join(root, 'src', 'analysis', 'calibrateCli.ts'), {
  root,
  configFile: false,
  logLevel: 'error',
});
const result = await module.runCalibrate(process.argv.slice(2), {
  readText: readCaptureText,
  writeText: (path, text) => writeFile(path, text),
  defaultOut: join(root, 'src', 'features', 'posePrototypes.json'),
});
process.stdout.write(result.output);
process.exitCode = result.code;
