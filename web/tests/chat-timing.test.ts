// The dev's chat message: typed into the input, sent when the last character is in (one send sound), then ✓, ✓✓.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { sentAt, sendsIn, arrivalsIn, draftAt, ticksAt, bubbleSlot, BUBBLE } from '../src/chat-timing.ts';
import { PACE } from '../../src/shared/screen.ts';

const mine = { who: 'me', text: 'All 10 tests pass.', t0: 5, cps: PACE.typeCps };   // 18 characters at 36/s: 0.5 s
const boss = { who: 'boss', text: 'go', t0: 2 };

test('the dev\'s message is sent when the typing ends; the boss\'s lands at once', () => {
  assert.equal(sentAt(mine), 5.5);
  assert.equal(sentAt(boss), 2);
});

test('exactly one send per typed message, in the frame that crosses it', () => {
  let sends = 0;
  for (let t = 0; t < 8; t += 1 / 60) sends += sendsIn([mine, boss], t, t + 1 / 60);
  assert.equal(sends, 1);
  assert.equal(sendsIn([mine], 5.49, 5.5), 1);
  assert.equal(sendsIn([mine], 5.5, 5.6), 0);
  assert.equal(sendsIn([boss], 0, 10), 0, 'the boss\'s messages make no send sound');
});

test('the input shows the draft while typing, then empties', () => {
  assert.equal(draftAt([mine], 4.9), null);
  assert.equal(draftAt([mine], 5.25)?.typed, 'All 10 te');
  assert.equal(draftAt([mine], 5.5), null);
});

test('the bubble gets ✓ after 0.3 s and ✓✓ after 0.9 s', () => {
  assert.equal(ticksAt(mine, 5.7), '');
  assert.equal(ticksAt(mine, 5.9), '✓');
  assert.equal(ticksAt(mine, 6.5), '✓✓');
});

test('a text from them sounds once, on the frame its bubble shows (never before it); the dev\'s own never counts', () => {
  const them = { who: 'them', text: 'It\'s ticking', t0: 7.25 };
  let n = 0, at = -1;
  for (let t = 0; t < 10; t += 1 / 60) { const k = arrivalsIn([mine, them], t, t + 1 / 60); if (k && at < 0) at = t + 1 / 60; n += k; }
  assert.equal(n, 1);
  assert.ok(at >= 7.25 && at < 7.25 + 1 / 60 + 1e-9, `on its frame (${at.toFixed(3)})`);
});

test('the ticks under a message of mine never land on the next bubble\'s name label', () => {
  // bands of 9-px text drawn with a middle baseline: centre ± half
  const band = (c: number) => [c - BUBBLE.half, c + BUBBLE.half] as const;
  const apart = (a: readonly [number, number], b: readonly [number, number]) => a[1] <= b[0] || b[1] <= a[0];
  for (const bh of [26, 40, 64, 120]) {
    const older = bubbleSlot(bh, true);
    // slots are laid bottom-up: the newer bubble's slot starts one step below the older one's
    const next = older.step + bubbleSlot(30, false).label;
    assert.ok(apart(band(older.ticks), band(next)), `bubble height ${bh}: ticks ${older.ticks} vs label ${next}`);
    // and clear of the input under the newest one: the newest slot ends 4 px above the input's top
    assert.ok(band(older.ticks)[1] <= older.step + 4, `bubble height ${bh}: ticks clear of the input`);
  }
  // a message without ticks keeps the old spacing
  assert.equal(bubbleSlot(40, false).step, 40 + BUBBLE.gap);
});
