// The mapper: hand features in, control changes out. Interprets the mapping
// table (table.ts) row by row and runs the per-hand presence state machine
// (OVERVIEW section 5) and the ownership / keyboard override rules (section 8).
//
// Pure and deterministic: no DOM, no Web Audio, no clocks. Time comes in as
// MapperInput.nowMs and the transport position; everything goes out as plain
// data (MapperOutput) that the app applies to the AudioEngine:
//
//   const out = mapper.update({ frame, nowMs, transport, override, controls: engine.controls });
//   for (const k of out.cancel) engine.cancelQueued(k);
//   for (const q of out.queue) engine.queueAtBar(q.key, q.bar, q.patch);
//   if (out.patch) engine.setControls(out.patch);
//   if (out.fill) engine.triggerFill();
//
// Call it for every feature frame and on every animation frame (decays
// progress and stalled tracking is noticed without new frames). Writes are
// diffed against `controls`, so repeated calls with the same input write nothing.
//
// Per hand: absent -> active (hand present) -> decaying (hand lost, frame
// slot empty, or no frame for presence.staleMs) -> absent (decay over: rest
// values written). A hand that returns during its decay cancels it and takes
// over at once.
//
// Decay with the transport running (bar mode): the target bar line is the next
// one at least presence.minSteps steps after the first step the scheduler can
// still change; the hand's `atBar` rest values are queued for that bar's first
// step (so nothing sounds late), the `sweep` controls glide from their value at
// the loss to their sweep targets by the bar line (by sounding position), and
// the decay ends tailSteps after it. Transport stopped (time mode): the same
// over presence.stoppedDecayBars bars of the current tempo, all written
// directly. A decay re-plans if the transport starts or stops during it.

import type { ControlsPatch } from '../audio/controls';
import type { MusicControls } from '../music/controls';
import { SLOTS, type HandFeatures, type Slot } from '../features/types';
import { DEFAULT_MAPPING_CONFIG, type MappingConfig } from './config';
import { applyDeadband, evalRange, zoneIndex, zoneValue } from './curves';
import { BOOL_FEATURES, NUM_FEATURES } from './features';
import { DEFAULT_TABLE, ownedTargets, type MappingRow, type MappingTable } from './table';
import { diffPatch, mergePatches, patchFromValues, readTarget } from './targets';
import type { BarPatch, HandState, HandStatus, MapperInput, MapperOutput, NumberTarget, Target, TargetValues } from './types';

const STEPS_PER_BAR = 16;

export interface MapperOptions {
  table?: MappingTable;
  config?: MappingConfig;
}

interface Decay {
  mode: 'bar' | 'time';
  /** Sounding position (steps, bar mode) or ms (time mode) at the start. */
  start: number;
  /** The bar line (steps) or start + bar time (ms): where the atBar values take effect. */
  sweepEnd: number;
  /**
   * Where the sweep reaches its targets. Bar mode: the bar line minus the
   * scheduler's lead over the sounding position, so the sweep is complete
   * when the engine takes over the atBar values (the scheduler stops it
   * there, see progress()). Time mode: sweepEnd.
   */
  sweepTo: number;
  /** Where the decay ends (sweepEnd plus the tail). */
  end: number;
  /** The bar line's bar number (bar mode). */
  bar: number | null;
  /** Values of the swept controls when the sweep started. */
  from: { [K in NumberTarget]?: number };
  /** A bar patch was handed to the engine. */
  queued: boolean;
}

interface HandRuntime {
  state: HandState;
  /** Per row: last deadband output or zone index (cleared on activation). */
  memory: Map<MappingRow, number>;
  decay: Decay | null;
  /** Newest flick timestamp already consumed (fires once per event). */
  lastFlickTs: number;
}

const clamp01 = (v: number): number => Math.min(1, Math.max(0, v));

function newRuntime(): HandRuntime {
  return { state: 'absent', memory: new Map(), decay: null, lastFlickTs: -Infinity };
}

export class Mapper {
  private rows: MappingTable;
  readonly config: MappingConfig;
  private owned: Record<Slot, ReadonlySet<Target>>;
  private hands: Record<Slot, HandRuntime> = { left: newRuntime(), right: newRuntime() };
  private override = false;
  /** Times of the current update (for status). */
  private now = { position: 0, ms: 0 };

  constructor(opts: MapperOptions = {}) {
    this.rows = opts.table ?? DEFAULT_TABLE;
    this.config = opts.config ?? DEFAULT_MAPPING_CONFIG;
    this.owned = { left: ownedTargets('left', this.rows), right: ownedTargets('right', this.rows) };
  }

  /** The table the mapper reads (see setTable). */
  get table(): MappingTable {
    return this.rows;
  }

  /**
   * Swap the table while running (the tuning drawer's overrides). The new
   * table must have the same rows in the same order (kind, hand, target and
   * feature per index): only curves and conditions may differ. Everything else
   * carries over: hand states, decays, flick bookkeeping, and each row's
   * deadband / zone memory (moved to the new row at the same index), so the
   * next update moves a control only as far as the new range implies.
   */
  setTable(table: MappingTable): void {
    const old = this.rows;
    if (table === old) return;
    if (table.length !== old.length) throw new Error(`Mapper.setTable: ${table.length} rows, expected ${old.length}`);
    table.forEach((r, i) => {
      const o = old[i] as MappingRow;
      const feat = (x: MappingRow): string => ('feature' in x ? x.feature : x.event);
      if (r.kind !== o.kind || r.hand !== o.hand || r.target !== o.target || feat(r) !== feat(o)) {
        throw new Error(`Mapper.setTable: row ${i} is ${r.hand} ${r.kind} ${feat(r)} -> ${r.target}, expected ${o.hand} ${o.kind} ${feat(o)} -> ${o.target}`);
      }
    });
    const index = new Map<MappingRow, number>(old.map((r, i) => [r, i]));
    for (const s of SLOTS) {
      const memory = new Map<MappingRow, number>();
      for (const [row, v] of this.hands[s].memory) {
        const i = index.get(row);
        const next = i === undefined ? undefined : table[i];
        if (next) memory.set(next, v);
      }
      this.hands[s].memory = memory;
    }
    this.rows = table;
    this.owned = { left: ownedTargets('left', table), right: ownedTargets('right', table) };
  }

  /** Back to the start: both hands absent, override off. */
  reset(): void {
    this.hands = { left: newRuntime(), right: newRuntime() };
    this.override = false;
  }

  /** Targets a hand owns while it is in frame (from the table). */
  ownedBy(slot: Slot): ReadonlySet<Target> {
    return this.owned[slot];
  }

  update(input: MapperInput): MapperOutput {
    const cfg = this.config;
    const c = input.controls;
    this.now = { position: input.transport?.position ?? 0, ms: input.nowMs };
    let patch: ControlsPatch | null = null;
    const add = (values: TargetValues): void => {
      patch = mergePatches(patch, diffPatch(c, values));
    };
    const queue: BarPatch[] = [];
    const cancel: Slot[] = [];
    let fill = false;

    if (input.override !== this.override) {
      if (input.override) {
        // Keep every value as it is; only release what a hand was holding and drop pending decays.
        const release: TargetValues = {};
        for (const [t, v] of Object.entries(cfg.releaseOnOverride) as Array<[keyof TargetValues, number | boolean]>) {
          if (SLOTS.some((s) => this.hands[s].state !== 'absent' && this.owned[s].has(t))) (release as Record<string, number | boolean>)[t] = v;
        }
        add(release);
        for (const s of SLOTS) {
          const rt = this.hands[s];
          if (rt.decay?.queued) cancel.push(s);
          rt.decay = null;
        }
      } else {
        for (const s of SLOTS) if (this.hands[s].state === 'active') this.hands[s].memory.clear();
      }
      this.override = input.override;
    }

    const frame = input.frame;
    const fresh = frame !== null && input.nowMs - frame.timestamp <= cfg.presence.staleMs;

    for (const slot of SLOTS) {
      const rt = this.hands[slot];
      const h = fresh ? frame.hands[slot] : null;
      const present = !!h && h.present;
      let flicked = false;
      if (fresh) {
        for (const e of frame.flicks) {
          if (e.slot !== slot || e.timestamp <= rt.lastFlickTs) continue;
          rt.lastFlickTs = e.timestamp;
          flicked = true;
        }
      }

      if (this.override) {
        rt.state = present ? 'active' : 'absent';
        rt.decay = null;
        continue;
      }

      if (rt.state === 'absent' && present) this.activate(rt);
      else if (rt.state === 'active' && !present) {
        rt.state = 'decaying';
        add(cfg.decay[slot].immediate);
        rt.decay = this.plan(slot, input);
        if (rt.decay.mode === 'bar') queue.push(this.barPatch(slot, rt.decay));
      } else if (rt.state === 'decaying' && present) {
        if (rt.decay?.queued) cancel.push(slot);
        rt.decay = null;
        this.activate(rt);
      }

      if (rt.state === 'active' && h) {
        add(this.evaluate(slot, h, rt));
        if (flicked && this.table.some((r) => r.hand === slot && r.kind === 'event' && r.event === 'flick')) fill = true;
      } else if (rt.state === 'decaying') {
        this.progress(slot, rt, input, add, queue, cancel);
      }
    }

    const hands = { left: this.status('left'), right: this.status('right') };
    const owned = new Set<Target>();
    for (const s of SLOTS) if (hands[s].owned) for (const t of this.owned[s]) owned.add(t);
    return { patch, fill, queue, cancel, hands, owned };
  }

  // ------------------------------------------------------------------

  private activate(rt: HandRuntime): void {
    rt.state = 'active';
    rt.memory.clear();
  }

  /** The table's values for a hand in frame. */
  private evaluate(slot: Slot, h: HandFeatures, rt: HandRuntime): TargetValues {
    const values: Record<string, number | boolean> = {};
    for (const row of this.table) {
      if (row.hand !== slot || row.kind === 'event') continue;
      if (row.onlyWhile && BOOL_FEATURES[row.onlyWhile.feature](h) !== row.onlyWhile.is) {
        rt.memory.delete(row);
        continue;
      }
      switch (row.kind) {
        case 'switch':
          values[row.target] = BOOL_FEATURES[row.feature](h);
          break;
        case 'direct':
          values[row.target] = NUM_FEATURES[row.feature](h);
          break;
        case 'range': {
          const v = applyDeadband(row.curve, evalRange(row.curve, NUM_FEATURES[row.feature](h)), rt.memory.get(row) ?? null);
          rt.memory.set(row, v);
          values[row.target] = v;
          break;
        }
        case 'zones': {
          const i = zoneIndex(row.curve, NUM_FEATURES[row.feature](h), rt.memory.get(row) ?? null);
          rt.memory.set(row, i);
          values[row.target] = zoneValue(row.curve, i);
          break;
        }
      }
    }
    return values as TargetValues;
  }

  /** A decay plan from now, sweeping from the current control values. */
  private plan(slot: Slot, input: MapperInput): Decay {
    const d = this.config.decay[slot];
    const from: Decay['from'] = {};
    for (const t of Object.keys(d.sweep) as NumberTarget[]) from[t] = readTarget(input.controls, t) as number;
    const t = input.transport;
    if (t) {
      const first = Math.max(0, Math.ceil(t.scheduledStep));
      let line = Math.ceil(first / STEPS_PER_BAR) * STEPS_PER_BAR;
      if (line - first < this.config.presence.minSteps) line += STEPS_PER_BAR;
      const start = Math.min(t.position, line);
      // Whole steps: the scheduler runs in steps, so it hands over somewhere within the last one.
      const lead = Math.ceil(Math.max(0, t.scheduledStep - t.position));
      const sweepTo = Math.max(start, line - lead);
      return { mode: 'bar', start, sweepEnd: line, sweepTo, end: line + d.tailSteps, bar: line / STEPS_PER_BAR, from, queued: true };
    }
    const stepMs = 60000 / Math.max(1, input.controls.bpm) / 4;
    const sweepEnd = input.nowMs + this.config.presence.stoppedDecayBars * STEPS_PER_BAR * stepMs;
    return { mode: 'time', start: input.nowMs, sweepEnd, sweepTo: sweepEnd, end: sweepEnd + d.tailSteps * stepMs, bar: null, from, queued: false };
  }

  private atBarValues(slot: Slot): TargetValues {
    const rest = this.config.rest[slot] as Record<string, number | boolean>;
    const out: Record<string, number | boolean> = {};
    for (const t of this.config.decay[slot].atBar) {
      const v = rest[t];
      if (v !== undefined) out[t] = v;
    }
    return out as TargetValues;
  }

  private barPatch(slot: Slot, d: Decay): BarPatch {
    return { key: slot, bar: d.bar ?? 0, patch: patchFromValues(this.atBarValues(slot)) };
  }

  private progress(
    slot: Slot,
    rt: HandRuntime,
    input: MapperInput,
    add: (v: TargetValues) => void,
    queue: BarPatch[],
    cancel: Slot[],
  ): void {
    let d = rt.decay as Decay;
    const t = input.transport;
    if ((d.mode === 'bar') !== (t !== null)) {
      // Transport started or stopped mid-decay: re-plan from where the sweep is now.
      if (d.queued) cancel.push(slot);
      d = rt.decay = this.plan(slot, input);
      if (d.mode === 'bar') queue.push(this.barPatch(slot, d));
    }
    const now = d.mode === 'bar' ? (t as NonNullable<typeof t>).position : input.nowMs;
    const span = d.sweepTo - d.start;
    const p = span > 0 ? clamp01((now - d.start) / span) : 1;
    // Bar mode: once the scheduler has generated the bar line, the engine holds the atBar values; leave them alone.
    const atBarDone = d.mode === 'bar' ? (t as NonNullable<typeof t>).scheduledStep >= d.sweepEnd : now >= d.sweepEnd;
    const dec = this.config.decay[slot];
    const values: Record<string, number> = {};
    for (const [target, to] of Object.entries(dec.sweep) as Array<[NumberTarget, number]>) {
      if (atBarDone && dec.atBar.includes(target)) continue;
      const from = d.from[target] ?? to;
      values[target] = from + (to - from) * p;
    }
    add(values as TargetValues);
    if (atBarDone && d.mode === 'time') add(this.atBarValues(slot));
    if (now >= d.end) {
      rt.state = 'absent';
      rt.decay = null;
      add(this.config.rest[slot]);
    }
  }

  private status(slot: Slot): HandStatus {
    const rt = this.hands[slot];
    const d = rt.decay;
    return {
      state: rt.state,
      owned: !this.override && rt.state !== 'absent',
      decay: d ? { mode: d.mode, bar: d.bar, progress: this.decayProgress(d) } : null,
    };
  }

  /** Overall 0..1 of a decay at this update's time. */
  private decayProgress(d: Decay): number {
    const now = d.mode === 'bar' ? this.now.position : this.now.ms;
    return d.end > d.start ? clamp01((now - d.start) / (d.end - d.start)) : 1;
  }
}

/** The rest values of both hands as one patch: the camera app's start state (kick only, chords resting, lead off). */
export function restPatch(config: MappingConfig = DEFAULT_MAPPING_CONFIG): ControlsPatch {
  return mergePatches(patchFromValues(config.rest.left), patchFromValues(config.rest.right)) ?? {};
}

/** `c` with the rest values of both hands applied (for tests and the start state). */
export function restControls(c: MusicControls, config: MappingConfig = DEFAULT_MAPPING_CONFIG): MusicControls {
  const p = restPatch(config);
  return { ...c, ...p, layers: { ...c.layers, ...(p.layers ?? {}) } } as MusicControls;
}
