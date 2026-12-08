// Codex and OpenCode readers: recorded sessions plus hand-made edge cases, normalised into the
// same schema as Claude Code's.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { writeFileSync, appendFileSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { openReader, freshEvents, CONTEXT_ROWS } from '../src/readers/index.ts';
import { normaliseClaude } from '../src/readers/claude.ts';
import { normaliseCodex, codexMeta, codexFirstPrompt, parseOutput, patchDiff } from '../src/readers/codex.ts';
import { normaliseOpenCode, openCodeFirstPrompt } from '../src/readers/opencode.ts';
import type { Event, ToolCall, ToolResult } from '../src/types/events.ts';
import { fixtureRows, fixtureJSON, fixtureText, tmp, id, kinds } from './helpers.ts';

const KINDS = new Set(['user_msg', 'agent_text', 'agent_final', 'tool_call', 'tool_result', 'question', 'answer', 'subagent_start', 'subagent_ack', 'subagent_end', 'turn_end']);
const TOOL_KINDS = new Set(['read', 'edit', 'execute', 'search', 'fetch', 'think', 'delegate', 'ask', 'other']);
function contract(ev: Event[]) {
  assert.ok(ev.length > 0);
  assert.equal(new Set(ev.map(e => e.key)).size, ev.length, 'keys unique');
  for (const e of ev) {
    assert.ok(KINDS.has(e.kind), e.kind);
    assert.equal(typeof e.t, 'number');
    if (e.kind === 'tool_call') { assert.ok(TOOL_KINDS.has(e.toolKind), e.toolKind); assert.equal(typeof e.title, 'string'); assert.ok(e.id); }
    if (e.kind === 'tool_result') { assert.equal(typeof e.ok, 'boolean'); assert.equal(typeof e.excerpt, 'string'); }
    if (e.kind === 'user_msg' || e.kind === 'agent_final') assert.ok(e.text.length > 0);
  }
}
const calls = (ev: Event[]) => ev.filter((e): e is ToolCall => e.kind === 'tool_call');
const results = (ev: Event[]) => ev.filter((e): e is ToolResult => e.kind === 'tool_result');

// ---------------------------------------------------------------- Codex
test('codex: two turns, a read, an edit (apply_patch through the shell), commands, replies', () => {
  const rows = fixtureRows('codex-two-turns.jsonl');
  const ev = normaliseCodex(rows, { redact: id }).events;
  contract(ev);
  assert.deepEqual(kinds(ev).filter(k => k === 'user_msg' || k === 'agent_final' || k === 'turn_end'), ['user_msg', 'agent_final', 'turn_end', 'user_msg', 'agent_final', 'turn_end']);
  const read = calls(ev).find(e => e.toolKind === 'read')!;
  assert.equal(read.title, 'Read temp.py');
  assert.deepEqual(read.locations, ['temp.py']);
  const edit = calls(ev).find(e => e.toolKind === 'edit')!;
  assert.equal(edit.diff!.path, 'temp.py');
  assert.match(edit.diff!.new, /\+ 32/);
  // the patch tool wasn't installed in that shell: the edit failed even though the command exited 0
  assert.equal(results(ev).find(e => e.id === edit.id)!.ok, false);
  assert.ok(results(ev).some(e => /212\.0 F/.test(e.excerpt) && e.ok));
  assert.ok(!ev.some(e => e.kind === 'user_msg' && /environment_context/.test(e.text)), 'context blocks are not the boss');
  assert.deepEqual(codexMeta(rows).cwd, '~/projects/weather');
  assert.match(String(codexFirstPrompt(rows)), /^temp\.py converts/);
});

test('codex: a colleague (spawn_agent) and its notification pair up; failures are failures', () => {
  const ev = normaliseCodex(fixtureRows('codex-subagent.jsonl'), { redact: id }).events;
  contract(ev);
  const start = ev.find(e => e.kind === 'subagent_start'), end = ev.find(e => e.kind === 'subagent_end');
  assert.ok(start && end && start.kind === 'subagent_start' && end.kind === 'subagent_end');
  assert.equal(end.id, start.id);
  assert.equal(end.status, 'completed');
  assert.ok(results(ev).some(e => e.ok === false));
  assert.equal(ev[ev.length - 1]!.kind, 'turn_end');
});

test('codex: a message typed during a turn is mid-task; a truncated rollout still reads', () => {
  const rows = fixtureRows('codex-two-turns.jsonl');
  const firstCall = rows.findIndex(r => r.payload?.type === 'function_call');
  const steer = { timestamp: rows[firstCall].timestamp, type: 'response_item', payload: { type: 'message', role: 'user', content: [{ type: 'input_text', text: 'wait, use 9/5 not 1.8' }] } };
  const ev = normaliseCodex([...rows.slice(0, firstCall), steer, ...rows.slice(firstCall)], { redact: id }).events;
  const msgs = ev.filter(e => e.kind === 'user_msg');
  assert.equal(msgs[0]!.midTask, undefined);
  assert.equal(msgs[1]!.midTask, true);
  assert.equal(msgs[2]!.midTask, undefined, 'the next turn starts fresh');
  // cut mid-turn: no reply yet, the last note stays a note
  const cut = normaliseCodex(rows.slice(0, 14), { redact: id }).events;
  assert.ok(!cut.some(e => e.kind === 'agent_final'));
});

test('codex: output formats and patches', () => {
  assert.deepEqual(parseOutput('Chunk ID: a\nWall time: 0.1 seconds\nProcess exited with code 2\nOriginal token count: 3\nOutput:\nboom\n'), { text: 'boom\n', exit: 2 });
  assert.deepEqual(parseOutput('{"output":"ok\\n","metadata":{"exit_code":0}}'), { text: 'ok\n', exit: 0 });
  assert.deepEqual(parseOutput('plain'), { text: 'plain', exit: null });
  assert.deepEqual(patchDiff('*** Begin Patch\n*** Update File: a.py\n@@\n x = 1\n-y = 2\n+y = 3\n*** End Patch'), { path: 'a.py', old: 'x = 1\ny = 2', new: 'x = 1\ny = 3', added: false });
  assert.deepEqual(patchDiff('*** Begin Patch\n*** Add File: b.py\n+print(1)\n*** End Patch'), { path: 'b.py', old: '', new: 'print(1)', added: true });
  assert.equal(patchDiff('nothing'), null);
});

// ---------------------------------------------------------------- OpenCode
test('opencode: the recorded session (glob, read, edit, write, bash, two turns)', () => {
  const doc = fixtureJSON('opencode-two-turns.json');
  const ev = normaliseOpenCode(doc, { redact: id }).events;
  contract(ev);
  assert.deepEqual(kinds(ev).filter(k => k === 'user_msg' || k === 'agent_final' || k === 'turn_end'), ['user_msg', 'agent_final', 'turn_end', 'user_msg', 'agent_final', 'turn_end']);
  assert.ok(!(ev[0] as { text: string }).text.startsWith('"'), 'shell quotes from `opencode run` are dropped');
  const edit = calls(ev).find(e => e.tool === 'edit')!;
  assert.match(edit.diff!.old, /lower\(\)/); assert.match(edit.diff!.new, /upper\(\)/);
  const write = calls(ev).find(e => e.tool === 'write')!;
  assert.equal(write.diff!.old, '');
  const read = results(ev).find(e => e.tool === 'read')!;
  assert.ok(!/<path>|<content>/.test(read.excerpt), 'the read wrapper is stripped');
  assert.match(read.excerpt, /^def shout/);
  assert.ok(results(ev).filter(e => e.toolKind === 'execute').every(e => e.ok));
  assert.match(String(openCodeFirstPrompt(doc)), /^shout\.py should/);
});

test('opencode: mid-task message, failing run, colleague, question, still-running tool and text', () => {
  const ev = normaliseOpenCode(fixtureJSON('opencode-midtask.json'), { redact: id }).events;
  contract(ev);
  const msgs = ev.filter(e => e.kind === 'user_msg');
  assert.deepEqual(msgs.map(m => !!m.midTask), [false, true, false]);
  const fail = results(ev).find(e => e.ok === false)!;
  assert.match(fail.excerpt, /1 failed/);
  const s = ev.find(e => e.kind === 'subagent_start'), en = ev.find(e => e.kind === 'subagent_end');
  assert.ok(s?.kind === 'subagent_start' && en?.kind === 'subagent_end');
  assert.equal(s.title, 'Check other parsers'); assert.equal(en.id, s.id);
  const q = ev.find(e => e.kind === 'question');
  assert.equal(q?.kind === 'question' && q.questions[0]!.options.length, 2);
  assert.ok(ev.some(e => e.kind === 'answer'));
  assert.equal(ev.filter(e => e.kind === 'turn_end').length, 1, 'the second turn is still running');
  const commit = calls(ev).find(e => /git commit/.test(e.command || ''));
  assert.ok(commit, 'a running tool shows its call');
  assert.ok(!results(ev).some(e => e.id === commit.id), '…but no result yet');
  assert.ok(!ev.some(e => /Committing/.test((e as { text?: string }).text || '')), 'text still streaming is held back');
});

test('readers never throw on junk', () => {
  assert.equal(normaliseCodex([null, 1, { type: 'response_item', timestamp: 'x', payload: null }], { redact: id }).events.length, 0);
  assert.equal(normaliseOpenCode({ messages: [null, { info: null }, { info: { role: 'user', time: { created: 1 } }, parts: [null] }] }, { redact: id }).events.length, 0);
  assert.equal(normaliseOpenCode(null, { redact: id }).events.length, 0);
});

test('a long session: later reads rebuild only the new rows (with context), and the new events are the same as a full read', () => {
  const path = join(tmp(), 'long.jsonl');
  // a session much longer than the context window: the fixture's turn many times over, with fresh ids
  const turn = fixtureText('claude-midturn.jsonl').trim().split('\n');
  const rows = (k: number) => turn.map(l => l.replace(/"(uuid|parentUuid|id|tool_use_id)":"([^"]+)"/g, (_m, f: string, v: string) => `"${f}":"${v}-${k}"`)).join('\n') + '\n';
  writeFileSync(path, Array.from({ length: Math.ceil((CONTEXT_ROWS * 2) / turn.length) }, (_, k) => rows(k)).join(''));
  const reader = openReader({ harness: 'claude', path }, { redact: id });
  const sent = new Set<string>();
  for (const e of reader.read().events) sent.add(e.key);
  // the agent works on in one long turn: new rows with no boss message among them (times still count from the session's first)
  const agentOnly = (k: number) => rows(k).trim().split('\n').filter(l => { const r = JSON.parse(l); return !(r.type === 'user' && typeof r.message?.content === 'string'); }).join('\n') + '\n';
  appendFileSync(path, agentOnly(9001) + agentOnly(9002));
  const later = freshEvents(reader.read().events, sent);
  const whole = normaliseClaude(readFileSync(path, 'utf8').trim().split('\n').map(l => JSON.parse(l)), { redact: id });
  assert.deepEqual(later.map(e => e.key), freshEvents(whole.events, sent).map(e => e.key), 'the same new events as a full read');
  assert.ok(later.length > 0, 'the new rows arrive');
  const byKey = new Map(whole.events.map(e => [e.key, e.t]));
  assert.ok(later.every(e => byKey.get(e.key) === e.t), 'with the same times as a full read');
});
