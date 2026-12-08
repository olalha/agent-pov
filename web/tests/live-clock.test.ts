// The page's clocks (src/live-clock.ts): live, the laptop keeps the wall clock's pace and level with the server's
// stamps; a replay's playhead keeps real time through seeks, rate changes and frame-stepped captures.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { liveLag, keepsPace, ReplayClock, clockSync, slewStep, CLOCK_SLEW } from '../src/live-clock.ts';

test('live: the laptop keeps the wall clock\'s pace on a slow device; a long gap is crossed silently', () => {
  // 60 fps: the stage's dt covers it
  assert.equal(liveLag(100.016, 100, 0.016), null);
  // 3 fps on a slow machine: the stage gives 0.1 s of a 0.33 s frame; the laptop catches up the rest, with its sounds
  const slow = liveLag(100.33, 100, 0.1)!;
  assert.ok(Math.abs(slow.by - 0.23) < 1e-9 && slow.silent === false);
  // the tab was away for 40 s: crossed at once, silently (a seek)
  const away = liveLag(140, 100, 0.1)!;
  assert.ok(Math.abs(away.by - 39.9) < 1e-9 && away.silent === true);
  // ahead or level: nothing to do
  assert.equal(liveLag(99, 100, 0.1), null);
});

test('every episode keeps real time: at 4 frames a second the playhead and its laptop still move at a second a second', () => {
  assert.ok(keepsPace({ live: true, manual: false }) && keepsPace({ live: false, manual: false }), 'live and every replay (the demo, a saved view, Zen, an export)');
  assert.ok(keepsPace({ live: true, manual: true }) && !keepsPace({ live: false, manual: true }), 'only a frame-stepped replay capture keeps frame time');
  // the demo on a slow renderer: the stage gives at most 0.1 s a frame, the playhead reads the wall clock, the laptop
  // catches up the rest (with its sounds: no frame is long enough to be crossed silently)
  const clock = new ReplayClock();
  let now = 5000, laptop = 0, silent = 0, t = 0;
  clock.anchor(0, now);
  for (let k = 0; k < 40; k++) { now += 250; const dt = 0.1; t = clock.time(now); const lag = liveLag(t, laptop, dt); laptop += dt + (lag?.by ?? 0); if (lag?.silent) silent++; }
  assert.ok(Math.abs(t - 10) < 1e-9, `the playhead at ${t.toFixed(2)} s after 10 s of wall time`);
  assert.ok(Math.abs(laptop - t) < 0.1, `the laptop at ${laptop.toFixed(2)} s`);
  assert.equal(silent, 0, 'a slow frame keeps its sounds');
});

test('a replay\'s clock: a seek or a play starts from there, a new rate keeps the place, a frame-stepped capture moves by its frames', () => {
  const c = new ReplayClock();
  c.anchor(0, 0);
  assert.equal(c.time(2000), 2);
  // a seek to 90 s at wall 2 s (or a play after a pause there): it goes on from 90 s, no jump back
  c.anchor(90, 2000);
  assert.equal(c.time(2000), 90); assert.equal(c.time(3500), 91.5);
  // half speed from 91.5 s on
  c.setRate(0.5, 91.5, 3500);
  assert.equal(c.time(5500), 92.5);
  // frame-stepped (the wall clock is ignored): exact steps, however long each takes to draw
  c.setRate(1, 92.5, 5500);
  assert.equal(c.time(60000, 1 / 30), 92.5 + 1 / 30);
  assert.ok(Math.abs(c.time(90000, 1 / 30) - (92.5 + 2 / 30)) < 1e-9);
  // and leaving that mode carries on from the last step, without a jump
  assert.ok(Math.abs(c.time(91000) - (92.5 + 2 / 30 + 1)) < 1e-9);
});

test('live: the page\'s clock keeps level with the server\'s stamps: a big gap at once, a small one slewed in, never back', () => {
  // the page started its clock when the hello arrived, 3.8 s after the server's (the history was read first)
  assert.deepEqual(clockSync(0.01, 3.8), { jump: 3.79, slew: 0 });
  // a little behind: slewed in at 10 % over the next frames, so nothing on screen skips
  const s = clockSync(10, 10.4);
  assert.ok(s.jump === 0 && Math.abs(s.slew - 0.4) < 1e-9);
  let left = s.slew, page = 10, server = 10.4;
  for (let k = 0; k < 600 && left > 1e-9; k++) { const step = slewStep(left, 1 / 60); assert.ok(step <= CLOCK_SLEW / 60 + 1e-12); left -= step; page += 1 / 60 + step; server += 1 / 60; }
  assert.ok(Math.abs(page - server) < 1e-6, `level after the slew (${(server - page).toFixed(4)} s apart)`);
  // a stamp only looks older than the server's clock (transit): ahead or level, the page never moves back
  assert.deepEqual(clockSync(12, 11.2), { jump: 0, slew: 0 });
  assert.deepEqual(clockSync(12, 12.03), { jump: 0, slew: 0 });
});
