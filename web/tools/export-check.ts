// Save as a video, for real, as a viewer does it: the demo's ⋯ → Save as a video → a shape → Record, in headless
// Chromium. For each personality and shape: the dialog's progress and time left while it records, then the file it
// saves (the download): a picture track of that shape and a sound track, as long as it recorded and recorded in real
// time (the file runs as long as the stretch it recorded: the recorder keeps the wall clock), the room moving all
// through, and stills at caption moments (the room, the laptop, the burned-in caption) to look at; afterwards the
// replay is back where the viewer was. Then Cancel part-way: the dialog goes, nothing is saved, and the replay is back
// where the viewer was, paused, in the page's own shape.
// Each export records the demo's first SECS seconds (the replay's length is cut short for the check).
//
//   node tools/export-check.ts <out-dir>
//   BASE, PLAYWRIGHT_CORE / CHROMIUM as for tools/smoke.ts     SECS (default 20)
//   PERSONAS grumpy,happy     SHAPES landscape,portrait (portrait on a phone-sized page, landscape on a desktop one)
//   WEBM=1    as a browser without MP4 recording, on a server without ffmpeg: the WebM path (its length written in by
//             the page, webm-duration.ts): the file must have a length, and a seek to its middle must land there (ffmpeg,
//             and a <video> in the page)   BEFORE_WEBM=<file>: a WebM saved without it, for comparison
//   ffmpeg and ffprobe on the PATH
import { mkdirSync, writeFileSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { execFileSync, spawnSync } from 'node:child_process';
import { chromium } from './browser.ts';

type Download = { saveAs(p: string): Promise<void>; suggestedFilename(): string };
type Page = {
  goto(u: string): Promise<unknown>; click(s: string): Promise<void>; check(s: string): Promise<void>;
  waitForSelector(s: string, o?: object): Promise<unknown>; waitForFunction(f: string, a?: unknown, o?: object): Promise<unknown>;
  waitForTimeout(ms: number): Promise<void>; evaluate<T>(f: string): Promise<T>; waitForEvent(e: 'download', o?: object): Promise<Download>;
  screenshot(o: { path: string }): Promise<unknown>; addInitScript(f: (a: string) => void, a: string): Promise<void>; on(ev: string, f: (x: { message?: string }) => void): void;
};
type Ctx = { routeWebSocket?(re: RegExp, fn: () => void): Promise<void>; newPage(): Promise<Page>; close(): Promise<void> };
const pw = await import(process.env.PLAYWRIGHT_CORE || 'playwright-core') as { chromium: { launch(o: object): Promise<{ newContext(o: object): Promise<Ctx>; close(): Promise<void> }> } };
const BASE = process.env.BASE || 'http://127.0.0.1:4311';
const OUT = resolve(process.argv[2] || 'export-check'); mkdirSync(OUT, { recursive: true });
const SECS = Number(process.env.SECS || 20);
const PERSONAS = (process.env.PERSONAS || 'grumpy,happy').split(','), SHAPES = (process.env.SHAPES || 'landscape,portrait').split(',');
const browser = await pw.chromium.launch({ executablePath: chromium(), args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--autoplay-policy=no-user-gesture-required'] });
let failed = false;
const fail = (msg: string) => { failed = true; console.log(`  ✖ ${msg}`); };
const report: Record<string, unknown> = {};

/** The demo for a personality, playing, on a desktop or a phone-sized page; its captions logged on the player's clock. */
async function demo(persona: string, phone: boolean) {
  // a phone draws at its pixel ratio: 2 here, so a portrait video (720 wide) has its own pixels to show
  const ctx = await browser.newContext({ viewport: phone ? { width: 390, height: 844 } : { width: 1280, height: 800 }, deviceScaleFactor: phone ? 2 : 1, acceptDownloads: true, ...(phone ? { isMobile: true, hasTouch: true } : {}) });
  await ctx.routeWebSocket?.(/.*/, () => {}); // the dev server's reload socket: never reload mid-run
  const page = await ctx.newPage();
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message ?? String(e)));
  await page.addInitScript((s: string) => { try { localStorage.setItem('agent-pov-setup-seen-v1', '1'); localStorage.setItem('agent-pov-settings-v1', s); } catch { /* */ } }, JSON.stringify({ persona, subtitles: true, layers: 'voice' }));
  if (process.env.WEBM === '1') {
    await page.addInitScript(() => { const can = MediaRecorder.isTypeSupported.bind(MediaRecorder); MediaRecorder.isTypeSupported = (t: string) => !/^video\/mp4/.test(t) && can(t); }, '');
    await (page as unknown as { route(u: string, f: (r: { request(): { method(): string }; fulfill(o: object): Promise<void>; fallback(): Promise<void> }) => Promise<void>): Promise<void> }).route('**/api/convert', (r) => (r.request().method() === 'GET' ? r.fulfill({ json: { ffmpeg: false } }) : r.fallback()));
  }
  await page.goto(`${BASE}/?demo`);
  await page.waitForSelector('#start-go', { timeout: 180000 }); await page.click('#start-go');
  await page.waitForFunction('window.player?.playing && !document.body.classList.contains("in-menu")', null, { timeout: 180000 });
  await page.evaluate(`(() => { const P = window.player, ui = P.ui, sub = ui.subtitle.bind(ui); window.__caps = [];
    ui.subtitle = (text, tag, o) => { window.__caps.push([+P.t.toFixed(2), String(text || '')]); return sub(text, tag, o); }; })()`);
  return { ctx, page, errors };
}
/** The ⋯ menu → Save as a video, the shape chosen, Record enabled (it checks what the browser records first). */
async function openSave(page: Page, portrait: boolean, shot?: string) {
  // the check records the demo's first SECS seconds: the replay's length, as the dialog and the export read it
  await page.evaluate(`Object.defineProperty(window.player, 'duration', { get: () => ${SECS}, configurable: true })`);
  const shown = await page.evaluate<boolean>('(() => { const b = document.getElementById("episode-btn"); return !!b && !b.hidden && b.offsetParent !== null; })()');
  if (!shown) fail('the bar shows no ⋯ on the demo');
  await page.click('#episode-btn');
  await page.waitForSelector('#episode-pop [data-act=export]', { state: 'visible', timeout: 10000 });
  if (shot) await page.screenshot({ path: shot });
  await page.click('#episode-pop [data-act=export]');
  await page.waitForSelector('#save-video', { state: 'visible', timeout: 10000 });
  await page.check(`#save-video input[name=sv-shape][value=${portrait ? 'portrait' : 'landscape'}]`);
  await page.waitForSelector('#save-video [data-act=go]:not([disabled])', { timeout: 60000 });
  return page.evaluate<string>('document.getElementById("sv-format").textContent');
}
/** Where the viewer is as Record is pressed (on a slow page a playing replay moves on while the click is handled). */
const MARK = `document.querySelector('#save-video [data-act=go]').addEventListener('click', () => { window.__from = window.player.t; }, { capture: true, once: true })`;
/** A video file in a <video> in the page: the length it reads, and where a seek to `to` seconds goes. */
async function playIn(page: Page, file: string, to: number): Promise<{ duration: number; at: number }> {
  const b64 = readFileSync(file).toString('base64');
  return page.evaluate(`(async () => { const v = document.createElement('video'); v.muted = true; v.preload = 'auto'; v.src = 'data:video/webm;base64,${b64}';
    await new Promise((ok, no) => { v.onloadedmetadata = ok; v.onerror = () => no(new Error('the video did not load')); });
    const duration = v.duration; v.currentTime = ${to}; await new Promise(ok => { v.onseeked = ok; setTimeout(ok, 8000); });
    return { duration: Number.isFinite(duration) ? duration : -1, at: v.currentTime }; })()`);
}
const probe = (file: string, what: string) => execFileSync('ffprobe', ['-v', 'error', ...what.split(' '), '-of', 'csv=p=0', file]).toString().trim();

for (const persona of PERSONAS) for (const shape of SHAPES) {
  const portrait = shape === 'portrait', key = `${persona}-${shape}`;
  console.log(`\n${key}:`);
  const { ctx, page, errors } = await demo(persona, portrait);
  // the viewer paused a few seconds in: a fixed place to come back to (a slow page could otherwise play past the
  // cut-short length before Record is pressed)
  await page.evaluate('(() => { const P = window.player; P.seek(3); P.pause(); })()');
  const format = await openSave(page, portrait, join(OUT, `${key}-menu.png`));
  // Record: the progress and the time left, sampled each second, until the file is saved
  // how fast this machine draws the room on its own (software GL is slow), and then while it records: the video can
  // only hold the frames the page draws, so its stills are judged by that rate
  const pageFps = await page.evaluate<number>('new Promise(r => { let n = 0; const t = performance.now(); const f = () => (performance.now() - t < 2000 ? (n++, requestAnimationFrame(f)) : r(n / ((performance.now() - t) / 1000))); requestAnimationFrame(f); })');
  await page.evaluate('(() => { window.__drawn = 0; window.player.stage.rendered.add(() => { window.__drawn++; }); })()');
  const download = page.waitForEvent('download', { timeout: (SECS + 120) * 1000 });
  await page.evaluate(MARK);
  const t0 = Date.now();
  await page.click('#save-video [data-act=go]');
  const from = await page.evaluate<number>('window.__from');
  const samples: Array<{ wall: number; t: number; bar: number; left: string }> = [];
  let shot = false;
  for (;;) {
    const s = await page.evaluate<{ t: number; bar: number; left: string; open: boolean }>('({ t: window.player.t, bar: document.getElementById("sv-bar")?.value ?? -1, left: document.getElementById("sv-left")?.textContent ?? "", open: !!document.getElementById("save-video") })');
    samples.push({ wall: (Date.now() - t0) / 1000, t: +s.t.toFixed(2), bar: +s.bar.toFixed(3), left: s.left });
    if (!shot && s.t > SECS / 2) { await page.screenshot({ path: join(OUT, `${key}-recording.png`) }); shot = true; }
    if (/Saved|failed|Nothing/.test(s.left) || !s.open || (Date.now() - t0) / 1000 > SECS + 120) break;
    await page.waitForTimeout(1000);
  }
  const dl = await download.catch(() => null);
  await page.waitForTimeout(500);
  const back = await page.evaluate<{ t: number; playing: boolean; menu: boolean }>('({ t: window.player.t, playing: window.player.playing, menu: document.body.classList.contains("in-menu") })');
  if (back.menu) fail('the export\'s end left the replay for the menu');
  if (back.playing || Math.abs(back.t - from) > 0.5) fail(`after saving, the replay is ${back.playing ? 'playing' : 'paused'} at ${back.t.toFixed(1)} s, not where the viewer was (${from.toFixed(1)} s)`);
  const wall = (Date.now() - t0) / 1000;
  const after = await page.evaluate<{ left: string; close: string; caps: Array<[number, string]>; drawn: number }>('({ left: document.getElementById("sv-left")?.textContent ?? "", close: document.querySelector("#save-video [data-act=cancel]")?.textContent ?? "", caps: window.__caps, drawn: window.__drawn })');
  const drawnFps = after.drawn / wall;
  // the dialog: the bar fills, the time left counts down, then "Saved." and Close
  const rec = samples.filter(s => /Recording/.test(s.left)), lefts = rec.map(s => { const m = s.left.match(/(\d+):(\d\d) left/); return m ? Number(m[1]) * 60 + Number(m[2]) : NaN; });
  const barUp = rec.every((s, i) => !i || s.bar >= rec[i - 1]!.bar), leftDown = lefts.every((x, i) => !i || x <= lefts[i - 1]!);
  console.log(`  dialog: "${format}" · ${rec.length} samples while recording, bar ${rec[0]?.bar ?? '-'} → ${rec.at(-1)?.bar ?? '-'}, left ${rec[0]?.left ?? '-'} → ${rec.at(-1)?.left ?? '-'} · then "${after.left}" [${after.close}]`);
  if (rec.length < 3) fail('hardly any progress shown while recording');
  if (!barUp) fail('the progress bar went back');
  if (!leftDown) fail('the time left went up');
  if (!/Saved/.test(after.left) || after.close !== 'Close') fail(`the dialog didn't end in "Saved." with Close ("${after.left}", "${after.close}")`);
  // the player's clock against the wall while recording: real time
  const a = rec[0], b = rec.at(-1);
  const pace = a && b && b.wall > a.wall ? (b.t - a.t) / (b.wall - a.wall) : NaN;
  if (!dl) { fail('no file was saved'); await ctx.close(); continue; }
  const name = dl.suggestedFilename(), file = join(OUT, `${key}${name.slice(name.lastIndexOf('.'))}`);
  await dl.saveAs(file);
  // the file: its picture and sound, its length, the room moving (frames sampled at 4 a second, the longest unchanged run)
  const video = probe(file, '-select_streams v -show_entries stream=codec_name,width,height'), audio = probe(file, '-select_streams a -show_entries stream=codec_name');
  // a browser's WebM carries no length of its own: then its last packet's time (the sound runs all through; a picture
  // comes as often as the page draws one)
  const last = (sel: string) => Math.max(0, ...probe(file, `${sel} -show_entries packet=pts_time`).split('\n').map(x => parseFloat(x)).filter(Number.isFinite));
  const length = Number(probe(file, '-show_entries format=duration')) || Math.max(last('-select_streams a'), last('-select_streams v'));
  const frames = probe(file, '-select_streams v -show_entries packet=pts_time').split('\n').filter(Boolean).length;
  // the room moving: every picture the file holds (as it was recorded, one per frame the page drew), each against the one
  // before; a picture repeated is a frame the room didn't move in. On a slow machine the pictures come seldom, never
  // the same twice running
  const W = portrait ? 90 : 160, H = portrait ? 160 : 90;
  const raw = execFileSync('ffmpeg', ['-v', 'error', '-i', file, '-fps_mode', 'passthrough', '-vf', `scale=${W}:${H}`, '-f', 'rawvideo', '-pix_fmt', 'gray', '-'], { maxBuffer: 1 << 28 });
  const n = raw.length / (W * H); let black = 0, same = 0;
  for (let f = 0; f < n; f++) { let s = 0, d = 0; for (let i = 0; i < W * H; i++) { const v = raw[f * W * H + i]!; s += v; if (f) d += Math.abs(v - raw[(f - 1) * W * H + i]!); } if (s / (W * H) < 6) black++; if (f && d === 0) same++; }
  const times = probe(file, '-select_streams v -show_entries packet=pts_time').split('\n').map(x => parseFloat(x)).filter(Number.isFinite).sort((x, y) => x - y);
  const gap = times.reduce((m, t, i) => (i ? Math.max(m, t - times[i - 1]!) : m), 0);
  // stills at caption moments: a second into each of the first captions the recording showed (its clock starts at 0)
  const caps = after.caps.filter(([t, text]) => text && !/^\[/.test(text) && t < SECS - 1).filter(([, text], i, all) => all.findIndex(([, x]) => x === text) === i).slice(0, 3);
  const stills = caps.map(([t, text], i) => { const p = join(OUT, `${key}-caption-${i + 1}.png`); execFileSync('ffmpeg', ['-v', 'error', '-y', '-i', file, '-ss', String(Math.min(length - 0.5, t + 0.5)), '-frames:v', '1', p]); return { t, text, still: p }; });
  console.log(`  file: ${name} → ${file}${probe(file, '-show_entries format=duration') === 'N/A' ? ' (the container gives no length: a player shows none and may not seek)' : ''}`);
  console.log(`  picture ${video || 'NONE'} · sound ${audio || 'NONE'} · ${length.toFixed(2)} s long for ${SECS} s of the demo (the whole save took ${wall.toFixed(1)} s; the player sampled at ${pace.toFixed(2)}× the wall clock, a busy page answering late) · ${frames} pictures (${(frames / length).toFixed(1)} a second; the page drew ${pageFps.toFixed(1)} a second before, ${drawnFps.toFixed(1)} while recording) · ${black} black, ${same} repeated pictures, the longest wait for a picture ${gap.toFixed(2)} s`);
  for (const s of stills) console.log(`  still at ${s.t} s "${s.text}" → ${s.still}`);
  if (!video || !video.includes(portrait ? '720,1280' : '1280,720')) fail(`the picture is not ${portrait ? '720 × 1280' : '1280 × 720'} (${video})`);
  if (!audio) fail('no sound track');
  // all of it, plus the recorder's last 0.6 s and the wait for the frame that shows the end (as long as the file's
  // longest wait for a picture, on a slow machine)
  if (length < SECS - 0.2 || length > SECS + 0.6 + gap + 0.3) fail(`the file is ${length.toFixed(2)} s long for ${SECS} s recorded`);
  if (black) fail(`${black} black pictures`);
  if (same > n * 0.1) fail(`${same} of ${n} pictures repeat the one before: the room didn't move`);
  if (!stills.length) fail('no caption showed while recording');
  if (file.endsWith('.webm')) {
    // its own length, and a seek to the middle: by ffmpeg (the first picture after it) and by a <video> in the page
    const own = Number(probe(file, '-show_entries format=duration')), mid = +(length / 2).toFixed(2);
    const seekTo = spawnSync('ffmpeg', ['-hide_banner', '-ss', String(mid), '-copyts', '-i', file, '-frames:v', '1', '-vf', 'showinfo', '-f', 'null', '-'], { encoding: 'utf8' }).stderr.match(/pts_time:([\d.]+)/);
    const landed = seekTo ? Number(seekTo[1]) : NaN, inPage = await playIn(page, file, mid);
    console.log(`  WebM: its own length ${Number.isFinite(own) ? own.toFixed(2) + ' s' : 'NONE'}; ffmpeg's seek to ${mid} s lands on a picture at ${landed.toFixed(2)} s; a <video> reads ${inPage.duration.toFixed(2)} s and seeks to ${inPage.at.toFixed(2)} s`);
    if (!Number.isFinite(own) || Math.abs(own - length) > 0.5) fail(`the WebM's own length is ${own} s, not ~${length.toFixed(2)} s`);
    if (!(landed >= mid - 0.1 && landed <= mid + gap + 0.2)) fail(`a seek to ${mid} s landed at ${landed} s`);
    if (!Number.isFinite(inPage.duration) || Math.abs(inPage.duration - own) > 0.5 || Math.abs(inPage.at - mid) > 0.5) fail(`in a <video>: length ${inPage.duration}, a seek to ${mid} s went to ${inPage.at}`);
  }
  if (errors.length) fail(`page errors: ${errors.slice(0, 3).join(' | ')}`);
  report[key] = { format, name, video, audio, length, secs: SECS, wall, pace, frames, pageFps, drawnFps, black, same, gap, samples, stills, back };
  await ctx.close();
}

// For comparison: a WebM without its length written in (as a browser's recorder saves it)
if (process.env.BEFORE_WEBM) {
  const { ctx, page } = await demo(PERSONAS[0]!, false);
  const r = await playIn(page, process.env.BEFORE_WEBM, 5);
  console.log(`\nbefore (no length written in): a <video> reads ${r.duration < 0 ? 'no length (Infinity)' : r.duration.toFixed(2) + ' s'} and a seek to 5 s goes to ${r.at.toFixed(2)} s; its own length ${probe(process.env.BEFORE_WEBM, '-show_entries format=duration')}`);
  report.before = r;
  await ctx.close();
}

// Cancel part-way: the dialog goes, nothing is saved, the replay is back where the viewer was (paused), the stage in the page's shape
{
  const persona = PERSONAS[0]!;
  console.log(`\ncancel (${persona}, landscape):`);
  const { ctx, page, errors } = await demo(persona, false);
  await page.waitForTimeout(3000);
  await openSave(page, false);
  await page.evaluate(MARK);
  let saved = false; void page.waitForEvent('download', { timeout: 20000 }).then(() => { saved = true; }).catch(() => {});
  await page.click('#save-video [data-act=go]');
  const before = await page.evaluate<number>('window.__from');
  await page.waitForFunction('/Recording/.test(document.getElementById("sv-left")?.textContent || "")', null, { timeout: 30000 });
  await page.waitForTimeout(4000);
  const mid = await page.evaluate<{ t: number; left: string }>('({ t: window.player.t, left: document.getElementById("sv-left").textContent })');
  await page.click('#save-video [data-act=cancel]');
  await page.waitForTimeout(3000);
  const end = await page.evaluate<{ open: boolean; t: number; playing: boolean; aspect: number; area: number }>(`(() => { const c = window.player.stage.renderer.domElement.getBoundingClientRect(), a = document.getElementById('area').getBoundingClientRect();
    return { open: !!document.getElementById('save-video'), t: window.player.t, playing: window.player.playing, aspect: c.width / c.height, area: a.width / a.height }; })()`);
  await page.waitForTimeout(2000);
  console.log(`  watching at ${before.toFixed(1)} s · recording "${mid.left}" (the replay at ${mid.t.toFixed(1)} s) · Cancel → dialog ${end.open ? 'STILL OPEN' : 'gone'}, ${saved ? 'a FILE was saved' : 'nothing saved'}, the replay ${end.playing ? 'playing' : 'paused'} at ${end.t.toFixed(1)} s, the stage's shape ${end.aspect.toFixed(2)} (the page's ${end.area.toFixed(2)})`);
  if (end.open) fail('Cancel left the dialog open');
  if (saved) fail('Cancel still saved a file');
  if (Math.abs(end.aspect - end.area) > 0.05) fail("the stage kept the video's shape after Cancel");
  if (end.playing || Math.abs(end.t - before) > 1) fail(`after Cancel the replay is ${end.playing ? 'playing' : 'paused'} at ${end.t.toFixed(1)} s, not paused where the viewer was (${before.toFixed(1)} s)`);
  if (errors.length) fail(`page errors: ${errors.slice(0, 3).join(' | ')}`);
  report.cancel = { before, mid, end, saved };
  await ctx.close();
}
await browser.close();
writeFileSync(join(OUT, 'export-check.json'), JSON.stringify(report, null, 1));
console.log(failed ? '\nexport check: FAILED' : '\nexport check: ok');
process.exit(failed ? 1 : 0);
