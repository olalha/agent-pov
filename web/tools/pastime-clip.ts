// A clip of the laptop's pastimes with their sounds, for a review: each pastime on the laptop's screen (the screen
// itself, full size), stepped frame by frame (no real time needed), its sounds mixed in at their times and levels
// over a room's ambience, as the page plays them. Games show their last stretch (the ending); each starts afresh.
//
//   node tools/pastime-clip.ts <out.mp4> [kinds, default texts,snake,mines,bricks,typing,feed,order] [seconds each, default 11]
//   BASE  the page (a running dev server or preview; default http://127.0.0.1:4311)   FPS  default 25
//   BED   the room's ambience under it (default amb_rain)   PLAYWRIGHT_CORE / CHROMIUM as for tools/smoke.ts
import { existsSync, readFileSync, writeFileSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { pastimeGain } from '../src/pastimes/runs.ts';
import { chromium } from './browser.ts';

const [out, kindsArg, secsArg] = process.argv.slice(2);
if (!out) { console.error('usage: node tools/pastime-clip.ts <out.mp4> [kinds] [seconds]'); process.exit(2); }
const KINDS = (kindsArg || 'texts,snake,mines,bricks,typing,feed,order').split(','), SECS = Number(secsArg) || 11;
const BASE = process.env.BASE || 'http://127.0.0.1:4311', FPS = Number(process.env.FPS) || 25, BED = process.env.BED || 'amb_rain';
const TITLE: Record<string, string> = { texts: 'Texts', snake: 'Snake', mines: 'Mines', bricks: 'Bricks', typing: 'Typing test', feed: 'The feed', order: 'A delivery' };
type Page = { goto(u: string): Promise<unknown>; click(s: string): Promise<void>; waitForSelector(s: string, o?: object): Promise<unknown>; waitForFunction(f: string, a?: unknown, o?: object): Promise<unknown>; keyboard: { press(k: string): Promise<void> }; evaluate<T>(f: string): Promise<T>; addInitScript(f: () => void): Promise<void> };
const pw = await import(process.env.PLAYWRIGHT_CORE || 'playwright-core') as { chromium: { launch(o: object): Promise<{ newContext(o: object): Promise<{ routeWebSocket?(re: RegExp, fn: () => void): Promise<void>; newPage(): Promise<Page> }>; close(): Promise<void> }> } };
const browser = await pw.chromium.launch({ executablePath: chromium(), args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
await ctx.routeWebSocket?.(/.*/, () => {});
const page = await ctx.newPage();
await page.addInitScript(() => { try { localStorage.setItem('agent-pov-setup-seen-v1', '1'); } catch { /* */ } });
await page.goto(`${BASE}/`);
await page.waitForSelector('#wake', { timeout: 180000 }); await page.keyboard.press('Enter');
await page.waitForSelector('#home-inner .menu .item', { timeout: 60000 });
await page.click('#home-zen');
await page.waitForFunction('document.body.classList.contains("mode-zen") && window.player?.playing', null, { timeout: 120000 });
// the player paused (no Zen life of its own), the room not drawn; the laptop alone, stepped by hand
await page.evaluate(`(() => { const P = window.player, S = P.stage, L = S.laptop; P.pause(); S.pipe.render = () => {}; S.setManual(true);
  window.__snd = []; L.onPastimeSound = (n) => window.__snd.push([L.t, n]); window.__L = L; })()`);

const tmp = mkdtempSync(join(tmpdir(), 'pastime-clip-'));
const sounds: Array<[number, string]> = [], titles: Array<[number, number, string]> = [];
let frame = 0;
for (const kind of KINDS) {
  // start it (texts: a thread played as the player plays one), skip to its last stretch, then record
  const info = await page.evaluate<{ length: number }>(`(() => { const P = window.player, L = window.__L; window.__snd = [];
    if ('${kind}' === 'texts') {
      const th = P.pastimes.thread(0); L.textsWith(th.with, th.look); let at = L.t + 0.4; window.__steps = [];
      for (const m of th.messages) {
        if (m.who === 'them') { window.__steps.push([at, () => L.textTypingFor(1.6)]); at += 2; }
        window.__steps.push([at, () => { L.text(m.who, m.text); }]);
        at += m.who === 'me' ? 1 + m.text.length / 11 + 0.4 : 1.8 + m.text.length / 25;
      }
      return { length: at - L.t + 1.5 };
    }
    window.__steps = []; const run = P.pastimes.run('${kind}', 0); L.startPastime(run); return { length: run.length };
  })()`);
  const skip = Math.max(0, info.length - SECS), n = Math.round(Math.min(SECS, info.length) * FPS);
  const t0 = await page.evaluate<number>(`(() => { const S = window.player.stage, L = window.__L;
    const run = () => { while (window.__steps.length && window.__steps[0][0] <= L.t) window.__steps.shift()[1](); };
    for (let k = 0; k < Math.round(${skip} * 30); k++) { run(); S.step(1 / 30); }
    window.__snd = []; window.__run = run; return L.t; })()`);
  titles.push([frame / FPS, frame / FPS + 2.2, TITLE[kind] || kind]);
  for (let i = 0; i < n; i++) {
    const url = await page.evaluate<string>(`(() => { window.__run(); window.player.stage.step(1 / ${FPS}); return window.__L.canvas.toDataURL('image/jpeg', 0.92); })()`);
    writeFileSync(join(tmp, `f${String(frame++).padStart(5, '0')}.jpg`), Buffer.from(url.split(',')[1]!, 'base64'));
  }
  const start = (frame - n) / FPS;
  for (const [t, s] of await page.evaluate<Array<[number, string]>>('window.__snd')) sounds.push([start + (t - t0), s]);
  console.log(`${kind}: ${(n / FPS).toFixed(1)} s (of ${info.length.toFixed(1)}), ${sounds.length} sounds so far`);
}
await browser.close();

// the sound: the room's bed, and each pastime sound at its moment and its level (Effects bus 0.9, master 0.9)
const manifest = JSON.parse(readFileSync(new URL('../src/audio-manifest.json', import.meta.url), 'utf8')) as Record<string, { file: string }>;
const SR = 44100, dur = frame / FPS, mix = new Float32Array(Math.ceil(dur * SR) + SR);
const pcm = new Map<string, Float32Array>();
const AUDIO = fileURLToPath(new URL('../assets/audio/', import.meta.url));
const decode = (file: string) => { if (!pcm.has(file)) { const b = execFileSync('ffmpeg', ['-loglevel', 'error', '-i', join(AUDIO, file), '-f', 'f32le', '-ac', '1', '-ar', String(SR), '-'], { maxBuffer: 1 << 28 }); pcm.set(file, new Float32Array(b.buffer.slice(b.byteOffset, b.byteOffset + b.length))); } return pcm.get(file)!; };
const fileOf = (name: string) => manifest[name]?.file ?? Object.entries(manifest).find(([k]) => k.startsWith(name + '~'))?.[1].file;
const bed = fileOf(BED);
if (bed) { const b = decode(bed); for (let i = 0; i < mix.length; i++) mix[i]! += b[i % b.length]! * 0.9; }
for (const [t, s] of sounds) {
  const name = s, file = fileOf(name);
  if (!file || t < 0) continue;
  const b = decode(file), at = Math.round(t * SR), g = pastimeGain(name) * 0.9 * 0.9;
  for (let i = 0; i < b.length && at + i < mix.length; i++) mix[at + i]! += b[i]! * g;
}
writeFileSync(join(tmp, 'mix.f32'), Buffer.from(mix.buffer));
const font = '/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf';
const draw = existsSync(font) ? titles.map(([a, b, t]) => `drawtext=fontfile=${font}:text='${t.replace(/'/g, '')}':x=24:y=h-56:fontsize=30:fontcolor=white:box=1:boxcolor=black@0.55:boxborderw=10:enable='between(t,${a.toFixed(2)},${b.toFixed(2)})'`).join(',') : '';
execFileSync('ffmpeg', ['-loglevel', 'error', '-y', '-framerate', String(FPS), '-i', join(tmp, 'f%05d.jpg'), '-f', 'f32le', '-ar', String(SR), '-ac', '1', '-i', join(tmp, 'mix.f32'),
  '-vf', ['pad=ceil(iw/2)*2:ceil(ih/2)*2', draw].filter(Boolean).join(','), '-c:v', 'libx264', '-preset', 'medium', '-crf', '24', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-b:a', '128k', '-shortest', out]);
rmSync(tmp, { recursive: true, force: true });
console.log(`${out}: ${dur.toFixed(1)} s, ${sounds.length} sounds over ${BED}`);
