// Leaving an episode for the menu, traced: from the menu into Zen (full screen, as a tap on Zen takes it) or the demo,
// a few seconds in, then back (Esc, or the ‹ button), recording every frame the page draws for a few seconds in real
// time: the camera's turn speed, each scripted camera move started (the tilt up should start once and run as one move:
// a move started again mid-way is a visible hitch), the canvas size, and the sound (the mix's clock running, the
// ambience and the music: anything stopped, paused or faded on the way back). Run it before and after a change to the
// way back; the summary says "moves started", the slowest point mid-move and any sound that stopped.
//
//   node tools/leave-trace.ts [out.json]
//   BASE      the page (default http://127.0.0.1:4311)    FROM   zen (default) or demo    HOW   esc (default) or back
//   SIZE      the viewport, WxH (default 1280x720)         IN     seconds in the episode before leaving (default 6)
//   PLAYWRIGHT_CORE / CHROMIUM   as for tools/smoke.ts
import { writeFileSync } from 'node:fs';
import { chromium } from './browser.ts';

type Page = { goto(u: string): Promise<unknown>; click(s: string): Promise<void>; waitForSelector(s: string, o?: object): Promise<unknown>; keyboard: { press(k: string): Promise<void> }; mouse: { move(x: number, y: number): Promise<void> }; waitForFunction(fn: string, a?: unknown, o?: object): Promise<unknown>; evaluate<T>(fn: string): Promise<T>; addInitScript(fn: () => void): Promise<void>; on(ev: string, fn: (x: any) => void): void };
const pw = await import(process.env.PLAYWRIGHT_CORE || 'playwright-core') as { chromium: { launch(o: object): Promise<{ newContext(o: object): Promise<{ routeWebSocket?(re: RegExp, fn: () => void): Promise<void>; newPage(): Promise<Page>; close(): Promise<void> }>; close(): Promise<void> }> } };
const BASE = process.env.BASE || 'http://127.0.0.1:4311', FROM = process.env.FROM === 'demo' ? 'demo' : 'zen', HOW = process.env.HOW === 'back' ? 'back' : 'esc';
const [W, H] = (process.env.SIZE || '1280x720').split('x').map(Number) as [number, number], IN = Number(process.env.IN || 6);
const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));

// in the page: each drawn frame (time, the camera's direction, the canvas size, the lock), each camera move started,
// each sound call that stops, pauses or changes what plays
const PROBE = `(() => {
  const V = window.view, st = V.stage, A = V.audio, rig = st.rig, cam = st.camera, out = window.__trace = { frames: [], moves: [], sound: [], t0: performance.now() };
  const now = () => +(performance.now() - out.t0).toFixed(1);
  const was = rig.playPath.bind(rig); rig.playPath = (p) => { out.moves.push({ t: now(), blendIn: p.blendIn ?? null, duration: Number.isFinite(p.duration) ? p.duration : null }); return was(p); };
  for (const k of ['unlock', 'startAmbience', 'changeAmbience', 'setAmbience', 'setScene', 'fadeIn', 'hold', 'setEnabled', 'stopVoice', 'setLayers']) {
    const f = A[k]; if (typeof f !== 'function') continue; A[k] = (...a) => { out.sound.push({ t: now(), call: k, arg: k === 'hold' || k === 'setEnabled' || k === 'setLayers' ? a[0] : undefined }); return f.apply(A, a); };
  }
  const M = A.music; for (const k of ['pause', 'stop', 'setOn', 'resume']) { const f = M && M[k]; if (typeof f !== 'function') continue; M[k] = (...a) => { out.sound.push({ t: now(), call: 'music.' + k, arg: a[0] }); return f.apply(M, a); }; }
  const d = new cam.position.constructor();
  st.rendered.add(() => {
    cam.getWorldDirection(d);
    out.frames.push({ t: now(), st: st.t, dir: [d.x, d.y, d.z], fov: cam.fov, w: st.renderer.domElement.width, h: st.renderer.domElement.height, ctx: A.ctx ? A.ctx.state : null, music: M ? !!(M.on && !M.paused) : null, lock: st.laptop.lock.mode });
  });
})()`;

const browser = await pw.chromium.launch({ executablePath: chromium(), args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--autoplay-policy=no-user-gesture-required'] });
const ctx = await browser.newContext({ viewport: { width: W, height: H } });
await ctx.routeWebSocket?.(/.*/, () => {});
const page = await ctx.newPage();
const errs: string[] = []; page.on('pageerror', (e: Error) => errs.push(e.message));
await page.addInitScript(() => { try { localStorage.setItem('agent-pov-setup-seen-v1', '1'); } catch { /* */ } });
await page.goto(`${BASE}/`);
await page.waitForSelector('#wake', { timeout: 180000 }); await page.keyboard.press('Enter');
await page.waitForSelector('#home-inner .menu .item', { timeout: 60000 });
// the room and the laptop's screen not drawn (software GL is slow): the camera, the stage's frames and the sound run as for a viewer
await page.evaluate('(() => { const st = window.view.stage; st.pipe.render = () => {}; st.laptop.draw = () => {}; })()');
await sleep(2500);
if (FROM === 'zen') {
  await page.click('#home-zen');
  await page.waitForFunction('document.body.classList.contains("mode-zen") && window.player?.playing', null, { timeout: 120000 });
} else {
  await page.click('[data-go=demo]'); // Pick the dev first, then its Start
  await page.waitForSelector('#home .col.setup #start-go', { timeout: 60000 }); await sleep(500);
  await page.click('#start-go');
  await page.waitForFunction('window.player?.playing && !document.body.classList.contains("in-menu")', null, { timeout: 120000 });
}
await sleep(IN * 1000);
const full = await page.evaluate<boolean>('!!document.fullscreenElement');
await page.evaluate(PROBE);
await sleep(300);
const leaveAt = await page.evaluate<number>('performance.now() - window.__trace.t0');
if (HOW === 'back') { await page.mouse.move(W / 2, H / 3); await sleep(200); await page.click('#back'); }
else await page.keyboard.press('Escape'); // in full screen the browser keeps Esc: it leaves the full screen (and Zen with it)
await sleep(4000);
const tr = await page.evaluate<{ frames: Array<{ t: number; st: number; dir: number[]; fov: number; w: number; h: number; ctx: string | null; music: boolean | null; lock: string }>; moves: Array<{ t: number; blendIn: number | null }>; sound: Array<{ t: number; call: string; arg?: unknown }> }>('window.__trace');
await browser.close();

// the camera's turn speed between frames (degrees a second), and the move: from the first frame that turns after leaving to the last
const deg = (a: number[], b: number[]) => (Math.acos(Math.max(-1, Math.min(1, a[0]! * b[0]! + a[1]! * b[1]! + a[2]! * b[2]!))) * 180) / Math.PI;
// per second of the stage's own time (a frame the busy page drew late still moves the head one frame's worth: its time
// step is capped), so a slow machine's stalls show as frame gaps, not as the move slowing
const speed = tr.frames.slice(1).map((f, i) => ({ t: f.t, v: deg(tr.frames[i]!.dir, f.dir) / Math.max(1e-3, f.st - tr.frames[i]!.st), gap: f.t - tr.frames[i]!.t }));
const after = speed.filter(s => s.t >= leaveAt);
const moving = after.filter(s => s.v > 2), first = moving[0]?.t ?? leaveAt, last = moving.at(-1)?.t ?? leaveAt;
const mid = after.filter(s => s.t > first && s.t < last), peak = Math.max(0, ...mid.map(s => s.v));
// a hitch: the move slows to under a fifth of its peak somewhere in its middle (not at its ends), then picks up again
let hitch: { t: number; v: number } | null = null;
for (let i = 1; i < mid.length - 1; i++) if (mid[i]!.v < peak * 0.2 && mid.slice(i + 1).some(s => s.v > peak * 0.5) && mid.slice(0, i).some(s => s.v > peak * 0.5)) { hitch = { t: mid[i]!.t - leaveAt, v: mid[i]!.v }; break; }
const sizes = [...new Set(tr.frames.filter(f => f.t >= leaveAt).map(f => `${f.w}x${f.h}`))];
const summary = {
  from: FROM, how: HOW, fullScreenBefore: full, framesAfter: after.length, longestFrameGapMs: Math.round(Math.max(0, ...after.map(s => s.gap))),
  movesStarted: tr.moves.filter(m => m.t >= leaveAt).map(m => ({ at: +((m.t - leaveAt) / 1000).toFixed(2), blendIn: m.blendIn })),
  moveSeconds: +((last - first) / 1000).toFixed(2), peakDegPerS: Math.round(peak), hitch: hitch && { at: +(hitch.t / 1000).toFixed(2), degPerS: Math.round(hitch.v) },
  canvasSizes: sizes, soundCalls: tr.sound.filter(s => s.t >= leaveAt).map(s => ({ at: +((s.t - leaveAt) / 1000).toFixed(2), call: s.call, ...(s.arg !== undefined ? { arg: s.arg } : {}) })),
  audioClock: [...new Set(tr.frames.filter(f => f.t >= leaveAt).map(f => f.ctx))], musicPlaying: [...new Set(tr.frames.filter(f => f.t >= leaveAt).map(f => f.music))],
  lock: [...new Set(tr.frames.filter(f => f.t >= leaveAt).map(f => f.lock))], errors: errs,
};
console.log(JSON.stringify(summary, null, 1));
if (process.argv[2]) writeFileSync(process.argv[2], JSON.stringify({ summary, speed: after.map(s => ({ t: +((s.t - leaveAt) / 1000).toFixed(3), v: Math.round(s.v) })) }, null, 1));
