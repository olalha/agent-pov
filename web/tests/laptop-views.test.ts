// The laptop's tool windows as they are drawn (src/laptop.ts): a command at work shows itself, the files it names and
// a calm spinner with its seconds; its output scrolls by as the result lands; a test run ticks its tests in; a search
// marks the words it looks for; the editor keeps a tab per file; a browser step is drawn on a page; the chat can hold
// what it held when the viewer joined. A stand-in context lists the text drawn.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Laptop, phaseOf, rowsShown, squareSize, matchSpans, workHead, cmdLine, MAX_SQUARES } from '../src/laptop.ts';

/** A stand-in 2D context: everything a drawing calls is there; fillText is listed with its colour. */
function fakeCtx(): { g: CanvasRenderingContext2D; texts: Array<{ s: string; fill: string; x: number; y: number }> } {
  const texts: Array<{ s: string; fill: string; x: number; y: number }> = [];
  const state: Record<string, unknown> = { fillStyle: '#000', strokeStyle: '#000', font: '10px x', globalAlpha: 1, textAlign: 'left', textBaseline: 'alphabetic', lineWidth: 1 };
  const g = new Proxy(state, {
    get: (t, k) => {
      if (k === 'measureText') return (s: string) => ({ width: String(s).length * 6 });
      if (k === 'fillText') return (s: string, x: number, y: number) => { texts.push({ s: String(s), fill: String(t.fillStyle), x, y }); };
      if (k in t) return t[k as string];
      return () => {};
    },
    set: (t, k, v) => { t[k as string] = v; return true; },
  }) as unknown as CanvasRenderingContext2D;
  return { g, texts };
}
/** The real laptop with a stand-in context (no canvas, no texture). */
function laptop(): { L: Laptop; texts: Array<{ s: string; fill: string; x: number; y: number }>; at: (t: number) => string[] } {
  const L = Object.create(Laptop.prototype) as Laptop;
  const { g, texts } = fakeCtx();
  Object.assign(L, { pays: [], toasts: [], popups: [], wall: 0, t: 0, W: 480, H: 300, C: { text: '#d7dae3', dim: '#8a90a2', accent: '#7fb0ff', green: '#6be38a', red: '#ff6b6b', yellow: '#ffd166', win: '#1b1e27', title: '#2c3040' }, g, textLook: { av: '♥', color: '#2a6b4a' }, textWith: 'Home' });
  L.reset();
  const at = (t: number) => { L.t = t; texts.length = 0; const s = L.shots[L.focal!]; const fn = { tests: L.drawTests, browser: L.drawBrowser } as Record<string, typeof L.drawShot>; (fn[L.focal!] || L.drawShot).call(L, 5, 36, 470, 240, s); return texts.map(x => x.s); };
  return { L, texts, at };
}
const step = (L: Laptop, to: number) => { while (L.t < to - 1e-9) L.update(Math.min(0.05, to - L.t), { draw: false }); };

test('phases: a live command works until its result comes; a replay works for its wait, then reveals, then settles', () => {
  assert.equal(phaseOf({ app: 'term', ok: null, headT: 1, payT: 1.45 }, 30), 'working', 'live: open-ended');
  const s = { app: 'term', ok: true, headT: 1, revealT: 2.2, payT: 3.4, out: ['a', 'b', 'c', 'd', 'e'] };
  assert.deepEqual([0.5, 1.5, 2.5, 3.5].map(t => phaseOf(s, t)), ['before', 'working', 'reveal', 'settled']);
  assert.equal(phaseOf({ app: 'term', ok: true, headT: 1, revealT: 1, payT: 1.45 }, 1.2), 'settled', 'nothing to reveal: settled at once');
  assert.equal(phaseOf({ app: 'tests', ok: true, headT: 1, revealT: 1, payT: 1.6 }, 1.2), 'reveal', 'a test run\'s squares fill in');
  assert.deepEqual([0, 0.5, 1, 1.01].map(t => rowsShown(10, 0, 1, t)), [0, 5, 10, 10]);
});

test('a command at work: the agent\'s words, the command typed in, the files it names, a spinner and its real seconds', () => {
  const { L, texts, at } = laptop();
  L.show({ app: 'term', head: 'Swap the depth constant', title: 'Swap the depth constant', cmd: 'python script · edits depth.rs · then cargo test', touches: ['crates/engine/src/depth.rs', 'crates/engine/src/tide.rs'], ok: null, badge: null, lines: [['python script · edits depth.rs · then cargo test', 'dim']] });
  step(L, 0.01);
  const drawn = at(28.4);
  assert.ok(drawn.includes('Swap the depth constant'), drawn.join(' | '));
  assert.ok(drawn.includes('python script · edits depth.rs · then cargo test'));
  assert.ok(drawn.some(s => /tide\.rs/.test(s)) && !drawn.some(s => /^sea\.rs$/.test(s)), 'the files not already named');
  assert.ok(drawn.includes('running…  28 s'), 'its real seconds');
  assert.ok(!texts.some(x => x.s === '···'), 'no badge while it works: the spinner says it');
});

test('the result lands: its output scrolls by under the command, then the summary; a result carries its own running view on', () => {
  const { L, at } = laptop();
  L.show({ app: 'term', head: '$ npm run build', cmd: '$ npm run build', ok: null, badge: null, lines: [] });
  step(L, 5);
  const out = Array.from({ length: 20 }, (_, i) => `built chunk ${i}`);
  L.show({ app: 'term', head: '$ npm run build', cmd: '$ npm run build', ok: true, badge: 'ok', lines: [['built chunk 19', 'out']], out });
  step(L, 5.01);
  const s = L.shots.term!;
  assert.equal(s.cont, true, 'the same command: the headline stays');
  const mid = at((s.revealT + s.payT) / 2);
  assert.ok(mid.some(x => /^built chunk \d+$/.test(x)) && !mid.includes('built chunk 19'), `half the output so far: ${mid.join(' | ')}`);
  const end = at(s.doneT + 0.1);
  assert.deepEqual(end.filter(x => /built chunk/.test(x)), ['built chunk 19'], 'settled: the condensed view');
});

test('a test run: its tests tick in by name as the squares fill, then the failure says why', () => {
  const { L, at } = laptop();
  const tests: Array<[string, string]> = [['opens a blank note', 'pass'], ['keeps italics when pasting', 'fail'], ['home loads', 'pass']];
  L.show({ app: 'tests', head: '1 failed · 2 passed', title: 'Run the browser tests', ctx: 'npx playwright test', cmd: '$ npx playwright test', ok: false, counts: { passed: 2, failed: 1, errors: 0, skipped: 0, total: 3, dots: '' }, tests, lines: [['✗ keeps italics when pasting', 'bad'], ['Expected substring: "<em>note</em>"', 'dim']] });
  step(L, 0.01);
  const s = L.shots.tests!;
  const during = at(s.payT - 0.01);
  assert.ok(during.includes('Run the browser tests'), 'the agent\'s words until it lands');
  assert.ok(during.some(x => x === '✓ opens a blank note') && during.some(x => x === '✗ keeps italics when pasting'), during.join(' | '));
  const after = at(s.doneT + 0.2);
  assert.ok(after.includes('1 failed · 2 passed') && after.includes('FAIL'));
  assert.ok(after.includes('✗ keeps italics when pasting') && after.some(x => /Expected substring/.test(x)));
});

test('test squares: up to 200 tests as squares (smaller as there are more, three rows at most), more as a bar', () => {
  assert.equal(squareSize(6, 450)!.sq, 7);
  const big = squareSize(180, 450)!;
  assert.ok(big.rows <= 3 && big.sq < 7, JSON.stringify(big));
  assert.equal(squareSize(MAX_SQUARES + 1, 450), null);
  assert.ok(squareSize(88, 332)!.rows <= 3, 'a phone');
});

test('a search marks the words it looks for, whatever their case when it ignored case', () => {
  assert.deepEqual(matchSpans('if (fitColumns(x)) rowHeight(y)', ['fitColumns', 'rowHeight(']), [[4, 14], [19, 29]]);
  assert.deepEqual(matchSpans('TODO: tidy', ['todo'], true), [[0, 4]]);
  assert.deepEqual(matchSpans('aaa', ['aa']), [[0, 2]]);
  assert.deepEqual(matchSpans('x', undefined), []);
});

test('the headline while a command works, and the command line under it', () => {
  assert.equal(workHead({ app: 'tests', head: 'running…', ok: null }), 'Running the tests');
  assert.equal(workHead({ app: 'term', head: 'ImportError: no module', ok: false, title: undefined, cmd: undefined }), 'running…', 'an error never shows before it has run');
  assert.equal(cmdLine({ app: 'term', head: '$ npm run build', cmd: '$ npm run build' }), null, 'the headline is the command already');
  assert.equal(cmdLine({ app: 'tests', head: '6 passed', ctx: 'npx playwright test' }), '$ npx playwright test', 'an older recording: its command');
});

test('the editor keeps a tab per file opened in this watch, the newest last; a new file marked', () => {
  const { L, at } = laptop();
  for (const [i, f] of ['balances.ts', 'ledger.ts', 'settings.ts'].entries()) {
    L.show({ app: 'editor', head: f, ctx: 'src', isNew: i > 0, plus: 4, minus: 0, ok: true, lines: [['export const x = 1;', 'add']] });
    step(L, (i + 1) * 3);
  }
  assert.deepEqual(L.shots.editor!.tabs!.map(t => [t.name, t.isNew]), [['balances.ts', false], ['ledger.ts', true], ['settings.ts', true]]);
  const drawn = at(L.t);
  assert.ok(['balances.ts', 'ledger.ts', 'settings.ts'].every(f => drawn.includes(f)), drawn.join(' | '));
  L.show({ app: 'editor', head: 'ledger.ts', ctx: 'src', isNew: false, plus: 1, minus: 1, ok: true, lines: [] });
  step(L, 12);
  assert.deepEqual(L.shots.editor!.tabs!.map(t => t.name), ['balances.ts', 'settings.ts', 'ledger.ts'], 'back to a file: its tab moves to the end, still marked new');
  assert.equal(L.shots.editor!.tabs!.at(-1)!.isNew, true);
});

test('a browser step drawn as a page: its title, the element it acts on, a value it returned; a field typed into by its name', () => {
  const { L, at } = laptop();
  L.show({ app: 'browser', head: 'Click Save button', url: 'localhost:3000/settings', ok: true, page: { act: 'click', target: 'Save button', title: 'Settings · agent-pov' }, lines: [['Saved 3 settings', 'out']] });
  step(L, 0.01);
  const s = L.shots.browser!;
  const drawn = at(s.doneT + 0.5);
  assert.ok(drawn.includes('Settings · agent-pov') && drawn.includes('Save button'), drawn.join(' | '));
  assert.ok(drawn.some(t => t.includes('Saved 3 settings')), `the value it returned, under the page: ${drawn.join(' | ')}`);
  L.show({ app: 'browser', head: 'Type into Password field', url: 'localhost:3000/login', ok: true, page: { act: 'type into', target: 'Password field' }, lines: [] });
  step(L, 3);
  const typed = at(L.shots.browser!.doneT + 0.5);
  assert.ok(typed.includes('Password field') && typed.includes('/login'), typed.join(' | '));
});

test('joining: the chat holds the boss\'s ask and the reply already, with no window change and no send sound', () => {
  const { L } = laptop();
  let sends = 0; L.onSend = () => { sends++; };
  L.chatSeed('boss', 'Fix the cent rounding on phones');
  L.chatSeed('me', 'On it');
  step(L, 2);
  assert.equal(L.focal, null, 'the chat did not come to the front');
  assert.deepEqual(L.chat.msgs.map(m => [m.who, m.text]), [['boss', 'Fix the cent rounding on phones'], ['me', 'On it']]);
  assert.equal(sends, 0);
});

test('the thinking strip: the real seconds since the agent\'s last move, gone with the next screen', () => {
  const { L, texts } = laptop();
  L.show({ app: 'term', head: '$ ls', ok: true, badge: 'ok', lines: [] });
  step(L, 2);
  L.thinking(12);
  step(L, 4.5);
  texts.length = 0; L.drawWindow('term', 0, 1, true);
  assert.ok(texts.some(x => x.s === 'thinking…  14 s'), texts.map(x => x.s).join(' | '));
  L.show({ app: 'term', head: '$ ls -la', ok: true, badge: 'ok', lines: [] });
  step(L, 6);
  texts.length = 0; L.drawWindow('term', 0, 1, true);
  assert.ok(!texts.some(x => /thinking/.test(x.s)));
});

test('a failure with no output to scroll still says its error only once it has run', () => {
  const { L, at } = laptop();
  L.show({ app: 'term', head: 'ModuleNotFoundError: No module named tide', title: 'Run the tide script', cmd: '$ python3 tide.py', ok: false, badge: 'error', lines: [['Run the tide script', 'dim']] });
  step(L, 0.01);
  const s = L.shots.term!;
  assert.ok(!at(s.payT - 0.05).includes('ModuleNotFoundError: No module named tide'), 'not before');
  assert.ok(at(s.payT + 0.05).includes('ModuleNotFoundError: No module named tide'), 'once it has run');
});

test('in the chat the agent thinking shows in the thread, like someone typing, never over the last message', () => {
  const { L, texts } = laptop();
  L.chatBoss('Make the export match the totals page.');
  step(L, 3);
  L.chatReply('On it.');
  step(L, 8);
  L.thinking(12);
  step(L, 9.5);
  texts.length = 0; L.drawWindow('chat', 0, 1, true);
  const think = texts.find(x => /^thinking… {2}\d+ s$/.test(x.s)), reply = texts.find(x => x.s === 'On it.');
  assert.ok(think && reply, texts.map(x => x.s).join(' | '));
  assert.ok(think!.y > reply!.y + 8, 'under the newest message, above the input');
});
