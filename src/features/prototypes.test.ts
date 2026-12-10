import { describe, expect, it } from 'vitest';
import { DEFAULT_FEATURE_CONFIG as CFG } from './config';
import { DEFAULT_PROTOTYPE_FILE, PrototypeFormatError, parsePrototypeFile } from './prototypes';

describe('pose prototypes', () => {
  it('the defaults come from the owner capture, cover all 16 masks and match the curl definition', () => {
    const f = DEFAULT_PROTOTYPE_FILE;
    expect(f.source).toMatch(/^capture-\d{8}-\d{6}\.json$/);
    expect(new Set(f.prototypes.map((p) => p.mask)).size).toBe(16);
    expect(f.mcpWeight).toBe(CFG.fingers.mcpWeight);
    expect(CFG.pose.prototypes).toBe(f.prototypes);
    for (const p of f.prototypes) expect(p.frames, p.step).toBeGreaterThan(30);
  });

  it('rejects malformed files', () => {
    const good = JSON.parse(JSON.stringify(DEFAULT_PROTOTYPE_FILE)) as Record<string, unknown>;
    expect(parsePrototypeFile(good).prototypes.length).toBe(DEFAULT_PROTOTYPE_FILE.prototypes.length);
    const bad: unknown[] = [
      null,
      { ...good, format: 'other' },
      { ...good, version: 2 },
      { ...good, prototypes: [] },
      { ...good, prototypes: [{ mask: 16, curlDeg: [1, 2, 3, 4], step: 's', hand: 'left', frames: 1 }] },
      { ...good, prototypes: [{ mask: 1, curlDeg: [1, 2, 3], step: 's', hand: 'left', frames: 1 }] },
      { ...good, prototypes: [{ mask: 1, curlDeg: [1, 2, 3, 4], step: 's', hand: 'up', frames: 1 }] },
    ];
    for (const b of bad) expect(() => parsePrototypeFile(b)).toThrow(PrototypeFormatError);
  });
});
