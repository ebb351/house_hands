import { fitContain, type Rect } from '../hud/layout';

export interface StageLayout {
  rect: Rect;
  dpr: number;
}

/**
 * Owns the <video>, the edge-light <canvas> and the HUD overlay <canvas>
 * (bottom to top) and keeps all three positioned on the same letterboxed
 * rect for the current window size, video size and pixel ratio.
 */
export class Stage {
  readonly video: HTMLVideoElement;
  /** Edge light: laid over the video with plain alpha on a dark vignette (style.css), drawn at reduced resolution. */
  readonly light: HTMLCanvasElement;
  readonly overlay: HTMLCanvasElement;
  private readonly root: HTMLElement;
  private readonly listeners: Array<(layout: StageLayout) => void> = [];
  private dprQuery: MediaQueryList | null = null;
  layout: StageLayout = { rect: { x: 0, y: 0, width: 0, height: 0 }, dpr: 1 };

  constructor(root: HTMLElement) {
    this.root = root;
    this.video = document.createElement('video');
    this.video.className = 'stage-video';
    this.video.muted = true;
    this.video.playsInline = true;
    this.light = document.createElement('canvas');
    this.light.className = 'stage-light';
    this.overlay = document.createElement('canvas');
    this.overlay.className = 'stage-overlay';
    root.append(this.video, this.light, this.overlay);

    const update = () => this.update();
    window.addEventListener('resize', update);
    this.video.addEventListener('resize', update);
    this.video.addEventListener('loadedmetadata', update);
    new ResizeObserver(update).observe(root);
    this.watchDpr();
  }

  onLayout(cb: (layout: StageLayout) => void): void {
    this.listeners.push(cb);
    cb(this.layout);
  }

  setMirrored(mirrored: boolean): void {
    this.video.classList.toggle('mirrored', mirrored);
  }

  update(): void {
    const dpr = window.devicePixelRatio || 1;
    const rect = fitContain(
      this.video.videoWidth,
      this.video.videoHeight,
      this.root.clientWidth,
      this.root.clientHeight,
      dpr,
    );
    for (const el of [this.video, this.light, this.overlay]) {
      el.style.left = `${rect.x}px`;
      el.style.top = `${rect.y}px`;
      el.style.width = `${rect.width}px`;
      el.style.height = `${rect.height}px`;
    }
    this.layout = { rect, dpr };
    for (const cb of this.listeners) cb(this.layout);
  }

  // devicePixelRatio changes (zoom, moving to another display) do not always fire 'resize'.
  private watchDpr(): void {
    this.dprQuery?.removeEventListener('change', this.onDprChange);
    this.dprQuery = window.matchMedia(`(resolution: ${window.devicePixelRatio || 1}dppx)`);
    this.dprQuery.addEventListener('change', this.onDprChange);
  }

  private readonly onDprChange = () => {
    this.watchDpr();
    this.update();
  };
}
