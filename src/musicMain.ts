// Entry of /music.html: the music engine played with keyboard and mouse, no
// camera (and no gesture mapping, so no keyboard override button). Wires the
// AudioEngine to the panel and the keyboard, and exposes window.__gsMusic for
// inspection from the console.

import './musicPanel/music.css';
import { AudioEngine } from './audio/engine';
import { makeMusicDebug } from './musicPanel/debugHook';
import { installKeyboard } from './musicPanel/keyboard';
import { controlsForAction, LeadInput, leadSlotHeight, type KeyAction } from './musicPanel/model';
import { buildPanel } from './musicPanel/panel';
import { SettingsStore } from './settings/store';

const root = document.getElementById('app');
if (!root) throw new Error('#app element missing');

const engine = new AudioEngine();
const lead = new LeadInput();

// Remembered choices (key, mood, tempo, swing, chord colour, sounds, kit, mixer), shared with the camera app.
function safeStorage(): Storage | null {
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}
const settings = new SettingsStore(safeStorage(), engine);
settings.load();
window.addEventListener('pagehide', () => settings.flush());
document.addEventListener('visibilitychange', () => {
  if (document.hidden) settings.flush();
});

function toggleTransport(): void {
  engine.toggle().catch((err: unknown) => console.error('[music] audio start failed', err));
}

const panel = buildPanel({ engine, lead, toggleTransport, resetSettings: () => settings.reset() });
root.append(panel.root);

function onKeyDown(a: KeyAction): void {
  switch (a.type) {
    case 'transport':
      toggleTransport();
      return;
    case 'fill':
      engine.triggerFill();
      return;
    case 'lead':
      engine.setControls(lead.press(`k${a.slot}`, leadSlotHeight(a.slot)));
      return;
    default: {
      const p = controlsForAction(engine.controls, a);
      if (p) engine.setControls(p);
    }
  }
}

installKeyboard(window, {
  down: onKeyDown,
  up(a) {
    if (a.type !== 'lead') return;
    const p = lead.release(`k${a.slot}`);
    if (p) engine.setControls(p);
  },
  blur() {
    if (lead.active) engine.setControls(lead.releaseAll());
  },
});

function frame(): void {
  settings.tick(performance.now());
  panel.update({
    controls: engine.controls,
    status: engine.status,
    running: engine.running,
    meters: engine.readMeters(),
    mix: engine.mix,
    volume: engine.masterVolume,
  });
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);

window.__gsMusic = makeMusicDebug(engine, settings);
