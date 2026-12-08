// Ambience beds loop without a seam (src/loop.ts): synthetic signals, then every bundled bed at its wrap.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { seamlessLoop, seamAt, seamless } from '../src/loop.ts';

const RATE = 8000;
const noise = (n: number, level: number, seed = 1) => { let x = seed; return Float32Array.from({ length: n }, () => { x = (x * 1103515245 + 12345) % 2147483648; return level * (x / 1073741824 - 1); }); };

test('a bed that ends louder than it starts, cut at an odd point: raw it seams, baked it does not', () => {
  const n = RATE * 10, a = noise(n, 0.2);
  for (let i = n / 2; i < n; i++) a[i]! *= 2.5; // the second half 8 dB louder
  const raw = seamAt(a, RATE);
  assert.ok(raw.wrapDb > 6 && !seamless(raw), `the raw wrap jumps (${raw.wrapDb.toFixed(1)} dB)`);
  const loop = seamlessLoop(a, RATE);
  const s = seamAt(loop, RATE);
  assert.ok(seamless(s), `baked: ${s.wrapDb.toFixed(2)} dB at the wrap (usual ${s.usualDb.toFixed(2)}), step ${s.step.toFixed(3)} (usual ${s.usualStep.toFixed(3)})`);
  assert.equal(loop.length, n - Math.round(0.05 * RATE) * 2 - Math.round(1.5 * RATE));
});

test('a pure tone cut mid-cycle: the baked wrap has no click', () => {
  const n = RATE * 6, a = Float32Array.from({ length: n }, (_, i) => 0.5 * Math.sin(2 * Math.PI * 220.37 * i / RATE));
  assert.ok(!seamless(seamAt(a, RATE)), 'raw: a click at the wrap');
  assert.ok(seamless(seamAt(seamlessLoop(a, RATE), RATE)));
});

// every bed the scenes loop, decoded by ffmpeg (skipped where ffmpeg isn't installed)
const web = fileURLToPath(new URL('..', import.meta.url));
const manifest = JSON.parse(readFileSync(`${web}src/audio-manifest.json`, 'utf8')) as Record<string, { file: string; loop?: boolean; fade?: number }>;
const beds = Object.entries(manifest).filter(([k, m]) => m.loop || k.startsWith('amb_'));
const ffmpeg = spawnSync('ffmpeg', ['-version']).status === 0;
test('every bundled bed loops without a seam: no bigger a level change than the bed makes itself, no click', { skip: ffmpeg ? false : 'ffmpeg not installed' }, () => {
  assert.ok(beds.length >= 10, `beds found: ${beds.length}`);
  const bad: string[] = [], raws: string[] = [];
  for (const [name, m] of beds) {
    const r = spawnSync('ffmpeg', ['-v', 'error', '-i', `${web}assets/audio/${m.file}`, '-ac', '1', '-ar', String(RATE * 2), '-f', 'f32le', '-'], { maxBuffer: 64 << 20 });
    assert.equal(r.status, 0, `decoded ${m.file}`);
    const ch = new Float32Array(r.stdout.buffer, r.stdout.byteOffset, r.stdout.byteLength / 4);
    const s = seamAt(seamlessLoop(ch, RATE * 2, m.fade ? { fade: m.fade } : {}), RATE * 2);
    if (!seamless(s)) bad.push(`${name}: ${s.wrapDb.toFixed(2)} dB at the wrap (usual ${s.usualDb.toFixed(2)}), step ${s.step.toFixed(4)} (usual ${s.usualStep.toFixed(4)})`);
    // and the raw file, as it looped before: most beds fail here (that is the bug the baking fixes)
    raws.push(`${name} raw ${seamless(seamAt(ch, RATE * 2)) ? 'ok' : 'seam'}`);
  }
  assert.deepEqual(bad, []);
  assert.ok(raws.some(r => r.endsWith('seam')), `the check can see a seam: ${raws.join(', ')}`);
});

// a bed of people talking (the open-plan office) is recognisable: its voices and laughs come back each loop, so it
// plays only a recording long enough that the repeat isn't heard within half a minute
test('the office chatter bed loops no shorter than 18 s', () => {
  const takes = Object.entries(manifest).filter(([k]) => k.split('~')[0] === 'amb_office_day');
  assert.ok(takes.length >= 1);
  for (const [k, m] of takes) assert.ok((m as { duration?: number }).duration! >= 18, `${k}: ${m.file}`);
});
