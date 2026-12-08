// The idle life (how the dev passes a wait, and Zen): Zen opens on a calm pastime already on screen; a game in play
// and a text thread carry on across Zen's stretches; a lost game now and then gets one more go; the food arrives at
// the door; a thread's steps wait while the eyes are away. Seeded simulations of whole visits (tools/zen-sim.ts).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { IdleLife } from '../src/idle-life.ts';
import { THREADS } from '../src/pastimes/pick.ts';
import { mulberry32 } from '../src/rng.ts';
import { SimLaptop, simulateZen } from '../tools/zen-sim.ts';

const quiet = { waiting: true, screenIn: () => Infinity };

test('Zen opens on the pastime already up since the tilt: it carries on from where it got to, at once', () => {
  const life = new IdleLife(mulberry32(1)), L = new SimLaptop();
  const run = life.prelude(L);
  assert.ok(['feed', 'order'].includes(run.kind), `a calm opening: ${run.kind}`);
  L.t = 0;
  life.open(L, { run, elapsed: 1.6 });
  assert.equal(life.mode, 'pastime');
  assert.equal(L.pastime?.run, run, 'the same pastime');
  assert.equal(L.started.at(-1)!.elapsed, 1.6, 'from where it got to');
  assert.equal(life.on?.run, run);
  // without a prelude: a calm one opens straight away, no wait for the eyes
  const fresh = new IdleLife(mulberry32(2)), M = new SimLaptop();
  fresh.open(M);
  assert.ok(M.pastime && ['feed', 'order'].includes(M.pastime.run.kind));
});

test('Zen\'s first minute: a pastime on screen from the start, the eyes on it, no stretch changes anything', () => {
  for (const seed of [1, 2, 3, 4, 5]) {
    const r = simulateZen(60, { seed });
    assert.equal(r.L.started[0]!.t, 0, 'on screen at the start');
    assert.ok(r.eyesAway < 12, `seed ${seed}: eyes away ${r.eyesAway.toFixed(1)} s of the first minute`);
  }
});

test('a stretch boundary in Zen keeps what is under way: a game in play, a thread mid-way', () => {
  const life = new IdleLife(mulberry32(7)), L = new SimLaptop();
  life.zen = true; life.start(L, 'snake');
  const run = L.pastime!.run;
  for (let k = 0; k < 50; k++) { life.frame(L, { ...quiet, dt: 0.1, eyesOn: true }); L.step(0.1, true); }
  life.stretch(0.99); // would be a look around if chosen afresh
  assert.equal(life.mode, 'pastime'); assert.equal(L.pastime!.run, run); assert.equal(life.on?.run, run);
  life.start(L, 'texts');
  const steps = life.steps.length;
  assert.ok(steps > 2);
  life.stretch(0.99);
  assert.equal(life.steps.length, steps, 'the thread\'s steps stay');
  // nothing under way: the stretch chooses again
  life.on = null; life.pending = null; life.mode = 'room';
  life.stretch(0.1);
  assert.equal(life.mode, 'pastime'); assert.ok(life.pending);
});

test('over whole Zen visits, no text thread is cut short by a stretch', () => {
  for (const seed of [1, 2, 3]) {
    const r = simulateZen(1800, { seed });
    // every message of every thread that began arrives (the last one may still be under way at the end)
    const begun = r.events.filter(e => e.what.startsWith('texting')).length;
    const got = r.L.texts.length, threadsSeen = new Set<string>();
    for (const m of r.L.texts) threadsSeen.add(m.with);
    assert.ok(begun >= 3, `seed ${seed}: some texting (${begun})`);
    // count by thread: a thread's messages arrive in its order, all of them
    const byStart: string[][] = []; let cur: string[] | null = null, lastT = -1e9;
    for (const m of r.L.texts) { if (!cur || m.t - lastT > 20) { cur = []; byStart.push(cur); } cur.push(m.text); lastT = m.t; }
    for (const msgs of byStart.slice(0, -1)) {
      const th = THREADS.find(x => x.messages[0]!.text === msgs[0]);
      assert.ok(th, `a thread starting "${msgs[0]}"`);
      assert.deepEqual(msgs, th!.messages.map(m => m.text), 'all of it, in order');
    }
    assert.ok(got > 0);
  }
});

test('one more go: a lost game is now and then played again, its score carried over; never more than three rounds', () => {
  let again = 0;
  for (const seed of [1, 2, 3, 4, 5, 6]) {
    const r = simulateZen(1200, { seed });
    const rounds = r.events.filter(e => e.what.startsWith('another round'));
    again += rounds.length;
    for (const s of r.L.started) if (s.run.round) { assert.ok(s.run.round <= 3); assert.ok(s.run.best != null || s.run.kind === 'mines'); }
  }
  assert.ok(again >= 6, `rounds in six 20-minute visits: ${again}`);
});

test('the food arrives: the room hears it as the tracker says "Arriving now", once per order', () => {
  for (const seed of [1, 2, 3, 4]) for (const place of ['home', 'office', 'orbit'] as const) {
    const r = simulateZen(1800, { seed, place });
    assert.ok(r.arrivals.length >= 1, `seed ${seed} ${place}: a delivery in half an hour`);
    for (const a of r.arrivals) {
      const s = [...r.L.started].reverse().find(x => x.t <= a)!;
      assert.equal(s.run.kind, 'order', 'during a look at the tracker');
      if (s.run.kind === 'order') assert.ok(s.run.arriveAt != null && a - s.t >= s.run.arriveAt - 0.2, 'not before the tracker says so');
    }
    assert.ok(r.life.pastimes.events.has('delivery'));
  }
});

test('a thread waits while the eyes are away, then carries on', () => {
  const life = new IdleLife(mulberry32(3)), L = new SimLaptop();
  life.start(L, 'texts');
  const first = life.steps[0]!.at;
  for (let k = 0; k < 100; k++) { life.frame(L, { ...quiet, dt: 0.1, eyesOn: false }); L.step(0.1, false); }
  assert.equal(L.texts.length, 0, 'nothing arrives unseen');
  assert.ok(life.steps[0]!.at - first > 9.9, 'the steps moved on with the clock');
  for (let k = 0; k < 600; k++) { life.frame(L, { ...quiet, dt: 0.1, eyesOn: true }); L.step(0.1, true); }
  assert.ok(L.texts.length > 0);
});

test('the wait ends (the boss is back): the pastime ends with it, and a new wait chooses afresh', () => {
  const life = new IdleLife(mulberry32(5)), L = new SimLaptop();
  life.stretch(0.1); assert.equal(life.mode, 'pastime');
  life.frame(L, { dt: 0.1, waiting: false, eyesOn: true, screenIn: () => 1 });
  assert.equal(life.mode, null); assert.equal(life.pending, null);
  life.stretch(0.9); assert.equal(life.mode, 'room');
});

test('Zen: after its first minute a finished pastime is more often followed by a look around the room than by the next one', () => {
  let next = 0, room = 0;
  for (let seed = 1; seed <= 12; seed++) {
    const rng = mulberry32(seed), life = new IdleLife(rng, 'home'), L = new SimLaptop();
    life.open(L, null);
    for (let t = 0, at = 1.5, i = 0; t < 1800; t += 0.1) {
      if (t >= at) { life.stretch(rng()); at += 55 + ((i * 37) % 30); i++; }
      const before = life.on, eyesOn = life.mode === 'pastime';
      life.frame(L, { dt: 0.1, eyesOn, ...quiet });
      L.step(0.1, eyesOn);
      if (!before || life.on === before || life.clock < life.openingUntil) continue;
      if (life.on && !(life.on.round > 1)) next++; // another round of a lost game is "one more go", not a new pastime
      else if (!life.on && life.mode === 'room') room++;
    }
  }
  assert.ok(room > next, `after a pastime: a look around ${room}, the next pastime ${next}`);
});
