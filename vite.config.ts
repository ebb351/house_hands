import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig, type Plugin } from 'vite';
// Explicit extensions: Vite's config loader warns about extensionless imports.
import { createCaptureHandler, RECORDINGS_DIR } from './src/capture/endpoint.ts';
import { captureFileName, parseCaptureFile } from './src/capture/format.ts';

/**
 * Dev server only (apply: 'serve'; not part of `vite build` or `vite preview`):
 * POST /__capture saves a guided-capture recording as
 * recordings/capture-<YYYYMMDD-HHMMSS>.json in the project root.
 */
function captureEndpoint(): Plugin {
  return {
    name: 'gesture-synth-capture-endpoint',
    apply: 'serve',
    configureServer(server) {
      const dir = join(server.config.root, RECORDINGS_DIR);
      server.middlewares.use(
        createCaptureHandler({
          now: () => new Date(),
          fileName: captureFileName,
          validate: parseCaptureFile,
          async writeNew(fileName, text) {
            await mkdir(dir, { recursive: true });
            await writeFile(join(dir, fileName), text, { flag: 'wx' });
          },
        }),
      );
    },
  };
}

export default defineConfig({
  plugins: [captureEndpoint()],
  build: {
    // Two pages: the camera app and the keyboard/mouse music page.
    rolldownOptions: {
      input: {
        main: fileURLToPath(new URL('./index.html', import.meta.url)),
        music: fileURLToPath(new URL('./music.html', import.meta.url)),
      },
    },
  },
});
