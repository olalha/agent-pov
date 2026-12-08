// Render checks: what the render-cost savings must never change, proved on real frames in headless Chromium.
//   shadows   each scene stepped through its events and idle gags and a day of its clock: every frame drawn with the
//             shadow maps kept (redrawn only when something they show changes, src/shadow-watch.ts) against the same
//             frame drawn with them forced. Then each shadow light moved in a frame left out behind an open panel
//             (the room drawn every other frame): the next drawn frame must show it. Any difference is a stale shadow.
//   laptop    the demo and Zen's pastimes: the laptop's canvas (drawn only when its picture changes,
//             src/canvas-record.ts) against the same screen painted directly on every frame. Any difference is a
//             missed update.
//   export    a real video export (src/export.ts) of the demo's first seconds, as the episode's menu runs it (its
//             dialog open over the room), checked with ffprobe and ffmpeg: a picture track, the room drawn on every
//             frame, no black and no frozen stretch, the captions burned in.
//   blocks    each room's first load and the menu's warm-up: no wait on an unfinished program, none made in a frame
//   sizes     scene switches between pixel and smooth rooms, a resize, full screen in and out, a phone turned on its
//             side: the canvas's drawing buffer is its box × the pixel ratio, the camera's shape the box's, a pixel
//             room's frame whole art pixels.
//
//   node tools/render-check.ts [parts…]          default: every part
//   BASE      the page (default http://127.0.0.1:4311)    PLAYWRIGHT_CORE / CHROMIUM as for tools/smoke.ts
//   SCENES    shadows: some scenes only (comma-separated; default all)    SECS seconds per gag (default 6); GAGS=0 lights only
//   OUT       where pictures of a difference go (default web/review, git-ignored)   ffmpeg and ffprobe on the PATH (export)
//   DEMO_SECS, PASTIME_SECS   laptop: play only this much of the demo, of each pastime (default all)
//   EXPORT_SECS  export: seconds recorded (default 14)    BLOCK_SECS  blocks: seconds each cold page is watched (default 20)
import { mkdirSync, writeFileSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { execFileSync } from 'node:child_process';
import { chromium } from './browser.ts';

type Page = {
  goto(u: string): Promise<unknown>; click(s: string): Promise<void>; keyboard: { press(k: string): Promise<void> };
  waitForSelector(s: string, o?: object): Promise<unknown>; waitForFunction(f: string, a?: unknown, o?: object): Promise<unknown>;
  waitForTimeout(ms: number): Promise<void>; evaluate<T>(f: string): Promise<T>; setViewportSize(s: { width: number; height: number }): Promise<void>;
  addInitScript(f: (a: string) => void, a: string): Promise<void>; on(ev: string, f: (x: { message?: string; type?(): string; text?(): string }) => void): void;
};
type Ctx = { routeWebSocket?(re: RegExp, fn: () => void): Promise<void>; newPage(): Promise<Page>; close(): Promise<void> };
const pw = await import(process.env.PLAYWRIGHT_CORE || 'playwright-core') as { chromium: { launch(o: object): Promise<{ newContext(o: object): Promise<Ctx>; close(): Promise<void> }> } };
const here = import.meta.dirname;
const BASE = process.env.BASE || 'http://127.0.0.1:4311';
const OUT = resolve(process.env.OUT || join(here, '..', 'review')); mkdirSync(OUT, { recursive: true });
const registry = readFileSync(join(here, '..', 'src', 'scenes', 'index.ts'), 'utf8');
const ALL = [...registry.matchAll(/^ {2}(\w+): \{ name:/gm)].map(m => m[1]!);
const PARTS = process.argv.slice(2).length ? process.argv.slice(2) : ['shadows', 'laptop', 'export', 'blocks', 'sizes'];
const browser = await pw.chromium.launch({ executablePath: chromium(), args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--autoplay-policy=no-user-gesture-required'] });
let failed = false;
const fail = (msg: string) => { failed = true; console.log(`  ✖ ${msg}`); };

/** A page with the viewer's settings set before it loads; its errors collected. */
async function open(path: string, { width = 800, height = 500, settings = {} as Record<string, unknown>, mobile = false, dpr = 1 } = {}) {
  const ctx = await browser.newContext({ viewport: { width, height }, deviceScaleFactor: dpr, ...(mobile ? { isMobile: true, hasTouch: true } : {}) });
  await ctx.routeWebSocket?.(/.*/, () => {}); // the dev server's reload socket: never reload mid-run
  const page = await ctx.newPage();
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
  page.on('console', (m) => { if (m.type?.() === 'error' && !/Failed to load resource/.test(m.text?.() || '')) errors.push(`console: ${m.text?.()}`); });
  await page.addInitScript((s: string) => { try { localStorage.setItem('agent-pov-setup-seen-v1', '1'); localStorage.setItem('agent-pov-settings-v1', s); } catch { /* */ } }, JSON.stringify(settings));
  await page.goto(`${BASE}${path}`);
  return { ctx, page, errors };
}
const save = (name: string, dataUrl: string) => { const p = join(OUT, name); writeFileSync(p, Buffer.from(dataUrl.split(',')[1]!, 'base64')); return p; };

// ---------------------------------------------------------------- shadows
// In the page: A = the pixels of the frame the stage just drew (Stage.rendered); C = that frame drawn again as it is
// (a control: a frame that doesn't come out the same twice can't be judged this way); B = drawn again with the shadow
// maps forced (Stage.capture). n: pixels of B whose channels differ from A's by more than 24; nc: the same for C;
// redrew: the frame drew its maps itself (three's shadow pass, counted). A frame that redrew its maps may still differ
// from B on the frame of a change (three's receivers catch up on the next frame: also so when every frame redrew them);
// a stale shadow is a difference in a frame that did not redraw them.
const PROBE = `(() => {
  const st = window.__st, c = st.renderer.domElement, w = c.width, h = c.height;
  const sm = st.renderer.shadowMap, pass = sm.render; window.__redrew = 0;
  sm.render = function (lights, scene, camera) { if (sm.needsUpdate && lights.length) window.__redrew++; return pass.call(this, lights, scene, camera); };
  const mk = () => { const x = document.createElement('canvas'); x.width = w; x.height = h; return x.getContext('2d', { willReadFrequently: true }); };
  const gA = mk(), gB = mk();
  window.__A = null;
  st.rendered.add((cv) => { gA.drawImage(cv, 0, 0); window.__A = gA.getImageData(0, 0, w, h); });
  const diff = (a, b) => { let n = 0; for (let i = 0; i < a.length; i += 4) if (Math.max(Math.abs(a[i] - b[i]), Math.abs(a[i + 1] - b[i + 1]), Math.abs(a[i + 2] - b[i + 2])) > 24) n++; return n; };
  window.__cmp = (keep) => {
    const A = window.__A; if (!A) return null; window.__A = null;
    const redrew = window.__redrew > 0;
    st.renderer.shadowMap.needsUpdate = false; st.pipe.render(st.scene, st.camera, st.laptop.texture, st.t, st.lastLid);
    gB.drawImage(c, 0, 0); const C = gB.getImageData(0, 0, w, h);
    const B = st.capture((cv) => { gB.drawImage(cv, 0, 0); return gB.getImageData(0, 0, w, h); });
    const r = { n: diff(A.data, B.data), nc: diff(A.data, C.data), redrew };
    window.__redrew = 0;
    if (keep && r.n) { gA.putImageData(A, 0, 0); r.a = gA.canvas.toDataURL('image/png'); gB.putImageData(r.nc ? C : B, 0, 0); r.b = gB.canvas.toDataURL('image/png'); }
    return r;
  };
})()`;
if (PARTS.includes('shadows')) {
  const ids = process.env.SCENES ? process.env.SCENES.split(',') : ALL, SECS = Number(process.env.SECS || 6), DT = 1 / 15;
  for (const id of ids) {
    const { ctx, page, errors } = await open(`/?scene=${id}`, { settings: { clock: '23:30' } });
    await page.waitForSelector('#wake', { timeout: 180000 });
    await page.waitForFunction('window.home && window.home.view && window.home.view.stage', null, { timeout: 180000 });
    await page.evaluate(`(() => { window.__f = 0; window.home.view.stage.samplers.add(() => window.__f++); })()`);
    await page.waitForFunction('window.__f > 8', null, { timeout: 180000 });
    // the room leaned back, the eyes open, the menu out of the way; then stepped by hand
    await page.evaluate(`(() => { const h = window.home, st = window.__st = h.view.stage; h.el.style.display = 'none'; st.rig.stopPath(); st.setEyes(0, 0.01); st.rig.jump('back'); st.setManual(true); for (let k = 0; k < 12; k++) st.step(1 / 30); })()`);
    await page.evaluate(PROBE);
    const names = await page.evaluate<string[]>(`(() => { const s = window.__st.skin; return [...new Set([...Object.keys(s.events || {}), ...(s.idle || []).map(g => g.name), ...(s.arrival ? [s.arrival.name] : [])])]; })()`);
    let frames = 0, stale = 0, kept = false, unsteady = 0, keptU = false, changeFrames = 0;
    const run = async (label: string, steps: number, before = '') => {
      for (let k = 0; k < steps; k++) {
        const r = await page.evaluate<{ n: number; nc: number; redrew: boolean; a?: string; b?: string } | null>(`(() => { ${k === 0 ? before : ''} window.__redrew = 0; window.__st.step(${DT}); return window.__cmp(${!kept || !keptU}); })()`);
        if (!r) continue; frames++;
        if (r.redrew && r.n > 30) changeFrames++; // the frame of a change, its maps redrawn: receivers catch up next frame
        else if (r.nc > 30) { // the same frame drawn twice differs: not a shadow question (shown for a look, not a failure)
          unsteady++;
          if (r.a && r.b && !keptU) { keptU = true; console.log(`  ! ${id} ${label}, frame ${k}: drawn twice as it is, it differs in ${r.nc} px → ${save(`render-unsteady-${id}-1.png`, r.a)}, ${save(`render-unsteady-${id}-2.png`, r.b)}`); }
        } else if (r.n > 30) {
          stale++;
          if (r.a && r.b && !kept) { kept = true; fail(`${id} ${label}, frame ${k}: ${r.n} px of stale shadow → ${save(`render-shadow-${id}-A.png`, r.a)} (as drawn), ${save(`render-shadow-${id}-B.png`, r.b)} (maps forced)`); }
          else fail(`${id} ${label}, frame ${k}: ${r.n} px of stale shadow`);
        }
      }
    };
    if (process.env.GAGS !== '0') for (const nm of names) await run(`event ${nm}`, Math.round(SECS / DT), `window.__st.event(${JSON.stringify(nm)});`);
    if (process.env.GAGS !== '0') for (const at of ['06:10', '09:00', '12:00', '12:01', '15:45', '18:30', '21:00']) await run(`clock ${at}`, 3, `import('/src/settings.ts').then(m => m.setSetting('clock', '${at}'));`);
    // each shadow light moved in a frame left out behind an open panel (the room drawn every other frame), then held:
    // the next drawn frame must redraw the maps (counted at three's shadow pass), and a few drawn frames later, with
    // nothing forced in between, the room must look as it does with the maps forced (no shadow stuck where it was)
    const lit = await page.evaluate<Array<{ light: string; drew: number; n: number }>>(`(() => {
      const st = window.__st;
      st.panelOpen = () => true; st.throttled = true;
      const lights = []; st.scene.traverseVisible(o => { if (o.isLight && o.castShadow) lights.push(o); });
      const out = [];
      for (const l of lights) {
        if ((st.drawN & 1) === 0) { st.step(1 / 15); window.__A = null; }   // the next frame is left out
        l.position.x += 0.3; st.step(1 / 15);                                // moved in it
        window.__redrew = 0; st.step(1 / 15); const redrew = window.__redrew; // the next drawn frame
        for (let k = 0; k < 6; k++) st.step(1 / 15);                         // three more drawn frames
        const r = window.__cmp(false);
        out.push({ light: l.type + (l.name ? ' ' + l.name : ''), drew: redrew, n: r ? (r.nc > 30 ? 0 : r.n) : -1 });
        l.position.x -= 0.3; st.step(1 / 15); st.step(1 / 15); window.__cmp(false);
      }
      st.panelOpen = null; st.throttled = false; return out; })()`);
    for (const x of lit) if (x.drew < 1 || x.n !== 0) fail(`${id}: a ${x.light} moved in a frame left out behind an open panel: the next drawn frame ${x.drew < 1 ? 'did not redraw the shadow maps' : 'redrew them'}${x.n > 0 ? `, and three drawn frames later the room still differs in ${x.n} px from the maps forced (a stuck shadow)` : ''}`);
    console.log(`shadows ${id}: ${frames} frames through ${names.length} events and gags and the clock, ${stale} stale${changeFrames ? `, ${changeFrames} differing only on the frame of a change that redrew the maps` : ''}${unsteady ? `, ${unsteady} not the same when drawn twice (left out)` : ''}; ${lit.length} lights moved behind a panel${errors.length ? `; errors: ${errors.slice(0, 3).join(' | ')}` : ''}`);
    if (errors.length) failed = true;
    await ctx.close();
  }
}

// ---------------------------------------------------------------- laptop
if (PARTS.includes('laptop')) {
  for (const what of ['demo', 'zen']) {
    // the room's clock pinned: the laptop's menu bar shows the wall clock's minute, which could turn between the
    // recorder's frame and the reference's paint (the recorder shows it on its next frame; the check would call it missed)
    const { ctx, page, errors } = await open(what === 'demo' ? '/?demo' : '/', { width: 1280, height: 800, settings: { persona: 'grumpy', blinking: true, clock: '13:30' } });
    if (what === 'demo') {
      await page.waitForSelector('#start-go', { timeout: 180000 }); await page.click('#start-go');
      await page.waitForFunction('window.player?.playing && !document.body.classList.contains("in-menu")', null, { timeout: 180000 });
    } else {
      await page.waitForSelector('#wake', { timeout: 180000 }); await page.keyboard.press('Enter');
      await page.waitForSelector('#home-inner .menu .item', { timeout: 60000 }); await page.click('#home-zen');
      await page.waitForFunction('document.body.classList.contains("mode-zen") && window.player?.playing', null, { timeout: 180000 });
    }
    // the room isn't drawn (the laptop alone is under test). A reference canvas is painted directly on every frame. A
    // missed update: the recorder left a frame out (its commands the same as the last frame's) while the picture painted
    // directly did change. The reference is compared only with itself (one canvas, one rasteriser: exact).
    await page.evaluate(`(() => { const P = window.player, S = P.stage, L = S.laptop; S.pipe.render = () => {}; S.setManual(true); window.__L = L;
      const ref = document.createElement('canvas'); ref.width = L.canvas.width; ref.height = L.canvas.height;
      const rg = ref.getContext('2d', { willReadFrequently: true }); let prev = null;
      window.__step = () => {
        const skipped0 = L.rec.skipped; S.step(1 / 30);
        const k = L.g; L.g = rg; try { L.paint(); } finally { L.g = k; }
        const now = rg.getImageData(0, 0, ref.width, ref.height).data, left = L.rec.skipped > skipped0;
        let n = 0; if (left && prev) for (let i = 0; i < now.length; i += 4) if (now[i] !== prev[i] || now[i + 1] !== prev[i + 1] || now[i + 2] !== prev[i + 2]) n++;
        prev = now;
        return n ? { n, a: L.canvas.toDataURL('image/png'), b: ref.toDataURL('image/png') } : { n: 0, left };
      };
    })()`);
    let checks = 0, missed = 0, left = 0;
    const steps = async (label: string, n: number, start = '') => {
      if (start) await page.evaluate(start);
      for (let i = 0; i < n; i++) {
        const r = await page.evaluate<{ n: number; left?: boolean; a?: string; b?: string }>('window.__step()');
        checks++; if (r.left) left++;
        if (r.n) { missed++; if (missed === 1 && r.a && r.b) fail(`laptop ${label}, frame ${i}: the recorder kept the last picture but the screen changed in ${r.n} px → ${save('render-laptop-kept.png', r.a)} (as shown), ${save('render-laptop-direct.png', r.b)} (painted directly)`); }
      }
    };
    if (what === 'demo') {
      const secs = Math.min(Number(process.env.DEMO_SECS || 1e9), await page.evaluate<number>('window.player.duration'));
      await page.evaluate('window.player.seek(0); window.player.play();');
      await steps('the demo', Math.round(secs * 30));
    } else {
      await page.evaluate('window.player.pause()');
      for (const kind of ['snake', 'bricks', 'mines', 'feed', 'typing', 'order']) {
        const len = await page.evaluate<number>(`(() => { const r = window.player.pastimes.run('${kind}', 1); window.__L.startPastime(r); return r.length; })()`);
        await steps(`Zen ${kind}`, Math.round(Math.min(len + 2, Number(process.env.PASTIME_SECS || 1e9)) * 30));
      }
      // the menu's laptop: locking, the lock screen and its clock, the screen saver; then a scene's other colours
      await steps('the lock screen and its saver', 30 * 60, `(() => { const L = window.__L; L.lock.lock(L.now(), { saver: true }); })()`);
      await steps('another theme', 30, `window.__L.setTheme({ bg0: '#000000', bg1: '#ff0000', hill: '#00ff00' })`);
    }
    console.log(`laptop ${what}: ${checks} frames, ${left} of them left undrawn by the recorder (the picture unchanged), ${missed} missed updates${errors.length ? `; errors: ${errors.slice(0, 3).join(' | ')}` : ''}`);
    if (errors.length) failed = true;
    await ctx.close();
  }
}

// ---------------------------------------------------------------- export
if (PARTS.includes('export')) {
  const SECS = Number(process.env.EXPORT_SECS || 14);
  const { ctx, page, errors } = await open('/?demo', { width: 1280, height: 800, settings: { persona: 'grumpy', subtitles: true } });
  await page.waitForSelector('#start-go', { timeout: 180000 }); await page.click('#start-go');
  await page.waitForFunction('window.player?.playing && !document.body.classList.contains("in-menu")', null, { timeout: 180000 });
  // the export as the episode's menu runs it: its dialog open over the room; the demo's first SECS seconds
  const r = await page.evaluate<{ type: string; b64: string; drawn: number; wall: number }>(`(async () => {
    const m = await import('/src/export.ts'), view = window.view, P = view.player, st = view.stage;
    Object.defineProperty(P, 'duration', { get: () => ${SECS}, configurable: true });
    const type = await m.chooseRecording();
    const d = document.createElement('dialog'); d.innerHTML = '<p>Saving…</p>'; document.body.appendChild(d); d.showModal();
    let drawn = 0; const count = () => { drawn++; }; st.rendered.add(count);
    const t0 = performance.now(), res = await m.exportVideo(view, { type, portrait: false, captions: true, onProgress: () => {} }).done;
    st.rendered.delete(count); d.close();
    const b64 = await new Promise((ok) => { const fr = new FileReader(); fr.onload = () => ok(String(fr.result).split(',')[1]); fr.readAsDataURL(res.blob); });
    return { type: res.type, b64, drawn, wall: (performance.now() - t0) / 1000 }; })()`);
  const file = join(OUT, `render-export.${r.type.includes('mp4') ? 'mp4' : 'webm'}`);
  writeFileSync(file, Buffer.from(r.b64, 'base64'));
  const pic = execFileSync('ffprobe', ['-v', 'error', '-select_streams', 'v', '-show_entries', 'stream=codec_name,width,height', '-of', 'csv=p=0', file]).toString().trim();
  const W = 160, H = 90, raw = execFileSync('ffmpeg', ['-v', 'error', '-i', file, '-vf', `fps=4,scale=${W}:${H}`, '-f', 'rawvideo', '-pix_fmt', 'gray', '-'], { maxBuffer: 1 << 28 });
  // the longest run of samples that are all the same picture: a freeze, unless frames come that slowly anyway
  const n = raw.length / (W * H); let black = 0, run = 0, longest = 0;
  for (let f = 0; f < n; f++) { let s = 0, d = 0; for (let i = 0; i < W * H; i++) { const v = raw[f * W * H + i]!; s += v; if (f) d += Math.abs(v - raw[(f - 1) * W * H + i]!); } if (s / (W * H) < 6) black++; run = f && d === 0 ? run + 1 : 0; longest = Math.max(longest, run); }
  const fps = r.drawn / r.wall, still = longest / 4;
  console.log(`export: ${r.type} (${pic || 'no picture track'}), ${n} frames sampled at 4/s: ${black} black, the longest unchanged stretch ${still} s; the room drawn ${fps.toFixed(1)} times a second while recording, ${SECS} s → ${file}${errors.length ? `; errors: ${errors.slice(0, 3).join(' | ')}` : ''}`);
  if (!pic) fail('export: the file has no picture');
  if (black) fail(`export: ${black} black frames`);
  if (still > Math.max(1, 3 / fps)) fail(`export: the picture stood still for ${still} s`);
  const loop = await page.evaluate<number>('new Promise(r => { let n = 0; const t = performance.now(); const f = () => (++n < 30 ? requestAnimationFrame(f) : r(n / ((performance.now() - t) / 1000))); requestAnimationFrame(f); })');
  if (fps < Math.min(24, loop * 0.8)) fail(`export: the room was drawn ${fps.toFixed(1)} times a second while the page ran at ${loop.toFixed(1)}: frames left out of the video`);
  if (errors.length) failed = true;
  await ctx.close();
}

// ---------------------------------------------------------------- blocks
// A room's first load must not freeze the page on the graphics driver: the stage compiles a room's programs ahead a step
// at a time and asks about each only once the driver has finished it (compile-steps.ts). Each cold page (a room, woken
// at load, the menu warming the next rooms) and each switch to a room not built yet is watched: every main-thread wait
// on a program (getProgramParameter) over 2 s fails it (the page asked about an unfinished program and froze for
// seconds), and so do more than a few of a room's programs made in a frame instead of ahead (a handful are
// left: variants a gag or the clock makes later, by switching lights). The long tasks (> 50 ms) are
// listed with their longest (they depend on the machine: a software GPU makes them several times longer).
if (PARTS.includes('blocks')) {
  const ids = process.env.SCENES ? process.env.SCENES.split(',') : ALL, WAIT = Number(process.env.BLOCK_SECS || 20) * 1000;
  const watch = (s: string) => { try { localStorage.setItem('agent-pov-setup-seen-v1', '1'); localStorage.setItem('agent-pov-settings-v1', s); } catch { /* */ }
    const w = window as unknown as { __waits: number[]; __long: number[] };
    w.__waits = []; w.__long = [];
    const P = WebGL2RenderingContext.prototype, orig = P.getProgramParameter;
    P.getProgramParameter = function (this: WebGL2RenderingContext, p: WebGLProgram, n: number) { const t = performance.now(), r = orig.call(this, p, n), ms = performance.now() - t; if (ms > 50) w.__waits.push(Math.round(ms)); return r; };
    try { new PerformanceObserver((l) => { for (const e of l.getEntries()) w.__long.push(Math.round(e.duration)); }).observe({ type: 'longtask', buffered: true }); } catch { /* */ } };
  const misses = `(() => { const st = window.home.view.stage; return (st.renderer.info.programs || []).filter(p => st.framed.has(p)).length; })()`;
  const verdict = (label: string, r: { waits: number[]; long: number[]; missed: number }) => {
    const worst = Math.max(0, ...r.waits), longest = Math.max(0, ...r.long);
    console.log(`blocks ${label}: longest task ${longest} ms (${r.long.length} over 50 ms); program waits over 50 ms ${r.waits.length}, the longest ${worst} ms; programs made in a frame ${r.missed}`);
    // a query on a finished program still waits for the frames queued before it (tens to hundreds of ms on a software
    // GPU): only a wait of seconds is the page asking about a program the driver is still compiling
    if (worst > 2000) fail(`blocks ${label}: the page waited ${worst} ms on an unfinished program`);
    if (r.missed > 6) fail(`blocks ${label}: ${r.missed} programs were made in a frame instead of ahead`);
  };
  for (const id of ids) {
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, deviceScaleFactor: 1 });
    await ctx.routeWebSocket?.(/.*/, () => {});
    const page = await ctx.newPage();
    await page.addInitScript(watch, JSON.stringify({ clock: '23:30' }));
    await page.goto(`${BASE}/?scene=${id}&fastShaders`);
    await page.waitForSelector('#wake', { timeout: 180000 }); await page.keyboard.press('Enter');
    await page.waitForTimeout(WAIT);
    // the next rooms the menu warms are compiling now and then: their programs count once their compile is done
    await page.waitForFunction('window.home.switcher.warm.size >= 2', null, { timeout: 300000 }).catch(() => {});
    verdict(`cold ${id}`, { ...(await page.evaluate<{ waits: number[]; long: number[] }>('({ waits: window.__waits, long: window.__long })')), missed: await page.evaluate<number>(misses) });
    await ctx.close();
  }
}

// ---------------------------------------------------------------- sizes
if (PARTS.includes('sizes')) {
  const SIZE = `(() => { const st = window.home.view.stage, c = st.renderer.domElement, fr = document.getElementById('frame');
    const pr = st.renderer.getPixelRatio(), snap = st.pipe.pixelSnap?.() || 0, w = st.host.clientWidth, h = st.host.clientHeight;
    const phone = matchMedia('(max-width: 640px), (max-aspect-ratio: 4/5)').matches, fw = parseFloat(fr.style.width), fh = parseFloat(fr.style.height);
    const buf = c.width === Math.floor(w * pr) && c.height === Math.floor(h * pr), aspect = Math.abs(st.camera.aspect - w / h) < 0.01;
    const snapOk = phone || !(snap >= 1) || document.body.dataset.fit !== 'fill' || (Math.round(fw) % snap === 0 && Math.round(fh) % snap === 0);
    return { text: st.skin.id + ' box ' + w + '×' + h + ' buffer ' + c.width + '×' + c.height + ' ×' + pr + (snap ? ' snap ' + snap : ''), buf, aspect, snapOk }; })()`;
  const frames = (page: Page, n = 6) => page.evaluate(`new Promise(r => { let k = 0; const f = () => (++k >= ${n} ? r() : requestAnimationFrame(f)); requestAnimationFrame(f); })`);
  const check = async (page: Page, what: string) => {
    await frames(page);
    const s = await page.evaluate<{ text: string; buf: boolean; aspect: boolean; snapOk: boolean }>(SIZE);
    const bad = [!s.buf && 'the drawing buffer is not the box × the ratio', !s.aspect && "the camera's shape is not the box's", !s.snapOk && 'not whole art pixels'].filter(Boolean);
    if (bad.length) fail(`sizes ${what}: ${s.text}: ${bad.join(', ')}`); else console.log(`sizes ${what}: ${s.text}`);
  };
  for (const [name, view] of [['desk', { width: 1280, height: 800 }], ['phone', { width: 390, height: 844, mobile: true, dpr: 3 }]] as const) {
    const { ctx, page, errors } = await open('/?scene=nightshift', { ...view, settings: {} });
    await page.waitForSelector('#wake', { timeout: 180000 }); await page.keyboard.press('Enter');
    await page.waitForSelector('#home-inner .menu .item', { timeout: 120000 });
    await check(page, `${name} start`);
    // a room shown again after it was dropped from the warm ones (and freed) is built afresh: it must look whole (its
    // brightness as at its first showing; a still of each kept for a look) and raise no error
    const LUM = `window.home.view.stage.capture(c => { const g = document.createElement('canvas').getContext('2d', { willReadFrequently: true }); g.canvas.width = 64; g.canvas.height = 40; g.drawImage(c, 0, 0, 64, 40); const d = g.getImageData(0, 0, 64, 40).data; let s = 0; for (let i = 0; i < d.length; i += 4) s += d[i] + d[i + 1] + d[i + 2]; return s / (d.length / 4) / 3; })`;
    const first: Record<string, number> = { nightshift: await page.evaluate<number>(LUM) };
    for (const id of ['orbital', 'closet', 'coworking', 'afterhours', 'nightshift', 'orbital']) {
      const warm = await page.evaluate<boolean>(`window.home.switcher.warm.has('${id}')`);
      await page.evaluate(`window.home.switcher.to('${id}')`); await check(page, `${name} switch to ${id}`);
      const lum = await page.evaluate<number>(LUM);
      if (first[id] === undefined) first[id] = lum;
      else {
        const off = Math.abs(lum - first[id]!) / Math.max(1, first[id]!);
        const still = save(`render-again-${name}-${id}.png`, await page.evaluate<string>(`window.home.view.stage.capture(c => c.toDataURL('image/png'))`));
        if (off > 0.2) fail(`sizes ${name}: ${id} shown again (${warm ? 'warm' : 'rebuilt after it was freed'}) is ${Math.round(off * 100)} % off its first brightness → ${still}`);
        else console.log(`sizes ${name}: ${id} shown again (${warm ? 'warm' : 'rebuilt after it was freed'}): brightness ${lum.toFixed(1)} (first ${first[id]!.toFixed(1)}) → ${still}`);
      }
    }
    if (name === 'desk') {
      await page.setViewportSize({ width: 1000, height: 700 }); await check(page, 'desk window 1000×700');
      await page.evaluate(`window.home.switcher.to('orbital')`); await check(page, 'desk 1000×700, switch to orbital');
      await page.evaluate('document.documentElement.requestFullscreen()').catch(() => {}); await page.waitForTimeout(800); await check(page, 'desk full screen');
      await page.evaluate(`window.home.switcher.to('nightshift')`); await check(page, 'desk full screen, switch to nightshift');
      await page.evaluate('document.exitFullscreen()').catch(() => {}); await page.waitForTimeout(800); await check(page, 'desk full screen left');
    } else {
      await page.setViewportSize({ width: 844, height: 390 }); await check(page, 'phone on its side');
      await page.evaluate(`window.home.switcher.to('closet')`); await check(page, 'phone on its side, switch to closet');
      await page.setViewportSize({ width: 390, height: 844 }); await check(page, 'phone upright again');
    }
    if (errors.length) { failed = true; console.log(`  errors: ${errors.slice(0, 3).join(' | ')}`); }
    await ctx.close();
  }
}

await browser.close();
console.log(failed ? 'render check: FAILED' : 'render check: all as drawn before the savings');
process.exit(failed ? 1 : 0);
