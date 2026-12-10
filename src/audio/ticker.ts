// Scheduler tick source. A Web Worker's timer keeps ticking when the main
// thread is busy (MediaPipe in phase 4) and is throttled far less in
// background tabs; setInterval is the fallback when workers are unavailable.

export interface Ticker {
  readonly kind: 'worker' | 'interval';
  start(): void;
  stop(): void;
  /** Stop for good and free the worker. */
  dispose(): void;
}

const WORKER_SOURCE = `
let id = null;
onmessage = (e) => {
  clearInterval(id);
  id = null;
  if (e.data && e.data.cmd === 'start') id = setInterval(() => postMessage(0), e.data.ms);
};
`;

export function createTicker(intervalMs: number, onTick: () => void): Ticker {
  if (typeof Worker !== 'undefined' && typeof Blob !== 'undefined' && typeof URL !== 'undefined' && typeof URL.createObjectURL === 'function') {
    try {
      const url = URL.createObjectURL(new Blob([WORKER_SOURCE], { type: 'text/javascript' }));
      const worker = new Worker(url);
      URL.revokeObjectURL(url);
      worker.onmessage = () => onTick();
      return {
        kind: 'worker',
        start: () => worker.postMessage({ cmd: 'start', ms: intervalMs }),
        stop: () => worker.postMessage({ cmd: 'stop' }),
        dispose: () => worker.terminate(),
      };
    } catch {
      // Fall through to setInterval (e.g. a CSP that forbids blob: workers).
    }
  }
  let id: ReturnType<typeof setInterval> | null = null;
  const stop = (): void => {
    if (id !== null) clearInterval(id);
    id = null;
  };
  return {
    kind: 'interval',
    start: () => {
      stop();
      id = setInterval(onTick, intervalMs);
    },
    stop,
    dispose: stop,
  };
}
