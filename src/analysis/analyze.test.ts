// End to end: a synthetic capture recorded through the real CaptureSession,
// serialised to JSON like the app does, then analysed through the CLI entry.
// Keeps the capture file format and the analyzer from drifting apart.

import { describe, expect, it } from 'vitest';
import { CAPTURE_STEPS } from '../capture/steps';
import { parseArgs, runAnalyze } from './cli';
import { prototypeFile } from './calibrate';
import { expectedMaskLabel, fingersMatch, maskMatches } from './report';
import { syntheticCapture } from './testing/syntheticCapture';

const dropNearThirdFlick = (id: string, phase: string, t: number) => id === 'motion-fill' && phase === 'hold' && t >= 2560 && t < 2640;

async function analyze(json: string, ...args: string[]) {
  return runAnalyze(['recordings/capture-test.json', ...args], async (path) => {
    expect(path).toBe('recordings/capture-test.json');
    return json;
  });
}

describe('analyze command on a synthetic capture', () => {
  const json = JSON.stringify(syntheticCapture({ drop: dropNearThirdFlick }));

  it('reports every step and a summary that matches what the synthetic hand did', async () => {
    const { code, output } = await analyze(json);
    expect(code).toBe(0);
    for (const id of ['chord-IM', 'chord-R', 'pinch-curled', 'pinch-near-miss', 'layer-T', 'motion-fill', 'motion-none']) {
      expect(output).toContain(` ${id}  `);
    }
    expect(output).toMatch(/chord-IM\s+IM\.\.\s+100\.0%/);
    expect(output).toMatch(/chord-R\s+\.\.R\.\s+100\.0%/);
    expect(output).toMatch(/layer-T\s+T\.\.\.\.\s+100\.0%/);
    expect(output).toMatch(/pinch-curled\s+expect ON\s+100\.0%/);
    expect(output).toMatch(/pinch-near-miss\s+expect OFF\s+0\.0%/);
    expect(output).toMatch(/motion-none\s+expect 0\s+fired 0/);
    // The dropout during the third quick movement suppresses that flick and is marked on its speed peak.
    expect(output).toMatch(/motion-fill\s+expect 4\s+fired 3/);
    expect(output).toMatch(/flick measure peaks .*!/);
    // Pinch and flicks are summarised for every step, not only the pinch and motion steps.
    expect(output).toMatch(/chord-IM\s+expect\s+0\.0%/);
    expect(output).toMatch(/chord-IM\s+expect 0\s+fired 0\s+measure max \d/);
    expect(output).toMatch(/dropouts 1, longest \d+ ms/);
  });

  it('prints raw finger, curl part, thumb and pinch distributions', async () => {
    const { output } = await analyze(json, '--step', 'pinch-curled');
    for (const label of ['ext thumb', 'ext ring (down)', 'curl index deg', '  pip', '  dip', '  mcp', 'thumb offset', 'thumb dir', 'tip-tip 3D', 'tip-tip 2D / size', 'thumb-index end 3D', 'thumb-index end 2D']) {
      expect(output).toContain(label);
    }
    expect(output).not.toContain('chord-IM');
  });

  it('includes the ready phase on request', async () => {
    const hold = await analyze(json, '--step', 'chord-IM');
    const all = await analyze(json, '--step', 'chord-IM', '--phase', 'all');
    const frames = (o: string) => Number(/frames (\d+) \(/.exec(o)![1]);
    expect(Math.abs(frames(hold.output) - 90)).toBeLessThanOrEqual(1);
    // 1.5 s lead-in + 3 s hold at 30 fps; a frame either side depending on float time steps.
    expect(Math.abs(frames(all.output) - 135)).toBeLessThanOrEqual(1);
    expect(all.output).toContain('[ready+hold]');
  });

  it('handles every step of the real table (all kinds), at a faster speed', async () => {
    const full = JSON.stringify(syntheticCapture({ steps: CAPTURE_STEPS, speed: 0.4 }));
    const { code, output } = await analyze(full);
    expect(code).toBe(0);
    for (const s of CAPTURE_STEPS) expect(output, s.id).toContain(` ${s.id}  `);
    expect(output).not.toContain('not recorded');
    expect(output).toContain(`${CAPTURE_STEPS.length}/${CAPTURE_STEPS.length} steps recorded`);
  });

  it('a retaken step is analysed from its final take only', async () => {
    // First take of chord-R with the wrong pose (index + middle), then Backspace and a correct take.
    const retaken = syntheticCapture({ retakes: { 'chord-R': { curl: [0, 0, 1, 1], thumbFold: 1 } } });
    expect(retaken.schedule.filter((x) => x.step === 'chord-R')).toHaveLength(2); // one ready + one hold
    const { code, output } = await analyze(JSON.stringify(retaken));
    expect(code).toBe(0);
    expect(output).toMatch(/chord-R\s+\.\.R\.\s+100\.0%/);
    const section = output.slice(output.indexOf(' chord-R  '), output.indexOf(' pinch-curled  '));
    expect(section).toMatch(/stable\s+\.\.R\. \d+ \(100\.0%\)\*/);
    expect(section).not.toContain('IM..');
    expect(output).toContain('7/7 steps recorded');
  });

  it('a capture saved with fewer steps lists the missing ones and still summarises the rest', async () => {
    const partial = syntheticCapture({ stopAfter: 3 });
    const { code, output } = await analyze(JSON.stringify(partial));
    expect(code).toBe(0);
    expect(output).toContain('3/7 steps recorded');
    expect(output).toMatch(/=== 5\/7 layer-T .*\n.*\nnot recorded/);
    expect(output).toContain('not recorded: pinch-near-miss, layer-T, motion-fill, motion-none');
    expect(output).toMatch(/chord-R\s+\.\.R\.\s+100\.0%/);
    expect(output).not.toMatch(/motion-fill\s+expect 4/);
  });

  it('still reads a version 1 (timer-paced) capture', async () => {
    const v1 = { ...syntheticCapture({ stopAfter: 1 }), version: 1 } as Record<string, unknown>;
    delete v1.leadInMs;
    delete v1.auto;
    const { code, output } = await analyze(JSON.stringify(v1));
    expect(code).toBe(0);
    expect(output).toContain('format v1');
  });

  it('can analyse with prototypes calibrated elsewhere', async () => {
    // Prototypes with chord-IM and chord-R swapped: the summary must follow them.
    const protos = prototypeFile(syntheticCapture(), 'other.json').file;
    const swapped = { ...protos, prototypes: protos.prototypes.map((p) => ({ ...p, mask: p.mask === 0b0011 ? 0b0100 : p.mask === 0b0100 ? 0b0011 : p.mask })) };
    const { code, output } = await runAnalyze(['c.json', '--prototypes', 'p.json'], async (path) => (path === 'p.json' ? JSON.stringify(swapped) : json));
    expect(code).toBe(0);
    expect(output).toMatch(/chord-IM\s+IM\.\.\s+0\.0%/);
    const bad = await runAnalyze(['c.json', '--prototypes', 'p.json'], async (path) => (path === 'p.json' ? '{}' : json));
    expect(bad.code).toBe(1);
    expect(bad.output).toContain('cannot use prototypes');
  });

  it('fails cleanly on unreadable or malformed input', async () => {
    expect((await analyze('not json')).code).toBe(1);
    expect((await analyze('{"format":"other"}')).output).toContain('not a readable capture file');
    const missing = await runAnalyze(['nope.json'], () => Promise.reject(new Error('ENOENT')));
    expect(missing).toMatchObject({ code: 1 });
  });
});

describe('analyze arguments', () => {
  it('parses path, phase and step', () => {
    expect(parseArgs(['a.json'])).toEqual({ path: 'a.json', phases: new Set(['hold']) });
    expect(parseArgs(['--phase', 'all', 'a.json', '--step', 'chord'])).toEqual({ path: 'a.json', phases: new Set(['ready', 'hold']), step: 'chord' });
    expect(parseArgs(['--phase', 'ready', 'a.json'])).toMatchObject({ phases: new Set(['ready']) });
  });

  it('parses a prototypes file', () => {
    expect(parseArgs(['a.json', '--prototypes', 'p.json'])).toEqual({ path: 'a.json', phases: new Set(['hold']), prototypes: 'p.json' });
  });

  it('rejects bad arguments with a message', () => {
    for (const argv of [[], ['--phase', 'x', 'a'], ['--step'], ['a', 'b'], ['--wat', 'a'], ['a', '--prototypes']]) {
      expect(typeof parseArgs(argv), argv.join(' ')).toBe('string');
    }
  });
});

describe('expectation matching', () => {
  it('ignores fingers that are not asserted', () => {
    const f = [null, null, false, false, false] as const;
    expect(expectedMaskLabel(f)).toBe('?...');
    expect(maskMatches(0b0000, f)).toBe(true);
    expect(maskMatches(0b0001, f)).toBe(true);
    expect(maskMatches(0b0010, f)).toBe(false);
    expect(fingersMatch([true, true, false, false, false], f)).toBe(true);
    expect(fingersMatch([true, true, true, false, false], f)).toBe(false);
  });

  it('labels a full chord expectation like poseLabel', () => {
    expect(expectedMaskLabel([null, true, false, true, true])).toBe('I.RP');
  });
});
