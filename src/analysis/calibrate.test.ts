import { describe, expect, it } from 'vitest';
import { CAPTURE_STEPS } from '../capture/steps';
import { DEFAULT_FEATURE_CONFIG as CFG } from '../features/config';
import { parsePrototypeFile } from '../features/prototypes';
import { prototypeFile, prototypeFileText, stepMask } from './calibrate';
import { runCalibrate } from './calibrateCli';
import { syntheticCapture } from './testing/syntheticCapture';

const step = (id: string) => CAPTURE_STEPS.find((s) => s.id === id)!;

describe('calibration', () => {
  it('takes the mask from chord and layer steps that assert all four fingers', () => {
    expect(stepMask(step('chord-IMR'))).toBe(0b0111);
    expect(stepMask(step('chord-fist'))).toBe(0);
    expect(stepMask(step('layer-TIM'))).toBe(0b0011);
    expect(stepMask(step('pinch-ok'))).toBeNull();
    expect(stepMask(step('motion-fill'))).toBeNull();
  });

  it('builds one prototype per held pose from the median curl', () => {
    const capture = syntheticCapture();
    const { file, samples } = prototypeFile(capture, 'capture-test.json');
    expect(file.source).toBe('capture-test.json');
    expect(file.mcpWeight).toBe(CFG.fingers.mcpWeight);
    expect(file.prototypes.map((p) => [p.step, p.mask])).toEqual([
      ['chord-IM', 0b0011],
      ['chord-R', 0b0100],
      ['layer-T', 0],
    ]);
    expect(samples.every((s) => s.curls.length >= 89)).toBe(true);
    // The synthetic hand's up fingers are straight, the others fully curled.
    const im = file.prototypes[0]!.curlDeg;
    expect(im[0]).toBeLessThan(20);
    expect(im[2]).toBeGreaterThan(180);
    expect(parsePrototypeFile(JSON.parse(prototypeFileText(file)))).toEqual(file);
  });

  it('the command writes the file unless asked for a dry run', async () => {
    const json = JSON.stringify(syntheticCapture());
    const written: Array<[string, string]> = [];
    const io = {
      readText: async () => json,
      writeText: async (path: string, text: string) => void written.push([path, text]),
      defaultOut: 'out.json',
    };
    const dry = await runCalibrate(['c.json', '--dry-run'], io);
    expect(dry.code).toBe(0);
    expect(dry.output).toContain('3 prototypes from c.json');
    expect(dry.output).toMatch(/chord-R\s+\.\.R\.\s+100\.0%/);
    expect(written).toHaveLength(0);
    const run = await runCalibrate(['c.json', '--out', 'p.json'], io);
    expect(run.output).toContain('wrote p.json');
    expect(written.map(([p]) => p)).toEqual(['p.json']);
    expect(parsePrototypeFile(JSON.parse(written[0]![1])).prototypes).toHaveLength(3);
    expect((await runCalibrate([], io)).code).toBe(2);
    expect((await runCalibrate(['c.json'], { ...io, readText: async () => 'nope' })).code).toBe(1);
  });
});
