// The live narrator reads what the laptop shows for a command or a search: the tests by name and why one failed,
// what a search looks for, a script in words, the files it touches.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { Event } from '../src/types/events.ts';
import { screenNote } from '../src/director/screen-note.ts';
import { describeChunk } from '../src/director/chunk.ts';

const out = '▶ cart\n  ✔ sums the lines (0.8ms)\n  ✖ rounds each line (2.1ms)\n    AssertionError [ERR_ASSERTION]: Expected values to be strictly equal:\n    41.98 !== 41.97\nℹ tests 2\nℹ pass 1\nℹ fail 1\n✖ failing tests:\n\n✖ rounds each line (2.1ms)';
const call = { kind: 'tool_call', key: 'c', n: 4, id: 'a', t: 0, toolKind: 'execute', title: 'node --test tests/', command: 'node --test tests/', desc: 'Run the cart tests' } as unknown as Event;
const res = { kind: 'tool_result', key: 'r', n: 5, id: 'a', t: 2, ok: false, excerpt: out.slice(0, 200), screen: out } as unknown as Event;

test('a test run: the red tests by name with why, the green ones by name', () => {
  assert.equal(screenNote(call, res), ' [on screen: red: rounds each line (why: Expected values to be strictly equal: 41.98 !== 41.97) · green, by name: sums the lines]');
});

test('a search says what it looks for; a script while it runs, in words, and what it touches; nothing for the rest', () => {
  assert.equal(screenNote({ kind: 'tool_call', id: 'g', t: 0, toolKind: 'search', tool: 'Grep', title: 'grep previous period server/src', locations: ['server/src'] } as unknown as Event), ' [on screen: Looking for “previous period” in server/src]');
  assert.match(screenNote({ kind: 'tool_call', id: 'p', t: 0, toolKind: 'execute', title: "python3 - <<'EOF'", command: "python3 - <<'EOF'\nopen('sea.rs').write('x')\nEOF\ncargo test", desc: 'Patch the sea' } as unknown as Event), /^ \[on screen: python script · .*sea\.rs.* · then cargo test · touches sea\.rs\]$/);
  assert.equal(screenNote({ kind: 'tool_call', id: 'e', t: 0, toolKind: 'edit', title: 'src/a.ts' } as unknown as Event), '');
  assert.equal(screenNote(undefined, res), '', 'a result without its call: nothing');
});

test('the chunk text carries the note on its event\'s line (live)', () => {
  const text = describeChunk({ t0: 0, events: [call, res] as never }, { notes: false, screen: (e) => (e.kind === 'tool_result' ? screenNote(call, e as Event) : '') });
  assert.match(text, /#5 \+2\.0s {3}↳ FAILED: .*\[on screen: red: rounds each line/);
  assert.doesNotMatch(describeChunk({ t0: 0, events: [call, res] as never }, { notes: false }), /on screen/, 'offline: as before');
});
