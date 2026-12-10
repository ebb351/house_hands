// Copies the MediaPipe WASM runtime into public/ and downloads the hand
// landmarker model if it is missing, so both are served from our own origin.
// Runs on postinstall; can also be run by hand: `npm run fetch-assets`.
import { copyFile, mkdir, readdir, rename, stat } from 'node:fs/promises';
import { createWriteStream } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const wasmSrc = join(root, 'node_modules', '@mediapipe', 'tasks-vision', 'wasm');
const wasmDest = join(root, 'public', 'mediapipe', 'wasm');
const modelDest = join(root, 'public', 'mediapipe', 'models', 'hand_landmarker.task');
const MODEL_URL =
  'https://storage.googleapis.com/mediapipe-models/hand_landmarker/hand_landmarker/float16/1/hand_landmarker.task';

async function exists(path) {
  try {
    return (await stat(path)).size > 0;
  } catch {
    return false;
  }
}

async function copyWasm() {
  await mkdir(wasmDest, { recursive: true });
  const files = await readdir(wasmSrc);
  for (const file of files) {
    await copyFile(join(wasmSrc, file), join(wasmDest, file));
  }
  console.log(`[fetch-assets] copied ${files.length} WASM files to public/mediapipe/wasm`);
}

async function downloadModel() {
  if (await exists(modelDest)) {
    console.log('[fetch-assets] model already present');
    return;
  }
  await mkdir(dirname(modelDest), { recursive: true });
  console.log(`[fetch-assets] downloading ${MODEL_URL}`);
  const res = await fetch(MODEL_URL);
  if (!res.ok || !res.body) {
    throw new Error(`model download failed: HTTP ${res.status}`);
  }
  // Write to a temp file first so an interrupted download is not mistaken for a complete one.
  const tmp = `${modelDest}.part`;
  await pipeline(Readable.fromWeb(res.body), createWriteStream(tmp));
  await rename(tmp, modelDest);
  console.log(`[fetch-assets] model saved (${(await stat(modelDest)).size} bytes)`);
}

try {
  await copyWasm();
  await downloadModel();
} catch (err) {
  console.error(`[fetch-assets] ${err instanceof Error ? err.message : err}`);
  process.exit(1);
}
