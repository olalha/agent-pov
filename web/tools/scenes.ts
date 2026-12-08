// Scene check: every registered scene (or the ids given) builds in headless Chromium with no console
// errors, plays each of its events and idle gags, and switches time of day. Per scene it saves two
// screenshots (leaned back at night and by day), times a second cold build and reports the longest
// main-thread block during it (the build yields between its parts, so that block stays short).
// THUMBS=1 also writes each scene's menu thumbnail (assets/thumbs/<id>.jpg, 480×360) from its start view;
// THUMBS=only writes just the thumbnails. Each thumbnail shows its scene's natural time of day (the
// daylit offices by day, the rest at night); THUMB_TOD=night|dawn|day|evening overrides it.
//
//   node tools/scenes.ts [ids…]          (default: every id in src/scenes/index.ts)
//   BASE        the page (default http://127.0.0.1:4311, a running dev server or preview)
//   OUT         where the screenshots go (default web/review, git-ignored)
//   SIZE        the viewport, WxH (default 1280x860; thumbnails want a 4:3 one, e.g. 960x720)
//   PLAYWRIGHT_CORE / CHROMIUM   as in tools/smoke.ts
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { chromium } from './browser.ts';

type Page = {
  on(ev: string, fn: (x: any) => void): void; goto(u: string): Promise<unknown>;
  waitForSelector(sel: string, o?: object): Promise<unknown>; waitForFunction(fn: string, arg?: unknown, o?: object): Promise<unknown>; evaluate<T>(fn: string): Promise<T>; screenshot(o: object): Promise<unknown>;
};
const pw = await import(process.env.PLAYWRIGHT_CORE || 'playwright-core') as { chromium: { launch(o: object): Promise<{ newContext(o: object): Promise<{ routeWebSocket?(re: RegExp, fn: () => void): Promise<void>; newPage(): Promise<Page>; close(): Promise<void> }>; close(): Promise<void> }> } };
const here = import.meta.dirname;
const out = resolve(process.env.OUT || join(here, '..', 'review'));
const BASE = process.env.BASE || 'http://127.0.0.1:4311';
const [W, H] = (process.env.SIZE || '1280x860').split('x').map(Number) as [number, number];
const registry = readFileSync(join(here, '..', 'src', 'scenes', 'index.ts'), 'utf8');
const all = [...registry.matchAll(/^ {2}(\w+): \{ name:/gm)].map(m => m[1]!);
// the thumbnail's lean (0 = leaned in on the laptop, 1 = leaned back)
const THUMB_LEAN = 0.6;
// the time of day each scene's thumbnail shows (night unless listed)
const THUMB_TODS: Record<string, string> = { openplan: 'day', coworking: 'day' };
const ids = process.argv.slice(2).length ? process.argv.slice(2) : all;
mkdirSync(out, { recursive: true });
const browser = await pw.chromium.launch({ executablePath: chromium(), args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--autoplay-policy=no-user-gesture-required'] });
let failed = false;
for (const id of ids) {
  if (!all.includes(id)) { console.log(`${id}: not in the registry`); failed = true; continue; }
  const ctx = await browser.newContext({ viewport: { width: W, height: H }, deviceScaleFactor: 1 });
  await ctx.routeWebSocket?.(/.*/, () => {}); // the dev server's reload socket: never reload mid-run
  const page = await ctx.newPage();
  const errors: string[] = [];
  page.on('pageerror', (e: Error) => errors.push(`pageerror: ${e.message}`));
  page.on('console', (m: { type(): string; text(): string }) => { if (m.type() === 'error' && !/Failed to load resource/.test(m.text())) errors.push(`console: ${m.text()}`); });
  // /api without the cookie answers 401: expected here (the scene needs no server)
  page.on('response', (r: { status(): number; url(): string }) => { if (r.status() >= 400 && !/\/api\/|\/favicon\.ico$/.test(r.url())) errors.push(`HTTP ${r.status()}: ${r.url()}`); });
  const t0 = Date.now();
  await page.goto(`${BASE}/?scene=${id}`);
  await page.waitForSelector('#wake', { timeout: 180000 });
  // software GL: the first frames wait on shader compiles, so count drawn frames instead of sleeping
  await page.evaluate(`(() => { window.__frames = 0; window.home.view.stage.samplers.add(() => window.__frames++); })()`);
  const settle = async (frames = 6) => {
    const from = await page.evaluate<number>('window.__frames');
    await page.waitForFunction(`window.__frames >= ${from + frames} && window.home.view.stage.lids.value === 0`, null, { timeout: 180000 });
  };
  // eyes open, the menu out of the way, the head leaned back (the set at a glance)
  const look = async (tod: string | null) => {
    await page.evaluate(`(() => { const h = window.home, st = h.view.stage; st.rig.stopPath(); st.setEyes(0, 0.01); h.el.style.display = 'none';
      ${tod ? `st.todOverride = '${tod}'; st.setTimeOfDay('${tod}');` : ''} st.rig.jump('back'); })()`);
    await settle();
  };
  if (process.env.THUMBS) {
    // the thumbnail: the start view (the locked shot, leaned back a little so the desk and some room
    // show), 4:3, drawn from the stage's own canvas so every scene's comes out the same way
    const tod = process.env.THUMB_TOD || THUMB_TODS[id] || 'night';
    await page.evaluate(`(() => { const h = window.home, st = h.view.stage; st.rig.stopPath(); st.setEyes(0, 0.01); h.el.style.display = 'none';
      st.todOverride = '${tod}'; st.setTimeOfDay('${tod}'); st.rig.jump('locked', false, { lean: ${THUMB_LEAN}, fovK: 0 }); })()`);
    await settle();
    const b64 = await page.evaluate<string>(`(() => window.home.view.stage.capture((src) => { const c = document.createElement('canvas'); c.width = 480; c.height = 360;
      const k = Math.max(480 / src.width, 360 / src.height), w = 480 / k, h = 360 / k;
      c.getContext('2d').drawImage(src, (src.width - w) / 2, (src.height - h) / 2, w, h, 0, 0, 480, 360); return c.toDataURL('image/jpeg', 0.86).split(',')[1]; }))()`);
    const p = join(here, '..', 'assets', 'thumbs', `${id}.jpg`); writeFileSync(p, Buffer.from(b64, 'base64')); console.log(`${id}: thumbnail (${tod}) → ${p}; errors ${errors.length}`);
    // back to the scene clock's time for the screenshots below
    await page.evaluate(`(() => { const st = window.home.view.stage; st.todOverride = null; st.setTimeOfDay(st.tod); })()`);
    if (process.env.THUMBS === 'only') { for (const e of errors) console.log(`  ${e}`); if (errors.length) failed = true; await ctx.close(); continue; }
  }
  await look(null);
  const night = join(out, `scene-${id}-back-night-${W}x${H}.png`);
  await page.screenshot({ path: night, timeout: 180000 });
  // every event and idle gag, then a few seconds of frames (errors in their update paths show here)
  const fired = await page.evaluate<string[]>(`(() => { const st = window.home.view.stage, names = new Set([...Object.keys(st.skin.events || {}), ...(st.skin.idle || []).map(g => g.name)]);
    const done = []; for (const n of names) { if (st.event(n)) done.push(n); } for (let k = 0; k < 24; k++) st.step(0.25); return done; })()`);
  await look('day');
  const day = join(out, `scene-${id}-back-day-${W}x${H}.png`);
  await page.screenshot({ path: day, timeout: 180000 });
  // a second cold build of the same scene, off screen: its time and the longest block while it runs
  const cold = await page.evaluate<{ ms: number; block: number }>(`(async () => {
    const st = window.home.view.stage; st.suspend();
    // the longest slice between two of the build's yields (scheduler.yield, else the stage's timeout)
    const S = globalThis.scheduler, orig = S && S.yield ? S.yield.bind(S) : null; let block = 0, last = 0;
    if (orig) S.yield = () => { block = Math.max(block, performance.now() - last); return orig().then(() => { last = performance.now(); }); };
    await new Promise(r => setTimeout(r, 50));
    const t = last = performance.now(); const set = await st.buildSet('${id}'); const ms = performance.now() - t;
    block = Math.max(block, performance.now() - last); if (orig) S.yield = orig; st.resume();
    st.disposeSet(set); return { ms: Math.round(ms), block: orig ? Math.round(block) : -1 }; })()`);
  console.log(`${id}: built and shown in ${((Date.now() - t0) / 1000).toFixed(1)} s; events ${fired.join(', ') || 'none'}; cold build ${cold.ms} ms, longest block ${cold.block} ms; errors ${errors.length}\n  ${night}\n  ${day}`);
  for (const e of errors) console.log(`  ${e}`);
  if (errors.length) failed = true;
  await ctx.close();
}
await browser.close();
process.exit(failed ? 1 : 0);
