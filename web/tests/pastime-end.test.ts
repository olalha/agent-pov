// A pastime outlives no wait: when a real screen takes the front (the boss's message, the agent's next command), the game
// stops where it is and none of its sounds play over the work (the demo's mines game clicked on under the commit and push).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Laptop } from '../src/laptop.ts';
import { Pastimes } from '../src/pastimes/pick.ts';
import { mulberry32 } from '../src/rng.ts';

/** The real laptop with no canvas (its drawing is never called: update(…, { draw: false })). */
function bareLaptop(): { L: Laptop; heard: Array<[number, string, string | null]> } {
  const L = Object.create(Laptop.prototype) as Laptop;
  Object.assign(L, { pays: [], toasts: [], popups: [], wall: 0, t: 0, textLook: { av: '♥', color: '#2a6b4a' }, textWith: 'Home' });
  L.reset();
  const heard: Array<[number, string, string | null]> = [];
  L.onPastimeSound = (n) => heard.push([L.t, n, L.focal]);
  return { L, heard };
}
const step = (L: Laptop, sec: number) => { for (let k = 0; k < sec * 20; k++) L.update(0.05, { draw: false }); };

test('a game in play stops when the boss\'s message comes up: no click, no boom over the chat or the work after it', () => {
  for (const seed of [1, 2, 3, 4, 5]) {
    const { L, heard } = bareLaptop();
    const run = new Pastimes(mulberry32(seed), 'home').run('mines', 0);
    L.startPastime(run);
    step(L, 6);
    assert.ok(heard.length > 0, 'the game sounds while it is in front');
    const before = heard.length;
    L.chatBoss('great, ship it, thanks');
    L.show({ app: 'git', cmd: 'git commit -m "ship"', lines: [['[main 1a2b3c] ship', 'ok']], ok: true } as never);
    step(L, run.length + 10);
    assert.equal(L.pastime, null, 'the pastime is over once a real screen is in front');
    assert.ok(heard.slice(before).every(([t]) => t < 6.06), `seed ${seed}: nothing of the game after the boss's message (${heard.slice(before).map(([t, n]) => `${n}@${t.toFixed(1)}`).join(' ')})`);
  }
});

test('the texts sound only while they are in front: the boss\'s message cuts the "…" and nothing of the thread plays over it', () => {
  const { L, heard } = bareLaptop();
  L.textsWith('Mum', { av: 'M', color: '#a33' });
  L.text('them', 'Are you eating properly');
  step(L, 4);
  assert.ok(heard.some(([, n]) => n === 'text_in'), 'a text from them sounds as its bubble shows');
  L.text('me', 'Yes. Mostly. Define properly');
  step(L, 0.5);
  L.textTypingFor(3);
  L.chatBoss('back: one more thing');
  step(L, 20);
  assert.equal(L.focal, 'chat');
  assert.equal(L.textTyping, null, 'their "…" goes with the thread');
  assert.ok(heard.every(([, , f]) => f === 'texts'), `every text sound with the texts in front (${heard.map(([t, n, f]) => `${n}@${t.toFixed(1)}:${f}`).join(' ')})`);
});

test('a pastime window that comes up again (a Zen stretch, the next pastime) still sounds: only a real screen ends it', () => {
  const { L, heard } = bareLaptop();
  const p = new Pastimes(mulberry32(9), 'home');
  L.startPastime(p.run('snake', 0));
  step(L, 3);
  L.startPastime(p.run('typing', 3));
  step(L, 6);
  assert.ok(L.pastime && L.pastime.run.kind === 'typing' && heard.some(([t]) => t > 3.2), 'the next pastime plays with its sounds');
});
