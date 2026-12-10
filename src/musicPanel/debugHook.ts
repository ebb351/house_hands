// window.__gsMusic: the engine inspection hook, the same on /music.html and on
// the camera app (one engine, two views).

import type { AudioEngine, EngineHealth, ScheduledEventRecord } from '../audio/engine';
import { renderOffline, renderToWav, type RenderOptions, type RenderResult } from '../audio/render';
import { computeStats, formatStats, measureDucking } from '../audio/stats';
import { bufferChannels, encodeWav, wavBlob } from '../audio/wav';
import type { PatchSelection } from '../audio/patches';
import type { MusicControls } from '../music/controls';
import type { SequencerStatus } from '../music/types';
import type { Settings } from '../settings/settings';
import type { SettingsStore } from '../settings/store';

export interface GsMusicDebug {
  engine: AudioEngine;
  readonly controls: Readonly<MusicControls>;
  /** Status of the step sounding now (null when stopped). */
  readonly status: SequencerStatus | null;
  /** The last ~500 scheduled events with their audio times. */
  readonly events: ScheduledEventRecord[];
  /** Scheduler health counters and live voice count. */
  readonly health: EngineHealth;
  /** Patch per voice (drums: the kit's) and the drum kit; change with engine.setPatch / engine.setKit. */
  readonly patches: Readonly<PatchSelection>;
  readonly kit: string;
  /** Remembered settings (localStorage 'gesture-synth.settings'): what would be stored now, and reset to defaults. */
  readonly settings: { readonly current: Settings; reset(): void } | null;
  renderOffline(opts: RenderOptions): Promise<RenderResult>;
  /** Render and download a WAV. */
  renderToWav(opts: RenderOptions, fileName?: string): Promise<RenderResult>;
  wavBlob: typeof wavBlob;
  encodeWav: typeof encodeWav;
  bufferChannels: typeof bufferChannels;
  computeStats: typeof computeStats;
  formatStats: typeof formatStats;
  measureDucking: typeof measureDucking;
}

declare global {
  interface Window {
    __gsMusic: GsMusicDebug;
  }
}

export function makeMusicDebug(engine: AudioEngine, settings: SettingsStore | null = null): GsMusicDebug {
  return {
    engine,
    get controls() {
      return engine.controls;
    },
    get status() {
      return engine.status;
    },
    get events() {
      return engine.recentEvents();
    },
    get health() {
      return engine.health;
    },
    get patches() {
      return engine.patchSelection;
    },
    get kit() {
      return engine.kit;
    },
    settings: settings
      ? {
          get current() {
            return settings.snapshot();
          },
          reset: () => settings.reset(),
        }
      : null,
    renderOffline,
    renderToWav,
    wavBlob,
    encodeWav,
    bufferChannels,
    computeStats,
    formatStats,
    measureDucking,
  };
}
