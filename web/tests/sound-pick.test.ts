// Which recording a sound plays as: the boss's ping keeps one take per room (the one its viewers know), and the texts'
// received sound is a sound of its own, never a take of the boss's ping, in any room.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { variantOf, VARIANTS, SoundVariety, SPREAD_DB, SPREAD_RATE } from '../src/sound-pick.ts';
import { mulberry32 } from '../src/rng.ts';

test('a text from Mum never sounds like the boss: text_in is its own recording, none of the boss\'s takes', () => {
  const boss = VARIANTS.ping!;
  assert.ok(boss.length >= 2 && !boss.some(k => /received/.test(k)), `the boss's takes: ${boss}`);
  for (const scene of ['nightshift', 'afterhours', 'closet', 'orbital', 'openplan', 'skyscraper', 'coworking']) {
    const ping = variantOf('ping', scene), text = variantOf('text_in', scene);
    assert.ok(boss.includes(ping), `${scene}: the boss pings with a boss take`);
    assert.notEqual(text, ping, `${scene}: the text and the boss differ`);
    for (let k = 0; k < 5; k++) assert.equal(variantOf('ping', scene, mulberry32(k)), ping, `${scene}: one boss ping per room`);
  }
});

test('each room has its own boss ping', () => {
  const own: Record<string, string> = { nightshift: 'ping', closet: 'ping~c3-boss-ping-1', orbital: 'ping~c3-boss-ping-2', openplan: 'ping~c3-boss-ping-2', coworking: 'ping~c3-boss-ping-2' };
  for (const [scene, take] of Object.entries(own)) assert.equal(variantOf('ping', scene), take, scene);
});

test('a varied sound: every take before one comes round again, never the same twice in a row, the same order on every page', () => {
  const takes = { creak: ['creak~a', 'creak~b', 'creak~c', 'creak~d'], ping: ['ping', 'ping~x'], knock: ['knock'] };
  const v = new SoundVariety(takes), seq = Array.from({ length: 200 }, () => v.take('creak', 'nightshift'));
  for (let i = 1; i < seq.length; i++) assert.notEqual(seq[i], seq[i - 1], `the same take twice at ${i}`);
  for (let i = 0; i + 4 <= seq.length; i += 4) assert.equal(new Set(seq.slice(i, i + 4)).size, 4, `round ${i / 4}: ${seq.slice(i, i + 4)}`);
  const again = new SoundVariety(takes);
  assert.deepEqual(Array.from({ length: 200 }, () => again.take('creak', 'nightshift')), seq, 'a fresh page plays the same order');
  assert.equal(v.take('knock', 'nightshift'), 'knock');
});

test('the shipped foley has takes to vary (the creak, the sip, the mug, the sneeze); the boss and the results stay one recording per room', () => {
  for (const s of ['creak', 'sip', 'mug_down', 'sneeze']) assert.ok((VARIANTS[s]?.length ?? 0) >= 2, `${s}: ${VARIANTS[s]}`);
  assert.ok(VARIANTS.creak!.length >= 4, `creak takes: ${VARIANTS.creak}`);
  const v = new SoundVariety();
  for (const scene of ['nightshift', 'orbital', 'coworking']) for (const s of ['ping', 'success', 'error', 'msg_send'])
    for (let k = 0; k < 6; k++) assert.equal(v.take(s, scene), variantOf(s, scene), `${scene}/${s}`);
});

test('each play spreads a little in level (±1 dB) and pitch (±4 %); the steady signals keep their level', () => {
  const v = new SoundVariety(), db = (g: number) => 20 * Math.log10(g);
  const sips = Array.from({ length: 300 }, () => v.spread('sip'));
  assert.ok(sips.every(x => Math.abs(db(x.gain)) <= SPREAD_DB + 1e-9 && Math.abs(x.rate - 1) <= SPREAD_RATE + 1e-9));
  assert.ok(Math.max(...sips.map(x => db(x.gain))) > 0.7 && Math.min(...sips.map(x => db(x.gain))) < -0.7, 'both ways');
  assert.ok(Array.from({ length: 50 }, () => v.spread('ping')).every(x => x.gain === 1));
});
