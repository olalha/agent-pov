// Voice text preparation (src/director/voice-text.ts): one step for every line that gets spoken.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { prepareVoiceText, thoughts, wordFixes, emphasis, GAP } from '../src/director/voice-text.ts';

test('split delivery: each thought is its own clip; the boss\'s quoted words are set apart, longer', () => {
  const p = prepareVoiceText("[sighs] 'It's a mess.' Then 'go.' Not even a please.");
  assert.deepEqual(p.chunks.map(c => c.text), ["'It's a mess.'", "Then 'go.'", 'Not even a please.']);
  assert.deepEqual(p.chunks.map(c => c.gap), [GAP.quote, GAP.thought, 0]);
  assert.equal(p.caption, "[sighs] 'It's a mess.' Then 'go.' Not even a please.", 'the caption keeps the tag for display');
  const dash = prepareVoiceText('Fine! Reading all of it, because last time — oh NO. Money in FLOATS?!');
  assert.deepEqual(dash.chunks.map(c => c.text), ['Fine!', 'Reading all of it, because last time', 'Oh NO.', 'Money in FLOATS?!']);
});

test('tags: kept for a model that reads them, dropped (their place a pause) for one that doesn\'t', () => {
  assert.deepEqual(prepareVoiceText('[sighs] Not again. [groans] Fine.', { tags: true }).chunks.map(c => c.text), ['[sighs] Not again.', '[groans] Fine.']);
  assert.deepEqual(prepareVoiceText('[sighs] Not again. [groans] Fine.').chunks.map(c => c.text), ['Not again.', 'Fine.']);
  assert.deepEqual(prepareVoiceText('[sighs]').chunks, [], 'a tag alone: nothing to say on a model without tags');
});

test('words: colleague, never subagent, in the caption and the speech alike', () => {
  assert.equal(wordFixes('Off to the subagent. Two sub-agents. SUBAGENT'), 'Off to the colleague. Two colleagues. COLLEAGUE');
  const p = prepareVoiceText('Subagent time. Let it find the bugs.');
  assert.equal(p.caption, 'Colleague time. Let it find the bugs.');
  assert.equal(p.chunks[0]!.text, 'Colleague time.');
});

test('emphasis by personality; pronunciation only (numbers and times as words)', () => {
  assert.equal(emphasis('LEFT?!?!?! Really!!!!', 'expressive'), 'LEFT?!? Really!!!');
  assert.equal(emphasis('LEFT?!?! Really!!!', 'calm'), 'LEFT? Really!');
  assert.deepEqual(prepareVoiceText('It is 02:31. Ten files.').chunks.map(c => c.text), ["It is two thirty-one.", 'Ten files.']);
});

test('thoughts: a reply after a closing quote is a new thought; empty and tag-only pieces never stand alone', () => {
  assert.deepEqual(thoughts("'Move it left.' Left. Of course.").map(t => [t.text, t.quote]), [["'Move it left.'", true], ['Left.', false], ['Of course.', false]]);
  assert.deepEqual(thoughts('[mutters] Fine.').map(t => t.text), ['[mutters] Fine.']);
  assert.deepEqual(prepareVoiceText('').chunks, []);
  assert.deepEqual(thoughts('B. Halvorsen is asleep. Dr. Who too.').map(t => t.text), ['B. Halvorsen is asleep.', 'Dr. Who too.'], 'initials and abbreviations don\'t end a thought');
});

test('clauses: a semicolon and the commas of a long sentence are breaks too (a shorter breath); quotes and short sentences stay whole', () => {
  assert.deepEqual(thoughts("Hi, I'm the one at the keyboard; I'll tell you what the agent is doing and why, as we go.").map(t => [t.text, !!t.clause]),
    [["Hi, I'm the one at the keyboard;", true], ["I'll tell you what the agent is doing and why,", true], ['as we go.', false]]);
  assert.deepEqual(thoughts('Fine, whatever, ship it.').map(t => t.text), ['Fine, whatever, ship it.'], 'a short sentence stays one thought');
  assert.deepEqual(thoughts("'Move it left, then right, then back where it was, please.' Sure.").map(t => t.text), ["'Move it left, then right, then back where it was, please.'", 'Sure.'], 'a quote stays whole');
  const p = prepareVoiceText("Hi, I'm the one at the keyboard; I'll tell you what the agent is doing and why, as we go.");
  assert.deepEqual(p.chunks.map(c => c.gap), [GAP.clause, GAP.clause, 0]);
});
