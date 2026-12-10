// Public API of the audio engine (Web Audio). See engine.ts for the live
// engine, render.ts for offline renders, graph.ts for the signal flow and
// config.ts / patches.ts for every tunable.

export { AudioEngine } from './engine';
export type { EngineHealth, EngineOptions, EngineTransport, ScheduledEventRecord } from './engine';
export { BarQueue } from './barQueue';
export type { QueuedPatch } from './barQueue';
export { AudioGraph } from './graph';
export type { GraphOptions, LevelReading, MeterReadings } from './graph';
export { renderOffline, renderToWav, riffScript } from './render';
export type { RenderOptions, RenderResult } from './render';
export { encodeWav, wavBlob, bufferChannels } from './wav';
export { computeStats, formatStats, highpassRmsDb, measureDucking } from './stats';
export type { AudioStats, BandEnergy, DuckingReport } from './stats';
export { DEFAULT_AUDIO_CONFIG, MIX_CHANNELS, channelOfLayer } from './config';
export type { AudioConfig, MixChannel } from './config';
export { mergeControls } from './controls';
export type { ControlsPatch } from './controls';
export { defaultMixer, isAudible, anySolo } from './mixer';
export type { ChannelStrip, MixerState } from './mixer';
export { PATCHES, KITS, DEFAULT_KIT, DRUM_KINDS, PITCHED_KINDS, defaultPatchSelection, findKit, findPatch, kitOptions, kitSelection, patchOptions } from './patches';
export type { DrumKind, DrumKit, PatchSelection, PitchedKind, VoiceKind } from './patches';
export type { SchedulerHealth } from './scheduler';
