// Remembered choices (OVERVIEW section 7): key, mood, tempo, swing, chord
// colour, whether the riff follows the roll, the patch per pitched voice, the
// drum kit and the mixer (levels and mutes; never solo, which is for judging a
// sound right now). One versioned localStorage entry shared by the camera app
// and /music.html.
//
// Controls the hands own (layers, intensity, variant, groove filter, pose,
// voicing, cutoff, stab <-> pad, send, riff on and density) are not
// remembered: they are played, not chosen.
//
// Pure: load / validate / serialise / compare. The glue that reads the engine
// and writes storage is in store.ts.

import { MIX_CHANNELS, type MixChannel } from '../audio/config';
import { defaultMixer, type MixerState } from '../audio/mixer';
import { DEFAULT_KIT, defaultPatchSelection, KITS, PATCHES, PITCHED_KINDS, type PatchSelection, type PitchedKind } from '../audio/patches';
import { defaultControls, sanitizeControls, type MusicControls } from '../music/controls';

export const SETTINGS_STORAGE_KEY = 'gesture-synth.settings';
/**
 * Stored format version. 2: the riff replaced the hand-played lead (pluck
 * became the lead's default sound; riffFollowsRoll added). A version 1 entry
 * is read and migrated (migrateV1); any other version is ignored (defaults).
 */
export const SETTINGS_VERSION = 2;

/** The panel's mixer trim range, dB (the trim slider's ends; stored levels are clamped to it). */
export const TRIM_RANGE_DB = { min: -24, max: 6 } as const;

export type SelectionControls = Pick<MusicControls, 'key' | 'mood' | 'bpm' | 'swing' | 'colour' | 'riffFollowsRoll'>;
/** The numeric selection fields (riffFollowsRoll is the one switch). */
export const SELECTION_FIELDS: readonly (keyof Omit<SelectionControls, 'riffFollowsRoll'>)[] = ['key', 'mood', 'bpm', 'swing', 'colour'];

export interface StripSettings {
  levelDb: number;
  mute: boolean;
}

export interface Settings {
  controls: SelectionControls;
  patches: Record<PitchedKind, string>;
  kit: string;
  mixer: Record<MixChannel, StripSettings>;
}

export function defaultSettings(): Settings {
  const c = defaultControls();
  const p = defaultPatchSelection();
  const mixer = {} as Record<MixChannel, StripSettings>;
  for (const ch of MIX_CHANNELS) mixer[ch] = { levelDb: 0, mute: false };
  return {
    controls: selectionOf(c),
    patches: { bass: p.bass, chords: p.chords, lead: p.lead },
    kit: DEFAULT_KIT,
    mixer,
  };
}

function selectionOf(c: Readonly<MusicControls>): SelectionControls {
  return { key: c.key, mood: c.mood, bpm: c.bpm, swing: c.swing, colour: c.colour, riffFollowsRoll: c.riffFollowsRoll };
}

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

/** Trim clamped to the panel's range and rounded to its 0.5 dB step; non-numbers = 0. */
export function clampTrim(v: unknown): number {
  if (typeof v !== 'number' || !Number.isFinite(v)) return 0;
  return Math.round(Math.min(TRIM_RANGE_DB.max, Math.max(TRIM_RANGE_DB.min, v)) * 2) / 2;
}

/**
 * Settings from anything (parsed JSON of the stored entry's body). Each field
 * is checked on its own, so one bad field does not lose the rest: numbers are
 * clamped / rounded like the engine does (sanitizeControls), unknown patch or
 * kit ids fall back to the default, a missing or malformed field is its default.
 */
export function validateSettings(raw: unknown): Settings {
  const d = defaultSettings();
  if (!isRecord(raw)) return d;

  const rc = isRecord(raw.controls) ? raw.controls : {};
  const partial: Partial<MusicControls> = {};
  for (const f of SELECTION_FIELDS) {
    const v = rc[f];
    if (typeof v === 'number' && Number.isFinite(v)) partial[f] = v;
  }
  if (typeof rc.riffFollowsRoll === 'boolean') partial.riffFollowsRoll = rc.riffFollowsRoll;
  const controls = selectionOf(sanitizeControls({ ...d.controls, ...partial }));

  const rp = isRecord(raw.patches) ? raw.patches : {};
  const patches = { ...d.patches };
  for (const k of PITCHED_KINDS) {
    const id = rp[k];
    if (typeof id === 'string' && PATCHES[k].some((p) => p.id === id)) patches[k] = id;
  }

  const kit = typeof raw.kit === 'string' && KITS.some((k) => k.id === raw.kit) ? raw.kit : d.kit;

  const rm = isRecord(raw.mixer) ? raw.mixer : {};
  const mixer = { ...d.mixer };
  for (const ch of MIX_CHANNELS) {
    const s = rm[ch];
    if (!isRecord(s)) continue;
    mixer[ch] = { levelDb: clampTrim(s.levelDb), mute: s.mute === true };
  }
  return { controls, patches, kit, mixer };
}

/** The stored string: the settings with their format version. */
export function serialiseSettings(s: Settings): string {
  return JSON.stringify({ version: SETTINGS_VERSION, ...s });
}

/**
 * A version 1 entry in the version 2 form. Version 1's default lead sound was
 * the soft mono lead, chosen when the lead was played note by note; the riff
 * wants the pluck, so a stored 'soft' (almost always the old default, not a
 * choice) becomes 'pluck'. A bell chosen then is kept. Everything else
 * carries over; riffFollowsRoll is new and takes its default.
 */
export function migrateV1(raw: Record<string, unknown>): Record<string, unknown> {
  const patches = isRecord(raw.patches) ? { ...raw.patches } : {};
  if (patches.lead === 'soft') patches.lead = 'pluck';
  return { ...raw, version: SETTINGS_VERSION, patches };
}

/** The stored string read: the settings, and whether they came from an older version (then they should be written back once). */
export function readSettings(stored: string | null): { settings: Settings; migrated: boolean } {
  const defaults = { settings: defaultSettings(), migrated: false };
  if (stored === null || stored.trim() === '') return defaults;
  let raw: unknown;
  try {
    raw = JSON.parse(stored);
  } catch {
    return defaults;
  }
  if (!isRecord(raw)) return defaults;
  if (raw.version === 1) return { settings: validateSettings(migrateV1(raw)), migrated: true };
  if (raw.version !== SETTINGS_VERSION) return defaults;
  return { settings: validateSettings(raw), migrated: false };
}

/** Settings from the stored string: nothing stored, corrupt JSON or an unknown version = defaults; version 1 is migrated. */
export function parseSettings(stored: string | null): Settings {
  return readSettings(stored).settings;
}

/** What the engine currently has, as settings (solo and the hand-owned controls left out). */
export function settingsOf(controls: Readonly<MusicControls>, patches: Readonly<PatchSelection>, kit: string, mix: Readonly<MixerState>): Settings {
  const mixer = {} as Record<MixChannel, StripSettings>;
  for (const ch of MIX_CHANNELS) mixer[ch] = { levelDb: mix[ch].levelDb, mute: mix[ch].mute };
  return {
    controls: selectionOf(controls),
    patches: { bass: patches.bass, chords: patches.chords, lead: patches.lead },
    kit,
    mixer,
  };
}

/** The mixer to set from settings: levels and mutes from `s`, every solo off. */
export function mixerOf(s: Settings): MixerState {
  const out = defaultMixer();
  for (const ch of MIX_CHANNELS) out[ch] = { solo: false, levelDb: s.mixer[ch].levelDb, mute: s.mixer[ch].mute };
  return out;
}

/** Whether two settings are the same (by their stored form). */
export function sameSettings(a: Settings, b: Settings): boolean {
  return serialiseSettings(a) === serialiseSettings(b);
}
