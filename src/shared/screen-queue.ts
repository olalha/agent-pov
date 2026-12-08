// The laptop's screen as a queue, planned ahead (pure). One change of screen comes to the front at a time, each
// held there until it has settled and been read. The laptop (web/src/laptop.ts) plays a timeline by these rules;
// the replay squeeze (squeeze.ts) and the bundled demo's checks plan with them, so a replay's cue times are the
// times its screens really come to the front, and nothing that follows a screen (a line about it, the wait after a
// reply) runs ahead of it.
//   - a change comes to the front at its cue time, or once the one in front has been held long enough (holdUntil)
//   - a result takes the place of its own "running…" at once (a running shot in front, nothing waiting)
//   - a routine shot the compiler merged into the one in front (replace) swaps in at that one's moment, if that one
//     went up within half a second
//   - a boss message while another window is in front is a notification over it (no change of screen)
import type { Shot } from '../types/timeline.ts';
import { WordMeter, planShot, planMessage, PACE, DWELL, FOCUS_APP, TERMINAL_APPS, wordCount } from './screen.ts';

/** Shots that can be "still running" (no result yet: a command, a test run, a search, git, a page loading). */
export const RUNNING_APPS = new Set(['term', 'tests', 'search', 'git', 'browser']);
/** The outcome a shot shows: a git screen that reports what it did (a commit made) is no failure, whatever the
 *  command's exit code said (a chained step's hint); its sound, colour and hold follow that. */
export const shownOk = (s: Shot): boolean | null | undefined => (s.app === 'git' && s.ok === false && /^committed\b/.test(s.head) ? true : s.ok);

/** A cue as the queue reads it. */
export type QueueCue = { t: number; type: string } & Record<string, unknown>;
/** A change of screen placed on the queue: when it came to the front, settled and stopped holding the screen. */
export interface Placed { app: string; t0: number; doneT: number; holdUntil: number; alt: boolean }

export class ScreenQueue {
  private meter = new WordMeter();
  /** The window in front. */
  focal: string | null = null;
  /** What holds the screen: since when, until when, and what kind. */
  cur: { app: string; t0: number; until: number; routine: boolean; pending: boolean; alt: boolean } | null = null;
  private opened = new Set<string>();
  private lastTerminal = 'term';
  /** When the latest change placed came to the front (later than its cue while it waited in the queue). */
  private lastAt = -Infinity;

  /** The window a cue brings to the front at time t, or null: not a change of screen (a line, a sound, an overlay). */
  app(c: QueueCue, t: number = c.t): string | null {
    switch (c.type) {
      case 'shot': return String(c.app);
      case 'chat.boss': case 'chat.reply': case 'chat.question': case 'chat.answer': return 'chat';
      // the laptop lands it in the chat when the chat is in front and nothing waits; else a notification
      case 'notify': return this.focal === 'chat' && this.lastAt <= t ? 'chat' : null;
      case 'chat.typing': return c.quiet ? null : 'chat';
      case 'dm.typing': case 'colleague.task': case 'colleague.report': return 'dm';
      case 'notes': return 'notes';
      case 'focus': {
        let a = FOCUS_APP[String(c.app)] || String(c.app);
        if (a === 'terminal') a = this.lastTerminal;
        return this.opened.has(a) && !(a === this.focal && this.lastAt <= t) ? a : null; // nothing would change
      }
      default: return null;
    }
  }

  /** When the change this cue makes (if any) comes to the front: its own time, unless the screen is still held. */
  at(c: QueueCue, t: number = c.t): number | null {
    if (!this.app(c, t)) return null;
    const cur = this.cur, idle = this.lastAt <= t;
    if (c.type === 'shot' && cur && idle) {
      const pending = c.ok === null && RUNNING_APPS.has(String(c.app));
      if (!pending && cur.pending) return t; // the result replaces its own "running…"
      if (c.replace && cur.routine && cur.t0 >= t - 0.5) return cur.t0; // merged into the one that just went up
    }
    return Math.max(t, cur ? cur.until : -Infinity);
  }

  /** The cue (at time t) comes to the front at t0 (from at()): its plan, and the screen held until it has been read. */
  add(c: QueueCue, t0: number, t: number = c.t): Placed | null {
    const app = this.app(c, t);
    if (!app) return null;
    const swap = c.type === 'shot' && !!c.replace && !!this.cur && t0 === this.cur.t0 && t0 < t;
    const alt = swap ? this.cur!.alt : app !== this.focal;
    this.meter.unbook(t0);
    let doneT: number, holdUntil: number;
    if (c.type === 'shot') {
      const s0 = c as unknown as Shot, ok = shownOk(s0), s = ok === s0.ok ? s0 : { ...s0, ok };
      ({ doneT, holdUntil } = planShot(s, t0, alt, this.meter));
    } else if (c.type === 'chat.typing' || c.type === 'dm.typing') { doneT = t0; holdUntil = t0; }
    else if (c.type === 'notes') { this.meter.book(t0 + 0.2, wordCount((c.items as string[] | undefined ?? []).join(' ')), true); doneT = t0 + 0.2; holdUntil = t0 + PACE.minHold; }
    else if (c.type === 'focus') { doneT = t0 + (alt ? PACE.lead.alt : PACE.lead.same); holdUntil = t0 + DWELL.focus; }
    else ({ doneT, holdUntil } = planMessage(c.type === 'notify' ? 'chat.boss' : c.type, c as { text?: string; options?: string[]; quote?: string | null }, t0, alt, this.meter));
    const pending = c.type === 'shot' && c.ok === null && RUNNING_APPS.has(app);
    const routine = c.type === 'shot' && c.ok !== false && app !== 'tests';
    this.cur = { app, t0, until: holdUntil, routine, pending, alt };
    this.focal = app; this.opened.add(app); if (TERMINAL_APPS.includes(app)) this.lastTerminal = app;
    this.lastAt = Math.max(this.lastAt, t0);
    return { app, t0, doneT, holdUntil, alt };
  }

  /** at() then add(): the cue's change placed where the laptop would show it. */
  place(c: QueueCue, t: number = c.t): Placed | null { const t0 = this.at(c, t); return t0 == null ? null : this.add(c, t0, t); }
}
