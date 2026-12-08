// The mix, measured from the bundled files (ffmpeg's EBU R128 meter; skipped where ffmpeg isn't installed):
// every effect, at its gain on the default balance, sits clearly under the voice lines; no effect file plays over
// full scale; and a voice take with a trim lands with the other lines.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { sfxGain } from '../src/sfx-gain.ts';
import { TRIMS, trimDb } from '../src/trims.ts';
import { DEFAULTS } from '../src/settings.ts';
import { SPREAD_DB, STEADY } from '../src/sound-pick.ts';

const web = fileURLToPath(new URL('..', import.meta.url));
const audio = (f: string) => `${web}assets/audio/${f}`;
const manifest = JSON.parse(readFileSync(`${web}src/audio-manifest.json`, 'utf8')) as Record<string, { file: string; loop?: boolean }>;
const phrases = JSON.parse(readFileSync(`${web}../src/config/phrases.json`, 'utf8')) as { phrases: Array<{ takes: Array<{ file: string }> }> };
const dB = (g: number) => 20 * Math.log10(g);

test('every trim names a bundled recording: effects only come down, voice takes come up a few dB at most', () => {
  for (const [f, d] of Object.entries(TRIMS)) {
    assert.ok(existsSync(audio(f)), f);
    if (f.startsWith('phrases/')) assert.ok(d > 0 && d <= 6, `${f}: ${d}`);
    else assert.ok(d < 0 && d >= -12, `${f}: ${d}`);
  }
  assert.equal(trimDb('sfx/none.mp3'), 0);
});

interface Meter { M: number[]; tp: number }
/** ffmpeg's R128 meter on one file: the momentary loudness every 100 ms and the true peak. */
function meter(file: string): Promise<Meter> {
  return new Promise((ok, fail) => {
    const p = spawn('ffmpeg', ['-hide_banner', '-nostats', '-i', audio(file), '-af', 'ebur128=peak=true', '-f', 'null', '-']);
    let err = ''; p.stderr.on('data', (b) => { err += b; });
    p.on('error', fail);
    p.on('close', () => {
      const M = [...err.matchAll(/\bM:\s*(-?[\d.]+|-inf)/g)].map(x => Number(x[1])).filter(Number.isFinite);
      const tp = Number(/Peak:\s*(-?[\d.]+|-inf)\s*dBFS/.exec(err.slice(err.lastIndexOf('True peak')))?.[1] ?? NaN);
      ok({ M, tp });
    });
  });
}
async function meterAll(files: string[], at = 6): Promise<Map<string, Meter>> {
  const out = new Map<string, Meter>(); let i = 0;
  await Promise.all(Array.from({ length: at }, async () => { while (i < files.length) { const f = files[i++]!; out.set(f, await meter(f)); } }));
  return out;
}
const mmax = (m: Meter) => Math.max(...m.M);
/** Loudness while speaking: the energy mean of the momentary frames above -45 LUFS. */
const speech = (m: Meter) => { const a = m.M.filter(x => x > -45); return a.length ? 10 * Math.log10(a.reduce((s, x) => s + 10 ** (x / 10), 0) / a.length) : -70; };
const median = (a: number[]) => { const s = [...a].sort((x, y) => x - y); return s[s.length >> 1]!; };

const ffmpeg = spawnSync('ffmpeg', ['-version']).status === 0;
// sounds with a level of their own elsewhere: typing, the interface, the laptop pastimes, the bleep
const OWN_LEVEL = /^(type_tick_|typing_run|ui_|game_|order_chime)/;

test('the mix: effects clearly under the voice, nothing over full scale, trimmed takes level with the rest', { skip: ffmpeg ? false : 'ffmpeg not installed' }, async () => {
  const effects = Object.entries(manifest).filter(([k, m]) => !m.loop && !k.startsWith('amb_') && !OWN_LEVEL.test(k.split('~')[0]!));
  const takes = phrases.phrases.flatMap(p => p.takes.map(t => t.file));
  const sample = takes.filter((_, i) => i % 12 === 0);                 // a spread of ordinary lines, both voices
  const trimmed = Object.keys(TRIMS).filter(f => f.startsWith('phrases/'));
  const m = await meterAll([...new Set([...effects.map(([, e]) => e.file), ...sample, ...trimmed])]);

  const voiceMax = median(sample.map(f => mmax(m.get(f)!)));           // a line's loudest moment, typically
  const voiceSpeech = median(sample.map(f => speech(m.get(f)!)));
  assert.ok(voiceMax > -20 && voiceMax < -10, `voice lines peak at ${voiceMax.toFixed(1)} LUFS`);

  // each effect's loudest moment on the default balance (Effects bus vs the Voice bus), at the top of its spread from
  // play to play, against a line's
  const bus = dB(DEFAULTS.volSfx / DEFAULTS.volVoice), loud: string[] = [], over: string[] = [];
  for (const [k, e] of effects) {
    const base = k.split('~')[0]!, x = m.get(e.file)!, at = mmax(x) + dB(sfxGain(base)) + trimDb(e.file) + bus + (STEADY.has(base) ? 0 : SPREAD_DB);
    if (at > voiceMax - 4.5) loud.push(`${k}: ${at.toFixed(1)} vs voice ${voiceMax.toFixed(1)}`);
    if (x.tp + trimDb(e.file) > 0) over.push(`${e.file}: ${(x.tp + trimDb(e.file)).toFixed(1)} dBTP`);
  }
  assert.deepEqual(loud, [], 'effects within 4.5 dB of a voice line');
  assert.deepEqual(over, [], 'effects over full scale');

  const off = trimmed.map(f => ({ f, d: speech(m.get(f)!) + trimDb(f) - voiceSpeech })).filter(x => Math.abs(x.d) > 1.5);
  assert.deepEqual(off.map(x => `${x.f}: ${x.d.toFixed(1)} dB`), [], 'trimmed voice takes vs the other lines');
});
