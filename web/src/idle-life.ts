// How the dev passes a quiet wait (idle modes: a live or saved wait on the boss, and Zen): a pastime on the laptop or a
// look around the room, chosen once per wait; in Zen once per stretch, but whatever is under way carries on across it
// (a game in play, a text thread mid-way). After a pastime, a beat, then another (a lost game: now and then one more
// go), or a look around. Zen opens on a calm pastime already on screen. Pure apart from the laptop it drives (an
// interface: the tests fake it); its clock is the seconds of watching, which only move forward, so the minutes between
// a story's parts or a delivery's looks hold across waits and visits.
import { Pastimes, SAYS, GAMES, type PastimeKind, type Place, type Thread } from './pastimes/pick.ts';
import type { PastimeRun, OrderRun } from './pastimes/runs.ts';

/** What the idle life needs of the laptop (laptop.ts implements it). */
export interface LifeLaptop {
  startPastime(run: PastimeRun, o?: { elapsed?: number }): void;
  pastimeLeft(): number;
  pastime: { run: PastimeRun } | null;
  textsWith(name: string, look: { av: string; color: string }): void;
  text(who: 'me' | 'them', text: string): void;
  textTypingFor(sec: number): void;
  queue: { length: number };
  isTyping(): boolean;
}
/** One frame as the player sees it. */
export interface LifeFrame {
  /** Seconds of watching since the last frame (0 while paused). */
  dt: number;
  /** A wait on the boss (always in Zen): a pastime may run. */
  waiting: boolean;
  /** The eyes are on the laptop (a pastime waits while they're away). */
  eyesOn: boolean;
  /** Seconds until the next real screen change, looking up to `within` ahead (Infinity: none). */
  screenIn(within: number): number;
}
interface On { kind: PastimeKind; run: PastimeRun | null; doneAt: number | null; beat: number; round: number; best?: number; arrived?: boolean }

/** Zen: the chance a stretch with nothing under way opens a laptop pastime (else a whole stretch looking around the
 *  room). With a finished pastime mostly followed by a look around (NEXT_ZEN), about a third of a visit goes on the room. */
export const ZEN_PASTIME = 0.9;
/** After a pastime: the chance of another straight away (else a look around until the next stretch). In Zen a
 *  finished pastime is more often followed by a look around the room than by the next one. */
const NEXT = 0.45, NEXT_ZEN = 0.35;
/** After a lost game: the chance of one more go, for the second round and the third (no fourth). */
const AGAIN = [0.5, 0.3];
/** Zen opens on one of these: calm, readable, on screen at once; through its first minute one pastime follows another. */
const OPENING: PastimeKind[] = ['feed', 'order'], OPENING_S = 60;

const score = (r: PastimeRun): number | undefined => (r.kind === 'snake' ? r.scores.at(-1) : r.kind === 'bricks' ? r.breaks.length : undefined);
const lost = (r: PastimeRun | null): boolean => !!r && GAMES.has(r.kind) && 'outcome' in r && r.outcome === 'loss';

export class IdleLife {
  pastimes: Pastimes;
  rng: () => number;
  /** Seconds of watching (every frame's dt): the steps, the beats and the pastimes' minutes run on it. */
  clock = 0;
  mode: 'pastime' | 'room' | null = null;
  /** A pastime to open once the eyes are on the laptop (the dev finishes a look first). */
  pending: { at: number } | null = null;
  on: On | null = null;
  /** The texts' next steps (them typing, a message), on the clock. */
  steps: Array<{ at: number; run: () => void }> = [];
  zen = false;
  /** Zen's opening minute lasts until then (on the clock): no look around yet. */
  openingUntil = -1;
  /** What the dev is doing, for the narrator (a live follow's room event). */
  says: ((what: string) => void) | null = null;
  /** The food reached the door: the room plays its arrival (a knock, the lift, a bell). */
  arrive: (() => void) | null = null;
  constructor(rng: () => number = Math.random, place: Place = 'home') { this.rng = rng; this.pastimes = new Pastimes(rng, place); }
  set place(p: Place) { this.pastimes.place = p; }
  /** A seek or a new episode: nothing under way (what was dealt, the stories and the food on its way are kept). */
  reset(): void { this.mode = null; this.pending = null; this.on = null; this.steps = []; }

  /** A wait on the boss begins (an idle cue): a pastime or a look around, chosen once. In Zen each new stretch chooses
   *  again, but a pastime under way (or about to open) carries on. draw: a random 0–1. */
  stretch(draw: number): void {
    if (this.zen) { if (this.on || this.pending) return; this.steps = []; this.mode = null; }
    if (this.mode) return;
    this.mode = draw < (this.zen ? ZEN_PASTIME : 0.5) ? 'pastime' : 'room';
    if (this.mode === 'pastime') this.pending = { at: this.clock + 3 };
  }
  /** Zen's start, behind the menu's tilt down: a calm pastime goes up on the laptop as the lock slides off it. */
  prelude(L: LifeLaptop): PastimeRun {
    const kind = this.openingKind(), run = this.pastimes.run(kind as Exclude<PastimeKind, 'texts'>, this.clock);
    L.startPastime(run);
    return run;
  }
  /** Zen opens: the pastime already on screen (the prelude's, `elapsed` seconds in) carries on, or a calm one opens at
   *  once: no wait for the eyes, no look around first. */
  open(L: LifeLaptop, adopt?: { run: PastimeRun; elapsed: number } | null): void {
    this.reset(); this.zen = true; this.mode = 'pastime'; this.openingUntil = this.clock + OPENING_S;
    if (adopt) {
      L.startPastime(adopt.run, { elapsed: adopt.elapsed });
      this.on = { kind: adopt.run.kind, run: adopt.run, doneAt: null, beat: this.beat(), round: 1 };
      this.says?.(SAYS[adopt.run.kind]);
    } else this.start(L, this.openingKind());
  }
  private openingKind(): PastimeKind {
    const k = this.pastimes.trip ? 'feed' : OPENING[Math.floor(this.rng() * OPENING.length)]!;
    this.pastimes.recent = [k];
    return k;
  }
  /** A pastime now (the next after a beat; `only`: that kind, another round of a lost game). */
  start(L: LifeLaptop, only?: PastimeKind, round = 1, best?: number): void {
    const kind = only ?? this.pastimes.nextKind(this.clock);
    this.mode = 'pastime';
    if (kind !== 'texts') {
      const run = this.pastimes.run(kind, this.clock, { round, best });
      L.startPastime(run);
      this.on = { kind, run, doneAt: null, beat: this.beat(), round, best };
      this.says?.(round > 1 ? `another round of ${kind}` : SAYS[kind]);
      return;
    }
    const th = this.pastimes.thread(this.clock);
    this.on = { kind, run: null, doneAt: null, beat: this.beat(), round: 1 };
    this.plan(L, th);
    this.says?.(th.with === 'Home' ? 'texting home' : `texting ${/^unknown/i.test(th.with) ? 'an unknown number' : th.with}`);
  }
  /** A thread's messages as steps: theirs after a moment of "…" (a quick one in a burst), the dev's typed. */
  private plan(L: LifeLaptop, th: Thread): void {
    L.textsWith(th.with, th.look);
    let at = this.clock + 0.4, prev: 'me' | 'them' | null = null;
    for (const m of th.messages) {
      if (m.who === 'them') {
        const burst = prev === 'them', typing = burst ? 0.4 + this.rng() * 0.4 : 1.2 + this.rng();
        this.steps.push({ at, run: () => L.textTypingFor(typing) });
        at += burst ? 0.6 + this.rng() * 0.4 : 1.6 + this.rng() * 0.8;
      }
      const msg = m;
      this.steps.push({ at, run: () => L.text(msg.who, msg.text) });
      at += m.who === 'me' ? 1 + m.text.length / 11 + this.rng() * 0.8 : 1.6 + m.text.length / 25 + this.rng();
      prev = m.who;
    }
  }
  private beat(): number { return 1.5 + this.rng() * 2.5; }

  frame(L: LifeLaptop, f: LifeFrame): void {
    this.clock += Math.max(0, f.dt);
    const now = this.clock;
    // the wait is over (the boss's message, new work): the pastime and the mode end with it
    if (!f.waiting) { if (this.mode || this.on || this.steps.length) this.reset(); return; }
    if (this.pending && now >= this.pending.at && f.eyesOn) {
      this.pending = null;
      if (f.screenIn(6) === Infinity) this.start(L); else this.mode = 'room';
    }
    // the thread's next steps: only while the wait stays quiet (the boss's return wins the screen); held while the eyes are away
    if (this.steps.length) {
      if (f.screenIn(3) !== Infinity) this.steps = [];
      else if (!f.eyesOn) for (const s of this.steps) s.at += f.dt;
      else while (this.steps.length && this.steps[0]!.at <= now) this.steps.shift()!.run();
    }
    const on = this.on;
    if (!on) return;
    if (this.mode !== 'pastime') { this.on = null; return; }
    // the food at the door: the room hears it while the tracker says "Arriving now"
    const r = on.run;
    if (r?.kind === 'order' && !on.arrived && (r as OrderRun).arriveAt != null && L.pastime?.run === r && r.length - L.pastimeLeft() >= (r as OrderRun).arriveAt!) {
      on.arrived = true; this.pastimes.happened('delivery', now); this.arrive?.();
    }
    // over, and seen to be over: after a beat, the next thing or a look around (never staring at a still screen)
    const over = on.kind === 'texts' ? !this.steps.length && !L.queue.length && !L.isTyping() : L.pastime?.run !== on.run || L.pastimeLeft() <= 0;
    if (!f.eyesOn || !over) return;
    on.doneAt ??= now;
    if (now - on.doneAt < on.beat) return;
    this.on = null;
    if (f.screenIn(8) !== Infinity) { this.mode = 'room'; return; }
    // a lost game: "one more go?" — sometimes another round (the score to beat carried over)
    if (lost(on.run) && on.round <= AGAIN.length && this.rng() < AGAIN[on.round - 1]!) {
      const s = score(on.run!), best = s == null ? on.best : Math.max(s, on.best ?? -Infinity);
      return this.start(L, on.kind, on.round + 1, best);
    }
    if (now < this.openingUntil || this.rng() < (this.zen ? NEXT_ZEN : NEXT)) return this.start(L);
    this.mode = 'room';
  }
}
