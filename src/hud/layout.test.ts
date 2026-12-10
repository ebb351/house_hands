import { describe, expect, it } from 'vitest';
import { fitContain, panelLayout } from './layout';

describe('fitContain', () => {
  it('letterboxes a 16:9 video in a taller container', () => {
    expect(fitContain(1280, 720, 1000, 1000, 1)).toEqual({ x: 0, y: 219, width: 1000, height: 563 });
  });

  it('pillarboxes a 16:9 video in a wider container', () => {
    expect(fitContain(1280, 720, 2000, 720, 1)).toEqual({ x: 360, y: 0, width: 1280, height: 720 });
  });

  it('snaps to whole device pixels at dpr > 1', () => {
    const dpr = 2;
    const r = fitContain(1280, 720, 1001, 777, dpr);
    for (const v of [r.x, r.y, r.width, r.height]) {
      expect(Number.isInteger(v * dpr)).toBe(true);
    }
    expect(r.width / r.height).toBeCloseTo(16 / 9, 2);
    expect(r.x + r.width).toBeLessThanOrEqual(1001);
    expect(r.y + r.height).toBeLessThanOrEqual(777);
  });

  it('handles a fractional dpr', () => {
    const dpr = 1.25;
    const r = fitContain(640, 480, 1003, 701, dpr);
    for (const v of [r.x, r.y, r.width, r.height]) {
      expect(v * dpr).toBeCloseTo(Math.round(v * dpr), 9);
    }
  });

  it('returns an empty rect before the video has dimensions', () => {
    expect(fitContain(0, 0, 800, 600, 1)).toEqual({ x: 0, y: 0, width: 0, height: 0 });
  });
});

describe('panelLayout', () => {
  const spec = { statsLines: 5, slotLines: 16, panelChars: 30, charRatio: 0.6 };
  const panelHeight = (l: ReturnType<typeof panelLayout>, lines: number) => lines * l.lineH + 2 * l.pad;

  it('fits everything without overlap at 1280x720', () => {
    const l = panelLayout(1280, 720, spec);
    expect(l.fontPx).toBe(13);
    // Columns do not overlap.
    expect(l.left.x + l.panelWidth).toBeLessThan(l.right.x);
    // Stats panel above the left panel; left column fits vertically.
    expect(l.stats.y + panelHeight(l, 5)).toBeLessThanOrEqual(l.left.y);
    expect(l.left.y + panelHeight(l, 16)).toBeLessThanOrEqual(720);
    expect(l.right.y + panelHeight(l, 16)).toBeLessThanOrEqual(720);
  });

  it('shrinks the font in a narrow or short window and still never overlaps horizontally', () => {
    for (const [w, h] of [
      [640, 360],
      [480, 270],
      [360, 640],
      [320, 180],
    ] as const) {
      const l = panelLayout(w, h, spec);
      expect(l.fontPx, `${w}x${h}`).toBeLessThan(13);
      expect(l.left.x + l.panelWidth, `${w}x${h}`).toBeLessThanOrEqual(l.right.x);
      expect(l.right.x + l.panelWidth, `${w}x${h}`).toBeLessThanOrEqual(w);
    }
  });

  it('keeps a legible minimum font when only the height is short', () => {
    const l = panelLayout(1280, 200, spec);
    expect(l.fontPx).toBe(9);
  });
});
