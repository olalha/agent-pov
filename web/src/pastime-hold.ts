// While the dev's eyes are away from the laptop (a look around, a glance, the big stretch: a head move tagged away in
// attention.ts GESTURE_EYES), its pastimes wait for them: the game opens no cells, the feed stays on its card, the
// typing dots hold. A slight tilt or nod keeps the eyes on the screen, and the pastime goes on. Before a look away from
// a game (or the typing test) the dev pauses it: a click, its pause screen, then the look; back on it, a beat, a click,
// and it goes on. Nothing on the screen moves unseen; the texts' next steps wait in the player the same way. The
// laptop's own clock still runs: each pastime's start moves on with it.
import type { PastimeKind } from './pastimes/pick.ts';
import type { PastimeRun } from './pastimes/runs.ts';

/** The pastimes paused by hand before a look away (a pause screen shows); the rest just hold. */
export const PAUSABLE = new Set<PastimeKind>(['snake', 'bricks', 'mines', 'typing']);
/** The game is still being played `e` seconds in (not yet won, lost or timed out: its end screen needs no pause). */
export function inPlay(run: PastimeRun, e: number): boolean {
  if (!PAUSABLE.has(run.kind)) return false;
  const end = run.kind === 'snake' ? run.crashAt : 'endAt' in run ? run.endAt : run.length;
  return e < end - 0.2;
}
/** Seconds from the pause click to the head starting to turn (the pause screen is up first). */
export const PAUSE_BEAT = 0.5;
/** Seconds the eyes are back on a paused game before the click that resumes it. */
export const RESUME_BEAT = 0.6;

export interface PastimeClocks {
  pastime: { t0: number } | null;
  textTyping: { from: number; until: number } | null;
}
export function holdPastimes(L: PastimeClocks, dt: number): void {
  if (!(dt > 0)) return;
  if (L.pastime) L.pastime.t0 += dt;
  if (L.textTyping) { L.textTyping.from += dt; L.textTyping.until += dt; }
}
