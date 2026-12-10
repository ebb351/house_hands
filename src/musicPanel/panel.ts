// The music page's panel: thin DOM over the pure model (model.ts). Each
// section is a builder returning its root and an update(view) that is called
// every animation frame with the engine's current state.

import type { AudioEngine } from '../audio/engine';
import { MIX_CHANNELS, type MixChannel } from '../audio/config';
import { PITCHED_KINDS, type PitchedKind } from '../audio/patches';
import { TRIM_RANGE_DB } from '../settings/settings';
import type { MeterReadings } from '../audio/graph';
import type { MixerState } from '../audio/mixer';
import type { MusicControls } from '../music/controls';
import { queuedChord } from '../music/harmony';
import { CHORD_RHYTHMS, DRUM_VARIANTS } from '../music/patterns';
import { COLOUR_LABELS, keyName, midiName, MOOD_LABELS, usesFlats, asMood } from '../music/theory';
import { STEPS_PER_BAR } from '../music/time';
import type { SequencerStatus } from '../music/types';
import type { Slot } from '../features/types';
import type { HandStatus, Target } from '../mapping/types';
import { button, el, setFlag, setText, slider } from './dom';
import {
  barBeat,
  formatDb,
  KEY_BINDINGS,
  LEAD_KEYS,
  leadNoteForHeight,
  leadSlotHeight,
  meterFill,
  padHeight,
  poseGrid,
  swingPercent,
  variantIndex,
  type LayerName,
  type LeadInput,
} from './model';

export interface PanelView {
  controls: MusicControls;
  status: SequencerStatus | null;
  running: boolean;
  meters: MeterReadings | null;
  mix: MixerState;
  volume: number;
  /**
   * Camera app only (omit on /music.html): per hand, whether it is in frame
   * and owns its controls, the owned targets (locked on the panel) and the
   * keyboard override state.
   */
  hands?: Record<Slot, HandStatus>;
  owned?: ReadonlySet<Target>;
  override?: boolean;
}

interface Section {
  root: HTMLElement;
  update(v: PanelView): void;
}

export interface PanelDeps {
  engine: AudioEngine;
  lead: LeadInput;
  /** Start / stop from a user gesture. */
  toggleTransport(): void;
  /** Camera app: the keyboard override button calls this. Omitted = no button. */
  toggleOverride?: () => void;
  /**
   * Camera app: the edge light's strength (0..1, how deep it pulses). Omitted
   * = no slider (the music page has no camera picture and no light).
   */
  lightStrength?: { get(): number; set(v: number): void };
  /**
   * Return the remembered settings (key, mood, tempo, swing, chord colour,
   * sounds, kit, mixer) to their defaults. Omitted = no reset button.
   */
  resetSettings?: () => void;
}

function section(title: string, cls: string, children: (Node | string)[], tag?: HTMLElement): HTMLElement {
  const h2 = el('h2', { class: 'gs-panel-title' }, [el('span', { text: title }), ...(tag ? [tag] : [])]);
  return el('section', { class: `gs-panel ${cls}` }, [h2, ...children]);
}

const pct = (v: number): string => `${Math.round(v * 100)}`;

/** A control that locks (inert: no clicks, drags or focus; still moves) while a hand owns any of its targets. */
interface Lockable {
  el: HTMLElement;
  targets: readonly Target[];
}

function syncLocks(items: readonly Lockable[], owned: ReadonlySet<Target> | undefined): void {
  for (const it of items) {
    const locked = !!owned && it.targets.some((t) => owned.has(t));
    if (it.el.inert !== locked) it.el.inert = locked;
    setFlag(it.el, 'locked', locked);
  }
}

/** "HAND" (lit) while the hand drives the section, "KEYS" otherwise. Hidden on the music page. */
function ownerTag(): { el: HTMLElement; update(v: PanelView, slot: Slot): void } {
  const tag = el('span', { class: 'gs-owner', text: 'KEYS' });
  tag.hidden = true;
  return {
    el: tag,
    update(v, slot) {
      tag.hidden = v.hands === undefined;
      const h = v.hands?.[slot];
      const hand = !!h?.owned;
      setText(tag, hand ? (h?.state === 'decaying' ? 'HAND · DECAY' : 'HAND') : 'KEYS');
      setFlag(tag, 'hand', hand);
      tag.title = hand ? 'This hand is in frame and drives these controls' : 'Keys and clicks drive these controls';
    },
  };
}

/** Monitor and keyboard, drawn with strokes in the current text colour. */
const COMPUTER_ICON =
  '<svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round">' +
  '<rect x="4" y="2.5" width="16" height="10" rx="1.2"/><path d="M12 12.5v2.5"/>' +
  '<rect x="2" y="15.5" width="20" height="6" rx="1.2"/><path d="M5.5 18.5h.01M8.5 18.5h.01M11 18.5h2M15.5 18.5h.01M18.5 18.5h.01"/></svg>';

// ---------------------------------------------------------------------------

function transport(d: PanelDeps): Section {
  const startBtn = button('START', () => d.toggleTransport(), 'gs-start');
  const pos = el('div', { class: 'gs-pos', text: '-.-' });
  const steps = el('div', { class: 'gs-steps' });
  const cells = Array.from({ length: STEPS_PER_BAR }, (_, i) => {
    const c = el('span', { class: `gs-step${i % 4 === 0 ? ' beat' : ''}` });
    steps.append(c);
    return c;
  });
  const tempo = slider({ label: 'tempo', min: 110, max: 130, step: 1, reset: 122, format: (v) => `${v} bpm`, onInput: (v) => d.engine.setControls({ bpm: v }) });
  const swing = slider({ label: 'swing', min: 0, max: 1, step: 0.01, reset: 0.4, format: (v) => swingPercent(v), onInput: (v) => d.engine.setControls({ swing: v }) });
  const volume = slider({
    label: 'volume',
    min: 0,
    max: 1,
    step: 0.01,
    reset: 1,
    format: (v) => (v > 0 ? `${formatDb(20 * Math.log10(v))} dB` : '-inf'),
    onInput: (v) => (d.engine.masterVolume = v),
  });
  const light = d.lightStrength
    ? slider({
        label: 'light',
        min: 0,
        max: 1,
        step: 0.05,
        reset: 1,
        title: 'Edge light strength: how deep the light pulses (0 = steady colour only); double-click = 100%',
        format: (v) => `${Math.round(v * 100)}%`,
        onInput: (v) => d.lightStrength?.set(v),
      })
    : null;
  const overrideBtn = d.toggleOverride ? button('', () => d.toggleOverride?.(), 'gs-override') : null;
  if (overrideBtn) {
    overrideBtn.innerHTML = COMPUTER_ICON;
    overrideBtn.append(el('span', { class: 'gs-override-state', text: 'OFF' }));
    overrideBtn.setAttribute('aria-label', 'Keyboard override');
    overrideBtn.title = 'Keyboard override';
    overrideBtn.setAttribute('aria-pressed', 'false');
  }
  const root = el('header', { class: 'gs-transport' }, [
    el('div', { class: 'gs-brand' }, [el('span', { text: 'GESTURE SYNTH' }), el('span', { class: 'gs-dim', text: ' // music engine' })]),
    startBtn,
    ...(overrideBtn ? [overrideBtn] : []),
    pos,
    steps,
    tempo.root,
    swing.root,
    volume.root,
    ...(light ? [light.root] : []),
  ]);
  return {
    root,
    update(v) {
      setText(startBtn, v.running ? 'STOP' : 'START');
      setFlag(startBtn, 'on', v.running);
      const s = v.status;
      setText(pos, s ? barBeat(s.bar, s.beatInBar) : '-.-');
      cells.forEach((c, i) => setFlag(c, 'now', s !== null && s.stepInBar === i));
      tempo.sync(v.controls.bpm);
      swing.sync(v.controls.swing);
      volume.sync(v.volume);
      if (light && d.lightStrength) light.sync(d.lightStrength.get());
      if (overrideBtn) {
        const on = v.override ?? false;
        if (overrideBtn.getAttribute('aria-pressed') !== String(on)) overrideBtn.setAttribute('aria-pressed', String(on));
        setFlag(overrideBtn, 'on', on);
        const state = overrideBtn.querySelector('.gs-override-state');
        if (state instanceof HTMLElement) setText(state, on ? 'ON' : 'OFF');
        overrideBtn.title = on ? 'Keyboard override ON: hands do not control anything (click to give control back to the hands)' : 'Keyboard override OFF: hands in frame own their controls (click to use keys only)';
      }
    },
  };
}

// ---------------------------------------------------------------------------

function nowPlaying(): Section {
  const chord = el('div', { class: 'gs-chord', text: '—' });
  const queued = el('div', { class: 'gs-queued' });
  const voicing = el('div', { class: 'gs-kv' });
  const lead = el('div', { class: 'gs-kv' });
  const rhythm = el('div', { class: 'gs-kv' });
  const variant = el('div', { class: 'gs-kv' });
  const key = el('div', { class: 'gs-kv' });
  const fill = el('div', { class: 'gs-fill', text: 'FILL' });
  const fillName = el('span', { class: 'gs-fill-name', title: 'the fill playing now, or the last one' });
  const root = section('now playing', 'gs-now', [chord, queued, key, voicing, lead, rhythm, variant, el('div', {}, [fill, fillName])]);
  let lastFill = '';
  return {
    root,
    update(v) {
      const s = v.status;
      const c = v.controls;
      const flats = usesFlats(c.key, asMood(c.mood));
      setText(chord, s ? (s.chord ? s.chord.name : 'rest') : '—');
      setFlag(chord, 'resting', s !== null && s.chord === null);
      const q = queuedChord(c);
      setText(queued, `next bar ▸ ${q ? `${q.name}  (${q.family})` : 'rest'}`);
      setFlag(queued, 'changes', s !== null && (s.chord?.pose ?? 0) !== c.pose);
      setText(key, `key ${s ? `${s.keyName} ${s.moodLabel}` : `${keyName(c.key, asMood(c.mood))} ${MOOD_LABELS[c.mood] ?? ''}`}  colour ${COLOUR_LABELS[c.colour] ?? ''}`);
      const vf = s ? usesFlats(s.key, asMood(s.mood)) : flats;
      setText(voicing, `voicing ${s && s.voicing.length ? s.voicing.map((n) => midiName(n, vf)).join(' ') : '—'}`);
      setText(lead, `lead ${s && s.leadNote !== null ? midiName(s.leadNote, vf) : '—'}`);
      setText(rhythm, `chord rhythm ${s ? s.chordRhythm : (CHORD_RHYTHMS[Math.min(CHORD_RHYTHMS.length - 1, Math.floor(c.stabPad * CHORD_RHYTHMS.length))]?.name ?? '')}`);
      setText(variant, `variant ${DRUM_VARIANTS[s ? s.variant : variantIndex(c.variant)]?.name ?? ''}`);
      setFlag(fill, 'on', s?.fillActive ?? false);
      if (s?.fillName) lastFill = s.fillName;
      setText(fillName, lastFill);
      setFlag(fillName, 'on', s?.fillActive ?? false);
    },
  };
}

// ---------------------------------------------------------------------------

/** How long the reset button waits for its confirming second click, ms. */
const RESET_CONFIRM_MS = 3000;

/** A small two-click button: the first click arms it ("sure?"), a second click within RESET_CONFIRM_MS acts. */
function confirmButton(text: string, armedText: string, title: string, act: () => void): HTMLButtonElement {
  let armedUntil = 0;
  let timer: ReturnType<typeof setTimeout> | null = null;
  const b = button(
    text,
    () => {
      const now = performance.now();
      if (now < armedUntil) {
        armedUntil = 0;
        if (timer) clearTimeout(timer);
        setText(b, text);
        setFlag(b, 'armed', false);
        act();
        return;
      }
      armedUntil = now + RESET_CONFIRM_MS;
      setText(b, armedText);
      setFlag(b, 'armed', true);
      timer = setTimeout(() => {
        setText(b, text);
        setFlag(b, 'armed', false);
      }, RESET_CONFIRM_MS);
    },
    'gs-reset',
  );
  b.title = title;
  return b;
}

function selection(d: PanelDeps): Section {
  const keyRow = el('div', { class: 'gs-row gs-keys' });
  const keyBtns = Array.from({ length: 12 }, (_, k) => {
    const b = button('', () => d.engine.setControls({ key: k }), 'gs-sel');
    keyRow.append(b);
    return b;
  });
  const moodRow = el('div', { class: 'gs-row' });
  const moodBtns = MOOD_LABELS.map((label, m) => {
    const b = button(label, () => d.engine.setControls({ mood: m }), 'gs-sel');
    moodRow.append(b);
    return b;
  });
  const colourRow = el('div', { class: 'gs-row' });
  const colourBtns = COLOUR_LABELS.map((label, i) => {
    const b = button(label, () => d.engine.setControls({ colour: i }), 'gs-sel');
    colourRow.append(b);
    return b;
  });
  const kitRow = el('div', { class: 'gs-row' });
  const kits = d.engine.kitOptions();
  const kitBtns = kits.map((k) => {
    const b = button(k.label, () => d.engine.setKit(k.id), 'gs-sel');
    b.title = `drum kit: ${k.label} (kick, clap, hats, percussion and shaker change together)`;
    kitRow.append(b);
    return b;
  });
  const reset = d.resetSettings
    ? confirmButton(
        'reset',
        'sure?',
        'Back to defaults: key, mood, tempo, swing, chord colour, sounds, drum kit and mixer (these are remembered between visits). Click twice.',
        d.resetSettings,
      )
    : null;
  const root = section(
    'selection',
    'gs-selection',
    [
      el('div', { class: 'gs-label', text: 'key' }),
      keyRow,
      el('div', { class: 'gs-label', text: 'mood  darker ↔ brighter' }),
      moodRow,
      el('div', { class: 'gs-label', text: 'chord colour  plain ↔ rich' }),
      colourRow,
      el('div', { class: 'gs-label', text: 'drum kit' }),
      kitRow,
    ],
    reset ?? undefined,
  );
  return {
    root,
    update(v) {
      const c = v.controls;
      const mood = asMood(c.mood);
      keyBtns.forEach((b, k) => {
        setText(b, keyName(k, mood));
        setFlag(b, 'on', c.key === k);
      });
      moodBtns.forEach((b, m) => setFlag(b, 'on', c.mood === m));
      colourBtns.forEach((b, i) => setFlag(b, 'on', c.colour === i));
      const kit = d.engine.kit;
      kitBtns.forEach((b, i) => setFlag(b, 'on', kits[i]?.id === kit));
    },
  };
}

// ---------------------------------------------------------------------------

const LAYER_BUTTONS: readonly { layer: LayerName; label: string; finger: string; key: string }[] = [
  { layer: 'bass', label: 'bass', finger: 'thumb', key: 'V' },
  { layer: 'hats', label: 'hats', finger: 'index', key: 'F' },
  { layer: 'clap', label: 'clap', finger: 'middle', key: 'D' },
  { layer: 'perc', label: 'perc', finger: 'ring', key: 'S' },
  { layer: 'shaker', label: 'shaker', finger: 'pinky', key: 'A' },
];

function leftHand(d: PanelDeps): Section {
  const row = el('div', { class: 'gs-row gs-layers' });
  const btns = LAYER_BUTTONS.map((l) => {
    const b = button('', () => d.engine.setControls({ layers: { [l.layer]: !d.engine.controls.layers[l.layer] } }), 'gs-layer');
    b.append(el('span', { text: l.label }), el('small', { text: `${l.finger} · ${l.key}` }));
    row.append(b);
    return b;
  });
  const intensity = slider({ label: 'intensity', min: 0, max: 1, step: 0.01, reset: 0.5, format: pct, onInput: (v) => d.engine.setControls({ intensity: v }) });
  const variant = slider({
    label: 'variant',
    min: 0,
    max: 0.999,
    step: 0.001,
    format: (v) => DRUM_VARIANTS[variantIndex(v)]?.name ?? '',
    onInput: (v) => d.engine.setControls({ variant: v }),
  });
  const filter = slider({
    label: 'groove filter',
    min: -1,
    max: 1,
    step: 0.01,
    reset: 0,
    title: 'left = low-pass, right = high-pass; double-click to centre',
    format: (v) => (Math.abs(v) < 0.06 ? 'off' : v < 0 ? `LP ${pct(-v)}` : `HP ${pct(v)}`),
    onInput: (v) => d.engine.setControls({ grooveFilter: v }),
  });
  const fill = button('FILL  ·  G', () => d.engine.triggerFill(), 'gs-fill-btn');
  const tag = ownerTag();
  const root = section('left hand  ·  groove', 'gs-left', [el('div', { class: 'gs-dim gs-note', text: 'kick always plays' }), row, intensity.root, variant.root, filter.root, fill], tag.el);
  const locks: Lockable[] = [
    ...btns.map((b, i) => ({ el: b, targets: [`layers.${(LAYER_BUTTONS[i] as { layer: LayerName }).layer}` as Target] })),
    { el: intensity.root, targets: ['intensity'] },
    { el: variant.root, targets: ['variant'] },
    { el: filter.root, targets: ['grooveFilter'] },
    { el: fill, targets: ['fill'] },
  ];
  return {
    root,
    update(v) {
      tag.update(v, 'left');
      syncLocks(locks, v.owned);
      const c = v.controls;
      btns.forEach((b, i) => setFlag(b, 'on', c.layers[(LAYER_BUTTONS[i] as { layer: LayerName }).layer]));
      intensity.sync(c.intensity);
      variant.sync(Math.min(0.999, c.variant));
      filter.sync(c.grooveFilter);
      setFlag(fill, 'on', v.status?.fillActive ?? false);
    },
  };
}

// ---------------------------------------------------------------------------

function rightHand(d: PanelDeps): Section {
  const grid = el('div', { class: 'gs-poses' });
  const groups = poseGrid(d.engine.controls, null);
  const cellEls = new Map<number, { btn: HTMLButtonElement; name: HTMLElement }>();
  for (const g of groups) {
    const col = el('div', { class: `gs-pose-group fam-${g.family}` }, [el('div', { class: 'gs-pose-family', text: g.label })]);
    for (const cell of g.cells) {
      const name = el('span', { class: 'gs-pose-chord' });
      const fingers = el('span', { class: 'gs-pose-fingers', text: cell.fingers });
      const btn = button('', () => d.engine.setControls({ pose: cell.mask }), `gs-pose${cell.ladder ? ' ladder' : ''}`);
      btn.append(fingers, name);
      col.append(btn);
      cellEls.set(cell.mask, { btn, name });
    }
    grid.append(col);
  }
  const height = slider({ label: 'voicing height', min: 0, max: 1, step: 0.01, reset: 0.5, format: pct, onInput: (v) => d.engine.setControls({ voicingHeight: v }) });
  const cutoff = slider({
    label: 'chord cutoff',
    min: 0,
    max: 1,
    step: 0.01,
    reset: 0.6,
    format: (v) => `${Math.round(200 * Math.pow(40, v))} Hz`,
    onInput: (v) => d.engine.setControls({ chordCutoff: v }),
  });
  const stabPad = slider({ label: 'stab ↔ pad', min: 0, max: 1, step: 0.01, reset: 0.3, format: pct, onInput: (v) => d.engine.setControls({ stabPad: v }) });
  const send = slider({ label: 'send', min: 0, max: 1, step: 0.01, reset: 0.3, format: pct, onInput: (v) => d.engine.setControls({ send: v }) });

  // Lead pad: press and hold; vertical position = height.
  const padNote = el('div', { class: 'gs-pad-note', text: '' });
  const padMarker = el('div', { class: 'gs-pad-marker' });
  const pad = el('div', { class: 'gs-pad', title: 'hold to play the lead; up = higher' }, [el('div', { class: 'gs-pad-hint', text: 'LEAD  ·  hold' }), padMarker, padNote]);
  let hoverHeight: number | null = null;
  const heightAt = (e: PointerEvent): number => {
    const r = pad.getBoundingClientRect();
    return padHeight(e.clientY, r.top, r.height);
  };
  pad.addEventListener('pointerdown', (e) => {
    pad.setPointerCapture(e.pointerId);
    d.engine.setControls(d.lead.press('pad', heightAt(e)));
    e.preventDefault();
  });
  pad.addEventListener('pointermove', (e) => {
    hoverHeight = heightAt(e);
    const p = d.lead.move('pad', hoverHeight);
    if (p) d.engine.setControls(p);
  });
  const up = (): void => {
    const p = d.lead.release('pad');
    if (p) d.engine.setControls(p);
  };
  pad.addEventListener('pointerup', up);
  pad.addEventListener('pointercancel', up);
  pad.addEventListener('pointerleave', () => (hoverHeight = null));

  const tag = ownerTag();
  const root = section(
    'right hand  ·  harmony + lead',
    'gs-right',
    [grid, el('div', { class: 'gs-split' }, [el('div', { class: 'gs-sliders' }, [height.root, cutoff.root, stabPad.root, send.root]), pad])],
    tag.el,
  );
  const locks: Lockable[] = [
    { el: grid, targets: ['pose'] },
    { el: height.root, targets: ['voicingHeight'] },
    { el: cutoff.root, targets: ['chordCutoff'] },
    { el: stabPad.root, targets: ['stabPad'] },
    { el: send.root, targets: ['send'] },
    { el: pad, targets: ['leadOn', 'leadHeight'] },
  ];
  return {
    root,
    update(v) {
      tag.update(v, 'right');
      syncLocks(locks, v.owned);
      const c = v.controls;
      const sounding = v.status ? (v.status.chord?.pose ?? 0) : null;
      for (const g of poseGrid(c, sounding)) {
        for (const cell of g.cells) {
          const e = cellEls.get(cell.mask);
          if (!e) continue;
          setText(e.name, cell.chordName);
          setFlag(e.btn, 'sounding', cell.sounding);
          setFlag(e.btn, 'queued', cell.queued);
        }
      }
      height.sync(c.voicingHeight);
      cutoff.sync(c.chordCutoff);
      stabPad.sync(c.stabPad);
      send.sync(c.send);
      const h = c.leadOn ? c.leadHeight : hoverHeight;
      const n = h === null ? null : leadNoteForHeight(c, h);
      setText(padNote, n ? `${c.leadOn ? '♪ ' : '→ '}${n.name}` : '');
      setFlag(pad, 'on', c.leadOn);
      padMarker.style.bottom = h === null ? '-10px' : `${h * 100}%`;
    },
  };
}

// ---------------------------------------------------------------------------

const isPitched = (ch: MixChannel): ch is PitchedKind => (PITCHED_KINDS as readonly string[]).includes(ch);

/** The sound chooser on a bass / chords / lead strip (heard from that voice's next note). */
function patchSelect(d: PanelDeps, kind: PitchedKind): HTMLSelectElement {
  const sel = el('select', { class: 'gs-patch', title: `${kind} sound (heard from the next note)` });
  for (const o of d.engine.patchOptions()[kind]) {
    const opt = el('option', { text: o.label });
    opt.value = o.id;
    sel.append(opt);
  }
  sel.value = d.engine.patchSelection[kind];
  // Blur after a choice so the music keys (which ignore a focused select) work again.
  sel.addEventListener('change', () => {
    d.engine.setPatch(kind, sel.value);
    sel.blur();
  });
  return sel;
}

function mixer(d: PanelDeps): Section {
  const strips = MIX_CHANNELS.map((ch) => {
    const fillEl = el('div', { class: 'gs-meter-fill' });
    const meter = el('div', { class: 'gs-meter' }, [fillEl]);
    const mute = button('M', () => d.engine.setStrip(ch, { mute: !d.engine.mix[ch].mute }), 'gs-mute');
    const solo = button('S', () => d.engine.setStrip(ch, { solo: !d.engine.mix[ch].solo }), 'gs-solo');
    const trim = el('input', { class: 'gs-trim', title: 'level trim (dB); double-click = 0' });
    trim.type = 'range';
    trim.min = String(TRIM_RANGE_DB.min);
    trim.max = String(TRIM_RANGE_DB.max);
    trim.step = '0.5';
    trim.value = String(d.engine.mix[ch].levelDb);
    let dragging = false;
    trim.addEventListener('pointerdown', () => (dragging = true));
    trim.addEventListener('pointerup', () => (dragging = false));
    trim.addEventListener('pointercancel', () => (dragging = false));
    trim.addEventListener('input', () => d.engine.setStrip(ch, { levelDb: Number(trim.value) }));
    trim.addEventListener('change', () => trim.blur());
    trim.addEventListener('dblclick', () => {
      trim.value = '0';
      d.engine.setStrip(ch, { levelDb: 0 });
    });
    const db = el('span', { class: 'gs-meter-db' });
    const patch = isPitched(ch) ? patchSelect(d, ch) : null;
    const root = el('div', { class: 'gs-strip' }, [el('span', { class: 'gs-strip-name', text: ch }), meter, db, mute, solo, trim, ...(patch ? [patch] : [])]);
    const syncTrim = (levelDb: number): void => {
      if (!dragging && document.activeElement !== trim && Number(trim.value) !== levelDb) trim.value = String(levelDb);
    };
    return { ch, root, fillEl, mute, solo, db, patch, syncTrim };
  });
  const masterFill = el('div', { class: 'gs-meter-fill' });
  const masterDb = el('span', { class: 'gs-meter-db' });
  const clip = el('span', { class: 'gs-clip', text: 'CLIP' });
  const masterRow = el('div', { class: 'gs-strip master' }, [el('span', { class: 'gs-strip-name', text: 'master' }), el('div', { class: 'gs-meter' }, [masterFill]), masterDb, clip]);
  const root = section('mixer', 'gs-mixer', [...strips.map((s) => s.root), masterRow]);
  return {
    root,
    update(v) {
      for (const s of strips) {
        const r = v.meters?.channels[s.ch as MixChannel];
        s.fillEl.style.width = `${meterFill(r ? r.peakDb : -Infinity) * 100}%`;
        setText(s.db, r && Number.isFinite(r.peakDb) ? formatDb(r.peakDb) : '');
        setFlag(s.mute, 'on', v.mix[s.ch].mute);
        setFlag(s.solo, 'on', v.mix[s.ch].solo);
        s.syncTrim(v.mix[s.ch].levelDb);
        if (s.patch && isPitched(s.ch) && document.activeElement !== s.patch) {
          const id = d.engine.patchSelection[s.ch];
          if (s.patch.value !== id) s.patch.value = id;
        }
      }
      const m = v.meters?.master;
      masterFill.style.width = `${meterFill(m ? m.peakDb : -Infinity) * 100}%`;
      setText(masterDb, m && Number.isFinite(m.peakDb) ? formatDb(m.peakDb) : '');
      setFlag(clip, 'on', v.meters?.clip ?? false);
    },
  };
}

// ---------------------------------------------------------------------------

function legend(): Section {
  const leadKeys = el('div', { class: 'gs-legend-lead' });
  const groups: { title: string; group: string }[] = [
    { title: 'transport', group: 'transport' },
    { title: 'left hand', group: 'left' },
    { title: 'right hand (chord pose: toggle fingers)', group: 'right' },
  ];
  const blocks = groups.map((g) =>
    el(
      'div',
      { class: 'gs-legend-group' },
      [
        el('div', { class: 'gs-label', text: g.title }),
        ...KEY_BINDINGS.filter((b) => b.group === g.group).map((b) => el('div', { class: 'gs-legend-row' }, [el('kbd', { text: b.label }), el('span', { text: b.help })])),
      ],
    ),
  );
  const root = section('keys', 'gs-legend', [
    ...blocks,
    el('div', { class: 'gs-legend-group' }, [el('div', { class: 'gs-label', text: 'lead (hold, low → high)' }), leadKeys]),
  ]);
  const keyEls = Array.from({ length: LEAD_KEYS }, (_, i) => {
    const name = el('span');
    const k = el('div', { class: 'gs-legend-leadkey' }, [el('kbd', { text: String((i + 1) % 10) }), name]);
    leadKeys.append(k);
    return name;
  });
  return {
    root,
    update(v) {
      keyEls.forEach((e, i) => setText(e, leadNoteForHeight(v.controls, leadSlotHeight(i))?.name ?? ''));
    },
  };
}

// ---------------------------------------------------------------------------

export interface Panel {
  root: HTMLElement;
  update(v: PanelView): void;
}

export function buildPanel(d: PanelDeps): Panel {
  const sections = [transport(d), nowPlaying(), selection(d), leftHand(d), rightHand(d), mixer(d), legend()];
  const [top, ...rest] = sections as [Section, ...Section[]];
  const grid = el('main', { class: 'gs-grid' }, rest.map((s) => s.root));
  const root = el('div', { class: 'gs-music' }, [top.root, grid]);
  return {
    root,
    update(v) {
      for (const s of sections) s.update(v);
    },
  };
}
