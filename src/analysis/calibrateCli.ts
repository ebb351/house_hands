// `npm run calibrate -- <capture.json> [--out <file>] [--dry-run]`.
// File access is injected (scripts/calibrate.mjs) so this runs under Vitest too.

import { CaptureFormatError } from '../capture/format';
import { parseAnyCapture } from './compactCapture';
import { calibrationReport, prototypeFile, prototypeFileText } from './calibrate';

export const CALIBRATE_USAGE = `usage: npm run calibrate -- <recordings/capture-....json | compact fixture .json.gz> [options]
  --out <file>   where to write the prototypes (default src/features/posePrototypes.json)
  --dry-run      print the table without writing
`;

export interface CalibrateIo {
  readText: (path: string) => Promise<string>;
  writeText: (path: string, text: string) => Promise<void>;
  /** Default output path. */
  defaultOut: string;
}

export async function runCalibrate(argv: readonly string[], io: CalibrateIo): Promise<{ code: number; output: string }> {
  let path: string | null = null;
  let out = io.defaultOut;
  let dryRun = false;
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]!;
    if (a === '--help' || a === '-h') return { code: 0, output: CALIBRATE_USAGE };
    if (a === '--dry-run') dryRun = true;
    else if (a === '--out') {
      const v = argv[++i];
      if (!v) return { code: 2, output: `error: --out needs a value\n${CALIBRATE_USAGE}` };
      out = v;
    } else if (a.startsWith('--') || path !== null) return { code: 2, output: `error: unexpected argument ${a}\n${CALIBRATE_USAGE}` };
    else path = a;
  }
  if (path === null) return { code: 2, output: `error: missing capture file\n${CALIBRATE_USAGE}` };
  let capture;
  try {
    capture = parseAnyCapture(JSON.parse(await io.readText(path)));
  } catch (err) {
    const why = err instanceof CaptureFormatError || err instanceof SyntaxError ? err.message : String(err);
    return { code: 1, output: `error: cannot use ${path}: ${why}\n` };
  }
  const name = path.split(/[\\/]/).at(-1)!;
  const { file, samples } = prototypeFile(capture, name);
  if (file.prototypes.length === 0) return { code: 1, output: `error: ${path} has no held chord or layer poses\n` };
  let output = calibrationReport(file, samples);
  if (!dryRun) {
    await io.writeText(out, prototypeFileText(file));
    output += `wrote ${out}\n`;
  }
  return { code: 0, output };
}
