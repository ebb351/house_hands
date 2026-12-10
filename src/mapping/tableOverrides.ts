// Mapping tuning overrides (phase 6 tuning drawer): a plain object of
// per-row changes laid over DEFAULT_TABLE, so the owner can adjust ranges
// while playing and hand the numbers back to be written into table.ts as new
// defaults. Pure: no DOM, no storage objects of its own (load / save take a
// Storage-like and ignore its failures, like src/light/strength.ts).
//
// Rules:
// - Only `range` rows (input range, dead zone where the row has one, output
//   range where the row limits it, invert) and the `zones` row (input range)
//   are tunable. Rows are addressed by target: the table has exactly one row
//   per target (table.test.ts).
// - With no overrides, applyOverrides returns the very same row objects, so
//   mapping behaviour is bit-for-bit the default.
// - validateOverrides clamps everything to TUNING_LIMITS, keeps low below
//   high, keeps the dead zone inside the range, drops unknown rows and fields,
//   and drops values equal to the default (so "changed" means changed).

import type { RangeCurve, ZoneCurve } from './curves';
import type { NumFeature } from './features';
import { DEFAULT_TABLE, type MappingRow, type MappingTable, type RangeRow, type ZoneRow } from './table';
import type { NumberTarget } from './types';

/** Changes to one row; absent fields keep the base row's value. */
export interface RowOverride {
  in?: [number, number];
  deadZone?: { centre: number; halfWidth: number };
  out?: [number, number];
  invert?: boolean;
}

export type TableOverrides = { [K in NumberTarget]?: RowOverride };

/** localStorage entry (its own, separate from the panel's settings). */
export const OVERRIDES_STORAGE_KEY = 'gesture-synth.mappingOverrides';
/** Stored format version; anything else is ignored on load. */
export const OVERRIDES_VERSION = 1;

/** Slider limits per feature, in the feature's units (src/mapping/features.ts). */
export interface FeatureLimits {
  min: number;
  max: number;
  /** Slider step. */
  step: number;
  /** Smallest allowed high - low (and room left on each side of a dead zone). */
  minGap: number;
  /** Plain names of the two ends of the scale, for the drawer. */
  lowEnd: string;
  highEnd: string;
}

export const TUNING_LIMITS: {
  features: Partial<Record<NumFeature, FeatureLimits>>;
  /** Output sliders (rows that limit their output), control units. */
  out: { step: number; minGap: number };
} = {
  features: {
    // Palm centre in display units: the whole frame. Gap 0.04 = about a hand's width / 3, so a range cannot collapse.
    x: { min: 0, max: 1, step: 0.005, minGap: 0.04, lowEnd: 'left', highEnd: 'right' },
    // y grows downwards (0 = top of the frame).
    y: { min: 0, max: 1, step: 0.005, minGap: 0.04, lowEnd: 'top', highEnd: 'bottom' },
    // Degrees, clockwise positive. +-90 = hand flat sideways; further than that the tracker's roll is unreliable.
    roll: { min: -90, max: 90, step: 1, minGap: 4, lowEnd: 'anticlockwise', highEnd: 'clockwise' },
    // Normalised depth: 0 at features config depth.nearM (0.15 m), 1 at farM (0.60 m); outside it the feature clamps.
    depth: { min: 0, max: 1, step: 0.005, minGap: 0.04, lowEnd: 'near', highEnd: 'far' },
  },
  out: { step: 0.01, minGap: 0.05 },
};

/** A tunable row, for the drawer: what it is called and which parts can be changed. */
export interface TuningRow {
  target: NumberTarget;
  /** Producer-language name: which hand movement drives which control. */
  label: string;
  kind: 'range' | 'zones';
  feature: NumFeature;
  hand: 'left' | 'right';
  limits: FeatureLimits;
  /** The row has a dead zone (centre and half-width can be tuned). */
  deadZone: boolean;
  /** Output range limits, when the row limits its output (else the output is fixed). */
  out: { min: number; max: number } | null;
  /** Invert can be toggled (range rows). */
  invert: boolean;
}

/** Labels by target (the table has one row per target). */
export const TUNING_LABELS: Readonly<Partial<Record<NumberTarget, string>>> = {
  intensity: 'left hand height → intensity',
  variant: 'left hand side to side → pattern variant',
  grooveFilter: 'left hand roll → groove filter',
  voicingHeight: 'right hand height → voicing (thumb in)',
  chordCutoff: 'right hand side to side → chord cutoff',
  stabPad: 'right hand roll → stab ↔ pad',
  send: 'right hand distance → send',
  leadHeight: 'right hand height → lead note (thumb out)',
};

/**
 * Rows whose output range can be tuned, with the control's own range. Only
 * rows that limit their output in the default table (chord cutoff starts at
 * 0.1, send runs 0.1..0.8); the others already span the whole control.
 */
const OUT_LIMITS: Readonly<Partial<Record<NumberTarget, { min: number; max: number }>>> = {
  chordCutoff: { min: 0, max: 1 },
  send: { min: 0, max: 1 },
};

type TunableRow = RangeRow | ZoneRow;

function isTunable(r: MappingRow): r is TunableRow {
  return (r.kind === 'range' || r.kind === 'zones') && TUNING_LIMITS.features[r.feature] !== undefined;
}

/** The tunable rows of `base`, in table order. */
export function tuningRows(base: MappingTable = DEFAULT_TABLE): TuningRow[] {
  return base.filter(isTunable).map((r) => ({
    target: r.target,
    label: TUNING_LABELS[r.target] ?? `${r.hand} hand ${r.feature} → ${r.target}`,
    kind: r.kind,
    feature: r.feature,
    hand: r.hand,
    limits: TUNING_LIMITS.features[r.feature] as FeatureLimits,
    deadZone: r.kind === 'range' && r.curve.deadZone !== undefined,
    out: r.kind === 'range' ? (OUT_LIMITS[r.target] ?? null) : null,
    invert: r.kind === 'range',
  }));
}

function baseRow(base: MappingTable, target: NumberTarget): TunableRow | null {
  const r = base.find((x) => x.target === target);
  return r && isTunable(r) ? r : null;
}

// ---------------------------------------------------------------------------
// Validation

const clamp = (v: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, v));
const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);

/** Round to the slider step's precision, so stored and copied values stay readable. */
function tidy(v: number, step: number): number {
  const decimals = Math.max(0, Math.ceil(-Math.log10(step)) + 1);
  return Number(v.toFixed(decimals));
}

/** A [low, high] pair inside [min, max] with high - low >= gap (high moves first, then low). */
function orderedPair(lo: number, hi: number, min: number, max: number, gap: number): [number, number] {
  let a = clamp(lo, min, max);
  let b = clamp(hi, min, max);
  if (b - a < gap) {
    b = Math.min(max, a + gap);
    a = Math.min(a, b - gap);
  }
  return [a, b];
}

function pairOf(v: unknown): [number, number] | null {
  if (!Array.isArray(v) || v.length !== 2) return null;
  const a = num(v[0]);
  const b = num(v[1]);
  return a === null || b === null ? null : [a, b];
}

const samePair = (a: readonly [number, number], b: readonly [number, number]): boolean => a[0] === b[0] && a[1] === b[1];

/** Dead zone clamped inside `range`, leaving at least `gap` / 2 of range on each side. */
function fitDeadZone(dz: { centre: number; halfWidth: number }, range: readonly [number, number], gap: number, step: number): { centre: number; halfWidth: number } {
  const [lo, hi] = range;
  const halfWidth = tidy(clamp(dz.halfWidth, 0, Math.max(0, (hi - lo - gap) / 2)), step);
  const centre = tidy(clamp(dz.centre, lo + halfWidth + gap / 2, hi - halfWidth - gap / 2), step);
  return { centre, halfWidth };
}

/** One row's override, validated against its base row; null when nothing differs from the base. */
function validateRow(row: TunableRow, raw: unknown): RowOverride | null {
  if (typeof raw !== 'object' || raw === null) return null;
  const o = raw as Record<string, unknown>;
  const lim = TUNING_LIMITS.features[row.feature] as FeatureLimits;
  const out: RowOverride = {};

  const rawIn = pairOf(o.in) ?? [row.curve.in[0], row.curve.in[1]];
  const inPair = orderedPair(rawIn[0], rawIn[1], lim.min, lim.max, lim.minGap).map((v) => tidy(v, lim.step)) as [number, number];
  if (!samePair(inPair, row.curve.in)) out.in = inPair;

  if (row.kind === 'range') {
    const c: RangeCurve = row.curve;
    if (c.deadZone) {
      const r = typeof o.deadZone === 'object' && o.deadZone !== null ? (o.deadZone as Record<string, unknown>) : {};
      const dz = fitDeadZone({ centre: num(r.centre) ?? c.deadZone.centre, halfWidth: num(r.halfWidth) ?? c.deadZone.halfWidth }, inPair, lim.minGap, lim.step);
      if (dz.centre !== c.deadZone.centre || dz.halfWidth !== c.deadZone.halfWidth) out.deadZone = dz;
    }
    const ol = OUT_LIMITS[row.target];
    if (ol) {
      const rawOut = pairOf(o.out) ?? [c.out[0], c.out[1]];
      const pair = orderedPair(rawOut[0], rawOut[1], ol.min, ol.max, TUNING_LIMITS.out.minGap).map((v) => tidy(v, TUNING_LIMITS.out.step)) as [number, number];
      if (!samePair(pair, c.out)) out.out = pair;
    }
    if (typeof o.invert === 'boolean' && o.invert !== !!c.invert) out.invert = o.invert;
  }
  return Object.keys(out).length > 0 ? out : null;
}

/**
 * Plain, valid overrides from anything (parsed JSON, a hand-edited object):
 * unknown rows and fields dropped, numbers clamped, low < high, dead zone
 * inside the range, values equal to the base row dropped.
 */
export function validateOverrides(raw: unknown, base: MappingTable = DEFAULT_TABLE): TableOverrides {
  const out: TableOverrides = {};
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return out;
  for (const [target, value] of Object.entries(raw as Record<string, unknown>)) {
    const row = baseRow(base, target as NumberTarget);
    if (!row) continue;
    const v = validateRow(row, value);
    if (v) out[row.target] = v;
  }
  return out;
}

// ---------------------------------------------------------------------------
// Applying

/**
 * `base` with the overrides laid over it: same row count and order (the
 * mapper's setTable relies on it). Rows without an override are the very
 * same objects as in `base`. Pass overrides from validateOverrides(…, base).
 */
export function applyOverrides(base: MappingTable, overrides: TableOverrides): MappingTable {
  return base.map((row) => {
    if (!isTunable(row)) return row;
    const o = overrides[row.target];
    if (!o) return row;
    if (row.kind === 'zones') {
      const curve: ZoneCurve = { ...row.curve, ...(o.in ? { in: o.in } : {}) };
      return { ...row, curve };
    }
    const curve: RangeCurve = {
      ...row.curve,
      ...(o.in ? { in: o.in } : {}),
      ...(o.out ? { out: o.out } : {}),
      ...(o.deadZone && row.curve.deadZone ? { deadZone: o.deadZone } : {}),
      ...(o.invert !== undefined ? { invert: o.invert } : {}),
    };
    return { ...row, curve };
  });
}

/** The values the drawer shows for a row: base row with its override applied. */
export interface EffectiveRow {
  in: [number, number];
  deadZone: { centre: number; halfWidth: number } | null;
  out: [number, number];
  invert: boolean;
}

export function effectiveRow(base: MappingTable, overrides: TableOverrides, target: NumberTarget): EffectiveRow | null {
  const row = baseRow(base, target);
  if (!row) return null;
  const o = overrides[target] ?? {};
  const c = row.curve;
  const dz = row.kind === 'range' ? row.curve.deadZone : undefined;
  return {
    in: o.in ?? [c.in[0], c.in[1]],
    deadZone: dz ? (o.deadZone ?? { ...dz }) : null,
    out: o.out ?? [c.out[0], c.out[1]],
    invert: o.invert ?? !!c.invert,
  };
}

// ---------------------------------------------------------------------------
// Editing (one slider at a time)

export type RowEdit =
  | { field: 'inLow' | 'inHigh' | 'dzCentre' | 'dzHalfWidth' | 'outLow' | 'outHigh'; value: number }
  | { field: 'invert'; value: boolean };

/**
 * The overrides after one slider move. The edited end stops short of its
 * partner (a low slider cannot pass high - minGap), so dragging one end never
 * moves the other; everything is then validated as usual.
 */
export function editRow(base: MappingTable, overrides: TableOverrides, target: NumberTarget, edit: RowEdit): TableOverrides {
  const cur = effectiveRow(base, overrides, target);
  const row = baseRow(base, target);
  if (!cur || !row) return overrides;
  const lim = TUNING_LIMITS.features[row.feature] as FeatureLimits;
  const og = TUNING_LIMITS.out.minGap;
  const next: RowOverride = { in: cur.in, out: cur.out, invert: cur.invert, ...(cur.deadZone ? { deadZone: cur.deadZone } : {}) };
  switch (edit.field) {
    case 'inLow':
      next.in = [Math.min(edit.value, cur.in[1] - lim.minGap), cur.in[1]];
      break;
    case 'inHigh':
      next.in = [cur.in[0], Math.max(edit.value, cur.in[0] + lim.minGap)];
      break;
    case 'outLow':
      next.out = [Math.min(edit.value, cur.out[1] - og), cur.out[1]];
      break;
    case 'outHigh':
      next.out = [cur.out[0], Math.max(edit.value, cur.out[0] + og)];
      break;
    case 'dzCentre':
      if (cur.deadZone) next.deadZone = { ...cur.deadZone, centre: edit.value };
      break;
    case 'dzHalfWidth':
      if (cur.deadZone) next.deadZone = { ...cur.deadZone, halfWidth: edit.value };
      break;
    case 'invert':
      next.invert = edit.value;
      break;
  }
  return validateOverrides({ ...overrides, [target]: next }, base);
}

/** The overrides without `target`'s (that row back to default). */
export function resetRow(overrides: TableOverrides, target: NumberTarget): TableOverrides {
  const out = { ...overrides };
  delete out[target];
  return out;
}

export function isChanged(overrides: TableOverrides, target: NumberTarget): boolean {
  return overrides[target] !== undefined;
}

// ---------------------------------------------------------------------------
// Storage and copying

/** The stored form: versioned, so a future format can ignore old entries. */
export function serialiseOverrides(overrides: TableOverrides): string {
  return JSON.stringify({ version: OVERRIDES_VERSION, rows: overrides });
}

/** Overrides from a stored string; corrupt JSON, another version or nothing stored = none. */
export function parseStoredOverrides(stored: string | null, base: MappingTable = DEFAULT_TABLE): TableOverrides {
  if (stored === null || stored.trim() === '') return {};
  let raw: unknown;
  try {
    raw = JSON.parse(stored);
  } catch {
    return {};
  }
  if (typeof raw !== 'object' || raw === null || (raw as { version?: unknown }).version !== OVERRIDES_VERSION) return {};
  return validateOverrides((raw as { rows?: unknown }).rows, base);
}

export interface OverridesStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

/** Load; storage errors (private mode, blocked storage) = no overrides. */
export function loadOverrides(storage: OverridesStorage | null, base: MappingTable = DEFAULT_TABLE): TableOverrides {
  try {
    return parseStoredOverrides(storage?.getItem(OVERRIDES_STORAGE_KEY) ?? null, base);
  } catch {
    return {};
  }
}

/** Save (none = the entry is removed); storage errors are ignored (the values are just not remembered). */
export function saveOverrides(storage: OverridesStorage | null, overrides: TableOverrides): void {
  try {
    if (Object.keys(overrides).length === 0) storage?.removeItem(OVERRIDES_STORAGE_KEY);
    else storage?.setItem(OVERRIDES_STORAGE_KEY, serialiseOverrides(overrides));
  } catch {
    // Not remembered.
  }
}

/**
 * What "copy values" puts on the clipboard: per changed row its label, the
 * new values and the defaults they replace, in table order. Readable JSON for
 * writing into table.ts by hand.
 */
export function overridesReport(overrides: TableOverrides, base: MappingTable = DEFAULT_TABLE): object {
  const rows: Record<string, object> = {};
  for (const r of tuningRows(base)) {
    const o = overrides[r.target];
    if (!o) continue;
    const def = effectiveRow(base, {}, r.target) as EffectiveRow;
    const was: Record<string, unknown> = {};
    if (o.in) was.in = def.in;
    if (o.deadZone) was.deadZone = def.deadZone;
    if (o.out) was.out = def.out;
    if (o.invert !== undefined) was.invert = def.invert;
    rows[r.target] = { label: r.label, feature: `${r.hand} ${r.feature}`, ...o, default: was };
  }
  return { mappingOverrides: OVERRIDES_VERSION, rows };
}

export function overridesReportJson(overrides: TableOverrides, base: MappingTable = DEFAULT_TABLE): string {
  // Number pairs on one line ("in": [0.3, 0.8]), as they are written in table.ts.
  return JSON.stringify(overridesReport(overrides, base), null, 2).replace(/\[\s+(-?[\d.e+-]+),\s+(-?[\d.e+-]+)\s+\]/g, '[$1, $2]');
}
