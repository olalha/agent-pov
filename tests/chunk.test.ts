// The chunker's moments: what the director gets per call.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { chunk, describeChunk, SALIENT } from '../src/director/chunk.ts';
import { normaliseClaude } from '../src/readers/claude.ts';
import type { Event } from '../src/types/events.ts';
import { fixtureRows, id } from './helpers.ts';

const events = normaliseClaude(fixtureRows('claude-midturn.jsonl'), { redact: id }).events;

test('chunker: salient events open their own chunk, failures and quiet gaps close one, a lone turn_end joins the reply', () => {
  let k = 0;
  const t = (t: number, kind: string, extra: Record<string, unknown> = {}) => ({ key: `k${k++}`, t, kind, ...extra }) as unknown as Event;
  const cs = chunk([t(0, 'user_msg', { text: 'go' }), t(1, 'tool_call'), t(1.5, 'tool_result', { ok: false }), t(2, 'tool_call'), t(5, 'tool_call'), t(6, 'agent_final', { text: 'done' }), t(6.1, 'turn_end')]);
  assert.deepEqual(cs.map(c => c.events.map(e => e.kind)), [['user_msg'], ['tool_call', 'tool_result'], ['tool_call'], ['tool_call'], ['agent_final', 'turn_end']]);
  cs.forEach((c, i) => { assert.equal(c.i, i); assert.equal(c.t0, c.events[0]!.t); assert.equal(c.t1, c.events[c.events.length - 1]!.t); });
  // n = the event's index in the whole stream (the director refers to events by it)
  assert.deepEqual(cs.flatMap(c => c.events.map(e => e.n)), [0, 1, 2, 3, 4, 5, 6]);
  // caps
  const many = Array.from({ length: 60 }, (_, i) => t(i * 0.1, 'tool_call'));
  assert.ok(chunk(many).every(c => c.events.length <= 25));
  assert.ok(SALIENT.has('user_msg') && !SALIENT.has('tool_call'));
});

test('chunker on the recording: every event in exactly one chunk, in order', () => {
  const cs = chunk(events);
  assert.equal(cs.reduce((a, c) => a + c.events.length, 0), events.length);
  const text = describeChunk(cs.find(c => c.events.some(e => e.kind === 'user_msg' && e.midTask))!);
  assert.match(text, /^#\d+ \+0\.0s BOSS \(interrupts while the dev works\)/m);
});

test('describe: a failed node:test run names the failing test, not the tail of the output', () => {
  const c = { t0: 0, events: [{ key: 'a', n: 4, t: 0, kind: 'tool_result', id: 'x', ok: false, excerpt: '✖ Korea: the weekend code (19.4ms)\nℹ pass 15\nℹ fail 1' }] } as never;
  assert.match(describeChunk(c), /FAILED: ℹ pass 15 \| ℹ fail 1 \| failing test: Korea: the weekend code$/);
});
