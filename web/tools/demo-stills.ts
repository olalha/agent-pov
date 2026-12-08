// The demo's look at its quiet and colleague moments: seeks each demo to its waits on the boss (idle) and its
// colleague beats, draws the laptop's screen, and fingerprints it. Run before and after a change: a fingerprint
// that differs is a change to how the demo looks (the demo is a replay: it shows what the app draws for every
// replay), to be checked by eye in the PNGs; none should differ unless the change meant it to.
//
//   node tools/demo-stills.ts <out-dir> [compare-with.json]
//   BASE  the page (a running dev server or preview)   PLAYWRIGHT_CORE / CHROMIUM as for tools/smoke.ts
import { mkdirSync, writeFileSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { chromium } from './browser.ts';

type Page = { goto(u: string): Promise<unknown>; click(s: string): Promise<void>; waitForSelector(s: string, o?: object): Promise<unknown>; waitForFunction(fn: string, a?: unknown, o?: object): Promise<unknown>; evaluate<T>(fn: string): Promise<T>; addInitScript(fn: (a: unknown) => void, arg?: unknown): Promise<void> };
const pw = await import(process.env.PLAYWRIGHT_CORE || 'playwright-core') as { chromium: { launch(o: object): Promise<{ newContext(o: object): Promise<{ routeWebSocket?(re: RegExp, fn: () => void): Promise<void>; newPage(): Promise<Page>; close(): Promise<void> }>; close(): Promise<void> }> } };
const BASE = process.env.BASE || 'http://127.0.0.1:4311';
const out = process.argv[2] || '.'; mkdirSync(out, { recursive: true });
const browser = await pw.chromium.launch({ executablePath: chromium(), args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--autoplay-policy=no-user-gesture-required'] });
const result: Record<string, Array<{ t: number; kind: string; hash: string }>> = {};
for (const persona of ['grumpy', 'happy']) {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 720 } });
  await ctx.routeWebSocket?.(/.*/, () => {});
  const page = await ctx.newPage();
  await page.addInitScript((p: unknown) => { try { localStorage.setItem('agent-pov-setup-seen-v1', '1'); const s = JSON.parse(localStorage.getItem('agent-pov-settings-v1') || '{}'); s.persona = p; s.clock = '13:30'; localStorage.setItem('agent-pov-settings-v1', JSON.stringify(s)); } catch { /* */ } }, persona);
  await page.goto(`${BASE}/?demo&seed=7`); // the same pastimes in the waits on every run (the page varies them per play)
  await page.waitForSelector('#start-go', { timeout: 180000 }); await page.click('#start-go');
  await page.waitForFunction('window.player?.playing && !document.body.classList.contains("in-menu")', null, { timeout: 120000 });
  // the moments: each wait on the boss (idle) a few seconds in, each colleague beat as it lands
  const moments = await page.evaluate<Array<{ t: number; kind: string }>>(`(() => { const P = window.player; P.pause(); return P.demo.cues.flatMap(c => c.type === 'idle' ? [{ t: c.t + 4, kind: 'idle' }, { t: c.t + 8, kind: 'idle' }] : /^colleague\\./.test(c.type) ? [{ t: c.t + 3, kind: c.type }] : []); })()`);
  result[persona] = [];
  for (const m of moments) {
    // the laptop's screen at that moment, drawn as a seek leaves it (no randomness: the room's own life is off)
    const r = await page.evaluate<{ hash: string; png: string }>(`(async () => { const P = window.player, L = P.stage.laptop; P.seek(${m.t}); L.update(0); const url = L.canvas.toDataURL('image/png'); const b = new TextEncoder().encode(url); const d = await crypto.subtle.digest('SHA-256', b); return { hash: [...new Uint8Array(d)].slice(0, 8).map(x => x.toString(16).padStart(2, '0')).join(''), png: url }; })()`);
    writeFileSync(join(out, `${persona}-${m.t.toFixed(1)}-${m.kind}.png`), Buffer.from(r.png.split(',')[1]!, 'base64'));
    result[persona]!.push({ t: +m.t.toFixed(2), kind: m.kind, hash: r.hash });
  }
  await ctx.close();
}
await browser.close();
writeFileSync(join(out, 'stills.json'), JSON.stringify(result, null, 1));
let bad = 0;
if (process.argv[3]) {
  const was = JSON.parse(readFileSync(process.argv[3], 'utf8')) as typeof result;
  for (const [p, list] of Object.entries(result)) for (const m of list) { const w = was[p]?.find(x => x.t === m.t && x.kind === m.kind); if (!w || w.hash !== m.hash) { bad++; console.log(`✖ ${p} ${m.t} s (${m.kind}): the laptop looks different`); } }
}
for (const [p, list] of Object.entries(result)) console.log(`${p}: ${list.length} moments (${list.filter(m => m.kind === 'idle').length} idle, ${list.filter(m => m.kind !== 'idle').length} colleague)${process.argv[3] ? (bad ? '' : ', all the same as before') : ''}`);
process.exit(bad ? 1 : 0);
