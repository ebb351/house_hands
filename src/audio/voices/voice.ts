// Voice lifecycle: every note or hit is a Voice that owns its nodes. Its
// sources are always given a stop time; when the last one has ended, every
// node is disconnected and the host is told, so nothing leaks over hours.
//
// Each voice ends in its own "kill" gain (left at 1 by the envelopes), so a
// cut (transport stop, mono steal, hat choke) is a short fade on a param no
// envelope touches: no clicks, no cancel-while-ramping surprises.
//
// Envelopes use setTargetAtTime only (never value jumps on a sounding param).

export interface VoiceHost {
  readonly ctx: BaseAudioContext;
  /** Called once when the voice has ended and been disconnected. */
  voiceEnded(v: Voice): void;
}

export class Voice {
  readonly out: GainNode;
  /** Extra outputs to other destinations (extraOut), cut together with `out`. */
  private readonly extraOuts: GainNode[] = [];
  private readonly nodes: AudioNode[] = [];
  private readonly sources: AudioScheduledSourceNode[] = [];
  private readonly cleanups: (() => void)[] = [];
  private liveSources = 0;
  private done = false;
  /** When every source stops (Infinity while held). */
  stopTime = Infinity;
  /** Set once a release or cut has been scheduled. */
  releaseTime = Infinity;
  /** What the voice is, for the graph's bookkeeping. */
  tag = '';

  constructor(
    private readonly host: VoiceHost,
    dest: AudioNode,
    /** Audio time the voice starts. */
    readonly start: number,
  ) {
    this.out = host.ctx.createGain();
    this.out.connect(dest);
    this.nodes.push(this.out);
  }

  get ctx(): BaseAudioContext {
    return this.host.ctx;
  }

  get finished(): boolean {
    return this.done;
  }

  /** Register a node so it is disconnected when the voice ends. */
  node<T extends AudioNode>(n: T): T {
    this.nodes.push(n);
    return n;
  }

  gain(value = 1): GainNode {
    const g = this.node(this.ctx.createGain());
    g.gain.value = value;
    return g;
  }

  filter(type: BiquadFilterType, hz: number, q = 0.707): BiquadFilterNode {
    const f = this.node(this.ctx.createBiquadFilter());
    f.type = type;
    f.frequency.value = hz;
    f.Q.value = q;
    return f;
  }

  panner(pan: number): StereoPannerNode {
    const p = this.node(this.ctx.createStereoPanner());
    p.pan.value = Math.max(-1, Math.min(1, pan));
    return p;
  }

  /**
   * An oscillator started at the voice's start time. `phase` 0..1 starts it
   * that fraction of a cycle early (while the envelope is still closed), so
   * stacked oscillators do not all begin phase-aligned.
   */
  osc(type: OscillatorType, hz: number, detune = 0, phase = 0): OscillatorNode {
    const o = this.ctx.createOscillator();
    o.type = type;
    o.frequency.value = hz;
    o.detune.value = detune;
    this.addSource(o);
    const early = phase > 0 && hz > 0 ? (phase % 1) / hz : 0;
    o.start(Math.max(this.ctx.currentTime, this.start - early));
    return o;
  }

  /** A buffer source started at the voice's start time, `offset` seconds into the buffer. */
  buffer(buf: AudioBuffer, offset = 0, loop = false): AudioBufferSourceNode {
    const s = this.ctx.createBufferSource();
    s.buffer = buf;
    s.loop = loop;
    this.addSource(s);
    s.start(this.start, Math.max(0, Math.min(offset, buf.duration - 0.01)));
    return s;
  }

  /**
   * A second output of this voice into another destination (e.g. the bass's
   * upper layer joins its channel after the saturator). It is a kill gain like
   * `out`: a cut fades both.
   */
  extraOut(dest: AudioNode): GainNode {
    const g = this.gain(1);
    g.connect(dest);
    this.extraOuts.push(g);
    return g;
  }

  /** Run `fn` at cleanup (e.g. disconnect a shared node from this voice). */
  onCleanup(fn: () => void): void {
    this.cleanups.push(fn);
  }

  private addSource(s: AudioScheduledSourceNode): void {
    this.nodes.push(s);
    this.sources.push(s);
    this.liveSources++;
    s.onended = () => {
      this.liveSources--;
      if (this.liveSources <= 0) this.dispose();
    };
  }

  /** Stop every source at `t` (moves an earlier-set stop time too). */
  stopAt(t: number): void {
    const at = Math.max(t, this.start + 0.001);
    this.stopTime = at;
    for (const s of this.sources) {
      try {
        s.stop(at);
      } catch {
        // Already stopped: nothing to do.
      }
    }
  }

  /** Fade out through the kill gain from `t` with time constant `tau`, then stop. */
  kill(t: number, tau: number): void {
    if (this.done) return;
    if (t <= this.start) {
      // Not started yet: it is silent anyway, so it may be muted outright.
      for (const o of this.extraOuts) o.gain.setValueAtTime(0, Math.max(0, t));
      this.out.gain.setValueAtTime(0, Math.max(0, t));
      this.releaseTime = this.start;
      this.stopAt(this.start + 0.002);
      return;
    }
    this.out.gain.setTargetAtTime(0, t, tau);
    for (const o of this.extraOuts) o.gain.setTargetAtTime(0, t, tau);
    this.releaseTime = Math.min(this.releaseTime, t);
    this.stopAt(Math.min(this.stopTime, t + tau * 9));
  }

  /** Disconnect everything now (also used when the whole graph is torn down). */
  dispose(): void {
    if (this.done) return;
    this.done = true;
    for (const fn of this.cleanups) {
      try {
        fn();
      } catch {
        // The shared node may already be gone.
      }
    }
    for (const n of this.nodes) n.disconnect();
    this.host.voiceEnded(this);
  }
}

/** Sets an envelope that rises to `peak` with `attackTau` and then falls to `floor` from `decayAt` with `decayTau`. */
export function attackDecay(param: AudioParam, t: number, peak: number, attackTau: number, decayAt: number, decayTau: number, floor = 0): void {
  param.setTargetAtTime(peak, t, attackTau);
  param.setTargetAtTime(floor, Math.max(t, decayAt), decayTau);
}

/** Time for an exponential decay with time constant `tau` to fall by ~60 dB. */
export function tailSec(tau: number): number {
  return tau * 7;
}
