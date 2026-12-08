// Playback timing: plays the demo through, in real time with its sound, in headless Chromium, and logs for
// every line when it was due (its cue), when its voice was actually heard, when its caption showed and went,
// and how long after its cause it came (the screen it follows had settled; a boss message had arrived).
// It fails on outliers: a voice that starts late (a slow clip), a caption without its voice or a voice
// without its caption, a caption out of step with the voice, a line before its result is fully shown, two
// lines over each other.
//
//   node tools/playback-timing.ts [out.json]
//   BASE      the page (a running dev server or preview; default http://127.0.0.1:4311)
//   PERSONAS  grumpy,happy (default both)   VOICE  a library voice's id (default each personality's own)
//   SECONDS   play only this long (default: the whole demo)   SCENE  a scene id (default: the visit's own)
//   BROWSER   chromium (default) or webkit (Safari's engine)   PHONE=1  390 × 844, touch (as an iPhone)
//   THROTTLE  latency-ms:kbit/s, e.g. 300:1500 (a mobile connection): every sound file waits, then arrives at that rate
//             (SHARED=1: all of them share that one link, as on a phone)
//   PLAYWRIGHT_CORE / CHROMIUM as for tools/smoke.ts
import { writeFileSync } from 'node:fs';
import { lineTimings, spread } from './timing-check.ts';
import { chromium } from './browser.ts';

type Page = { click(sel: string): Promise<void>; route(url: string | RegExp, fn: (r: any) => Promise<void>): Promise<void>; goto(u: string): Promise<unknown>; waitForFunction(fn: string, arg?: unknown, o?: object): Promise<unknown>; evaluate<T>(fn: string): Promise<T>; addInitScript(fn: (a: unknown) => void, arg?: unknown): Promise<void>; on(ev: string, fn: (x: any) => void): void };
type Browser = { newContext(o: object): Promise<{ routeWebSocket?(re: RegExp, fn: () => void): Promise<void>; newPage(): Promise<Page>; close(): Promise<void> }>; close(): Promise<void> };
const pw = await import(process.env.PLAYWRIGHT_CORE || 'playwright-core') as { chromium: { launch(o: object): Promise<Browser> }; webkit: { launch(o?: object): Promise<Browser> } };
const BASE = process.env.BASE || 'http://127.0.0.1:4311';
const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));

// In the page: every say, every voice start, every caption change and every screen the laptop plans, on the
// player's clock.
const PROBE = `(() => {
  const w = window, P = w.player, L = P.stage.laptop, A = P.audio, log = w.__pt = { says: [], plays: [], caps: [], shots: [], boss: [], sounds: [] };
  // the frame a sound belongs to: from the frame before (the playhead runs on the wall clock, so a slow frame covers
  // more of the episode; whatever lands within it, a result too, is first seen and heard on it)
  let frameFrom = P.t; const frame = P.frame.bind(P);
  P.frame = (dt) => { frameFrom = P.t; return frame(dt); };
  // every sound the page asks for (results, sends, pings, room events, typing, interface): did it start?
  const play = A.play.bind(A);
  A.play = (name, o) => { const skipped = A.vskipped; const r = play(name, o); log.sounds.push({ t: P.t, from: frameFrom, name, ok: !!r, why: r ? '' : !A.ready ? 'not loaded yet' : A.vskipped > skipped ? 'voice busy' : 'no recording' }); return r; };
  const say = P.say.bind(P);
  P.say = (c) => { log.says.push({ t: P.t, line: c.line || null, text: c.text || (c.line && P.lines.get(c.line)?.text) || '', idle: !!c.idle }); return say(c); };
  const heard = A.onVoiceStart; A.onVoiceStart = (url) => { log.plays.push({ t: P.t, src: String(url).split('/').pop() }); heard?.(url); };
  const sub = P.ui.subtitle.bind(P.ui);
  P.ui.subtitle = (text, tag, o) => { log.caps.push({ t: P.t, text: String(text || '') }); return sub(text, tag, o); };
  const setShot = L.setShot.bind(L);
  log.pays = [];
  L.setShot = (shot, t0, alt) => { const before = L.pays.length; const until = setShot(shot, t0, alt); for (const p of L.pays.slice(before)) log.pays.push({ at: p.at, ok: p.ok, app: shot.app, head: shot.head }); const s = L.shots[shot.app]; log.shots.push({ app: shot.app, ok: shot.ok ?? null, t0: s?.t0 ?? t0, done: s?.doneT ?? t0 }); return until; };
  // the agent's own messages are screens too (typed at about 36 characters a second)
  const reply = L.chatReply.bind(L);
  L.chatReply = (text) => { log.shots.push({ app: 'chat', ok: null, t0: P.t, done: P.t + 0.35 + String(text).length / 36 }); return reply(text); };
  const boss = L.chatBoss.bind(L);
  L.chatBoss = (text, o) => { log.boss.push({ t: P.t, text: String(text) }); return boss(text, o); };
})()`;

{
  const personas = (process.env.PERSONAS || 'grumpy,happy').split(',');
  const webkit = process.env.BROWSER === 'webkit', phone = process.env.PHONE === '1';
  // a fresh browser for each personality (as a phone loads the page anew): headless WebKit may give out after one long run
  const launch = () => webkit ? pw.webkit.launch() : pw.chromium.launch({ executablePath: chromium(), args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--autoplay-policy=no-user-gesture-required'] });
  let browser = await launch();
  const [lat, kbps] = (process.env.THROTTLE || '').split(':').map(Number);
  const report: Record<string, unknown> = {}; let bad = 0;
  for (const persona of personas) {
    await browser.close(); browser = await launch();
    const ctx = await browser.newContext(phone ? { viewport: { width: 390, height: 844 }, deviceScaleFactor: 3, hasTouch: true, ...(webkit ? { isMobile: true } : {}) } : { viewport: { width: 1280, height: 720 } });
    await ctx.routeWebSocket?.(/.*/, () => {});
    const page = await ctx.newPage();
    // a mobile connection: each request waits its latency, then arrives at the given rate
    // (the sound files only: against a dev server the page itself is hundreds of unbundled modules)
    // SHARED=1: one link for all of them (a phone's connection), each file queued behind the ones before it
    let linkFree = 0;
    if (lat || kbps) await page.route(/\.(mp3|ogg|m4a|wav)(\?|$)/, async (r) => { const t0 = Date.now(); const res = await r.fetch(); const body = await res.body(); const tx = kbps ? body.length * 8 / kbps : 0; let wait: number; if (process.env.SHARED === '1') { linkFree = Math.max(linkFree, t0 + (lat || 0)) + tx; wait = linkFree - Date.now(); } else wait = (lat || 0) + tx - (Date.now() - t0); if (wait > 0) await sleep(wait); await r.fulfill({ response: res, body }); });
    const errors: string[] = []; page.on('pageerror', (e: Error) => errors.push(e.message));
    await page.addInitScript((a: unknown) => { const [p, v] = a as [string, string | undefined]; try { localStorage.setItem('agent-pov-setup-seen-v1', '1'); const s = JSON.parse(localStorage.getItem('agent-pov-settings-v1') || '{}'); s.persona = p; if (v) s.voice = v; s.layers = 'voice'; localStorage.setItem('agent-pov-settings-v1', JSON.stringify(s)); } catch { /* */ } }, [persona, process.env.VOICE]);
    await page.goto(`${BASE}/?demo&seed=7${process.env.SCENE ? `&scene=${process.env.SCENE}` : ''}`); // the same pastimes in the waits on every run
    // the demo's address opens its choice step: Start plays it (the click unlocks the sound)
    await page.waitForFunction('document.getElementById("start-go")', null, { timeout: 180000 });
    await page.click('#start-go'); // a real tap: the gesture that lets the page play sound
    await page.waitForFunction('window.player.playing', null, { timeout: 30000 });
    await page.evaluate(PROBE);
    // the room stops drawing (software GL is slow); the player, the laptop and the sound keep running
    await page.evaluate(`(() => { const s = window.player.stage; s.pipe.render = () => {}; })()`);
    const duration = await page.evaluate<number>('window.player.duration');
    const until = Math.min(duration, Number(process.env.SECONDS) || Infinity);
    while ((await page.evaluate<number>('window.player.t')) < until - 0.2 && (await page.evaluate<boolean>('window.player.playing'))) await sleep(1000);
    // the end: a few seconds more, so the way back (the laptop locks with its sound) is heard too
    const whole = until >= duration - 0.5;
    if (whole) await sleep(5000);
    const log = await page.evaluate<Parameters<typeof lineTimings>[0]>('window.__pt');
    const lines = lineTimings(log), faults = lines.filter(l => l.faults.length);
    // the sounds: each one asked for, and the ones that never started (other than waiting for the voice, by design)
    const sounds = (log as unknown as { sounds: Array<{ t: number; from?: number; name: string; ok: boolean; why: string }> }).sounds;
    const lost = sounds.filter(x => !x.ok && x.why !== 'voice busy');
    // a result's sound only on a result's own frame (the first frame it shows on): an error on a failing run's first red
    // square or its summary, a success on a pass's summary; any other error or success sound is a fault
    const pays = (log as unknown as { pays: Array<{ at: number; ok: boolean; app: string; head: string }> }).pays || [];
    const stray = sounds.filter(x => /^(error|success)(~|$)/.test(x.name) && !pays.some(p => p.ok === /^success/.test(x.name) && p.at > Math.min(x.from ?? x.t, x.t) - 0.15 && p.at <= x.t + 0.15));
    for (const x of stray) console.log(`  ✖ ${x.name} at ${x.t.toFixed(2)} s is on no result's frame`);
    bad += stray.length;
    // played through: the laptop locks as the head tilts back up, with its sound
    if (whole && !sounds.some(x => /^lock(~|$)/.test(x.name) && x.ok)) { console.log('  ✖ no lock sound at the end'); bad++; }
    const beds = await page.evaluate<string[]>('Object.keys(window.player.audio.buffers).filter(k => /^amb_|bed/.test(k))');
    console.log(`  sounds: ${sounds.length} asked, ${sounds.filter(x => x.ok).length} started, ${lost.length} lost${lost.length ? ': ' + lost.slice(0, 12).map(x => `${x.name} at ${x.t.toFixed(1)} s (${x.why})`).join(', ') : ''}; beds loaded: ${beds.join(', ') || 'none'}`);
    bad += lost.length;
    bad += faults.length + errors.length;
    report[persona + (process.env.SCENE ? '@' + process.env.SCENE : '')] = { sounds: (log as unknown as { sounds: unknown[] }).sounds, browser: webkit ? 'webkit' : 'chromium', phone, throttle: process.env.THROTTLE || null, duration, lines, spread: spread(lines), errors };
    console.log(`\n${persona}: ${lines.length} lines in ${Math.round(until)} s, ${faults.length} with faults${errors.length ? `, ${errors.length} page errors` : ''}`);
    for (const [k, s] of Object.entries(spread(lines))) console.log(`  ${k.padEnd(7)} n=${String(s.n).padEnd(3)} voice after cue min/med/max ${s.voiceAfterCue.join(' / ')} s${s.afterCause ? ` · after its cause ${s.afterCause.join(' / ')} s` : ''}`);
    for (const l of faults) console.log(`  ✖ ${l.cue}s ${l.line} "${l.text}": ${l.faults.join('; ')}`);
    await ctx.close();
  }
  await browser.close();
  if (process.argv[2]) writeFileSync(process.argv[2], JSON.stringify(report, null, 1));
  process.exit(bad ? 1 : 0);
}
