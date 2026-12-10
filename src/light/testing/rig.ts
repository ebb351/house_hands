// Test rig: the real Sequencer and lookahead scheduler on a fake audio clock,
// feeding a LightModel exactly as the engine does (events via the sink, the
// sounding status from a StatusQueue). Pure; for tests only.

import { DEFAULT_AUDIO_CONFIG } from '../../audio/config';
import { mergeControls, type ControlsPatch } from '../../audio/controls';
import type { ScheduledEventRecord } from '../../audio/engine';
import { defaultMixer, type MixerState } from '../../audio/mixer';
import { StatusQueue } from '../../audio/queues';
import { StepScheduler, type StepScheduled, type VoiceSink } from '../../audio/scheduler';
import { defaultControls, type MusicControls } from '../../music/controls';
import { Sequencer } from '../../music/sequencer';
import { secondsPerStep } from '../../music/time';
import { LightModel, type LightFrame } from '../model';

export interface LightRig {
  model: LightModel;
  controls: MusicControls;
  records: ScheduledEventRecord[];
  mix: MixerState;
  strength: number;
  setControls(p: ControlsPatch): void;
  /** Trigger a fill; `index` forces FILLS[index]. */
  triggerFill(index?: number): void;
  /** Advance the audio clock by dt (scheduler ticks every 25 ms) and return the light frame at the new time. */
  step(dt: number): LightFrame;
  time(): number;
  position(): number | null;
}

export function lightRig(patch: ControlsPatch = {}, seed = 5): LightRig {
  const seq = new Sequencer({ seed });
  const model = new LightModel();
  const statuses = new StatusQueue<StepScheduled>(4096);
  const records: ScheduledEventRecord[] = [];
  const push = (r: ScheduledEventRecord): void => {
    records.push(r);
    model.push(r);
  };
  const sink: VoiceSink = {
    drum: (e, at, d) => push({ at, event: e, durationSec: d }),
    note: (e, at, d) => push({ at, event: e, durationSec: d }),
    noteOn: (e, at) => push({ at, event: e }),
    noteOff: (e, at) => push({ at, event: e }),
    stopAll: () => {},
  };
  const rig: LightRig = {
    model,
    controls: mergeControls(defaultControls(), patch),
    records,
    mix: defaultMixer(),
    strength: 1,
    setControls(p) {
      rig.controls = mergeControls(rig.controls, p);
    },
    triggerFill: (index) => seq.triggerFill(index),
    step(dt) {
      audio += dt;
      while (audio - lastTick >= 0.025) {
        lastTick += 0.025;
        scheduler.tick(lastTick, DEFAULT_AUDIO_CONFIG.scheduler.lookaheadSec);
      }
      const s = statuses.at(audio);
      return model.update({
        time: audio,
        wallSec: audio,
        position: rig.position(),
        status: s?.status ?? null,
        controls: rig.controls,
        mix: rig.mix,
        strength: rig.strength,
        aspect: 16 / 9,
      });
    },
    time: () => audio,
    position() {
      const s = statuses.at(audio);
      return s ? s.status.step + Math.min(0.999, Math.max(0, (audio - s.time) / secondsPerStep(s.bpm))) : null;
    },
  };
  const scheduler = new StepScheduler(seq, sink, () => rig.controls, DEFAULT_AUDIO_CONFIG.scheduler, (s) => statuses.push(s.time, s));
  let audio = 0;
  let lastTick = 0;
  scheduler.start(0);
  scheduler.tick(0, DEFAULT_AUDIO_CONFIG.scheduler.lookaheadSec);
  return rig;
}
