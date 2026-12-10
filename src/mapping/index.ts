// Public API of the gesture mapping (phase 4): hand features -> MusicControls.
// Pure TypeScript (no DOM, no Web Audio, no clocks). See mapper.ts for how the
// app applies its output to the AudioEngine, table.ts for the assignments.

export { Mapper, restControls, restPatch } from './mapper';
export type { MapperOptions } from './mapper';
export { DEFAULT_TABLE, mappedTargets, ownedTargets } from './table';
export type { Condition, MappingRow, MappingTable } from './table';
export { DEFAULT_MAPPING_CONFIG } from './config';
export type { HandDecay, MappingConfig } from './config';
export { ALL_TARGETS, CONTROL_TARGETS } from './types';
export type {
  BarPatch,
  ControlTarget,
  DecayStatus,
  HandState,
  HandStatus,
  MapperInput,
  MapperOutput,
  Target,
  TransportInfo,
} from './types';
export {
  applyOverrides,
  editRow,
  effectiveRow,
  isChanged,
  loadOverrides,
  OVERRIDES_STORAGE_KEY,
  overridesReport,
  overridesReportJson,
  parseStoredOverrides,
  resetRow,
  saveOverrides,
  serialiseOverrides,
  TUNING_LIMITS,
  tuningRows,
  validateOverrides,
} from './tableOverrides';
export type { EffectiveRow, FeatureLimits, OverridesStorage, RowEdit, RowOverride, TableOverrides, TuningRow } from './tableOverrides';
