import type { SourceErrorCode, SourceKind } from './tracking/videoSource';

export type ModelState =
  | { phase: 'loading' }
  | { phase: 'ready' }
  | { phase: 'error'; during: 'load' | 'detect'; message: string };

export type SourceState =
  | { phase: 'idle' }
  | { phase: 'starting'; kind: SourceKind; label: string }
  | { phase: 'ready'; kind: SourceKind; label: string }
  | { phase: 'error'; code: SourceErrorCode; message: string };

export type AppStatus =
  | 'loading-model'
  | 'waiting-camera'
  | 'loading-video'
  | 'running'
  | 'model-error'
  | 'tracking-error'
  | 'camera-denied'
  | 'camera-not-found'
  | 'camera-error'
  | 'video-error';

export interface DerivedStatus {
  status: AppStatus;
  /** Text for the on-page status panel; null when nothing needs showing. */
  message: string | null;
  isError: boolean;
}

const NO_CAMERA_HINT =
  'No camera needed: open the page with ?video=/test/hands.mp4 (a file under public/),\nor drop a video file onto the page.';

function sourceErrorStatus(code: SourceErrorCode): AppStatus {
  switch (code) {
    case 'camera-denied':
      return 'camera-denied';
    case 'camera-not-found':
      return 'camera-not-found';
    case 'file-failed':
      return 'video-error';
    default:
      return 'camera-error';
  }
}

/** Combines model and source state into one status plus the text to show on the page. */
export function deriveStatus(model: ModelState, source: SourceState): DerivedStatus {
  const errors: string[] = [];
  let status: AppStatus | null = null;

  if (model.phase === 'error') {
    if (model.during === 'load') {
      status = 'model-error';
      errors.push(`Hand tracking model failed to load.\n${model.message}\n(Assets missing? Run: npm run fetch-assets)`);
    } else {
      status = 'tracking-error';
      errors.push(`Hand tracking stopped with an error.\n${model.message}\nReload the page to retry.`);
    }
  }
  if (source.phase === 'error') {
    status ??= sourceErrorStatus(source.code);
    const hint = source.code === 'file-failed' ? 'Drop another video file onto the page to try again.' : NO_CAMERA_HINT;
    errors.push(`${source.message}\n${hint}`);
  }
  if (status) return { status, message: errors.join('\n\n'), isError: true };

  const pending: string[] = [];
  if (model.phase === 'loading') {
    status = 'loading-model';
    pending.push('Loading hand tracking model…');
  }
  if (source.phase === 'starting') {
    if (source.kind === 'camera') {
      status ??= 'waiting-camera';
      pending.push('Waiting for camera permission…');
    } else {
      status ??= 'loading-video';
      pending.push(`Loading video "${source.label}"…`);
    }
  }
  if (status) return { status, message: pending.join('\n'), isError: false };
  return { status: 'running', message: null, isError: false };
}
