// Entry of the camera app (/): one AudioEngine, the hand tracking loop, the
// gesture mapper, and two views of the same engine (the camera view and the
// phase 3 control panel), switchable or side by side. The camera view shows
// the desaturated picture, the edge light (src/light/) and the HUD
// (src/hud/). Glue only: the mapping rules are in src/mapping/, the panel in
// src/musicPanel/.

import './style.css';
import './musicPanel/music.css';
import { deriveStatus, type AppStatus, type ModelState, type SourceState } from './appState';
import { AudioEngine } from './audio/engine';
import { CaptureController, isOpenKey } from './capture/controller';
import type { CaptureFile } from './capture/format';
import { parseConfig, resolveMirror } from './config';
import { FeatureExtractor } from './features/extractor';
import { SLOTS, type FeatureFrame, type Slot } from './features/types';
import { matchSlots } from './hud/geometry';
import { fingerTags, formatHandReadout, hudReadout, transportReadout, type HandReadout } from './hud/handReadout';
import { HudRenderer, type HudHand, type HudStats } from './hud/hudRenderer';
import { cssOklch } from './light/colour';
import { DEFAULT_LIGHT_CONFIG } from './light/config';
import { LightModel, type LightFrame } from './light/model';
import { LightRenderer } from './light/renderer';
import { LightStrength } from './light/strength';
import { Mapper, restPatch } from './mapping/mapper';
import { DEFAULT_TABLE } from './mapping/table';
import { applyOverrides, loadOverrides, saveOverrides, validateOverrides, type TableOverrides } from './mapping/tableOverrides';
import { makeFeatures, restamp, type FrameSpec } from './mapping/testing/features';
import type { HandStatus, MapperOutput, Target } from './mapping/types';
import type { SequencerStatus } from './music/types';
import { makeMusicDebug } from './musicPanel/debugHook';
import { installKeyboard } from './musicPanel/keyboard';
import { controlsForAction, isTextEntry, keyActionAllowed, LeadInput, leadSlotHeight, type KeyAction } from './musicPanel/model';
import { buildPanel } from './musicPanel/panel';
import { SettingsStore } from './settings/store';
import { Ema, RateMeter } from './stats';
import { TuningDrawer } from './tuning/drawer';
import { FrameLoop } from './tracking/frameLoop';
import { HandTracker } from './tracking/tracker';
import type { HandFrame } from './tracking/types';
import { FileVideoSource, SourceError, WebcamSource, type VideoSource } from './tracking/videoSource';
import { installDropZone } from './ui/dropZone';
import { Stage } from './ui/stage';
import { StatusView } from './ui/statusView';
import { initialView, nextView, VIEW_LABELS, VIEW_STORAGE_KEY, VIEWS, type View } from './ui/views';

interface GsStats extends HudStats {
  mirror: boolean;
  frames: number;
}

/** Latest mapper state, for the console. */
interface GsMapping {
  hands: Record<Slot, HandStatus>;
  owned: Target[];
  readout: HandReadout[];
  /** Feature frame the mapper used last (the tracker's, or the scripted override). */
  source: 'tracker' | 'override';
}

/** Inspection hook for the browser console / automated tests. */
interface GsDebug {
  status: AppStatus;
  error: string | null;
  lastFrame: HandFrame | null;
  /** Latest feature frame (plain JSON data), see src/features/types.ts. */
  features: FeatureFrame | null;
  stats: GsStats;
  /** Last finished guided capture (Shift+C), kept in case saving failed. */
  lastCapture: CaptureFile | null;
  mapping: GsMapping | null;
  /** Keyboard override (get / set). */
  override: boolean;
  /** Current view (get / set): 'both' | 'camera' | 'panel'. */
  view: View;
  /** Latest edge-light frame (plain data: every glow with its colour and alpha), see src/light/model.ts. */
  readonly light: LightFrame;
  /** Edge light strength 0..1 (get / set; remembered). */
  lightStrength: number;
  /** Feature panels and tracking stats on the camera view (the I key; get / set). */
  debugPanels: boolean;
  /** Smoothed per-frame cost of the camera view, ms. */
  readonly perf: { lightModelMs: number; lightDrawMs: number; hudDrawMs: number };
  /**
   * While set, the mapper uses this FeatureFrame (re-stamped with the current
   * time on every tick) instead of the tracker's: scripts presence and
   * ownership without a camera. null = back to the tracker.
   */
  setFeatureOverride(frame: FeatureFrame | null): void;
  /** Build a synthetic FeatureFrame, e.g. makeFeatures({ left: { fingers: 'TI' }, right: { fingers: 'IM' } }). */
  makeFeatures(spec?: FrameSpec): FeatureFrame;
  /** Mapping tuning drawer (T): the current overrides of DEFAULT_TABLE's ranges. */
  tuning: GsTuning;
}

interface GsTuning {
  /** Current overrides (plain data, only the changed rows). */
  readonly overrides: TableOverrides;
  /** What "copy values" copies: changed rows with labels, new values and the defaults they replace. */
  readonly json: string;
  /** Copy that JSON to the clipboard (false if the browser refused). */
  copy(): Promise<boolean>;
  /** Replace the overrides (validated and clamped first); {} = all defaults. */
  set(raw: unknown): void;
  /** Drawer open (get / set). */
  open: boolean;
}

declare global {
  interface Window {
    __gs: GsDebug;
  }
}

const config = parseConfig(window.location.search);
const root = document.getElementById('app');
if (!root) throw new Error('#app element missing');

// ---------------------------------------------------------------------------
// Layout: camera pane, panel pane, view switch.

function div(cls: string, text = ''): HTMLDivElement {
  const d = document.createElement('div');
  d.className = cls;
  if (text) d.textContent = text;
  return d;
}

const app = div('gs-app');
const camPane = div('gs-cam-pane');
const panelPane = div('gs-panel-pane');
const viewSwitch = div('gs-viewswitch');
const camTags = div('gs-cam-tags');
const startHint = div('gs-cam-tag', 'SPACE to start');
const overrideTag = div('gs-cam-tag override', 'KEYBOARD OVERRIDE');
overrideTag.hidden = true;
camTags.append(startHint, overrideTag);
app.append(camPane, panelPane, viewSwitch);
root.append(app);

const stage = new Stage(camPane);
camPane.append(camTags);
const hud = new HudRenderer(stage.overlay);
const lightRenderer = new LightRenderer(stage.light);
const statusView = new StatusView(camPane);
const loop = new FrameLoop();
const fpsMeter = new RateMeter();
const inferenceMs = new Ema(0.1);
const extractor = new FeatureExtractor();
const capture = new CaptureController(camPane, {
  speed: config.captureSpeed,
  auto: config.captureAuto,
  onFinished: (file) => (gs.lastCapture = file),
});

// ---------------------------------------------------------------------------
// Engine, mapper, panel.

/** Start state with no hands in frame: kick only, chords resting, lead off. */
const engine = new AudioEngine({ controls: restPatch() });
const lead = new LeadInput();
const mapper = new Mapper();
let override = false;
let featureOverride: FeatureFrame | null = null;
let mapped: MapperOutput | null = null;
/** Phase 2 feature panels and tracking stats (the I key); off by default since phase 5. */
let showDebug = false;

// Edge light: fed every scheduled event with its audio time, drawn from what is sounding.
const lightModel = new LightModel();
engine.onScheduled((r) => lightModel.push(r));
const lightStrength = new LightStrength(safeStorage(), window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false);
// Remembered choices (key, mood, tempo, swing, chord colour, sounds, kit, mixer), shared with /music.html.
// None of them is hand-owned, so loading them does not fight the mapping's start state.
const settings = new SettingsStore(safeStorage(), engine);
settings.load();
window.addEventListener('pagehide', () => settings.flush());
document.addEventListener('visibilitychange', () => {
  if (document.hidden) settings.flush();
});
const perf = { lightModelMs: new Ema(0.05), lightDrawMs: new Ema(0.05), hudDrawMs: new Ema(0.05) };

function safeStorage(): Storage | null {
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

function toggleTransport(): void {
  engine.toggle().catch((err: unknown) => console.error('[main] audio start failed', err));
}

const owned = (): ReadonlySet<Target> => mapped?.owned ?? new Set<Target>();

/** Feature frame -> mapper -> engine. Called per tracked frame and per animation frame. */
function tickMapping(nowMs: number): void {
  const frame = featureOverride ? restamp(featureOverride, nowMs) : gs.features;
  const out = mapper.update({ frame, nowMs, transport: engine.transport, override, controls: engine.controls });
  for (const k of out.cancel) engine.cancelQueued(k);
  for (const q of out.queue) engine.queueAtBar(q.key, q.bar, q.patch);
  // The right hand took the lead while a lead key or the pad was held: let go of them (the hand now decides).
  if (lead.active && (out.owned.has('leadOn') || out.owned.has('leadHeight'))) lead.releaseAll();
  if (out.patch) engine.setControls(out.patch);
  if (out.fill) engine.triggerFill();
  mapped = out;
}

function setOverride(on: boolean): void {
  if (on === override) return;
  override = on;
  tickMapping(performance.now());
}

const panel = buildPanel({
  engine,
  lead,
  toggleTransport,
  toggleOverride: () => setOverride(!override),
  lightStrength: { get: () => lightStrength.value, set: (v) => lightStrength.set(v) },
  resetSettings: () => settings.reset(),
});
panelPane.append(panel.root);

// Keys: music keys unless a guided capture has the keyboard; keys for hand-owned controls are ignored.
function setLeadPatch(p: ReturnType<LeadInput['release']>): void {
  if (p && !owned().has('leadOn')) engine.setControls(p);
}

function onKeyDown(a: KeyAction): void {
  if (!keyActionAllowed(a, owned())) return;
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

installKeyboard(
  window,
  {
    down: onKeyDown,
    up(a) {
      if (a.type === 'lead') setLeadPatch(lead.release(`k${a.slot}`));
    },
    blur() {
      if (lead.active) setLeadPatch(lead.releaseAll());
    },
  },
  { ignore: (e) => capture.active || isOpenKey(e) },
);

// ---------------------------------------------------------------------------
// Views.

let view: View = initialView(window.location.search, safeStorageGet(VIEW_STORAGE_KEY));
const viewButtons = new Map<View, HTMLButtonElement>();
for (const v of VIEWS) {
  const b = document.createElement('button');
  b.type = 'button';
  b.textContent = VIEW_LABELS[v];
  b.title = `${v} view (P cycles)`;
  b.addEventListener('click', () => {
    setView(v);
    b.blur();
  });
  viewButtons.set(v, b);
}
viewSwitch.append(...['camera', 'both', 'panel'].map((v) => viewButtons.get(v as View)!), div('gs-viewswitch-key', 'P'));

// Mapping tuning drawer (T): live overrides of the mapping table's ranges,
// remembered in their own storage entry and applied to the running mapper.
// A column on the right that shrinks the panes, so the camera and HUD stay whole.
const tuning = new TuningDrawer({
  base: DEFAULT_TABLE,
  initial: loadOverrides(safeStorage()),
  onChange(o) {
    mapper.setTable(applyOverrides(DEFAULT_TABLE, o));
    saveOverrides(safeStorage(), o);
  },
});
mapper.setTable(applyOverrides(DEFAULT_TABLE, tuning.current));
root.append(tuning.root);
const tuneButton = document.createElement('button');
tuneButton.type = 'button';
tuneButton.textContent = 'TUNE';
tuneButton.title = 'Mapping tuning: how far each hand movement goes (T)';
tuneButton.className = 'gs-viewswitch-tune';
tuneButton.setAttribute('aria-pressed', 'false');
tuneButton.addEventListener('click', () => {
  tuning.toggle();
  tuneButton.blur();
});
viewSwitch.append(tuneButton, div('gs-viewswitch-key', 'T'));
tuning.onOpenChange((open) => {
  app.classList.toggle('tuning', open);
  tuneButton.classList.toggle('on', open);
  tuneButton.setAttribute('aria-pressed', String(open));
  stage.update();
});

function safeStorageGet(key: string): string | null {
  try {
    return window.localStorage.getItem(key);
  } catch {
    return null;
  }
}

function setView(v: View): void {
  view = v;
  app.dataset.view = v;
  for (const [k, b] of viewButtons) {
    b.classList.toggle('on', k === v);
    b.setAttribute('aria-pressed', String(k === v));
  }
  try {
    window.localStorage.setItem(VIEW_STORAGE_KEY, v);
  } catch {
    // Storage unavailable (private mode): the choice just is not remembered.
  }
  stage.update();
}
setView(view);

window.addEventListener('keydown', (e) => {
  if (isOpenKey(e) && view === 'panel') setView('both'); // the capture overlay lives in the camera view
  if (e.repeat || e.metaKey || e.ctrlKey || e.altKey || e.shiftKey) return;
  if (capture.active || isTextEntry(e.target as HTMLElement | null)) return;
  if (e.code === 'KeyP') {
    e.preventDefault();
    setView(nextView(view));
  } else if (e.code === 'KeyI') {
    showDebug = !showDebug;
  } else if (e.code === 'KeyT') {
    e.preventDefault();
    tuning.toggle();
  }
});

// ---------------------------------------------------------------------------
// Debug hooks.

const gs: GsDebug = {
  status: 'loading-model',
  error: null,
  lastFrame: null,
  features: null,
  stats: { fps: 0, inferenceMs: 0, hands: 0, delegate: '-', source: '-', mirror: false, frames: 0 },
  lastCapture: null,
  mapping: null,
  get override() {
    return override;
  },
  set override(on: boolean) {
    setOverride(Boolean(on));
  },
  get view() {
    return view;
  },
  set view(v: View) {
    if ((VIEWS as readonly string[]).includes(v)) setView(v);
  },
  get light() {
    return lightModel.frame;
  },
  get lightStrength() {
    return lightStrength.value;
  },
  set lightStrength(v: number) {
    lightStrength.set(Number(v));
  },
  get debugPanels() {
    return showDebug;
  },
  set debugPanels(on: boolean) {
    showDebug = Boolean(on);
  },
  get perf() {
    return { lightModelMs: perf.lightModelMs.value, lightDrawMs: perf.lightDrawMs.value, hudDrawMs: perf.hudDrawMs.value };
  },
  setFeatureOverride(frame) {
    featureOverride = frame;
    tickMapping(performance.now());
  },
  makeFeatures: (spec = {}) => makeFeatures({ t: performance.now(), ...spec }),
  tuning: {
    get overrides() {
      return tuning.current;
    },
    get json() {
      return tuning.json;
    },
    copy: () => tuning.copy(),
    set: (raw) => tuning.set(validateOverrides(raw, DEFAULT_TABLE)),
    get open() {
      return tuning.open;
    },
    set open(on: boolean) {
      tuning.setOpen(Boolean(on));
    },
  },
};
window.__gs = gs;
window.__gsMusic = makeMusicDebug(engine, settings);

// ---------------------------------------------------------------------------
// Tracking.

let model: ModelState = { phase: 'loading' };
let source: SourceState = { phase: 'idle' };
let tracker: HandTracker | null = null;
let current: VideoSource | null = null;
let generation = 0;
let warmedUp = false;

function refresh(): void {
  const d = deriveStatus(model, source);
  gs.status = d.status;
  gs.error = d.isError ? d.message : null;
  statusView.show(d.message === null ? null : { text: d.message, isError: d.isError });
  capture.setTrackingRunning(d.status === 'running');
  if (tracker && model.phase === 'ready' && source.phase === 'ready') {
    loop.start(stage.video, onVideoFrame);
  } else {
    loop.stop();
  }
}

function onVideoFrame(): void {
  if (!tracker) return;
  const t0 = performance.now();
  let frame: HandFrame;
  try {
    frame = tracker.detect(stage.video, { mirror: gs.stats.mirror });
  } catch (err) {
    console.error('[main] detection failed', err);
    model = { phase: 'error', during: 'detect', message: String(err) };
    refresh();
    return;
  }
  const t1 = performance.now();
  fpsMeter.tick(t1);
  // The first detection includes one-off GPU warm-up; keep it out of the average.
  if (!warmedUp) warmedUp = true;
  else inferenceMs.push(t1 - t0);
  gs.lastFrame = frame;
  const { videoWidth, videoHeight } = stage.video;
  const aspect = videoHeight > 0 ? videoWidth / videoHeight : 16 / 9;
  gs.features = extractor.update(frame, aspect);
  capture.record(frame, aspect, gs.features);
  Object.assign(gs.stats, {
    fps: fpsMeter.rate(t1),
    inferenceMs: inferenceMs.value,
    hands: frame.hands.length,
    frames: gs.stats.frames + 1,
  });
  tickMapping(performance.now());
}

async function useSource(next: VideoSource): Promise<void> {
  const gen = ++generation;
  loop.stop();
  current?.stop();
  current = next;

  const mirror = resolveMirror(config.mirror, next.defaultMirror);
  stage.setMirrored(mirror);
  gs.lastFrame = null;
  gs.features = null;
  extractor.reset();
  fpsMeter.reset();
  Object.assign(gs.stats, { mirror, source: next.label, fps: 0, hands: 0, frames: 0 });
  source = { phase: 'starting', kind: next.kind, label: next.label };
  refresh();

  try {
    await next.start(stage.video);
  } catch (err) {
    if (gen !== generation) return;
    console.error('[main] source failed', err);
    source =
      err instanceof SourceError
        ? { phase: 'error', code: err.code, message: err.message }
        : { phase: 'error', code: next.kind === 'camera' ? 'camera-busy' : 'file-failed', message: String(err) };
    refresh();
    return;
  }
  if (gen !== generation) return;
  stage.update();
  source = { phase: 'ready', kind: next.kind, label: next.label };
  refresh();
}

// ---------------------------------------------------------------------------
// Animation frame: mapping (decays, stalled tracking), panel, edge light, HUD.

let readouts: HandReadout[] = [];
/** Landmarks older than this are not pinned (the video stalled or ended). */
const PIN_STALE_MS = 250;
const LEFT_ACCENT = cssOklch({ ...DEFAULT_LIGHT_CONFIG.colours.kick, l: 0.68 });
const NEUTRAL_ACCENT = 'oklch(0.92 0.02 220)';

/** The right hand's accent: the sounding chord's colour, light enough for text; neutral while chords rest. */
function rightAccent(frame: LightFrame): string {
  const c = frame.chordColour;
  return c ? cssOklch({ l: Math.max(0.8, c.l), c: Math.min(0.17, c.c), h: c.h }) : NEUTRAL_ACCENT;
}

/** Landmarks per slot (by the feature layer's slots, not the tracker's label); none for scripted hands. */
function slotLandmarks(nowMs: number): Record<Slot, HandFrame['hands'][number]['landmarks'] | null> {
  const out: Record<Slot, HandFrame['hands'][number]['landmarks'] | null> = { left: null, right: null };
  const f = gs.lastFrame;
  if (featureOverride || !f || nowMs - f.timestamp > PIN_STALE_MS) return out;
  const { videoWidth, videoHeight } = stage.video;
  const m = matchSlots(f.hands, gs.features, videoHeight > 0 ? videoWidth / videoHeight : 16 / 9);
  for (const s of SLOTS) {
    const i = m[s];
    out[s] = i === null ? null : (f.hands[i]?.landmarks ?? null);
  }
  return out;
}

function drawCamera(nowMs: number, status: SequencerStatus | null, frame: LightFrame): void {
  const controls = engine.controls;
  const lm = slotLandmarks(nowMs);
  const hands: HudHand[] = SLOTS.map((slot) => ({
    slot,
    landmarks: lm[slot],
    readout: hudReadout(slot, mapped?.hands[slot] ?? null, controls, status, override),
    tags: fingerTags(slot, controls),
  }));
  const t0 = performance.now();
  lightRenderer.draw(frame);
  const t1 = performance.now();
  hud.draw({
    nowMs,
    hands,
    accent: { left: LEFT_ACCENT, right: rightAccent(frame) },
    transport: transportReadout(controls, status, engine.running),
    debug: showDebug ? { frame: gs.lastFrame, stats: gs.stats, features: gs.features } : null,
  });
  perf.lightDrawMs.push(t1 - t0);
  perf.hudDrawMs.push(performance.now() - t1);
}

let lastStatus: SequencerStatus | null = null;

stage.onLayout(({ rect, dpr }) => {
  hud.resize(rect.width, rect.height, dpr);
  lightRenderer.resize(rect.width, rect.height);
  if (view !== 'panel') drawCamera(performance.now(), lastStatus, lightModel.frame);
});

function animate(): void {
  const nowMs = performance.now();
  tickMapping(nowMs);
  settings.tick(nowMs);
  const out = mapped;
  const status = engine.status;
  lastStatus = status;
  const controls = engine.controls;
  // The light model runs in every view (cheap; keeps __gs.light current); it is drawn only where the camera shows.
  const t0 = performance.now();
  const frame = lightModel.update({
    time: engine.soundingTime,
    wallSec: nowMs / 1000,
    position: engine.transport?.position ?? null,
    status,
    controls,
    mix: engine.mix,
    strength: lightStrength.value,
    aspect: lightRenderer.aspect,
    chordPatch: engine.patchSelection.chords,
  });
  perf.lightModelMs.push(performance.now() - t0);
  if (out) {
    readouts = SLOTS.map((s) => formatHandReadout(s, out.hands[s], controls, status));
    gs.mapping = { hands: out.hands, owned: [...out.owned], readout: readouts, source: featureOverride ? 'override' : 'tracker' };
  }
  if (view !== 'camera') {
    panel.update({
      controls,
      status,
      running: engine.running,
      meters: engine.readMeters(),
      mix: engine.mix,
      volume: engine.masterVolume,
      hands: out?.hands,
      owned: out?.owned,
      override,
    });
  }
  if (view !== 'panel') drawCamera(nowMs, status, frame);
  startHint.hidden = engine.running;
  overrideTag.hidden = !override;
  viewSwitch.hidden = capture.active;
  tuning.update({ frame: featureOverride ? restamp(featureOverride, nowMs) : gs.features, controls, hands: out?.hands });
  requestAnimationFrame(animate);
}
requestAnimationFrame(animate);

installDropZone(root, (file) => void useSource(new FileVideoSource(file)));

const base = import.meta.env.BASE_URL;
HandTracker.create({
  wasmBase: `${base}mediapipe/wasm`,
  modelUrl: `${base}mediapipe/models/hand_landmarker.task`,
  numHands: 2,
}).then(
  (t) => {
    tracker = t;
    model = { phase: 'ready' };
    gs.stats.delegate = t.delegate;
    refresh();
  },
  (err: unknown) => {
    console.error('[main] tracker init failed', err);
    model = { phase: 'error', during: 'load', message: err instanceof Error ? err.message : String(err) };
    refresh();
  },
);

void useSource(config.videoUrl ? new FileVideoSource(config.videoUrl) : new WebcamSource());
