import { describe, expect, it } from 'vitest';
import { DEFAULT_FEATURE_CONFIG } from '../features/config';
import { FeatureExtractor } from '../features/extractor';
import { makeHand } from '../features/testing/syntheticHand';
import type { FeatureFrame, FlickEvent } from '../features/types';
import { formatPanel, PANEL_CHARS, SLOT_LINES, TEXT_CHARS } from './featurePanel';

function frameWithHand(): FeatureFrame {
  const fx = new FeatureExtractor();
  let out: FeatureFrame | null = null;
  for (let i = 0; i < 10; i++) {
    out = fx.update({ timestamp: 1000 + i * 33, mediaTime: i / 30, mirrored: false, hands: [makeHand({ curl: [0, 0, 1, 1] })] }, 16 / 9);
  }
  return out!;
}

const flick = (timestamp: number): FlickEvent => ({
  slot: 'right',
  direction: 'left',
  angleDeg: -90,
  strength: 0.5,
  peakSpeed: 20,
  timestamp,
});

describe('formatPanel', () => {
  it('has one line per feature and keeps text clear of the bars', () => {
    const f = frameWithHand();
    const p = formatPanel('right', f.hands.right, null, f.timestamp);
    expect(1 + p.lines.length).toBe(SLOT_LINES);
    expect(p.title.length).toBeLessThanOrEqual(PANEL_CHARS);
    for (const l of p.lines) {
      expect(l.text.length, l.text).toBeLessThan(l.bar ? TEXT_CHARS : PANEL_CHARS);
    }
    expect(p.lines.find((l) => l.text.startsWith('pose'))!.text).toMatch(/^pose   IM\.\. 2 c\d\.\d\d$/);
    expect(p.dim).toBe(false);
  });

  it('shows an empty slot', () => {
    const p = formatPanel('left', null, null, 0);
    expect(p.title).toContain('no hand');
    expect(p.lines).toHaveLength(0);
  });

  it('flashes briefly after a flick', () => {
    const f = frameWithHand();
    const now = f.timestamp;
    expect(formatPanel('right', f.hands.right, flick(now - 100), now).flash).toBe(true);
    const line = formatPanel('right', f.hands.right, flick(now - 100), now).lines.at(-1)!;
    expect(line.text).toMatch(/^FLICK  \d+\.\d LEFT 20$/);
    expect(line.bar?.mark).toBeCloseTo(DEFAULT_FEATURE_CONFIG.flick.onSpeed / DEFAULT_FEATURE_CONFIG.flick.fullSpeed, 9);
    expect(formatPanel('right', f.hands.right, flick(now - 1000), now).lines.at(-1)!.text).toMatch(/^flick  \d+\.\d left 20$/);
    expect(formatPanel('right', f.hands.right, flick(now - 1000), now).flash).toBe(false);
  });
});
