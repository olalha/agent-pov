// The live laptop: what the agent does reaches the screen in words a viewer can follow (a command with the
// agent's own description of it, a browser action, a message to another agent), and nothing it shouldn't
// (a page's query string, the text typed into a page, another agent's address).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { normaliseClaude } from '../src/readers/claude.ts';
import { normaliseOpenCode } from '../src/readers/opencode.ts';
import { browserAction, pageUrl } from '../src/readers/text.ts';
import { shotFor, shortCmd, testCounts, writeShotFor, shotOnScreen } from '../src/shared/screen.ts';
import { createTimeline } from '../src/director/compile.ts';
import { describeChunk } from '../src/director/chunk.ts';
import type { Event, ToolCall } from '../src/types/events.ts';

const id = (s: string) => s;
let clock = Date.parse('2026-12-01T10:00:00Z');
const at = () => new Date((clock += 1000)).toISOString();
const user = (content: unknown) => ({ type: 'user', timestamp: at(), message: { role: 'user', content } });
const use = (tid: string, name: string, input: unknown) => ({ type: 'assistant', timestamp: at(), message: { role: 'assistant', content: [{ type: 'tool_use', id: tid, name, input }] } });
const result = (tid: string, text: string) => user([{ type: 'tool_result', tool_use_id: tid, content: text }]);

test('Claude Code: a command keeps its description; a browser action keeps its words and its page, never typed text or a query; a message keeps its first line', () => {
  const rows = [
    user('Check the deploy'),
    use('b1', 'Bash', { command: '. ~/app.env && docker ps --format "{{.Names}}"', description: 'List the running containers' }), result('b1', 'web-1\ndb-1'),
    use('p1', 'mcp__playwright__browser_navigate', { url: 'http://127.0.0.1:3000/settings?token=SECRET123#keys' }), result('p1', '### Page\n- Page URL: http://127.0.0.1:3000/settings\n- Page Title: Settings · agent-pov'),
    use('p2', 'mcp__playwright__browser_click', { element: 'Save button', ref: 'e12' }), result('p2', 'ok'),
    use('p3', 'mcp__playwright__browser_type', { element: 'Password field', ref: 'e7', text: 'hunter2-secret' }), result('p3', 'ok'),
    use('m1', 'SendMessage', { to: 'reviewer', message: 'Report: the fix is live.\nDetails follow…', summary: 'report' }), result('m1', 'sent'),
  ];
  const { events } = normaliseClaude(rows, { redact: id });
  const calls = events.filter((e): e is ToolCall & { key: string } => e.kind === 'tool_call');
  assert.equal(calls[0]!.desc, 'List the running containers');
  assert.deepEqual(calls[1]!.browse, { act: 'open', target: '127.0.0.1:3000/settings', url: '127.0.0.1:3000/settings' });
  assert.deepEqual(calls[2]!.browse, { act: 'click', target: 'Save button', url: '127.0.0.1:3000/settings' });
  assert.deepEqual(calls[3]!.browse, { act: 'type into', target: 'Password field', url: '127.0.0.1:3000/settings' });
  assert.deepEqual(calls[4]!.msg, { to: 'reviewer', text: 'Report: the fix is live.' });
  const all = JSON.stringify(events);
  assert.ok(!all.includes('SECRET123') && !all.includes('hunter2'), 'no query string, no typed text');
});

test('OpenCode: a bash description and a Playwright action, as for Claude Code', () => {
  const part = (pid: string, tool: string, input: unknown, output: string) => ({ id: pid, type: 'tool', tool, callID: pid, state: { status: 'completed', input, output, time: { start: 1_000, end: 2_000 } } });
  const doc = {
    session: { id: 's1', directory: '/w', title: 't' },
    messages: [
      { info: { id: 'u1', role: 'user', time: { created: 500 } }, parts: [{ id: 'x', type: 'text', text: 'go' }] },
      { info: { id: 'a1', role: 'assistant', time: { created: 900 } }, parts: [part('c1', 'bash', { command: 'npm run build', description: 'Build the site' }, 'ok'), part('c2', 'playwright_browser_navigate', { url: 'https://example.com/a?b=c' }, 'Page Title: Example')] },
    ],
  };
  const calls = normaliseOpenCode(doc).events.filter((e): e is ToolCall & { key: string } => e.kind === 'tool_call');
  assert.equal(calls.find(c => c.toolKind === 'execute')?.desc, 'Build the site');
  assert.deepEqual(calls.find(c => c.browse)?.browse, { act: 'open', target: 'example.com/a', url: 'example.com/a' });
});

test('browser words: Claude in Chrome, keys, sizes, waits; addresses lose their queries', () => {
  assert.deepEqual(browserAction('mcp__claude-in-chrome__computer', { action: 'screenshot' }, id), { act: 'take a screenshot' });
  assert.deepEqual(browserAction('mcp__playwright__browser_press_key', { key: 'Enter' }, id), { act: 'press', target: 'Enter' });
  assert.deepEqual(browserAction('mcp__playwright__browser_resize', { width: 390, height: 844 }, id), { act: 'resize the window', target: '390×844' });
  assert.deepEqual(browserAction('mcp__playwright__browser_wait_for', { text: 'Saved' }, id), { act: 'wait for', target: '“Saved”' });
  assert.equal(browserAction('Bash', {}, id), null);
  assert.equal(pageUrl('https://a.example/x/y?token=1#z'), 'a.example/x/y');
  assert.equal(pageUrl('about:blank'), 'about');
});

test('the terminal headline: the agent\'s own words, the command underneath; a sourced env file or a timeout never makes the headline', () => {
  assert.equal(shortCmd('. ~/env/app.env && docker exec app-1 sh -c "ls"'), 'docker exec app-1 sh -c "ls" …');
  assert.equal(shortCmd('timeout --foreground 600 node tools/smoke.ts'), 'node tools/smoke.ts');
  assert.equal(shortCmd('cd web && sleep 2 && npm run build'), 'npm run build …');
  const s = shotFor({ toolKind: 'execute', command: '. ~/app.env && docker ps', desc: 'List the running containers.' }, { ok: true, excerpt: 'web-1' })!;
  assert.equal(s.head, 'List the running containers');
  assert.deepEqual(s.lines?.[0], ['$ docker ps …', 'dim']);
  const plain = shotFor({ toolKind: 'execute', command: 'docker ps' }, { ok: true, excerpt: 'web-1' })!;
  assert.equal(plain.head, '$ docker ps');
  const failed = shotFor({ toolKind: 'execute', command: 'docker ps', desc: 'List the running containers' }, { ok: false, excerpt: 'Error: Cannot connect to the Docker daemon' })!;
  assert.deepEqual([failed.head, failed.lines?.[0]], ['Cannot connect to the Docker daemon', ['List the running containers', 'dim']]);
});

test('a browser action is a browser window: the action as the headline, the page in the address bar, drawn as a page with its title', () => {
  const call = { toolKind: 'other' as const, tool: 'mcp__playwright__browser_click', browse: { act: 'click', target: 'Save button', url: 'localhost:3000/settings' } };
  const running = shotFor(call, null)!;
  assert.deepEqual([running.app, running.head, running.url, running.ok], ['browser', 'Click Save button', 'localhost:3000/settings', null]);
  const done = shotFor(call, { ok: true, excerpt: '### Ran Playwright code\n```js\nawait page.click()\n```\n### Page state\n- Page URL: http://localhost:3000/settings\n- Page Title: Settings · agent-pov' })!;
  assert.deepEqual(done.page, { act: 'click', target: 'Save button', title: 'Settings · agent-pov' });
  assert.deepEqual(done.lines, [], 'the title is the page\'s, not a line; the code that ran is never shown');
  const script = shotFor({ ...call, browse: { act: 'run a script in the page' } }, { ok: true, excerpt: '### Result\n"390x844"\n### Ran Playwright code\n```js\nawait page.evaluate()\n```' })!;
  assert.deepEqual(script.lines, [['"390x844"', 'out']]);
});

test('a message to another agent: the colleagues window, to a plain name (never the address), the same name each time', () => {
  const ev = (n: number, to: string, text: string): Event => ({ t: n, kind: 'tool_call', id: `m${n}`, tool: 'SendMessage', toolKind: 'other', title: 'SendMessage', msg: { to, text }, key: `k${n}` }) as Event;
  const evs = [ev(1, 'bridge:session_abc', 'Report: the fix is live.'), ev(2, 'bridge:session_abc', 'One more thing.'), ev(3, 'worker', 'Start on the tests.')];
  const tl = createTimeline(evs);
  for (let n = 0; n < evs.length; n++) tl.addChunk({ i: 'raw', t0: n + 1, t1: n + 1, events: [{ ...evs[n]!, n } as never] }, [{ at: 0, screen: [{ tool: 'colleague.msg', ev: n }] }], { startAt: n * 5, raw: true });
  const msgs = tl.cues.filter(c => c.type === 'colleague.task') as Array<{ to: string; text: string }>;
  assert.deepEqual(msgs.map(m => m.text), ['Report: the fix is live.', 'One more thing.', 'Start on the tests.']);
  assert.equal(msgs[0]!.to, msgs[1]!.to, 'the same agent, the same name');
  assert.notEqual(msgs[0]!.to, msgs[2]!.to);
  assert.ok(!JSON.stringify(tl.cues).includes('bridge:session'), 'the address never reaches the screen');
});

test('the narrator reads them in words too', () => {
  const evs = [
    { t: 1, n: 0, kind: 'tool_call', id: 'a', tool: 'Bash', toolKind: 'execute', title: 'docker ps', desc: 'List the running containers', key: 'a' },
    { t: 2, n: 1, kind: 'tool_call', id: 'b', tool: 'mcp__playwright__browser_click', toolKind: 'other', title: 'x', browse: { act: 'click', target: 'Save button', url: 'localhost/settings' }, key: 'b' },
    { t: 3, n: 2, kind: 'tool_call', id: 'c', tool: 'SendMessage', toolKind: 'other', title: 'SendMessage', msg: { to: 'x', text: 'Report: done.' }, key: 'c' },
  ];
  const d = describeChunk({ t0: 0, events: evs as never });
  assert.match(d, /EXECUTE docker ps \(List the running containers\)/);
  assert.match(d, /BROWSER click Save button \(on localhost\/settings\)/);
  assert.match(d, /MESSAGE to a colleague: "Report: done\."/);
  assert.doesNotMatch(d, /mcp__|bridge/);
});

// a script that crashed, then tests that passed (`python3 - <<EOF …; cargo test`): the exit code is the tests',
// the step failed. Never a green test run over it, and never the room's success
test('a step that crashed shows as failed even when tests after it passed; the tests view is for a test run\'s own outcome', async () => {
  const { bashFailed, hardError, headTail } = await import('../src/readers/text.ts');
  const out = ['Traceback (most recent call last):', '  File "<stdin>", line 12, in <module>', 'AssertionError: MISSING the tide table', ...Array.from({ length: 12 }, (_, i) => `   Compiling crate-${i} v0.1.0`), 'test result: ok. 32 passed; 0 failed; 1 ignored; 0 measured; 0 filtered out; finished in 0.15s'].join('\n');
  assert.equal(hardError(out), true);
  assert.equal(bashFailed(out), true, 'the "0 failed" of the tests after it does not cancel the crash');
  assert.equal(bashFailed('error[E0425]: cannot find value `tide` in this scope\ntest result: ok. 3 passed; 0 failed'), true);
  assert.equal(bashFailed('test result: ok. 32 passed; 0 failed'), false);
  const call = { toolKind: 'execute' as const, command: "python3 - <<'EOF'\nraise AssertionError\nEOF\ncargo test", desc: 'Tune the tides, run the tests' };
  const shot = shotFor(call, { ok: false, excerpt: headTail(out) })!;
  assert.deepEqual([shot.app, shot.ok, shot.head, shot.badge], ['term', false, 'MISSING the tide table', 'error']);
  assert.deepEqual(shot.lines, [['Tune the tides, run the tests', 'dim'], ['32 tests passed', 'dim']]);
  // still running: the test view; a real failure in the tests stays in the test view
  assert.equal(shotFor(call, null)!.app, 'tests');
  const red = shotFor({ toolKind: 'execute', command: 'pytest' }, { ok: false, excerpt: 'FAILED test_tide.py::test_high - assert 2 == 3\n1 failed, 9 passed in 0.4s' })!;
  assert.deepEqual([red.app, red.ok, red.head], ['tests', false, '1 failed · 9 passed']);
  // a Claude Code result: the crash makes it a failed step at the source, so the narrator and the room see it too
  const rows = [
    { type: 'user', timestamp: '2026-12-01T10:00:01Z', message: { role: 'user', content: 'tune the tides' } },
    { type: 'assistant', timestamp: '2026-12-01T10:00:02Z', message: { role: 'assistant', content: [{ type: 'tool_use', id: 'b1', name: 'Bash', input: { command: call.command, description: call.desc } }] } },
    { type: 'user', timestamp: '2026-12-01T10:00:09Z', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'b1', is_error: false, content: out }] } },
  ];
  const res = normaliseClaude(rows, { redact: id }).events.find(e => e.kind === 'tool_result') as { ok: boolean };
  assert.equal(res.ok, false);
});

test('test counts: cargo\'s suites add up (the doc-tests\' "0 passed" is not the run); a run that counted nothing is the terminal', () => {
  const cargo = ['   Compiling engine v0.1.0', 'warning: function `shell_rows` is never used', '     Running unittests src/lib.rs', 'test result: ok. 31 passed; 0 failed; 1 ignored; 0 measured; 0 filtered out; finished in 0.14s', '     Running tests/tide.rs', 'test result: ok. 1 passed; 0 failed; 0 ignored; 0 measured; 0 filtered out', '   Doc-tests engine', 'test result: ok. 2 passed; 0 failed; 0 ignored', 'test result: ok. 0 passed; 0 failed; 0 ignored'].join('\n');
  assert.deepEqual([testCounts(cargo).passed, testCounts(cargo).failed, testCounts(cargo).skipped, testCounts(cargo).total], [34, 0, 1, 35]);
  const command = "cat >> crates/engine/src/simd.rs <<'EOF'\nfn shell_rows() {}\nEOF\ncargo test -q -p engine 2>&1 | tail -20";
  const pass = shotFor({ toolKind: 'execute', command, desc: 'Add the shell rows and run the engine tests' }, { ok: true, excerpt: cargo })!;
  assert.deepEqual([pass.app, pass.head, pass.ctx], ['tests', '34 passed', 'cargo test -q -p engine …']);
  assert.ok(pass.lines.some(([t, k]) => k === 'dim' && /^warning: function `shell_rows` is never used/.test(t)), 'the build warning, dimmed');
  const none = shotFor({ toolKind: 'execute', command: 'cargo test -q -p engine' }, { ok: true, excerpt: 'running 0 tests\ntest result: ok. 0 passed; 0 failed; 0 ignored' })!;
  assert.equal(none.app, 'term', 'no "passed" without a number');
  assert.equal(shotFor({ toolKind: 'execute', command: 'cargo test -q -p engine' }, null)!.app, 'tests', 'while it runs: the test view');
});

test("the agent's words for a step: the terminal's headline up to two rows, every command window's title", () => {
  const desc = 'Fix the last lint note, then rerun the Rust tests and the build';
  const term = shotFor({ toolKind: 'execute', command: 'cargo clippy && cargo build', desc }, { ok: true, excerpt: 'Finished dev profile' })!;
  assert.equal(term.head, desc, 'not cut at a fixed ~36 characters');
  assert.equal(term.title, desc);
  const long = shotFor({ toolKind: 'execute', command: 'make', desc: `${desc}, and after that tidy the changelog for the release notes` }, null)!;
  assert.ok(long.head.length <= 81 && long.head.endsWith('…') && !/\s…$/.test(long.head), long.head);
  const tests = shotFor({ toolKind: 'execute', command: 'npm test', desc: 'Run the unit tests' }, { ok: true, excerpt: 'ℹ pass 12\nℹ fail 0' })!;
  assert.deepEqual([tests.app, tests.head, tests.title], ['tests', '12 passed', 'Run the unit tests']);
  const git = shotFor({ toolKind: 'execute', command: 'git merge --no-ff z-toggle', desc: 'Merge the zoom toggle branch' }, { ok: true, excerpt: 'Merge made by the ort strategy.' })!;
  assert.deepEqual([git.app, git.title], ['git', 'Merge the zoom toggle branch']);
  assert.equal(shotFor({ toolKind: 'execute', command: 'git status' }, { ok: true, excerpt: '' })!.title, undefined, 'no words, no title');
});

// Claude Code's helpers: a background Agent call gets an agentId; it reports back as a hand-back (a queued
// attachment or a meta user row), or as a task notification. Background shell commands notify too: no colleague.
test('helpers report back to the colleague they are; background commands and monitors are no colleagues', () => {
  const launched = (tid: string, agentId: string) => ({ type: 'user', timestamp: at(), toolUseResult: { isAsync: true, agentId }, message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: tid, content: `Async agent launched successfully.\nagentId: ${agentId} (internal ID)` }] } });
  const notify = (summary: string, extra = '') => user(`<task-notification>\n<task-id>t${clock}</task-id>${extra}\n<status>completed</status>\n<summary>${summary}</summary>\n</task-notification>`);
  const report = 'The badge is round and its tests pass. Branch badge-round, not pushed.';
  const rows = [
    user('round the badge and check the docs'),
    use('ag1', 'Agent', { description: 'Round badge', prompt: 'Make the badge round.', run_in_background: true }), launched('ag1', 'a11aa'),
    use('ag2', 'Agent', { description: 'Docs check', prompt: 'Check the docs.', run_in_background: true }), launched('ag2', 'b22bb'),
    use('bg1', 'Bash', { command: 'sleep 60; gh run watch', run_in_background: true, description: 'Wait for CI' }), result('bg1', 'Command running in background with ID: b9x. Output is being written to: /tmp/x/b9x.output'),
    notify('Background command "Wait for CI" completed (exit code 0)', '\n<tool-use-id>bg1</tool-use-id>'),
    notify('Monitor event: "deploy watcher" fired'),
    notify('Agent "Docs check" is waiting on its own background work', '\n<tool-use-id>ag2</tool-use-id>'),
    { type: 'user', isMeta: true, timestamp: at(), origin: { kind: 'peer', from: 'a11aa' }, message: { role: 'user', content: `Another Claude session sent a message:\n<agent-message from="a11aa">\n[Subagent hand-back] The text below is the final report of a subagent. The report follows:\n  ${report}\n</agent-message>` } },
    { type: 'attachment', timestamp: at(), attachment: { type: 'queued_command', prompt: '<agent-message from="b22bb">…', origin: { kind: 'peer', from: 'b22bb', handback: true, handbackReportText: 'The docs say the badge may be any shape.' } } },
    { type: 'user', isMeta: true, timestamp: at(), origin: { kind: 'peer', from: 'a11aa' }, message: { role: 'user', content: `Another Claude session sent a message:\n<agent-message from="a11aa">\n[Subagent hand-back] The report follows:\n  ${report}\n</agent-message>` } },
    use('m1', 'SendMessage', { to: 'a11aa', message: 'Push the branch, please.' }), result('m1', 'sent'),
  ];
  const { events } = normaliseClaude(rows, { redact: id });
  const ends = events.filter(e => e.kind === 'subagent_end') as Array<{ id: string | null; excerpt: string }>;
  assert.deepEqual(ends.map(e => e.id), ['ag1', 'ag2'], 'one report per helper, by the call that started it; no background command, monitor or waiting helper');
  assert.match(ends[0]!.excerpt, /^The badge is round and its tests pass\./);
  assert.equal(ends[1]!.excerpt, 'The docs say the badge may be any shape.');
  assert.equal((events.find(e => e.kind === 'tool_call' && e.tool === 'SendMessage') as ToolCall).msg?.to, 'ag1', 'a message to a helper goes to that colleague');
  // a later window that starts after the launch: the reader's map over the whole file still names the helper
  const late = normaliseClaude([rows[0], ...rows.slice(-5)], { redact: id, agentIds: new Map([['a11aa', 'ag1'], ['b22bb', 'ag2']]) }).events;
  assert.deepEqual(late.filter(e => e.kind === 'subagent_end').map(e => (e as { id: string }).id), ['ag1', 'ag2']);
  // on screen: Sam and Robin, each with their own report; a report from no colleague names no one
  const evs = events.map((e, n) => ({ ...e, n }));
  const tl = createTimeline(evs as never);
  const shows = evs.filter(e => /^subagent_(start|end)$/.test(e.kind) || (e.kind === 'tool_call' && e.msg));
  shows.forEach((e, i) => tl.addChunk({ i: 'raw', t0: e.t, t1: e.t, events: [e as never] }, [{ at: 0, screen: [{ tool: e.kind === 'subagent_start' ? 'colleague.task' : e.kind === 'subagent_end' ? 'colleague.report' : 'colleague.msg', ev: e.n }] }], { startAt: i * 5, raw: true }));
  const stray = { t: 99, n: evs.length, kind: 'subagent_end', id: 'never-started', status: 'completed', excerpt: 'done', key: 'zz' };
  tl.addChunk({ i: 'raw', t0: 99, t1: 99, events: [stray as never] }, [{ at: 0, screen: [{ tool: 'colleague.report', ev: stray.n }] }], { startAt: 60, raw: true });
  const who = tl.cues.filter(c => /^colleague\./.test(c.type)).map(c => `${c.type.split('.')[1]}:${(c as { to?: string; from?: string }).to || (c as { from?: string }).from}`);
  assert.deepEqual(who, ['task:Sam', 'task:Robin', 'report:Sam', 'report:Robin', 'task:Sam']);
});

test('a file read in the shell shows the file it read, with its lines; never the command as a name', () => {
  const page = 'export function ChatEntry() {\n  return null;\n}';
  const sed = shotFor({ toolKind: 'execute', command: 'sed -n 1,47p src/client/chat/ChatEntry.tsx' }, { ok: true, excerpt: page })!;
  assert.deepEqual([sed.app, sed.head, sed.files?.[0]?.label, sed.files?.[0]?.lines.length], ['files', 'reading ChatEntry.tsx', 'ChatEntry.tsx', 3]);
  const bin = shotFor({ toolKind: 'execute', command: 'cat bin/run' }, { ok: true, excerpt: '#!/bin/sh\nexec node main.js' })!;
  assert.deepEqual([bin.files?.[0]?.label, bin.files?.[0]?.lines], ['run', ['#!/bin/sh', 'exec node main.js']]);
  const loop = shotFor({ toolKind: 'execute', command: 'for f in a.css b.html; do echo "=== $f"; cat $f; done' }, { ok: true, excerpt: '=== a.css\nbody {}\n=== b.html\n<p>hi</p>' })!;
  assert.deepEqual(loop.files?.map(f => [f.label, f.lines]), [['a.css', ['body {}']], ['b.html', ['<p>hi</p>']]]);
  assert.ok(!JSON.stringify(sed).includes('sed -n'), 'the command is not a file name');
});

test('a command of several kinds of steps is not classed by its first word: the terminal, under the agent words; its heredoc write still shows', () => {
  const command = `grep '"pino"' package.json; cat > server/src/log.ts <<'EOF'\nimport pino from 'pino';\nexport const log = pino();\nEOF\nnpm run typecheck`;
  const call = { toolKind: 'execute' as const, command, desc: 'Add shared logger, reorder startup, typecheck' };
  const s = shotFor(call, { ok: true, excerpt: '"pino": "^9.0.0"' })!;
  assert.equal(s.app, 'term');
  assert.equal(s.head, 'Add shared logger, reorder startup, typecheck');
  const w = writeShotFor(call)!;
  assert.equal(w.app, 'editor');
  assert.equal(w.head, 'log.ts');
  assert.ok(w.lines.some(l => l[0].includes('pino()')));
  // one kind of work stays where it was: a search with plumbing, a pipe into a filter, git steps, a loop of cats
  assert.equal(shotFor({ toolKind: 'execute', command: 'cd web && grep -rn "token" src | head -5' }, { ok: true, excerpt: 'src/a.ts:3:token' })!.app, 'search');
  assert.equal(shotFor({ toolKind: 'execute', command: 'git add -A && git commit -m "x"' }, { ok: true, excerpt: '' })!.app, 'git');
  assert.equal(shotFor({ toolKind: 'execute', command: 'for f in a.ts b.ts; do cat $f; done' }, { ok: true, excerpt: '' })!.app, 'files');
  // reading a file and searching it are one kind of work: the first word still decides
  assert.equal(shotFor({ toolKind: 'execute', command: 'head -50 a.py && grep -n def a.py' }, { ok: true, excerpt: '' })!.app, 'files');
});

test('between two steps a window keeps its last shot until the new headline is due, never blank', () => {
  const last = { headT: 1, head: 'index.ts' }, cur = { headT: 10.35, head: 'routes.ts' };
  assert.equal(shotOnScreen(cur, last, 10.2), last, 'before the headline: the finished last shot');
  assert.equal(shotOnScreen(cur, last, 10.35), cur, 'from the headline: the new one');
  assert.equal(shotOnScreen(cur, undefined, 10.2), cur, 'the first shot of an app has nothing to keep');
  assert.equal(shotOnScreen(undefined, last, 10.2), undefined);
});

test('routine steps folded into one screen are counted on its title bar, never as a line among the output', () => {
  const evs: Event[] = [];
  for (let k = 0; k < 4; k++) {
    evs.push({ t: 1 + k * 0.1, kind: 'tool_call', id: `c${k}`, tool: 'Bash', toolKind: 'execute', title: `npm run build:${k}`, command: `npm run build:${k}`, key: `c${k}` } as Event);
    evs.push({ t: 1.05 + k * 0.1, kind: 'tool_result', id: `c${k}`, ok: true, excerpt: `built part ${k}`, key: `r${k}` } as Event);
  }
  const tl = createTimeline(evs);
  tl.addChunk({ i: 'raw', t0: 1, t1: 2, events: evs.map((e, n) => ({ ...e, n })) as never }, [{ at: 0, screen: evs.map((e, n) => e.kind === 'tool_call' ? { tool: 'show', ev: n } : null).filter(Boolean) as never }], { startAt: 0, raw: true });
  const shots = tl.cues.filter(c => c.type === 'shot') as Array<{ more?: string; lines: Array<[string, string]> }>;
  assert.ok(shots.some(s => /^\+\d+ commands?$/.test(s.more || '')), `a merged shot carries its counter: ${JSON.stringify(shots.map(s => s.more))}`);
  assert.ok(shots.every(s => s.lines.every(l => !/^\+\d+ more /.test(l[0]))), 'no "+N more" line among the output');
});

test('a speed-read lists only the files read: a search over the project is no file called "the project"', () => {
  const evs: Event[] = [
    { t: 1, kind: 'tool_call', id: 's1', tool: 'Grep', toolKind: 'search', title: 'grep center .', locations: ['.'], key: 's1' } as Event,
    { t: 1.1, kind: 'tool_result', id: 's1', ok: true, excerpt: 'styles.css:4:.center {', key: 'r1' } as Event,
    { t: 1.2, kind: 'tool_call', id: 'f1', tool: 'Read', toolKind: 'read', title: 'Read styles.css', locations: ['styles.css'], key: 'f1' } as Event,
    { t: 1.3, kind: 'tool_result', id: 'f1', ok: true, excerpt: '.center { display: flex; }', key: 'r2' } as Event,
    { t: 1.4, kind: 'tool_call', id: 'f2', tool: 'Read', toolKind: 'read', title: 'Read index.html', locations: ['index.html'], key: 'f2' } as Event,
    { t: 1.5, kind: 'tool_result', id: 'f2', ok: true, excerpt: '<div class="center"></div>', key: 'r3' } as Event,
  ];
  const run = (ids: number[]) => {
    const tl = createTimeline(evs);
    tl.addChunk({ i: 'raw', t0: 1, t1: 2, events: evs.map((e, n) => ({ ...e, n })) as never }, [{ at: 0, screen: [{ tool: 'speedread', evs: ids }] as never }], { startAt: 0, raw: true });
    return tl.cues.filter(c => c.type === 'shot') as Array<{ app: string; head: string; files?: Array<{ label: string }> }>;
  };
  const [read] = run([0, 2, 4]);
  assert.equal(read!.head, 'reading 2 files');
  assert.deepEqual(read!.files!.map(f => f.label), ['styles.css', 'index.html']);
  // searches only: shown as the search it was
  const [search] = run([0]);
  assert.equal(search!.app, 'search');
});
