// Draws a LightFrame (model.ts) on the light canvas. Thin: no musical logic.
//
// The canvas sits between the video and the HUD canvas, laid over the
// video with plain alpha on a dark vignette (style.css), and is rendered at reduced
// resolution: the glows are soft, so a quarter of the pixels look the same
// once the browser scales the canvas up, and tracking keeps its frame rate.
// Glows are gradients drawn additively ('lighter'); no canvas filters.

import { cssOklch } from './colour';
import type { Glow, LightFrame } from './model';

export interface LightRendererOptions {
  /** Backing-store pixels per CSS pixel (before the cap). */
  scale: number;
  /** Cap on the backing store's width, px. */
  maxWidth: number;
}

export const DEFAULT_RENDERER_OPTIONS: LightRendererOptions = { scale: 0.4, maxWidth: 640 };

const GRAIN_TILE = 64;

export class LightRenderer {
  private readonly ctx: CanvasRenderingContext2D;
  private w = 0;
  private h = 0;
  private grain: CanvasPattern | null = null;
  private drewSomething = false;
  /** Last draw time, ms (for the console: __gs.light). */
  lastDrawMs = 0;

  constructor(
    private readonly canvas: HTMLCanvasElement,
    private readonly opts: LightRendererOptions = DEFAULT_RENDERER_OPTIONS,
  ) {
    const ctx = canvas.getContext('2d', { alpha: true });
    if (!ctx) throw new Error('2D canvas context unavailable');
    this.ctx = ctx;
  }

  /** Size of the picture in CSS px. */
  resize(cssWidth: number, cssHeight: number): void {
    const scale = Math.min(this.opts.scale, this.opts.maxWidth / Math.max(1, cssWidth));
    this.w = Math.max(1, Math.round(cssWidth * scale));
    this.h = Math.max(1, Math.round(cssHeight * scale));
    if (this.canvas.width !== this.w) this.canvas.width = this.w;
    if (this.canvas.height !== this.h) this.canvas.height = this.h;
    this.drewSomething = true; // force a clear on the next draw
  }

  /** Picture aspect (width / height) of the current size. */
  get aspect(): number {
    return this.h > 0 ? this.w / this.h : 16 / 9;
  }

  clear(): void {
    if (!this.drewSomething) return;
    this.ctx.setTransform(1, 0, 0, 1, 0, 0);
    this.ctx.clearRect(0, 0, this.w, this.h);
    this.drewSomething = false;
  }

  draw(frame: LightFrame): void {
    const t0 = performance.now();
    const { ctx, w, h } = this;
    if (frame.glows.length === 0) {
      this.clear();
      return;
    }
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.globalCompositeOperation = 'source-over';
    ctx.globalAlpha = 1;
    ctx.clearRect(0, 0, w, h);
    ctx.globalCompositeOperation = 'lighter';
    for (const g of frame.glows) this.glow(g);
    if (frame.grain.alpha > 0.004) this.drawGrain(frame.grain.alpha, frame.grain.seed);
    ctx.globalCompositeOperation = 'source-over';
    ctx.globalAlpha = 1;
    this.drewSomething = true;
    this.lastDrawMs = performance.now() - t0;
  }

  private glow(g: Glow): void {
    const { ctx, w, h } = this;
    const a = g.alpha;
    if (a <= 0.002) return;
    const mid = 0.35 + 0.3 * g.soft;
    const midA = a * (0.4 + 0.15 * g.soft);
    if (g.kind === 'band') {
      const d = Math.max(1, g.depth * h);
      let grad: CanvasGradient;
      let rect: [number, number, number, number];
      switch (g.side) {
        case 'bottom':
          grad = ctx.createLinearGradient(0, h, 0, h - d);
          rect = [0, h - d, w, d];
          break;
        case 'top':
          grad = ctx.createLinearGradient(0, 0, 0, d);
          rect = [0, 0, w, d];
          break;
        case 'left':
          grad = ctx.createLinearGradient(0, 0, d, 0);
          rect = [0, 0, d, h];
          break;
        case 'right':
          grad = ctx.createLinearGradient(w, 0, w - d, 0);
          rect = [w - d, 0, d, h];
          break;
      }
      grad.addColorStop(0, cssOklch(g.colour, a));
      grad.addColorStop(mid, cssOklch(g.colour, midA));
      grad.addColorStop(1, cssOklch(g.colour, 0));
      ctx.fillStyle = grad;
      ctx.fillRect(rect[0], rect[1], rect[2], rect[3]);
      return;
    }
    // Spot: a unit radial gradient under a scale transform (an ellipse), filled over its bounding box only.
    const rx = Math.max(0.5, g.rx * h);
    const ry = Math.max(0.5, g.ry * h);
    const cx = g.x * w;
    const cy = g.y * h;
    if (cx + rx < 0 || cx - rx > w || cy + ry < 0 || cy - ry > h) return;
    const grad = ctx.createRadialGradient(0, 0, 0, 0, 0, 1);
    grad.addColorStop(0, cssOklch(g.colour, a));
    grad.addColorStop(mid, cssOklch(g.colour, midA));
    grad.addColorStop(1, cssOklch(g.colour, 0));
    ctx.setTransform(rx, 0, 0, ry, cx, cy);
    ctx.fillStyle = grad;
    // Clip the unit square to the canvas (in unit coordinates) so off-canvas parts are not rasterised.
    const x0 = Math.max(-1, -cx / rx);
    const x1 = Math.min(1, (w - cx) / rx);
    const y0 = Math.max(-1, -cy / ry);
    const y1 = Math.min(1, (h - cy) / ry);
    ctx.fillRect(x0, y0, x1 - x0, y1 - y0);
    ctx.setTransform(1, 0, 0, 1, 0, 0);
  }

  /** Fine white grain where the glow already is (source-atop), offset per shaker hit. */
  private drawGrain(alpha: number, seed: number): void {
    const { ctx, w, h } = this;
    const pattern = (this.grain ??= makeGrainPattern(ctx));
    if (!pattern) return;
    const ox = (seed * 37) % GRAIN_TILE;
    const oy = (seed * 23) % GRAIN_TILE;
    ctx.globalCompositeOperation = 'source-atop';
    ctx.globalAlpha = Math.min(1, alpha);
    ctx.fillStyle = pattern;
    ctx.setTransform(1, 0, 0, 1, ox, oy);
    ctx.fillRect(-ox, -oy, w, h);
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.globalAlpha = 1;
  }
}

/** A tile of sparse white specks (fixed seed, made once). */
function makeGrainPattern(ctx: CanvasRenderingContext2D): CanvasPattern | null {
  const tile = document.createElement('canvas');
  tile.width = GRAIN_TILE;
  tile.height = GRAIN_TILE;
  const t = tile.getContext('2d');
  if (!t) return null;
  const img = t.createImageData(GRAIN_TILE, GRAIN_TILE);
  let x = 0x2545f491;
  for (let i = 0; i < GRAIN_TILE * GRAIN_TILE; i++) {
    x ^= x << 13;
    x ^= x >>> 17;
    x ^= x << 5;
    const r = (x >>> 0) / 4294967296;
    const o = i * 4;
    img.data[o] = img.data[o + 1] = img.data[o + 2] = 255;
    img.data[o + 3] = r < 0.14 ? Math.round(120 + 135 * (r / 0.14)) : 0;
  }
  t.putImageData(img, 0, 0);
  return ctx.createPattern(tile, 'repeat');
}
