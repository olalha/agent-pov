// The laptop's screen as a queue (src/shared/screen-queue.ts) and the replay squeeze that plans with it
// (src/shared/squeeze.ts): a replay's cue times are the times its screens are seen, and what follows a screen (a line
// about it, the wait after a reply) moves with it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ScreenQueue, type QueueCue } from '../src/shared/screen-queue.ts';
import { squeezeCues, WAIT_AFTER_SEND } from '../src/shared/squeeze.ts';
import type { Cue, Line } from '../src/types/timeline.ts';

const git = (t: number, head: string, ok: boolean | null = true): QueueCue => ({ t, type: 'shot', app: 'git', head, ok, lines: [['M styles.css', 'gitM']] });

test('one change of screen at a time: the next waits until the one in front has settled and been read', () => {
  const q = new ScreenQueue();
  const a = q.place(git(10, 'git status · 2 changed'))!;
  assert.equal(a.t0, 10);
  assert.ok(a.holdUntil > a.doneT && a.doneT > 10);
  const b = q.place(git(10.5, 'git log'))!;
  assert.equal(b.t0, a.holdUntil, 'queued behind the first');
  // a line or a sound is no change of screen
  assert.equal(q.place({ t: 11, type: 'say', line: 'l0' }), null);
});

test('a result takes the place of its own "running…" at once; a git screen that made its commit is no failure', () => {
  const q = new ScreenQueue();
  q.place({ t: 5, type: 'shot', app: 'tests', head: 'running…', ok: null, lines: [] });
  const r = q.place({ t: 5.4, type: 'shot', app: 'tests', head: '8 passed', ok: true, lines: [] })!;
  assert.equal(r.t0, 5.4, 'no wait behind the running shot');
  const fail = new ScreenQueue().place(git(0, 'push failed', false))!, made = new ScreenQueue().place(git(0, 'committed 2539130', false))!;
  assert.ok(made.holdUntil < fail.holdUntil, 'a failure is held longer; a commit made is not one');
});

test('the squeeze levels a replay with its laptop: a screen that would wait comes when it is shown, and what follows moves with it', () => {
  const lines: Line[] = [{ id: 'l0', text: 'Shipped.', speak: 'Shipped.', dur: 2 }];
  // three git screens pulled close together, a line about the last, a reply and the wait after it
  const raw = [
    git(10, 'git status · 2 changed'), git(11.5, 'git log'), git(13, 'git push'),
    { t: 15, type: 'say', line: 'l0', dur: 2 },
    { t: 17.2, type: 'chat.reply', text: 'Shipped — commit 2539130 "Centre price card in the hero"' },
    { t: 18.5, type: 'idle', realWait: 0, dur: 10 },
  ] as unknown as Cue[];
  const { cues } = squeezeCues(raw, lines, { quiet: Infinity });
  const q = new ScreenQueue();
  for (const c of cues) { const p = q.place(c as unknown as QueueCue); if (p) assert.ok(p.t0 <= c.t + 0.011, `${c.type} at ${c.t} comes to the front at ${p.t0}`); }
  const at = (type: string, i = 0) => cues.filter(c => c.type === type)[i]!.t;
  const lag = at('shot', 2) - 13;
  assert.ok(lag > 0.3, `the push came ${lag.toFixed(2)} s later, behind the screens before it`);
  assert.ok(Math.abs(at('say') - 15 - lag) < 0.02, 'the line about it moved with it');
  // the reply is typed (about 36 characters a second) and sent before the wait on the boss begins
  const reply = new ScreenQueue(); let sent = 0;
  for (const c of cues) { const p = reply.place(c as unknown as QueueCue); if (p && c.type === 'chat.reply') sent = p.doneT; }
  assert.ok(at('idle') >= sent + WAIT_AFTER_SEND - 0.011, `the wait at ${at('idle')} s, the reply sent at ${sent.toFixed(2)} s`);
});

test('a level timeline is left as it is (re-timing a built replay changes nothing that is already right)', () => {
  const raw = [git(10, 'git status · 2 changed'), git(16, 'git log'), { t: 20, type: 'say', line: 'l0', dur: 1 }] as unknown as Cue[];
  const lines: Line[] = [{ id: 'l0', text: 'Hm.', speak: 'Hm.', dur: 1 }];
  const once = squeezeCues(raw, lines, { quiet: Infinity }), twice = squeezeCues(once.cues, lines, { quiet: Infinity });
  assert.deepEqual(once.cues.map(c => c.t), [10, 16, 20, once.duration - 0.01].map(x => +x.toFixed(2)));
  assert.deepEqual(twice.cues, once.cues);
});
