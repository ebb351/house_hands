// Remembered settings, glued to the engine: read once at start and applied,
// then watched (tick() every animation frame compares a snapshot of the
// engine) and written to localStorage shortly after a change settles.
// Storage failures (private mode, blocked or full storage) are ignored: the
// choices just are not remembered, like the light strength and view.

import type { ControlsPatch } from '../audio/controls';
import type { MixerState } from '../audio/mixer';
import { PITCHED_KINDS, type PatchSelection, type VoiceKind } from '../audio/patches';
import type { MusicControls } from '../music/controls';
import { defaultSettings, mixerOf, readSettings, serialiseSettings, SETTINGS_STORAGE_KEY, settingsOf, type Settings } from './settings';

export const SETTINGS_STORE_CONFIG = {
  /** A change is written once nothing else has changed for this long (a slider drag writes once, at the end), ms. */
  debounceMs: 400,
  /** ...but never later than this after the first unwritten change (a long drag still gets saved), ms. */
  maxWaitMs: 2000,
};

/** What the store needs from the engine (AudioEngine has all of it). */
export interface SettingsEngine {
  readonly controls: Readonly<MusicControls>;
  readonly patchSelection: Readonly<PatchSelection>;
  readonly kit: string;
  readonly mix: Readonly<MixerState>;
  setControls(patch: ControlsPatch): void;
  setPatch(kind: VoiceKind, id: string): void;
  setKit(id: string): void;
  setMixer(state: MixerState): void;
}

export interface SettingsStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

export class SettingsStore {
  /** The stored form last written (or read), so an unchanged engine writes nothing. */
  private written: string;
  /** The stored form of the latest snapshot that differs from `written`, with its timing. */
  private pending: { value: string; firstMs: number; lastMs: number } | null = null;

  constructor(
    private readonly storage: SettingsStorage | null,
    private readonly engine: SettingsEngine,
    private readonly config = SETTINGS_STORE_CONFIG,
  ) {
    this.written = serialiseSettings(this.snapshot());
  }

  /**
   * Read the stored settings (defaults when there are none or they are
   * unreadable) and apply them to the engine. An entry of an older version is
   * migrated and written back at once, so the migration happens only once.
   */
  load(): Settings {
    let stored: string | null = null;
    try {
      stored = this.storage?.getItem(SETTINGS_STORAGE_KEY) ?? null;
    } catch {
      stored = null;
    }
    const { settings: s, migrated } = readSettings(stored);
    this.apply(s);
    this.written = serialiseSettings(this.snapshot());
    this.pending = null;
    if (migrated) this.write(this.written);
    return s;
  }

  /** Put settings into the engine (solo cleared). */
  apply(s: Settings): void {
    const e = this.engine;
    e.setControls({ ...s.controls });
    for (const k of PITCHED_KINDS) e.setPatch(k, s.patches[k]);
    e.setKit(s.kit);
    e.setMixer(mixerOf(s));
  }

  /** The engine's settings now. */
  snapshot(): Settings {
    const e = this.engine;
    return settingsOf(e.controls, e.patchSelection, e.kit, e.mix);
  }

  /** Call every frame: notices changes and writes them once they settle. Returns true when it wrote. */
  tick(nowMs: number): boolean {
    const value = serialiseSettings(this.snapshot());
    if (value === this.written) {
      this.pending = null;
      return false;
    }
    if (!this.pending || this.pending.value !== value) this.pending = { value, firstMs: this.pending?.firstMs ?? nowMs, lastMs: nowMs };
    const p = this.pending;
    if (nowMs - p.lastMs >= this.config.debounceMs || nowMs - p.firstMs >= this.config.maxWaitMs) {
      this.write(p.value);
      return true;
    }
    return false;
  }

  /** Write any unwritten change now (page hidden or closing). */
  flush(): void {
    const value = serialiseSettings(this.snapshot());
    if (value !== this.written) this.write(value);
  }

  /** Back to the defaults: the engine gets them and the stored entry is removed. */
  reset(): void {
    this.apply(defaultSettings());
    this.written = serialiseSettings(this.snapshot());
    this.pending = null;
    try {
      this.storage?.removeItem(SETTINGS_STORAGE_KEY);
    } catch {
      // Not stored anyway.
    }
  }

  private write(value: string): void {
    this.written = value;
    this.pending = null;
    try {
      this.storage?.setItem(SETTINGS_STORAGE_KEY, value);
    } catch {
      // Not remembered.
    }
  }
}
