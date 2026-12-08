// The playback timing check (tools/timing-check.ts): a line on time passes; a late voice, a caption without its
// voice, a caption out of step and a line before its result settled are each caught.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { lineTimings, spread } from '../tools/timing-check.ts';

const base = () => ({ says: [] as Array<{ t: number; line: string | null; text: string; idle: boolean }>, plays: [] as Array<{ t: number }>, caps: [] as Array<{ t: number; text: string }>, shots: [] as Array<{ app: string; ok: boolean | null; t0: number; done: number }>, boss: [] as Array<{ t: number }> });

test('a line on its cue, after its result settled, with its caption: no faults', () => {
  const log = base();
  log.shots.push({ app: 'tests', ok: false, t0: 10, done: 11.5 });
  log.says.push({ t: 12.5, line: 'l0', text: 'Oh, not again…', idle: false });
  log.plays.push({ t: 12.52 }); log.caps.push({ t: 12.52, text: 'Oh, not again…' }, { t: 15, text: '' });
  const [l] = lineTimings(log);
  assert.equal(l!.kind, 'result'); assert.deepEqual(l!.faults, []);
  assert.deepEqual(spread([l!]).result!.afterCause, [1.02, 1.02, 1.02]);
});
test('a slow clip, a caption without a voice, a caption out of step and a line before its result settled are faults', () => {
  const log = base();
  log.shots.push({ app: 'tests', ok: true, t0: 10, done: 13 });
  log.says.push({ t: 12, line: 'l0', text: 'Yes!', idle: false }, { t: 20, line: 'l1', text: 'Hmm.', idle: false }, { t: 30, line: 'l2', text: 'Right.', idle: false });
  log.plays.push({ t: 12.9 }, { t: 30.1 });
  log.caps.push({ t: 12.9, text: 'Yes!' }, { t: 14, text: '' }, { t: 21.5, text: 'Hmm.' }, { t: 23, text: '' }, { t: 30.5, text: 'Right.' });
  const [a, b, c] = lineTimings(log);
  assert.ok(a!.faults.some(f => /after its cue/.test(f)) && a!.faults.some(f => /before its result settled/.test(f)), a!.faults.join('; '));
  assert.ok(b!.faults.includes('caption without its voice'));
  assert.ok(c!.faults.some(f => /off its voice/.test(f)));
});
