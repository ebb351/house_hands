// Offline render of the audio engine in Node, for checking levels without a
// browser. Uses node-web-audio-api (devDependency) as the OfflineAudioContext
// and loads the TypeScript sources through Vite's module runner.
//
//   npm run render -- out.wav                 8 bars, full mix, stats
//   npm run render -- out.wav --bars 4 --solo bass,kick
//   npm run render -- out.wav --set intensity=0.6 --set stabPad=1
//   npm run render -- out.wav --patch chords=fmKeys --kit punch
//   npm run render -- out.wav --melody        the lead plays a melody (leadMelody in render.ts)
//   npm run render -- out.wav --bass-harmonics 0   scale the bass upper layer (config bassHarmonics; 0 = phase 3 bass)
//   npm run render -- out.wav --all           full mix + every channel soloed + sidechain check
//   npm run render -- out.wav --compare       every patch / kit against its voice's default (level table)
//   npm run render -- out.wav --matrix        full mix for every patch x kit combination (worst-case peak)
//   npm run render -- out.wav --fill 2        fill FILLS[2] (index or name, e.g. "kick build" or kick-build;
//                                             "random" = the sequencer's own pick) from the start of bars 3, 7, 11, ...
//                                             that have a bar after them (so use --bars 5 or more)
//   npm run render -- out.wav --fill 1 --fill-at 56,120   ... triggered before these absolute steps instead
//   npm run render -- out.wav --fills         loud full mix, no fill vs each fill, every kit (level table)
//
// Every row also prints "hp180": the RMS after a 2nd-order high-pass at
// 180 Hz, a stand-in for what laptop speakers can play.
//
// Not imported by the app or the tests.
import { writeFile } from 'node:fs/promises';
import { basename, dirname, extname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { OfflineAudioContext } from 'node-web-audio-api';
import { runnerImport } from 'vite';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const load = (file) => runnerImport(join(root, 'src', file), { root, configFile: false, logLevel: 'error' }).then((r) => r.module);

const args = process.argv.slice(2);
const VALUE_FLAGS = /^--(bars|solo|set|seed|patch|kit|bass-harmonics|fill|fill-at)$/;
const out = args.find((a, i) => !a.startsWith('--') && !args[i - 1]?.match(VALUE_FLAGS));
if (!out) {
  console.error(
    'usage: npm run render -- <out.wav> [--bars N] [--solo a,b] [--set key=value]... [--patch voice=id]... [--kit id] [--seed N] [--melody] [--fill index|name|random [--fill-at s,s]] [--all | --compare | --matrix | --fills]',
  );
  process.exit(1);
}
const opt = (name, def) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 ? args[i + 1] : def;
};
const sets = args.flatMap((a, i) => (a === '--set' ? [args[i + 1]] : []));
const controls = { intensity: 0.6, layers: { bass: true, hats: true, clap: true, perc: true, shaker: true } };
for (const s of sets) {
  const [k, v] = s.split('=');
  if (k.startsWith('layers.')) controls.layers[k.slice(7)] = v === 'true' || v === '1';
  else controls[k] = v === 'true' ? true : v === 'false' ? false : Number(v);
}
const patches = Object.fromEntries(args.flatMap((a, i) => (a === '--patch' ? [args[i + 1].split('=')] : [])));
const kit = opt('kit', undefined);
const bars = Number(opt('bars', '8'));
const seed = Number(opt('seed', '1'));

const audio = await load('audio/index.ts');
const bassHarmonics = opt('bass-harmonics', null);
const config = bassHarmonics === null ? undefined : { ...audio.DEFAULT_AUDIO_CONFIG, bassHarmonics: Number(bassHarmonics) };
const createContext = (c, l, sr) => new OfflineAudioContext(c, l, sr);
const melody = args.includes('--melody') ? audio.leadMelody(bars) : undefined;

// Fills: which one (index into FILLS, or undefined = random pick) and where.
const { FILLS } = await load('music/index.ts');
const slug = (x) => x.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
function fillIndex(v) {
  if (v === 'random') return undefined;
  const i = /^\d+$/.test(v) ? Number(v) : FILLS.findIndex((f) => slug(f.name) === slug(v));
  if (!(i >= 0 && i < FILLS.length)) {
    console.error(`unknown fill "${v}"; fills: ${FILLS.map((f, k) => `${k} ${f.name}`).join(', ')}, random`);
    process.exit(1);
  }
  return i;
}
/** Fill triggers at the start of bars 3, 7, 11, ... that have a bar after them. */
const fillBars = (n) => Array.from({ length: n }, (_, b) => b).filter((b) => b % 4 === 3 && b + 1 < n).map((b) => b * 16);
const fillOpt = opt('fill', null);
const fillAtOpt = opt('fill-at', null);
const fillExtra =
  fillOpt === null && fillAtOpt === null
    ? {}
    : { fillIndex: fillOpt === null ? undefined : fillIndex(fillOpt), fillAtSteps: fillAtOpt === null ? fillBars(bars) : fillAtOpt.split(',').map(Number) };
if (fillExtra.fillAtSteps) {
  const which = fillExtra.fillIndex === undefined ? 'random fill' : `fill ${fillExtra.fillIndex} "${FILLS[fillExtra.fillIndex].name}"`;
  console.log(fillExtra.fillAtSteps.length ? `${which} triggered before step(s) ${fillExtra.fillAtSteps.join(', ')}` : `no bar for a fill in ${bars} bars (use --bars 5 or more, or --fill-at)`);
}

const fmt = (x) => (Number.isFinite(x) ? x.toFixed(1).padStart(6) : '  -inf');
const hp180 = (r) => audio.highpassRmsDb(audio.bufferChannels(r.buffer), r.buffer.sampleRate, 180);
const row = (name, s, hp) =>
  `${name.padEnd(8)} peak ${fmt(s.peakDb)}  rms ${fmt(s.rmsDb)}  hp180 ${fmt(hp)}  clip ${String(s.clipped).padStart(4)}  ` +
  s.bands.map((b) => `${b.label} ${(b.share * 100).toFixed(1).padStart(5)}%`).join('  ');

async function render(name, extra = {}) {
  const t0 = performance.now();
  const r = await audio.renderOffline({ bars, controls, seed, createContext, patches, kit, script: melody, config, ...fillExtra, ...extra });
  const ms = performance.now() - t0;
  console.log(row(name, r.stats, hp180(r)) + `  (${(ms / 1000).toFixed(1)} s, voices ${r.voicesStarted}, alive after ${r.voicesLeft})`);
  return r;
}

async function save(path, r) {
  await writeFile(path, Buffer.from(audio.encodeWav(audio.bufferChannels(r.buffer), r.buffer.sampleRate)));
}

/** Level of one render without printing: rms, peak, laptop stand-in. */
async function measure(extra) {
  const r = await audio.renderOffline({ bars, controls, seed, createContext, config, ...extra });
  return { rms: r.stats.rmsDb, peak: r.stats.peakDb, hp: hp180(r), clipped: r.stats.clipped, left: r.voicesLeft };
}

if (args.includes('--compare')) {
  // Same musical material per voice; every patch (or kit) against the voice's default.
  const header = `${'voice'.padEnd(16)}${'patch'.padEnd(16)}${'rms'.padStart(7)}${'Δ'.padStart(7)}${'peak'.padStart(7)}${'hp180'.padStart(7)}${'Δhp'.padStart(7)}`;
  const line = (voice, id, m, ref) =>
    `${voice.padEnd(16)}${id.padEnd(16)}${fmt(m.rms)} ${fmt(m.rms - ref.rms)} ${fmt(m.peak)} ${fmt(m.hp)} ${fmt(m.hp - ref.hp)}${m.left ? `  (voices left ${m.left})` : ''}`;
  console.log(header);
  const voices = [
    { voice: 'bass', label: 'bass', extra: { solo: ['bass'] } },
    { voice: 'chords', label: 'chords sp0', extra: { solo: ['chords'], controls: { ...controls, stabPad: 0 } } },
    { voice: 'chords', label: 'chords sp0.3', extra: { solo: ['chords'], controls: { ...controls, stabPad: 0.3 } } },
    { voice: 'chords', label: 'chords sp1', extra: { solo: ['chords'], controls: { ...controls, stabPad: 1 } } },
    { voice: 'lead', label: 'lead melody', extra: { solo: ['lead'], script: audio.leadMelody(bars) } },
  ];
  for (const v of voices) {
    let ref = null;
    for (const p of audio.PATCHES[v.voice]) {
      const m = await measure({ ...v.extra, patches: { [v.voice]: p.id } });
      ref ??= m;
      console.log(line(v.label, p.id, m, ref));
    }
  }
  const drumSets = [...audio.DRUM_KINDS.map((d) => [d]), audio.DRUM_KINDS];
  for (const solo of drumSets) {
    let ref = null;
    for (const k of audio.KITS) {
      const m = await measure({ solo, kit: k.id });
      ref ??= m;
      console.log(line(solo.length > 1 ? 'all drums' : solo[0], `kit ${k.id}`, m, ref));
    }
  }
  process.exit(0);
}

if (args.includes('--matrix')) {
  // Full mix, every combination, at loud settings: the master must never pass its ceiling.
  const loud = { ...controls, intensity: 1, chordCutoff: 1, send: 0.8, stabPad: 0.3, colour: 3 };
  let worst = { peak: -Infinity };
  let n = 0;
  for (const k of audio.KITS)
    for (const b of audio.PATCHES.bass)
      for (const c of audio.PATCHES.chords)
        for (const l of audio.PATCHES.lead) {
          const m = await measure({ controls: loud, kit: k.id, patches: { bass: b.id, chords: c.id, lead: l.id }, script: audio.leadMelody(bars) });
          n++;
          const name = `${k.id}/${b.id}/${c.id}/${l.id}`;
          if (m.peak > worst.peak) worst = { ...m, name };
          console.log(`${name.padEnd(34)} peak ${fmt(m.peak)}  rms ${fmt(m.rms)}  clip ${m.clipped}`);
        }
  console.log(`${n} combinations; worst peak ${worst.peak.toFixed(2)} dBFS (${worst.name}), clipped samples there ${worst.clipped}`);
  process.exit(0);
}

if (args.includes('--fills')) {
  // Loud full mix (as --matrix), the lead playing, a fill on every odd bar; per kit: no fill against each fill.
  // "window" = the fill bars plus the downbeat after each; "knee" = share of window samples in the master
  // soft clipper (|x| > clipKnee), i.e. how hard the limiter/clipper works there.
  const loud = { ...controls, intensity: 1, chordCutoff: 1, send: 0.8, stabPad: 0.3, colour: 3 };
  const n = Math.max(bars, 2);
  const at = Array.from({ length: n }, (_, b) => b).filter((b) => b % 2 === 1).map((b) => b * 16);
  const knee = (config ?? audio.DEFAULT_AUDIO_CONFIG).master.clipKnee;
  const windowStats = (r) => {
    const sr = r.buffer.sampleRate;
    const spb = 60 / r.controls.bpm; // seconds per beat
    const chans = audio.bufferChannels(r.buffer);
    let peak = 0;
    let over = 0;
    let total = 0;
    for (const s of at) {
      const a = Math.floor((r.startSec + (s / 4) * spb) * sr);
      const b = Math.min(chans[0].length, Math.ceil((r.startSec + ((s + 16) / 4 + 1) * spb) * sr));
      for (const ch of chans)
        for (let i = a; i < b; i++) {
          const x = Math.abs(ch[i]);
          if (x > peak) peak = x;
          if (x > knee) over++;
          total++;
        }
    }
    return { peak: 20 * Math.log10(peak), knee: total ? over / total : 0 };
  };
  console.log(`${'kit'.padEnd(8)}${'fill'.padEnd(12)}${'peak'.padStart(7)}${'clip'.padStart(6)}${'rms'.padStart(7)}${'win pk'.padStart(8)}${'knee %'.padStart(8)}${'Δknee'.padStart(7)}`);
  for (const k of audio.KITS) {
    let ref = null;
    for (const f of [null, ...FILLS.keys()]) {
      const r = await audio.renderOffline({ bars: n, controls: loud, seed, createContext, kit: k.id, patches, config, script: audio.leadMelody(n), ...(f === null ? {} : { fillAtSteps: at, fillIndex: f }) });
      const w = windowStats(r);
      ref ??= w;
      const name = f === null ? 'none' : FILLS[f].name;
      console.log(
        `${k.id.padEnd(8)}${name.padEnd(12)}${fmt(r.stats.peakDb)} ${String(r.stats.clipped).padStart(5)} ${fmt(r.stats.rmsDb)}  ${fmt(w.peak)}  ${(w.knee * 100).toFixed(2).padStart(6)} ${((w.knee - ref.knee) * 100).toFixed(2).padStart(6)}`,
      );
    }
  }
  process.exit(0);
}

const full = await render('full');
await save(out, full);
const solo = opt('solo', null);
if (solo) {
  const r = await render(solo, { solo: solo.split(',') });
  await save(out.replace(/\.wav$/, `-${solo.replace(/,/g, '+')}.wav`), r);
}
if (args.includes('--all')) {
  const dir = dirname(out);
  const stem = basename(out, extname(out));
  for (const ch of audio.MIX_CHANNELS) {
    const extraControls = ch === 'lead' ? { ...controls, leadOn: true } : controls;
    const r = await render(ch, { solo: [ch], controls: extraControls });
    await save(join(dir, `${stem}-${ch}.wav`), r);
  }
  // Sidechain: a held pad and the bass, soloed, around each kick.
  const pad = await audio.renderOffline({ bars: 4, controls: { ...controls, stabPad: 1 }, seed, createContext, patches, kit, config, solo: ['chords'] });
  const d1 = audio.measureDucking(audio.bufferChannels(pad.buffer), pad.buffer.sampleRate, pad.kickTimes);
  console.log(`duck chords pad: depth ${d1.depthDb.toFixed(1)} dB, recovery ${(d1.recoverySec * 1000).toFixed(0)} ms over ${d1.kicks} kicks`);
  const bass = await audio.renderOffline({ bars: 4, controls, seed, createContext, patches, kit, config, solo: ['bass'] });
  const d2 = audio.measureDucking(audio.bufferChannels(bass.buffer), bass.buffer.sampleRate, bass.kickTimes);
  console.log(`duck bass:       depth ${d2.depthDb.toFixed(1)} dB, recovery ${(d2.recoverySec * 1000).toFixed(0)} ms over ${d2.kicks} kicks`);
}
console.log(`wrote ${out}`);
