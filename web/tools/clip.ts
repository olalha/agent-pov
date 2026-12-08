// Frame-stepped clips of the camera in the menu: the living establishing shot, the tilt down into an
// episode, and the tilt back up. The stage runs in manual mode, so every frame is an exact time slice
// however slow the machine (software GL included), and the clip plays smoothly at FPS. Interface
// transitions run on the page's own clock, so they look quicker than in use: judge the camera here.
//
//   node tools/clip.ts <scene> <out.mp4>
//   BASE      the page (default http://127.0.0.1:4311)    TOKEN   the access token (optional)
//   SIZE      the viewport, WxH (default 1280x720)        FPS     frames a second (default 30)
//   SEGMENTS  what to record, name:seconds (default menu:12,start:4,back:4); zen:N opens Zen instead of the demo
//             (full screen, as a tap on Zen takes it), back:N leaves either (Esc)
//   CLOCK     the page's time of day, HH:MM (today; default the real time): the room shows it everywhere
//   FRAMES    where the frames go (default the system's temp folder; they are kept)
//   PLAYWRIGHT_CORE / CHROMIUM   as in tools/smoke.ts
import { mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { execFileSync } from 'node:child_process';
import { chromium } from './browser.ts';

type Page = {
  on(ev: string, fn: (x: any) => void): void; goto(u: string): Promise<unknown>; click(sel: string): Promise<void>;
  waitForSelector(sel: string, o?: object): Promise<unknown>; waitForFunction(fn: string, arg?: unknown, o?: object): Promise<unknown>;
  evaluate<T>(fn: string): Promise<T>; screenshot(o: object): Promise<unknown>; keyboard: { press(k: string): Promise<void> };
  clock?: { setFixedTime(t: Date): Promise<void> };
};
const pw = await import(process.env.PLAYWRIGHT_CORE || 'playwright-core') as { chromium: { launch(o: object): Promise<{ newContext(o: object): Promise<{ newPage(): Promise<Page>; addInitScript?(fn: () => void): Promise<void>; close(): Promise<void> }>; close(): Promise<void> }> } };
const [scene = 'nightshift', outFile = 'clip.mp4'] = process.argv.slice(2);
const BASE = process.env.BASE || 'http://127.0.0.1:4311';
const [W, H] = (process.env.SIZE || '1280x720').split('x').map(Number) as [number, number];
const FPS = Number(process.env.FPS || 30);
const SEGMENTS = (process.env.SEGMENTS || 'menu:12,start:4,back:4').split(',').map(s => { const [n, d] = s.split(':'); return { name: n!, seconds: Number(d) }; });
const frames = join(process.env.FRAMES || tmpdir(), `pov-clip-${process.pid}`);
mkdirSync(frames, { recursive: true });

const browser = await pw.chromium.launch({ executablePath: chromium(), args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
const ctx = await browser.newContext({ viewport: { width: W, height: H }, deviceScaleFactor: 1 });
await ctx.addInitScript?.(() => { try { localStorage.setItem('agent-pov-setup-seen-v1', '1'); } catch { /* */ } });
const page = await ctx.newPage();
page.on('pageerror', (e: Error) => console.error('pageerror:', e.message));
if (process.env.CLOCK) { const [h, m] = process.env.CLOCK.split(':').map(Number); const d = new Date(); d.setHours(h!, m!, 0, 0); await page.clock?.setFixedTime(d); } // Date only: timers and frames keep running
await page.goto(`${BASE}/?scene=${encodeURIComponent(scene)}${process.env.TOKEN ? `&token=${encodeURIComponent(process.env.TOKEN)}` : ''}`);
await page.waitForSelector('#wake', { timeout: 180000 });
await page.keyboard.press('Enter');
await page.waitForSelector('#home-inner .menu .item', { timeout: 60000 });
await page.evaluate('window.view.stage.setManual(true)');
let n = 0;
const step = async (seconds: number) => {
  for (let i = 0; i < Math.round(seconds * FPS); i++) {
    await page.evaluate(`window.view.stage.step(${1 / FPS})`);
    await page.screenshot({ path: join(frames, `f${String(n++).padStart(5, '0')}.jpg`), type: 'jpeg', quality: 90, timeout: 180000 });
  }
};
for (const s of SEGMENTS) {
  if (s.name === 'start') await page.click('[data-go=demo]');
  if (s.name === 'zen') await page.click('#home-zen');
  if (s.name === 'back') await page.keyboard.press('Escape');
  await step(s.seconds);
  console.log(`${s.name}: ${s.seconds} s, ${n} frames so far`);
}
await ctx.close(); await browser.close();
execFileSync('ffmpeg', ['-v', 'error', '-y', '-framerate', String(FPS), '-i', join(frames, 'f%05d.jpg'), '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-crf', '26', '-movflags', '+faststart', outFile]);
console.log(outFile);
