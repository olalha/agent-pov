// The reading side of a live follow: incremental, byte-safe tails, and key-based diffing so every
// event is sent exactly once even when a late row sorts in before rows already sent.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { writeFileSync, appendFileSync, unlinkSync, renameSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { JsonlTail, openReader, freshEvents, settledCount } from '../src/readers/index.ts';
import { normaliseClaude } from '../src/readers/claude.ts';
import type { Event } from '../src/types/events.ts';
import { fixtureText, fixtureJSON, tmp, id } from './helpers.ts';

test('tail: only new bytes, partial lines carried over, a multi-byte character split across writes', () => {
  const f = join(tmp(), 's.jsonl');
  const euro = Buffer.from('{"b":"€"}\n'); // € is three bytes
  writeFileSync(f, '{"a":1}\n{"b"');
  const t = new JsonlTail(f);
  assert.deepEqual(t.read().rows, [{ a: 1 }]);
  appendFileSync(f, euro.subarray(4, 7)); // now stop inside the €
  assert.equal(t.read().added, 0);
  appendFileSync(f, euro.subarray(7));
  const r = t.read();
  assert.equal(r.added, 1);
  assert.deepEqual(r.rows[1], { b: '€' });
});

test('tail: a broken line is skipped and reported; a replaced (shorter) file starts over; a missing file says GONE', () => {
  const f = join(tmp(), 's.jsonl');
  const errs: string[] = [];
  writeFileSync(f, '{"a":1}\nnot json\n{"c":3}\n');
  const t = new JsonlTail(f, { onError: (e) => errs.push(e) });
  assert.equal(t.read().rows.length, 2);
  assert.equal(errs.length, 1);
  writeFileSync(f, '{"z":0}\n');
  const r = t.read();
  assert.equal(r.replaced, true);
  assert.deepEqual(r.rows, [{ z: 0 }]);
  renameSync(f, f + '.x');
  assert.throws(() => t.read(), (e: NodeJS.ErrnoException) => e.code === 'GONE');
});

// the fixture fed line by line in file order (as Claude Code writes it), the follower polling after each
test('reader: every event exactly once, including the late mid-task row; held-back notes become the reply', () => {
  const lines = fixtureText('claude-midturn.jsonl').split('\n').filter(Boolean);
  const f = join(tmp(), 's.jsonl');
  writeFileSync(f, '');
  const src = openReader({ harness: 'claude', path: f }, { redact: id });
  const sent = new Set<string>(), emitted: Event[] = [];
  for (const l of lines) {
    appendFileSync(f, l + '\n');
    const { events, changed } = src.read();
    if (!changed) continue;
    for (const e of freshEvents(events, sent)) { sent.add(e.key); emitted.push(e); }
  }
  const final = src.read().events;
  assert.deepEqual(emitted.map(e => e.key).sort(), final.slice(0, settledCount(final)).map(e => e.key).sort(), 'all, once');
  assert.ok(emitted.some(e => e.kind === 'user_msg' && e.midTask), 'the late row made it');
  // sent order differs from time order exactly where the late row arrived
  const late = emitted.findIndex(e => e.kind === 'user_msg' && e.midTask);
  assert.ok(emitted.slice(0, late).some(e => e.t > emitted[late]!.t), 'it arrived after events that happened later');
  assert.equal(emitted.filter(e => e.kind === 'agent_text').length, 0, 'notes were held until they became the reply');
  assert.equal(emitted.filter(e => e.kind === 'agent_final').length, 4);
});

// Claude Code writes a note and the tool call of the same message as two rows, seconds apart: a read that lands
// between them must not send the note to the boss as the reply
test('reader: a note followed by a tool call written later stays a note; only the turn\'s last words are the reply', () => {
  let clock = Date.parse('2026-12-01T10:00:00Z');
  const at = (s = 1) => new Date((clock += s * 1000)).toISOString();
  const text = (mid: string, words: string, stop: string) => ({ type: 'assistant', uuid: `${mid}-t`, timestamp: at(), message: { id: mid, role: 'assistant', stop_reason: stop, content: [{ type: 'text', text: words }] } });
  const call = (mid: string, tid: string) => ({ type: 'assistant', uuid: `${mid}-c`, timestamp: at(12), message: { id: mid, role: 'assistant', stop_reason: 'tool_use', content: [{ type: 'tool_use', id: tid, name: 'Bash', input: { command: 'npm test', description: 'Run the tests' } }] } });
  const rows = [
    { type: 'user', uuid: 'u1', timestamp: at(), message: { role: 'user', content: 'make the badge round' } },
    text('m1', 'The badge is round now. Running the tests next.', 'tool_use'),
    call('m1', 'b1'),
    { type: 'user', uuid: 'r1', timestamp: at(), message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'b1', content: 'ℹ pass 12\nℹ fail 0' }] } },
    text('m2', 'Done: the badge is round and all 12 tests pass.', 'end_turn'),
    { type: 'system', subtype: 'turn_duration', uuid: 's1', timestamp: at() },
  ];
  const f = join(tmp(), 's.jsonl');
  writeFileSync(f, '');
  const src = openReader({ harness: 'claude', path: f }, { redact: id });
  const sent = new Set<string>(), emitted: Event[] = [];
  for (const r of rows) {
    appendFileSync(f, JSON.stringify(r) + '\n');
    for (const e of freshEvents(src.read().events, sent)) { sent.add(e.key); emitted.push(e); }
  }
  const replies = emitted.filter(e => e.kind === 'agent_final') as Array<{ text: string }>;
  assert.deepEqual(replies.map(e => e.text), ['Done: the badge is round and all 12 tests pass.'], 'the note never went to the boss');
  assert.ok(emitted.some(e => e.kind === 'agent_text' && /Running the tests next/.test(e.text)), 'the note went out as a note');
  // a whole read that ends on the note (its call not written yet) keeps it a note too
  const cut = normaliseClaude(rows.slice(0, 2), { redact: id }).events;
  assert.deepEqual(cut.map(e => e.kind), ['user_msg', 'agent_text']);
  // a harness that writes no stop reason and no turn_end row: the last text before the next prompt is the reply
  const plain = rows.map(r => { const x = structuredClone(r) as { message?: { stop_reason?: string } }; delete x.message?.stop_reason; return x; }).filter(r => (r as { type: string }).type !== 'system');
  const next = { type: 'user', uuid: 'u2', timestamp: at(), message: { role: 'user', content: 'thanks' } };
  const old = normaliseClaude([...plain, next], { redact: id }).events;
  assert.deepEqual(old.filter(e => e.kind === 'agent_final').map(e => (e as { text: string }).text), ['Done: the badge is round and all 12 tests pass.']);
});

test('reader: unchanged file → changed:false (no re-normalising); codex works the same way', () => {
  const f = join(tmp(), 'rollout-x.jsonl');
  writeFileSync(f, fixtureText('codex-two-turns.jsonl'));
  const src = openReader({ harness: 'codex', path: f }, { redact: id });
  const a = src.read();
  assert.equal(a.changed, true);
  assert.ok(a.events.length > 5);
  assert.equal(src.read().changed, false);
  unlinkSync(f);
  assert.throws(() => src.read());
});

test('reader: OpenCode from SQLite (session/message/part tables), re-read only when the db changes', () => {
  const dir = tmp(), dbf = join(dir, 'opencode.db');
  const doc = fixtureJSON('opencode-two-turns.json');
  const db = new DatabaseSync(dbf);
  db.exec(`CREATE TABLE session (id TEXT PRIMARY KEY, parent_id TEXT, directory TEXT, title TEXT, time_created INTEGER, time_updated INTEGER, time_archived INTEGER);
    CREATE TABLE message (id TEXT PRIMARY KEY, session_id TEXT, time_created INTEGER, time_updated INTEGER, data TEXT);
    CREATE TABLE part (id TEXT PRIMARY KEY, message_id TEXT, session_id TEXT, time_created INTEGER, time_updated INTEGER, data TEXT);`);
  const s = doc.session;
  db.prepare('INSERT INTO session VALUES (?, ?, ?, ?, ?, ?, NULL)').run(s.id, null, s.directory, s.title, s.created, s.updated);
  const half = Math.ceil(doc.messages.length / 2);
  const put = (m: { info: { id: string; time: { created: number } }; parts: Array<{ id: string }> }) => {
    const { id: mid, ...info } = m.info;
    db.prepare('INSERT INTO message VALUES (?, ?, ?, ?, ?)').run(mid, s.id, info.time.created, info.time.created, JSON.stringify(info));
    for (const p of m.parts) { const { id: pid, ...data } = p; db.prepare('INSERT INTO part VALUES (?, ?, ?, ?, ?, ?)').run(pid, mid, s.id, info.time.created, info.time.created, JSON.stringify(data)); }
  };
  doc.messages.slice(0, half).forEach(put);
  const ro = new DatabaseSync(dbf, { readOnly: true });
  const src = openReader({ harness: 'opencode', path: dbf, db: ro, sessionId: s.id }, { redact: id });
  const a = src.read();
  assert.equal(a.changed, true);
  assert.equal(src.read().changed, false);
  doc.messages.slice(half).forEach(put);
  const b = src.read();
  assert.equal(b.changed, true);
  assert.ok(b.events.length > a.events.length);
  const sent = new Set(a.events.map(e => e.key));
  assert.ok(freshEvents(b.events, sent).every(e => !sent.has(e.key)));
  ro.close(); db.close();
});
