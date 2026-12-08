// Long quiet stretches (the agent thinking or waiting for minutes) play shorter on replay: a gap with nothing
// playing (no line) longer than `quiet` seconds plays as `to` seconds. And a replay's times are the times things are
// seen: a screen comes when the laptop can show it (src/shared/screen-queue.ts), so one still held in front keeps the
// next waiting, and everything after it waits too. Pure; the stored timeline keeps real time.
import type { Cue, Line } from '../types/timeline.ts';
import { ScreenQueue } from './screen-queue.ts';

/** Quiet seconds held after the last voice or sound before an episode ends. */
export const END_HOLD = 5;
/** From a message's arrival to the dev having read it: the head turns (~0.8 s), then reading time by length. */
export const readTime = (text: string): number => 0.8 + Math.min(4.5, Math.max(1.5, 1 + 0.06 * text.length));
/** Sounds are short (a ping, a knock): one counts as this long when its own length isn't in the cue. */
const SFX_LEN = 2.5;
/** When the last line or sound of a timeline has finished playing. */
export function soundsEnd(cues: Cue[], sayDur: (c: Cue) => number): number {
  return cues.reduce((m, c) => Math.max(m, c.type === 'say' ? c.t + sayDur(c) : c.type === 'sfx' || c.type === 'event' ? c.t + SFX_LEN : m), 0);
}
export const QUIET = 12;
export const QUIET_TO = 5;
/** A wait on the boss begins this long after the dev's reply has been sent, never while it is still being typed. */
export const WAIT_AFTER_SEND = 0.3;

/** The cues with their long quiet gaps shortened, each screen at the moment the laptop shows it (and what follows it
 *  with it), the end cue moved, and the new duration. `quiet: Infinity` only levels the screens. */
export function squeezeCues(raw: Cue[], lines: Line[], { quiet = QUIET, to = QUIET_TO }: { quiet?: number; to?: number } = {}): { cues: Cue[]; duration: number } {
  const dur = new Map(lines.map(l => [l.id, l.dur || 0]));
  const sayDur = (c: Cue) => (c.type === 'say' ? (c.dur || dur.get(c.line) || 0) : 0);
  // times below are the replay's own (after the cuts so far): shift is what has been cut, less what screens waited
  const cues: Cue[] = []; let shift = 0, busy = 0, prev: number | null = null, sent = -Infinity;
  // the laptop is not quiet while it shows something: a result counts up its wait ("running… 3 s") and pays,
  // lines and messages land; planned as the laptop plans them, one change of screen at a time, so nothing that
  // reacts to a screen is pulled in before that screen has settled
  const screen = new ScreenQueue();
  for (const c of [...raw].sort((a, b) => a.t - b.t)) {
    if (c.type === 'end') continue;
    let t = c.t - shift;
    // the opening (the establishing shot before the first message or screen) keeps its own beat
    if (prev != null && t - Math.max(prev, busy) > quiet) { const cut = t - Math.max(prev, busy) - to; shift += cut; t -= cut; }
    // a screen the laptop can't show yet (the one in front is still being read) waits, and the rest with it
    const front = screen.at(c as never, t);
    if (front != null) {
      if (front > t + 1e-6) { shift -= front - t; t = front; }
      const p = screen.add(c as never, front, t)!;
      busy = Math.max(busy, p.doneT);
      if (c.type === 'chat.reply' || c.type === 'chat.question') sent = p.doneT; // typed and sent
    }
    // the wait on the boss follows the reply (or the question) it waits on: it begins once that has been sent
    if (c.type === 'idle' && t < sent + WAIT_AFTER_SEND) { shift -= sent + WAIT_AFTER_SEND - t; t = sent + WAIT_AFTER_SEND; }
    // a wait plays its own length: the slow look around is the point of it
    if (c.type === 'idle') busy = Math.max(busy, t + Number((c as { dur?: number }).dur ?? 0));
    // the boss's message is read before anything reacts to it: its reading time is never squeezed away
    if (c.type === 'chat.boss' || c.type === 'notify') busy = Math.max(busy, t + readTime(String((c as { text?: string }).text ?? '')));
    cues.push({ ...c, t: Math.ceil(t * 100 - 1e-3) / 100 }); // never before the moment it was placed at (a float's dust aside)
    if (c.type !== 'camera' || prev != null) prev = t;
    if (c.type === 'say') busy = Math.max(busy, t + sayDur(c));
  }
  // the end: a few quiet seconds after the last thing (a line or sound ending, music and beds aside, or the last screen:
  // a message needs a moment to be read), the room still alive; then the page goes back to the menu
  const last = [...cues].reverse().find(c => c.type !== 'camera');
  const idleEnd = last?.type === 'idle' ? last.t + Number((last as { dur?: number }).dur ?? 0) : null;
  const duration = +(idleEnd != null ? Math.max(idleEnd, soundsEnd(cues, sayDur) + 2) + 0.5 : Math.max(soundsEnd(cues, sayDur), (cues.at(-1)?.t ?? 0) + 2.5) + END_HOLD).toFixed(2);
  cues.push({ t: +(duration - 0.01).toFixed(2), type: 'end' } as Cue);
  return { cues, duration };
}
