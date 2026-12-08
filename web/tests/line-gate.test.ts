// A random room event never cuts the dev off mid-sentence: it waits for the line to end, and a gag's reaction plays
// whole or not at all (src/line-gate.ts; the player asks it every frame).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { heldEvent, fitsNow, talking, lineLen, LINE_BEAT, HELD_MAX } from '../src/line-gate.ts';

/** A line from 5 s to 9 s; another scripted at `next` (Infinity: none). */
const at = (t: number, { next = Infinity, voice = false, waiting = true } = {}) =>
  ({ t, lineUntil: 9, voicePlaying: voice, sayWithin: (s: number) => next - t >= 0 && next - t < s, waiting });

test('an event due mid-line waits for the line and a beat, then goes', () => {
  const h = { kind: 'wait' as const, since: 6 };
  assert.equal(heldEvent(h, at(6)), 'hold');
  assert.equal(heldEvent(h, at(9 + LINE_BEAT / 2)), 'hold', 'a beat after the words');
  assert.equal(heldEvent(h, at(9 + LINE_BEAT + 0.01)), 'go');
});

test('a clip still playing past its planned end holds the event too', () => {
  assert.equal(heldEvent({ kind: 'wait', since: 6 }, at(11, { voice: true })), 'hold');
  assert.ok(talking(at(11, { voice: true })));
});

test('a scripted line about to start holds it until after that line', () => {
  assert.equal(heldEvent({ kind: 'wait', since: 10 }, at(12, { next: 13.5 })), 'hold');
  assert.equal(heldEvent({ kind: 'wait', since: 10 }, at(12, { next: 20 })), 'go');
});

test('the moment passed: the wait ended first, or it waited too long', () => {
  assert.equal(heldEvent({ kind: 'wait', since: 6 }, at(7, { waiting: false })), 'drop');
  assert.equal(heldEvent({ kind: 'work', since: 6 }, at(7, { waiting: true })), 'drop');
  assert.equal(heldEvent({ kind: 'wait', since: 6 }, { ...at(6 + HELD_MAX + 1), lineUntil: 6 + HELD_MAX + 1 }), 'drop');
});

test('a reaction plays whole or not at all: never over a line, never into the next one', () => {
  const len = lineLen({ parts: [{ dur: 1.2, gap: 0.3 }, { dur: 0.9, gap: 0 }] });
  assert.equal(len, 2.4);
  assert.equal(fitsNow(at(7), len), false, 'over the line under way');
  assert.equal(fitsNow(at(10, { next: 12 }), len), false, 'it would run into the next line');
  assert.equal(fitsNow(at(10, { next: 14 }), len), true);
});
