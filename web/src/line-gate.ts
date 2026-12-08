// A random room event never cuts the dev off mid-sentence (pure, tested). One the room clock makes due while a line plays,
// or just before one, waits for it to end and a beat; a gag's spoken reaction plays whole or not at all: never over a
// line, never into the next one. A narrated event (the narrator placed it with its line) is not held.

/** A beat after a line before a random room event may start (seconds). */
export const LINE_BEAT = 0.6;
/** A scripted line this close ahead holds a random event too (it would start over the event's look and reaction). */
export const SAY_AHEAD = 2.5;
/** A room event held for a line goes if it has waited this long (seconds). */
export const HELD_MAX = 30;

export interface Speech {
  t: number;
  /** When the line under way ends (player time; 0: none). */
  lineUntil: number;
  /** The voice is still playing (a clip that started late runs past lineUntil). */
  voicePlaying: boolean;
  /** Is a scripted line due within this many seconds? */
  sayWithin(sec: number): boolean;
}
/** The dev is saying a line (its words, then a beat). */
export const talking = (s: Speech): boolean => s.t < s.lineUntil + LINE_BEAT || s.voicePlaying;

/** What a held random event does this frame: it waits while the dev talks, goes once quiet, and is dropped if the wait
 *  it belongs to ended first (a 'wait' event once the agent works again, a 'work' sound once a wait began) or it waited
 *  too long. */
export function heldEvent(h: { kind: 'wait' | 'work'; since: number }, s: Speech & { waiting: boolean }): 'go' | 'hold' | 'drop' {
  if ((h.kind === 'wait') !== s.waiting || s.t - h.since > HELD_MAX) return 'drop';
  return talking(s) || s.sayWithin(SAY_AHEAD) ? 'hold' : 'go';
}

/** How long a reviewed line plays (its parts and their gaps). */
export const lineLen = (l: { parts?: Array<{ dur: number; gap: number }>; dur?: number } | null | undefined): number =>
  l?.parts?.length ? l.parts.reduce((a, p) => a + p.dur + p.gap, 0) : l?.dur ?? 2.6;
/** A reaction (or a wait's mutter) may start now: nobody is talking and it ends before the next scripted line. */
export const fitsNow = (s: Speech, len: number): boolean => !talking(s) && !s.sayWithin(len + 0.8);
