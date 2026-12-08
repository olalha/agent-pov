// Where the dev looks, over a few minutes: plays an episode in headless Chromium (the room not drawn; the
// player, the camera and attention run as they do for a viewer) and logs every look away from the screen:
// when, which state (a quick look while working, a look around while waiting), at what, which way (degrees
// right and up of the screen) and for how long. A summary counts the different moves (all, and the looks around while
// waiting: their sides and repeats), left and right of the screen, the most times one
// move came twice in a row, and the sides. Run it before and after a change to the looks.
//
//   node tools/glance-log.ts [out.json]
//   BASE     the page (a running dev server or preview; default http://127.0.0.1:4311)
//   URL      the address to play (default /?demo, with the varied quick looks; /?demo&glances=0 the plain ones;
//            /?replay=<id> a saved session, &glances=0 with the plain looks)   TOKEN  the access token (a saved session)
//   SECONDS  how long (default 180)   PERSONA  grumpy | happy (default grumpy)
//   ZEN=1    Zen instead (opened from the menu; URL is ignored): also the share of time spent on laptop pastimes
//   PROGRESS=1  a progress line on stderr now and then   PLAYWRIGHT_CORE / CHROMIUM as for tools/smoke.ts
import { writeFileSync } from 'node:fs';
import { chromium } from './browser.ts';

type Page = { goto(u: string): Promise<unknown>; click(s: string): Promise<void>; waitForSelector(s: string, o?: object): Promise<unknown>; keyboard: { press(k: string): Promise<void> }; waitForFunction(fn: string, a?: unknown, o?: object): Promise<unknown>; evaluate<T>(fn: string): Promise<T>; addInitScript(fn: (a: unknown) => void, arg?: unknown): Promise<void> };
const pw = await import(process.env.PLAYWRIGHT_CORE || 'playwright-core') as { chromium: { launch(o: object): Promise<{ newContext(o: object): Promise<{ routeWebSocket?(re: RegExp, fn: () => void): Promise<void>; newPage(): Promise<Page>; close(): Promise<void> }>; close(): Promise<void> }> } };
const ZEN = process.env.ZEN === '1', BASE = process.env.BASE || 'http://127.0.0.1:4311', URL = ZEN ? '/ (Zen)' : process.env.URL || '/?demo', SECONDS = Number(process.env.SECONDS) || 180;

// in the page, every frame: a new target (or offset) of the head, with its direction from the screen
const PROBE = `(() => {
  const P = window.player, R = P.stage.rig, log = window.__looks = [], modes = window.__modes = [];
  let key = '', mode = null, prev = null;
  // the laptop's pastimes (the game, the feed, the typing dots): how far along each is; it must not change while the eyes are away
  const Lp = P.stage.laptop, along = () => JSON.stringify([Lp.pastime && +(Lp.t - Lp.pastime.t0).toFixed(4), Lp.textTyping && +(Lp.textTyping.until - Lp.t).toFixed(4), Lp.textMsgs ? Lp.textMsgs.length : 0]);
  window.__moved = 0; window.__awayWithPastime = 0; window.__started = []; window.__stare = []; let po = null;
  // a game in front: each pause, each look away (and how long its pause screen had been up), the time it froze while the
  // eyes were still on it (a tilt or a nod keeps them on: it should go on)
  const GAMES = ['snake', 'bricks', 'mines', 'typing'];
  window.__pauses = 0; window.__leaves = []; window.__frozenOn = 0; let pausedAt = null;
  // what the dev says (a line's words), and each pastime moment (a game lost or won, a post liked)
  window.__said = []; window.__moments = [];
  const say = P.say.bind(P); P.say = (c) => { say(c); window.__said.push({ t: +P.t.toFixed(2), text: c.text || c.line || '' }); };
  const pm = Lp.onPastimeMoment; Lp.onPastimeMoment = (k) => { window.__moments.push({ t: +P.t.toFixed(2), kind: k }); pm && pm(k); };
  const was = P.stage.onFrame;
  P.stage.onFrame = (dt) => {
    was(dt);
    const m = P.idleMode || null; if (m !== mode) { mode = m; modes.push({ t: +P.t.toFixed(2), mode: m }); }
    const now = along(), awayNow = P.attn.eyesOnLaptop ? !P.attn.eyesOnLaptop() : P.attn.state !== 'focus';
    const G0 = Lp.pastime, game = G0 && GAMES.includes(G0.run.kind) && Lp.focal === 'game' || (G0 && G0.run.kind === 'typing' && Lp.focal === 'typing'), live = game && Lp.pastimeLeft() > 0.3;
    if (G0 && G0.paused && pausedAt == null) { pausedAt = P.t; window.__pauses++; } else if (!(G0 && G0.paused)) pausedAt = null;
    if (live && awayNow && prev && !prev.away) window.__leaves.push({ t: +P.t.toFixed(2), kind: G0.run.kind, pausedFor: pausedAt == null ? null : +(P.t - pausedAt).toFixed(2) });
    if (live && !awayNow && prev && !prev.away && !(G0 && G0.paused) && now === prev.v && dt > 0) window.__frozenOn += dt;
    if (awayNow && prev && prev.away && (Lp.pastime || Lp.textTyping)) { window.__awayWithPastime += dt; if (now !== prev.v) window.__moved += dt; }
    prev = { v: now, away: awayNow };
    // each pastime started, and how long the dev sat at it once it was over (before the next thing or a look around)
    if (P.pastimeOn && P.pastimeOn !== po) window.__started.push(P.pastimeOn.kind);
    if (po && po !== P.pastimeOn && po.doneAt != null) window.__stare.push(+(P.life.clock - po.doneAt).toFixed(1));
    po = P.pastimeOn;
    const G = R.goal, k = R.target + '|' + G.offR.toFixed(3) + '|' + G.offU.toFixed(3) + '|' + R.state;
    if (k === key) return; key = k;
    const d = R.dirTo(R.target), s = R.dirTo('locked'), D = 180 / Math.PI;
    log.push({ t: +P.t.toFixed(2), state: R.state, target: R.target, right: Math.round(d[0] - s[0] + G.offR * D), up: Math.round(d[1] - s[1] + G.offU * D), off: G.offR || G.offU ? [Math.round(G.offR * D), Math.round(G.offU * D)] : null });
  };
})()`;

const browser = await pw.chromium.launch({ executablePath: chromium(), args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--autoplay-policy=no-user-gesture-required'] });
const ctx = await browser.newContext({ viewport: { width: 1280, height: 720 } });
await ctx.routeWebSocket?.(/.*/, () => {});
const page = await ctx.newPage();
await page.addInitScript((p: unknown) => { try { localStorage.setItem('agent-pov-setup-seen-v1', '1'); const s = JSON.parse(localStorage.getItem('agent-pov-settings-v1') || '{}'); s.persona = p; localStorage.setItem('agent-pov-settings-v1', JSON.stringify(s)); } catch { /* */ } }, process.env.PERSONA || 'grumpy');
if (ZEN) {
  // Zen: wake the menu, then its Zen button (as tools/smoke.ts does)
  await page.goto(`${BASE}/`);
  await page.waitForSelector('#wake', { timeout: 180000 }); await page.keyboard.press('Enter');
  await page.waitForSelector('#home-inner .menu .item', { timeout: 60000 });
  await page.evaluate('window.view.stage.pipe.render = () => {}'); // the room not drawn (software GL is slow): a click lands at once
  await page.click('#home-zen');
  await page.waitForFunction('document.body.classList.contains("mode-zen") && window.player?.playing && window.player.zen', null, { timeout: 120000 });
} else {
  await page.goto(`${BASE}${URL}${process.env.TOKEN ? `${URL.includes('?') ? '&' : '?'}token=${encodeURIComponent(process.env.TOKEN)}` : ''}`);
  // the demo opens its choice step (Start); a replay its start button
  await page.waitForFunction('document.getElementById("start-go") || (document.getElementById("start") && !document.getElementById("start").hidden)', null, { timeout: 180000 });
  await page.click((await page.evaluate<boolean>('!!document.getElementById("start-go")')) ? '#start-go' : '#start');
  await page.waitForFunction('window.player?.playing', null, { timeout: 60000 });
}
const t0 = await page.evaluate<number>('window.player.t');
await page.evaluate(`(() => { window.player.stage.pipe.render = () => {}; window.player.stage.laptop.draw = () => {}; })()`); // the room and the laptop's screen not drawn: software GL is slow (a pastime's game redraws every frame)
await page.evaluate(PROBE);
// the stage stepped at a fixed 1/30 s (as tools/clip.ts does): the player's time and the looks don't depend on the
// machine's speed (a replay's clock, Zen's too, follows the steps in the stage's manual mode)
await page.evaluate('window.player.stage.setManual(true)');
const wall0 = Date.now();
for (let n = 0; (await page.evaluate<number>('window.player.t')) < t0 + SECONDS && (await page.evaluate<boolean>('window.player.playing')); n++) {
  await page.evaluate('(() => { const s = window.player.stage; for (let i = 0; i < 150; i++) s.step(1 / 30); })()');
  if (process.env.PROGRESS && n % 4 === 0) console.error(`${((Date.now() - wall0) / 1000).toFixed(0)} s: at ${(await page.evaluate<number>('window.player.t')).toFixed(0)} s`);
}
type Look = { t: number; state: string; target: string; right: number; up: number; off: [number, number] | null };
const moved = await page.evaluate<number>('window.__moved'), awayWithPastime = await page.evaluate<number>('window.__awayWithPastime');
const pauses = await page.evaluate<number>('window.__pauses'), leaves = await page.evaluate<Array<{ t: number; kind: string; pausedFor: number | null }>>('window.__leaves'), frozenOn = await page.evaluate<number>('window.__frozenOn');
const started = await page.evaluate<string[]>('window.__started'), stare = await page.evaluate<number[]>('window.__stare');
const said = await page.evaluate<Array<{ t: number; text: string }>>('window.__said'), moments = await page.evaluate<Array<{ t: number; kind: string }>>('window.__moments');
const log = await page.evaluate<Look[]>('window.__looks'), modes = await page.evaluate<Array<{ t: number; mode: string | null }>>('window.__modes'), tEnd = t0 + SECONDS;
await browser.close();

// the looks away (a target other than the screen), each with how long it held
const away: Array<Look & { dur: number; move: string }> = [];
log.forEach((l, i) => {
  if (l.target === 'locked' && !l.off) return;
  const next = log[i + 1], dur = +((next ? Math.min(next.t, tEnd) : tEnd) - l.t).toFixed(1);
  const where = `${l.right > 4 ? 'right' : l.right < -4 ? 'left' : 'centre'}${l.up > 4 ? ', up' : l.up < -4 ? ', down' : ''}`;
  away.push({ ...l, dur, move: l.off ? `beside ${l.target === 'locked' ? 'the screen' : `the ${l.target} view`} (${where})` : l.target });
});
const side = (l: Look) => (l.right > 4 ? 'right' : l.right < -4 ? 'left' : 'ahead') + (l.up > 4 ? '+up' : l.up < -4 ? '+down' : '');
let run = 1, most = 1;
for (let i = 1; i < away.length; i++) { run = away[i]!.move === away[i - 1]!.move ? run + 1 : 1; most = Math.max(most, run); }
const count = (xs: string[]) => Object.fromEntries([...new Set(xs)].map(x => [x, xs.filter(y => y === x).length]));
const byState = (st: string) => away.filter(l => l.state === st);
const repeats = (xs: Array<{ move: string }>) => xs.slice(1).filter((l, i) => l.move === xs[i]!.move).length;
for (const l of away) console.log(`${l.t.toFixed(1).padStart(6)} s  ${l.state.padEnd(7)} ${l.move.padEnd(34)} ${String(l.right).padStart(4)}° right ${String(l.up).padStart(4)}° up  ${l.dur.toFixed(1)} s`);
const summary = {
  url: URL, seconds: SECONDS, looks: away.length,
  // the share of the time the eyes were away from the screen (looks around and quick looks), and per minute
  awayShare: +(away.reduce((a, l) => a + Math.max(0, l.dur), 0) / SECONDS).toFixed(3), looksPerMinute: +(away.length / (SECONDS / 60)).toFixed(1),
  ...(ZEN ? { pastimeShare: +(modes.reduce((a, m, i) => a + (m.mode === 'pastime' ? Math.min(modes[i + 1]?.t ?? tEnd, tEnd) - m.t : 0), 0) / SECONDS).toFixed(3), stretches: count(modes.filter(m => m.mode).map(m => m.mode!)) } : {}),
  // seconds a pastime was on the laptop while the eyes were away, and of those, seconds it moved on (should be 0)
  laptopWhileAway: { pastimeOnScreen: +awayWithPastime.toFixed(1), moved: +moved.toFixed(1) },
  // a game in front: the pauses, the looks away from it (each should come after its pause screen, ~0.5 s), the looks
  // away from one still running (should be 0), and the seconds it froze while the eyes were still on it (should be 0)
  games: { pauses, looksAway: leaves.length, unpausedLooksAway: leaves.filter(l => l.pausedFor == null).length, pauseScreenBeforeLook: leaves.map(l => l.pausedFor), frozenWhileEyesOn: +frozenOn.toFixed(1) },
  // the pastimes started (in order), and the seconds the dev stayed on each one that ended before moving on
  pastimes: { started, secondsOnAFinishedOne: stare },
  // the pastimes' moments (a game lost or won, a post liked), what the dev said (when, and the shortest gap between two)
  voice: { moments: moments.length, momentKinds: count(moments.map(m => m.kind)), said: said.map(s => `${s.t.toFixed(1)} ${s.text}`), shortestGap: said.length > 1 ? Math.min(...said.slice(1).map((s, i) => +(s.t - said[i]!.t).toFixed(1))) : null, sameTwiceInARow: said.slice(1).filter((s, i) => s.text === said[i]!.text).length },
  quick: { n: byState('glance').length, moves: count(byState('glance').map(l => l.move)), sides: count(byState('glance').map(side)), lengths: byState('glance').map(l => l.dur) },
  around: { n: byState('wander').length, distinct: new Set(byState('wander').map(l => l.move)).size, moves: count(byState('wander').map(l => l.move)), sides: count(byState('wander').map(side)), sameMoveTwiceInARow: repeats(byState('wander')), lengths: byState('wander').map(l => l.dur) },
  left: away.filter(l => l.right < -4).length, right: away.filter(l => l.right > 4).length, ahead: away.filter(l => Math.abs(l.right) <= 4).length,
  sameMoveTwiceInARow: away.slice(1).filter((l, i) => l.move === away[i]!.move).length, longestRunOfOneMove: away.length ? most : 0,
};
console.log(JSON.stringify(summary, null, 1));
if (process.argv[2]) writeFileSync(process.argv[2], JSON.stringify({ summary, looks: away }, null, 1));
