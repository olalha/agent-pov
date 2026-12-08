// The dev's looks over ten minutes of a live-like session, in seconds rather than minutes: the real attention
// code against a real scene's sights (their directions read from the page once), through a made-up working
// pattern (bursts of work, tool waits with a still screen, now and then a reply and a wait on the boss, a few
// camera hints from the narrator). Runs once with the plain looks and once with the varied ones, and prints
// every look away and a summary of each. Deterministic (fixed seeds).
//
//   node tools/glance-sim.ts [out.json]
//   BASE    the page, to read the scene's sights (default http://127.0.0.1:4311)   SCENE  default nightshift
//   MINUTES default 10   PLAYWRIGHT_CORE / CHROMIUM as for tools/smoke.ts
import { writeFileSync } from 'node:fs';
import { Attention } from '../src/attention.ts';
import type { RigLike } from '../src/attention.ts';
import { chromium } from './browser.ts';

const BASE = process.env.BASE || 'http://127.0.0.1:4311', SCENE = process.env.SCENE || 'nightshift', MINUTES = Number(process.env.MINUTES) || 10;

// 1. the scene's sights: each anchor's direction from the screen (degrees right, up), its lean, its aliases and gags
type Sights = { dirs: Record<string, [number, number]>; lean: Record<string, number>; alias: Record<string, string>; idle: unknown[]; lookAt: string[] };
type Pg = { goto(u: string): Promise<unknown>; waitForSelector(s: string, o?: object): Promise<unknown>; keyboard: { press(k: string): Promise<void> }; evaluate<T>(f: string): Promise<T> };
const pw = await import(process.env.PLAYWRIGHT_CORE || 'playwright-core') as { chromium: { launch(o: object): Promise<{ newPage(): Promise<Pg>; close(): Promise<void> }> } };
const browser = await pw.chromium.launch({ executablePath: chromium(), args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
const page = await browser.newPage();
await page.goto(`${BASE}/?scene=${SCENE}`);
await page.waitForSelector('#wake', { timeout: 180000 }); await page.keyboard.press('Enter');
await page.waitForSelector('#home-inner .menu .item', { timeout: 60000 });
const sights = await page.evaluate<Sights>(`(() => { const st = window.view.stage, R = st.rig; R.jump('locked'); const dirs = {}, lean = {};
  for (const n of Object.keys(R.shots)) { dirs[n] = R.dirTo(n).map(x => +x.toFixed(1)); lean[n] = +R.anchor(n).lean.toFixed(2); }
  return { dirs, lean, alias: R.alias, idle: (st.skin.idle || []).map(g => ({ name: g.name, shot: g.shot })), lookAt: st.skin.lookAt || [] }; })()`);
await browser.close();

// 2. a rig that knows only directions: where the head points is the target's direction plus any offset
function rig(): RigLike & { log: Array<{ t: number; shot: string; off?: [number, number] }>; now: number } {
  let at: [number, number] = [0, 0];
  const dir = (n: string): [number, number] => sights.dirs[n] ?? sights.dirs.back ?? [0, 0];
  const r = {
    shots: Object.fromEntries(Object.keys(sights.dirs).map(k => [k, {}])), alias: sights.alias, external: null, state: null, calm: 1, micro: 1, target: 'locked', gest: null, gesturing: false,
    log: [] as Array<{ t: number; shot: string; off?: [number, number] }>, now: 0,
    resolve: (s: string) => (s in sights.dirs ? s : sights.alias[s] && sights.alias[s]! in sights.dirs ? sights.alias[s]! : 'back'),
    set(shot: string, o?: { off?: [number, number] }) { shot = r.resolve(shot); r.target = shot; const d = dir(shot); at = [d[0] + (o?.off?.[0] ?? 0), d[1] + (o?.off?.[1] ?? 0)]; r.log.push({ t: r.now, shot, ...(o?.off ? { off: o.off } : {}) }); },
    jump(shot: string) { r.set(shot); r.log.pop(); },
    anchor: (n: string) => ({ lean: sights.lean[r.resolve(n)] ?? 0.5 }),
    angleTo(n: string) { const d = dir(r.resolve(n)); return Math.hypot(d[0] - at[0], d[1] - at[1]); },
    dirTo(n: string): [number, number] { const d = dir(r.resolve(n)); return [d[0] - at[0], d[1] - at[1]]; },
    gesture: () => 0, longBlink() {}, readAt() {},
  };
  return r as never;
}

// 3. the working pattern: bursts of 4–20 s (a screen cue every 1–2 s, typing now and then), tool waits of 8–45 s with
// a still screen, a camera hint now and then; every few minutes a reply, a wait on the boss of 20–60 s, the boss's message
function simulate(varied: boolean, seed = 7) {
  let s = seed; const rnd = () => { s = (s * 16807) % 2147483647; return (s - 1) / 2147483646; };
  const R = rig(), A = new Attention(R as never, { onSfx: () => {}, gags: sights.idle as never, lookAt: sights.lookAt as never });
  A.reset(0); A.varied = varied;
  const plan: Array<{ t: number; c: { type: string; shot?: string; app?: string; ok?: boolean } }> = [], typingSpans: Array<[number, number]> = [];
  let t = 1, next = 180 + rnd() * 120;
  while (t < MINUTES * 60) {
    const burst = 4 + rnd() * 16;
    for (let u = t; u < t + burst; u += 1 + rnd()) plan.push({ t: u, c: { type: 'shot', app: rnd() < 0.5 ? 'term' : 'editor', ok: true } });
    if (rnd() < 0.3) typingSpans.push([t + 1, t + 3]);
    t += burst;
    if (rnd() < 0.25) plan.push({ t: t + 2, c: { type: 'camera', shot: ['window', 'door', 'desk', 'back', 'shelf'][Math.floor(rnd() * 5)]! } });
    if (t > next) { plan.push({ t, c: { type: 'chat.reply' } }); t += 20 + rnd() * 40; plan.push({ t, c: { type: 'chat.boss' } }); next = t + 180 + rnd() * 120; t += 2; continue; }
    t += 8 + rnd() * 37; // a tool wait: the screen still
  }
  plan.sort((a, b) => a.t - b.t);
  let i = 0; const dt = 1 / 30;
  const looks: Array<{ t: number; state: string; move: string; right: number; up: number; dur: number }> = [];
  for (let u = 0; u < MINUTES * 60; u += dt) {
    R.now = u;
    while (i < plan.length && plan[i]!.t <= u) { A.cue(plan[i]!.c as never, u, false); i++; }
    const typing = typingSpans.some(([a, b]) => u >= a && u < b);
    const before = R.log.length;
    A.update(dt, u, true, { typing, screenIn: Infinity });
    for (const e of R.log.slice(before)) {
      if (looks.length && looks[looks.length - 1]!.dur < 0) looks[looks.length - 1]!.dur = +(u - looks[looks.length - 1]!.t).toFixed(1);
      if (e.shot === 'locked' && !e.off) continue;
      const d = sights.dirs[e.shot] ?? [0, 0], right = Math.round(d[0] + (e.off?.[0] ?? 0)), up = Math.round(d[1] + (e.off?.[1] ?? 0));
      looks.push({ t: +u.toFixed(1), state: A.state, move: e.off ? `beside the screen (${right > 4 ? 'right' : right < -4 ? 'left' : 'centre'}${up > 4 ? ', up' : up < -4 ? ', down' : ''})` : e.shot, right, up, dur: -1 });
    }
  }
  const side = (l: { right: number; up: number }) => (l.right > 4 ? 'right' : l.right < -4 ? 'left' : 'ahead') + (l.up > 4 ? '+up' : l.up < -4 ? '+down' : '');
  const count = (xs: string[]) => Object.fromEntries([...new Set(xs)].map(x => [x, xs.filter(y => y === x).length]).sort((a, b) => Number(b[1]) - Number(a[1])));
  const quick = looks.filter(l => l.state === 'glance');
  let run = 1, most = quick.length ? 1 : 0; for (let k = 1; k < quick.length; k++) { run = quick[k]!.move === quick[k - 1]!.move ? run + 1 : 1; most = Math.max(most, run); }
  return { looks, summary: { varied, minutes: MINUTES, quickLooksWhileWorking: quick.length, moves: count(quick.map(l => l.move)), sides: count(quick.map(side)), lengths: quick.map(l => l.dur), sameMoveTwiceInARow: quick.slice(1).filter((l, k) => l.move === quick[k]!.move).length, longestRunOfOneMove: most, looksAroundWhileWaiting: looks.filter(l => l.state === 'wander').length } };
}

const out: Record<string, unknown> = { scene: SCENE, sights: sights.dirs };
for (const varied of [false, true]) {
  const r = simulate(varied);
  console.log(`\n${varied ? 'VARIED' : 'PLAIN'} looks, ${SCENE}, ${MINUTES} min of live-like work`);
  for (const l of r.looks.filter(x => x.state === 'glance')) console.log(`${l.t.toFixed(1).padStart(7)} s  ${l.move.padEnd(30)} ${String(l.right).padStart(4)}° right ${String(l.up).padStart(4)}° up  ${l.dur.toFixed(1)} s`);
  console.log(JSON.stringify(r.summary, null, 1));
  out[varied ? 'varied' : 'plain'] = r;
}
if (process.argv[2]) writeFileSync(process.argv[2], JSON.stringify(out, null, 1));
