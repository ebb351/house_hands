import { describe, expect, it } from 'vitest';
import { mergeControls, type ControlsPatch } from '../audio/controls';
import { defaultMixer, updateStrip, type MixerState } from '../audio/mixer';
import { DEFAULT_KIT, defaultPatchSelection, findKit, findPatch, type PatchSelection, type VoiceKind } from '../audio/patches';
import { defaultControls, type MusicControls } from '../music/controls';
import { clampTrim, defaultSettings, mixerOf, parseSettings, sameSettings, serialiseSettings, SETTINGS_STORAGE_KEY, settingsOf, validateSettings } from './settings';
import { SettingsStore, type SettingsEngine, type SettingsStorage } from './store';

class FakeEngine implements SettingsEngine {
  controls: MusicControls = defaultControls();
  patchSelection: PatchSelection = defaultPatchSelection();
  kit = DEFAULT_KIT;
  mix: MixerState = defaultMixer();
  setControls(p: ControlsPatch): void {
    this.controls = mergeControls(this.controls, p);
  }
  setPatch(kind: VoiceKind, id: string): void {
    this.patchSelection = { ...this.patchSelection, [kind]: findPatch(kind, id).id };
  }
  setKit(id: string): void {
    const k = findKit(id);
    this.kit = k.id;
    this.patchSelection = { ...this.patchSelection, ...k.patches };
  }
  setMixer(m: MixerState): void {
    this.mix = m;
  }
}

class MemoryStorage implements SettingsStorage {
  map = new Map<string, string>();
  writes = 0;
  failing = false;
  getItem(k: string): string | null {
    if (this.failing) throw new Error('blocked');
    return this.map.get(k) ?? null;
  }
  setItem(k: string, v: string): void {
    if (this.failing) throw new Error('blocked');
    this.writes++;
    this.map.set(k, v);
  }
  removeItem(k: string): void {
    if (this.failing) throw new Error('blocked');
    this.map.delete(k);
  }
}

function custom() {
  const s = defaultSettings();
  return {
    ...s,
    controls: { key: 9, mood: 3, bpm: 124, swing: 0.55, colour: 1 },
    patches: { bass: 'rubber', chords: 'fmKeys', lead: 'bell' },
    kit: 'dusty',
    mixer: { ...s.mixer, bass: { levelDb: -3.5, mute: false }, hats: { levelDb: 2, mute: true } },
  };
}

describe('settings model', () => {
  it('defaults follow the engine defaults', () => {
    const d = defaultSettings();
    const c = defaultControls();
    expect(d.controls).toEqual({ key: c.key, mood: c.mood, bpm: c.bpm, swing: c.swing, colour: c.colour });
    expect(d.patches).toEqual({ bass: 'deep', chords: 'deepStab', lead: 'soft' });
    expect(d.kit).toBe('deep');
    expect(Object.values(d.mixer).every((s) => s.levelDb === 0 && !s.mute)).toBe(true);
  });

  it('round-trips through the stored form', () => {
    const s = custom();
    expect(parseSettings(serialiseSettings(s))).toEqual(s);
    expect(JSON.parse(serialiseSettings(s)).version).toBe(1);
  });

  it('nothing stored, corrupt JSON, wrong version or wrong shape = defaults', () => {
    const d = defaultSettings();
    for (const bad of [null, '', '   ', '{', 'null', '[]', '42', '"x"', JSON.stringify({ ...custom(), version: 2 }), JSON.stringify(custom())]) {
      expect(parseSettings(bad), String(bad)).toEqual(d);
    }
  });

  it('unknown ids fall back to the default, numbers are clamped, a bad field leaves the others alone', () => {
    const s = validateSettings({
      controls: { key: 14, mood: 99, bpm: 500, swing: -3, colour: 'rich' },
      patches: { bass: 'nope', chords: 'organ', lead: 42 },
      kit: 'trap',
      mixer: { bass: { levelDb: -80, mute: true }, chords: { levelDb: 30, mute: 'yes' }, lead: 'loud', kick: { levelDb: 1.3 } },
    });
    expect(s.controls.key).toBe(2); // wraps mod 12, as the engine does
    expect(s.controls.mood).toBeLessThanOrEqual(3);
    expect(s.controls.bpm).toBeLessThanOrEqual(135);
    expect(s.controls.swing).toBe(0);
    expect(s.controls.colour).toBe(defaultSettings().controls.colour);
    expect(s.patches).toEqual({ bass: 'deep', chords: 'organ', lead: 'soft' });
    expect(s.kit).toBe('deep');
    expect(s.mixer.bass).toEqual({ levelDb: -24, mute: true });
    expect(s.mixer.chords).toEqual({ levelDb: 6, mute: false });
    expect(s.mixer.lead).toEqual({ levelDb: 0, mute: false });
    expect(s.mixer.kick).toEqual({ levelDb: 1.5, mute: false });
  });

  it('clampTrim keeps the panel range and step', () => {
    expect(clampTrim(-100)).toBe(-24);
    expect(clampTrim(100)).toBe(6);
    expect(clampTrim(-3.3)).toBe(-3.5);
    expect(clampTrim(NaN)).toBe(0);
    expect(clampTrim('3')).toBe(0);
  });

  it('settingsOf leaves out solo and the hand-owned controls; mixerOf clears solo', () => {
    let mix = updateStrip(defaultMixer(), 'bass', { solo: true, levelDb: -2 });
    mix = updateStrip(mix, 'clap', { mute: true });
    const c = { ...defaultControls(), intensity: 0.9, pose: 7, chordCutoff: 0.2, layers: { ...defaultControls().layers, hats: true } };
    const s = settingsOf(c, defaultPatchSelection(), 'punch', mix);
    expect(Object.keys(s.controls).sort()).toEqual(['bpm', 'colour', 'key', 'mood', 'swing']);
    expect(s.mixer.bass).toEqual({ levelDb: -2, mute: false });
    expect(s.kit).toBe('punch');
    const m = mixerOf(s);
    expect(m.bass).toEqual({ solo: false, levelDb: -2, mute: false });
    expect(m.clap.mute).toBe(true);
    expect(sameSettings(s, validateSettings(JSON.parse(serialiseSettings(s))))).toBe(true);
  });
});

describe('settings store', () => {
  it('load applies stored settings to the engine (solo off)', () => {
    const storage = new MemoryStorage();
    storage.map.set(SETTINGS_STORAGE_KEY, serialiseSettings(custom()));
    const e = new FakeEngine();
    e.mix = updateStrip(e.mix, 'lead', { solo: true });
    new SettingsStore(storage, e).load();
    expect(e.controls.key).toBe(9);
    expect(e.controls.bpm).toBe(124);
    expect(e.patchSelection.bass).toBe('rubber');
    expect(e.patchSelection.lead).toBe('bell');
    expect(e.kit).toBe('dusty');
    expect(e.patchSelection.kick).toBe('dusty');
    expect(e.mix.hats).toEqual({ solo: false, levelDb: 2, mute: true });
    expect(e.mix.lead.solo).toBe(false);
  });

  it('writes a change once it settles, not every frame; hand-owned controls and solo never write', () => {
    const storage = new MemoryStorage();
    const e = new FakeEngine();
    const store = new SettingsStore(storage, e, { debounceMs: 400, maxWaitMs: 2000 });
    store.load();
    expect(store.tick(0)).toBe(false);
    e.setControls({ intensity: 0.9, pose: 3, send: 0.7 });
    e.setMixer(updateStrip(e.mix, 'bass', { solo: true }));
    for (let t = 0; t < 3000; t += 16) store.tick(t);
    expect(storage.writes).toBe(0);

    e.setControls({ key: 3 });
    expect(store.tick(3000)).toBe(false);
    expect(store.tick(3200)).toBe(false);
    expect(store.tick(3400)).toBe(true);
    expect(storage.writes).toBe(1);
    expect(parseSettings(storage.map.get(SETTINGS_STORAGE_KEY) ?? null).controls.key).toBe(3);
    for (let t = 3400; t < 5000; t += 16) store.tick(t);
    expect(storage.writes).toBe(1);
  });

  it('a long drag still writes after maxWait', () => {
    const storage = new MemoryStorage();
    const e = new FakeEngine();
    const store = new SettingsStore(storage, e, { debounceMs: 400, maxWaitMs: 2000 });
    let t = 0;
    for (let i = 0; i < 200; i++, t += 16) {
      e.setMixer(updateStrip(e.mix, 'chords', { levelDb: -(i % 40) / 2 - 0.5 }));
      store.tick(t);
    }
    expect(storage.writes).toBeGreaterThanOrEqual(1);
  });

  it('reset returns the engine to defaults and removes the entry', () => {
    const storage = new MemoryStorage();
    storage.map.set(SETTINGS_STORAGE_KEY, serialiseSettings(custom()));
    const e = new FakeEngine();
    const store = new SettingsStore(storage, e);
    store.load();
    store.reset();
    expect(storage.map.has(SETTINGS_STORAGE_KEY)).toBe(false);
    expect(sameSettings(store.snapshot(), defaultSettings())).toBe(true);
    expect(e.patchSelection).toEqual(defaultPatchSelection());
    // Nothing changed since: nothing written.
    for (let t = 0; t < 3000; t += 16) store.tick(t);
    expect(storage.writes).toBe(0);
  });

  it('storage failures are ignored (defaults load, writes are dropped)', () => {
    const storage = new MemoryStorage();
    storage.failing = true;
    const e = new FakeEngine();
    const store = new SettingsStore(storage, e);
    expect(() => store.load()).not.toThrow();
    e.setControls({ mood: 0 });
    expect(() => {
      for (let t = 0; t < 3000; t += 16) store.tick(t);
      store.flush();
      store.reset();
    }).not.toThrow();
    expect(() => new SettingsStore(null, e).load()).not.toThrow();
  });
});
