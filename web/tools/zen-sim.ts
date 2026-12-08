// A Zen visit without a browser: the idle life (src/idle-life.ts) on a stand-in laptop, the stretches as Zen's
// timeline has them (one every 55–84 s, the first quiet), the eyes on the laptop during a pastime and away during a
// look around (now and then a short look away mid-pastime). Seeded, so a run is the same every time; the tests use it
// (web/tests/idle-life.test.ts) and it prints a visit's story:
//
//   node tools/zen-sim.ts [minutes=60] [seed=1] [place=home|office|orbit]
import { IdleLife, type LifeLaptop } from '../src/idle-life.ts';
import type { PastimeRun } from '../src/pastimes/runs.ts';
import type { Place } from '../src/pastimes/pick.ts';
import { mulberry32 } from '../src/rng.ts';

/** The laptop as the idle life sees it: a clock, the pastime in front, the texts shown. */
export class SimLaptop implements LifeLaptop {
  t = 0; queue: unknown[] = [];
  pastime: { run: PastimeRun; t0: number } | null = null;
  started: Array<{ t: number; run: PastimeRun; elapsed: number }> = [];
  texts: Array<{ t: number; with: string; who: 'me' | 'them'; text: string }> = [];
  textWith = '';
  startPastime(run: PastimeRun, { elapsed = 0 } = {}): void { this.pastime = { run, t0: this.t - elapsed }; this.started.push({ t: this.t, run, elapsed }); }
  pastimeLeft(): number { const P = this.pastime; return P ? Math.max(0, P.run.length - (this.t - P.t0)) : Infinity; }
  textsWith(name: string): void { this.textWith = name; }
  text(who: 'me' | 'them', text: string): void { this.texts.push({ t: this.t, with: this.textWith, who, text }); }
  textTypingFor(): void {}
  isTyping(): boolean { return false; }
  /** One step of its clock; a pastime waits while the eyes are away. */
  step(dt: number, eyesOn: boolean): void { this.t += dt; if (!eyesOn && this.pastime) this.pastime.t0 += dt; }
}

export interface ZenEvent { t: number; what: string }
export interface ZenRun { life: IdleLife; L: SimLaptop; events: ZenEvent[]; stretches: number[]; arrivals: number[]; eyesAway: number }

/** A Zen visit of `seconds`, frame by frame (dt). `prelude`: the opening pastime went up during the tilt (1.8 s). */
export function simulateZen(seconds: number, { seed = 1, place = 'home' as Place, dt = 0.1, prelude = true } = {}): ZenRun {
  const rng = mulberry32(seed), life = new IdleLife(rng, place), L = new SimLaptop(), events: ZenEvent[] = [], stretches: number[] = [], arrivals: number[] = [];
  life.says = (what) => events.push({ t: L.t, what });
  life.arrive = () => arrivals.push(L.t);
  let adopt: { run: PastimeRun; elapsed: number } | null = null;
  if (prelude) { const run = life.prelude(L); for (let k = 0; k < 18; k++) L.step(0.1, true); adopt = { run, elapsed: L.t - L.pastime!.t0 }; }
  L.t = 0; L.started = [];
  life.open(L, adopt);
  // the eyes: on the laptop through a pastime (a short look away now and then), away through a look around
  const look = mulberry32(seed + 1);
  let awayUntil = -1, eyesAway = 0;
  let next = 1.5, i = 0;
  while (L.t < seconds) {
    if (L.t >= next) { stretches.push(L.t); life.stretch(rng()); next += 55 + ((i * 37) % 30); i++; }
    if (life.mode === 'pastime' && L.t >= awayUntil && look() < dt / 25) { awayUntil = L.t + 1.2 + look() * 0.6; }
    const eyesOn = life.mode === 'pastime' && L.t >= awayUntil;
    if (!eyesOn) eyesAway += dt;
    life.frame(L, { dt, waiting: true, eyesOn, screenIn: () => Infinity });
    L.step(dt, eyesOn);
  }
  return { life, L, events, stretches, arrivals, eyesAway };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const minutes = Number(process.argv[2] || 60), seed = Number(process.argv[3] || 1), place = (process.argv[4] || 'home') as Place;
  const r = simulateZen(minutes * 60, { seed, place });
  const mmss = (t: number) => `${Math.floor(t / 60)}:${String(Math.floor(t % 60)).padStart(2, '0')}`;
  for (const e of r.events) console.log(mmss(e.t), e.what);
  for (const a of r.arrivals) console.log(mmss(a), '— the food at the door');
  const threads = new Set(r.L.texts.map(x => x.with + '/' + x.t.toFixed(0))).size;
  console.log(`\n${minutes} min in the ${place}: ${r.events.length} pastimes, ${r.arrivals.length} deliveries, eyes away ${(100 * r.eyesAway / (minutes * 60)).toFixed(0)} %, ${r.L.texts.length} text messages (${threads} bubbles' times)`);
}
