// The recap card's words (pure, tested): a quick catch-up when the viewer joins ("Recap"), or "Previously on…"
// when an episode starts on a session watched before (recap.previously): a heading, two or three short lines,
// and (for "Previously on…") how long ago the last view ended. The card stays long enough to be read, then
// goes by itself (a quiet countdown, paused while the pointer or the focus is on it); Watch, Enter, Esc or a
// tap anywhere closes it at once.
import type { RecapMsg } from '../../src/types/protocol.ts';

export function since(ms: number, now: number): string {
  const s = Math.max(0, (now - ms) / 1000);
  if (s < 90) return 'just now';
  if (s < 3600) return `${Math.round(s / 60)} min ago`;
  if (s < 86400 * 1.5) return `${Math.round(s / 3600)} h ago`;
  return `${Math.round(s / 86400)} days ago`;
}

export interface RecapCard { previously: boolean; heading: string; lines: string[]; meta: string | null; /** How long it stays before it goes by itself (ms): time to read it, 6–14 s. */ readMs: number;
  /** The summary is on its way ("Catching up…"): no countdown until it comes. */ pending?: boolean }
export function recapCard(r: RecapMsg, now = Date.now()): RecapCard {
  // the lines the server sends; an older message has only its text (one line, "Previously on…" in the heading)
  const lines = r.lines?.length ? r.lines : [r.text.replace(/^Previously on…\s*(\([^)]*\))?\s*:?\s*/, '').trim() || r.text];
  const words = lines.join(' ').split(/\s+/).length;
  const readMs = Math.round(Math.min(14000, Math.max(6000, 2500 + words * 280)));
  if (r.pending) return { previously: !!r.previously, heading: r.previously ? 'Previously on…' : 'Recap', lines, meta: null, readMs, pending: true };
  if (!r.previously) return { previously: false, heading: 'Recap', lines, meta: null, readMs };
  const n = r.previously.newEvents;
  const meta = `Since you last watched, ${since(r.previously.since, now)}${n ? ` · ${n} new event${n === 1 ? '' : 's'}` : ''}`;
  return { previously: true, heading: 'Previously on…', lines, meta, readMs };
}
