// The playhead's clocks (pure, tested): live keeps the session's pace on any device, and every replay (the demo, a
// saved view, Zen, a video export) keeps real time too; only a frame-stepped capture runs on frame time.

/**
 * How far the laptop's clock is behind the player's (the wall clock) once the stage has given it this frame's dt (at
 * most 0.1 s), or null when it keeps up. A long gap (the tab was away, a stall) is crossed silently, as a seek: no
 * burst of old sounds. Only a frame-stepped capture never needs it (there both clocks move by the same frame time).
 */
export function liveLag(playerT: number, laptopT: number, dt: number): { by: number; silent: boolean } | null {
  const by = playerT - (laptopT + Math.max(0, Math.min(dt, 0.1)));
  return by > 0.05 ? { by, silent: by > 2 } : null;
}

/** Which playback runs on the wall clock with the laptop kept level with it: all of it (a live follow, the demo, a saved
 *  view, Zen, a video export), so a slow device shows fewer frames, never a slower episode with its captions hanging
 *  behind voices that run on audio time. A frame-stepped capture (the stage's manual mode) is the one exception: it
 *  runs on the frames it is given, so stepping stays exact. */
export const keepsPace = (p: { live: boolean; manual: boolean }): boolean => p.live || !p.manual;

/**
 * A replay's playhead: the wall clock from where it last started (a play, a seek, back from a hidden tab, a new rate).
 * In a frame-stepped capture it moves by the steps it is given instead, and stays anchored to the last one, so leaving
 * that mode carries on without a jump.
 */
export class ReplayClock {
  private t0 = 0; private at = 0; private r = 1;
  /** Start (or go on) from `t` seconds at the wall time `now` (ms). */
  anchor(t: number, now: number): void { this.t0 = t; this.at = now; }
  get rate(): number { return this.r; }
  /** A new speed from `t` on (the playhead keeps its place). */
  setRate(r: number, t: number, now: number): void { this.anchor(t, now); this.r = r; }
  /** The playhead at `now` (ms); `step`: a frame-stepped capture's frame, in seconds, instead of the wall clock. */
  time(now: number, step?: number): number {
    if (step != null) { this.t0 += step * this.r; this.at = now; return this.t0; }
    return this.t0 + ((now - this.at) / 1000) * this.r;
  }
}

/**
 * Live: the page's clock against the server's timeline. Every `cues` batch and every ping carries the follow's `now`
 * as it was sent; the transit only makes a stamp look older, so the page never moves back for one, only forward to the
 * latest. A large gap (the page started its clock when the hello arrived, which can leave seconds after the server's
 * clock began: the history is read first) is crossed at once, as a late viewer's join is; a small one is slewed in.
 */
export const CLOCK_JUMP = 1, CLOCK_SLEW = 0.1;
export function clockSync(local: number, server: number): { jump: number; slew: number } {
  const ahead = server - local;
  if (!(ahead > 0.05)) return { jump: 0, slew: 0 };
  return ahead > CLOCK_JUMP ? { jump: ahead, slew: 0 } : { jump: 0, slew: ahead };
}
/** How much of a slew a frame of `dt` seconds takes: the clock runs at most CLOCK_SLEW faster, so nothing skips. */
export const slewStep = (left: number, dt: number): number => Math.max(0, Math.min(left, Math.max(0, dt) * CLOCK_SLEW));
