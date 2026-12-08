// The narrator's loop guards (src/director/repeats.ts): a line close to one said lately is dropped, a doubled
// sentence collapses, and the gap between a wait's mutters grows.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { isRepeat, collapseDoubled, guardRepeats, overlap } from '../src/director/repeats.ts';
import { IDLE_TASK } from '../src/director/prompt.ts';
import { newState, applyPatch } from '../src/director/direct.ts';
import { idleGap } from '../src/server/follower.ts';
import type { Beat } from '../src/types/director.ts';

// made-up lines of the kind a looping narrator says again and again in one long wait
const KNOCK = "[deadpan] Someone at the door. Not answering. I live in the laptop now.";
const BOSS = '[sighs] The boss has gone quiet again. [mutters] Riveting, truly.';

test('a near repeat of a recent line is caught: same words, other punctuation or tags, or most of the words again', () => {
  assert.ok(isRepeat("[deadpan] Someone at the door. Not answering, I live in the laptop now.", [KNOCK]));
  assert.ok(isRepeat('[sighs] The boss went quiet again. [mutters] Riveting, truly.', [BOSS]));
  assert.ok(isRepeat('[sighs] The boss went quiet again. [mutters] Riveting, truly. Not checking the chat.', [BOSS]), 'a recent line with a tail added');
  assert.ok(overlap(KNOCK, BOSS) < 0.3);
});

test('different lines on the same subject are not repeats; short lines only when they are the same', () => {
  // two lines a few seconds apart while the agent works: related, but each says something of its own
  assert.ok(!isRepeat('[deadpan] Wrote the boss a whole essay on the date bug, with headings. [sighs] Hope they read past the title.',
    ['[sighs] Wrote the boss about the date bug. Sent. [deadpan] Read receipt pending, naturally.']));
  assert.ok(!isRepeat('Tests pass again.', ['Tests pass.']));
  assert.ok(isRepeat('Fine.', ['[sighs] Fine.']));
  assert.ok(!isRepeat('The build is green. Nobody clap.', ['The redeploy is done. Green on the dashboard.']));
});

test('a sentence said twice in a row inside a line is said once', () => {
  assert.equal(collapseDoubled('[mutters] Shocking, honestly. Not refreshing the chat. Not refreshing the chat.'), '[mutters] Shocking, honestly. Not refreshing the chat.');
  assert.equal(collapseDoubled('No. No. No.'), 'No.');
  assert.equal(collapseDoubled('Run it. Then run it again.'), 'Run it. Then run it again.');
});

test('guardRepeats: a repeated line leaves its beat (the look and the sound stay); repeats within one batch count too', () => {
  const beats: Beat[] = [
    { at: 2, camera: 'door', sfx: 'creak', say: { text: "[deadpan] Someone at the door. Not answering, I live in the laptop now." } },
    { at: 10, say: { text: 'The neon sign buzzes like it owes me money.' } },
    { at: 20, say: { text: '[mutters] The neon sign buzzes like it owes me money.' } },
    { at: 30, say: { text: 'Coffee. Coffee.' } },
  ];
  const { beats: out, dropped } = guardRepeats(beats, ['Something else entirely.', KNOCK]);
  assert.equal(dropped, 2);
  assert.deepEqual(out[0], { at: 2, camera: 'door', sfx: 'creak' });
  assert.equal(out[1]!.say?.text, 'The neon sign buzzes like it owes me money.');
  assert.equal(out[2]!.say, undefined);
  assert.equal(out[3]!.say?.text, 'Coffee.');
  // a reviewed line is left to its own "said lately" rule
  const ph: Beat[] = [{ at: 0, say: { text: '', phrase: 'a1-3' } }];
  assert.deepEqual(guardRepeats(ph, []).beats, ph);
});

test('the wait prompt says what was already said in this wait and when the room last knocked; silence is a good wait', () => {
  const s = newState();
  applyPatch(s, null, [{ at: 0, sfx: 'knock', say: { text: KNOCK } }], 100);
  const p = IDLE_TASK(s, 40, '', 'improv', '', '', { now: 220, said: [KNOCK] });
  assert.match(p, /room events you caused: a knock 2 min ago/);
  assert.match(p, /already said in this wait: "\[deadpan\] Someone at the door/);
  assert.match(p, /or says nothing\. At most ONE line, about something new/);
  assert.match(p, /A knock means someone IS there/);
  const r = IDLE_TASK(s, 40, '', 'repertoire', '', '', { now: 220, said: ['x'] });
  assert.match(r, /a knock 2 min ago/);
  assert.match(r, /already said in this wait: "x"/);
  // without a wait so far, nothing extra
  assert.doesNotMatch(IDLE_TASK(newState(), 40), /already said in this wait/);
});

test('idle calls thin out as one wait goes on: 45 s, about a minute, then every 90 s', () => {
  assert.deepEqual([0, 1, 2, 3, 9].map(n => idleGap(45000, n) / 1000), [45, 67.5, 90, 90, 90]);
});
