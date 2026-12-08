// The bundled demos are replays timed as the laptop shows them (src/shared/screen-queue.ts: one change of screen at a
// time, each held until it has been read). Every screen comes to the front at its own cue (none waits behind the one
// before, so nothing that follows a screen runs ahead of it); a line (and a result sound, which the laptop plays at
// the same moment) never starts before the test result or failure in front has settled; and a wait on the boss never
// begins before the dev's reply has been typed and sent.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { ScreenQueue, shownOk, type QueueCue } from '../src/shared/screen-queue.ts';
import type { Cue, Shot } from '../src/types/timeline.ts';

const DIR = join(import.meta.dirname, '..', 'web', 'assets', 'demo');

/** Where a replay's timing and its laptop part: screens that wait behind the one in front, lines before their result
 *  has settled, waits that begin while the reply is still being typed. Each as a short message. */
function demoTiming(cues: Cue[]): { lagging: string[]; early: string[]; waits: string[] } {
  const q = new ScreenQueue(), out = { lagging: [] as string[], early: [] as string[], waits: [] as string[] };
  let result: { t: number; done: number } | null = null, reply: { t: number; sent: number } | null = null;
  for (const c of [...cues].sort((a, b) => a.t - b.t)) {
    const p = q.place(c as unknown as QueueCue);
    if (p) {
      if (p.t0 > c.t + 0.02) out.lagging.push(`${c.type}${c.type === 'shot' ? ` ${(c as Shot).app} "${(c as Shot).head}"` : ''} at ${c.t} s comes to the front at ${p.t0.toFixed(2)} s`);
      // a result: a test run's outcome, or anything shown as failed
      const ok = c.type === 'shot' ? shownOk(c as unknown as Shot) : undefined;
      result = c.type === 'shot' && (ok === false || ((c as Shot).app === 'tests' && ok === true)) ? { t: c.t, done: p.doneT } : null;
      if (c.type === 'chat.reply' || c.type === 'chat.question') reply = { t: c.t, sent: p.doneT };
    }
    if (c.type === 'say' && result && c.t < result.done - 0.05) out.early.push(`${(c as { line?: string }).line} at ${c.t} s, the result settles at ${result.done.toFixed(2)} s`);
    if (c.type === 'idle' && reply && c.t < reply.sent - 0.05) out.waits.push(`the wait at ${c.t} s, the reply at ${reply.t} s is sent at ${reply.sent.toFixed(2)} s`);
  }
  return out;
}

for (const f of readdirSync(DIR).filter(f => f.endsWith('.json'))) {
  const tl = JSON.parse(readFileSync(join(DIR, f), 'utf8')) as { cues: Cue[] };
  const r = demoTiming(tl.cues);
  test(`${f}: every screen comes at its own cue (the laptop never has one waiting)`, () => assert.deepEqual(r.lagging, []));
  test(`${f}: no line before the result it follows is fully shown`, () => assert.deepEqual(r.early, []));
  test(`${f}: no wait on the boss begins before the reply is sent`, () => assert.deepEqual(r.waits, []));
}
