import { describe, expect, it } from 'vitest';
import { deriveStatus } from './appState';

describe('deriveStatus', () => {
  it('reports loading and camera wait together', () => {
    const d = deriveStatus({ phase: 'loading' }, { phase: 'starting', kind: 'camera', label: 'camera' });
    expect(d.status).toBe('loading-model');
    expect(d.isError).toBe(false);
    expect(d.message).toContain('Loading hand tracking model');
    expect(d.message).toContain('Waiting for camera permission');
  });

  it('is running with nothing to show once both are ready', () => {
    expect(deriveStatus({ phase: 'ready' }, { phase: 'ready', kind: 'file', label: 'a.mp4' })).toEqual({
      status: 'running',
      message: null,
      isError: false,
    });
  });

  it('gives a no-camera hint when the camera is denied or missing', () => {
    const denied = deriveStatus({ phase: 'ready' }, { phase: 'error', code: 'camera-denied', message: 'denied' });
    expect(denied.status).toBe('camera-denied');
    expect(denied.isError).toBe(true);
    expect(denied.message).toContain('?video=');
    expect(denied.message).toContain('drop a video file');
    expect(deriveStatus({ phase: 'loading' }, { phase: 'error', code: 'camera-not-found', message: 'x' }).status).toBe(
      'camera-not-found',
    );
  });

  it('reports video and model failures', () => {
    expect(deriveStatus({ phase: 'ready' }, { phase: 'error', code: 'file-failed', message: 'x' }).status).toBe(
      'video-error',
    );
    const both = deriveStatus(
      { phase: 'error', during: 'load', message: 'm' },
      { phase: 'error', code: 'file-failed', message: 'v' },
    );
    expect(both.status).toBe('model-error');
    expect(both.message).toContain('model failed to load');
    expect(both.message).toContain('v');
  });

  it('distinguishes a runtime tracking failure from a load failure', () => {
    const d = deriveStatus({ phase: 'error', during: 'detect', message: 'boom' }, { phase: 'ready', kind: 'camera', label: 'camera' });
    expect(d.status).toBe('tracking-error');
    expect(d.message).not.toContain('failed to load');
    expect(d.message).toContain('boom');
  });
});
