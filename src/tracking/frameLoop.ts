/**
 * Calls `onFrame` once per new video frame: via requestVideoFrameCallback where
 * available, otherwise requestAnimationFrame filtered on a changed currentTime.
 */
export class FrameLoop {
  private stopFn: (() => void) | null = null;

  start(video: HTMLVideoElement, onFrame: () => void): void {
    this.stop();
    let active = true;

    // lib.dom types rVFC as always present; older browsers (e.g. Firefox < 132) lack it.
    const hasRvfc = typeof (video as Partial<HTMLVideoElement>).requestVideoFrameCallback === 'function';
    if (hasRvfc) {
      let handle = 0;
      const tick = () => {
        if (!active) return;
        onFrame();
        handle = video.requestVideoFrameCallback(tick);
      };
      handle = video.requestVideoFrameCallback(tick);
      this.stopFn = () => {
        active = false;
        video.cancelVideoFrameCallback(handle);
      };
      return;
    }

    let handle = 0;
    let lastTime = -1;
    const tick = () => {
      if (!active) return;
      if (video.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA && video.currentTime !== lastTime) {
        lastTime = video.currentTime;
        onFrame();
      }
      handle = requestAnimationFrame(tick);
    };
    handle = requestAnimationFrame(tick);
    this.stopFn = () => {
      active = false;
      cancelAnimationFrame(handle);
    };
  }

  stop(): void {
    this.stopFn?.();
    this.stopFn = null;
  }
}
