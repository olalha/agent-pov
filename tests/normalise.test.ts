// Claude Code reader: the recorded session with a boss message typed mid-turn.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { normaliseClaude } from '../src/readers/claude.ts';
import { bashFailed, headTail, stripHarnessNotes, clipCommand } from '../src/readers/text.ts';
import { fixtureRows, id } from './helpers.ts';

const rows = fixtureRows('claude-midturn.jsonl');
const { events: ev, startedAt } = normaliseClaude(rows, { redact: id });

test('starts at the first boss message, t in seconds, every key unique', () => {
  assert.equal(ev[0]!.kind, 'user_msg');
  assert.equal(ev[0]!.t, 0);
  assert.match(String(startedAt), /^\d{4}-\d\d-\d\dT/);
  assert.equal(new Set(ev.map(e => e.key)).size, ev.length);
  for (let i = 1; i < ev.length; i++) assert.ok(ev[i]!.t >= ev[i - 1]!.t, `time goes forward at #${i}`);
});

test('a queued_command attachment is a mid-task boss message, placed by its timestamp (a late row)', () => {
  const mid = ev.filter(e => e.kind === 'user_msg' && e.midTask);
  assert.equal(mid.length, 1);
  assert.match((mid[0] as { text: string }).text, /default unit come from config\.ini/);
  // in the file it comes after the tool result it interrupted; in time, before the tool call
  const fileOrder = rows.findIndex(r => r.type === 'attachment');
  const callRow = rows.findIndex(r => r.type === 'assistant' && r.message.content.some((b: { type: string; input?: unknown }) => b.type === 'tool_use' && /readings\.csv/.test(JSON.stringify(b.input))));
  assert.ok(fileOrder > callRow, 'the fixture keeps the late row');
  const i = ev.indexOf(mid[0]!);
  assert.equal(ev[i + 1]!.kind, 'tool_call');
});

test('turns: the last note of a turn is the reply, then turn_end', () => {
  const ends = ev.map((e, i) => [e, i] as const).filter(([e]) => e.kind === 'turn_end');
  assert.equal(ends.length, 4);
  for (const [, i] of ends) assert.equal(ev[i - 1]!.kind, 'agent_final');
  assert.equal(ev.filter(e => e.kind === 'agent_text').length, 0);
});

test('tool calls and results pair by id; commands keep their text', () => {
  const calls = ev.filter(e => e.kind === 'tool_call');
  const results = ev.filter(e => e.kind === 'tool_result');
  assert.ok(calls.length >= 3);
  for (const r of results) assert.ok(calls.some(c => c.id === r.id), 'result has its call');
  for (const c of calls) { assert.equal(c.toolKind, 'execute'); assert.ok(c.command); }
  assert.ok(results.every(r => r.ok === true));
});

test('malformed rows are skipped, never fatal', () => {
  const junk = [null, 42, { type: 'assistant', timestamp: '2026-11-25T21:43:30Z', message: { content: [{ type: 'text' }, { type: 'tool_use' }] } },
    { type: 'user', timestamp: 7, message: { content: [{ type: 'tool_result' }] } }];
  const out = normaliseClaude([...rows.slice(0, 6), ...junk, ...rows.slice(6)], { redact: id });
  assert.ok(out.events.length >= ev.length - 1);
});

test("node:test output: the last 'ℹ fail N' decides, and code that mentions Error is not a failure", () => {
  const red = '✖ Japan: a tote is yen (2.85ms)\nℹ pass 10\nℹ fail 4\n✖ failing tests:\n✖ Japan: a tote is yen (2.85ms)';
  assert.equal(bashFailed(red), true);
  assert.equal(bashFailed('ℹ pass 16\nℹ fail 0\n✖ Korea: an earlier run (6.4ms)\nℹ fail 0'), false); // a stash-and-rerun check ends green
  assert.equal(bashFailed('+  if (!d) throw new Error(`unknown code: ${code}`);'), false);
  assert.equal(bashFailed('Error: Cannot find module'), true);
  const long = `${'x'.repeat(300)}\n✖ Korea: the weekend code takes ₩8,000 off (19.4ms)\nℹ pass 15\nℹ fail 1\n${'y'.repeat(300)}`;
  assert.match(headTail(long), /ℹ fail 1/); // the counts survive the excerpt
});

test("Claude Code's own notes to the model are not output; a background command says so in words", () => {
  const raw = 'Exit code 1\nbuilt in 2.1s\n(Bash completed with no output)\n[This command modified 1 file you\'ve previously read: src/a.ts. Call Read before editing.]\nShell cwd was reset to /home/dev/app\n<system-reminder>a note to the model</system-reminder>';
  assert.equal(stripHarnessNotes(raw), 'built in 2.1s');
  assert.equal(stripHarnessNotes('(Bash completed with no output)'), '');
  assert.equal(stripHarnessNotes('Command running in background with ID: b1x2. Output is being written to: /tmp/x/b1x2.output'), 'running in the background');
  assert.equal(stripHarnessNotes('<persisted-output>\nOutput too large (78KB). Full output saved to: /tmp/x/out.txt\n\nPreview (first 2KB):\nline one\nline two\n</persisted-output>'), 'line one\nline two');
  const tool = (content: string) => ({ type: 'user', timestamp: '2026-12-01T10:00:03Z', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'b1', content }] } });
  const call = { type: 'assistant', timestamp: '2026-12-01T10:00:02Z', message: { role: 'assistant', content: [{ type: 'tool_use', id: 'b1', name: 'Bash', input: { command: 'make' } }] } };
  const prompt = { type: 'user', timestamp: '2026-12-01T10:00:01Z', message: { role: 'user', content: 'build it' } };
  const res = (content: string) => normaliseClaude([prompt, call, tool(content)], { redact: id }).events.find(e => e.kind === 'tool_result') as { excerpt: string; ok: boolean };
  const quiet = res('(Bash completed with no output)');
  assert.equal(quiet.excerpt, ''); assert.equal(quiet.ok, true);
  assert.equal(res(`${'compiling\n'.repeat(30)}done in 3 s\nShell cwd was reset to /home/dev/app`).excerpt.split('\n').pop(), 'done in 3 s', 'the real last line, not the note');
});

test('excerpts keep whole lines: the start, the end, the counts in between; a long line is cut at its end', () => {
  const lines = ['Compiling app v0.1.0', ...Array.from({ length: 40 }, (_, i) => `building module number ${i} of the app with a longish line`), 'test result: ok. 31 passed; 0 failed; 1 ignored', 'test result: ok. 0 passed; 0 failed', 'test result: ok. 2 passed; 0 failed', `${'z'.repeat(300)}`, 'Finished in 4.2 s'];
  const raw = lines.join('\n');
  const ex = headTail(raw).split('\n');
  assert.equal(ex[0], 'Compiling app v0.1.0');
  assert.equal(ex[ex.length - 1], 'Finished in 4.2 s');
  for (const l of ex) assert.ok(l === '…' || lines.some(x => x === l || (l.endsWith('…') && x.startsWith(l.slice(0, -1)))), `a whole line or its start: ${l}`);
  assert.ok(ex.includes('test result: ok. 31 passed; 0 failed; 1 ignored') && ex.includes('test result: ok. 2 passed; 0 failed'), 'every suite with tests in it');
  assert.ok(ex.some(l => /^z+…$/.test(l) && l.length <= 120), 'a long line cut at its end');
  // a merge that stopped: no line starts mid-word
  const merge = ['Auto-merging CHANGELOG.md', 'CONFLICT (content): Merge conflict in CHANGELOG.md', ...Array.from({ length: 20 }, () => 'a line of the changelog that the merge printed along the way'), 'Automatic merge failed; fix conflicts and then commit the result.'].join('\n');
  assert.deepEqual(headTail(merge).split('\n').slice(0, 2), ['Auto-merging CHANGELOG.md', 'CONFLICT (content): Merge conflict in CHANGELOG.md']);
});

test('a long command keeps its start and its end: the check it finishes with is not lost', () => {
  const script = ["cd app && python3 - <<'EOF'", ...Array.from({ length: 60 }, (_, i) => `rows[${i}] = load('data/part-${i}.csv')`), 'EOF', 'cargo test -p engine 2>&1 | tail -20'].join('\n');
  const c = clipCommand(script);
  assert.ok(c.length <= 420, String(c.length));
  assert.ok(c.startsWith("cd app && python3 - <<'EOF'\n") && c.endsWith('EOF\ncargo test -p engine 2>&1 | tail -20'));
  assert.ok(c.includes('\n…\n'));
  const one = clipCommand(`python3 -c "${'a'.repeat(600)}" && cargo test`);
  assert.ok(one.startsWith('python3 -c "aaa') && one.endsWith('&& cargo test'), one);
  assert.equal(clipCommand('npm test'), 'npm test');
});
