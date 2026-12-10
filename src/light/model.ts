// The edge light's model: what is sounding -> one plain LightFrame that
// describes every glow to draw (OVERVIEW section 6). No DOM; the renderer
// (renderer.ts) only draws the frame.
//
//   const model = new LightModel();
//   engine.onScheduled((r) => model.push(r));
//   const frame = model.update({ time: engine.soundingTime, ... });
//
// Inputs are what is HEARD: the events the engine scheduled with their audio
// times, the latency-corrected audio time now, the sounding SequencerStatus,
// the controls (cutoff, send, groove filter, stab/pad act at once), the mixer
// (a muted or solo'd-out layer gives no light) and the light strength.
//
// The four rules:
// 1. Harmony colour: the sounding chord's root sets the colour of both sides
//    and the top; its other notes drift along the rim as soft patches in their
//    own colours (palette in colour.ts). Rest = no chord light.
// 2. Brighter sound = brighter light: chord cutoff -> alpha and reach; voicing
//    height -> lighter tint, glow higher up the sides; mood -> lightness;
//    send -> softer glow with a longer afterglow.
// 3. Per-sound layout: kick red at the bottom, bass a deep shade of its note
//    at the bottom, clap white in the top corners, hats a thin white shimmer
//    along the top, percussion amber sparks on the sides, shaker grain, lead a
//    bright spot on the right edge at the height of its pitch.
// 4. Pumping: envelopes come from the actual hits; each kick ducks the chord,
//    bass and lead light with the audio sidechain's shape; a closing groove
//    filter dims the drum light; a fill is a chase round the rim into the bar
//    line.
//
// The model keeps a little state (sounding notes, a smoothed chord floor, the
// colour crossfade, the fill window, the fade after stop) and is otherwise a
// function of its inputs: update() at the same time gives the same frame.

import { DEFAULT_AUDIO_CONFIG, type MixChannel } from '../audio/config';
import type { ScheduledEventRecord } from '../audio/engine';
import { chordEnvelope, sidechainGainAt } from '../audio/mapping';
import { isAudible, type MixerState } from '../audio/mixer';
import { defaultPatchSelection, findPatch } from '../audio/patches';
import { DEFAULT_MUSIC_CONFIG } from '../music/config';
import type { MusicControls } from '../music/controls';
import { leadNotes } from '../music/lead';
import { asMood, mod12 } from '../music/theory';
import { STEPS_PER_BAR } from '../music/time';
import type { SequencerStatus } from '../music/types';
import { fifthsPosition, mixOklch, noteColour, positionHue, type Oklch } from './colour';
import { DEFAULT_LIGHT_CONFIG, type DrumSource, type LightConfig } from './config';
import { hash01, hitEnv, noteEnv } from './envelope';
import { LightEvents, type HitState } from './events';

// ---------------------------------------------------------------------------
// Frame

export type LightSource = 'chord' | 'patch' | 'bass' | 'kick' | 'clap' | 'hats' | 'perc' | 'lead' | 'fill';
export type Side = 'left' | 'right' | 'top' | 'bottom';

interface GlowBase {
  source: LightSource;
  colour: Oklch;
  /** Peak alpha (at the edge for a band, at the centre for a spot), 0..1. */
  alpha: number;
  /** 0 = the default falloff, 1 = much softer (more of the glow far from its peak). */
  soft: number;
}

/** A glow along a whole side, fading inwards over `depth` (fraction of the picture height). */
export interface BandGlow extends GlowBase {
  kind: 'band';
  side: Side;
  depth: number;
}

/** An elliptical glow: centre x (0..1 of width), y (0..1 of height); radii as fractions of the height. */
export interface SpotGlow extends GlowBase {
  kind: 'spot';
  x: number;
  y: number;
  rx: number;
  ry: number;
}

export type Glow = BandGlow | SpotGlow;

export type LevelKey = 'kick' | 'clap' | 'hats' | 'perc' | 'shaker' | 'bass' | 'chords' | 'lead';

export interface LightFrame {
  /** Audio time the frame shows (s); null while stopped. */
  time: number | null;
  /** Light strength used, 0..1. */
  strength: number;
  /** Per sound: envelope level 0..1 after the mixer, groove filter and ducking, before the strength. */
  levels: Record<LevelKey, number>;
  /** Root colour of the sounding chord (null while resting or stopped). The HUD's right-hand accent. */
  chordColour: Oklch | null;
  /** Chord light multiplier from the kick's duck now (1 = not ducked). */
  duck: number;
  /** Fill chase progress 0..1 (1 at the bar line), null when no chase. */
  fill: { progress: number } | null;
  /** Shaker grain over the glow: alpha and a per-hit seed for the grain's offset. */
  grain: { alpha: number; seed: number };
  /** Everything to draw, additively, in order. */
  glows: Glow[];
}

export interface LightInput {
  /** Latency-corrected audio time sounding now (AudioEngine.soundingTime); null = stopped. */
  time: number | null;
  /** Wall clock, s (performance.now() / 1000): patch drift and the fade after stop. */
  wallSec: number;
  /** Fractional absolute 16th step sounding now (AudioEngine.transport.position); null = stopped. */
  position: number | null;
  /** The sounding status (AudioEngine.status). */
  status: SequencerStatus | null;
  controls: Readonly<MusicControls>;
  mix: Readonly<MixerState>;
  /** Light strength 0..1: scales the pulsing (0 = steady harmony colour only). */
  strength: number;
  /** Picture width / height (rim geometry). Default 16 / 9. */
  aspect?: number;
  /** Chord patch id (its envelope shapes the chord light). Default: the default patch. */
  chordPatch?: string;
}

export function emptyLevels(): Record<LevelKey, number> {
  return { kick: 0, clap: 0, hats: 0, perc: 0, shaker: 0, bass: 0, chords: 0, lead: 0 };
}

export function emptyFrame(strength = 1): LightFrame {
  return { time: null, strength, levels: emptyLevels(), chordColour: null, duck: 1, fill: null, grain: { alpha: 0, seed: 0 }, glows: [] };
}

// ---------------------------------------------------------------------------
// Geometry helpers (pure)

const clamp01 = (x: number): number => (x <= 0 ? 0 : x >= 1 ? 1 : Number.isFinite(x) ? x : 0);
const lerp = (a: number, b: number, t: number): number => a + (b - a) * t;

/** Bottom of the rim the chord patches drift along (the bottom edge is left to the kick and bass). */
const RIM_LOW = 0.85;

/** A point on the left / top / right rim for u in 0..1 (wraps): up the left side, across the top, down the right. */
export function rimPoint(u: number, aspect: number): { x: number; y: number } {
  const len = 2 * RIM_LOW + aspect;
  const s = (((u % 1) + 1) % 1) * len;
  if (s < RIM_LOW) return { x: 0, y: RIM_LOW - s };
  if (s < RIM_LOW + aspect) return { x: (s - RIM_LOW) / aspect, y: 0 };
  return { x: 1, y: s - RIM_LOW - aspect };
}

/**
 * A point `d` (picture heights) from the bottom centre along the whole frame,
 * going left (dir -1) or right (+1): along the bottom, up the side, across the
 * top. d = aspect + 1 is the top centre, where both directions meet.
 */
export function chasePoint(d: number, dir: -1 | 1, aspect: number): { x: number; y: number } {
  const half = aspect / 2;
  const dd = Math.min(Math.max(0, d), aspect + 1);
  let x: number;
  let y: number;
  if (dd <= half) {
    x = 0.5 - dd / aspect;
    y = 1;
  } else if (dd <= half + 1) {
    x = 0;
    y = 1 - (dd - half);
  } else {
    x = (dd - half - 1) / aspect;
    y = 0;
  }
  return dir < 0 ? { x, y } : { x: 1 - x, y };
}

/** Area-weighted integral of each gradient shape's alpha profile (stops 1 -> 0.4 at 0.35 -> 0). */
const BAND_FILL = 0.375;
const SPOT_FILL = 0.221;

/**
 * About how much of the picture a glow lights, as a fraction of the picture
 * area at alpha 1 (alpha x area x the gradient's average, clipped to the
 * picture). Used by the flash-safety tests and handy in the console.
 */
export function glowCoverage(g: Glow, aspect: number): number {
  const softBoost = 1 + 0.6 * g.soft;
  if (g.kind === 'band') {
    const depth = Math.min(1, g.depth);
    const frac = g.side === 'top' || g.side === 'bottom' ? depth : Math.min(1, depth / aspect);
    return g.alpha * frac * BAND_FILL * softBoost;
  }
  // Clip the ellipse's bounding box to the picture (in picture-height units).
  const cx = g.x * aspect;
  const inX = Math.max(0, Math.min(aspect, cx + g.rx) - Math.max(0, cx - g.rx)) / (2 * g.rx || 1);
  const inY = Math.max(0, Math.min(1, g.y + g.ry) - Math.max(0, g.y - g.ry)) / (2 * g.ry || 1);
  return (g.alpha * Math.PI * g.rx * g.ry * SPOT_FILL * inX * inY * softBoost) / aspect;
}

export function frameCoverage(f: LightFrame, aspect: number, sources?: readonly LightSource[]): number {
  let sum = 0;
  for (const g of f.glows) if (!sources || sources.includes(g.source)) sum += glowCoverage(g, aspect);
  return sum;
}

/** Lowest y (top-most point) a glow reaches. */
export function glowTop(g: Glow): number {
  if (g.kind === 'band') return g.side === 'bottom' ? 1 - g.depth : g.side === 'top' ? 0 : 0;
  return g.y - g.ry;
}

// ---------------------------------------------------------------------------
// Model

interface FillWindow {
  /** Absolute steps: the chase runs from start to end (a bar line). */
  start: number;
  end: number;
}

interface ChordMemory {
  root: number;
  pcs: readonly number[];
  key: number;
  mood: number;
}

const CHANNEL_OF: Record<LevelKey, MixChannel> = {
  kick: 'kick',
  clap: 'clap',
  hats: 'hats',
  perc: 'perc',
  shaker: 'shaker',
  bass: 'bass',
  chords: 'chords',
  lead: 'lead',
};

export class LightModel {
  readonly events: LightEvents;
  private lastTime: number | null = null;
  private floor = 0;
  /** Colour shown now (crossfading), the target, and when the change started. */
  private shown: Oklch | null = null;
  private from: Oklch | null = null;
  private target: Oklch | null = null;
  private changeAt = 0;
  private chord: ChordMemory | null = null;
  private fill: FillWindow | null = null;
  private lastFillStep: number | null = null;
  private stoppedAt: number | null = null;
  private frozen: LightFrame | null = null;
  private last: LightFrame = emptyFrame();

  constructor(readonly config: LightConfig = DEFAULT_LIGHT_CONFIG) {
    this.events = new LightEvents(config.perc.maxSparks);
  }

  /** Feed one scheduled event (subscribe this to AudioEngine.onScheduled). */
  push(r: ScheduledEventRecord): void {
    this.events.push(r);
  }

  /** The latest frame. */
  get frame(): LightFrame {
    return this.last;
  }

  update(input: LightInput): LightFrame {
    const strength = clamp01(input.strength);
    if (input.time === null) {
      this.last = this.stopped(input.wallSec, strength);
      return this.last;
    }
    this.stoppedAt = null;
    this.frozen = null;
    this.last = this.running(input, input.time, strength);
    return this.last;
  }

  // -------------------------------------------------------------------------

  private stopped(wallSec: number, strength: number): LightFrame {
    if (this.stoppedAt === null) {
      this.stoppedAt = wallSec;
      this.frozen = this.last.time !== null ? this.last : null;
      this.events.clear();
      this.fill = null;
      this.lastFillStep = null;
      this.floor = 0;
      this.lastTime = null;
      this.chord = null;
      this.shown = this.from = this.target = null;
    }
    const f = this.frozen;
    const fade = Math.exp(-(wallSec - this.stoppedAt) / this.config.stopFadeSec);
    if (!f || fade < 0.01) return emptyFrame(strength);
    return {
      ...emptyFrame(strength),
      levels: f.levels,
      grain: { alpha: f.grain.alpha * fade, seed: f.grain.seed },
      glows: f.glows.map((g) => ({ ...g, alpha: g.alpha * fade })),
    };
  }

  private running(input: LightInput, time: number, s: number): LightFrame {
    const cfg = this.config;
    const ev = this.events;
    ev.advance(time);
    const dt = this.lastTime === null ? 0 : Math.min(0.25, Math.max(0, time - this.lastTime));
    this.lastTime = time;
    const aspect = input.aspect && input.aspect > 0 ? input.aspect : 16 / 9;
    const c = input.controls;
    const st = input.status;
    const audible = (k: LevelKey): boolean => isAudible(input.mix as MixerState, CHANNEL_OF[k]);
    const levels = emptyLevels();
    const glows: Glow[] = [];

    // --- groove filter (drums and bass) ---
    const gf = cfg.grooveFilter;
    const g = Number.isFinite(c.grooveFilter) ? c.grooveFilter : 0;
    const lp = g < -gf.deadZone ? (-g - gf.deadZone) / (1 - gf.deadZone) : 0;
    const hp = g > gf.deadZone ? (g - gf.deadZone) / (1 - gf.deadZone) : 0;
    const dim = (src: DrumSource): number => clamp01(1 - lp * gf.lpDim[src] - hp * gf.hpDim[src]);
    const reach = 1 - hp * gf.hpThin;
    const drumSoft = lp * gf.lpSoft;

    // --- sidechain duck (follows the audio duck, which every kick makes, even a muted one) ---
    const kick = ev.drums.kick;
    const sc = DEFAULT_AUDIO_CONFIG.sidechain;
    const duckOf = (target: 'chords' | 'bass' | 'lead'): number => {
      if (!kick) return 1;
      const gain = sidechainGainAt(time - kick.at, kick.velocity, sc.depthDb[target], sc);
      return 1 - s * cfg.duck[target] * (1 - gain);
    };

    // --- harmony ---
    const key = st ? st.key : c.key;
    const mood = st ? st.mood : asMood(c.mood);
    const sounding = st?.chord ?? null;
    if (sounding) this.chord = { root: sounding.root, pcs: sounding.pcs, key, mood };
    const lift = voicingLift(st?.voicing ?? []);
    const cc = cfg.chord;
    this.floor += ((sounding && audible('chords') ? 1 : 0) - this.floor) * (dt > 0 ? 1 - Math.exp(-dt / cc.floorTauSec) : sounding ? 1 : 0);
    const mem = this.chord;
    let chordColour: Oklch | null = null;
    if (mem) {
      const target = noteColour(mem.root, mem.key, mem.mood, lift, cfg.palette);
      if (!this.target || !sameHue(this.target, target)) {
        this.from = this.shown ?? target;
        this.changeAt = time;
      }
      this.target = target;
      const k = cc.crossfadeSec > 0 ? clamp01((time - this.changeAt) / cc.crossfadeSec) : 1;
      this.shown = this.from ? mixOklch(this.from, target, k) : target;
      if (sounding) chordColour = this.shown;
    }

    const patch = findPatch('chords', input.chordPatch ?? defaultPatchSelection().chords);
    const env = chordEnvelope(c.stabPad, patch);
    const send = clamp01(c.send);
    const chordEnv = {
      attackSec: env.attackTauSec,
      decaySec: env.decayTauSec,
      sustain: env.sustain,
      releaseSec: Math.max(cc.minReleaseSec, env.releaseTauSec) + send * cc.sendAfterglowSec,
    };
    let notes = 0;
    for (const n of ev.chordNotes) notes = Math.max(notes, n.velocity * noteEnv(time, n.at, n.end, chordEnv));
    const chordDuck = duckOf('chords');
    if (audible('chords') && this.shown && mem) {
      const level = Math.min(1, cc.floor * this.floor + cc.pulse * notes * s) * chordDuck;
      levels.chords = Math.min(1, cc.floor * this.floor + cc.pulse * notes) * chordDuck;
      const cut = clamp01(c.chordCutoff);
      const alpha = cc.alpha * lerp(cc.cutoffAlphaMin, 1, cut) * level;
      const depth = lerp(cc.depthMin, cc.depthMax, cut);
      const soft = send * cc.sendSoft;
      const y = lerp(cc.sideYLow, cc.sideYHigh, lift);
      if (alpha > 0.002) {
        const colour = this.shown;
        glows.push({ kind: 'spot', source: 'chord', colour, alpha, soft, x: 0, y, rx: depth, ry: cc.sideHalfHeight });
        glows.push({ kind: 'spot', source: 'chord', colour, alpha, soft, x: 1, y, rx: depth, ry: cc.sideHalfHeight });
        glows.push({ kind: 'band', source: 'chord', colour, alpha: alpha * cc.topAlphaScale, soft, side: 'top', depth: depth * cc.topDepthScale });
        // The other chord notes: soft patches drifting slowly along the rim, root-first weights.
        const others = mem.pcs.length - 1;
        const radius = cc.patchRadius * (0.8 + 0.4 * cut);
        for (let i = 1; i <= others; i++) {
          const w = cc.patchWeights[i] ?? cc.patchWeights[cc.patchWeights.length - 1] ?? 0.25;
          const a = (alpha / cc.alpha) * cc.patchAlpha * w;
          if (a < 0.002) continue;
          const base = (i - 0.5) / others;
          const p = rimPoint(base + cc.patchDrift * input.wallSec * (i % 2 ? 1 : -1), aspect);
          glows.push({
            kind: 'spot',
            source: 'patch',
            colour: noteColour(mem.pcs[i] as number, mem.key, mem.mood, lift, cfg.palette),
            alpha: a,
            soft,
            x: p.x,
            y: p.y,
            rx: radius,
            ry: radius,
          });
        }
      }
    }

    // --- bass: a deep shade of its own note, bottom edge, ducked by the kick ---
    const bass = ev.bass;
    if (bass && audible('bass')) {
      const b = cfg.bass;
      const lvl = bass.velocity * noteEnv(time, bass.at, bass.end, { attackSec: b.attackSec, decaySec: b.decaySec, sustain: b.sustain, releaseSec: b.releaseSec }) * duckOf('bass') * dim('bass');
      levels.bass = lvl;
      const alpha = b.alpha * lvl * s;
      if (alpha > 0.002) {
        const colour: Oklch = { l: b.lightness, c: b.chroma, h: positionHue(fifthsPosition(mod12(bass.note), key), cfg.palette) };
        glows.push({ kind: 'band', source: 'bass', colour, alpha, soft: drumSoft, side: 'bottom', depth: b.depth * reach });
      }
    }

    // --- kick: red from the bottom edge and the bottom corners ---
    if (kick && audible('kick')) {
      const k = cfg.kick;
      const lvl = kick.velocity * hitEnv(time, kick.at, k.attackSec, k.decaySec) * dim('kick');
      levels.kick = lvl;
      const alpha = lvl * s;
      if (alpha * k.alpha > 0.002) {
        const colour = cfg.colours.kick;
        const depth = Math.min(1 - k.maxTop, k.depth * reach);
        const r = Math.min(1 - k.maxTop, k.cornerRadius * reach);
        glows.push({ kind: 'band', source: 'kick', colour, alpha: k.alpha * alpha, soft: drumSoft, side: 'bottom', depth });
        glows.push({ kind: 'spot', source: 'kick', colour, alpha: k.cornerAlpha * alpha, soft: drumSoft, x: 0, y: 1, rx: r, ry: r });
        glows.push({ kind: 'spot', source: 'kick', colour, alpha: k.cornerAlpha * alpha, soft: drumSoft, x: 1, y: 1, rx: r, ry: r });
      }
    }

    // --- clap: white in the top corners ---
    const clap = ev.drums.clap;
    if (clap && audible('clap')) {
      const k = cfg.clap;
      const lvl = clap.velocity * hitEnv(time, clap.at, k.attackSec, k.decaySec) * dim('clap');
      levels.clap = lvl;
      const alpha = k.alpha * lvl * s;
      if (alpha > 0.002) {
        const r = k.radius * reach;
        glows.push({ kind: 'spot', source: 'clap', colour: cfg.colours.noise, alpha, soft: drumSoft, x: 0, y: 0, rx: r, ry: r });
        glows.push({ kind: 'spot', source: 'clap', colour: cfg.colours.noise, alpha, soft: drumSoft, x: 1, y: 0, rx: r, ry: r });
      }
    }

    // --- hats: a thin white shimmer along the top (capped low: ~8 hits a second) ---
    if (audible('hats')) {
      const h = cfg.hats;
      const closed = ev.drums.hatClosed;
      const open = ev.drums.hatOpen;
      const lc = closed ? h.closedAlpha * closed.velocity * hitEnv(time, closed.at, 0.002, h.closedDecaySec) : 0;
      const lo = open ? h.openAlpha * open.velocity * openHatEnv(time, open, h) : 0;
      const lvl = Math.min(h.alphaMax, Math.max(lc, lo)) * dim('hats');
      levels.hats = lvl / h.alphaMax;
      const alpha = lvl * s;
      if (alpha > 0.002) glows.push({ kind: 'band', source: 'hats', colour: cfg.colours.noise, alpha, soft: drumSoft, side: 'top', depth: h.depth * reach });
    }

    // --- percussion: small amber sparks on the sides, height by the sound, placed per hit ---
    if (audible('perc')) {
      const p = cfg.perc;
      let maxLvl = 0;
      for (const hit of ev.perc) {
        const lvl = hit.velocity * hitEnv(time, hit.at, 0.002, p.decaySec) * dim('perc');
        maxLvl = Math.max(maxLvl, lvl);
        const alpha = p.alpha * lvl * s;
        if (alpha < 0.004) continue;
        const left = hash01(hit.step, hit.sound + 1) < 0.5;
        const y = (p.soundY[Math.min(2, Math.max(0, hit.sound)) as 0 | 1 | 2] ?? 0.5) + p.jitter * (2 * hash01(hit.step, 7) - 1);
        const r = p.radius * (0.7 + 0.3 * reach);
        glows.push({ kind: 'spot', source: 'perc', colour: cfg.colours.perc, alpha, soft: drumSoft, x: left ? 0 : 1, y, rx: r, ry: r });
      }
      levels.perc = maxLvl;
    }

    // --- shaker: fine grain in the glow ---
    let grain = { alpha: 0, seed: 0 };
    const shaker = ev.drums.shaker;
    if (shaker && audible('shaker')) {
      const lvl = shaker.velocity * hitEnv(time, shaker.at, 0.002, cfg.shaker.decaySec) * dim('shaker');
      levels.shaker = lvl;
      grain = { alpha: cfg.shaker.alpha * lvl * s, seed: shaker.step };
    }

    // --- lead: one bright spot on the right edge, height = pitch, follows glides ---
    const lead = ev.lead;
    if (lead && audible('lead')) {
      const l = cfg.lead;
      const lvl = lead.velocity * noteEnv(time, lead.at, lead.end, { attackSec: l.attackSec, decaySec: 1, sustain: 1, releaseSec: l.releaseSec }) * duckOf('lead');
      levels.lead = lvl;
      const alpha = l.alpha * lvl;
      if (alpha > 0.002) {
        const pitch = lead.glideFrom === null ? lead.note : lead.note + (lead.glideFrom - lead.note) * Math.exp(-Math.max(0, time - lead.noteAt) / l.glideSec);
        const colour: Oklch = { l: l.lightness, c: l.chroma, h: positionHue(fifthsPosition(mod12(lead.note), key), cfg.palette) };
        glows.push({ kind: 'spot', source: 'lead', colour, alpha, soft: 0, x: 1, y: leadY(pitch, key, mood, cfg), rx: l.radius, ry: l.radius });
      }
    }

    // --- fill: a chase round the frame that arrives at the bar line ---
    const fill = this.fillChase(input, s, aspect, chordColour, glows);

    return { time, strength: s, levels, chordColour, duck: chordDuck, fill, grain, glows };
  }

  /** Track the fill window and draw the chase. */
  private fillChase(input: LightInput, s: number, aspect: number, chordColour: Oklch | null, glows: Glow[]): { progress: number } | null {
    const cfg = this.config.fill;
    const st = input.status;
    const pos = input.position;
    const minSteps = DEFAULT_MUSIC_CONFIG.fill.minSteps;
    // A manual fill (status) or the automatic phrase-end variation (fill-flagged hits).
    if (st?.fillActive && (!this.fill || st.step >= this.fill.end)) {
      let end = barEnd(st.step);
      if (end - st.step < minSteps) end += STEPS_PER_BAR;
      this.fill = { start: st.step, end };
    }
    const fs = this.events.lastFillStep;
    if (fs !== null && fs !== this.lastFillStep) {
      this.lastFillStep = fs;
      const end = barEnd(fs);
      if ((!this.fill || fs >= this.fill.end) && end - fs >= minSteps) this.fill = { start: fs, end };
    }
    const w = this.fill;
    if (!w || pos === null) return null;
    const progress = clamp01((pos - w.start) / (w.end - w.start));
    const secPast = ((pos - w.end) * 60) / (4 * Math.max(1, input.controls.bpm));
    const fade = secPast > 0 ? Math.exp(-secPast / cfg.fadeSec) : 1;
    if (fade < 0.02) {
      this.fill = null;
      return null;
    }
    const alpha = cfg.alpha * s * fade * Math.min(1, progress / 0.08);
    if (alpha > 0.003) {
      const half = aspect + 1;
      const d = Math.pow(progress, cfg.ease) * half;
      const colour: Oklch = { l: cfg.lightness, c: chordColour ? cfg.chroma : 0.01, h: chordColour ? chordColour.h : 90 };
      for (const dir of [-1, 1] as const) {
        for (let k = 0; k <= cfg.tail; k++) {
          const dk = d - k * cfg.spacing;
          if (dk < 0) break;
          const p = chasePoint(dk, dir, aspect);
          const a = alpha * (1 - k / (cfg.tail + 1));
          glows.push({ kind: 'spot', source: 'fill', colour, alpha: a, soft: 0, x: p.x, y: p.y, rx: cfg.radius, ry: cfg.radius });
        }
      }
    }
    return { progress };
  }
}

function barEnd(step: number): number {
  return (Math.floor(step / STEPS_PER_BAR) + 1) * STEPS_PER_BAR;
}

function sameHue(a: Oklch, b: Oklch): boolean {
  return Math.abs(a.h - b.h) < 0.5;
}

function openHatEnv(t: number, open: HitState, h: LightConfig['hats']): number {
  return hitEnv(t, open.at, 0.002, Math.max(h.openMinDecaySec, open.durationSec * h.openDecayShare));
}

/** Voicing height 0..1 from the voicing's mean pitch over the voicing range (config.voicing.centreLow..centreHigh). */
export function voicingLift(voicing: readonly number[]): number {
  if (voicing.length === 0) return 0.5;
  let sum = 0;
  for (const n of voicing) sum += n;
  const v = DEFAULT_MUSIC_CONFIG.voicing;
  return clamp01((sum / voicing.length - v.centreLow) / (v.centreHigh - v.centreLow));
}

/** Height of the lead spot for a (possibly gliding, fractional) MIDI pitch: lowest lead note at yLow, highest at yHigh. */
export function leadY(pitch: number, key: number, mood: number, cfg: LightConfig = DEFAULT_LIGHT_CONFIG): number {
  const notes = leadNotes(key, asMood(mood));
  const lo = notes[0] ?? DEFAULT_MUSIC_CONFIG.lead.lowNote;
  const hi = notes[notes.length - 1] ?? DEFAULT_MUSIC_CONFIG.lead.highNote;
  const t = hi > lo ? clamp01((pitch - lo) / (hi - lo)) : 0.5;
  return lerp(cfg.lead.yLow, cfg.lead.yHigh, t);
}
