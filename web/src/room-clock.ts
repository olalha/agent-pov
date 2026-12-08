// The room's own clock (pure, tested): when something happens in the room, independent of the narrator's lines.
//
// While the dev waits on the boss: a first event after the dev has settled (a few seconds, never on the lean back), then
// one every minute or two, the gaps widening as a long wait goes on (people come late: a gag's own `after`). A short
// wait of known length (a replay's) gets one event at a random point inside it, or none. Zen is one long wait: its
// first minute is quiet, then an event every 45–90 s. While the agent works: now and then (every 3–6 min) a small
// ambient sound, answered at most by a quick glance. A narrated room event counts: the next one keeps its distance.
//
// Deterministic: every draw comes from a stream seeded by the episode position it starts at (the cue index), never
// from the frame rate, so a replay plays its room the same way each time and after a seek.
import { mulberry32 } from './rng.ts';

/** A wait's first event: settled this long after the wait begins (seconds, min and spread). */
export const FIRST = [4, 10] as const;
/** The gap between two events in a wait (min and spread), widened by WIDEN per event, never past CAP. */
export const GAP = [60, 60] as const, WIDEN = 1.2, CAP = 180;
/** Zen: the first event after its quiet opening, then one every 45–90 s. */
export const ZEN_FIRST = [57, 30] as const, ZEN_GAP = [45, 45] as const;
/** While working: a small ambient sound every 3–6 min. */
export const WORK_GAP = [180, 180] as const;
/** A wait this short (its length known) gets one event inside it, or none (SKIP). */
export const SHORT = 25, SKIP = 0.2;
/** After any room event (a narrated one too), the next one waits at least this long. */
export const AFTER_ANY = 30;

export interface RoomFrame {
  t: number;
  /** The dev waits on the boss (Zen: always). */
  waiting: boolean;
  zen?: boolean;
  /** The wait's length when the timeline knows it (a replay's idle cue), else undefined. */
  waitLen?: number;
  /** The episode position (the number of cues applied): the seed of a new schedule. */
  pos: number;
}
export interface RoomDue { kind: 'wait' | 'work'; /** Seconds into the wait (a gag's `after`). */ into: number }

export class RoomClock {
  seed: number;
  /** When this wait began (null: not waiting), the events in it so far, and the next one (Infinity: none). */
  waitFrom: number | null = null; n = 0; next = Infinity;
  /** The next small sound while the agent works. */
  workNext = Infinity;
  /** The last room event (any). */
  last = -1e9;
  private rng: () => number = Math.random;
  constructor(seed = 1) { this.seed = seed; }
  private stream(pos: number): () => number { return mulberry32((this.seed * 2654435761 + pos * 40503 + 1) >>> 0); }
  /** A seek or a new episode: nothing under way; the work clock starts again from t. */
  reset(t: number, pos = 0): void {
    this.waitFrom = null; this.n = 0; this.next = Infinity; this.last = -1e9;
    this.rng = this.stream(pos); this.workNext = t + this.span(WORK_GAP);
  }
  private span([a, b]: readonly [number, number]): number { return a + this.rng() * b; }
  /** A room event happened (the clock's own, or one the narrator placed): the next keeps its distance. */
  heard(t: number): void {
    this.last = t;
    if (this.waitFrom != null && this.next < t + AFTER_ANY) this.next = t + AFTER_ANY;
    if (this.workNext < t + AFTER_ANY) this.workNext = t + AFTER_ANY;
  }
  /** A weighted pick on the clock's own stream (which gag): the same replay picks the same. */
  choose<T>(list: Array<[T, number]>): T | null {
    const sum = list.reduce((a, [, w]) => a + w, 0); if (!list.length || !(sum > 0)) return null;
    let r = this.rng() * sum; return (list.find(([, w]) => (r -= w) <= 0) ?? list[list.length - 1]!)[0];
  }
  /** The wait's length was not known when it began (its idle cue came a moment later): planned again with it. */
  private known = false;
  /** Each frame: an event due now (the player picks which), or null. */
  tick(f: RoomFrame): RoomDue | null {
    if (f.waiting && this.waitFrom == null) this.begin(f);
    else if (f.waiting && !this.known && f.waitLen != null && this.n === 0 && f.t - this.waitFrom! < 3) { const from = this.waitFrom!; this.waitFrom = null; this.begin({ ...f, t: from }); }
    if (!f.waiting && this.waitFrom != null) { this.waitFrom = null; this.next = Infinity; this.rng = this.stream(f.pos); this.workNext = Math.max(f.t, this.last) + this.span(WORK_GAP); }
    if (this.waitFrom != null) {
      if (f.t < this.next) return null;
      const into = f.t - this.waitFrom;
      this.n++;
      const g = f.zen ? this.span(ZEN_GAP) : Math.min(CAP, this.span(GAP) * WIDEN ** (this.n - 1));
      this.next = this.short(f) ? Infinity : f.t + g;
      return { kind: 'wait', into };
    }
    if (f.zen || f.t < this.workNext) return null;
    this.workNext = f.t + this.span(WORK_GAP);
    return { kind: 'work', into: 0 };
  }
  private short(f: RoomFrame): boolean { return !f.zen && f.waitLen != null && f.waitLen <= SHORT; }
  private begin(f: RoomFrame): void {
    this.waitFrom = f.t; this.n = 0; this.rng = this.stream(f.pos); this.known = f.waitLen != null || !!f.zen;
    if (f.zen) { this.next = f.t + this.span(ZEN_FIRST); return; }
    // a short wait of known length: one event somewhere inside it (after the dev has sat back), or none
    if (this.short(f)) { const len = f.waitLen!, r = this.rng(); this.next = r < SKIP || len < 8 ? Infinity : f.t + 3 + this.rng() * Math.max(0, len - 6); return; }
    this.next = Math.max(f.t + this.span(FIRST), this.last + AFTER_ANY);
  }
}
