// `npm run analyze -- <capture.json> [--phase hold|ready|all] [--step <text>]`.
// File access is injected (scripts/analyze.mjs) so this runs under Vitest too.

import { CaptureFormatError, type CapturePhaseName } from '../capture/format';
import { DEFAULT_FEATURE_CONFIG, makeFeatureConfig } from '../features/config';
import { parsePrototypeFile } from '../features/prototypes';
import { parseAnyCapture } from './compactCapture';
import { analyzeCapture } from './report';

export const USAGE = `usage: npm run analyze -- <recordings/capture-....json | compact fixture .json.gz> [options]
  --phase hold|ready|all   frames to include (default hold)
  --step <text>            only steps whose id contains <text>
  --prototypes <file>      pose prototypes to use instead of src/features/posePrototypes.json
                           (e.g. calibrated on another take with npm run calibrate -- <take> --out <file>)
`;

export interface CliResult {
  code: number;
  output: string;
}

export interface CliArgs {
  path: string;
  phases: Set<CapturePhaseName>;
  step?: string;
  prototypes?: string;
}

export function parseArgs(argv: readonly string[]): CliArgs | string {
  let path: string | null = null;
  let phases = new Set<CapturePhaseName>(['hold']);
  let step: string | undefined;
  let prototypes: string | undefined;
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]!;
    if (a === '--help' || a === '-h') return '';
    if (a === '--phase') {
      const v = argv[++i];
      if (v === 'hold' || v === 'ready') phases = new Set([v]);
      else if (v === 'all') phases = new Set(['ready', 'hold']);
      else return `--phase must be hold, ready or all (got ${v ?? 'nothing'})`;
    } else if (a === '--step') {
      step = argv[++i];
      if (!step) return '--step needs a value';
    } else if (a === '--prototypes') {
      prototypes = argv[++i];
      if (!prototypes) return '--prototypes needs a value';
    } else if (a.startsWith('--')) {
      return `unknown option ${a}`;
    } else if (path === null) {
      path = a;
    } else {
      return `unexpected argument ${a}`;
    }
  }
  if (path === null) return 'missing capture file';
  return { path, phases, ...(step === undefined ? {} : { step }), ...(prototypes === undefined ? {} : { prototypes }) };
}

export async function runAnalyze(argv: readonly string[], readText: (path: string) => Promise<string>): Promise<CliResult> {
  const args = parseArgs(argv);
  if (typeof args === 'string') return { code: args ? 2 : 0, output: (args ? `error: ${args}\n` : '') + USAGE };
  let text: string;
  try {
    text = await readText(args.path);
  } catch (err) {
    return { code: 1, output: `error: cannot read ${args.path}: ${err instanceof Error ? err.message : String(err)}\n` };
  }
  let cfg = DEFAULT_FEATURE_CONFIG;
  if (args.prototypes) {
    try {
      const protos = parsePrototypeFile(JSON.parse(await readText(args.prototypes)));
      cfg = makeFeatureConfig({ pose: { prototypes: protos.prototypes } });
    } catch (err) {
      return { code: 1, output: `error: cannot use prototypes ${args.prototypes}: ${err instanceof Error ? err.message : String(err)}\n` };
    }
  }
  try {
    const file = parseAnyCapture(JSON.parse(text));
    return { code: 0, output: analyzeCapture(file, { phases: args.phases, cfg, ...(args.step ? { stepFilter: args.step } : {}) }) };
  } catch (err) {
    const why = err instanceof CaptureFormatError || err instanceof SyntaxError ? err.message : String(err);
    return { code: 1, output: `error: ${args.path} is not a readable capture file: ${why}\n` };
  }
}
