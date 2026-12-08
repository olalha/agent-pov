// Zen: its sound menu is the usual one (the voice step: a pastime now and then gets a non-word sound); the laptop's
// pastimes wait while the dev's eyes are away; its timeline opens with a quiet stretch; every room says where the dev
// sits and how a delivery reaches them.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { holdPastimes } from '../src/pastime-hold.ts';
import { layerPicks } from '../src/sound-ui.ts';
import { setSetting } from '../src/settings.ts';
import { zenCues, ZEN_LENGTH } from '../src/zen-timeline.ts';
import { readFileSync, readdirSync } from 'node:fs';

test('the sound menu is one ladder everywhere, Zen too: three steps, the voice the top one (a pastime gets a sound there)', () => {
  setSetting('layers', 'voice');
  const html = layerPicks();
  assert.equal((html.match(/class="step"/g) || []).length, 3);
  assert.match(html, /data-layers="voice" role="radio" aria-checked="true"/);
  setSetting('layers', 'effects');
  assert.match(layerPicks(), /data-layers="effects" role="radio" aria-checked="true"/);
  setSetting('layers', 'voice');
});

test('while the eyes are away, the laptop\'s pastimes wait: the game, the feed, the delivery and the typing dots keep their place', () => {
  const L = { pastime: { t0: 10 }, textTyping: { from: 14, until: 15.8 } };
  let t = 20;
  const elapsed = () => [t - L.pastime.t0, L.textTyping.from - t, L.textTyping.until - t];
  const before = elapsed();
  for (let i = 0; i < 300; i++) { holdPastimes(L, 1 / 60); t += 1 / 60; }
  elapsed().forEach((v, i) => assert.ok(Math.abs(v - before[i]!) < 1e-9, `moved while away: ${v} vs ${before[i]}`));
  holdPastimes({ pastime: null, textTyping: null }, 1); // nothing on: nothing to hold
});

test('Zen\'s timeline: a stretch every 55–84 s for two hours, the first one quiet (no room event while it settles in)', () => {
  const cues = zenCues(), idle = cues.filter(c => c.type === 'idle');
  assert.equal(cues[0]!.type, 'camera'); assert.equal(cues.at(-1)!.t, ZEN_LENGTH);
  assert.equal(idle[0]!.quiet, true);
  assert.ok(idle.slice(1).every(c => !c.quiet), 'only the first is quiet');
  for (let i = 1; i < idle.length; i++) { const d = idle[i]!.t - idle[i - 1]!.t; assert.ok(d >= 54.9 && d <= 84.1, `${d}`); }
});

test('every room says where the dev sits (the pastimes fit it) and how the food reaches the dev', () => {
  const dir = new URL('../src/scenes/', import.meta.url);
  const rooms = readdirSync(dir, { withFileTypes: true }).filter(d => d.isDirectory()).map(d => d.name);
  assert.ok(rooms.length >= 7);
  for (const r of rooms) {
    const file = readdirSync(new URL(`${r}/`, dir)).find(f => /^index\.(ts|js)$/.test(f))!;
    const src = readFileSync(new URL(`${r}/${file}`, dir), 'utf8');
    assert.match(src, /\n  place: '(home|office|orbit)',/, `${r}: a place`);
    assert.match(src, /\n  arrival: \{ name: '\w+', shot: '\w+'/, `${r}: an arrival`);
  }
});
