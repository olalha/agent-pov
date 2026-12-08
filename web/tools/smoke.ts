// Smoke test: the whole way in, in headless Chromium, at a phone and a desktop size. The menu loads with
// the dev dozing → a click wakes them → the first start shows Start here on the menu, Settings shut (any screen);
// the walk opens Settings from the gear (the status at the top, its jumps by keyboard), closed
// → the menu over its still shot → Watch my agent (the picker) → a listed session's consent pop-up (Watch) →
// the dev's choice → Settings → back to the menu → Scenes (a blink switches the scene) → Watch the demo → it plays
// SECONDS → a "Previously on…" card (drawn from a made-up recap: the demo has no earlier episode) → Esc:
// back to the menu in the same page (no wake screen; the episode stops).
// It fails on any console error, page error or failed request, saves a screenshot per step and prints
// the voice channel's overlap count (the rule: 0). Software GL is slow, so while the demo plays the room
// stops drawing (the player, camera, laptop and audio keep running), then draws again for the shot.
//
//   node tools/smoke.ts [out-dir]          (default out-dir: review/ at the repository's root, git-ignored)
//   BASE        the page (default http://127.0.0.1:4311, a running dev server or preview)
//   TOKEN       the server's access token (optional): the page trades it for the cookie, so the picker
//               lists sessions and Settings shows keys. Without it, the 401s of /api are expected.
//   SESSION     the session ID to type into the picker when no listed session asks for consent
//               (default: a made-up one; the dev's choice doesn't need it)
//   SECONDS     how long the demo plays (default 10)
//   VIEWS       phone, desk or both (default both)
//   PHONES      the phones part at some sizes only (names from its list, comma-separated)
//   ONLY        some parts only, comma-separated: walk, signedout, token, keys, cover, phones, back, nojump, overlap, clip, fullscreen, recap, switch, zen, team, waketap, zenfull, pops, zenhidden (default all)
//   OVERLAP     first: the overlap part checks the first scene only (default every scene)
//   CLIP        all (default): the clipped-text part opens every screen in every scene's skin; first: the first scene
//   CLIP_SCENES the clipped-text part in these scenes only (comma-separated)
//   COVER       all: the coverage part walks every scene (default the first)
//   HIDE_S      zenhidden: seconds the tab stays hidden (default 20)    DEBUG_KEYS=1  keys: log each stop in Settings
//   PLAYWRIGHT_CORE  where playwright-core is, if it isn't installed here
//   CHROMIUM    a Chromium binary (default: the newest in Playwright's browser folder; tools/browser.ts)
import { mkdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { chromium } from './browser.ts';

type Page = {
  on(ev: string, fn: (x: any) => void): void; goto(u: string): Promise<unknown>; click(sel: string, o?: { timeout?: number }): Promise<void>; fill(sel: string, v: string): Promise<void>;
  waitForSelector(sel: string, o?: object): Promise<unknown>; waitForFunction(fn: string, arg?: unknown, o?: object): Promise<unknown>;
  evaluate<T>(fn: string): Promise<T>; screenshot(o: object): Promise<unknown>; addInitScript?(fn: () => void): Promise<void>; keyboard: { press(k: string): Promise<void> }; mouse: { click(x: number, y: number): Promise<void>; move(x: number, y: number): Promise<void> };
};
/** An in-page recorder, one entry per animation frame: what a viewer could see changing (tools/smoke.ts). */
const PROBE_START = `(() => {
  const rec = window.__rec = []; window.__recOn = true;
  const small = document.createElement('canvas'); small.width = 32; small.height = 18; const g = small.getContext('2d', { willReadFrequently: true });
  // the room's brightness, read right after each frame the stage draws (its pixels aren't kept after: gl-options.ts)
  window.__lum = -1;
  const grab = window.__lumGrab = (c) => { try { g.drawImage(c, 0, 0, 32, 18); const d = g.getImageData(0, 0, 32, 18).data; let s = 0; for (let i = 0; i < d.length; i += 4) s += d[i] + d[i + 1] + d[i + 2]; window.__lum = s / (d.length / 4) / 3; } catch {} };
  window.view.stage.rendered.add(grab);
  const tick = () => {
    if (!window.__recOn) return;
    const gl = window.view.stage.renderer.domElement, fr = document.getElementById('frame'), home = document.getElementById('home');
    const lum = window.__lum;
    // the viewport is covered: on a desktop the scene fills it; on a phone nothing shows bare page background
    const sw = document.getElementById('stage-wrap').getBoundingClientRect(), phone = matchMedia('(max-width: 640px), (max-aspect-ratio: 4/5)').matches;
    const pts = [[2, 2], [innerWidth / 2, 2], [innerWidth - 2, 2], [2, innerHeight - 2], [innerWidth / 2, innerHeight - 2], [innerWidth - 2, innerHeight - 2], [innerWidth / 2, innerHeight / 2]];
    // what a viewer sees at each point: something shown (not hidden, not see-through) covering it; a fading
    // band still counts (elementFromPoint would skip it: it takes no clicks while it leaves)
    const shown = (el) => { for (let e = el; e && e !== document.documentElement; e = e.parentElement) { const cs = getComputedStyle(e); if (cs.display === 'none' || cs.visibility === 'hidden' || +cs.opacity < 0.05) return false; } return true; };
    const covers = [...document.querySelectorAll('#stage-wrap, #home .band, #home .col, #home .corner, #sub, #bar, #start, #cover, #settings, dialog[open]')].filter(shown).map(e => e.getBoundingClientRect());
    const gap = !phone && (sw.left > 0.5 || sw.top > 0.5 || sw.right < innerWidth - 0.5 || sw.bottom < innerHeight - 0.5) ? 'the scene does not fill the window'
      : (pts.find(([x, y]) => !covers.some(r => x >= r.left && x <= r.right && y >= r.top && y <= r.bottom)) || []).map(Math.round).join(',') || null;
    rec.push({ gap, covered: !!document.querySelector('#cover.covered'), scene: window.view.stage.skin.id, skin: home ? home.dataset.edge + '/' + home.dataset.motion : '', text: (document.getElementById('home-inner')?.innerText || '').slice(0, 300), w: gl.width, h: gl.height, fw: fr.clientWidth, fh: fr.clientHeight, lum });
    requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
})()`;
const PROBE_STOP = `(() => { window.__recOn = false; window.view.stage.rendered.delete(window.__lumGrab); return window.__rec; })()`;
type Rec = { gap: string | null; covered: boolean; scene: string; skin: string; text: string; w: number; h: number; fw: number; fh: number; lum: number };
/** No frame shows bare page background anywhere in the viewport (a strip under the scene, side bars). */
function coverageFaults(r: Rec[]): string[] {
  const i = r.findIndex(x => x.gap);
  return i < 0 ? [] : [`frame ${i} leaves the viewport uncovered (${r[i]!.gap})`];
}
/** A scene switch: the scene, the menu's skin and its text change only on frames that are fully covered. */
function switchFaults(r: Rec[]): string[] {
  const bad: string[] = [];
  for (let i = 1; i < r.length; i++) for (const k of ['scene', 'skin', 'text'] as const) if (r[i - 1]![k] !== r[i]![k] && !(r[i - 1]!.covered && r[i]!.covered)) bad.push(`${k} changed on frame ${i} while the screen showed`);
  if (!r.some(x => x.covered)) bad.push('the cover never closed');
  return bad;
}
/** The hand-off into an episode: the canvas keeps its size, the scene stays, no frame goes blank. */
function handoffFaults(r: Rec[]): string[] {
  const bad: string[] = [];
  for (let i = 1; i < r.length; i++) {
    const a = r[i - 1]!, b = r[i]!;
    if (a.w !== b.w || a.h !== b.h || a.fw !== b.fw || a.fh !== b.fh) bad.push(`the stage resized on frame ${i}: ${a.w}×${a.h} → ${b.w}×${b.h}`);
    if (a.scene !== b.scene) bad.push(`the scene changed on frame ${i}`);
    if (a.lum > 8 && b.lum >= 0 && b.lum < a.lum * 0.4) bad.push(`frame ${i} went dark (${a.lum.toFixed(0)} → ${b.lum.toFixed(0)})`);
  }
  return bad;
}
type Browser = { newContext(o: object): Promise<{ routeWebSocket?(re: RegExp, fn: () => void): Promise<void>; newPage(): Promise<Page>; close(): Promise<void> }>; close(): Promise<void> };
const pw = await import(process.env.PLAYWRIGHT_CORE || 'playwright-core') as { chromium: { launch(o: object): Promise<Browser> }; webkit: { launch(o?: object): Promise<Browser> } };
const out = resolve(process.argv[2] || join(import.meta.dirname, '..', '..', 'review'));
const BASE = process.env.BASE || 'http://127.0.0.1:4311';
const SECONDS = Number(process.env.SECONDS || 10);
const TOKEN = process.env.TOKEN || '';
const SESSION = process.env.SESSION || 'claude:smoke-test/no-such-session';
const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));
/** Every scene, in the menu's order (src/scenes/index.ts). */
const SCENES = ['nightshift', 'afterhours', 'closet', 'orbital', 'openplan', 'skyscraper', 'coworking'];
mkdirSync(out, { recursive: true });
const browser = await pw.chromium.launch({ executablePath: chromium(), args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--autoplay-policy=no-user-gesture-required'] });
const views = ([['phone', { width: 390, height: 760 }], ['desk', { width: 1280, height: 860 }]] as Array<[string, { width: number; height: number }]>)
  .filter(([n]) => !process.env.VIEWS || process.env.VIEWS.split(',').includes(n)); // VIEWS=phone or desk: one size
let failed = false;
// Text is never cut off: a visible element holding text whose own box hides part of it (hidden overflow, an
// ellipsis, a line clamp), or that sticks out of an ancestor that hides overflow, or out of the screen. The
// laptop's screen is a canvas (not checked); the reserved-room ghosts are invisible on purpose.
const CLIPPED = `(() => {
  const out = [], W = innerWidth;
  const desc = (e) => e.id ? '#' + e.id : e.tagName.toLowerCase() + (e.className && typeof e.className === 'string' ? '.' + e.className.trim().split(/\\s+/).slice(0, 2).join('.') : '');
  for (const e of document.querySelectorAll('body *')) {
    if (!(e instanceof HTMLElement) || e.closest('[aria-hidden=true], .ghost, canvas, svg, script, style, [hidden], [inert]')) continue;
    const own = [...e.childNodes].some(n => n.nodeType === 3 && n.textContent.trim());
    if (!own) continue;
    const s = getComputedStyle(e), r = e.getBoundingClientRect();
    if (s.visibility === 'hidden' || s.display === 'none' || r.width <= 1 || r.height <= 1) continue;
    let hiddenUp = false; for (let a = e; a; a = a.parentElement) { const st = getComputedStyle(a); if (+st.opacity === 0 || st.visibility === 'hidden') { hiddenUp = true; break; } }
    if (hiddenUp) continue;
    const text = e.textContent.trim().replace(/\\s+/g, ' ').slice(0, 40);
    const hx = /hidden|clip/.test(s.overflowX) || s.textOverflow === 'ellipsis', hy = /hidden|clip/.test(s.overflowY) || (s.webkitLineClamp && s.webkitLineClamp !== 'none');
    if (hx && e.scrollWidth > e.clientWidth + 1) { out.push(desc(e) + ' "' + text + '": cut at its width'); continue; }
    if (hy && e.scrollHeight > e.clientHeight + 1) { out.push(desc(e) + ' "' + text + '": cut at its height'); continue; }
    let cut = null;
    for (let a = e.parentElement; a && a !== document.body; a = a.parentElement) {
      const st = getComputedStyle(a);
      if (/auto|scroll/.test(st.overflowX + st.overflowY)) break; // a scroll box: the rest is a scroll away, not cut
      if (/hidden|clip/.test(st.overflowX + st.overflowY)) { const q = a.getBoundingClientRect(); if (r.left < q.left - 1 || r.right > q.right + 1 || (r.top < q.top - 1 && r.bottom > q.top) || (r.bottom > q.bottom + 1 && r.top < q.bottom)) { cut = desc(a); break; } }
    }
    if (cut) { out.push(desc(e) + ' "' + text + '": cut by ' + cut); continue; }
    if (s.position === 'fixed' || e.closest('#home, #bar, #settings, [role=dialog]')) { if (r.left < -1 || r.right > W + 1) out.push(desc(e) + ' "' + text + '": past the screen edge'); }
  }
  // nothing on a panel, a pop-up or the bar sits outside the viewport (a control, a field, a picture: not
  // only text), and no panel scrolls sideways (wider content than its box: part of it out of sight)
  const shown = (e) => { for (let a = e; a; a = a.parentElement) { const st = getComputedStyle(a); if (st.display === 'none' || st.visibility === 'hidden' || +st.opacity === 0) return false; } return true; };
  for (const box of document.querySelectorAll('#settings, #settings .set-body, #bar, #home .corner, #home-inner, dialog[open], [role=dialog]:not([hidden]), #music-pop:not([hidden]), #scene-pop:not([hidden]), #episode-pop:not([hidden]), #time-pop:not([hidden]), #sound-pop:not([hidden])')) {
    if (!(box instanceof HTMLElement) || box.closest('[inert], [hidden], [aria-hidden=true]') || !shown(box)) continue;
    const st = getComputedStyle(box);
    if (/auto|scroll|hidden/.test(st.overflowX) && box.scrollWidth > box.clientWidth + 1) out.push(desc(box) + ': scrolls sideways (' + box.scrollWidth + ' px in ' + box.clientWidth + ')');
    // what a viewer reads or uses (a wrapper's bleed past the edge, drawn as nothing, doesn't count)
    for (const e of box.querySelectorAll('button, input, select, textarea, a[href], img, label, [role=radio], [role=switch]')) {
      if (!(e instanceof HTMLElement) || e.closest('.ghost, [aria-hidden=true]') || !shown(e)) continue;
      const r = e.getBoundingClientRect();
      if (r.width <= 1 || r.height <= 1) continue;
      if (r.left < -1 || r.right > W + 1) { out.push(desc(e) + ': outside the viewport (' + Math.round(r.left) + '..' + Math.round(r.right) + ' of ' + W + ')'); break; }
    }
  }
  // a short label (a chip, a pop-up's button) stays on one line: it reads as one choice
  for (const b of document.querySelectorAll('#home .chip, #who-pop button, #time-pop button, #sound-pop .row button, #music-pop button')) {
    if (!(b instanceof HTMLElement) || b.closest('[inert], [aria-hidden=true]') || !shown(b) || !b.getBoundingClientRect().width) continue;
    const text = b.innerText.trim().replace(/\s+/g, ' ');
    if (!text || text.length > 24) continue;
    // the lines its visible text takes (an icon beside it is not a line)
    const tops = new Set();
    const tw = document.createTreeWalker(b, NodeFilter.SHOW_TEXT);
    for (let n = tw.nextNode(); n; n = tw.nextNode()) {
      if (!n.textContent.trim() || n.parentElement.closest('.ghost, [aria-hidden=true]') || !n.parentElement.getClientRects().length) continue;
      const r = document.createRange(); r.selectNodeContents(n);
      for (const q of r.getClientRects()) if (q.width > 1 && q.height > 4) tops.add(Math.round((q.top + q.height / 2) / 6));
    }
    if (tops.size > 1) out.push(desc(b) + ' "' + text + '": a short label wraps to ' + tops.size + ' lines');
  }
  return [...new Set(out)];
})()`;
// Contrast: every visible text and icon on the menu, Settings, the bars and the pop-ups against what is behind
// it (its own and its ancestors' backgrounds, composited; opacity counts). Text needs 4.5:1 (3:1 at 24 px, or
// 18.7 px bold); an icon 3:1. Something with no backing in front of the 3D scene is left out (no colour to
// measure against).
// The opacity fades running right now (a CSS transition or keyframe animation of opacity), and the elements they fade.
const FADING_NOW = `document.getAnimations().filter(a => a.playState === 'running' && (a.transitionProperty === 'opacity' || (a.effect && a.effect.getKeyframes && a.effect.getKeyframes().some(k => 'opacity' in k))))`;
const FADES = `(${FADING_NOW}).map(a => a.effect && a.effect.target).filter(Boolean)`;
/** The audits measure settled states only: wait (up to 2 s) for the fades on the page to end; one still under way then
 *  (under software GL a starved page can stall a 0.35 s fade for seconds) is taken to its end state, which
 *  is what a viewer sees a moment later; a fade that never ends (a pulse) stays, and the audit leaves its elements out. */
const SETTLE = `(async () => {
  for (let i = 0; i < 20 && (${FADING_NOW}).length; i++) await new Promise(r => setTimeout(r, 100));
  for (const a of ${FADING_NOW}) if (Number.isFinite(a.effect.getComputedTiming().endTime)) a.finish();
  return (${FADING_NOW}).length;
})()`;
const CONTRAST = `(() => {
  const out = [];
  const desc = (e) => e.id ? '#' + e.id : e.tagName.toLowerCase() + (e.className && typeof e.className === 'string' ? '.' + e.className.trim().split(/\\s+/).slice(0, 2).join('.') : '');
  const parse = (c) => { const m = /rgba?\\(([^)]+)\\)/.exec(c || ''); if (!m) return null; const p = m[1].split(/[\\s,\\/]+/).filter(Boolean).map(Number); return { r: p[0], g: p[1], b: p[2], a: p.length > 3 ? p[3] : 1 }; };
  const lin = (v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); };
  const lum = (c) => 0.2126 * lin(c.r) + 0.7152 * lin(c.g) + 0.0722 * lin(c.b);
  const ratio = (a, b) => { const x = lum(a), y = lum(b); return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05); };
  const over = (t, b) => ({ r: t.r * t.a + b.r * (1 - t.a), g: t.g * t.a + b.g * (1 - t.a), b: t.b * t.a + b.b * (1 - t.a), a: 1 });
  const shown = (e) => { let op = 1; for (let a = e; a; a = a.parentElement) { const st = getComputedStyle(a); if (st.display === 'none' || st.visibility === 'hidden') return 0; op *= +st.opacity; } return op; };
  // a fade under way (a CSS transition or animation of opacity on the element or above it): not a state a viewer
  // reads; contrastCheck waits for fades to finish first, and one that never settles (a pulse) is left out
  const fades = ${FADES};
  const fading = (e) => fades.some(t => t === e || t.contains(e));
  // the colour behind: backgrounds from the element up, composited; null when the scene shows through
  const behind = (e) => {
    const layers = [];
    for (let a = e; a && a !== document.documentElement; a = a.parentElement) {
      const st = getComputedStyle(a), c = parse(st.backgroundColor);
      // a bar drawn behind a row by a pseudo-element (the menu's highlight) is what the text sits on
      for (const pe of ['::before', '::after']) { const ps = getComputedStyle(a, pe); const pc = parse(ps.backgroundColor); if (ps.content && ps.content !== 'none' && pc && pc.a >= 0.5 && (ps.position === 'absolute' || ps.position === 'fixed') && +ps.zIndex < 0) { layers.push(pc); return layers.reverse().reduce((acc, l) => over(l, acc), { r: 0, g: 0, b: 0, a: 1 }); } }
      // (a gradient is decoration here: brackets, facets, a fade; it is not counted as what the text sits on)
      if (c && c.a > 0) { layers.push(c); if (c.a >= 0.99) break; }
    }
    if (!layers.length) return null;
    const total = 1 - layers.reduce((k, l) => k * (1 - l.a), 1);
    if (total < 0.8) return null;
    return layers.reverse().reduce((acc, l) => over(l, acc), { r: 0, g: 0, b: 0, a: 1 });
  };
  const roots = '#home, #settings, #bar, #music-pop, #time-pop, #sound-pop, #who-pop, #scene-pop, #episode-pop, #clip-pop, dialog[open], .toast';
  const seen = new Set();
  for (const root of document.querySelectorAll(roots)) {
    if (root.closest('[inert], [hidden]')) continue;
    for (const e of [root, ...root.querySelectorAll('*')]) {
      if (seen.has(e) || !(e instanceof Element) || e.closest('.ghost, [hidden], [inert]')) continue;
      seen.add(e);
      const isIcon = e.tagName.toLowerCase() === 'svg';
      const own = !isIcon && [...e.childNodes].some(n => n.nodeType === 3 && n.textContent.trim());
      if (!isIcon && !own) continue;
      const r = e.getBoundingClientRect(); if (r.width < 2 || r.height < 2) continue;
      if (fading(e)) continue;
      const op = shown(e); if (op < 0.35) continue; // all but gone: a dimmed state that stays (disabled, 0.5) is still checked
      const bg = behind(isIcon ? e.parentElement : e); if (!bg) continue;
      let fg;
      if (isIcon) { const sh = e.querySelector('path, circle, rect, polygon, line, polyline'); if (!sh) continue; const st = getComputedStyle(sh); fg = parse(st.stroke !== 'none' && +st.strokeWidth > 0 ? st.stroke : st.fill); }
      else fg = parse(getComputedStyle(e).color);
      if (!fg) continue;
      const fgv = over({ ...fg, a: fg.a * op }, bg), k = ratio(fgv, bg);
      const st = getComputedStyle(e), px = parseFloat(st.fontSize), bold = +st.fontWeight >= 700;
      const need = isIcon ? 3 : (px >= 24 || (px >= 18.66 && bold) ? 3 : 4.5);
      const rgb = (c) => 'rgb(' + [c.r, c.g, c.b].map(Math.round).join(',') + ')';
      if (k < need - 0.05) out.push(desc(isIcon ? e.parentElement : e) + (isIcon ? ' (icon)' : ' "' + e.textContent.trim().replace(/\\s+/g, ' ').slice(0, 30) + '"') + ': ' + k.toFixed(2) + ':1, needs ' + need + ':1 (' + rgb(fg) + (op < 0.99 ? ' at ' + op.toFixed(2) : '') + ' on ' + rgb(bg) + ')');
    }
  }
  return [...new Set(out)];
})()`;
// The same, with each control focused as from the keyboard (:focus-visible): its text and icon still pass, and
// its focus ring stands out 3:1 from what is around it (or the focus shows by a fill change instead).
const FOCUS = CONTRAST.replace("const roots = ", "const FOCUSING = true; const roots = ").replace(
  "  for (const root of document.querySelectorAll(roots)) {",
  `  const focusables = [...document.querySelectorAll(roots)].flatMap(r => [...r.querySelectorAll('button, a[href], input, select, [tabindex="0"]')]).filter(e => !e.closest('[inert], [hidden]') && e.getClientRects().length && !e.disabled);
  const ringOf = (e) => { const st = getComputedStyle(e); if (st.outlineStyle !== 'none' && parseFloat(st.outlineWidth) > 0) return parse(st.outlineColor); const m = /rgba?\\([^)]+\\)/.exec(st.boxShadow || ''); return st.boxShadow !== 'none' && m ? parse(m[0]) : null; };
  const was = document.activeElement;
  // a control drawn as a filled block (the menu's highlight bar, a chosen chip) shows its focus by that fill
  const fillOf = (e) => { for (const pe of [null, '::before']) { const st = getComputedStyle(e, pe); const c = parse(st.backgroundColor); if (c && c.a >= 0.9 && (pe === null || (st.content && st.content !== 'none'))) return c; } return null; };
  for (const f of focusables.slice(0, 60)) {
    const before = getComputedStyle(f).backgroundColor;
    f.focus({ focusVisible: true, preventScroll: true });
    if (document.activeElement !== f) continue;
    const ring = ringOf(f), around = behind(f.parentElement), fill = fillOf(f), filled = getComputedStyle(f).backgroundColor !== before || (!!fill && !!around && ratio(fill, around) >= 2.95);
    if (around && !filled && (!ring || ratio(over(ring, around), around) < 2.95)) out.push(desc(f) + ': focused, ' + (ring ? 'its ring ' + ratio(over(ring, around), around).toFixed(2) + ':1' : 'no ring and no fill change') + ', needs 3:1');
  }
  if (was && was.focus) was.focus({ preventScroll: true }); else document.activeElement?.blur?.(); // the page as it was
  for (const root of document.querySelectorAll(roots)) {`);
async function focusCheck(page: { evaluate<T>(s: string): Promise<T> }, where: string): Promise<void> {
  await page.evaluate<number>(SETTLE);
  const low = await page.evaluate<string[]>(FOCUS);
  if (low.length) { contrastAll.push(...low.map(c => `${where} (focused): ${c}`)); failed = true; }
}
const contrastAll: string[] = [];
async function contrastCheck(page: { evaluate<T>(s: string): Promise<T> }, where: string): Promise<void> {
  await page.evaluate<number>(SETTLE); // a bar or a card still fading in is measured once it has settled
  const low = await page.evaluate<string[]>(CONTRAST);
  if (low.length) { contrastAll.push(...low.map(c => `${where}: ${c}`)); failed = true; }
}
const clippedAll: string[] = [];
async function clipCheck(page: { evaluate<T>(s: string): Promise<T> }, where: string): Promise<void> {
  const cut = await page.evaluate<string[]>(CLIPPED);
  if (cut.length) { clippedAll.push(...cut.map(c => `${where}: ${c}`)); failed = true; }
}
const part = (name: string) => !process.env.ONLY || process.env.ONLY.split(',').includes(name);
// Pick the dev: Start is whole on screen as the panel opens, with the panel unscrolled, and nothing covers it.
// It is tapped where it is (a page.click would scroll it into view first, and a Start below the fold would pass).
const START_SEEN = `(() => {
  const b = document.getElementById('start-go'), inner = document.getElementById('home-inner');
  if (!b) return { fault: 'no Start' };
  const r = b.getBoundingClientRect(), x = r.left + r.width / 2, y = r.top + r.height / 2;
  if (inner && inner.scrollTop > 1) return { fault: 'the panel opened scrolled by ' + Math.round(inner.scrollTop) + ' px' };
  if (r.top < 0 || r.bottom > innerHeight + 0.5 || r.left < 0 || r.right > innerWidth + 0.5) return { fault: 'Start is off screen (' + Math.round(r.top) + '..' + Math.round(r.bottom) + ' of ' + innerHeight + ' px)' };
  if (!document.elementFromPoint(x, y)?.closest('#start-go')) return { fault: 'something covers Start' };
  return { x, y };
})()`;
async function tapStart(page: Page, where: string, errors: string[]): Promise<void> {
  await sleep(800); // the panel's entrance has ended
  const s = await page.evaluate<{ fault?: string; x?: number; y?: number }>(START_SEEN);
  if (s.fault) { errors.push(`${where}: ${s.fault}`); await page.click('#start-go'); return; }
  await page.mouse.click(s.x!, s.y!);
}
for (const [name, viewport] of part('walk') ? views : []) {
  const ctx = await browser.newContext({ viewport, deviceScaleFactor: name === 'phone' ? 2 : 1 });
  await ctx.routeWebSocket?.(/.*/, () => {}); // the dev server's reload socket: never reload mid-run
  const page = await ctx.newPage();
  const errors: string[] = []; let expected401 = 0;
  page.on('pageerror', (e: Error) => errors.push(`pageerror: ${e.message}`));
  page.on('console', (m: { type(): string; text(): string }) => { if (m.type() === 'error' && !/Failed to load resource/.test(m.text())) errors.push(`console: ${m.text()}`); });
  page.on('response', (r: { status(): number; url(): string }) => {
    if (r.status() < 400 || /\/favicon\.ico$/.test(r.url())) return;
    if (!TOKEN && r.status() === 401 && /\/api\//.test(r.url())) { expected401++; return; }
    errors.push(`HTTP ${r.status()}: ${r.url()}`);
  });
  const shot = async (step: string) => { const p = join(out, `smoke-${step}-${name}.png`); await page.screenshot({ path: p, timeout: 180000 }); await clipCheck(page, `walk ${name} ${step}`); return p; };
  // every frame before the menu exists: never the watch view's chrome (Watch, the bar) on the way to the wake screen
  await page.addInitScript?.(() => {
    const w = window as unknown as { __chrome?: string };
    const look = () => { if (document.getElementById('home')) return; for (const id of ['start', 'bar']) { const e = document.getElementById(id); if (e && e.getClientRects().length && getComputedStyle(e).visibility !== 'hidden' && getComputedStyle(e).display !== 'none') w.__chrome = id; } requestAnimationFrame(look); };
    requestAnimationFrame(look);
  });
  const step = (s: string) => console.log(`  ${name}: ${s}`);
  const t0 = Date.now();
  // the menu: the dev dozes in the scene ?scene= names (night shift, so every run looks the same)
  await page.goto(`${BASE}/?scene=nightshift${TOKEN ? `&token=${encodeURIComponent(TOKEN)}` : ''}`);
  await page.waitForSelector('#wake', { timeout: 120000 });
  { const seen = await page.evaluate<string | null>('window.__chrome || null'); if (seen) errors.push(`before the wake screen: #${seen} showed (the replay player's chrome)`); }
  await sleep(2500);
  step(`dozing → ${await shot('1-dozing')}`);
  // a plain click on the scene (no actionability wait: software GL can make frames slow)
  await page.mouse.click(viewport.width / 2, viewport.height / 3);
  await page.waitForSelector('#home-inner .menu .item', { timeout: 30000 });
  // the first start: Settings never opens by itself (on any screen); the menu shows Start here under its items
  await sleep(3000);
  if (await page.evaluate<boolean>(`document.body.classList.contains('settings-open')`)) errors.push('the first start: Settings opened by itself over the menu');
  if (!(await page.evaluate<boolean>(`!!document.querySelector('#home-inner #start-here .sh-list li')`))) errors.push('the first start: no Start here under the menu');
  step(`first start, the menu with Start here → ${await shot('2a-start-here')}`);
  // Settings from the gear: the status at the top (or the sign-in card when signed out), the viewer's rows next
  await page.click('#home-gear');
  await page.waitForSelector('body.settings-open #grp-status :is(.status, .token-note)', { timeout: 30000 });
  await sleep(600);
  step(`settings, the status at the top → ${await shot('2b-settings-status')}`);
  { const order = await page.evaluate<string[]>(`[...document.querySelectorAll('#settings section.group[data-group]')].map(s => s.dataset.group)`);
    if (order.slice(0, 3).join() !== 'status,sound,dev' || order.at(-1) !== 'setup') errors.push(`Settings' order: ${order.join(', ')} (the status, then Sound and The dev; the checklist last)`); }
  if (TOKEN) {
    // by keyboard alone: ↓ from the close button to the status's first jump, Enter: that section opens with the focus in it
    for (let i = 0; i < 40 && !(await page.evaluate<boolean>(`!!document.activeElement?.matches('[data-reveal]')`)); i++) await page.keyboard.press('ArrowDown');
    const to = await page.evaluate<string>(`document.activeElement?.dataset.reveal || ''`);
    await page.keyboard.press('Enter'); await sleep(400);
    const landed = await page.evaluate<string>(`document.activeElement?.closest('section.group')?.dataset.group || ''`);
    if (!to || landed !== to) errors.push(`a Setup jump by keyboard: ${to ? `to ${to}, the focus landed in ${landed || 'nothing'}` : 'no jump reached by ↓'}`);
    else step(`a Setup jump by keyboard → ${to}`);
  }
  await page.keyboard.press('Escape');
  await page.waitForFunction(`!document.body.classList.contains('settings-open')`, null, { timeout: 5000 });
  // the menu shot holds still once the wake's blend has ended (rig time: software GL runs it slowly)
  await page.waitForFunction(`(() => { const r = window.home.stage.rig, P = r.path; return !!P && r.t - P.t0 > (P.p.blendIn || 0) + 0.2; })()`, null, { timeout: 120000 });
  await sleep(1000);
  // the menu shot is alive but small: between two looks 2 s apart the head turns under 3° and barely moves
  const cam = `(() => { const c = window.home.stage.camera; return [c.position.x, c.position.y, c.position.z, c.quaternion.x, c.quaternion.y, c.quaternion.z, c.quaternion.w]; })()`;
  const c1 = await page.evaluate<number[]>(cam); await sleep(2000); const c2 = await page.evaluate<number[]>(cam);
  const dot = Math.abs(c1[3]! * c2[3]! + c1[4]! * c2[4]! + c1[5]! * c2[5]! + c1[6]! * c2[6]!);
  const turnDeg = 2 * Math.acos(Math.min(1, dot)) * 180 / Math.PI, moveM = Math.hypot(c1[0]! - c2[0]!, c1[1]! - c2[1]!, c1[2]! - c2[2]!);
  if (turnDeg > 4 || moveM > 0.02) errors.push(`the menu camera moved too much: ${turnDeg.toFixed(2)}° and ${moveM.toFixed(3)} m in 2 s`);
  step(`menu (camera: ${turnDeg.toFixed(2)}° in 2 s) → ${await shot('2-menu')}`);
  // the picker
  await page.click('[data-go=agent]');
  await page.waitForFunction(`!/Looking for sessions/.test(document.querySelector('#lists')?.textContent || 'Looking for sessions')`, null, { timeout: 30000 });
  await sleep(800);
  step(`picker → ${await shot('3-picker')}`);
  // Back from the picker, by the button: the menu again; then into the picker once more
  await page.click('#home-inner [data-act=back]');
  await page.waitForFunction(`window.home.state === 'main'`, null, { timeout: 5000 });
  await page.click('[data-go=agent]');
  await page.waitForFunction(`window.home.state === 'picker' && !!document.querySelector('#lists')`, null, { timeout: 10000 });
  if (TOKEN) { // pairing: a code, its copy button and the line to paste (nothing is spent)
    await page.click('#pair-go');
    await page.waitForSelector('#pair-code', { timeout: 10000 });
    await sleep(500);
    step(`pairing → ${await shot('3b-pair')}`);
  }
  // a listed session not narrated before: the consent pop-up (with a narrator key set), then Watch
  // (clicked in the page: the list redraws every few seconds, so a held element can go stale; a session
  // without consent on record first, so each size gets its own pop-up)
  const row = await page.evaluate<boolean>(`(async () => { const r = await fetch('/api/sessions', { cache: 'no-store' }).then(x => (x.ok ? x.json() : null)).catch(() => null); const fresh = new Set((r?.sessions || []).filter(x => !x.consented).map(x => x.id)); const bs = [...document.querySelectorAll('#lists .srow[data-route*=follow]')]; const b = bs.find(x => fresh.has(x.dataset.id)) || bs[0]; if (b) b.click(); return !!b; })()`);
  let asked = false;
  if (row) {
    asked = await page.waitForSelector('#consent[open]', { timeout: 5000 }).then(() => true, () => false);
    if (asked) {
      await sleep(500);
      step(`consent pop-up → ${await shot('3c-consent')}`);
      await page.click('#consent [data-act=watch]');
    }
  }
  if (!asked) { // no session asks (no narrator key, or consent on record)
    step(row ? 'the listed session needed no consent' : 'no session listed: a made-up session ID');
    if (!row) {
      // an ID this server doesn't know: the picker looks a few seconds, then says so and keeps it; never on to Pick the dev
      await page.fill('#sid', SESSION); await page.click('#byid button[type=submit]');
      const said = await page.waitForFunction(`/No session with that ID/.test(document.querySelector('#sid-hint')?.textContent || '')`, null, { timeout: 30000 }).then(() => true, () => false);
      if (!said || !(await page.evaluate<boolean>(`window.home.state === 'picker' && !document.querySelector('#home .col.setup')`))) errors.push('an unknown session ID: the picker should say "No session with that ID" and stay');
      step(`an unknown session ID → ${await shot('3d-unknown-id')}`);
    }
  }
  // Pick the dev: a listed session's; with none listed, the demo's (Back and Esc from it go to the menu)
  const viaDemo = !row;
  const intoSetup = async () => {
    if (viaDemo) { await page.click('[data-go=demo]'); return; }
    await page.click('[data-go=agent]');
    await page.waitForSelector('#sid', { timeout: 10000 });
    await page.waitForFunction(`!/Looking for sessions/.test(document.querySelector('#lists')?.textContent || 'Looking for sessions')`, null, { timeout: 30000 });
    await page.evaluate(`(() => { const b = document.querySelector('#lists .srow[data-route]'); if (b) b.click(); })()`); // consent is on record now
  };
  if (viaDemo) { await page.keyboard.press('Escape'); await page.waitForFunction(`window.home.state === 'main'`, null, { timeout: 5000 }); await intoSetup(); }
  await page.waitForSelector('#home .col.setup #start-go', { timeout: 10000 });
  await sleep(800);
  { const s = await page.evaluate<{ fault?: string }>(START_SEEN); if (s.fault) errors.push(`Pick the dev (${viaDemo ? 'the demo' : 'a session'}): ${s.fault}`); }
  step(`setup → ${await shot('4-setup')}`);
  // Back from Setup by Backspace (where it was opened from: the picker, or the menu for the demo), then into Setup again by the same way
  await page.keyboard.press('Backspace');
  await page.waitForFunction(`window.home.state === ${JSON.stringify(viaDemo ? 'main' : 'picker')}`, null, { timeout: 5000 });
  if (!viaDemo) { await page.keyboard.press('Escape'); await page.waitForFunction(`window.home.state === 'main'`, null, { timeout: 5000 }); }
  await intoSetup();
  await page.waitForSelector('#home .col.setup #start-go', { timeout: 10000 });
  // Settings
  await page.click('#home-gear');
  await page.waitForSelector('body.settings-open', { timeout: 5000 });
  await sleep(600);
  step(`settings → ${await shot('6-settings')}`);
  // the server's blocks (the narrator: provider, key, model): their group opens and scrolls into view
  await page.evaluate(`window.view.panel.reveal('narrator', 'Narrator')`);
  await sleep(400);
  step(`settings, the narrator → ${await shot('6b-settings-narrator')}`);
  await page.keyboard.press('Escape');
  await page.waitForFunction(`!document.body.classList.contains('settings-open')`, null, { timeout: 5000 });
  // back to the menu (Esc steps back: a session's Pick the dev to the picker, the demo's to the menu), then the demo
  await page.keyboard.press('Escape');
  if (!viaDemo) { await page.waitForSelector('#home .col.picker', { timeout: 5000 }); await page.keyboard.press('Escape'); }
  await page.waitForSelector('[data-go=scenes]', { timeout: 5000 });
  // Scenes: the blink to another scene (the menu re-skins), then back to the menu
  await page.click('[data-go=scenes]');
  await page.waitForSelector('.scene-list', { timeout: 5000 });
  const other = await page.evaluate<string | null>(`(() => { const b = [...document.querySelectorAll('.scene-list [data-scene]')].find(x => x.getAttribute('aria-current') !== 'true'); return b ? b.dataset.scene : null; })()`);
  if (other) {
    const tb = Date.now();
    await page.evaluate(PROBE_START);
    await page.click(`[data-scene="${other}"]`);
    await page.waitForFunction(`window.home.stage.skin.id === ${JSON.stringify(other)} && !document.querySelector('#cover.shut')`, null, { timeout: 120000 });
    await sleep(300);
    const rec = await page.evaluate<Rec[]>(PROBE_STOP), faults = [...switchFaults(rec), ...coverageFaults(rec)];
    errors.push(...faults);
    step(`blink to ${other} in ${((Date.now() - tb) / 1000).toFixed(1)} s: ${rec.length} frames, ${rec.filter(x => x.covered).length} fully covered, ${faults.length} faults`);
    await sleep(1500);
    step(`scenes after the blink → ${await shot('5-scenes-switched')}`);
  } else step('only one scene registered: no blink to test');
  // Back from Scenes by the button
  await page.click('#home-inner [data-act=back]');
  await page.waitForFunction(`window.home.state === 'main'`, null, { timeout: 5000 });
  await page.waitForSelector('[data-go=demo]', { timeout: 5000 });
  // the demo starts with the choice of who speaks: personality and voice (female or male), always shown
  await page.click('[data-go=demo]');
  await page.waitForSelector('#start-go', { timeout: 10000 });
  { const c = await page.evaluate<{ persona: string; voice: string; swear: string; all: number }>(`({ persona: document.querySelector('[data-persona][aria-checked=true]')?.getAttribute('aria-label') || '', voice: document.querySelector('[data-voice][aria-checked=true]')?.getAttribute('aria-label') || '', swear: document.querySelector('[data-swear][aria-checked=true]')?.getAttribute('aria-label') || '', all: document.querySelectorAll('[data-persona]').length + document.querySelectorAll('[data-voice]').length + document.querySelectorAll('[data-swear]').length })`);
    if (!/^(Happy|Grumpy)$/.test(c.persona) || !c.voice || !c.swear || c.all < 7) errors.push(`the demo's choice step: personality "${c.persona}", swearing "${c.swear}", voice "${c.voice}", ${c.all} options on screen`);
    step(`the demo's choice step: ${c.persona}, swearing ${c.swear}, ${c.voice}`); }
  await page.evaluate(PROBE_START);
  await tapStart(page, "the demo's Pick the dev", errors);
  await page.waitForFunction('window.player?.playing', null, { timeout: 60000 });
  await sleep(1500);
  { const rec = await page.evaluate<Rec[]>(PROBE_STOP), faults = [...handoffFaults(rec), ...coverageFaults(rec)]; errors.push(...faults); step(`hand-off into the demo: ${rec.length} frames, size ${rec[0]?.w}×${rec[0]?.h}, ${faults.length} faults`); }
  await page.waitForFunction(`!!document.querySelector('#home.away') && !document.body.classList.contains('in-menu')`, null, { timeout: 10000 });
  step(`demo started (${await page.evaluate<string>('location.pathname + location.search')})`);
  // captions show when the voice is heard: log when the voice starts and when a caption appears
  await page.evaluate(`(() => { const w = window; w.__skew = { voice: [], cap: [] }; const a = w.player.audio;
    const heard = a.onVoiceStart; a.onVoiceStart = (u) => { w.__skew.voice.push(performance.now()); heard?.(u); };
    const line = document.querySelector('#sub .line'); if (line) new MutationObserver(() => { const t = line.textContent.trim(); if (t && !t.startsWith('[')) w.__skew.cap.push(performance.now()); }).observe(line, { childList: true, characterData: true, subtree: true }); })()`);
  await sleep(3000);
  await page.evaluate(`(() => { const s = window.player.stage; s._render = s.pipe.render; s.pipe.render = () => {}; })()`);
  await page.waitForFunction(`window.player.t >= ${SECONDS}`, null, { timeout: SECONDS * 4000 + 60000 });
  await page.evaluate(`(() => { const s = window.player.stage; s.pipe.render = s._render; })()`);
  await sleep(1500);
  const res = await page.evaluate<{ t: number; overlaps: number; skipped: number }>(`(() => {
    const p = window.player, a = p.audio, now = a.ctx ? a.ctx.currentTime : 0;
    const iv = a.vlog.filter(r => r.kind !== 'skip').map(r => ({ ...r, end: r.end ?? now }));
    let overlaps = 0;
    for (let i = 0; i < iv.length; i++) for (let j = i + 1; j < iv.length; j++) if (Math.min(iv[i].end, iv[j].end) - Math.max(iv[i].start, iv[j].start) > 0.05) overlaps++;
    return { t: p.t, overlaps, skipped: a.vskipped };
  })()`);
  const sk = await page.evaluate<{ pairs: number; worst: number }>(`(() => { const k = window.__skew || { voice: [], cap: [] }; let worst = 0, pairs = 0;
    for (const v of k.voice) { const c = k.cap.reduce((b, x) => (Math.abs(x - v) < Math.abs(b - v) ? x : b), Infinity); if (Math.abs(c - v) < 2000) { pairs++; worst = Math.max(worst, Math.abs(c - v)); } }
    return { pairs, worst: Math.round(worst) }; })()`);
  step(sk.pairs ? `captions against the voice: ${sk.pairs} line(s), worst ${sk.worst} ms` : 'captions against the voice: no voice heard in this run (headless audio)');
  if (sk.pairs && sk.worst > 150) errors.push(`a caption ${sk.worst} ms away from its voice`);
  const p = await shot('7-watch');
  // "Previously on…": the card a returning viewer sees (a made-up recap; the demo has no earlier episode)
  await page.evaluate(`window.view.showRecap({ text: 'Previously on… (since you last watched, 2 h ago): 1 new ask (last: “make the totals round to the cent”), 4 edits, 3 commands, 1 failed. Now the dev is waiting for the boss.', midTurn: false, waiting: true, events: 40, previously: { since: Date.now() - 7200000, newEvents: 12, source: 'local' } })`);
  // the focus on its Watch holds the countdown (a slow screenshot must not outlast it: a card gone by itself leaves Esc
  // to the episode, rightly)
  await page.evaluate(`document.querySelector('#recap .rc-go')?.focus({ focusVisible: true })`);
  await sleep(600);
  step(`previously on → ${await shot('7b-previously')}`);
  // the card's Esc closes it (the episode stays); the next Esc goes back
  await page.keyboard.press('Escape');
  await page.waitForFunction(`!document.querySelector('#recap.on')`, null, { timeout: 5000 }).catch(() => errors.push('Esc did not close the "Previously on…" card'));
  if (await page.evaluate<boolean>(`document.body.classList.contains('in-menu')`)) errors.push('the card\'s Esc left the episode too');
  // back to the menu in this page: no wake screen, the tilt up, the menu again (and the episode stopped)
  await page.keyboard.press('Escape');
  await page.waitForFunction(`document.body.classList.contains('in-menu') && window.home.state === 'main' && !document.querySelector('#home.dozing') && !window.player.playing`, null, { timeout: 10000 });
  await sleep(2500);
  step(`back to the menu (${await page.evaluate<string>('location.pathname + location.search')}) → ${await shot('7c-back')}`);
  console.log(`${name} ${viewport.width}×${viewport.height}: wake → Start here → settings (status) → menu → picker → ${asked ? 'consent → ' : ''}the dev's choice → settings → scenes (blink) → demo played ${res.t.toFixed(1)} s in ${((Date.now() - t0) / 1000).toFixed(1)} s total, voice overlaps ${res.overlaps}, vocal skips ${res.skipped}, back to the menu, errors ${errors.length}${TOKEN ? '' : `, expected 401s ${expected401}`} → ${p}`);
  for (const e of errors) console.log(`  ${e}`);
  if (errors.length || res.overlaps || res.t < 1) failed = true;
  await ctx.close(); // a page left running slows the next one (software GL)
}
// signed out (no cookie): Watch my agent shows one sign-in card and no pairing or ID box; Back works by
// the button and by Esc
for (const [name, viewport] of part('signedout') ? [['phone', { width: 390, height: 760 }], ['desk', { width: 1280, height: 720 }]] as const : []) {
  if (process.env.VIEWS && !process.env.VIEWS.split(',').includes(name)) continue;
  const ctx = await browser.newContext({ viewport, deviceScaleFactor: 1 });
  await ctx.routeWebSocket?.(/.*/, () => {});
  const page = await ctx.newPage();
  const errors: string[] = [];
  page.on('pageerror', (e: Error) => errors.push(`pageerror: ${e.message}`));
  await page.addInitScript?.(() => { try { localStorage.setItem('agent-pov-setup-seen-v1', '1'); } catch { /* */ } });
  await page.goto(`${BASE}/?scene=nightshift`);
  await page.waitForSelector('#wake', { timeout: 120000 });
  await page.mouse.click(viewport.width - 40, viewport.height / 3);
  await page.waitForSelector('[data-go=agent]', { timeout: 30000 });
  await page.click('[data-go=agent]');
  await page.waitForSelector('#home .col.signin .token-note', { timeout: 10000 });
  const extra = await page.evaluate<number>(`document.querySelectorAll('#home-inner #pair-go, #home-inner #sid, #home-inner #lists').length`);
  if (extra) errors.push(`signed out, the picker still offers ${extra} thing(s) that can't work`);
  const p = join(out, `smoke-9-signed-out-${name}.png`);
  await page.screenshot({ path: p, timeout: 180000 });
  await page.click('#home-inner [data-act=back]');
  await page.waitForFunction(`window.home.state === 'main'`, null, { timeout: 5000 }).catch(() => errors.push('signed out: Back (the button) did not go back'));
  await page.click('[data-go=agent]');
  await page.waitForSelector('#home .col.signin', { timeout: 10000 });
  await page.keyboard.press('Escape');
  await page.waitForFunction(`window.home.state === 'main'`, null, { timeout: 5000 }).catch(() => errors.push('signed out: Esc did not go back'));
  console.log(`signed out ${name}: one sign-in card, Back by button and Esc: errors ${errors.length} → ${p}`);
  for (const e of errors) console.log(`  ${e}`);
  if (errors.length) failed = true;
  await ctx.close();
}
// a deep link in a browser without the cookie: the friendly token screen, no errors but the expected 401s
if (part('token') && (!process.env.VIEWS || process.env.VIEWS.split(',').includes('phone'))) {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 760 }, deviceScaleFactor: 2 });
  await ctx.routeWebSocket?.(/.*/, () => {});
  const page = await ctx.newPage();
  const errors: string[] = [];
  page.on('pageerror', (e: Error) => errors.push(`pageerror: ${e.message}`));
  page.on('response', (r: { status(): number; url(): string }) => { if (r.status() >= 400 && !(r.status() === 401 && /\/api\//.test(r.url()))) errors.push(`HTTP ${r.status()}: ${r.url()}`); });
  await page.goto(`${BASE}/live/claude%3Asmoke-test%2Fno-cookie`);
  await page.waitForSelector('#token-screen', { timeout: 120000 });
  const p = join(out, 'smoke-8-token-phone.png');
  await page.screenshot({ path: p, timeout: 180000 });
  console.log(`token screen on a deep link without the cookie: errors ${errors.length} → ${p}`);
  for (const e of errors) console.log(`  ${e}`);
  if (errors.length) failed = true;
}
// the keyboard, everywhere: the arrows win over a resting mouse; they reach every row and chip; Scenes
// ("a few": a tick toggled by Space), Settings (rows, a value changed by →) and the music panel; Esc backs out
if (part('keys') && (!process.env.VIEWS || process.env.VIEWS.split(',').includes('desk'))) {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 720 }, deviceScaleFactor: 1 });
  await ctx.routeWebSocket?.(/.*/, () => {});
  const page = await ctx.newPage();
  const errors: string[] = [];
  page.on('pageerror', (e: Error) => errors.push(`pageerror: ${e.message}`));
  await page.addInitScript?.(() => { try { localStorage.setItem('agent-pov-setup-seen-v1', '1'); } catch { /* */ } });
  await page.goto(`${BASE}/?scene=nightshift${TOKEN ? `&token=${encodeURIComponent(TOKEN)}` : ''}`);
  await page.waitForSelector('#wake', { timeout: 180000 });
  await page.keyboard.press('Enter');
  await page.waitForSelector('#home-inner .menu .item', { timeout: 60000 });
  await sleep(600);
  const act = () => page.evaluate<string>(`(() => { const a = document.activeElement; return a ? (a.id || a.dataset.go || a.dataset.row || a.dataset.scene || a.dataset.tick || a.dataset.v || a.dataset.act || a.dataset.mood || a.className || a.tagName) + '@' + (a.closest('#settings') ? 'settings' : a.closest('#music-pop') ? 'music' : a.closest('#home') ? 'home' : 'page') : 'none'; })()`);
  const key = async (k: string) => { await page.keyboard.press(k); await sleep(120); };
  // 1. a resting mouse over a row never pulls the selection back from the arrows
  const box = await page.evaluate<{ x: number; y: number }>(`(() => { const r = document.querySelector('[data-go=scenes]').getBoundingClientRect(); return { x: r.x + 20, y: r.y + r.height / 2 }; })()`);
  await page.mouse.move(box.x, box.y);
  await sleep(200);
  await key('ArrowDown'); await sleep(500);
  if ((await act()).startsWith('scenes@')) errors.push('the arrow lost to the resting mouse (the selection went back under the cursor)');
  // 2. the arrows reach every row and the corner's chips
  const seen = new Set<string>();
  for (let i = 0; i < 12; i++) { seen.add(await act()); await key('ArrowDown'); }
  for (const want of ['demo@home', 'scenes@home', 'home-music@home', 'home-gear@home']) if (![...seen].some(x => x === want)) errors.push(`the arrows never reached ${want} (saw ${[...seen].join(', ')})`);
  // 3. Scenes, "a few": → on the mode chips (One · A few · Shuffle), ↓ to a tick, Space toggles it, Esc back
  await page.waitForFunction(`window.home.state === 'main'`, null, { timeout: 10000 }).catch(() => {});
  await page.evaluate(`document.querySelector('[data-go=scenes]').focus()`); await key('Enter');
  const scenesOpen = await page.waitForSelector('#home-inner .modes [data-mode]', { timeout: 20000 }).then(() => true, async () => { errors.push(`Scenes: Enter did not open it (state ${await page.evaluate<string>('window.home.state')}, focus ${await act()})`); return false; });
  if (scenesOpen) {
    if ((await page.evaluate<number>(`document.querySelectorAll('#home-inner .modes [data-mode]').length`)) !== 3) errors.push('Scenes: the three modes are not all on show');
    for (let i = 0; i < 4 && !(await page.evaluate<boolean>(`document.querySelector('#home-inner .modes [aria-checked=true]')?.dataset.mode === 'some'`)); i++) { await page.evaluate(`document.querySelector('#home-inner .modes [aria-checked=true]').focus()`); await key('ArrowRight'); }
    if (!(await page.evaluate<boolean>(`document.activeElement?.dataset?.mode === 'some'`))) errors.push('Scenes: → did not leave the focus on the chosen mode');
    let tick = '';
    for (let i = 0; i < 6 && !tick; i++) { await key('ArrowDown'); const a = await act(); if (/@home$/.test(a) && await page.evaluate<boolean>(`!!document.activeElement?.dataset?.tick`)) tick = a; }
    if (!tick) errors.push('Scenes, a few: the arrows never reached a scene tick');
    else {
      const before = await page.evaluate<string>(`document.activeElement.getAttribute('aria-pressed')`);
      await key(' ');
      const after = await page.evaluate<string>(`document.activeElement?.getAttribute('aria-pressed')`);
      if (before === after) errors.push('Scenes, a few: Space did not toggle the tick');
    }
    await key('Escape');
    await page.waitForFunction(`window.home.state === 'main'`, null, { timeout: 5000 }).catch(() => errors.push('Scenes: Esc did not go back'));
  }
  // 4. Settings: open from the chip, ↓ moves between rows, → changes a value, Esc closes
  await page.evaluate(`document.getElementById('home-gear').focus()`); await key('Enter');
  await page.waitForFunction(`document.body.classList.contains('settings-open')`, null, { timeout: 5000 }).catch(() => errors.push('Settings: Enter on the chip did not open it'));
  const rows = new Set<string>();
  let changed = false;
  for (let i = 0; i < 40 && (!changed || rows.size < 5); i++) {
    await key('ArrowDown'); const a = await act(); rows.add(a); if (process.env.DEBUG_KEYS) console.log(`    settings ↓ ${a}`);
    if (!a.endsWith('@settings')) { errors.push(`Settings: ↓ left the panel (${a})`); break; }
    if (!changed && await page.evaluate<boolean>(`document.activeElement?.closest('.seg') != null && document.activeElement.parentElement.children.length > 1`)) {
      const v0 = await page.evaluate<string>(`document.activeElement.dataset.v`); await key('ArrowRight');
      changed = (await page.evaluate<string>(`document.activeElement.dataset.v`)) !== v0 && await page.evaluate<boolean>(`document.activeElement.getAttribute('aria-checked') === 'true'`);
      await key('ArrowLeft'); // put it back
    }
  }
  if (rows.size < 3) errors.push(`Settings: ↓ reached only ${rows.size} controls`);
  if (!changed) errors.push('Settings: → never changed a value');
  await key('Escape');
  await page.waitForFunction(`!document.body.classList.contains('settings-open')`, null, { timeout: 5000 }).catch(() => errors.push('Settings: Esc did not close it'));
  // 5. the music panel: opens from the chip, the arrows move inside it, Esc closes it
  await page.evaluate(`document.getElementById('home-music').focus()`); await key('Enter');
  await page.waitForSelector('#music-pop:not([hidden])', { timeout: 5000 }).catch(() => errors.push('Music: Enter on the chip did not open it'));
  const m1 = await act(); await key('ArrowRight'); const m2 = await act();
  if (!m2.endsWith('@music') || m1 === m2) errors.push(`Music: the arrows did not move inside the panel (${m1} → ${m2})`);
  await key('Escape');
  if (!(await page.evaluate<boolean>(`document.getElementById('music-pop').hidden`))) errors.push('Music: Esc did not close it');
  console.log(`keyboard walk: menu (${seen.size} stops), Scenes a few, Settings (${rows.size} rows), music: errors ${errors.length}`);
  for (const e of errors) console.log(`  ${e}`);
  if (errors.length) failed = true;
  await ctx.close();
}
// phones: real phone screens with the browser's toolbars shown and hidden, portrait and landscape. The menu
// shows the laptop above its band; Pick the dev shows Start without scrolling; an episode fits the screen exactly
// (nothing scrolls, the bar is whole and on screen); every bar button is a real tap target.
if (part('phones')) {
  const PHONES: Array<[string, number, number]> = [['iphone-bars', 390, 664], ['iphone', 390, 844], ['iphone-max', 430, 932], ['iphone-small', 375, 667], ['android-bars', 412, 783], ['android', 412, 915], ['android-small', 360, 780], ['landscape', 844, 390], ['landscape-small', 667, 375]];
  for (const [name, width, height] of PHONES.filter(([n]) => !process.env.PHONES || process.env.PHONES.split(',').includes(n))) { // PHONES=iphone,landscape: some sizes only
    const ctx = await browser.newContext({ viewport: { width, height }, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
    await ctx.routeWebSocket?.(/.*/, () => {});
    const page = await ctx.newPage(), errors: string[] = [];
    page.on('pageerror', (e: Error) => errors.push(e.message));
    await page.addInitScript?.(() => { try { localStorage.setItem('agent-pov-setup-seen-v1', '1'); } catch { /* */ } });
    for (const scene of ['nightshift', 'orbital']) {
      await page.goto(`${BASE}/?scene=${scene}${TOKEN ? `&token=${encodeURIComponent(TOKEN)}` : ''}`);
      await page.waitForSelector('#wake', { timeout: 180000 });
      await page.mouse.click(width / 2, height / 4);
      await page.waitForSelector('#home-inner .menu .item', { timeout: 60000 });
      // the wake's blend into the menu shot has ended (rig time: software GL runs it slowly), then the picture settles above the band
      await page.waitForFunction(`(() => { const r = window.view.stage.rig, P = r.path; return !P || r.t - P.t0 > (P.p.blendIn || 0) + 0.2; })()`, null, { timeout: 120000 }).catch(() => {});
      await sleep(2500);
      const m = await page.evaluate<{ scroll: number; screenBottom: number | null; bandTop: number | null }>(`(() => {
        const st = window.view.stage, r = st.rig, cam = st.camera, host = st.host.getBoundingClientRect();
        const band = [...document.querySelectorAll('#home .col')].map(e => e.getBoundingClientRect()).find(b => b.height > 0);
        const p = r.screen ? r.screen.bottom.clone().project(cam) : null;
        return { scroll: document.documentElement.scrollHeight - innerHeight, screenBottom: p ? Math.round(host.top + (1 - p.y) / 2 * host.height) : null, bandTop: band ? Math.round(band.top) : null };
      })()`);
      if (m.scroll > 1) errors.push(`${scene} menu scrolls by ${m.scroll} px`);
      if (width < height && m.screenBottom != null && m.bandTop != null && m.screenBottom > m.bandTop + 4) errors.push(`${scene} menu: the laptop's screen ends ${m.screenBottom - m.bandTop} px under the band`);
      // every menu item in view without scrolling the column (a phone sideways too); upright, the room keeps 40 % or more
      const fit = await page.evaluate<{ out: string[]; scrolled: boolean }>(`(() => { const inner = document.getElementById('home-inner');
        return { out: [...document.querySelectorAll('#home-inner .menu .item')].filter(e => { const r = e.getBoundingClientRect(); return r.top < 0 || r.bottom > innerHeight + 0.5; }).map(e => e.textContent.trim()),
          scrolled: !!inner && inner.scrollHeight > inner.clientHeight + 2 }; })()`);
      if (fit.out.length || fit.scrolled) errors.push(`${scene} menu: ${fit.out.length ? `out of view: ${fit.out.join(', ')}` : 'the column scrolls'}`);
      if (width < height && m.bandTop != null && m.bandTop < height * 0.4) errors.push(`${scene} menu: the room keeps only ${Math.round(100 * m.bandTop / height)} % of the height`);
    }
    // Settings on a touch screen: every control at least 44 px tall (a switch counts by its row, its label)
    if (name === 'iphone' || name === 'landscape') {
      await page.evaluate(`window.view.panel.open()`); await sleep(500);
      await page.evaluate(`document.querySelectorAll('#settings .sec[aria-expanded=false]').forEach(b => b.click())`); await sleep(400);
      const small = await page.evaluate<string[]>(`[...document.querySelectorAll('#settings .set-body :is(button, input, select, textarea, a[href])')].filter(e => e.offsetParent !== null && e.getClientRects().length)
        .filter(e => { const r = e.getBoundingClientRect(), row = e.closest('label.toggle, label.vol'); return r.height < 43.5 && !(row && row.getBoundingClientRect().height >= 43.5); })
        .map(e => (e.id || e.textContent.trim() || e.getAttribute('aria-label') || e.tagName).slice(0, 30) + ' ' + Math.round(e.getBoundingClientRect().height) + ' px')`);
      if (small.length) errors.push(`Settings: ${small.length} control(s) under 44 px: ${small.slice(0, 8).join(', ')}`);
      await page.evaluate(`window.view.panel.close()`); await sleep(300);
    }
    // the demo's address opens its choice step (never straight into playing); Start plays it
    await page.goto(`${BASE}/?demo${TOKEN ? `&token=${encodeURIComponent(TOKEN)}` : ''}`);
    await page.waitForSelector('#start-go', { timeout: 120000 });
    await tapStart(page, "/?demo's Pick the dev", errors);
    await page.waitForFunction('!document.body.classList.contains("in-menu") && window.player?.playing', null, { timeout: 60000 }).catch(() => errors.push('/?demo: Start did not play the demo'));
    await sleep(3000);
    // the watch bar and the face's pop-up: contrast (the bar's own tokens, the same in every scene)
    await contrastCheck(page, `clip ${name} bar episode`);
    await page.evaluate(`document.getElementById('who-btn')?.click()`); await sleep(400);
    await contrastCheck(page, `clip ${name} bar who-pop-up`);
    for (const k of ['persona', 'voice']) { const n = await page.evaluate<number>(`document.querySelectorAll('#who-pop [data-key=${k}][aria-checked=true]').length`); if (n !== 1) { console.log(`phones ${name}: the face's pop-up shows ${n} ${k} chosen, not one`); failed = true; } }
    await page.keyboard.press('Escape'); await sleep(200);
    const e = await page.evaluate<{ scroll: number; barOut: number; small: string[] }>(`(() => {
      const bar = document.querySelector('#bar').getBoundingClientRect();
      const small = [...document.querySelectorAll('#bar button')].filter(b => b.offsetParent).map(b => [b.id || b.className, b.getBoundingClientRect()]).filter(([, r]) => r.height < 43 || r.width < 43 || r.bottom > innerHeight + 1 || r.right > innerWidth + 1).map(([n]) => String(n));
      return { scroll: document.documentElement.scrollHeight - innerHeight, barOut: Math.round(bar.bottom - innerHeight), small };
    })()`);
    if (e.scroll > 1) errors.push(`episode scrolls by ${e.scroll} px`);
    if (e.barOut > 1) errors.push(`episode: the bar ends ${e.barOut} px under the screen`);
    if (e.small.length) errors.push(`episode: bar buttons too small or off screen: ${e.small.join(', ')}`);
    console.log(`phones ${name} ${width}×${height}: ${errors.length ? errors.join('; ') : 'menu shows the laptop above the band and every item in view, the episode fits, tap targets ok'}`);
    if (errors.length) failed = true;
    await ctx.close();
  }
}

// a phone's back gesture (the browser's Back): the Library → the menu, Settings → shut, the demo → the menu, then
// Back from the menu leaves the app (no trap)
if (part('back')) {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
  await ctx.routeWebSocket?.(/.*/, () => {});
  const page = await ctx.newPage(), errors: string[] = [];
  page.on('pageerror', (e: Error) => errors.push(e.message));
  await page.addInitScript?.(() => { try { localStorage.setItem('agent-pov-setup-seen-v1', '1'); } catch { /* */ } });
  await page.goto(`${BASE}/?scene=nightshift${TOKEN ? `&token=${encodeURIComponent(TOKEN)}` : ''}`);
  await page.waitForSelector('#wake', { timeout: 180000 });
  await page.mouse.click(195, 200);
  await page.waitForSelector('#home-inner .menu .item', { timeout: 60000 }); await sleep(1500);
  const back = async (what: string, until: string) => { await page.evaluate('history.back()'); await page.waitForFunction(until, null, { timeout: 20000 }).catch(() => errors.push(`Back from ${what} did not land where it should (${until})`)); await sleep(500); };
  await page.evaluate(`document.querySelector('[data-go=library]').click()`); await page.waitForFunction(`window.home.state === 'library'`, null, { timeout: 10000 });
  await back('the Library', `window.home.state === 'main'`);
  await page.evaluate(`document.getElementById('home-gear').click()`); await page.waitForFunction(`document.body.classList.contains('settings-open')`, null, { timeout: 5000 });
  await back('Settings', `!document.body.classList.contains('settings-open') && window.home.state === 'main'`);
  await page.evaluate(`document.querySelector('[data-go=demo]').click()`); await page.waitForSelector('#start-go', { timeout: 60000 }); await sleep(800);
  await page.evaluate(`document.getElementById('start-go').click()`);
  await page.waitForFunction('window.player?.playing && !document.body.classList.contains("in-menu")', null, { timeout: 90000 }).catch(() => errors.push('the demo did not start'));
  await page.evaluate(`window.view.panel.open()`); await sleep(400);
  await back('Settings over the demo', `!document.body.classList.contains('settings-open') && !document.body.classList.contains('in-menu')`);
  await back('the demo', `document.body.classList.contains('in-menu') && window.home.state === 'main' && !window.player.playing && location.pathname + location.search === '/'`);
  // the page was opened from a blank tab: Back from the menu leaves the app for it (the page's own document goes)
  await page.evaluate(`window.__stay = 1; history.back()`); await sleep(2500);
  const stayed = await page.evaluate<boolean>(`window.__stay === 1`).catch(() => false);
  if (stayed) errors.push('Back from the menu did not leave the app');
  console.log(`back: ${errors.length ? errors.join('; ') : 'the Library, Settings, Settings over the demo, the demo: each Back one step to the menu; from the menu Back leaves'}`);
  if (errors.length) failed = true;
  await ctx.close();
}

// nothing jumps when text changes: step through every option of the main menu and of the choice step, at a
// phone and a desktop width, and fail if anything around it moves (a description, a blurb, a preview)
if (part('nojump')) {
  const boxes = `(() => [...document.querySelectorAll('#home .menu .item, #home .foot, #home .picks .pick, #home #persona-blurb, #home #preview, #home #start-go, #home #cost, #home .mode-hint, #home .scene-list')].filter(e => e.getBoundingClientRect().height).map(e => { const r = e.getBoundingClientRect(), sc = document.getElementById('home-inner')?.scrollTop ?? 0; return [e.id || e.dataset.go || e.dataset.persona || e.dataset.voice || e.className, Math.round((r.top + sc) * 2) / 2, Math.round(r.height * 2) / 2, Math.round(r.left * 2) / 2]; }))()`;
  for (const [name, width, height] of [['phone', 390, 844], ['desk', 1280, 860]] as Array<[string, number, number]>) {
    const ctx = await browser.newContext({ viewport: { width, height }, deviceScaleFactor: 1 });
    await ctx.routeWebSocket?.(/.*/, () => {});
    const page = await ctx.newPage(), moved: string[] = [];
    await page.addInitScript?.(() => { try { localStorage.setItem('agent-pov-setup-seen-v1', '1'); } catch { /* */ } });
    await page.goto(`${BASE}/?scene=nightshift${TOKEN ? `&token=${encodeURIComponent(TOKEN)}` : ''}`);
    await page.waitForSelector('#wake', { timeout: 180000 }); await page.keyboard.press('Enter');
    await page.waitForSelector('#home-inner .menu .item', { timeout: 60000 }); await sleep(1500);
    // the layout once it has settled (two equal snapshots 200 ms apart): an animation is not a jump, a jump stays
    // every finite animation done first (a staggered entry waits in its delay without moving), then two equal snapshots
    const calm = `Promise.race([Promise.all(document.getAnimations().filter(a => a.effect?.getTiming().iterations !== Infinity).map(a => a.finished.catch(() => {}))), new Promise(r => setTimeout(r, 8000))])`;
    const settled = async () => { await page.evaluate(calm); let a = await page.evaluate<unknown[][]>(boxes); for (let i = 0; i < 20; i++) { await sleep(200); const b = await page.evaluate<unknown[][]>(boxes); if (JSON.stringify(a) === JSON.stringify(b)) return b; a = b; } return a; };
    const same = (a: unknown[][], b: unknown[][], what: string) => { const k = (x: unknown[][]) => JSON.stringify(x); if (k(a) !== k(b)) moved.push(`${what}: ${b.map((x, i) => [x, a[i] ?? []] as const).filter(([x, y]) => k([x]) !== k([y])).map(([x, y]) => `${x[0]} ${JSON.stringify(y.slice(1))}→${JSON.stringify(x.slice(1))}`).slice(0, 4).join(', ')}`); };
    // the main menu: every item in turn
    const base = await settled();
    const n = await page.evaluate<number>(`document.querySelectorAll('#home .menu .item').length`);
    for (let i = 0; i < n + 1; i++) { await page.keyboard.press('ArrowDown'); same(base, await settled(), `menu, step ${i + 1}`); }
    // the choice step: every personality, swearing choice and voice
    await page.click('[data-go=demo]'); await page.waitForSelector('#start-go', { timeout: 10000 }); await sleep(800);
    const b2 = await settled();
    for (const sel of ['[data-persona]', '[data-swear]', '[data-voice]']) {
      const k = await page.evaluate<number>(`document.querySelectorAll('${sel}').length`);
      for (let i = 0; i < k * 2; i++) { await page.evaluate(`document.querySelectorAll('${sel}')[${i % k}].click()`); same(b2, await settled(), `choice step, ${sel} ${i % k}`); }
    }
    for (let i = 0; i < 6; i++) { await page.evaluate(`document.getElementById('preview-next')?.click()`); same(b2, await settled(), 'choice step, another preview'); }
    console.log(`nojump ${name} ${width}×${height}: ${moved.length ? moved.slice(0, 4).join('; ') : 'nothing moved'}`);
    if (moved.length) failed = true;
    await ctx.close();
  }
}

// the menu's top bar never covers the column (its title, its rows): every scene's skin at a short laptop window,
// two desktops, a phone and a phone held sideways, with the longest labels the bar can show ("Sound: Ambience",
// a set time). The bar stays on one row; where its words don't fit beside the column it shows its icons only.
if (part('overlap')) {
  const scenes = process.env.OVERLAP === 'first' ? SCENES.slice(0, 1) : SCENES;
  const CHECK = `(() => {
    const chips = [...document.querySelectorAll('#home .corner .chip')].filter(c => c.getClientRects().length).map(c => c.getBoundingClientRect());
    const hit = (a, r) => a.left < r.right - 0.5 && r.left < a.right - 0.5 && a.top < r.bottom - 0.5 && r.top < a.bottom - 0.5;
    const out = [];
    for (const sel of ['#home .col', '#home .title', '#home .head', '#home .item']) for (const e of document.querySelectorAll(sel)) { const r = e.getBoundingClientRect(); if (r.width && chips.some(c => hit(c, r))) out.push('the top bar covers ' + sel); }
    if (new Set(chips.map(c => Math.round(c.top))).size > 1) out.push('the top bar wraps onto ' + new Set(chips.map(c => Math.round(c.top))).size + ' rows');
    const words = chips.length && getComputedStyle(document.querySelector('#home .corner .chip > span')).display !== 'none';
    return { out: [...new Set(out)], words };
  })()`;
  for (const [name, width, height, touch] of [['laptop', 1000, 617, false], ['desk', 1280, 720, false], ['wide', 1440, 900, false], ['phone', 390, 844, true], ['sideways', 844, 390, true]] as Array<[string, number, number, boolean]>) {
    for (const scene of scenes) {
      const ctx = await browser.newContext({ viewport: { width, height }, deviceScaleFactor: 1, ...(touch ? { hasTouch: true, isMobile: true } : {}) });
      await ctx.routeWebSocket?.(/.*/, () => {});
      const page = await ctx.newPage();
      await page.addInitScript?.(() => { try { localStorage.setItem('agent-pov-setup-seen-v1', '1'); const s = JSON.parse(localStorage.getItem('agent-pov-settings-v1') || '{}'); s.layers = 'ambience'; s.clock = '18:30'; localStorage.setItem('agent-pov-settings-v1', JSON.stringify(s)); } catch { /* */ } });
      await page.goto(`${BASE}/?scene=${scene}${TOKEN ? `&token=${encodeURIComponent(TOKEN)}` : ''}`);
      await page.waitForSelector('#wake', { timeout: 180000 });
      await page.keyboard.press('Enter');
      await page.waitForSelector('#home-inner .menu .item', { timeout: 60000 });
      await page.evaluate('document.fonts.ready'); await sleep(1200);
      const main = await page.evaluate<{ out: string[]; words: boolean }>(CHECK);
      // a wider column (the Library) leaves the bar less room
      await page.evaluate(`window.home?.showLibrary()`); await sleep(1200);
      const lib = await page.evaluate<{ out: string[]; words: boolean }>(CHECK);
      const faults = [...main.out.map(x => `menu: ${x}`), ...lib.out.map(x => `library: ${x}`)];
      console.log(`overlap ${name} ${width}×${height} ${scene}: ${faults.length ? faults.join('; ') : `clear (bar ${main.words ? 'with words' : 'icons only'})`}`);
      if (faults.length) failed = true;
      await ctx.close();
    }
  }
}
// the menu covers the whole viewport at every size: a large desktop, an ultra-wide, a tall window and a
// phone; COVER=all walks every scene, else the first one only (software GL is slow at 2560 px)
if (part('cover')) {
  const scenes = process.env.COVER === 'all' ? SCENES : SCENES.slice(0, 1);
  for (const [name, viewport] of [['desk-2560', { width: 2560, height: 1440 }], ['ultrawide', { width: 3440, height: 1440 }], ['tall', { width: 1000, height: 1400 }], ['phone', { width: 390, height: 844 }]] as const) {
    for (const scene of scenes) {
      const ctx = await browser.newContext({ viewport, deviceScaleFactor: 1 });
      await ctx.routeWebSocket?.(/.*/, () => {});
      const page = await ctx.newPage();
      await page.addInitScript?.(() => { try { localStorage.setItem('agent-pov-setup-seen-v1', '1'); } catch { /* */ } });
      await page.goto(`${BASE}/?scene=${scene}${TOKEN ? `&token=${encodeURIComponent(TOKEN)}` : ''}`);
      await page.waitForSelector('#wake', { timeout: 180000 });
      await page.keyboard.press('Enter');
      await page.waitForSelector('#home-inner .menu .item', { timeout: 60000 });
      await page.evaluate(PROBE_START);
      await page.waitForFunction('window.__rec.length >= 8', null, { timeout: 120000 });
      const rec = await page.evaluate<Rec[]>(PROBE_STOP), faults = coverageFaults(rec);
      if (scene === scenes[0]) await page.screenshot({ path: join(out, `smoke-10-cover-${name}.png`), timeout: 180000 });
      console.log(`coverage ${name} ${scene}: ${rec.length} frames, ${faults.length ? faults.join('; ') : 'covered'}`);
      if (faults.length) failed = true;
      await ctx.close();
    }
  }
}
if (part('clip')) {
  const scenes = process.env.CLIP_SCENES ? process.env.CLIP_SCENES.split(',') : process.env.CLIP === 'first' ? SCENES.slice(0, 1) : SCENES;
  for (const [name, width, height] of [['phone', 390, 844], ['desk', 1280, 860], ['narrow', 700, 500], ['tablet', 768, 1024], ['sideways', 844, 390]] as Array<[string, number, number]>) {
    for (const scene of name === 'phone' || name === 'desk' ? scenes : scenes.slice(0, 1)) {
      const ctx = await browser.newContext({ viewport: { width, height }, deviceScaleFactor: 1 });
      await ctx.routeWebSocket?.(/.*/, () => {});
      const page = await ctx.newPage();
      await page.addInitScript?.(() => { try { localStorage.setItem('agent-pov-setup-seen-v1', '1'); } catch { /* */ } });
      await page.goto(`${BASE}/?scene=${scene}${TOKEN ? `&token=${encodeURIComponent(TOKEN)}` : ''}`);
      await page.waitForSelector('#wake', { timeout: 180000 });
      const before = clippedAll.length, at = (s: string) => `clip ${name} ${scene} ${s}`;
      const calm = async () => { await page.evaluate(`Promise.race([Promise.all(document.getAnimations().filter(a => a.effect?.getTiming().iterations !== Infinity).map(a => a.finished.catch(() => {}))), new Promise(r => setTimeout(r, 6000))])`); await sleep(200); };
      await clipCheck(page, at('wake'));
      await page.keyboard.press('Enter');
      await page.waitForSelector('#home-inner .menu .item', { timeout: 60000 }); await calm();
      await clipCheck(page, at('menu')); await contrastCheck(page, at('menu')); await focusCheck(page, at('menu'));
      for (const pop of ['#home-sound', '#home-time', '#home-music']) {
        await page.evaluate(`document.querySelector('${pop}')?.click()`); await calm();
        await clipCheck(page, at(`menu ${pop.slice(6)} pop-up`)); await contrastCheck(page, at(`menu ${pop.slice(6)} pop-up`));
        await page.keyboard.press('Escape'); await sleep(200);
      }
      await page.evaluate(`document.querySelector('[data-go=scenes]')?.click()`); await calm();
      await clipCheck(page, at('scenes')); await contrastCheck(page, at('scenes'));
      await page.keyboard.press('Escape'); await calm();
      await page.evaluate(`document.querySelector('[data-go=demo]')?.click()`); await page.waitForSelector('#start-go', { timeout: 10000 }); await calm();
      await clipCheck(page, at('choice step')); await contrastCheck(page, at('choice step')); await focusCheck(page, at('choice step'));
      for (const k of ['persona', 'voice']) { const n = await page.evaluate<number>(`document.querySelectorAll('#home [data-${k}][aria-checked=true]').length`); if (n !== 1) { clippedAll.push(`${at('choice step')}: [data-${k}]: ${n} chosen, not one`); failed = true; } }
      await page.evaluate(`document.querySelector('#home-gear')?.click()`); await calm();
      await page.evaluate(`document.querySelectorAll('#settings .sec[aria-expanded=false]').forEach(b => b.click())`); await sleep(250);
      // no personality or voice in Settings: they are chosen in "Pick the dev" (checked just before) and the face button
      for (const k of ['persona', 'voice']) { const n = await page.evaluate<number>(`document.querySelectorAll('#settings [aria-labelledby=set-${k}-label]').length`); if (n !== 0) { clippedAll.push(`${at('settings')}: #settings has a ${k} row`); failed = true; } }
      for (const sec of await page.evaluate<number>(`document.querySelectorAll('#settings section.group').length`).then(n => [...Array(n).keys()])) {
        await page.evaluate(`document.querySelectorAll('#settings section.group')[${sec}]?.scrollIntoView({ block: 'start' })`); await sleep(250);
        await clipCheck(page, at(`settings ${sec + 1}`)); await contrastCheck(page, at(`settings ${sec + 1}`));
      }
      // the Library: each tab, cut-off text and contrast
      await page.keyboard.press('Escape'); await sleep(400);
      for (const tab of ['past', 'starred', 'clips']) {
        await page.evaluate(`window.home?.showLibrary('${tab}')`); await page.waitForSelector('#lib-list', { timeout: 10000 }).catch(() => {}); await calm();
        await clipCheck(page, at(`library ${tab}`)); await contrastCheck(page, at(`library ${tab}`));
      }
      // a session opens to its views by keyboard (Enter), a view's Enter offers the two ways to play; views are never
      // counted and never called viewings (with saved data: a server with none shows the empty Library above)
      await page.evaluate(`window.home?.showLibrary('past')`); await page.waitForSelector('#lib-list p, #lib-list [data-session]', { timeout: 10000 }).catch(() => {}); await calm();
      { const words = await page.evaluate<string>(`document.querySelector('#lib-list')?.textContent || ''`);
        if (/viewing|\b\d+ views?\b/i.test(words)) { clippedAll.push(`${at('library')}: counts or "viewing": ${words.slice(0, 120)}`); failed = true; } }
      if (await page.evaluate<boolean>(`!!document.querySelector('#lib-list [data-session]')`)) {
        await page.evaluate(`document.querySelector('#lib-list [data-session]').focus()`); await page.keyboard.press('Enter'); await sleep(300);
        const n = await page.evaluate<number>(`document.querySelector('#lib-list [data-session]').getAttribute('aria-expanded') === 'true' ? document.querySelectorAll('#lib-list .lib-views:not([hidden]) [data-view]').length : -1`);
        if (n < 1) { clippedAll.push(`${at('library')}: Enter on a session did not open its views`); failed = true; }
        else {
          await clipCheck(page, at('library views')); await contrastCheck(page, at('library views'));
          await page.evaluate(`document.querySelector('#lib-list .lib-views:not([hidden]) [data-view]').focus()`); await page.keyboard.press('Enter'); await sleep(300);
          if (!(await page.evaluate<boolean>(`document.activeElement?.matches('.replay-how [data-full="0"]') && !!document.querySelector('.replay-how [data-full="1"]')`))) { clippedAll.push(`${at('library')}: a view's Enter did not offer Skip the waits / Full`); failed = true; }
        }
      }
      console.log(`clipped ${name} ${scene}: ${clippedAll.length - before ? `${clippedAll.length - before} cut` : 'nothing cut'}`);
      await ctx.close();
    }
  }
}
// full screen from the watch bar: the whole page goes full screen, so Settings, the pop-ups and a dialog open over
// it and take clicks (a hit test at each one's middle finds it), in Chromium and WebKit, at a desktop and a phone size
if (part('fullscreen')) {
  const HIT = `((sel) => { const e = document.querySelector(sel); if (!e || !e.getClientRects().length) return 'not shown'; const r = e.getBoundingClientRect(), h = document.elementFromPoint(r.left + r.width / 2, r.top + Math.min(r.height / 2, 40)); return h && (h === e || e.contains(h)) ? 'ok' : 'covered by ' + (h ? h.tagName.toLowerCase() + (h.id ? '#' + h.id : '') : 'nothing'); })`;
  for (const engine of ['chromium', 'webkit'] as const) {
    const b = engine === 'chromium' ? browser : await pw.webkit.launch();
    for (const [name, width, height, touch] of [['desk', 1280, 720, false], ['phone', 390, 844, true]] as Array<[string, number, number, boolean]>) {
      const ctx = await b.newContext({ viewport: { width, height }, deviceScaleFactor: 1, ...(touch ? { hasTouch: true, ...(engine === 'chromium' ? { isMobile: true } : {}) } : {}) });
      await ctx.routeWebSocket?.(/.*/, () => {});
      const page = await ctx.newPage();
      const errs: string[] = []; page.on('pageerror', (e: Error) => errs.push(e.message));
      await page.addInitScript?.(() => { try { localStorage.setItem('agent-pov-setup-seen-v1', '1'); } catch { /* */ } });
      await page.goto(`${BASE}/?demo`);
      await page.waitForSelector('#start-go', { timeout: 180000 }); await page.click('#start-go');
      await page.waitForFunction('window.player?.playing', null, { timeout: 120000 });
      await page.evaluate(`(() => { window.player.stage.pipe.render = () => {}; })()`);
      const can = await page.evaluate<boolean>('!!(document.fullscreenEnabled || document.webkitFullscreenEnabled) && !document.body.classList.contains("no-fullscreen")');
      if (!can) { console.log(`fullscreen ${engine} ${name}: this browser has no full screen for a page (the button is hidden) → ok`); await ctx.close(); continue; }
      await page.click('#full');
      await page.waitForFunction('!!(document.fullscreenElement || document.webkitFullscreenElement)', null, { timeout: 10000 }).catch(() => {});
      const which = await page.evaluate<string>('(() => { const f = document.fullscreenElement || document.webkitFullscreenElement; return f ? (f === document.documentElement ? "the page" : f.id || f.tagName) : "none"; })()');
      const res: string[] = [];
      const check = async (what: string, open: () => Promise<void>, sel: string, use?: () => Promise<string>, close?: () => Promise<void>) => {
        await open(); await sleep(300);
        // its slide or fade done first (software GL makes a transition slow)
        await page.evaluate(`Promise.race([Promise.all((document.querySelector(${JSON.stringify(sel)})?.getAnimations() || []).map(a => a.finished.catch(() => {}))), new Promise(r => setTimeout(r, 6000))])`); await sleep(200);
        let r = await page.evaluate<string>(`${HIT}(${JSON.stringify(sel)})`);
        if (r === 'ok' && use) r = await use();
        res.push(`${what} ${r}`);
        if (close) await close(); await sleep(300);
      };
      // Settings: open it, flip Subtitles and back (a real click on the switch), close it
      await check('settings', () => page.click('#gear'), '#settings', async () => {
        await page.evaluate(`window.view.panel.reveal('dev')`); await sleep(300);
        const before = await page.evaluate<boolean>('document.body.classList.contains("no-subs")');
        const sw = await page.evaluate<string>(`${HIT}('#set-subtitles')`); if (sw !== 'ok') return `its switch ${sw}`;
        await page.click('#set-subtitles'); await sleep(200);
        const after = await page.evaluate<boolean>('document.body.classList.contains("no-subs")');
        await page.click('#set-subtitles'); await sleep(200);
        return after !== before ? 'ok' : 'its switch did nothing';
      }, () => page.click('#settings-close'));
      for (const [btn, pop] of [['#time-btn', '#time-pop'], ['#music-btn', '#music-pop'], ['#sound', '#sound-pop'], ['#who-btn', '#who-pop']] as const) {
        if (!(await page.evaluate<boolean>(`!!document.querySelector('${btn}')?.getClientRects().length`))) continue;
        await check(pop.slice(1), () => page.click(btn), pop, undefined, () => page.click(btn));
      }
      // a dialog (the kind the consent and the episode's video use): over the full-screen page, its button takes the click
      await check('dialog', async () => { await page.evaluate(`(() => { const d = document.createElement('dialog'); d.className = 'pov'; d.id = 'fs-test'; d.innerHTML = '<div class="dlg-body"><p>A test</p></div><div class="dlg-acts"><button type="button" class="btn go" id="fs-ok">OK</button></div>'; document.body.appendChild(d); d.querySelector('#fs-ok').onclick = () => { d.dataset.clicked = '1'; d.close(); }; d.showModal(); })()`); }, '#fs-test',
        async () => { await page.click('#fs-ok'); return (await page.evaluate<string>(`document.getElementById('fs-test')?.dataset.clicked || ''`)) === '1' ? 'ok' : 'its button did nothing'; });
      const bad = res.filter(r => !/ ok$/.test(r));
      console.log(`fullscreen ${engine} ${name}: full screen is ${which}; ${res.join(', ')}${errs.length ? `; errors ${errs.join('; ')}` : ''} → ${which === 'the page' && !bad.length && !errs.length ? 'ok' : 'WRONG'}`);
      if (which !== 'the page' || bad.length || errs.length) failed = true;
      await ctx.close();
    }
    if (engine === 'webkit') await b.close();
  }
}
// the recap card over an episode: it says how to close it (Watch, a hint), and Watch, Enter, Esc (which then
// doesn't leave the episode) or a tap anywhere closes it; left alone it goes by itself once read, and waits
// while the pointer is on it
if (part('recap')) {
  for (const [name, width, height, touch] of [['desk', 1280, 720, false], ['phone', 390, 844, true]] as Array<[string, number, number, boolean]>) {
    const ctx = await browser.newContext({ viewport: { width, height }, deviceScaleFactor: 1, ...(touch ? { hasTouch: true, isMobile: true } : {}) });
    await ctx.routeWebSocket?.(/.*/, () => {});
    const page = await ctx.newPage();
    const errs: string[] = []; page.on('pageerror', (e: Error) => errs.push(e.message));
    await page.addInitScript?.(() => { try { localStorage.setItem('agent-pov-setup-seen-v1', '1'); } catch { /* */ } });
    await page.goto(`${BASE}/?demo`);
    await page.waitForSelector('#start-go', { timeout: 180000 }); await page.click('#start-go');
    await page.waitForFunction('window.player?.playing && !document.body.classList.contains("in-menu")', null, { timeout: 120000 });
    await page.evaluate(`(() => { window.player.stage.pipe.render = () => {}; })()`);
    const msg = { text: '', lines: ['The ask: “fix the rounding in the cart totals”', 'So far: 6 looks around, 2 edits, 1 command.', 'Last: an edit to cart.ts.'], midTurn: true, waiting: false, events: 40 };
    const show = async () => { await page.evaluate(`(() => { window.view.recapFor = 'x' + Math.random(); window.view.showRecap(${JSON.stringify(msg)}); })()`); await sleep(400); };
    const open = () => page.evaluate<boolean>(`document.getElementById('recap').classList.contains('on')`);
    const res: string[] = [];
    await show();
    const says = await page.evaluate<{ go: boolean; hint: string; lines: number }>(`(() => { const e = document.getElementById('recap'); return { go: !!e.querySelector('.rc-go')?.getClientRects().length, hint: e.querySelector('.rc-hint')?.textContent || '', lines: e.querySelectorAll('li').length }; })()`);
    res.push(`Watch ${says.go ? 'shown' : 'MISSING'}, hint "${says.hint}", ${says.lines} lines`);
    if (!says.go || !says.hint || says.lines < 2 || says.lines > 3) errs.push('the card does not say how to close it, or has the wrong number of lines');
    await clipCheck(page, `recap ${name}`); await contrastCheck(page, `recap ${name}`);
    await page.click('#recap .rc-go'); await sleep(300); if (await open()) errs.push('Watch did not close it'); else res.push('Watch closes');
    await show(); await page.keyboard.press('Enter'); await sleep(300); if (await open()) errs.push('Enter did not close it'); else res.push('Enter closes');
    await show(); await page.keyboard.press('Escape'); await sleep(500);
    if (await open()) errs.push('Esc did not close it'); else if (await page.evaluate<boolean>('document.body.classList.contains("in-menu")')) errs.push('Esc left the episode too'); else res.push('Esc closes (the episode stays)');
    await show(); if (touch) await (page as unknown as { touchscreen: { tap(x: number, y: number): Promise<void> } }).touchscreen.tap(width / 2, height * 0.6); else await page.mouse.click(width / 2, height * 0.6);
    await sleep(300); if (await open()) errs.push('a tap elsewhere did not close it'); else res.push('a tap anywhere closes');
    // left alone: gone once read (6–14 s); with the pointer on it, it waits
    await show(); const ms = await page.evaluate<number>(`parseFloat(document.getElementById('recap').style.getPropertyValue('--rc-ms'))`);
    if (!touch) {
      const r = await page.evaluate<{ x: number; y: number }>(`(() => { const b = document.getElementById('recap').getBoundingClientRect(); return { x: b.left + 20, y: b.top + 20 }; })()`);
      await page.mouse.move(r.x, r.y); await sleep(ms + 1500);
      if (!(await open())) errs.push('it went while the pointer was on it'); else res.push('waits under the pointer');
      await page.mouse.move(width / 2, height - 5);
    }
    await sleep(ms + 2000); if (await open()) errs.push(`still there ${((ms + 2000) / 1000).toFixed(0)} s later`); else res.push(`gone by itself after ${(ms / 1000).toFixed(1)} s`);
    console.log(`recap ${name}: ${res.join(', ')}${errs.length ? `; ✖ ${errs.join('; ')}` : ''} → ${errs.length ? 'WRONG' : 'ok'}`);
    if (errs.length) failed = true;
    await ctx.close();
  }
}
// Zen, from the menu's top bar: full screen, only the way out and a few controls, which fade when still and
// come back on a move; nothing is said in its first minute (later, now and then, a non-word sound for a pastime);
// leaving full screen goes back to the menu
if (part('zen')) {
  for (const [name, width, height] of [['phone', 390, 844], ['desk', 1280, 860]] as Array<[string, number, number]>) {
    const ctx = await browser.newContext({ viewport: { width, height }, deviceScaleFactor: 1 });
    await ctx.routeWebSocket?.(/.*/, () => {});
    const page = await ctx.newPage();
    const errs: string[] = []; page.on('pageerror', (e: Error) => errs.push(e.message));
    await page.addInitScript?.(() => { try { localStorage.setItem('agent-pov-setup-seen-v1', '1'); } catch { /* */ } });
    await page.goto(`${BASE}/`);
    await page.waitForSelector('#wake', { timeout: 180000 }); await page.keyboard.press('Enter');
    await page.waitForSelector('#home-inner .menu .item', { timeout: 60000 }); await sleep(2000);
    await page.click('#home-zen');
    await page.waitForFunction('document.body.classList.contains("mode-zen") && window.player?.playing', null, { timeout: 120000 });
    await sleep(800); await clipCheck(page, `clip ${name} zen controls`); await contrastCheck(page, `clip ${name} zen controls`);
    // the bar's controls in Zen: the scenes, the time of day, the music, the sound and full screen (no play, scrub, gear)
    const zenBar = await page.evaluate<Record<string, boolean>>(`Object.fromEntries(['scenes-btn', 'time-btn', 'music-btn', 'sound', 'full', 'play', 'gear'].map(id => { const e = document.getElementById(id); return [id, !!e && !!e.offsetParent]; }))`);
    const barOk = zenBar['scenes-btn'] && zenBar['time-btn'] && zenBar['music-btn'] && !zenBar.play && !zenBar.gear;
    if (!barOk) { errs.push(`zen bar: ${JSON.stringify(zenBar)}`); }
    await page.evaluate(`(() => { const P = window.player; P.stage.pipe.render = () => {}; window.__zsay = 0; const say = P.say.bind(P); P.say = (c) => { window.__zsay++; return say(c); }; })()`);
    await sleep(4000);
    const calm = await page.evaluate<boolean>(`document.body.classList.contains('zen-calm')`);
    await page.mouse.move(width / 2, height / 3); await sleep(400);
    const back = await page.evaluate<boolean>(`!document.body.classList.contains('zen-calm')`);
    await sleep(8000);
    const said = await page.evaluate<number>('window.__zsay');
    if (await page.evaluate<boolean>('!!document.fullscreenElement')) await page.evaluate('document.exitFullscreen()'); else await page.keyboard.press('Escape');
    await page.waitForFunction('document.body.classList.contains("in-menu") && !document.body.classList.contains("mode-zen")', null, { timeout: 15000 }).catch(() => {});
    const out = await page.evaluate<boolean>('document.body.classList.contains("in-menu")');
    const ok = calm && back && said === 0 && out && !errs.length;
    console.log(`zen ${name}: controls fade ${calm}, a move shows them ${back}, lines said ${said}, back to the menu ${out}${errs.length ? `, errors ${errs.join('; ')}` : ''} → ${ok ? 'ok' : 'WRONG'}`);
    if (!ok) failed = true;
    await ctx.close();
  }
}
// the team chat's sidebar (drawn on the laptop, so the page's clipped-text check can't see it): the laptop
// records each row it drew; every name is plain and every preview line fits its row, wrapped at words, never
// ellipsised. Two colleagues, one with a long message and one with a path wider than a row.
if (part('team')) {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, deviceScaleFactor: 1 });
  await ctx.routeWebSocket?.(/.*/, () => {});
  const page = await ctx.newPage();
  const errs: string[] = []; page.on('pageerror', (e: Error) => errs.push(e.message));
  await page.addInitScript?.(() => { try { localStorage.setItem('agent-pov-setup-seen-v1', '1'); } catch { /* */ } });
  await page.goto(`${BASE}/?demo`);
  await page.waitForSelector('#start-go', { timeout: 180000 }); await page.click('#start-go');
  await page.waitForFunction('window.player?.playing && !document.body.classList.contains("in-menu")', null, { timeout: 120000 });
  const rows = await page.evaluate<Array<{ name: string; nameW: number; lines: string[]; widths: number[]; max: number }>>(`(() => {
    const P = window.player, L = P.stage.laptop; P.pause();
    const at = P.demo.cues.find(c => c.type === 'colleague.report')?.t ?? 90; P.seek(at + 3); const t = L.t;
    L.dmMsgs.push({ who: 'me', from: 'Robin', text: 'Can you read the grid docs and tell me if place-items works on the parent, and whether the old margin hack is still needed anywhere?', t0: t - 30, cps: 30 });
    L.dmMsgs.push({ who: 'them', from: 'Kai', text: 'See /home/someone/projects/a-very-long-project-name/src/components/PriceCard.module.css for it', t0: t - 2 });
    L.dmMsgs.sort((a, b) => a.t0 - b.t0); L.focal = 'dm'; for (let i = 0; i < 30; i++) L.update(0.1);
    return L.teamRows; })()`);
  const bad: string[] = [];
  if (rows.length < 3) bad.push(`${rows.length} rows drawn, 3 expected`);
  for (const r of rows) {
    if (/\(colleague\)/i.test(r.name)) bad.push(`name "${r.name}" is not plain`);
    if (r.nameW > r.max) bad.push(`name "${r.name}" is wider than its row`);
    if (r.lines.length > 2) bad.push(`"${r.name}": ${r.lines.length} preview lines`);
    r.lines.forEach((l, i) => { if (l.includes('…')) bad.push(`"${r.name}": "${l}" ends in an ellipsis`); if (r.widths[i]! > r.max + 0.5) bad.push(`"${r.name}": "${l}" is wider than its row`); });
  }
  console.log(`team chat: ${rows.length} conversations, ${rows.map(r => `${r.name} (${r.lines.length} lines)`).join(', ')}${errs.length ? `; errors ${errs.join('; ')}` : ''} → ${bad.length || errs.length ? 'WRONG: ' + bad.join('; ') : 'ok'}`);
  if (bad.length || errs.length) failed = true;
  await ctx.close();
}
// a switch of personality mid-demo is said once, as the first line after it plays ("Now: Grumpy · …")
if (part('switch')) {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 1 });
  await ctx.routeWebSocket?.(/.*/, () => {});
  const page = await ctx.newPage();
  await page.addInitScript?.(() => { try { localStorage.setItem('agent-pov-setup-seen-v1', '1'); } catch { /* */ } });
  await page.goto(`${BASE}/?demo`);
  await page.waitForSelector('#start-go', { timeout: 180000 }); await page.click('#start-go');
  await page.waitForFunction('window.player?.playing && !document.body.classList.contains("in-menu")', null, { timeout: 120000 });
  await page.evaluate(`(() => { const P = window.player; P.stage.pipe.render = () => {}; window.__toasts = []; window.__says = [];
    new MutationObserver(() => { const t = document.querySelector('.q-toast'); if (t && t.textContent && t.textContent !== window.__last) { window.__last = t.textContent; window.__toasts.push([P.t, t.textContent]); } }).observe(document.getElementById('stage-wrap'), { subtree: true, childList: true, characterData: true });
    const say = P.say.bind(P); P.say = (c) => { window.__says.push(P.t); return say(c); }; })()`);
  await page.waitForFunction('window.player.t > 6', null, { timeout: 60000 });
  await page.click('#who-btn'); await sleep(300);
  const other = await page.evaluate<string>(`document.querySelector('#who-pop [data-key=persona][aria-checked=false]')?.dataset.v || ''`);
  const t0 = await page.evaluate<number>('window.player.t');
  await page.click(`#who-pop [data-key=persona][data-v=${other}]`); await sleep(300); await page.keyboard.press('Escape');
  await page.waitForFunction(`window.__says.some(t => t > ${t0}) && window.player.t > window.__says.find(t => t > ${t0}) + 2`, null, { timeout: 150000 }).catch(() => {});
  const r = await page.evaluate<{ toasts: Array<[number, string]>; first: number | null }>(`({ toasts: window.__toasts.filter(x => /^Now: /.test(x[1])), first: window.__says.find(t => t > ${t0}) ?? null })`);
  const ok = r.toasts.length === 1 && r.first != null && Math.abs(r.toasts[0]![0] - r.first) < 0.2 && new RegExp(other, 'i').test(r.toasts[0]![1]);
  console.log(`switch: to ${other} at ${t0.toFixed(2)} s; toasts ${JSON.stringify(r.toasts)}; first line after it at ${r.first?.toFixed(2)} s → ${ok ? 'said once, with that line' : 'WRONG'}`);
  if (!ok) failed = true;
  await ctx.close();
}
if (contrastAll.length) {
  const by = new Map<string, number>();
  for (const c of contrastAll) { const k = c.replace(/^clip (\S+) (\S+) [^:]*: /, '$1 $2 · '); by.set(k, (by.get(k) || 0) + 1); }
  console.log(`low contrast (${by.size} findings):`);
  for (const [k, n] of by) console.log(`  ${k}  (${n}×)`);
}
if (clippedAll.length) {
  // each finding once (the view, the scene and what is cut), with the first screen it was seen on
  const by = new Map<string, { first: string; n: number }>();
  for (const c of clippedAll) { const m = /^(\S+ \S+ \S+) (.*?): ((?:#|[a-z])\S* ".*)$/.exec(c) ?? [c, c, '', c]; const k = `${m[1]!.split(' ').slice(0, 2).join(' ')} · ${m[3]}`; const e = by.get(k); if (e) e.n++; else by.set(k, { first: `${m[1]} ${m[2]}`, n: 1 }); }
  console.log(`text cut off (${by.size} findings):`);
  for (const [k, v] of by) console.log(`  ${k}  (first: ${v.first}; ${v.n}×)`);
}
// the waking tap is only a wake: on a phone its click lands on whatever the menu put under the finger, and that must
// open nothing. A tap on "Tap to wake", then a reload and a tap right where the
// last menu item (Scenes) shows: the main menu both times. The Rented room, as on a first visit.
if (part('waketap')) {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
  await ctx.routeWebSocket?.(/.*/, () => {});
  const page = await ctx.newPage() as Page & { touchscreen: { tap(x: number, y: number): Promise<void> } }, errs: string[] = [];
  page.on('pageerror', (e: Error) => errs.push(e.message));
  await page.addInitScript?.(() => { try { localStorage.setItem('agent-pov-setup-seen-v1', '1'); } catch { /* */ } });
  const state = `(() => { const c = document.querySelector('#home .col'); return c ? c.className : 'none'; })()`;
  const results: string[] = [];
  let at: { x: number; y: number } | null = null;
  for (const where of ['wake', 'scenes'] as const) {
    await page.goto(`${BASE}/?scene=nightshift${TOKEN ? `&token=${encodeURIComponent(TOKEN)}` : ''}`);
    await page.waitForSelector('#wake', { timeout: 180000 }); await sleep(1500);
    const p = where === 'wake' ? await page.evaluate<{ x: number; y: number }>(`(() => { const r = document.getElementById('wake').getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()`) : at;
    if (!p) { results.push('scenes: no position measured'); failed = true; continue; }
    await page.touchscreen.tap(p.x, p.y);
    await page.waitForSelector('#home-inner .menu .item', { timeout: 60000 }).catch(() => {});
    await sleep(1500);
    const cls = await page.evaluate<string>(state);
    const ok = /\bmain\b/.test(cls) && !/scenes/.test(cls);
    results.push(`tap on ${where === 'wake' ? '"Tap to wake"' : "the Scenes item's place"} → ${ok ? 'the main menu' : `WRONG (${cls})`}`);
    if (!ok) failed = true;
    if (where === 'wake') at = await page.evaluate<{ x: number; y: number } | null>(`(() => { const b = document.querySelector('#home-inner [data-go=scenes]'); if (!b) return null; const r = b.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()`);
  }
  // the demo's address opens its choice step while the dev still dozes: tapping Start is the waking press, and it plays
  await page.goto(`${BASE}/?demo${TOKEN ? `&token=${encodeURIComponent(TOKEN)}` : ''}`);
  await page.waitForSelector('#start-go', { timeout: 180000 }); await sleep(1200);
  const st = await page.evaluate<{ x: number; y: number }>(`(() => { const r = document.getElementById('start-go').getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()`);
  await page.touchscreen.tap(st.x, st.y);
  const played = await page.waitForFunction('window.player?.playing && !document.body.classList.contains("in-menu")', null, { timeout: 60000 }).then(() => true, () => false);
  results.push(`tap on the demo's Start while dozing → ${played ? 'it plays' : 'WRONG (nothing)'}`);
  if (!played) failed = true;
  console.log(`waketap phone: ${results.join('; ')}${errs.length ? `; errors ${errs.join('; ')}` : ''}`);
  if (errs.length) failed = true;
  await ctx.close();
}

// leaving Zen leaves the full screen it took, by ‹ and by Esc, in Chromium and WebKit, and the menu fills the page
if (part('zenfull')) {
  const FULL = '!!(document.fullscreenElement || document.webkitFullscreenElement)';
  for (const engine of ['chromium', 'webkit'] as const) {
    const b = engine === 'chromium' ? browser : await pw.webkit.launch();
    const ctx = await b.newContext({ viewport: { width: 1280, height: 720 } });
    await ctx.routeWebSocket?.(/.*/, () => {});
    const page = await ctx.newPage(), errs: string[] = [], out: string[] = [];
    page.on('pageerror', (e: Error) => errs.push(e.message));
    await page.addInitScript?.(() => { try { localStorage.setItem('agent-pov-setup-seen-v1', '1'); } catch { /* */ } });
    for (const how of ['back', 'Escape'] as const) {
      await page.goto(`${BASE}/${TOKEN ? `?token=${encodeURIComponent(TOKEN)}` : ''}`);
      await page.waitForSelector('#wake', { timeout: 180000 }); await page.keyboard.press('Enter');
      await page.waitForSelector('#home-inner .menu .item', { timeout: 60000 }); await sleep(1500);
      await page.click('#home-zen');
      await page.waitForFunction('document.body.classList.contains("mode-zen") && window.player?.playing', null, { timeout: 120000 });
      await sleep(1500);
      const inFull = await page.evaluate<boolean>(FULL);
      if (how === 'back') { await page.mouse.move(640, 300); await sleep(300); await page.click('#back'); } else await page.keyboard.press('Escape');
      await page.waitForFunction('document.body.classList.contains("in-menu") && !document.body.classList.contains("mode-zen")', null, { timeout: 20000 }).catch(() => {});
      await sleep(1200);
      const after = await page.evaluate<{ full: boolean; menu: boolean; band: number }>(`(() => { const c = document.querySelector('#home .col'); const r = c ? c.getBoundingClientRect() : null; return { full: ${FULL}, menu: document.body.classList.contains('in-menu'), band: r ? Math.round(r.top) : -1 }; })()`);
      const ok = after.menu && !after.full && after.band <= 1;
      out.push(`${how === 'back' ? '‹' : 'Esc'}: full screen in Zen ${inFull}, after ${after.full}, menu ${after.menu}, menu top ${after.band} px → ${ok ? 'ok' : 'WRONG'}`);
      if (!ok) failed = true;
    }
    console.log(`zenfull ${engine}: ${out.join('; ')}${errs.length ? `; errors ${errs.join('; ')}` : ''}`);
    if (errs.length) failed = true;
    await ctx.close(); if (engine === 'webkit') await b.close();
  }
}

// every pop-up opens over the button that opened it (never pinned to one side of the screen): the menu's top bar
// (below its chip), the demo's bar and Zen's bar (above the bar), at a phone and a desktop size. A saved view's "…"
// menu and a live follow use the same bar and the same placement; the "…" button is shown here to check it too.
if (part('pops')) {
  const POP: Record<string, string> = { 'home-time': 'time-pop', 'home-music': 'music-pop', 'home-sound': 'sound-pop', 'scenes-btn': 'scene-pop', 'episode-btn': 'episode-pop', 'who-btn': 'who-pop', 'time-btn': 'time-pop', 'music-btn': 'music-pop', sound: 'sound-pop' };
  for (const [name, width, height] of [['phone', 390, 844], ['phone-side', 844, 390], ['desk', 1280, 860]] as Array<[string, number, number]>) {
    const ctx = await browser.newContext({ viewport: { width, height }, deviceScaleFactor: 1 });
    await ctx.routeWebSocket?.(/.*/, () => {});
    const page = await ctx.newPage(), errs: string[] = [], res: string[] = [];
    page.on('pageerror', (e: Error) => errs.push(e.message));
    await page.addInitScript?.(() => { try { localStorage.setItem('agent-pov-setup-seen-v1', '1'); } catch { /* */ } });
    // one button: its pop-up shows, inside the screen, over the button's middle, beside it (below a top chip, above the bar)
    const check = async (where: string, id: string) => {
      const visible = await page.evaluate<boolean>(`(() => { const b = document.getElementById('${id}'); return !!b && !b.hidden && !!b.offsetParent; })()`);
      if (!visible) return;
      // Zen's controls fade when the pointer is still: a real move shows them first
      if (where === 'zen') { await page.mouse.move(width / 2, height / 3); await page.mouse.move(width / 2 + 9, height / 3 + 7); await page.waitForFunction('!document.body.classList.contains("zen-calm")', null, { timeout: 5000 }).catch(() => {}); }
      // the placement is the point: a click a busy page doesn't take in time is made on the button itself
      await page.click(`#${id}`, { timeout: 10000 }).catch(() => page.evaluate(`document.getElementById('${id}').click()`)); await sleep(350);
      const g = await page.evaluate<{ open: boolean; b: number[]; p: number[]; bar: number } | null>(`(() => {
        const b = document.getElementById('${id}').getBoundingClientRect(), pop = document.getElementById('${POP[id]}'), bar = document.getElementById('${id}').closest('#bar');
        if (!pop) return null;
        const p = pop.getBoundingClientRect();
        return { open: !pop.hidden && p.width > 0, b: [b.left, b.top, b.right, b.bottom], p: [p.left, p.top, p.right, p.bottom], bar: bar ? bar.getBoundingClientRect().top : -1 };
      })()`);
      const bad: string[] = [];
      if (!g || !g.open) bad.push('did not open');
      else {
        const [bl, , br, bb] = g.b, [pl, pt, pr, pb] = g.p, mid = (bl! + br!) / 2;
        if (!(pl! <= mid && pr! >= mid)) bad.push(`not over its button (button ${Math.round(bl!)}–${Math.round(br!)}, pop-up ${Math.round(pl!)}–${Math.round(pr!)})`);
        if (pl! < 0 || pr! > width || pt! < 0 || pb! > height) bad.push('past the screen edge');
        if (g.bar >= 0 ? pb! > g.bar + 1 : pt! < bb! - 1) bad.push(g.bar >= 0 ? 'over the bar' : 'over its chip');
      }
      await page.keyboard.press('Escape'); await sleep(250);
      const closed = await page.evaluate<boolean>(`document.getElementById('${POP[id]}')?.hidden !== false`);
      if (!closed) { bad.push('Esc left it open'); await page.mouse.click(4, 4); await sleep(200); }
      res.push(`${where} ${id} ${bad.length ? `✖ ${bad.join(', ')}` : 'ok'}`);
      if (bad.length) failed = true;
    };
    // the menu's top bar
    await page.goto(`${BASE}/`);
    await page.waitForSelector('#wake', { timeout: 180000 }); await page.keyboard.press('Enter');
    await page.waitForSelector('#home-inner .menu .item', { timeout: 60000 }); await sleep(1500);
    await page.evaluate('window.view.stage.pipe.render = () => {}'); // the room not drawn: software GL is slow, the pop-ups are the point
    for (const id of ['home-time', 'home-music', 'home-sound']) await check('menu', id);
    // Zen's bar (the Scenes button first in it)
    await page.click('#home-zen');
    await page.waitForFunction('document.body.classList.contains("mode-zen") && window.player?.playing', null, { timeout: 120000 }); await sleep(800);
    await page.evaluate('window.player.stage.pipe.render = () => {}');
    for (const id of ['scenes-btn', 'time-btn', 'music-btn', 'sound']) await check('zen', id);
    // the demo's bar (its "…" button shown as a saved view shows it)
    await page.goto(`${BASE}/?demo`);
    await page.waitForSelector('#start-go', { timeout: 180000 }); await page.click('#start-go');
    await page.waitForFunction('window.player?.playing && !document.body.classList.contains("in-menu")', null, { timeout: 120000 }); await sleep(500);
    await page.evaluate(`(() => { window.player.stage.pipe.render = () => {}; document.getElementById('episode-btn').hidden = false; })()`);
    for (const id of ['scenes-btn', 'episode-btn', 'who-btn', 'time-btn', 'music-btn', 'sound']) await check('demo', id);
    console.log(`pops ${name}: ${res.join('; ')}${errs.length ? `; errors ${errs.join('; ')}` : ''}`);
    if (errs.length) failed = true;
    await ctx.close();
  }
}

// Zen in a background tab (emulated: the page is told it is hidden and gets no frames meanwhile, as a hidden tab
// gets none): its sound goes on like a radio (the mix running); back in front, the picture goes on from where it was:
// the clock doesn't jump, the laptop's pastime doesn't race ahead unseen, no missed cue lands at once. The stage is
// stepped by hand (as tools/glance-log.ts does): this headless browser hands out animation frames only now and then
// under software GL, too few to read a "before" and an "after" from (and none in full screen, so Zen runs windowed
// here, as on a phone without the full screen API; part zenfull covers full screen).
if (part('zenhidden')) {
  const HIDE_S = Number(process.env.HIDE_S || 20);
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 720 }, deviceScaleFactor: 1 });
  await ctx.routeWebSocket?.(/.*/, () => {});
  const page = await ctx.newPage(), errs: string[] = [];
  page.on('pageerror', (e: Error) => errs.push(e.message));
  await page.addInitScript?.(() => { try { localStorage.setItem('agent-pov-setup-seen-v1', '1'); } catch { /* */ } });
  await page.addInitScript?.(() => { Element.prototype.requestFullscreen = function () { return Promise.resolve(); }; });
  await page.goto(`${BASE}/`);
  await page.waitForSelector('#wake', { timeout: 180000 }); await page.keyboard.press('Enter');
  await page.waitForSelector('#home-inner .menu .item', { timeout: 60000 }); await sleep(1500);
  await page.evaluate('window.view.stage.pipe.render = () => {}'); // the room not drawn: software GL is slow, the clocks are the point
  await page.click('#home-zen');
  await page.waitForFunction('document.body.classList.contains("mode-zen") && window.player?.playing', null, { timeout: 120000 });
  await page.evaluate(`(() => {
    const P = window.player, st = P.stage, L = st.laptop, A = window.view.audio;
    st.pipe.render = () => {}; st.laptop.draw = () => {}; st.setManual(true);
    const w = window.__zh = { sounds: [], during: [] };
    for (const k of ['sfx', 'pastime']) { const g = A[k].bind(A); A[k] = (n, ...a) => { w.sounds.push({ frame: w.frame ?? -1, name: n }); return g(n, ...a); }; }
    // one frame as a viewer's browser would draw it (its own time step, capped as the stage caps it); what it shows
    window.__step = (n = 1) => { for (let i = 0; i < n; i++) st.step(1 / 30); return { t: P.t, lt: L.t, e: L.pastime ? L.t - L.pastime.t0 : null, run: L.pastime ? L.pastime.run.kind + ':' + L.pastime.t0.toFixed(3) : null, idx: P.idx, held: !!st.suspended }; };
    let hid = false; Object.defineProperty(document, 'hidden', { configurable: true, get: () => hid }); Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => (hid ? 'hidden' : 'visible') });
    window.__hide = (on) => { hid = on; document.dispatchEvent(new Event('visibilitychange')); };
    window.__sample = () => w.during.push({ ctx: A.ctx ? A.ctx.state : null, held: !!st.suspended });
  })()`);
  // a few seconds of Zen in front (wall-clock seconds between frames, as in use), then hidden, then back
  for (let i = 0; i < 6; i++) { await page.evaluate('window.__step(3)'); await sleep(500); }
  type Snap = { t: number; lt: number; e: number | null; run: string | null; idx: number; held: boolean };
  const before = await page.evaluate<Snap>('window.__step(1)');
  await page.evaluate('window.__hide(true)');
  for (let i = 0; i < HIDE_S; i++) { await sleep(1000); await page.evaluate('window.__sample()'); }
  await page.evaluate('window.__hide(false)');
  await page.evaluate('window.__zh.frame = 0');
  const after = await page.evaluate<Snap>('window.__step(1)');
  for (let i = 1; i <= 30; i++) await page.evaluate(`(() => { window.__zh.frame = ${i}; window.__step(1); })()`); // the first second back
  const { sounds, during } = await page.evaluate<{ sounds: Array<{ frame: number; name: string }>; during: Array<{ ctx: string | null; held: boolean }> }>('window.__zh');
  // a burst (what was missed, played at once) lands in the first frame back; a pastime's own ticks come one by one
  const firstSecond = sounds.filter(s => s.frame >= 0).map(s => s.name), firstFrame = sounds.filter(s => s.frame === 0).map(s => s.name);
  const radio = during.length > 0 && during.every(d => d.ctx === 'running');
  const jump = after.t - before.t, lapJump = after.lt - before.lt, pastimeJump = before.run && before.run === after.run && before.e != null && after.e != null ? after.e - before.e : null, cues = after.idx - before.idx;
  const ok = radio && Math.abs(jump) < 1 && Math.abs(lapJump) < 1 && (pastimeJump == null || Math.abs(pastimeJump) < 1) && cues === 0 && firstFrame.length <= 1 && !errs.length;
  console.log(`zenhidden: hidden ${HIDE_S} s: the mix ${radio ? 'kept running' : `did not keep running (${JSON.stringify([...new Set(during.map(d => d.ctx))])})`}, the picture ${during.every(d => d.held) ? 'held' : 'not held'}; back: the clock jumped ${jump.toFixed(1)} s, the laptop ${lapJump.toFixed(1)} s, the pastime ${pastimeJump == null ? '(none on, or another one)' : pastimeJump.toFixed(1) + ' s'}, cues at once ${cues}, sounds in the first frame ${JSON.stringify(firstFrame)} (first second ${JSON.stringify(firstSecond)})${errs.length ? `; errors ${errs.join('; ')}` : ''} → ${ok ? 'ok' : 'WRONG'}`);
  if (!ok) failed = true;
  await ctx.close();
}

await browser.close();
process.exit(failed ? 1 : 0);
