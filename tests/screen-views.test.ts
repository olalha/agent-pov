// What the laptop's tool windows show (src/shared/screen.ts): a command while it runs (itself, an inline script in
// words, the files it names), its real output when it lands (the reader's screen-only excerpt), a test run's tests by
// name with why one failed, a search by what it looks for, a new file by its body, a browser step on a page.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { screenExcerpt, headTail, writeDiff, editHead, EXCERPT, SCREEN } from '../src/readers/text.ts';
import { normaliseClaude } from '../src/readers/claude.ts';
import { describeChunk } from '../src/director/chunk.ts';
import { shotFor, describeCmd, filesNamed, splitTop, shortCmd, searchOf, testRows, testCounts, planShot, revealFor, WordMeter, jsonSummary, PAYOFF } from '../src/shared/screen.ts';
import type { Shot } from '../src/types/timeline.ts';

const PLAYWRIGHT = `Running 3 tests using 2 workers

  ✓  1 [chromium] › e2e/editor.spec.ts:12:1 › opens a blank note (1.1s)
  ✘  2 [chromium] › e2e/editor.spec.ts:44:1 › keeps italics when pasting (2.3s)
  ✓  3 [chromium] › e2e/home.spec.ts:5:1 › home loads (0.8s)

  1) [chromium] › e2e/editor.spec.ts:44:1 › keeps italics when pasting ─────────────

    Error: expect(received).toContain(expected) // indexOf

    Expected substring: "<em>note</em>"
    Received string:    "note"

  1 failed
    [chromium] › e2e/editor.spec.ts:44:1 › keeps italics when pasting
  2 passed (3.1s)`;

test('the reader keeps a longer excerpt for the screen only: whole lines, failures with why, the counts; the narrator\'s stays short', () => {
  const long = [...Array.from({ length: 60 }, (_, i) => `   Compiling crate-${i} v0.1.0`), ...PLAYWRIGHT.split('\n')].join('\n');
  const scr = screenExcerpt(long);
  const ls = scr.split('\n');
  assert.ok(ls.length <= SCREEN.lines + 4 && scr.length <= SCREEN.chars + 200, `${ls.length} lines`);
  assert.ok(ls.some(l => /✘ {2}2 .*keeps italics when pasting/.test(l)), 'the failing test');
  assert.ok(ls.some(l => /Received string/.test(l)), 'why it failed');
  assert.ok(ls.some(l => /2 passed \(3\.1s\)/.test(l)) && ls.some(l => /^\s*1 failed$/.test(l)), 'the counts');
  assert.ok(ls.includes('…'), 'skipped stretches read "…"');
  assert.ok(headTail(long).length <= EXCERPT + 400, 'the narrator\'s excerpt is unchanged in size');
  assert.equal(screenExcerpt('ok\nall good'), '', 'a short output: the narrator\'s excerpt is all of it');
  // on a Claude Code result: the narrator's excerpt as before, the screen's beside it
  const rows = [
    { type: 'user', timestamp: '2026-12-01T10:00:01Z', message: { role: 'user', content: 'run the e2e tests' } },
    { type: 'assistant', timestamp: '2026-12-01T10:00:02Z', message: { role: 'assistant', content: [{ type: 'tool_use', id: 'b1', name: 'Bash', input: { command: 'npx playwright test' } }] } },
    { type: 'user', timestamp: '2026-12-01T10:00:09Z', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'b1', content: long }] } },
  ];
  const res = normaliseClaude(rows, { redact: s => s }).events.find(e => e.kind === 'tool_result') as { excerpt: string; screen?: string };
  assert.equal(res.excerpt, headTail(long));
  assert.equal(res.screen, scr);
});

test('a file written whole keeps its start for the screen and its real length; the narrator reads its first 600 characters as before', () => {
  const body = ['import { z } from "zod";', ...Array.from({ length: 80 }, (_, i) => `export const f${i} = (x: number) => x + ${i};`)].join('\n');
  const d = writeDiff('src/a.ts', body);
  assert.equal(d.lines, 81);
  assert.ok(d.new.length > 600 && d.new.length <= 1500);
  assert.equal(editHead(d.new), editHead(body.slice(0, 1500)));
  const say = (diffNew: string) => describeChunk({ t0: 0, events: [{ n: 0, t: 0, key: 'k', kind: 'tool_call', id: 'w', tool: 'Write', toolKind: 'edit', title: 'Write src/a.ts', diff: { path: 'src/a.ts', old: '', new: diffNew } } as never] });
  const before = body.length > 600 ? body.slice(0, 599) + '…' : body; // what the reader kept before (600 characters)
  assert.equal(say(d.new), say(before), 'the narrator sees exactly what it saw');
});

test('a new file opens on its body, not its imports; its badge says how long it is', () => {
  const src = "import { z } from 'zod';\nimport type { Db } from '../db';\nimport {\n  a,\n  b,\n} from './x';\n\n// balances per user\nexport async function balances(db: Db, userId: string) {\n  const rows = await db.query('x', [userId]);\n  return rows.map(r => r.total);\n}\n";
  const s = shotFor({ toolKind: 'edit', diff: { path: 'src/services/balances.ts', old: '', new: src, lines: 214 } }, { ok: true })!;
  assert.deepEqual(s.lines.map(l => l[0]), ['export async function balances(db: Db, userId: string) {', '  const rows = await db.query(\'x\', [userId]);', '  return rows.map(r => r.total);', '}']);
  assert.equal(s.fileLines, 214);
  const py = shotFor({ toolKind: 'edit', diff: { path: 'tide.py', old: '', new: '"""Tides."""\nfrom __future__ import annotations\nimport math\nfrom pathlib import (\n    Path,\n)\n\ndef high(t):\n    return math.sin(t)\n' } }, { ok: true })!;
  assert.equal(py.lines[0]![0], 'def high(t):');
  // a file that is only imports: its head, as before
  const only = shotFor({ toolKind: 'edit', diff: { path: 'index.ts', old: '', new: "export * from './a';\nexport * from './b';\n" } }, { ok: true })!;
  assert.equal(only.lines.length, 2);
  // an edit is untouched: its changed lines
  const edit = shotFor({ toolKind: 'edit', diff: { path: 'a.ts', old: 'import x from "y";\nconst a = 1;', new: 'import x from "y";\nconst a = 2;' } }, { ok: true })!;
  assert.deepEqual(edit.lines.map(l => l[1]), ['ctx', 'del', 'add']);
  assert.equal(edit.fileLines, undefined);
});

test('a command is split by the shell\'s rules: quotes keep a grep pattern whole', () => {
  const cmd = 'grep -n "fitColumns\\|rowHeight(\\|grid.bench\\b" web/src/main.ts | head -40';
  assert.deepEqual(splitTop(cmd).map(x => x.trim()), ['grep -n "fitColumns\\|rowHeight(\\|grid.bench\\b" web/src/main.ts', 'head -40']);
  assert.ok(!/"…"/.test(shortCmd(cmd)), shortCmd(cmd));
  assert.deepEqual(splitTop("echo 'a;b' && ls"), ["echo 'a;b' ", ' ls']);
});

test('an inline script reads in words: its language, what it does to which files, the step it ends with', () => {
  const sea = "cd ~/projects/harbour && python3 - <<'EOF'\nfrom pathlib import Path\np = Path('crates/engine/src/depth.rs')\ns = p.read_text()\np.write_text(s.replace('a', 'b'))\nEOF\ncargo test 2>&1 | tail -5";
  assert.equal(describeCmd(sea), 'python script · edits depth.rs · then cargo test');
  assert.equal(describeCmd("python3 -c \"import json; print(json.load(open('data/metrics.json'))['p95'])\""), 'python one-liner · reads metrics.json');
  assert.equal(describeCmd("python3 - <<'EOF'\nwith open('data/in.json') as f: d = f.read()\nwith open('data/out.csv', 'w') as f: f.write(d)\nEOF"), 'python script · writes out.csv · reads in.json');
  assert.equal(describeCmd("node -e \"require('fs').writeFileSync('out/report.csv', 'x')\""), 'node one-liner · writes report.csv');
  assert.equal(describeCmd("cat > src/log.ts <<'EOF'\nexport const log = 1;\nEOF\nnpm run typecheck"), 'write log.ts · then npm run typecheck');
  assert.equal(describeCmd('npm run build'), '$ npm run build');
  assert.deepEqual(filesNamed(sea), ['crates/engine/src/depth.rs']);
  // on screen: the agent's words as the headline, the script in words under it (also while it runs)
  const s = shotFor({ toolKind: 'execute', command: sea, desc: 'Swap the depth constant and rerun the tests' }, null)!;
  assert.deepEqual([s.app, s.title, s.cmd], ['tests', 'Swap the depth constant and rerun the tests', 'python script · edits depth.rs · then cargo test']);
  const t = shotFor({ toolKind: 'execute', command: sea.replace('cargo test 2>&1 | tail -5', 'echo done'), desc: 'Swap the depth constant' }, null)!;
  assert.deepEqual([t.app, t.cmd, t.touches], ['term', 'python script · edits depth.rs', ['crates/engine/src/depth.rs']]);
});

test('a request from the shell is a command: its method, path and status, and what its JSON answer holds; never a web page', () => {
  const call = { toolKind: 'execute' as const, command: "curl -s -X POST http://127.0.0.1:4000/api/notes -d '{\"file\":\"todo.md\"}'", desc: 'Create a note' };
  const s = shotFor(call, { ok: true, excerpt: '{"id":"c1","file":"todo.md","x":0,"y":80}' })!;
  assert.equal(s.app, 'term');
  assert.deepEqual(s.lines, [['POST /api/notes', 'dim'], ['{ id, file, x, y }', 'out']]);
  assert.equal(describeCmd("curl -s -o /dev/null -w '%{http_code}' http://localhost:4310/api/health", '200'), 'GET /api/health → 200');
  assert.equal(jsonSummary('[{"a":1,"b":2},{"a":3,"b":4}]'), 'a list of 2: { a, b }');
  assert.equal(jsonSummary('not json'), null);
});

test('a browser step shows its page\'s title and the value it returned, never the code that ran or the page dump', () => {
  const call = { toolKind: 'other' as const, tool: 'mcp__playwright__browser_evaluate', browse: { act: 'run a script in the page', url: 'localhost:5173/checkout' } };
  const s = shotFor(call, { ok: true, excerpt: '### Result\n"Total: $41.98"\n### Ran Playwright code\n```js\nconst cdp = await page.context().newCDPSession(page);\nawait page.evaluate(() => 1);\n```\n### Page state\n- Page URL: http://localhost:5173/checkout\n- Page Title: Checkout · Tinyshop\n- Page Snapshot:\n```yaml\n- button "Pay" [ref=e3]\n```' })!;
  assert.deepEqual(s.page, { act: 'run a script in the page', title: 'Checkout · Tinyshop' });
  assert.deepEqual(s.lines, [['"Total: $41.98"', 'out']]);
  assert.ok(!JSON.stringify(s).includes('await') && !JSON.stringify(s).includes('cdp'), 'no code');
});

test('a search says what it looks for and where, finds hits in one file, marks the words', () => {
  const one = shotFor({ toolKind: 'execute', command: 'grep -n "fitColumns\\|rowHeight(\\|grid.bench\\b" web/src/main.ts | head -40' }, { ok: true, excerpt: '146:  if (fitColumns(x)) {\n210:  rowHeight(y)' })!;
  assert.equal(one.head, 'Looking for “fitColumns” or “rowHeight(” +1 in main.ts');
  assert.deepEqual(one.lines, [['main.ts:146', 'hit', 'if (fitColumns(x)) {'], ['main.ts:210', 'hit', 'rowHeight(y)']]);
  assert.deepEqual(one.match, ['fitColumns', 'rowHeight(', 'grid.bench']);
  assert.equal(one.badge, '2 hits');
  const tool = shotFor({ toolKind: 'search', tool: 'Grep', title: 'grep previous period server/src', locations: ['server/src'] }, { ok: true, excerpt: 'server/src/a.ts:3:// previous period' })!;
  assert.equal(tool.head, 'Looking for “previous period” in server/src');
  assert.deepEqual(searchOf({ toolKind: 'execute', command: 'rg -i "todo|fixme" src' }), { terms: ['todo', 'fixme'], where: 'src', list: false, nocase: true });
  assert.equal(shotFor({ toolKind: 'execute', command: 'find . -name "*.spec.ts"' }, { ok: true, excerpt: './e2e/a.spec.ts\n./e2e/b.spec.ts' })!.head, 'Files named “*.spec.ts”');
});

const RUNNERS: Record<string, [string, Array<[string, string]>, string]> = {
  node: ['▶ cart\n  ✔ sums the lines (0.8ms)\n  ✖ rounds each line (2.1ms)\n    AssertionError [ERR_ASSERTION]: Expected values to be strictly equal:\n    41.98 !== 41.97\nℹ tests 2\nℹ pass 1\nℹ fail 1\n✖ failing tests:\n\n✖ rounds each line (2.1ms)', [['sums the lines', 'pass'], ['rounds each line', 'fail']], 'Expected values to be strictly equal: 41.98 !== 41.97'],
  jest: ['FAIL src/cart.test.js\n  cart\n    ✓ sums the lines (3 ms)\n    ✕ rounds each line (5 ms)\n\n  ● cart › rounds each line\n\n    expect(received).toBe(expected)\n\n    Expected: 41.97\n    Received: 41.98\n\nTests:       1 failed, 1 passed, 2 total', [['sums the lines', 'pass'], ['rounds each line', 'fail']], 'Expected: 41.97 · Received: 41.98'],
  playwright: [PLAYWRIGHT, [['opens a blank note', 'pass'], ['keeps italics when pasting', 'fail'], ['home loads', 'pass']], 'Expected substring: "<em>note</em>" · Received string: "note"'],
  pytest: ['tests/test_tide.py::test_low PASSED [ 50%]\ntests/test_tide.py::test_high FAILED [100%]\n___ test_high ___\n>       assert high(2) == 3\nE       assert 2 == 3\nFAILED tests/test_tide.py::test_high - assert 2 == 3\n1 failed, 1 passed in 0.04s', [['test_tide.py › test_low', 'pass'], ['test_tide.py › test_high', 'fail']], 'assert 2 == 3'],
  cargo: ["running 2 tests\ntest tide::low ... ok\ntest tide::high ... FAILED\n\n---- tide::high stdout ----\nthread 'tide::high' panicked at src/tide.rs:10:5:\nassertion `left == right` failed\ntest result: FAILED. 1 passed; 1 failed; 0 ignored", [['tide::low', 'pass'], ['tide::high', 'fail']], 'assertion `left == right` failed'],
  go: ['=== RUN   TestLow\n--- PASS: TestLow (0.00s)\n=== RUN   TestHigh\n    tide_test.go:12: got 2, want 3\n--- FAIL: TestHigh (0.00s)\nFAIL\nFAIL\texample.com/tide\t0.002s', [['TestLow', 'pass'], ['TestHigh', 'fail']], 'got 2, want 3'],
};

test('a test run lists its tests by name for the common runners, and says why the failing one failed', () => {
  for (const [name, [out, rows, why]] of Object.entries(RUNNERS)) {
    assert.deepEqual(testRows(out).map(r => [r.name, r.state]), rows, name);
    assert.equal(testRows(out).find(r => r.state === 'fail')?.why, why, name);
    assert.deepEqual([testCounts(out).passed, testCounts(out).failed], [rows.filter(r => r[1] === 'pass').length, 1], `${name} counts`);
  }
  // vitest without --verbose lists its files
  assert.deepEqual(testRows(' ✓ src/cart/total.test.ts (6 tests) 12ms\n ✓ src/cart/lines.test.ts (6 tests) 9ms\n\n Test Files  2 passed (2)\n      Tests  12 passed (12)').map(r => r.name), ['total.test.ts · 6 tests', 'lines.test.ts · 6 tests']);
});

test('the test window: failing tests by name with why; its tests tick in as the result lands; a run that is running shows its command', () => {
  const s = shotFor({ toolKind: 'execute', command: 'npx playwright test', desc: 'Run the browser tests' }, { ok: false, excerpt: headTail(PLAYWRIGHT), screen: PLAYWRIGHT })!;
  assert.deepEqual([s.app, s.head, s.ok], ['tests', '1 failed · 2 passed', false]);
  assert.deepEqual(s.lines, [['✗ keeps italics when pasting', 'bad'], ['Expected substring: "<em>note</em>" · Received string: "note"', 'dim']]);
  assert.deepEqual(s.tests, [['opens a blank note', 'pass'], ['keeps italics when pasting', 'fail'], ['home loads', 'pass']]);
  assert.equal(s.out, undefined, 'its tests tick in, not its raw output');
  const running = shotFor({ toolKind: 'execute', command: 'npx playwright test e2e/editor.spec.ts' }, null)!;
  assert.deepEqual([running.app, running.cmd, running.touches], ['tests', '$ npx playwright test e2e/editor.spec.ts', ['e2e/editor.spec.ts']]);
});

test('the result lands after its output has scrolled by: a longer output, a later summary; nothing changes for a shot without one', () => {
  const plan = (sh: Partial<Shot>) => planShot({ app: 'term', head: 'x', lines: [], ok: true, ...sh } as Shot, 10, false, new WordMeter());
  const plain = plan({});
  assert.equal(plain.payT, plain.headT + PAYOFF.term!);
  assert.equal(plain.revealT, plain.headT);
  const out = Array.from({ length: 30 }, (_, i) => `line ${i}`);
  const long = plan({ out });
  assert.equal(long.payT, long.headT + revealFor({ ok: true, out }));
  assert.ok(revealFor({ ok: true, out }) <= 1.6);
  // a replay's compressed wait comes first; the demo's shots (a wait, no output) land exactly when they did
  const demo = planShot({ app: 'tests', head: '6 passed', lines: [], ok: true, wait: 1.2, counts: { passed: 6, failed: 0, errors: 0, skipped: 0, total: 6, dots: '' } } as Shot, 10, true, new WordMeter());
  assert.equal(demo.revealT, demo.headT + 1.2);
  assert.equal(demo.payT, demo.headT + PAYOFF.tests! + 1.2);
  // a running command (live, no result yet) has nothing to reveal
  assert.equal(revealFor({ ok: null, out }), 0);
  // a short output shows as itself, without a scroll
  assert.equal(shotFor({ toolKind: 'execute', command: 'npm run build' }, { ok: true, excerpt: 'built in 2s' })!.out, undefined);
  assert.equal(shotFor({ toolKind: 'execute', command: 'npm run build' }, { ok: true, excerpt: out.join('\n') })!.out?.length, 30);
  // a git step lists what it printed as its own lines: nothing to scroll first
  assert.equal(shotFor({ toolKind: 'execute', command: 'git status --short' }, { ok: true, excerpt: [' M a.ts', ' M b.ts', '?? c.ts', '?? d.ts'].join('\n') })!.out, undefined);
});
