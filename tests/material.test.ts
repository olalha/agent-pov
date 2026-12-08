// Material for the long stretches: setups grounded in the screen and paid off by real events, tallies of visible
// repeats, and the long-stretch reading.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { Event } from '../src/types/events.ts';
import type { DirectorState } from '../src/types/director.ts';
import { parseSetup, grounded, watchSetups, setupReading, tallies, tallyReading, movedTallies, stretchReading, SETUP_TTL_S, LONG_STRETCH_S } from '../src/director/material.ts';

let k = 0, n = 0;
const ev = (t: number, kind: string, extra: Record<string, unknown> = {}) => ({ key: `k${k++}`, n: n++, t, kind, ...extra }) as unknown as Event;
const run = (t: number, id: string, cmd: string, ok: boolean, excerpt = '') => [ev(t, 'tool_call', { id, tool: 'Bash', toolKind: 'execute', title: cmd, command: cmd }), ev(t + 2, 'tool_result', { id, ok, excerpt })];
const edit = (t: number, path: string, body = 'x') => ev(t, 'tool_call', { id: `e${t}`, tool: 'Edit', toolKind: 'edit', title: path, diff: { path, old: 'a', new: body } });
const st = (): DirectorState => ({ summary: '', ask: '', stress: 0, fatigue: 0, gags: [], lines: [] } as unknown as DirectorState);

test('a setup must name something the viewer saw; malformed ones and unknown triggers are dropped', () => {
  const seen = '#4 EDITS src/money/rounding.ts [comments: "TODO: half cent"]\n#5 EXECUTE npm test';
  const s = parseSetup({ about: 'the rounding.ts TODO', bet: 'the half cent fails again', until: 'tests.fail' }, 'Half a cent. Watch it fail.', 30, 5, seen);
  assert.ok(s && s.until === 'tests.fail' && s.line === 'Half a cent. Watch it fail.');
  assert.equal(parseSetup({ about: 'the database migration', bet: 'it breaks', until: 'tests.fail' }, 'x', 30, 5, seen), null, 'names nothing on screen: not a setup');
  assert.equal(parseSetup({ about: 'rounding.ts', bet: 'x', until: 'the moon' }, 'x', 30, 5, seen), null, 'a trigger the code cannot detect');
  assert.equal(parseSetup({ about: 'rounding.ts', until: 'tests.fail' }, 'x', 30, 5, seen), null, 'no bet');
  assert.equal(parseSetup({ about: 'rounding.ts', bet: 'b', until: 'minutes', minutes: 99 }, 'x', 30, 5, seen)!.minutes, 10, 'minutes capped');
  assert.ok(grounded("'half cent'", seen) && !grounded('the deploy', seen));
});

test('setups are paid off only by real events after them, offered twice, and expire quietly', () => {
  n = 0;
  const evs = [edit(0, 'src/money/rounding.ts'), ...run(10, 'a', 'npm test', false, '1 failed · 7 passed'), edit(40, 'src/money/rounding.ts'), ...run(60, 'b', 'npm test', true, '8 passed')];
  const s1 = parseSetup({ about: 'rounding.ts', bet: 'red again', until: 'tests.fail' }, 'It will fail.', 5, 0, 'rounding.ts')!;
  const s2 = parseSetup({ about: 'rounding.ts', bet: 'back in that file soon', until: 'file.again' }, 'We will be back.', 5, 0, 'rounding.ts')!;
  const s3 = parseSetup({ about: 'rounding.ts', bet: 'green', until: 'tests.pass' }, 'Green, never.', 5, 0, 'rounding.ts')!;
  let kept = watchSetups([s1, s2, s3], evs.filter(e => e.t <= 20), 20);
  assert.equal(s1.paid?.what, 'the tests failed');
  assert.equal(s2.paid, undefined, 'not edited again yet');
  assert.equal(s3.paid, undefined, 'no pass yet: no payoff from the future');
  kept = watchSetups(kept, evs, 70);
  const paidNow = (x: typeof s2) => x.paid; // read afresh (the assertion above narrowed it)
  assert.match(paidNow(s2)!.what, /rounding\.ts was edited again/);
  assert.equal(paidNow(s3)?.what, 'the tests passed');
  const state = st(); state.setups = kept;
  const r = setupReading(state, 70);
  assert.match(r, /A SETUP PAID OFF: at 0:05 you said "It will fail\." \(your bet: red again\); now the tests failed \(#\d+\)/);
  setupReading(state, 71);
  assert.equal(watchSetups(state.setups!, evs, 72).length, 0, 'each payoff offered twice, then gone');
  const old = parseSetup({ about: 'rounding.ts', bet: 'b', until: 'boss.reply' }, 'x', 0, 99, 'rounding.ts')!;
  assert.equal(watchSetups([old], evs, SETUP_TTL_S + 1).length, 0, 'unpaid past its time: gone, no announcement');
});

test('tallies count visible repeats (two or more) and mark the ones that moved', () => {
  n = 0;
  const evs = [edit(0, 'src/a/ledger.ts'), edit(10, 'src/a/ledger.ts'), ...run(20, 'c1', 'npm run build', false), ...run(30, 'c2', 'npm run build', true), ...run(40, 't1', 'npm test', false, '1 failed · 7 passed'), ...run(50, 't2', 'npm test', true, '8 passed'), ev(60, 'user_msg', { text: 'quick one' }), ev(70, 'user_msg', { text: 'another' })];
  const list = tallies(evs, 80, 0, { knock: 2, sneeze: 1 });
  const labels = list.map(t => t.label);
  assert.ok(labels.includes('ledger.ts edited 2×') && labels.includes('"npm run build" run 2×') && labels.includes('test runs: 2 (1 red)') && labels.includes('the boss has written 2×') && labels.includes('in the room: a knock at the door ×2'));
  assert.ok(!labels.some(l => l.includes('sneeze')), 'one is not a repeat');
  const state = st();
  assert.match(tallyReading(state, list), /ledger\.ts edited 2× \(new\)/);
  const more = tallies([...evs, edit(90, 'src/a/ledger.ts')], 95, 0, { knock: 2 });
  assert.deepEqual(movedTallies(state, more).map(t => t.label), ['ledger.ts edited 3×'], 'read before the counts update');
  assert.match(tallyReading(state, more), /ledger\.ts edited 3× \(\+1 just now\)/);
  assert.equal(tallyReading(st(), []), '');
});

test('a long stretch without a light line offers real material, only while working, and never before 90 s', () => {
  n = 0;
  const evs = [edit(0, 'src/legacy/doNotTouch_v2.ts', '// TODO: nobody knows why\nexport function legacyTotal() {}')];
  const state = st(); state.lightAt = 0;
  assert.equal(stretchReading(state, evs, LONG_STRETCH_S - 5, true, []), '', 'not long yet');
  assert.equal(stretchReading(state, evs, 200, false, []), '', 'a wait is not a work stretch');
  const r = stretchReading(state, evs, 200, true, []);
  assert.match(r, /a long stretch: 200 s of work without a light line\. Real material here: doNotTouch_v2\.ts \[comments: "TODO: nobody knows why"; defines: legacyTotal\]/);
  assert.match(r, /silence if not \(never a filler\)/);
  assert.equal(stretchReading(state, [], 200, true, []), '', 'nothing real to offer: nothing said');
});

test('a line naming something on screen waits for it to come back: a callback chance, from real events only', async () => {
  const { implicitSetup } = await import('../src/director/material.ts');
  n = 0;
  const seen = '#3 EDITS src/money/round.ts\n#4 EXECUTE npm test';
  const s = implicitSetup('round.ts again. It knows my name by now.', 30, 4, seen)!;
  assert.deepEqual([s.about, s.until, s.bet], ['round.ts', 'mention', '']);
  assert.equal(implicitSetup('Nothing to see in the ledger of doom.', 30, 4, seen), null, 'names nothing shown: no setup');
  assert.equal(implicitSetup("'the haunted cache' strikes again", 30, 4, seen), null, 'a quoted name the screen never showed: none');
  const evs = [ev(0, 'user_msg', { text: 'x' }), ev(1, 'x', {}), ev(2, 'x', {}), ev(3, 'x', {}), ev(4, 'x', {}), edit(60, 'src/money/round.ts')];
  const kept = watchSetups([s], evs, 70);
  assert.equal(kept[0]!.paid?.what, 'round.ts is open again');
  const state = st(); state.setups = kept;
  assert.match(setupReading(state, 70), /^A CALLBACK CHANCE: at 0:30 you said "round\.ts again\. It knows my name by now\."; now round\.ts is open again \(#5\)\. A callback to your own line if it is funny/);
  const quiet = implicitSetup('round.ts again.', 30, 4, seen)!;
  assert.equal(setupReading({ ...st(), setups: [quiet] }, 40), '', 'a waiting callback is not announced');
});
