// A laptop pastime's moments (a game lost or won, a post liked: pastimes/runs.ts momentsOf) and the dev's voice around
// them. Now and then the dev answers one with a reviewed non-word sound (a groan at a lost game, a "phew" at a won one,
// a snort at a post: reactions.ts pastimeLine), in Zen and in any wait passed on the laptop. Rare and spread out, a
// timing rule: never within three minutes of the last one, never in Zen's first minute, never over a line or straight
// after one, and only some of the time. A wait's own mutter keeps clear of a moment: none just after one (the moment
// gets its own answer or nothing) and none that would still be playing when one lands. Pure: tested in
// web/tests/pastime-react.test.ts.
import type { MomentKind } from './pastimes/runs.ts';

export const PASTIME_REACT = {
  /** Seconds since the last answered moment. */
  gap: 180,
  /** Zen settles in first: seconds before the first. */
  settle: 60,
  /** Seconds since the dev last spoke (the end of the last line). */
  quiet: 10,
  /** How often a moment is answered, by kind (a won game is rarer than a lost one, a liked post more common). */
  chance: { loss: 0.5, win: 0.7, funny: 0.3 } as Record<MomentKind, number>,
  /** Seconds from the moment to the sound: a person's beat. */
  after: [0.5, 0.9] as const,
};
export interface MomentState {
  /** Now, and the last answered moment (the episode's seconds). */
  t: number; lastAnswer: number;
  /** When the dev's last line ends (or ended). */
  lineEnd: number;
  /** Zen: when the visit began (null elsewhere). */
  zenSince: number | null;
}
/** Is this moment answered? `rand`: a 0–1 draw. */
export function answersMoment(kind: MomentKind, s: MomentState, rand: number): boolean {
  if (s.t - s.lastAnswer < PASTIME_REACT.gap) return false;
  if (s.zenSince != null && s.t - s.zenSince < PASTIME_REACT.settle) return false;
  if (s.t - s.lineEnd < PASTIME_REACT.quiet) return false;
  return rand < PASTIME_REACT.chance[kind];
}
/** Seconds a wait's mutter keeps away from a moment, after it. */
export const AFTER_MOMENT = 6;
/** May a wait's mutter of `len` seconds start now? Not within AFTER_MOMENT s of the last moment, nor when the next one
 *  (`momentIn` seconds of play away) would land before it has ended, with a second to spare. */
export function mutterClear(o: { t: number; lastMoment: number; momentIn: number; len: number }): boolean {
  return o.t - o.lastMoment >= AFTER_MOMENT && o.momentIn > o.len + 1;
}
