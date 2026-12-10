export type SourceKind = 'camera' | 'file';

export type SourceErrorCode =
  | 'camera-denied'
  | 'camera-not-found'
  | 'camera-busy'
  | 'camera-unsupported'
  | 'file-failed'
  /** stop() was called while start() was still pending. */
  | 'aborted';

export class SourceError extends Error {
  readonly code: SourceErrorCode;
  constructor(code: SourceErrorCode, message: string) {
    super(message);
    this.name = 'SourceError';
    this.code = code;
  }
}

/** Something that plays frames into a <video> element owned by the caller. */
export interface VideoSource {
  readonly kind: SourceKind;
  /** Human-readable name: 'camera' or the file name. */
  readonly label: string;
  /** Whether a selfie (mirrored) display is the natural default for this source. */
  readonly defaultMirror: boolean;
  /** Resolves once the video is playing and has frame dimensions. */
  start(video: HTMLVideoElement): Promise<void>;
  stop(): void;
}

const aborted = () => new SourceError('aborted', 'Source was stopped before it started.');

function resetVideo(video: HTMLVideoElement): void {
  video.pause();
  video.srcObject = null;
  video.removeAttribute('src');
  video.load();
}

function waitForData(video: HTMLVideoElement, onError: () => SourceError): Promise<void> {
  return new Promise((resolve, reject) => {
    if (video.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA && video.videoWidth > 0) {
      resolve();
      return;
    }
    const cleanup = () => {
      video.removeEventListener('loadeddata', ok);
      video.removeEventListener('error', fail);
    };
    const ok = () => {
      cleanup();
      resolve();
    };
    const fail = () => {
      cleanup();
      reject(onError());
    };
    video.addEventListener('loadeddata', ok);
    video.addEventListener('error', fail);
  });
}

export class WebcamSource implements VideoSource {
  readonly kind = 'camera';
  readonly label = 'camera';
  readonly defaultMirror = true;
  private stream: MediaStream | null = null;
  private video: HTMLVideoElement | null = null;
  private stopped = false;

  async start(video: HTMLVideoElement): Promise<void> {
    if (!navigator.mediaDevices?.getUserMedia) {
      throw new SourceError(
        'camera-unsupported',
        'Camera access is not available in this context (it needs https or localhost).',
      );
    }
    let stream: MediaStream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({
        audio: false,
        video: { width: { ideal: 1280 }, height: { ideal: 720 }, facingMode: 'user' },
      });
    } catch (err) {
      throw toCameraError(err);
    }
    if (this.stopped) {
      stream.getTracks().forEach((t) => t.stop());
      throw aborted();
    }
    this.stream = stream;
    this.video = video;
    video.muted = true;
    video.playsInline = true;
    video.loop = false;
    video.srcObject = this.stream;
    await waitForData(video, () => new SourceError('camera-busy', 'The camera stream failed to start.'));
    if (this.stopped) throw aborted();
    await video.play();
  }

  stop(): void {
    this.stopped = true;
    this.stream?.getTracks().forEach((t) => t.stop());
    this.stream = null;
    if (this.video) resetVideo(this.video);
    this.video = null;
  }
}

function toCameraError(err: unknown): SourceError {
  const name = err instanceof DOMException ? err.name : '';
  switch (name) {
    case 'NotAllowedError':
    case 'SecurityError':
      return new SourceError('camera-denied', 'Camera permission was denied.');
    case 'NotFoundError':
    case 'OverconstrainedError':
      return new SourceError('camera-not-found', 'No camera was found.');
    case 'NotReadableError':
    case 'AbortError':
      return new SourceError('camera-busy', 'The camera could not be started (it may be in use by another app).');
    default:
      return new SourceError('camera-busy', `The camera could not be started: ${String(err)}`);
  }
}

/** Plays a video URL (or dropped File) on a muted loop. */
export class FileVideoSource implements VideoSource {
  readonly kind = 'file';
  readonly defaultMirror = false;
  readonly label: string;
  private readonly url: string;
  private readonly objectUrl: string | null;
  private video: HTMLVideoElement | null = null;
  private stopped = false;

  constructor(input: string | File) {
    if (typeof input === 'string') {
      this.url = input;
      this.objectUrl = null;
      this.label = fileNameFromUrl(input);
    } else {
      this.objectUrl = URL.createObjectURL(input);
      this.url = this.objectUrl;
      this.label = input.name;
    }
  }

  async start(video: HTMLVideoElement): Promise<void> {
    this.video = video;
    video.muted = true;
    video.playsInline = true;
    video.loop = true;
    // Lets cross-origin URLs with CORS headers be read by the tracker instead of tainting it.
    video.crossOrigin = 'anonymous';
    video.src = this.url;
    await waitForData(video, () => {
      const code = video.error?.code;
      const why = code === MediaError.MEDIA_ERR_SRC_NOT_SUPPORTED ? 'not found or unsupported format' : `media error ${code ?? '?'}`;
      return new SourceError('file-failed', `Could not load video "${this.label}" (${why}).`);
    });
    if (this.stopped) throw aborted();
    try {
      await video.play();
    } catch (err) {
      throw new SourceError('file-failed', `Video "${this.label}" loaded but would not play: ${String(err)}`);
    }
  }

  stop(): void {
    this.stopped = true;
    if (this.video) {
      resetVideo(this.video);
      this.video.removeAttribute('crossorigin');
    }
    this.video = null;
    if (this.objectUrl) URL.revokeObjectURL(this.objectUrl);
  }
}

export function fileNameFromUrl(url: string): string {
  const path = url.split(/[?#]/)[0] ?? url;
  const last = path.split('/').filter(Boolean).pop() ?? url;
  try {
    return decodeURIComponent(last);
  } catch {
    return last;
  }
}
