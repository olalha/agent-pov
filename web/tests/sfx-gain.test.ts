// Effects sit under the voice: every one-shot effect is turned down from its recording (the files are levelled like
// the voice lines), a scene's own sounds on the same scale. The measured check is in levels.test.ts.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { SFX_GAIN, DEFAULT_SFX_GAIN, sfxGain, ROOM_SFX_SCALE, roomGain, PULSE, PULSE_EDGE } from '../src/sfx-gain.ts';

test('no effect plays louder than its recording, the cues barely above the rest', () => {
  for (const [n, g] of Object.entries(SFX_GAIN)) assert.ok(g > 0 && g <= 0.6, `${n}: ${g}`);
  assert.ok(DEFAULT_SFX_GAIN <= 0.5);
  // the cues the viewer answers (the knock, a failing test) stand out by no more than ~3 dB over an ordinary effect
  for (const n of ['knock', 'error', 'ping', 'success']) assert.ok(20 * Math.log10(sfxGain(n) / DEFAULT_SFX_GAIN) <= 3, n);
  assert.equal(sfxGain('mosquito'), DEFAULT_SFX_GAIN);
});

test("a scene's own sounds play on the same scale as the rest", () => {
  assert.ok(ROOM_SFX_SCALE < 1);
  assert.equal(roomGain(0.8), DEFAULT_SFX_GAIN);
  // every scene plays its own sounds through roomGain (none at a raw gain)
  const dir = fileURLToPath(new URL('../src/scenes/', import.meta.url));
  const walk = (d: string): string[] => readdirSync(d).flatMap(f => (statSync(join(d, f)).isDirectory() ? walk(join(d, f)) : /\.(ts|js)$/.test(f) ? [join(d, f)] : []));
  const raw: string[] = [];
  for (const f of walk(dir)) for (const line of readFileSync(f, 'utf8').split('\n')) if (/\.play\??\.?\(/.test(line) && !/roomGain\(/.test(line)) raw.push(`${f.slice(dir.length)}: ${line.trim().slice(0, 80)}`);
  assert.deepEqual(raw, []);
});

test('the phone buzzes in pulses (bzz-bzz… bzz-bzz), cut from its steady take: each pulse inside the take, gaps between', () => {
  const p = PULSE.phone_buzz!;
  const TAKE = 1.3; // both phone_buzz takes: a flat tone for 1.3 s, then silence
  assert.ok(p.gates.length >= 2 && p.gates.every(([a, len]) => a >= 0 && len > 4 * PULSE_EDGE && a + len <= TAKE));
  assert.ok(p.gates.slice(1).every(([a], i) => a - (p.gates[i]![0] + p.gates[i]![1]) >= 0.1), 'a gap between pulses');
  const pairEnd = p.gates.at(-1)![0] + p.gates.at(-1)![1];
  assert.ok(p.again - pairEnd >= 0.4, 'a longer pause before the second pair');
});
