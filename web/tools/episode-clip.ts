// A clip of an episode (the demo), stepped frame by frame (deterministic; no real time needed): the stage's frames plus the
// captions burned in, for a review. Needs a running page (Vite and the server), Playwright's Chromium and ffmpeg.
//   BASE=http://127.0.0.1:4311 TOKEN=… node tools/episode-clip.ts <out.mp4> <from-s> <seconds>
//        [--persona grumpy] [--voice <id>] [--swear on|bleep|off] [--gross] [--scene nightshift] [--phone] [--fps 30]
import { mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { dirname, join } from 'node:path';
import { chromium } from './browser.ts';

const args = process.argv.slice(2);
const opt = (k: string, d?: string) => (args.includes(`--${k}`) ? args[args.indexOf(`--${k}`) + 1] : d);
const [out, fromS = '0', secs = '10'] = args.filter((a, i) => !a.startsWith('--') && !args[i - 1]?.startsWith('--'));
if (!out) { console.error('usage: node tools/episode-clip.ts <out.mp4> <from-s> <seconds> [--persona p] [--voice v] [--swear on|bleep|off] [--gross] [--scene s] [--phone] [--fps n]'); process.exit(2); }
const fps = Number(opt('fps', '30')), frames = Math.round(Number(secs) * fps), phone = args.includes('--phone');
const BASE = process.env.BASE || 'http://127.0.0.1:4311', TOKEN = process.env.TOKEN || '';
const pw = await import(process.env.PLAYWRIGHT_CORE || 'playwright-core') as unknown as { chromium: { launch(o: object): Promise<any> } };
const browser = await pw.chromium.launch({ executablePath: chromium(), args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
const ctx = await browser.newContext(phone ? { viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true } : { viewport: { width: 1280, height: 860 }, deviceScaleFactor: 1 });
await ctx.routeWebSocket?.(/.*/, () => {}); // no Vite reloads mid-capture
const page = await ctx.newPage();
page.on('pageerror', (e: Error) => console.error('pageerror', e.message));
// the viewer's choice (as in Pick the dev) before the page loads: who speaks
await page.addInitScript((s: string) => { try { localStorage.setItem('agent-pov-settings-v1', s); localStorage.setItem('agent-pov-setup-seen-v1', '1'); } catch { /* */ } },
  JSON.stringify({ persona: opt('persona', 'grumpy'), voice: opt('voice', 'default'), swear: opt('swear', 'off'), gross: args.includes('--gross') }));
await page.goto(`${BASE}/?demo&scene=${opt('scene', 'nightshift')}${TOKEN ? `&token=${encodeURIComponent(TOKEN)}` : ''}`);
// the demo's address opens its choice step (Pick the dev): Start plays it, as playback-timing.ts does; then the clip
// takes the stage over frame by frame from the given second
await page.waitForFunction('document.getElementById("start-go")', null, { timeout: 120000 });
await page.click('#start-go');
await page.waitForFunction('window.player && window.player.demo && window.player.stage && window.player.playing', null, { timeout: 120000 });
await page.evaluate(`(() => { const p = window.player, s = p.stage; document.getElementById('start')?.setAttribute('hidden', ''); s.setManual(true); p.seek(${Number(fromS)}); p.play(); for (let i = 0; i < 10; i++) s.step(1 / 30); })()`);
const tmp = join(dirname(out), `.clipframes-${process.pid}`); mkdirSync(tmp, { recursive: true });
const trace: Array<{ t: number; sub: string }> = [];
for (let f = 0; f < frames; f++) {
  const r = await page.evaluate(`(() => { const p = window.player, s = p.stage; s.step(${1 / fps}); return { img: s.capture((c) => c.toDataURL('image/jpeg', 0.9)), t: +p.t.toFixed(3), sub: document.querySelector('#sub .line')?.textContent?.trim() || '' }; })()`) as { img: string; t: number; sub: string };
  writeFileSync(join(tmp, `f${String(f).padStart(5, '0')}.jpg`), Buffer.from(r.img.split(',')[1]!, 'base64'));
  trace.push({ t: r.t, sub: r.sub });
}
await browser.close();
// the captions, burned into the foot of the frame as they changed
const subs: Array<{ text: string; start: number; end: number }> = []; let cur: { text: string; start: number; end: number } | null = null;
trace.forEach((x, i) => { if (x.sub !== (cur?.text ?? '')) { if (cur) { cur.end = i / fps; subs.push(cur); } cur = x.sub ? { text: x.sub, start: i / fps, end: 0 } : null; } });
if (cur) { (cur as { end: number }).end = trace.length / fps; subs.push(cur); }
const esc = (t: string) => t.replace(/\\/g, '\\\\').replace(/'/g, '\u2019').replace(/:/g, '\\:').replace(/%/g, '\\%');
const draw = subs.map(s => `drawtext=text='${esc(s.text)}':fontcolor=0xfff3d6:fontsize=h/30:x=(w-text_w)/2:y=h-h/8:box=1:boxcolor=0x0c0a12@0.72:boxborderw=12:enable='between(t,${s.start.toFixed(2)},${s.end.toFixed(2)})'`).join(',');
execFileSync('ffmpeg', ['-loglevel', 'error', '-y', '-framerate', String(fps), '-i', join(tmp, 'f%05d.jpg'), '-vf', ['pad=ceil(iw/2)*2:ceil(ih/2)*2', draw].filter(Boolean).join(','), '-c:v', 'libx264', '-preset', 'medium', '-crf', '23', '-pix_fmt', 'yuv420p', out]);
rmSync(tmp, { recursive: true, force: true });
console.log(JSON.stringify({ out, frames: trace.length, seconds: +(trace.length / fps).toFixed(2), from: Number(fromS), captions: subs.map(s => s.text) }));
