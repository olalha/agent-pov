// The narrator's state: the watch's own clock and facts (streaks, the same failure again, bursts as one ask), the
// real moments a callback may use, what an edit holds, and the backstops on what it writes.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import type { Event } from '../src/types/events.ts';
import { situation, moodAt, factsAt, momentsLog, jobArc, runningAt } from '../src/director/situation.ts';
import { inside, describeChunk } from '../src/director/chunk.ts';
import { keepSwearMarks, prepareVoiceText } from '../src/director/voice-text.ts';
import { exampleLines, guardExamples } from '../src/director/repeats.ts';
import { guardShapes, shapeReading, patternKeys, soundReading, targetOf, targetReading } from '../src/director/shapes.ts';
import { prefix, tail } from '../src/director/prompt.ts';
import { newState, applyPatch, rememberLine } from '../src/director/direct.ts';

let k = 0, n = 0;
const ev = (t: number, kind: string, extra: Record<string, unknown> = {}) => ({ key: `k${k++}`, n: n++, t, kind, ...extra }) as unknown as Event;
const run = (t: number, id: string, cmd: string, ok: boolean, excerpt = '') => [ev(t, 'tool_call', { id, tool: 'Bash', toolKind: 'execute', title: cmd, command: cmd }), ev(t + 2, 'tool_result', { id, ok, excerpt })];

test('the watch has its own clock: history before it only fades in, the mood and the asks count from the join', () => {
  const hist = [ev(0, 'user_msg', { text: 'build the ledger' }), ...Array.from({ length: 6 }, (_, i) => ev(100 + i * 10, 'user_msg', { text: `change ${i} please` }))];
  const from = 5000;
  const live = [ev(5010, 'user_msg', { text: 'can you make it blue' })];
  const s = situation([...hist, ...live], 5020, { from });
  assert.match(s, /^watching for 0:20/);
  assert.doesNotMatch(s, /session time/);
  const m = moodAt([...hist, ...live], 5020, from);
  assert.equal(m.asks, 1, 'only this watch\'s asks are counted');
  assert.ok(m.level < 0.4, `old history doesn't send the mood to the peak (${m.level})`);
});

test('a burst of boss notes is one ask; the same failure again is counted and marked BIG', () => {
  const evs = [ev(0, 'user_msg', { text: 'make the export' }), ev(60, 'user_msg', { text: 'actually make it a bit bigger' }), ev(70, 'user_msg', { text: 'and bolder please' }), ev(75, 'user_msg', { text: 'and blue?' })];
  assert.equal(moodAt(evs, 80).asks, 2, 'three notes in a minute count once');
  const fail = '✖ rounds half a cent up (2ms)\nℹ fail 1';
  const all = [...evs, ...run(100, 'a', 'npm test', false, fail), ...run(200, 'b', 'npm test', false, fail)];
  const f = factsAt(all, 210);
  assert.deepEqual([f.failStreak, f.sameFail, f.sameFailWhat], [2, 2, 'rounds half a cent up']);
  assert.match(situation(all, 205), /BIG: the SAME failure again \(2× now\): rounds half a cent up/);
  const first = situation(all.slice(0, 6), 105);
  assert.match(first, /BIG: the first failure of the watch/);
  const fixed = [...all, ...run(300, 'c', 'npm test', true, 'ℹ pass 12')];
  assert.match(situation(fixed, 305), /BIG: green after the failures/);
  assert.match(momentsLog(fixed, 305).join('\n'), /1:42 first red of the watch[\s\S]*3:22 red again[\s\S]*5:02 green after the failures/);
});

test('any failed command counts toward the mood, a write that worked never reads as a win', () => {
  const evs = [...run(0, 'a', 'npm run build', false, 'error TS2322'), ...run(20, 'b', 'npm run build', false, 'error TS2322')];
  assert.ok(moodAt(evs, 30).level > moodAt([], 30).level + 0.1);
  assert.match(situation(evs, 30), /facts: failing runs back to back/);
  assert.doesNotMatch(situation(evs, 30), /facts: [^\n]*\d/, 'the facts carry no counts to recite');
});

test('an edit shows its comments and the names it defines; a read or a write that worked has no result line', () => {
  assert.equal(inside('// TODO: undo is not atomic\nexport function createLedger() {}\nconst x = 1;'), ' [comments: "TODO: undo is not atomic"; defines: createLedger]');
  const d = describeChunk({ t0: 0, events: [
    { key: 'a', n: 1, t: 0, kind: 'tool_call', id: 'e', tool: 'Write', toolKind: 'edit', title: 'src/ledger.ts', diff: { path: 'src/ledger.ts', old: '', new: '// a ledger\nexport class Ledger {}' } },
    { key: 'b', n: 2, t: 0.2, kind: 'tool_result', id: 'e', toolKind: 'edit', ok: true, excerpt: 'File created successfully' },
  ] as never });
  assert.match(d, /#1 \+0\.0s WRITES NEW FILE src\/ledger\.ts \[comments: "a ledger"; defines: Ledger\]/);
  assert.doesNotMatch(d, /File created|↳ ok/);
  assert.doesNotMatch(d, /\[diff/);
});

test('asterisks bleep swears only: an emphasised word loses them, a swear keeps them', () => {
  assert.equal(keepSwearMarks("Oh, it's a *grep* now. For *fuck's* sake, *shit*."), "Oh, it's a grep now. For *fuck's* sake, *shit*.");
  assert.equal(prepareVoiceText('A *grep*. *Damn* it.').caption, 'A grep. *Damn* it.');
});

test('a line copying an example the narrator was shown is taken out; a fresh one stays', () => {
  const ex = exampleLines(prefix('happy', { live: true }));
  assert.ok(ex.length > 10);
  const { beats, dropped } = guardExamples([{ at: 0, say: { text: "Red! One little red one. Hello, you." } }, { at: 1, say: { text: 'The ledger says minus zero. Adorable.' } }], ex);
  assert.equal(dropped, 1);
  assert.equal(beats[1]!.say?.text, 'The ledger says minus zero. Adorable.');
});

test('the narrator remembers the lines that played, its thread and running jokes, and reads its own pace', () => {
  const st = newState();
  applyPatch(st, { thread: 'the half cent', bits: ['quick one ×3'] }, [], 10);
  assert.equal(st.thread, 'the half cent');
  rememberLine(st, 'Half a cent. Again.', 20);
  const t = tail(st, '#1 +0.0s EDITS x', { i: 1, duration: 1, waitAfter: 0, maxLines: 1, now: 200, watching: 200, moments: ['0:40 first red of the watch: x'] });
  assert.match(t, /your last line: 3 min ago · lines in the last 10 min: 1 \(quiet for a while/);
  assert.match(t, /thread: the half cent\nbits: \(none live\) · RETIRED \(landed three times, done for this watch\): quick one\n/, 'a joke that has landed three times is retired (set up, built, paid off)');
  applyPatch(st, { bits: ['quick one ×2', 'the skeleton ×3'] }, [], 30);
  assert.match(tail(st, '#1 +0.0s EDITS x', { i: 1, duration: 1, waitAfter: 0, maxLines: 1, now: 200 }), /bits: quick one ×2 · RETIRED \(landed three times, done for this watch\): the skeleton\n/);
  assert.match(t, /earlier in this watch \(real moments, for callbacks\): 0:40 first red/);
  assert.match(t, /your last lines .*: \(3 min ago\) "Half a cent\. Again\."/);
});

test('a prepared line\'s new presuppositions: the same failure again, green again, many files written with nothing run', async () => {
  const { createTimeline } = await import('../src/director/compile.ts');
  const evs: Event[] = [];
  const call = (id: string, cmd: string) => evs.push({ key: id, t: evs.length, kind: 'tool_call', id, tool: 'Bash', toolKind: 'execute', title: cmd, command: cmd } as Event);
  const res = (id: string, ok: boolean, excerpt: string) => evs.push({ key: id + 'r', t: evs.length, kind: 'tool_result', id, ok, excerpt } as Event);
  call('a', 'npm test'); res('a', false, 'ℹ pass 3\nℹ fail 1'); call('b', 'npm test'); res('b', false, 'ℹ pass 3\nℹ fail 1');
  const line = (id: string) => ({ id, text: 'x', speak: 'x', dur: 1, phrase: id });
  const needs = (id: string) => ({ again: ['same-fail'], streak: ['pass-streak'] } as Record<string, string[]>)[id];
  const tl = createTimeline(evs, { phrase: line, needs, improv: false });
  const chunk = (i: number, ns: number[]) => ({ i, t0: ns[0]!, t1: ns[ns.length - 1]!, events: ns.map(n => ({ ...evs[n]!, n })) as never });
  tl.addChunk(chunk(0, [0, 1]), [{ at: 0, screen: [{ tool: 'show', ev: 0 }] }, { at: 0.5, say: { text: '', phrase: 'again' }, on: 1 }]);
  assert.equal(tl.lines.length, 0, 'the first failure is no "again"');
  tl.addChunk(chunk(1, [2, 3]), [{ at: 0, screen: [{ tool: 'show', ev: 2 }] }, { at: 0.5, say: { text: '', phrase: 'again' }, on: 3 }]);
  assert.equal(tl.lines.length, 1, 'the second one is');
});

test('a written line can name its closest recording ("alt"), kept through validation', async () => {
  const { validateBeats } = await import('../src/director/direct.ts');
  assert.deepEqual(validateBeats([{ at: 0, say: { text: 'Half a cent.', alt: 'a7-02' } }, { at: 1, say: { text: 'x', alt: 'BAD ID!' } }]).map(b => b.say), [{ text: 'Half a cent.', alt: 'a7-02' }, { text: 'x' }]);
});

test('the job\'s arc: the ask, how small the boss made it sound, how long ago, where it stands, how wide; never "nothing running" mid-turn', () => {
  const w = (t: number, path: string, lines: number, fresh = true) => ev(t, 'tool_call', { id: `w${t}`, tool: 'Write', toolKind: 'edit', title: path, diff: { path, old: fresh ? '' : 'a\n', new: Array.from({ length: lines }, (_, i) => `l${i}`).join('\n') } });
  const evs = [ev(0, 'user_msg', { text: 'just add a small export button' }), w(10, 'src/export/ExportButton.tsx', 40), w(20, 'src/export/csv.ts', 120), w(30, 'src/export/pdf.ts', 300), w(40, 'src/export/csv.ts', 30, false), w(50, 'src/export/xls.ts', 10)];
  assert.equal(jobArc(evs, 60), 'the job\'s arc: the boss asked "just add a small export button" just now and made it sound small; now: building, file after file, nothing run yet, a handful of files in');
  const red = [...evs, ...run(400, 't1', 'npm test', false, '1 failed · 7 passed'), ...run(500, 't2', 'npm test', false, '1 failed · 7 passed')];
  assert.match(jobArc(red, 600)!, /a good while ago and made it sound small; now: fixing after red, and not for the first time/);
  assert.match(jobArc([...red, ...run(700, 't3', 'npm test', true, '8 passed')], 1500)!, /ages ago .*now: green, after the reds/);
  assert.equal(jobArc([ev(0, 'agent_final', { text: 'hello' })], 10), null, 'no ask: no arc');
  const s = situation(evs, 45);
  assert.match(s, /in flight: no command running; the agent is at work/);
  assert.match(s, /facts: .*the job's arc: the boss asked/);
  assert.doesNotMatch(s.split('\n').find(l => l.startsWith('facts:'))!, /\d/, 'the facts carry no counts');
  assert.match(situation([...evs, ev(46, 'agent_final', { text: 'done' })], 60), /in flight: waiting on the boss/);
});

test('the narrator sees its own tics: the same first or last word in its last lines', () => {
  const st = newState();
  for (const [i, l] of ['Oh, a new file. Lovely.', 'Another table. Lovely.', 'Oh good, a config.'].entries()) rememberLine(st, l, 10 + i * 20);
  const t = tail(st, '#1 +0.0s EDITS x', { i: 1, duration: 1, waitAfter: 0, maxLines: 1, now: 80 });
  assert.match(t, /a tic in your last lines \(vary it\): starts with oh ×2, ends with lovely ×2/);
});

test('shapes across the whole watch: the state reads the ones used twice or more, and a written line that would use a spent one is dropped', () => {
  const st = newState();
  rememberLine(st, 'A docs page. For a skeleton. Lovely.', 10);
  rememberLine(st, 'Somebody has been burned by a leap year.', 200);
  assert.equal(shapeReading(st, 210), '', 'nothing used twice yet');
  rememberLine(st, 'Thirteen files and a README. Lovely.', 900);
  rememberLine(st, 'Somebody has been burned by a float.', 1500);
  const r = shapeReading(st, 1510);
  assert.match(r, /ends "… lovely\." ×2 \(spent\)/);
  assert.match(r, /phrase "somebody has been" ×2 \(spent\)/);
  const { beats, dropped } = guardShapes([{ at: 0, say: { text: 'Somebody has been burned by dates.' } }, { at: 1, say: { text: 'Pino, living in the basement.' } }, { at: 2, say: { text: 'x', phrase: 'a5-01' } }], st, 1600);
  assert.equal(dropped.length, 1, 'only the line with a spent shape');
  assert.equal(beats[0]!.say, undefined);
  assert.equal(beats[1]!.say?.text, 'Pino, living in the basement.');
  assert.equal(beats[2]!.say?.phrase, 'a5-01', 'a reviewed line has its own rules');
  assert.equal(guardShapes([{ at: 0, say: { text: 'Somebody has been at it again.' } }], st, 10 + 3600 + 1500).dropped.length, 0, 'an hour later the shape is free again');
  assert.ok(patternKeys('Thin routes, thick sums. Lovely.').includes('ends "… lovely."'));
  assert.match(tail(st, '#1 +0.0s EDITS x', { i: 1, duration: 1, waitAfter: 0, maxLines: 1, now: 1510 }), /shapes you already used this watch \(a new line takes none of them\): /);
});

test('how the dev sounds lately: long, untextured lines are read back (shorter next, a sound now and then); fine lines say nothing', () => {
  const long = ['A login. One login, for a cashflow app, and somebody has already written it a memoir.', 'Thirteen files for a skeleton, and now it is writing docs nobody asked for.', 'Generated from the schemas, so nobody will ever check it against the routes.'];
  assert.match(soundReading(long), /run long \(about 1\d words each\): make the next one SHORT/);
  assert.match(soundReading(long), /none of your last lines was a sound, a trail-off or a self-interruption/);
  assert.equal(soundReading(['Mm.', 'A memoir. For a login…', 'No — oh. Oh, it IS.']), '');
  assert.equal(soundReading(['One line only, however long it happens to be today.']), '', 'too few to tell');
});

test('a running command is named as the laptop shows it: the agent\'s own words for it, else the command', () => {
  const call = ev(10, 'tool_call', { id: 'r1', tool: 'Bash', toolKind: 'execute', title: "python3 - <<'EOF'", command: "python3 - <<'EOF'", desc: 'Patch the report to read the unit' });
  assert.match(situation([call], 30), /in flight: running: Patch the report to read the unit \(#\d+, 20 s so far\)/);
  assert.equal(runningAt([call], 30), 'running: Patch the report to read the unit');
  assert.equal(runningAt([ev(10, 'tool_call', { id: 'r2', tool: 'Bash', toolKind: 'execute', title: 'make deploy', command: 'make deploy' })], 30), 'running: make deploy');
});

test('the room: every scene has a description; the state names it with its light only when given', async () => {
  const { roomSeen, ROOM_INFO } = await import('../src/director/prompt.ts');
  const ids = [...readFileSync(new URL('../web/src/scenes/index.ts', import.meta.url), 'utf8').matchAll(/^\s{2}([a-z]+): \{ name:/gm)].map(m => m[1]);
  assert.ok(ids.length >= 7);
  for (const id of ids) assert.ok(ROOM_INFO[id!]?.about, `a description for ${id}`);
  assert.match(roomSeen({ scene: 'closet', tod: 'night' }), /^the room the viewer sees: a basement server closet \(.*bucket.*\); the light: night, dark outside\. .*"room": true\n$/);
  assert.equal(roomSeen(null), '');
  assert.equal(roomSeen({ scene: 'moonbase', tod: 'day' }), '', 'an unknown room: nothing');
});

test('live pace: about two lines a minute in busy stretches, quiet in waits; over twenty in ten minutes reads as too much', () => {
  const rep = tail(newState(), '#1 +0.0s EXECUTE npm test', { i: 1, duration: 1, waitAfter: 0, maxLines: 1, now: 60, mode: 'repertoire' });
  assert.match(rep, /in a busy stretch about one every 30–60 s when one fits; in waits mostly none/);
  assert.doesNotMatch(rep, /this whole recording has about/, 'live has no whole-recording budget');
  assert.match(prefix('grumpy', { live: true }), /a\n?\s*line every 30–60 s when one fits is right/);
  const st = newState();
  for (let i = 0; i < 12; i++) rememberLine(st, `Line about thing ${['a','b','c','d','e','f','g','h','i','j','k','l'][i]}.`, 100 + i * 30);
  assert.doesNotMatch(tail(st, '#1 +0.0s EDITS x', { i: 1, duration: 1, waitAfter: 0, maxLines: 1, now: 460 }), /a lot of talk/, 'twelve in ten minutes is a busy stretch, not too much');
});

test('the narrator is held to "opens with a quote" as a shape too (quote, then a verdict, file after file); the scorecard keeps its own patterns', async () => {
  const { narratorKeys, patternKeys } = await import('../src/director/shapes.ts');
  assert.ok(narratorKeys("'Rebuilt after every write.' Brave.").includes('opens with a quote'));
  assert.ok(!patternKeys("'Rebuilt after every write.' Brave.").includes('opens with a quote'), 'the scorecard definition is unchanged');
  const st = newState();
  for (const [i, l] of ["'Sums never drift.' Famous last words.", "'Always reads back complete.' Sure.", "'Transfers are never income.' Tell the bank."].entries()) rememberLine(st, l, 10 + i * 60);
  const { dropped } = guardShapes([{ at: 0, say: { text: "'Docs from the code.' So always right." } }, { at: 1, say: { text: 'Docs from the code. Always right, apparently.' } }], st, 200);
  assert.equal(dropped.length, 1, 'a fourth quote-opener in the hour is spent; the same thought without the formula plays');
});

test('joke targets: what a line aims at, by its event; four of the last five at one thing reads as "aim elsewhere"', () => {
  assert.equal(targetOf({ kind: 'user_msg' }), 'the boss');
  assert.equal(targetOf({ kind: 'tool_result', ok: false }, true), 'the tests');
  assert.equal(targetOf({ kind: 'tool_call', toolKind: 'edit' }), 'the code');
  assert.equal(targetOf({ kind: 'tool_result', ok: false }), 'a failure');
  assert.equal(targetOf(undefined), 'nothing on screen');
  const st = newState();
  st.targets = ['the code', 'the boss', 'the code', 'the code', 'the code'];
  assert.match(targetReading(st), /nearly all aimed at the code: aim the next one elsewhere when it fits/);
  st.targets = ['the code', 'the boss', 'the tests', 'the code', 'your own reply'];
  assert.equal(targetReading(st), '');
  assert.match(tail({ ...newState(), targets: ['the tests', 'the tests', 'the tests', 'the tests'] }, '#1 +0.0s EDITS x', { i: 1, duration: 1, waitAfter: 0, maxLines: 1, now: 60 }), /aimed at the tests/);
});

test('the room in the narrator\'s state is in plain words: its own events with their command names, the catalogue\'s answers, the repeats', async () => {
  const { IDLE_TASK } = await import('../src/director/prompt.ts');
  const st = newState(); st.roomAt = { coffee: 100 };
  assert.match(IDLE_TASK(st, 40, '', 'improv', '', '', { now: 220 }), /room events you caused: a sip of coffee from the mug \(coffee\) 2 min ago/);
});
