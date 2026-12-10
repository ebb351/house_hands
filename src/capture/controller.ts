// Wires the guided capture to the page: keys, the animation loop for the
// overlay, recording frames into the session and saving at the end.

import type { FeatureFrame } from '../features/types';
import type { HandFrame } from '../tracking/types';
import { captureFileName, type CaptureFile } from './format';
import { CaptureOverlay, describeCapture } from './overlay';
import { browserSaveDeps, saveCapture, type SaveResult } from './save';
import { CaptureSession, type CaptureKey } from './session';
import { CAPTURE_STEPS, type CaptureStep } from './steps';

export interface CaptureControllerOptions {
  /** Multiplies the lead-in, hold and auto delay (?captureSpeed). */
  speed: number;
  /** Press start automatically in every waiting state (?captureAuto=1). */
  auto: boolean;
  steps?: readonly CaptureStep[];
  /** Called with every finished capture, whether or not saving worked. */
  onFinished?: (file: CaptureFile) => void;
}

const NOTICE_MS = 3000;

/** Key map while a capture is open. Modified keys (Cmd+C etc.) are left alone. */
export function captureKey(e: Pick<KeyboardEvent, 'key' | 'ctrlKey' | 'metaKey' | 'altKey'>): CaptureKey | null {
  if (e.ctrlKey || e.metaKey || e.altKey) return null;
  switch (e.key) {
    case ' ':
    case 'Enter':
    case 'c':
    case 'C':
      return 'start';
    case 'Backspace':
      return 'back';
    case 'ArrowRight':
      return 'forward';
    case 'Escape':
      return 'escape';
    default:
      return null;
  }
}

/**
 * Opens a guided capture: Shift+C (plain C is the music panel's next-variant
 * key). While a capture is open it has the keyboard (see captureKey).
 */
export function isOpenKey(e: Pick<KeyboardEvent, 'code' | 'shiftKey' | 'ctrlKey' | 'metaKey' | 'altKey'>): boolean {
  return e.code === 'KeyC' && e.shiftKey && !e.ctrlKey && !e.metaKey && !e.altKey;
}

export function describeSave(r: SaveResult, frames: number): { text: string; kind: 'ok' | 'error' } {
  switch (r.via) {
    case 'server':
      return { text: `Capture saved: ${r.path}\n${frames} frames.\n\nEsc to close, Shift+C to capture again.`, kind: 'ok' };
    case 'download':
      return {
        text:
          `The dev server did not save it (${r.serverError}),\nso it was downloaded instead as ${r.fileName}\n` +
          `(check your Downloads folder). ${frames} frames.\n\nEsc to close, Shift+C to capture again.`,
        kind: 'ok',
      };
    case 'failed':
      return {
        text: `SAVING FAILED: ${r.error}\nThe capture is still in the console as window.__gs.lastCapture.\n\nEsc to close.`,
        kind: 'error',
      };
  }
}

export class CaptureController {
  private readonly overlay: CaptureOverlay;
  private readonly steps: readonly CaptureStep[];
  private session: CaptureSession | null = null;
  private latest: FeatureFrame | null = null;
  private mirrored: boolean | null = null;
  private raf = 0;
  private trackingRunning = false;
  private saving = false;
  private noticeTimer = 0;

  constructor(
    root: HTMLElement,
    private readonly opts: CaptureControllerOptions,
  ) {
    this.overlay = new CaptureOverlay(root);
    this.steps = opts.steps ?? CAPTURE_STEPS;
    window.addEventListener('keydown', this.onKey);
  }

  get active(): boolean {
    return this.session !== null;
  }

  /**
   * Call whenever the app status changes. Starting needs running tracking; an
   * open capture is kept if tracking stops (the owner may be mid-way through).
   */
  setTrackingRunning(running: boolean): void {
    this.trackingRunning = running;
    this.updateKeyHint();
  }

  /** Call for every tracked frame (no-op unless a capture is open). */
  record(frame: HandFrame, aspect: number, features: FeatureFrame | null): void {
    if (!this.session) return;
    this.session.record(frame, aspect);
    this.latest = features;
    this.mirrored = frame.mirrored;
  }

  private readonly onKey = (e: KeyboardEvent): void => {
    const key = captureKey(e);
    const s = this.session;
    if (!s) {
      if (e.repeat || key === null) return;
      if (key === 'escape' && !this.saving) this.dismiss();
      else if (isOpenKey(e)) {
        if (this.saving) return;
        if (!this.trackingRunning) this.notice('Capture needs running tracking (camera or video).', 'info');
        else this.open();
      }
      return;
    }
    if (key === null) return;
    // Space would scroll or activate a focused control, Backspace navigate.
    e.preventDefault();
    if (e.repeat) return;
    s.press(key, performance.now());
    if (s.cancelled) this.close('Capture cancelled. Nothing was saved.');
  };

  private open(): void {
    this.dismiss();
    this.session = new CaptureSession(this.steps, { startMs: performance.now(), speed: this.opts.speed, auto: this.opts.auto });
    this.latest = null;
    this.updateKeyHint();
    this.tick();
  }

  private readonly tick = (): void => {
    const s = this.session;
    if (!s) return;
    const now = performance.now();
    s.advance(now);
    if (s.done) {
      this.finish(s);
      return;
    }
    const view = s.viewAt(now);
    const hand = view.step ? this.latest?.hands[view.step.hand] : undefined;
    const model = describeCapture(view, {
      handSeen: view.step ? !!hand?.detected : null,
      mirrored: this.mirrored,
    });
    if (model) this.overlay.show(model);
    this.raf = requestAnimationFrame(this.tick);
  };

  private close(message: string): void {
    this.stopLoop();
    this.notice(message, 'info');
  }

  private finish(s: CaptureSession): void {
    this.saving = true;
    this.stopLoop();
    const endedAt = new Date();
    const file = s.toFile(endedAt);
    this.opts.onFinished?.(file);
    this.overlay.showResult(`Saving ${file.frames.length} frames...`, 'info');
    const json = JSON.stringify(file);
    void saveCapture(json, captureFileName(endedAt), browserSaveDeps()).then((r) => {
      this.saving = false;
      if (r.via !== 'server') console.warn('[capture] dev endpoint did not save the capture', r);
      const d = describeSave(r, file.frames.length);
      this.overlay.showResult(d.text, d.kind);
      this.updateKeyHint();
    });
  }

  private stopLoop(): void {
    cancelAnimationFrame(this.raf);
    this.session = null;
    this.latest = null;
    this.updateKeyHint();
  }

  private notice(text: string, kind: 'ok' | 'error' | 'info'): void {
    this.overlay.showResult(text, kind);
    clearTimeout(this.noticeTimer);
    this.noticeTimer = window.setTimeout(() => {
      if (!this.session && !this.saving) this.overlay.hide();
    }, NOTICE_MS);
  }

  private dismiss(): void {
    clearTimeout(this.noticeTimer);
    this.overlay.hide();
  }

  private updateKeyHint(): void {
    this.overlay.setKeyHintVisible(this.trackingRunning && !this.session && !this.saving);
  }
}
