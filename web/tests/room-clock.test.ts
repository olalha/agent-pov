// The room's own clock: events spread through a wait and widening, people late in a long one, now and then a small
// sound while the agent works, Zen quiet at first; the same replay gives the same room whatever the frame rate.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { RoomClock, CAP, AFTER_ANY, type RoomDue, type RoomFrame } from '../src/room-clock.ts';

type Phase = { from: number; to: number; waiting: boolean; waitLen?: number };
/** Run a clock over phases at `fps`; the cue index moves on at each phase start (as the player's would). */
function run(phases: Phase[], { fps = 60, zen = false, seed = 1 } = {}): Array<RoomDue & { t: number }> {
  const c = new RoomClock(seed), out: Array<RoomDue & { t: number }> = [];
  c.reset(0, 0);
  for (let i = 0; i < phases.length; i++) {
    const p = phases[i]!;
    for (let t = p.from; t < p.to; t += 1 / fps) {
      const f: RoomFrame = { t, waiting: p.waiting, zen, pos: i * 3, ...(p.waitLen != null ? { waitLen: p.waitLen } : {}) };
      const d = c.tick(f); if (d) { out.push({ ...d, t }); c.heard(t); }
    }
  }
  return out;
}

test('a long wait on the boss: the first event once the dev has settled, then one every one to three minutes as the wait goes on', () => {
  for (const seed of [1, 2, 3, 4, 5]) {
    const ev = run([{ from: 0, to: 30, waiting: false }, { from: 30, to: 630, waiting: true }], { seed }).filter(e => e.kind === 'wait');
    assert.ok(ev.length >= 5, `seed ${seed}: ${ev.length} room events in a 10-min wait`);
    assert.ok(ev[0]!.t - 30 >= 4 && ev[0]!.t - 30 <= 14.1, `seed ${seed}: the first ${(ev[0]!.t - 30).toFixed(1)} s in (never on the lean back)`);
    const gaps = ev.slice(1).map((e, i) => e.t - ev[i]!.t);
    assert.ok(gaps.every(g => g >= 59.9 && g <= CAP + 0.1), `seed ${seed}: gaps ${gaps.map(g => g.toFixed(0)).join(' ')}`);
    assert.ok(ev.every((e, i) => Math.abs(e.into - (e.t - 30)) < 0.05 && (i === 0 || e.into > ev[i - 1]!.into)), 'each says how far into the wait it is (people come late)');
  }
});

test('a short wait of known length (a replay\'s): one event inside it, after the dev sat back, or none', () => {
  let none = 0;
  for (let seed = 1; seed <= 40; seed++) {
    const ev = run([{ from: 0, to: 20, waiting: false }, { from: 20, to: 32, waiting: true, waitLen: 12 }, { from: 32, to: 40, waiting: false }], { seed }).filter(e => e.kind === 'wait');
    assert.ok(ev.length <= 1, `seed ${seed}: ${ev.length} events in a 12 s wait`);
    if (!ev.length) { none++; continue; }
    assert.ok(ev[0]!.t >= 23 - 0.02 && ev[0]!.t <= 29.02, `seed ${seed}: at ${(ev[0]!.t - 20).toFixed(1)} s into the 12 s wait`);
  }
  assert.ok(none >= 2 && none <= 18, `some waits pass with nothing (${none} of 40)`);
});

test('while the agent works: a small sound every three to six minutes, never more', () => {
  for (const seed of [1, 2, 3]) {
    const ev = run([{ from: 0, to: 1200, waiting: false }], { seed });
    assert.ok(ev.every(e => e.kind === 'work') && ev.length >= 3 && ev.length <= 7, `seed ${seed}: ${ev.length} in 20 min of work`);
    assert.ok(ev.slice(1).every((e, i) => e.t - ev[i]!.t >= 179.9), 'at least three minutes apart');
  }
});

test('Zen: a quiet first minute, then a room event every 45–90 s; nothing "at work"', () => {
  const ev = run([{ from: 0, to: 900, waiting: true }], { zen: true });
  assert.ok(ev.every(e => e.kind === 'wait'));
  assert.ok(ev[0]!.t >= 57 && ev[0]!.t <= 87.1, `the first at ${ev[0]!.t.toFixed(0)} s`);
  const gaps = ev.slice(1).map((e, i) => e.t - ev[i]!.t);
  assert.ok(gaps.every(g => g >= 44.9 && g <= 90.1) && ev.length >= 9, `${ev.length} in 15 min, gaps ${gaps.map(g => g.toFixed(0)).join(' ')}`);
});

test('the same replay plays the same room at 60, 30 and 24 frames a second (no draw depends on the frame rate)', () => {
  const phases: Phase[] = [{ from: 0, to: 200, waiting: false }, { from: 200, to: 212, waiting: true, waitLen: 12 }, { from: 212, to: 400, waiting: false }, { from: 400, to: 800, waiting: true }];
  const a = run(phases, { fps: 60 }), b = run(phases, { fps: 30 }), c = run(phases, { fps: 24 });
  assert.ok(a.length >= 4);
  for (const o of [b, c]) {
    assert.deepEqual(o.map(e => e.kind), a.map(e => e.kind));
    assert.ok(o.every((e, i) => Math.abs(e.t - a[i]!.t) < 0.1), 'each within a frame');
  }
});

test('a narrated room event counts: the next one keeps its distance; a wait\'s length that comes a moment late is used', () => {
  const c = new RoomClock(3); c.reset(0, 0);
  let t = 0; const tick = (f: Partial<RoomFrame>) => c.tick({ t, waiting: true, pos: 1, ...f });
  tick({}); const first = c.next;
  c.heard(t + 1);
  assert.ok(c.next >= Math.max(first, 1 + AFTER_ANY) - 1e-9, 'pushed past the narrated one');
  const d = new RoomClock(3); d.reset(0, 0);
  d.tick({ t: 10, waiting: true, pos: 1 });
  d.tick({ t: 10.5, waiting: true, pos: 1, waitLen: 11 });
  assert.ok(d.next === Infinity || (d.next >= 13 && d.next <= 15.01), `planned inside the 11 s wait (${d.next})`);
});
