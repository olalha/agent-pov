// The laptop: a tiny fake desktop drawn on a canvas, used as the screen texture.
// Design resolution 480x300 (16:10; 360x225 on portrait phones), drawn at SCALE for sharpness.
//
// Legibility rules (numbers in src/shared/screen.ts, shared with the compiler):
// - ONE focal window at a time, nearly full screen; the other open apps are icons in the dock.
// - Every shot = one headline + ≤ 6 stylised lines, big type (headline 15 px, body 12 px at design size).
// - Body text reveals line by line at ≤ PACE.wps words per second; a shot holds the screen for its
//   DWELL before the next may replace it (faster input queues; a long queue drops non-critical shots).
// - Changes explain themselves: switching apps shows an alt-tab overlay naming the app and the window
//   slides in; same-app updates slide the new content up; notifications slide in from the right.
// - Cursors and carets blink only when setting('blinking') is on (default: steady).
import { roomNow } from './time-ui.ts';
import { LaptopLock, drawLockScreen, drawSaver, hhmm } from './laptop-lock.ts';
import * as THREE from 'three';
import { setting } from './settings.ts';
import { drawSnake, drawBricks, drawMines, drawFeed as drawPosts, drawTyping, drawOrder, drawPaused, type Look } from './pastimes/draw.ts';
import { soundsBetween, momentsBetween, momentsOf, type PastimeRun, type PastimeSound, type MomentKind } from './pastimes/runs.ts';
import { PACE, APP_NAMES, TERMINAL_APPS, FOCUS_APP, DWELL, tokens, WordMeter, planShot, planMessage, planNotify, wordCount, shotOnScreen, revealFor } from '../../src/shared/screen.ts';
import type { AppName, Shot } from '../../src/types/timeline.ts';
import { shownOk, RUNNING_APPS } from '../../src/shared/screen-queue.ts';
import { sentAt, sendsIn, arrivalsIn, draftAt, ticksAt, bubbleSlot } from './chat-timing.ts';
import { linesAtWords } from './text-lines.ts';
import { CanvasRecorder } from './canvas-record.ts';

export const DW = 480, DH = 300;
const FONT = 'ui-monospace, "SF Mono", Menlo, Consolas, "DejaVu Sans Mono", monospace';
const UI = '-apple-system, "Segoe UI", system-ui, "DejaVu Sans", sans-serif';
const C = {
  bg0: '#141826', bg1: '#1d2438', bar: '#0b0d14', win: '#1b1e27', winHi: '#232733', title: '#2c3040',
  text: '#d7dae3', dim: '#8a90a2', accent: '#7fb0ff', green: '#6be38a', red: '#ff6b6b', yellow: '#ffd166', pink: '#ff8fb0',
  chat: '#f4f1ea', chatText: '#1e1f24', boss: '#3d63dd', me: '#e8e3d8',
};
type Palette = typeof C & { chatBg?: string; meBubble?: string; bossBubble?: string; dim2?: string; inputBg?: string; hill?: string; tint?: string; tintMode?: GlobalCompositeOperation };
/** A scene's colour overrides for the desktop, and tint + tintMode to re-colour all of it (e.g. amber monochrome). */
export type LaptopTheme = Partial<Palette>;
type G = CanvasRenderingContext2D;
/** A shot as the laptop holds it: its plan, whether it carries on its own running view (a result replacing it: no
 *  second fade-in), and the editor's tabs as they were when it came up. */
type Planned = Shot & ReturnType<typeof planShot> & { cont?: boolean; tabs?: Array<{ name: string; isNew: boolean }> };
/** A colleague's plain name in the team chat (an older recording's "Sam (colleague)" reads "Sam"). */
const plainName = (n: string) => n.replace(/\s*\(colleague\)\s*$/i, '') || 'colleague';
/** The team chat's colleagues: [avatar, bubble] colours, in the order they join. */
const COLLEAGUE_LOOK: Array<[string, string]> = [['#d0508a', '#7a3a62'], ['#d08a3a', '#7a4f22'], ['#3a9ed0', '#22577a'], ['#5bb36a', '#2f6a3a'], ['#9a6ad0', '#563a7a'], ['#c9b23a', '#6b5e1c']];
interface Msg { who: 'me' | 'boss' | 'them'; text: string; t0: number; cps?: number | null; from?: string; options?: string[] | null; optT?: number[]; picked?: number; pickedT?: number; isAnswer?: boolean; quote?: string | null }
interface Typing { who: string; from: number; until: number }
interface QItem { app: string; critical?: boolean; routine?: boolean; pending?: boolean; replace?: boolean; tq?: number; apply: (t0: number, alt: boolean) => number | undefined }
interface Note { text: string; done: boolean; t0?: number }
interface Toast { from: string; text: string; t0: number; dur: number; typing?: boolean }
interface Popup { title: string; text: string; kind: string; t0: number; dur: number }
interface Flash { color: string; t0: number; dur: number; peak?: number }
interface MessengerLook { title: string; who: string; them: string; themColor: string; themAv: string; themDot: string; /** The dev speaks for the agent here (the boss's chat, the colleagues): the agent thinking shows in it. */ agent?: boolean }
/** The window each pastime plays in (the games share one, named after the game). */
const PASTIME_APP: Record<PastimeRun['kind'], string> = { snake: 'game', bricks: 'game', mines: 'game', feed: 'feed', typing: 'typing', order: 'order' };
const PASTIME_APPS = new Set(Object.values(PASTIME_APP));
const GAME_NAME: Record<string, string> = { snake: 'Snake', bricks: 'Bricks', mines: 'Mines' };
const TILE: Record<string, string> = { chat: '#3d63dd', term: '#30343f', tests: '#2f9e5b', search: '#8a63d2', git: '#e0703a', editor: '#3a7bd5', browser: '#2d9cdb', files: '#c9a227', dm: '#d0508a', notes: '#e6c74a', game: '#5a6b8c', texts: '#2fb36b', feed: '#e2557a', typing: '#4a8a6a', order: '#e0703a' };
const BODY: Record<string, string> = { chat: '#17191f', dm: '#1b1820', term: '#0d0f14', tests: '#0e1417', search: '#13121b', git: '#15130f', editor: '#16181f', browser: '#161a24', files: '#121419', notes: '#fff4a8', game: '#12141b', texts: '#141a17', feed: '#16131a', typing: '#121518', order: '#14161c' };
const WRAP = new Set(['add', 'del', 'ctx', 'out', 'bad', 'good', 'dim', 'link', 'cmd']); // these wrap to a second row instead of being cut
const MB = 15, DOCK = 17, TB = 17, HEAD = 28, FS = 13.5, LH = 18.5;
const MESSENGERS = new Set(['chat', 'dm', 'texts']);
const DIM2 = '#a9afc0'; // secondary text inside windows (file folders, the assert line): readable grey, not faint

function wrap(g: G, text: unknown, maxW: number): string[] {
  const out: string[] = [];
  for (const para of String(text).split('\n')) {
    let line = '';
    for (const word of para.split(' ')) {
      const t = line ? line + ' ' + word : word;
      if (g.measureText(t).width > maxW && line) { out.push(line); line = word; } else line = t;
    }
    out.push(line);
  }
  return out;
}
// one line into at most two rows: break at a space (or anywhere), cut the second row only if it must
function wrap2(g: G, text: string, maxW: number): string[] {
  if (g.measureText(text).width <= maxW) return [text];
  let cut = text.length; while (cut > 1 && g.measureText(text.slice(0, cut)).width > maxW) cut--;
  // break after a space or code punctuation, never inside a word ("Decimal(" | "str(value))")
  let br = -1; for (let i = cut - 1; i > cut * 0.4; i--) if (' (,.=['.includes(text[i])) { br = i + 1; break; }
  if (br > 0) cut = br;
  return [text.slice(0, cut).trimEnd(), fit(g, text.slice(cut).trimStart(), maxW - 8)];
}
const mixHex = (a: string, b: string, k: number) => { const p = (h: string) => [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16)); const A = p(a), B = p(b); return '#' + A.map((v, i) => Math.round(v + (B[i]! - v) * k).toString(16).padStart(2, '0')).join(''); };
const ease = (k: number) => 1 - Math.pow(1 - Math.min(1, Math.max(0, k)), 3);
const fit = (g: G, s0: unknown, w: number) => { const s = String(s0); if (g.measureText(s).width <= w) return s; let lo = 0, hi = s.length; while (lo < hi) { const m = (lo + hi + 1) >> 1; if (g.measureText(s.slice(0, m) + '…').width <= w) lo = m; else hi = m - 1; } return s.slice(0, lo) + '…'; };
const steady = () => !setting('blinking');

/** The outcome a screen shows: a git screen that reports what it did (a commit made) is no failure, whatever the
 *  command's exit code said (a chained step's hint). Its sound, its colour and the room's reaction follow this. */
export { shownOk };

/** The headline a command shows while it runs and until its result has landed: the agent's words for it, else the
 *  command; a test run in plain words; a failure never shows its error before it has run. */
export const workHead = (s: Pick<Shot, 'app' | 'title' | 'cmd' | 'head' | 'ok'>): string =>
  s.app === 'tests' ? s.title || 'Running the tests' : s.app === 'term' ? s.title || s.cmd || (s.ok === false ? 'running…' : s.head) : s.head;
/** The command line under the headline while it runs (none when the headline is the command already); a test run from an
 *  older recording has only its command (ctx). */
export const cmdLine = (s: Pick<Shot, 'app' | 'cmd' | 'head' | 'ctx' | 'title'>): string | null => {
  const c = s.cmd || (s.app === 'tests' && s.ctx ? `$ ${s.ctx}` : null);
  return c && c !== s.head && c !== workHead(s as Shot) ? c : null;
};
/** Where the words searched for are in a hit's line: [start, end) spans, in order, never overlapping. */
export function matchSpans(line: string, terms: string[] | undefined, nocase = false): Array<[number, number]> {
  if (!terms?.length || !line) return [];
  const hay = nocase ? line.toLowerCase() : line, spans: Array<[number, number]> = [];
  for (const t0 of terms) {
    const t = nocase ? t0.toLowerCase() : t0; if (!t) continue;
    for (let i = hay.indexOf(t); i >= 0; i = hay.indexOf(t, i + t.length)) spans.push([i, i + t.length]);
  }
  spans.sort((a, b) => a[0] - b[0]);
  return spans.filter((sp, i) => !spans.slice(0, i).some(o => sp[0] < o[1]));
}
/** A scrolled output line's tone: a pass, a failure or plain output. */
const OUT_TONE = (l: string): string => (/✗|✘|✕|×|\bFAIL(ED)?\b|\b(Error|Exception)\b|^error|Traceback|panicked/.test(l) ? 'fail' : /[✓✔]|\bPASS(ED)?\b|\b\d+ passed\b|\bok\b/.test(l) ? 'pass' : 'out');
/**
 * The seconds a running tool shows: live, the real seconds so far (open-ended); a replay at real pace, its real wait
 * counted second by second; a wait the demo or a replay squeezes (17 s shown in under 2) shows no seconds at all,
 * since they would race. null: no count.
 */
export function waitSeconds(s: { headT: number; payT: number; wait?: number; waitReal?: number }, t: number, pending: boolean): number | null {
  if (pending) return Math.max(0, Math.floor(t - s.headT));
  if (!s.wait) return null;
  const span = Math.max(0.1, s.payT - s.headT), real = s.waitReal || 0;
  if (real > span * 1.5 + 1) return null;
  return Math.floor(Math.min(1, Math.max(0, (t - s.headT) / span)) * real);
}
/** Up to this many tests show as squares (smaller as there are more); a bigger run shows as a bar. */
export const MAX_SQUARES = 200;
/** The squares' size for a run of n tests in a row of w pixels: as big as fits in three rows, from 7 px down to 3. */
export function squareSize(n: number, w: number): { sq: number; gp: number; per: number; rows: number } | null {
  if (n <= 0 || n > MAX_SQUARES) return null;
  for (const [sq, gp] of [[7, 2], [5, 2], [4, 1.5], [3, 1]] as const) { const per = Math.max(1, Math.floor(w / (sq + gp))), rows = Math.ceil(n / per); if (rows <= 3 || sq === 3) return { sq, gp, per, rows }; }
  return null;
}
/** The phase a tool shot is in at time t: before its headline, working (its command runs: live until its result comes,
 *  a replay for its compressed wait), revealing (the result lands: its output scrolls by, its tests tick in, its squares
 *  fill), settled. */
export function phaseOf(s: { app: string; ok?: boolean | null; headT: number; revealT?: number; payT: number; out?: string[]; tests?: Array<[string, string]> }, t: number): 'before' | 'working' | 'reveal' | 'settled' {
  if (t < s.headT) return 'before';
  if (s.ok === null && RUNNING_APPS.has(s.app)) return 'working';
  if (t < (s.revealT ?? s.headT)) return 'working';
  if (t < s.payT && (revealFor(s) > 0 || s.app === 'tests')) return 'reveal';
  return 'settled';
}
/** How many of n rows have appeared by t in a reveal from a to b (steady, one row at a time; all of them at b). */
export const rowsShown = (n: number, a: number, b: number, t: number): number => (t >= b ? n : Math.max(0, Math.min(n, Math.floor(((t - a) / Math.max(0.05, b - a)) * (n + 1)))));
/** A test run's squares in order ('.' pass, 's' skipped, 'F'/'E' fail), as drawn; null when there are none to draw. */
function dotStates(c: Shot['counts']): string[] | null {
  if (!c || c.total <= 0 || c.total > MAX_SQUARES) return null;
  const st: string[] = [], dots = (c.dots || '').replace(/[^.FEsx]/g, '');
  for (let i = 0; i < c.total; i++) st.push(dots[i] ? dots[i]! : i < c.passed ? '.' : i < c.passed + c.skipped ? 's' : 'F');
  if (!dots.length && c.failed + c.errors) { st.length = 0; for (let i = 0; i < c.total; i++) st.push(i < c.passed ? '.' : 'F'); }
  return st;
}

export class Laptop {
  C: Palette; scale: number; pixel: boolean; W: number; H: number;
  canvas: HTMLCanvasElement; g: G; texture: THREE.CanvasTexture;
  /** The drawing goes through this: the canvas is redrawn and re-uploaded only when its picture changed (canvas-record.ts). */
  rec: CanvasRecorder;
  t = 0; battery = 12;
  /** The lock screen and screen saver (laptop-lock.ts): locked in the menu, open while watching. */
  lock = new LaptopLock();
  /** Seconds of frames drawn since the page loaded: the lock's clock (an episode's own time resets, this doesn't). */
  private wall = 0;
  /** The lock's clock now (frame time, so a frame-stepped capture and a paused tab stay consistent). */
  now(): number { return this.wall; }
  queue: QItem[] = []; cur: { app: string; t0: number; until: number; routine: boolean; alt: boolean; pending?: boolean } | null = null;
  focal: string | null = null; prev: string | null = null; switchT = -9; switchAlt = false;
  dock: string[] = []; shots: Record<string, Planned> = {}; lastShots: Record<string, Planned> = {};
  chat: { msgs: Msg[]; typing: Typing | null } = { msgs: [], typing: null };
  dmMsgs: Msg[] = []; dmTypingUntil: { from: number; until: number } | null = null; dmWith: string | null = null;
  /** The team chat's rows as last drawn: each name and preview line with its width and the room it had. */
  teamRows: Array<{ name: string; nameW: number; lines: string[]; widths: number[]; max: number }> = [];
  notesItems: Note[] = []; notesT = 0;
  toasts: Toast[] = []; popups: Popup[] = [];
  flash: Flash | null = null; glow: Flash | null = null;
  lastTerminal = 'term';
  meter!: WordMeter;
  /** The dev's message leaves the chat input (the player plays the send sound). */
  onSend: (() => void) | null = null;
  /** A test result (or a failure) is fully shown: the last dot lands and the screen washes (the player plays its sound). */
  onResult: ((ok: boolean) => void) | null = null;
  private pays: Array<{ at: number; ok: boolean }> = [];
  constructor({ scale = 2, pixel = false, portrait = false, theme = null }: { scale?: number; pixel?: boolean; portrait?: boolean; theme?: LaptopTheme | null } = {}) {
    // a skin may re-theme the desktop (colours, wallpaper) — the apps stay the same
    this.C = { ...C, ...(theme || {}) };
    this.scale = pixel ? 1 : scale; this.pixel = pixel;
    // portrait phones get a smaller design size, i.e. bigger type on the same panel
    this.W = portrait ? 360 : DW; this.H = portrait ? 225 : DH;
    this.canvas = document.createElement('canvas');
    this.canvas.width = this.W * this.scale; this.canvas.height = this.H * this.scale;
    const probe = document.createElement('canvas'); probe.width = probe.height = 1;
    this.rec = new CanvasRecorder(this.canvas.getContext('2d')!, probe.getContext('2d')!);
    this.g = this.rec.ctx;
    // a browser may drop a canvas's pixels (its graphics context lost and restored): draw the next frame whole
    this.canvas.addEventListener('contextrestored', () => this.rec.invalidate());
    this.texture = new THREE.CanvasTexture(this.canvas);
    this.texture.colorSpace = THREE.NoColorSpace; // sampled raw by the composite pass
    this.texture.minFilter = THREE.LinearFilter; this.texture.magFilter = pixel ? THREE.NearestFilter : THREE.LinearFilter;
    this.texture.generateMipmaps = false;
    this.reset();
  }

  /** A new scene's desktop colours (a scene swap): the apps stay the same. */
  setTheme(theme: LaptopTheme | null | undefined): void { this.C = { ...C, ...(theme || {}) }; }

  reset() {
    this.t = 0;
    this.battery = 12;
    this.queue = [];          // pending focal changes {app, apply → holdUntil, critical, tq}
    this.cur = null;          // what owns the screen {app, t0, until}
    this.focal = null;        // the app in front
    this.prev = null;         // the app that was in front before the last switch (slides out)
    this.switchT = -9; this.switchAlt = false;
    this.dock = [];           // apps opened so far, in order
    this.shots = {};          // tool app → its current shot
    this.lastShots = {};      // tool app → the shot before it (shown until the new one's headline is due)
    this.chat = { msgs: [], typing: null };
    this.dmMsgs = []; this.dmTypingUntil = null;
    this.notesItems = [];
    this.thinkT = null;
    this.tabs = [];
    this.toasts = [];         // {from, text, t0, dur}
    this.popups = [];         // {title, text, kind, t0, dur}
    this.flash = null;        // {color, t0, dur}: the one-shot fade on a fail/pass
    this.glow = null;         // room key light override {color, t0, dur}
    this.lastTerminal = 'term';
    this.pastime = null; this.textMsgs = []; this.textTyping = null;
    // the word budget and every reveal time come from the shared plans (src/shared/screen.ts), so the
    // compiler, planning with the same meter, knows when each screen has settled
    this.meter = new WordMeter();
  }

  // ---------- the queue: one focal change at a time, each held until it has settled and been read ----------
  // (the same rules planned ahead, for the squeeze and the checks: src/shared/screen-queue.ts)
  enqueue(item: QItem): void {
    item.tq = this.t;
    if (item.replace) {
      // the compiler merged this routine shot into one that hasn't been shown yet (counted on its title bar, "+2 commands"):
      // take its place in the queue, or — if it went up this very moment (seeking, a late cue) — swap it
      const last = this.queue[this.queue.length - 1];
      if (last && last.routine) this.queue.pop();
      else if (!this.queue.length && this.cur?.routine && this.cur.t0 >= this.t - 0.5) return this.reactivate(item);
    }
    this.queue.push(item);
    // falling behind (a burst of actions): condense by dropping the oldest non-critical shots
    while (this.queue.length > 4) { const i = this.queue.findIndex(q => !q.critical); if (i < 0) break; this.queue.splice(i, 1); }
  }
  activate(item: QItem, t0: number): void {
    const app = item.app, alt = app !== this.focal;
    this.endPastimeFor(app);
    if (alt) { this.prev = this.focal; this.switchT = t0; this.switchAlt = !!this.focal; }
    this.meter.unbook(t0);
    this.thinkT = null; // a new screen: the agent moved, the thinking strip goes
    const until = item.apply(t0, alt);
    this.focal = app;
    if (TERMINAL_APPS.includes(app)) this.lastTerminal = app;
    if (!this.dock.includes(app)) { this.dock.push(app); if (this.dock.length > 7) this.dock.splice(this.dock.findIndex(a => a !== 'chat'), 1); }
    this.cur = { app, t0, until: until ?? t0 + 1, routine: !!item.routine, alt, pending: !!item.pending };
  }
  // swap the shot in front for its merged successor, at the same moment and with the same switch
  reactivate(item: QItem): void {
    const { t0, alt } = this.cur!;
    this.endPastimeFor(item.app);
    this.meter.unbook(t0);
    const until = item.apply(t0, alt);
    this.focal = item.app;
    if (TERMINAL_APPS.includes(item.app)) this.lastTerminal = item.app;
    if (!this.dock.includes(item.app)) { this.dock.push(item.app); if (this.dock.length > 7) this.dock.splice(this.dock.findIndex(a => a !== 'chat'), 1); }
    this.cur = { app: item.app, t0, until: until ?? t0 + 1, routine: !!item.routine, alt };
  }
  logWords(t: number, text: string) { this.meter.book(t, wordCount(text), true); }

  // ---------- director-facing tools ----------
  // a tool shot (src/shared/screen.ts shotFor): term, tests, search, git, editor, browser, files
  show(shot: Shot): void {
    const critical = shot.ok === false || shot.app === 'tests';
    // live: a command/fetch/search shows while it runs (no result yet), and its result replaces it in place
    const pending = shot.ok === null && RUNNING_APPS.has(shot.app);
    const item: QItem = { app: shot.app, critical, routine: !critical, pending, replace: !!shot.replace, apply: (t0, alt) => this.setShot(shot, t0, alt) };
    if (!pending && this.cur?.pending && !this.queue.length) { item.tq = this.t; return this.activate(item, this.t); }
    this.enqueue(item);
  }
  setShot(shot0: Shot, t0: number, alt: boolean): number {
    // the outcome the screen shows: a git screen that reports what it did (a commit made) is no failure,
    // whatever the command's exit code said (a chained step's hint); its sound and colour follow that
    const shot: Shot = shownOk(shot0) === shot0.ok ? shot0 : { ...shot0, ok: shownOk(shot0) };
    const p = planShot(shot, t0, alt, this.meter);
    const s: Planned = { ...shot, lines: shot.lines || [], ...p };
    const before = this.shots[shot.app];
    // a result replacing its own running view (live): the headline and the command stay where they are
    if (before && before.ok === null && shot.ok != null && RUNNING_APPS.has(shot.app) && workHead(before) === workHead(s)) s.cont = true;
    // the editor's tabs: the files opened in this watch, the newest last (a new file marked)
    if (shot.app === 'editor') {
      const name = shot.head, at = this.tabs.findIndex(x => x.name === name), was = at >= 0 && this.tabs[at]!.isNew;
      if (at >= 0) this.tabs.splice(at, 1);
      this.tabs.push({ name, isNew: !!shot.isNew || was });
      if (this.tabs.length > 8) this.tabs.shift();
      s.tabs = this.tabs.map(x => ({ ...x }));
    }
    if (before) this.lastShots[shot.app] = before;
    this.shots[shot.app] = s;
    // a result's sound on its own frame, once: as its summary (FAIL or PASS) lands, never ahead of it
    // a failure washes red once; a pass washes green and holds the glow (the relief beat)
    if (shot.ok === false || (shot.app === 'tests' && shot.ok)) this.pays.push({ at: s.payT, ok: shot.ok !== false });
    if (shot.ok === false) { this.flash = { color: '#ff5a5a', t0: s.payT, dur: 0.7 }; this.glow = { color: '#ff7a6b', t0: s.payT, dur: 2.0, peak: 0.42 }; }
    else if (shot.app === 'tests' && shot.ok) { this.flash = { color: '#6be38a', t0: s.payT, dur: 0.6 }; this.glow = { color: '#b9e6a8', t0: s.payT, dur: 2.6, peak: 0.32 }; }
    return p.holdUntil;
  }

  /** The chat as it stood when the viewer joined (live): the boss's last message and the reply after it, there without a
   *  sound, a notification or a change of window. */
  chatSeed(who: 'boss' | 'me', text: string): void { this.chat.msgs.push({ who, text, t0: this.t - 1 }); }
  /** The editor's tabs: the files opened in this watch (the newest last). */
  tabs: Array<{ name: string; isNew: boolean }> = [];
  chatBoss(text: string, { quiet = false } = {}): void {
    if (quiet) { this.chat.msgs.push({ who: 'boss', text, t0: this.t }); return; } // lands silently (the toast shows it)
    this.enqueue({ app: 'chat', critical: true, apply: (t0, alt) => {
      const p = planMessage('chat.boss', { text }, t0, alt, this.meter);
      this.chat.typing = { who: 'boss', from: p.at, until: p.msgT };
      this.chat.msgs.push({ who: 'boss', text, t0: p.msgT });
      return p.holdUntil;
    } });
  }
  chatReply(text: string) { this.myMessage('chat.reply', { text }); }
  chatQuestion(text: string, options: string[] = []) { this.myMessage('chat.question', { text, options }); }
  myMessage(type: string, { text, options }: { text: string; options?: string[] }): void {
    this.enqueue({ app: 'chat', critical: true, apply: (t0, alt) => {
      const p = planMessage(type, { text, options }, t0, alt, this.meter); // typed; a question's choices pop in after
      this.chat.typing = null;
      this.chat.msgs.push({ who: 'me', text, t0: p.at, cps: PACE.typeCps, options: options?.length ? options : null, optT: p.optT });
      return p.holdUntil;
    } });
  }
  chatAnswer(text: string, picked = -1, quote: string | null = null): void {
    this.enqueue({ app: 'chat', critical: true, apply: (t0, alt) => {
      const p = planMessage('chat.answer', { text, quote }, t0, alt, this.meter);
      this.chat.typing = { who: 'boss', from: p.at, until: p.msgT };
      this.chat.msgs.push({ who: 'boss', text, t0: p.msgT, isAnswer: true, quote });
      const q = [...this.chat.msgs].reverse().find(m => m.options);
      if (q && picked >= 0) { q.picked = picked; q.pickedT = p.msgT; }
      return p.holdUntil;
    } });
  }
  // live mode: someone is typing while the summary is being made (quiet: as a notification)
  chatTyping(who = 'boss', { quiet = false } = {}): void {
    if (quiet) { this.toasts = [{ from: who === 'boss' ? 'Boss' : 'you', text: 'typing…', t0: this.t, dur: 2.5, typing: true }]; return; }
    this.enqueue({ app: 'chat', apply: (t0) => { this.chat.typing = { who, from: t0 + 0.1, until: t0 + 6 }; return t0; } });
  }
  bossNotify(from: string, text: string): void {
    if (this.focal === 'chat' && !this.queue.length) return this.chatBoss(text);
    this.chatBoss(text, { quiet: true }); this.notify(from, text, 5);
  }
  // I'm writing a DM (the task for a colleague)
  dmTyping() { this.enqueue({ app: 'dm', apply: (t0) => { this.dmTypingUntil = { from: t0 + 0.1, until: t0 + 6 }; return t0; } }); }
  notify(from: string, text: string, dur = 5): void {
    // one notification at a time: a new one replaces the old
    this.toasts = [{ from, text, t0: this.t, dur }]; planNotify(this.t, text, this.meter);
  }
  dm(from: string, text: string, mine = false): void {
    this.enqueue({ app: 'dm', apply: (t0, alt) => {
      const p = planMessage(mine ? 'colleague.task' : 'colleague.report', { text }, t0, alt, this.meter);
      this.dmWith = mine ? from : this.dmWith || from; if (mine) this.dmTypingUntil = null;
      this.dmMsgs.push({ who: mine ? 'me' : 'them', from, text, t0: p.msgT, cps: mine ? PACE.typeCps : null });
      return p.holdUntil;
    } });
  }
  /** The agent's turn goes on with no tool running and nothing new (live): a "thinking…" strip over the window in
   *  front, its seconds counted from the agent's last move (`since` seconds ago), until the next screen. */
  thinking(since = 0): void { this.thinkT = this.t - Math.max(0, since); }
  thinkT: number | null = null;
  private drawThinking(x: number, y: number, w: number, h: number, app: string): void {
    if (this.thinkT == null || this.t < this.thinkT) return;
    // a band at the foot of the window in front (in a messenger, above its input): the same calm spinner as a running
    // command, and the real seconds since the agent's last move
    if (MESSENGERS.has(app)) return; // a messenger shows it in its own thread, like someone typing (drawMessenger)
    const g = this.g, el = this.t - this.thinkT, sh = 24;
    const yy = y + h - sh;
    g.fillStyle = 'rgba(8,10,16,0.82)'; g.fillRect(x, yy, w, sh);
    g.fillStyle = 'rgba(255,255,255,0.07)'; g.fillRect(x, yy, w, 1);
    this.spinner(x + 15, yy + sh / 2, this.thinkT);
    g.font = `${FS}px ${UI}`; g.fillStyle = this.C.dim2 || DIM2; g.textBaseline = 'middle'; g.textAlign = 'left';
    g.fillText(`thinking…  ${Math.floor(el)} s`, x + 27, yy + sh / 2 + 0.5);
  }
  /**
   * A calm spinner: a ring of eight dots, one lit, the light stepping round once every 1.6 s (five steps a second, so
   * the screen changes five times a second while something runs, never every frame). Still with reduced motion.
   */
  spinner(cx: number, cy: number, since: number, color: string = this.C.accent): void {
    const g = this.g, still = !!setting('reducedMotion'), head = still ? 0 : Math.floor(Math.max(0, this.t - since) / 0.2) % 8;
    const ga = g.globalAlpha;
    for (let i = 0; i < 8; i++) {
      const back = (head - i + 8) % 8, a = Math.PI * 2 * (i / 8) - Math.PI / 2;
      g.globalAlpha = ga * (still ? 0.55 : [1, 0.62, 0.42, 0.3, 0.22, 0.18, 0.18, 0.18][back]!);
      g.fillStyle = color; g.beginPath(); g.arc(cx + Math.cos(a) * 4.6, cy + Math.sin(a) * 4.6, 1.25, 0, 7); g.fill();
    }
    g.globalAlpha = ga;
  }
  notes(items: Array<string | Note>): void {
    this.enqueue({ app: 'notes', apply: (t0) => { this.notesItems = items.map(i => (typeof i === 'string' ? { text: i, done: false } : i)); this.notesT = t0 + 0.2; this.logWords(t0 + 0.2, items.map(i => (typeof i === 'string' ? i : i.text)).join(' ')); return t0 + PACE.minHold; } });
  }
  popup(title: string, text: string, { kind = 'info', dur = 3 } = {}) { this.popups.push({ title, text, kind, t0: this.t, dur }); this.logWords(this.t, title + ' ' + text); }
  /** An idle pastime while the boss is quiet (pastimes/runs.ts: a game, the feed, a typing test, a delivery): in front
   *  until the next real screen change. Its clock starts when its window comes up; e is how far it has got (sounds). */
  pastime: { run: PastimeRun; t0: number; e: number; /** Paused by hand (a look away is coming): its pause screen shows. */ paused?: boolean } | null = null;
  /** elapsed: one already under way (Zen's opening, up since the tilt began) carries on from there, its window already
   *  in front (no switch). */
  startPastime(run: PastimeRun, { elapsed = 0 } = {}): void {
    const app = PASTIME_APP[run.kind];
    this.pastime = { run, t0: this.t - elapsed, e: elapsed };
    const mine = this.pastime;
    this.enqueue({ app, apply: (t0) => { mine.t0 = t0 - elapsed; if (elapsed > 0) this.switchT = -9; return t0 + DWELL.focus; } });
  }
  /** A real screen (the agent's work, the boss, a colleague) taking the front ends the pastime under way: a game in
   *  play stops where it is, the texts' "…" goes. Nothing of it plays over the work, and it doesn't come back. */
  private endPastimeFor(app: string): void {
    if (PASTIME_APPS.has(app) || app === 'texts') return;
    this.pastime = null; this.textTyping = null;
  }
  /** Its window is the one in front (the dev is playing it, not just has it open). */
  pastimeInFront(): boolean { const P = this.pastime; return !!P && this.focal === PASTIME_APP[P.run.kind] && !this.queue.length; }
  /** The dev pauses the game before looking away (its pause screen shows; its clock holds in the player), then goes on. */
  pausePastime(): void { if (this.pastime) this.pastime.paused = true; }
  resumePastime(): void { if (this.pastime) this.pastime.paused = false; }
  /** Seconds until the pastime under way is over (Infinity with none). */
  pastimeLeft(): number { const P = this.pastime; return P ? Math.max(0, P.run.length - (this.t - P.t0)) : Infinity; }
  /** A pastime's sound, as it happens on screen (a blip, a click, a key): the player plays it, quietly. */
  onPastimeSound: ((name: PastimeSound | 'msg_send' | 'text_in') => void) | null = null;
  /** A pastime's moment as it shows (a game lost or won, a post liked): the dev may answer it (the player decides). */
  onPastimeMoment: ((kind: MomentKind) => void) | null = null;
  /** Seconds of play until the next moment of the pastime in front (Infinity: none coming; a held one takes longer). */
  pastimeMomentIn(): number {
    const P = this.pastime; if (!P || !this.pastimeInFront()) return Infinity;
    const e = this.t - P.t0, next = momentsOf(P.run).filter(m => m.at > e).map(m => m.at - e);
    return next.length ? Math.min(...next) : Infinity;
  }
  /** Who the texts are with, and how their side looks. */
  textLook = { av: '♥', color: '#2a6b4a' };
  /** A new text thread with someone (the window shows only it). */
  textsWith(name: string, look: { av: string; color: string }): void { this.textWith = name; this.textLook = look; this.textMsgs = []; this.textTyping = null; }
  /** The dev's own texts (a partner, "Home"): a thread of its own, apart from the colleagues' DMs. */
  textMsgs: Msg[] = []; textTyping: { from: number; until: number } | null = null; textWith = 'Home';
  /** A text in that thread: the dev's (typed) or the partner's (after their "…"). */
  text(who: 'me' | 'them', text: string): void {
    this.enqueue({ app: 'texts', apply: (t0, alt) => {
      const p = planMessage(who === 'me' ? 'colleague.task' : 'colleague.report', { text }, t0, alt, this.meter);
      if (who === 'them') this.textTyping = null;
      this.textMsgs.push({ who, from: this.textWith, text, t0: p.msgT, cps: who === 'me' ? PACE.typeCps : null });
      return p.holdUntil;
    } });
  }
  /** The partner is typing ("…") for a moment. */
  textTypingFor(sec: number): void { this.textTyping = { from: this.t, until: this.t + sec }; }
  /** Bring an app back to the front (the director's "focus"); unknown or empty apps are ignored. */
  focus(app: string): void {
    let a = FOCUS_APP[app] || app;
    if (a === 'terminal') a = this.lastTerminal;
    const has = a === 'chat' ? this.chat.msgs.length : a === 'dm' ? this.dmMsgs.length : a === 'notes' ? this.notesItems.length : PASTIME_APPS.has(a) ? this.pastime && PASTIME_APP[this.pastime.run.kind] === a : a === 'texts' ? this.textMsgs.length : this.shots[a];
    const pending = this.queue.length && this.queue[this.queue.length - 1]!.app === a;
    if (!has && !pending) return;
    if (!pending && a === this.focal && !this.queue.length) return;
    this.enqueue({ app: a, apply: (t0) => t0 + DWELL.focus });
  }

  // dominant light colour of the screen, for the room's key light
  // the room's key light follows the screen: its own colour, tinted a little and briefly on a fail/pass
  // (a short peak that fades back, never a flat red or lime wash on the walls)
  glowColor(): string {
    const f = this.focal;
    const base = f === 'chat' || f === 'dm' ? '#cfd8ff' : f === 'browser' ? '#9fb4e6' : f === 'notes' ? '#fff2b0' : '#7fa4ff';
    const gl = this.glow; if (!gl || this.t < gl.t0 || this.t - gl.t0 >= gl.dur) return base;
    const k = (this.t - gl.t0) / gl.dur, amt = (gl.peak ?? 0) * (k < 0.15 ? k / 0.15 : 1 - (k - 0.15) / 0.85);
    return mixHex(base, gl.color, Math.max(0, amt));
  }
  // the speed-read is running (drives the workload hum)
  get burst(): Planned | null { const s = this.shots.files; return this.focal === 'files' && s && this.t < s.doneT + 0.2 ? s : null; }
  // true while something is being typed on screen (drives the typing sound)
  isTyping(): boolean {
    const s = this.focal ? this.shots[this.focal] : undefined;
    if (s && (s.app === 'editor' || s.app === 'term') && this.t >= s.headT && this.t < s.doneT) return true;
    const typingIn = (msgs: Msg[]) => msgs.some(m => m.who === 'me' && m.cps && this.t >= m.t0 && this.t < m.t0 + m.text.length / m.cps);
    return (this.focal === 'chat' && typingIn(this.chat.msgs)) || (this.focal === 'dm' && typingIn(this.dmMsgs));
  }

  // ---------- update + draw ----------
  /** One step of the laptop's clock. seek: jumping (a scrub, a live catch-up), its sounds pass silently; a slow frame still sounds. */
  update(dt: number, { draw = true, seek = false } = {}): void {
    this.wall += Math.max(0, Math.min(dt, 0.25));
    const T = this.t + dt;
    // the dev's message leaves the input: the player plays the send sound (only in normal play, not on a seek)
    if (this.onSend && !seek) for (let n = sendsIn([...this.chat.msgs, ...(this.dmMsgs || [])], this.t, T); n > 0; n--) this.onSend();
    // a result fully shown in this step: its sound (normal play only; a seek passes over it silently)
    if (this.pays.length) { for (const p of this.pays) if (p.at > this.t && p.at <= T && !seek) this.onResult?.(p.ok); this.pays = this.pays.filter(p => p.at > T); }
    // activate queued shots at their exact times, even across one big step (seeking)
    while (this.queue.length) {
      const nx = this.queue[0]!;
      const at = Math.max(nx.tq ?? 0, this.cur ? this.cur.until : -Infinity);
      if (at > T + 1e-6) break;
      this.queue.shift(); this.activate(nx, at);
    }
    this.t = T;
    const P = this.pastime;
    // a pastime's sounds only while its window is in front (never over the work or another window)
    if (P) {
      const e = this.t - P.t0;
      if (!seek && e > P.e && this.focal === PASTIME_APP[P.run.kind]) {
        for (const n of soundsBetween(P.run, P.e, e)) this.onPastimeSound?.(n);
        for (const m of momentsBetween(P.run, P.e, e)) this.onPastimeMoment?.(m);
      }
      P.e = Math.max(P.e, e);
    }
    // the dev's own text leaves the input: its quiet send sound; a text from them: its own received sound (never the
    // boss's ping), as its bubble shows; only while the texts are in front
    const texts = this.onPastimeSound && !seek && this.focal === 'texts';
    if (texts) for (let n = sendsIn(this.textMsgs, this.t - dt, this.t); n > 0; n--) this.onPastimeSound!('msg_send');
    if (texts) for (let n = arrivalsIn(this.textMsgs, this.t - dt, this.t); n > 0; n--) this.onPastimeSound!('text_in');
    if (this.chat.typing && this.t > this.chat.typing.until + 0.05) this.chat.typing = null;
    this.toasts = this.toasts.filter(n => this.t - n.t0 < n.dur);
    this.popups = this.popups.filter(p => this.t - p.t0 < p.dur);
    if (draw) this.draw();
  }

  rect(): [number, number, number, number] { return [5, MB + 4, this.W - 10, this.H - MB - 4 - DOCK - 3]; }

  /** Draw the screen as it is now; the canvas and its texture change only when the picture does. */
  draw() { if (this.rec.frame(() => this.paint())) this.texture.needsUpdate = true; }
  private paint() {
    const g = this.g, s = this.scale, W = this.W, H = this.H;
    g.setTransform(s, 0, 0, s, 0, 0);
    g.imageSmoothingEnabled = !this.pixel;
    const sec = this.wall, lv = this.lock.view(sec);
    if (lv.cover < 1) this.drawDesktop();
    if (lv.cover > 0) { // the lock layer slides down over the desktop, and up off it on unlock
      const now = roomNow();
      g.save(); g.translate(0, -(1 - lv.cover) * H);
      drawLockScreen(g, W, H, this.C, UI, now, lv.dots);
      drawSaver(g, W, H, this.C, UI, now, sec, lv.saver);
      g.restore();
    }
    if (this.C.tint) { // skins can re-colour the whole desktop (e.g. amber monochrome)
      g.globalCompositeOperation = this.C.tintMode || 'color'; g.fillStyle = this.C.tint; g.fillRect(0, 0, W, H);
      g.globalCompositeOperation = 'source-over';
    }
  }
  private drawDesktop() {
    const g = this.g, W = this.W, H = this.H;
    // wallpaper: a sad gradient with a faint logo-less mountain
    const gr = g.createLinearGradient(0, 0, 0, H); gr.addColorStop(0, this.C.bg1); gr.addColorStop(1, this.C.bg0);
    g.fillStyle = gr; g.fillRect(0, 0, W, H);
    const sx = W / 480, sy = H / 300;
    g.fillStyle = this.C.hill || '#232a40'; g.beginPath(); g.moveTo(0, 250 * sy); g.lineTo(140 * sx, 170 * sy); g.lineTo(230 * sx, 230 * sy); g.lineTo(330 * sx, 150 * sy); g.lineTo(W, 240 * sy); g.lineTo(W, H); g.lineTo(0, H); g.fill();
    this.drawMenubar();
    // the window that was in front slides out to the left while the new one slides in
    const k = ease((this.t - this.switchT) / 0.3);
    if (this.prev && k < 1) this.drawWindow(this.prev, -34 * k, 1 - k, false);
    if (this.focal) this.drawWindow(this.focal, this.switchT > -9 ? 34 * (1 - k) : 0, this.switchAlt ? Math.min(1, 0.25 + k) : k, true);
    this.drawDock();
    this.drawPopups(); this.drawToasts();
    this.drawAltTab();
    if (this.flash) {
      const f = (this.t - this.flash.t0) / this.flash.dur;
      if (f >= 0 && f < 1) { g.globalAlpha = 0.12 * (1 - f); g.fillStyle = this.flash.color; g.fillRect(0, 0, W, H); g.globalAlpha = 1; }
    }
  }

  drawMenubar() {
    const g = this.g, W = this.W;
    g.fillStyle = this.C.bar; g.fillRect(0, 0, W, MB);
    g.textBaseline = 'middle'; g.textAlign = 'left';
    g.font = `bold 10px ${UI}`; g.fillStyle = this.C.text;
    const name = this.focal ? this.appName(this.focal) : 'Desktop';
    g.fillText('●  ' + name, 7, MB / 2 + 0.5);
    const nw = g.measureText('●  ' + name).width;
    if (W > 400) { g.font = `9.5px ${UI}`; g.fillStyle = this.C.dim; g.fillText('File   Edit   View   Window', 7 + nw + 14, MB / 2 + 0.5); }
    g.textAlign = 'right'; g.font = `bold 10px ${UI}`;
    g.fillStyle = this.battery < 15 ? this.C.red : this.C.text;
    g.fillText(`▮ ${this.battery}%   ${hhmm(roomNow())}`, W - 7, MB / 2 + 0.5);
    g.textAlign = 'left';
  }

  drawDock() {
    const g = this.g, n = this.dock.length; if (!n) return;
    const sz = 11, gap = 6, w = n * sz + (n - 1) * gap + 14, x0 = (this.W - w) / 2, y = this.H - DOCK + 1;
    g.fillStyle = 'rgba(255,255,255,0.09)'; roundRect(g, x0, y, w, DOCK - 3, 5); g.fill();
    this.dock.forEach((app, i) => {
      const x = x0 + 7 + i * (sz + gap), on = app === this.focal;
      g.globalAlpha = on ? 1 : 0.45; drawIcon(g, app, x, y + 1.5, sz); g.globalAlpha = 1;
      if (on) { g.fillStyle = this.C.text; g.beginPath(); g.arc(x + sz / 2, y + sz + 3.2, 1.1, 0, 7); g.fill(); }
    });
  }

  // the alt-tab switcher: the open apps, the one we're switching to ringed and named
  drawAltTab() {
    if (!this.switchAlt || !this.focal) return;
    const age = this.t - this.switchT; if (age < 0 || age > 0.6) return;
    const a = Math.min(1, age / 0.06, (0.6 - age) / 0.15);
    const g = this.g, apps = this.dock.slice(-6), n = apps.length, sz = 26, gap = 8;
    const w = n * sz + (n - 1) * gap + 20, h = sz + 32, x0 = (this.W - w) / 2, y0 = (this.H - h) / 2 - 4;
    g.globalAlpha = a;
    g.fillStyle = 'rgba(16,18,26,0.9)'; roundRect(g, x0, y0, w, h, 10); g.fill();
    apps.forEach((app, i) => {
      const x = x0 + 10 + i * (sz + gap), on = app === this.focal;
      g.globalAlpha = a * (on ? 1 : 0.5); drawIcon(g, app, x, y0 + 8, sz); g.globalAlpha = a;
      if (on) { g.strokeStyle = this.C.accent; g.lineWidth = 2; roundRect(g, x - 3, y0 + 5, sz + 6, sz + 6, 7); g.stroke(); }
    });
    g.font = `bold 11px ${UI}`; g.fillStyle = this.C.text; g.textAlign = 'center'; g.textBaseline = 'middle';
    g.fillText(this.appName(this.focal), this.W / 2, y0 + sz + 22); g.textAlign = 'left';
    g.globalAlpha = 1;
  }

  drawWindow(app: string, dx: number, alpha: number, front: boolean): void {
    const g = this.g; let [x, y, w, h] = this.rect(); x += dx;
    if (alpha <= 0.01) return;
    g.save(); g.globalAlpha = Math.min(1, alpha);
    g.fillStyle = 'rgba(0,0,0,0.45)'; roundRect(g, x + 2, y + 3, w, h, 6); g.fill();
    g.fillStyle = (app === 'chat' && this.C.chatBg) || BODY[app] || this.C.win; roundRect(g, x, y, w, h, 6); g.fill();
    g.save(); roundRect(g, x, y, w, h, 6); g.clip();
    // one chrome for every app: lights, icon, name, context
    g.fillStyle = front ? '#353b51' : this.C.title; g.fillRect(x, y, w, TB);
    ['#ff5f57', '#febc2e', '#28c840'].forEach((c, i) => { g.fillStyle = front ? c : '#555a66'; g.beginPath(); g.arc(x + 8 + i * 9, y + TB / 2, 2.7, 0, 7); g.fill(); });
    drawIcon(g, app, x + 36, y + 3, 11);
    g.font = `bold 10px ${UI}`; g.fillStyle = this.C.text; g.textBaseline = 'middle';
    const name = this.appName(app); g.fillText(name, x + 51, y + TB / 2 + 0.5);
    // until a new step's headline is due, the window keeps its last shot: never an empty Editor or Terminal
    const s = shotOnScreen(this.shots[app], this.lastShots[app], this.t);
    const ctx = this.windowContext(app, s);
    // steps folded into this one ("+3 steps"): a small counter at the title bar's right, never a line of output
    const more = s?.more && this.t >= s.headT ? s.more : '';
    g.font = `bold 8.5px ${UI}`; const pw = more ? g.measureText(more).width + 10 : 0;
    if (more) {
      const px = x + w - 6 - pw; g.fillStyle = 'rgba(255,255,255,0.12)'; roundRect(g, px, y + TB / 2 - 6, pw, 12, 6); g.fill();
      g.fillStyle = this.C.dim; g.textBaseline = 'middle'; g.fillText(more, px + 5, y + TB / 2 + 0.5);
    }
    g.font = `bold 10px ${UI}`;
    if (ctx) { const nx = x + 51 + g.measureText(name).width + 6; g.font = `9.5px ${UI}`; g.fillStyle = this.C.dim; g.fillText(fit(g, '— ' + ctx, x + w - 8 - nx - (pw ? pw + 4 : 0)), nx, y + TB / 2 + 0.5); }
    if (s && (s.ok === false || (s.app === 'tests' && s.ok)) && this.t >= s.payT) { g.fillStyle = s.ok === false ? this.C.red : this.C.green; g.fillRect(x, y + TB - 2, w, 2); }
    const fn = ({ chat: this.drawChat, dm: this.drawDM, notes: this.drawNotes, browser: this.drawBrowser, files: this.drawFiles, tests: this.drawTests, game: this.drawPastime, texts: this.drawTexts, feed: this.drawPastime, typing: this.drawPastime, order: this.drawPastime } as Record<string, (x: number, y: number, w: number, h: number, s?: Planned) => void>)[app] || this.drawShot;
    fn.call(this, x, y + TB, w, h - TB, s);
    if (front) this.drawThinking(x, y + TB, w, h - TB, app);
    g.restore(); g.restore();
  }
  /** An app's name on screen: the games' window is named after the game being played. */
  appName(app: string): string { return app === 'game' && this.pastime ? GAME_NAME[this.pastime.run.kind] ?? 'Games' : APP_NAMES[app as AppName] || app; }
  windowContext(app: string, s: Planned | undefined = this.shots[app]): string {
    if (app === 'chat') return '#ops · Boss, you';
    if (app === 'dm') return '@' + plainName(this.teamActive());
    if (app === 'editor') return s?.ctx || '';
    if (app === 'tests' || app === 'git' || app === 'search') return s?.title || (app === 'tests' ? s?.ctx || '' : ''); // the agent's words for the step
    if (app === 'browser') return '';
    if (app === 'notes') return 'plan.txt';
    if (app === 'term') return 'zsh';
    if (app === 'files') return 'speed-read';
    if (app === 'texts') return this.textWith;
    return '';
  }

  // the headline row every tool app shares: big plain text (two lines rather than cut), a status pill on
  // the right. Returns the height it takes, so the body starts below it.
  drawHead(x: number, y: number, w: number, s: Planned, { text = s.head, color = this.C.text, mono = false, badge = s.badge, badgeColor = null as string | null, light = false, badgeScale = 1 }: { text?: string; color?: string; mono?: boolean; badge?: string | null; badgeColor?: string | null; light?: boolean; badgeScale?: number } = {}): number {
    const g = this.g;
    g.font = `bold 9.5px ${UI}`; const bw = badge ? g.measureText(badge).width + 12 : 0;
    const avail = w - 18 - bw - (badge ? 6 : 0);
    g.font = mono ? `bold 14px ${FONT}` : `bold 16px ${UI}`;
    let rows = [String(text)], lh = 0;
    if (g.measureText(text).width > avail) {
      g.font = mono ? `bold 12.5px ${FONT}` : `bold 14px ${UI}`; lh = 15;
      rows = wrap(g, String(text), avail);
      if (rows.length > 2) rows = [rows[0], fit(g, rows.slice(1).join(' '), avail)];
    }
    const hh = rows.length > 1 ? HEAD + 12 : HEAD;
    if (this.t < s.headT) return hh;
    // a result taking over its own running view keeps the headline still (no second fade-in)
    const a = s.cont ? 1 : ease((this.t - s.headT) / 0.15), ga = g.globalAlpha; g.globalAlpha = ga * a;
    const font = g.font;
    if (badge) {
      const cx = x + w - 8 - bw / 2, cy = y + 14.5, sc = badgeScale;
      g.save(); g.translate(cx, cy); g.scale(sc, sc);
      g.font = `bold 9.5px ${UI}`;
      g.fillStyle = badgeColor || (light ? '#dde3ee' : 'rgba(255,255,255,0.1)'); roundRect(g, -bw / 2, -7, bw, 14, 7); g.fill();
      g.fillStyle = badgeColor ? '#0d0f14' : light ? '#334' : this.C.text; g.textBaseline = 'middle'; g.textAlign = 'center'; g.fillText(badge, 0, 0.5); g.textAlign = 'left';
      g.restore();
    }
    g.font = font; g.fillStyle = color; g.textBaseline = 'middle';
    if (rows.length === 1) g.fillText(rows[0], x + 9, y + HEAD / 2 + 1 + (1 - a) * 4);
    else rows.forEach((r, k) => g.fillText(r, x + 9, y + 10 + k * lh + (1 - a) * 4));
    g.globalAlpha = ga;
    return hh;
  }

  // body lines: revealed one by one (s.lineT); code typed in, readable lines two words at a time.
  // A line too wide for the window wraps to a second, indented row (cut only after that). Returns rows used.
  drawLines(x: number, y: number, w: number, h: number, s: Planned, { light = false } = {}): number {
    const g = this.g; let row = 0; const maxRows = Math.floor(h / LH);
    g.textBaseline = 'middle';
    for (let i = 0; i < s.lines.length; i++) {
      const t0 = s.lineT[i]!; if (this.t < t0) break;
      const [text, kind, extra] = s.lines[i]!, tx = x + 9;
      const code = kind === 'add' || kind === 'del' || kind === 'ctx', ix = code ? 13 : 0;
      g.font = kind === 'link' ? `bold ${FS}px ${UI}` : kind === 'site' ? `10px ${UI}` : `${FS}px ${FONT}`;
      const avail = w - 18 - ix;
      let parts = [String(text)];
      if (WRAP.has(kind) && g.measureText(text).width > avail) parts = wrap2(g, String(text), avail);
      if (row + parts.length > maxRows) break;
      // how much of the line is visible yet (typed for code and commands, word by word for the rest)
      const slot = (s.lineT[i + 1] ?? s.doneT) - t0;
      const wt = s.wordT?.[i];
      let n = String(text).length;
      if (wt) { const k = wt.filter(q => this.t >= q).length, tk = tokens(text); n = k >= tk.length ? n : (String(text).match(/^\s*/)![0] + tk.slice(0, k).join('')).trimEnd().length; }
      else if (kind === 'add' || kind === 'cmd') n = Math.ceil(n * Math.min(1, (this.t - t0) / Math.max(0.12, slot * 0.9)));
      let left = n;
      parts.forEach((part, r) => {
        const yy = y + (row + r) * LH, mid = yy + LH / 2, px = tx + ix + (r ? 8 : 0);
        const vis = part.slice(0, Math.max(0, left)); left -= part.length + 1;
        if (kind === 'add' || kind === 'del') {
          g.fillStyle = kind === 'add' ? 'rgba(80,200,120,0.17)' : 'rgba(255,90,90,0.17)'; g.fillRect(x, yy + 0.5, w, LH - 1);
          if (!r) { g.font = `bold ${FS}px ${FONT}`; g.fillStyle = kind === 'add' ? this.C.green : this.C.red; g.fillText(kind === 'add' ? '+' : '−', tx, mid); }
          g.font = `${FS}px ${FONT}`;
          if (kind === 'del') { g.fillStyle = '#ff9a9a'; g.fillText(vis, px, mid); } else drawCode(g, vis, px, mid);
          if (kind === 'add' && n < String(text).length && vis.length && vis.length < part.length) this.caret(px + g.measureText(vis).width + 1, mid);
          return;
        }
        if (kind === 'ctx') { g.font = `${FS}px ${FONT}`; const ga = g.globalAlpha; g.globalAlpha = ga * 0.55; drawCode(g, vis, px, mid); g.globalAlpha = ga; return; }
        if (kind === 'hit') {
          g.font = `bold ${FS - 1}px ${FONT}`; g.fillStyle = this.C.accent; const loc = fit(g, text, w * 0.45); g.fillText(loc, tx, mid);
          const lw = g.measureText(loc).width + 8; g.font = `${FS}px ${FONT}`;
          const line = fit(g, extra || '', w - 18 - lw), hx = tx + lw;
          // the words searched for, marked where they are in the line
          for (const [a, b] of matchSpans(line, s.match, s.nocase)) {
            const x0 = hx + g.measureText(line.slice(0, a)).width, x1 = hx + g.measureText(line.slice(0, b)).width;
            g.fillStyle = 'rgba(255,209,102,0.3)'; g.fillRect(x0 - 1, mid - 8, x1 - x0 + 2, 16);
          }
          g.fillStyle = this.C.text; g.fillText(line, hx, mid);
          return;
        }
        if (kind === 'file') {
          g.fillStyle = this.C.dim; g.fillRect(tx, mid - 5, 7, 9); g.fillStyle = BODY.files; g.fillRect(tx + 1.5, mid - 2, 4, 1); g.fillRect(tx + 1.5, mid + 0.5, 4, 1);
          g.font = `${FS}px ${FONT}`; const ps = text.split('/'), base = ps.pop(), dir = ps.length ? ps.join('/') + '/' : '';
          g.fillStyle = this.C.dim2 || DIM2; g.fillText(dir, tx + 12, mid); g.fillStyle = this.C.text; g.fillText(fit(g, base, w - 30 - g.measureText(dir).width), tx + 12 + g.measureText(dir).width, mid);
          return;
        }
        if (kind.startsWith('git')) {
          const L = ({ gitM: ['M', this.C.yellow], gitA: ['A', this.C.green], gitD: ['D', this.C.red], gitU: ['U', this.C.dim] } as Record<string, [string, string]>)[kind] || ['?', this.C.dim];
          g.fillStyle = L[1]; roundRect(g, tx, mid - 6, 12, 12, 3); g.fill();
          g.font = `bold 9px ${UI}`; g.fillStyle = '#111'; g.textAlign = 'center'; g.fillText(L[0], tx + 6, mid + 0.5); g.textAlign = 'left';
          g.font = `${FS}px ${FONT}`; g.fillStyle = this.C.text; g.fillText(fit(g, text, w - 36), tx + 18, mid);
          return;
        }
        if (kind === 'link' || kind === 'site') {
          g.font = kind === 'link' ? `bold ${FS}px ${UI}` : `10px ${UI}`; g.fillStyle = kind === 'link' ? '#9ec1ff' : '#7fd49a';
          g.fillText(vis, px, mid); return;
        }
        g.font = `${FS}px ${FONT}`;
        g.fillStyle = kind === 'cmd' ? this.C.yellow : kind === 'bad' ? this.C.red : kind === 'good' ? this.C.green : kind === 'dim' ? (this.C.dim2 || DIM2) : light ? '#333' : '#c2c6d2';
        g.fillText(vis, px, mid);
      });
      row += parts.length;
    }
    return row;
  }
  /**
   * A command at work (live until its result comes; a replay for its compressed wait): the command typed in (an inline
   * script in words), the files it names, and a calm spinner with the seconds so far. Nothing made up: no output is
   * shown before the session has it.
   */
  drawWorking(x: number, y: number, w: number, h: number, s: Planned, verb: string): void {
    const g = this.g; let row = 0; const maxRows = Math.max(1, Math.floor((h - 4) / LH)), top = y + 3;
    const mid = (r: number) => top + r * LH + LH / 2;
    const cmd = cmdLine(s);
    g.textBaseline = 'middle';
    if (cmd && maxRows > 1) {
      // a command is typed in (a result carrying on from its running view has it whole); words read as words
      // (monospace like the line it becomes once the result lands; a shell command in its colour, words dimmed)
      const shell = cmd.startsWith('$ ');
      g.font = `${FS}px ${FONT}`;
      const parts = wrap2(g, cmd, w - 18).slice(0, Math.max(1, maxRows - 1));
      let left = s.cont || !shell ? cmd.length : Math.ceil(cmd.length * Math.min(1, (this.t - s.headT) / 0.5));
      parts.forEach((part, r) => {
        const vis = part.slice(0, Math.max(0, left)); left -= part.length + 1;
        g.fillStyle = shell ? this.C.yellow : (this.C.dim2 || DIM2); g.fillText(vis, x + 9 + (r ? 8 : 0), mid(row + r));
      });
      row += parts.length;
    }
    // the files it names that its line doesn't show already
    const files = (s.touches || []).map(f => f.split('/').pop() || f).filter(f => !cmd?.includes(f));
    if (files.length && row < maxRows - 1) {
      const m = mid(row), tx = x + 9;
      g.fillStyle = this.C.dim; g.fillRect(tx, m - 5, 7, 9); g.fillStyle = BODY[s.app] || this.C.win; g.fillRect(tx + 1.5, m - 2, 4, 1); g.fillRect(tx + 1.5, m + 0.5, 4, 1);
      g.font = `${FS}px ${FONT}`; g.fillStyle = this.C.dim2 || DIM2; g.fillText(fit(g, files.join(' · '), w - 32), tx + 12, m);
      row++;
    }
    const secs = waitSeconds(s, this.t, s.ok === null);
    const m = mid(row) + 3;
    this.spinner(x + 15, m, s.headT);
    g.font = `${FS}px ${UI}`; g.fillStyle = this.C.dim2 || DIM2; g.textBaseline = 'middle';
    g.fillText(`${verb}…${secs == null ? '' : `  ${secs} s`}`, x + 27, m + 0.5);
  }
  /**
   * The result landing: under the command line its real output scrolls by, one line at a time and steadily (a test
   * run's tests tick in instead), until the summary lands at payT. Texture, not text to read: smaller and dimmer.
   */
  drawReveal(x: number, y: number, w: number, h: number, s: Planned, rows0?: Array<[string, string]>): void {
    const g = this.g, top = y + 3; let used = 0;
    const cmd = rows0 ? null : cmdLine(s);
    g.textBaseline = 'middle';
    if (cmd) {
      g.font = `${FS}px ${FONT}`; g.fillStyle = this.C.dim2 || DIM2;
      g.fillText(fit(g, cmd, w - 18), x + 9, top + LH / 2); used = LH;
    }
    const rows: Array<[string, string]> = rows0 ?? (s.out || []).map(l => [l, OUT_TONE(l)]);
    const n = rowsShown(rows.length, s.revealT, s.payT, this.t);
    const big = !!rows0, lh = big ? LH : 14.5, room = Math.max(1, Math.floor((h - used - 4) / lh));
    const shown = rows.slice(Math.max(0, n - room), n);
    g.font = big ? `${FS}px ${FONT}` : `11.5px ${FONT}`;
    shown.forEach(([text, tone], i) => {
      const yy = top + used + i * lh + lh / 2;
      g.fillStyle = tone === 'pass' ? '#8fd4a0' : tone === 'fail' ? '#ff8f8f' : tone === 'skip' ? this.C.dim : '#9aa3b8';
      const mark = big ? (tone === 'pass' ? '✓ ' : tone === 'fail' ? '✗ ' : '– ') : '';
      g.fillText(fit(g, mark + text, w - 18), x + 9, yy);
    });
  }
  // a text cursor: steady unless blinking is on (setting 'blinking', default off)
  caret(x: number, mid: number, wdt = 1.6, color: string = this.C.text): void {
    if (!steady() && Math.floor(this.t * 3) % 2) return;
    this.g.fillStyle = color; this.g.fillRect(x, mid - FS * 0.5, wdt, FS);
  }

  // terminal, search, git, editor: headline + lines
  drawShot(x: number, y: number, w: number, h: number, s?: Planned): void {
    const g = this.g; if (!s) return;
    const app = s.app, ph = phaseOf(s, this.t);
    if (app === 'editor' && s.tabs && s.tabs.length > 1) { const th = this.drawTabs(x, y, w, s.tabs, s.head); y += th; h -= th; }
    let hh: number;
    if (app === 'term') {
      const failed = s.ok === false, settled = ph === 'settled' && this.t >= s.payT;
      // until the result has landed: the command's own words (a failure's error is its headline once it has run)
      hh = this.drawHead(x, y, w, s, !settled ? { text: workHead(s), color: this.C.yellow, mono: true, badge: null }
        : { mono: !failed, color: failed ? this.C.red : this.C.yellow, badge: s.badge, badgeColor: failed ? this.C.red : null });
    } else if (app === 'editor') hh = this.drawHead(x, y, w, s, { badge: s.isNew ? (s.fileLines ? `new file · ${s.fileLines} lines` : 'new file') : s.written ? 'edited' : `+${s.plus} −${s.minus}` });
    else if (app === 'search') hh = this.drawHead(x, y, w, s, { color: '#d8c8ff', badge: ph === 'settled' ? s.badge : null });
    else if (app === 'git') hh = this.drawHead(x, y, w, s, { color: '#ffc49a', text: ph === 'settled' ? s.head : workHead(s) });
    else hh = this.drawHead(x, y, w, s);
    if (this.t >= s.headT) { g.fillStyle = 'rgba(255,255,255,0.06)'; g.fillRect(x + 8, y + hh, w - 16, 1); } // the rule comes with the headline
    if (ph === 'working' && app !== 'editor') return this.drawWorking(x, y + hh, w, h - hh, s, app === 'search' ? 'searching' : 'running');
    if (ph === 'reveal') return this.drawReveal(x, y + hh, w, h - hh, s);
    const rows = this.drawLines(x, y + hh + 3, w, h - hh - 6, s);
    // the shell waits for the next command: a prompt with a cursor
    if (app === 'term' && this.t >= s.doneT && rows < Math.floor((h - hh - 6) / LH)) {
      const mid = y + hh + 3 + rows * LH + LH / 2;
      g.font = `${FS}px ${FONT}`; g.fillStyle = this.C.green; g.textBaseline = 'middle'; g.fillText('$', x + 9, mid);
      this.caret(x + 9 + g.measureText('$ ').width, mid, FS * 0.6, this.C.text);
    }
  }
  /** The editor's tabs: the files opened in this watch, the one in front lit, a new file marked with a dot. Returns its height. */
  drawTabs(x: number, y: number, w: number, tabs: Array<{ name: string; isNew: boolean }>, cur: string): number {
    const g = this.g, th = 16; g.font = `10px ${UI}`; g.textBaseline = 'middle';
    g.fillStyle = 'rgba(0,0,0,0.22)'; g.fillRect(x, y, w, th);
    // the newest at the right; older ones as many as fit, the oldest dropped first
    const widths = tabs.map(t => Math.min(110, g.measureText(t.name).width + (t.isNew ? 22 : 16)));
    let first = tabs.length - 1, total = widths[first]!;
    while (first > 0 && total + widths[first - 1]! + 2 <= w - 8) total += widths[--first]! + 2;
    let tx = x + 4;
    for (let i = first; i < tabs.length; i++) {
      const t = tabs[i]!, on = t.name === cur, tw = widths[i]!;
      g.fillStyle = on ? (BODY.editor || this.C.win) : 'rgba(255,255,255,0.05)'; roundRect(g, tx, y + 2, tw, th - 2, 3); g.fill();
      if (on) { g.fillStyle = this.C.accent; g.fillRect(tx + 2, y + 2, tw - 4, 1.5); }
      g.fillStyle = on ? this.C.text : this.C.dim; g.fillText(fit(g, t.name, tw - (t.isNew ? 20 : 12)), tx + 6, y + th / 2 + 1);
      if (t.isNew) { g.fillStyle = on ? this.C.green : 'rgba(107,227,138,0.55)'; g.beginPath(); g.arc(tx + tw - 7, y + th / 2 + 1, 2, 0, 7); g.fill(); }
      tx += tw + 2;
    }
    return th;
  }

  drawTests(x: number, y: number, w: number, h: number, s?: Planned): void {
    const g = this.g; if (!s) return;
    const ph = phaseOf(s, this.t), done = ph === 'settled', failed = s.ok === false;
    // a pass gets a small relief beat: the PASS pill swells once (one-shot, not a blink)
    const grow = !failed && done ? 1 + 0.35 * Math.sin(Math.PI * Math.min(1, Math.max(0, (this.t - s.payT) / 0.6))) : 1;
    // until the result has landed: the agent's words for the run (or plain ones); then the result and its pill
    const hh = !done ? this.drawHead(x, y, w, s, { text: workHead(s), color: s.title ? this.C.text : this.C.dim })
      : this.drawHead(x, y, w, s, { color: failed ? this.C.red : this.C.green, badge: failed ? 'FAIL' : 'PASS', badgeColor: failed ? this.C.red : this.C.green, badgeScale: grow });
    if (this.t >= s.headT) { g.fillStyle = 'rgba(255,255,255,0.06)'; g.fillRect(x + 8, y + hh, w - 16, 1); }
    if (ph === 'before') return;
    if (ph === 'working') return this.drawWorking(x, y + hh, w, h - hh, s, 'running');
    // the run: one square per test (pass green, fail red), filling in as the result lands
    const c = s.counts || { total: 0, passed: 0, failed: 0, errors: 0, skipped: 0, dots: '' }, by = y + hh + 5;
    const k = done ? 1 : Math.min(1, Math.max(0, (this.t - s.revealT) / Math.max(0.1, s.payT - s.revealT)));
    const sz = squareSize(c.total, w - 18);
    let barH = 8;
    if (sz) {
      const st = dotStates(c)!, shown = Math.floor(c.total * k);
      for (let i = 0; i < c.total; i++) {
        const col = i % sz.per, row = Math.floor(i / sz.per);
        g.fillStyle = i >= shown ? 'rgba(255,255,255,0.08)' : st[i] === '.' ? this.C.green : st[i] === 's' ? this.C.dim : this.C.red;
        g.fillRect(x + 9 + col * (sz.sq + sz.gp), by + row * (sz.sq + sz.gp), sz.sq, sz.sq);
      }
      barH = sz.rows * (sz.sq + sz.gp);
    } else {
      g.fillStyle = 'rgba(255,255,255,0.08)'; g.fillRect(x + 9, by, w - 18, 6);
      const pf = c.total ? c.passed / c.total : failed ? 0.7 : 1;
      g.fillStyle = this.C.green; g.fillRect(x + 9, by, (w - 18) * pf * k, 6);
      if (failed) { g.fillStyle = this.C.red; g.fillRect(x + 9 + (w - 18) * pf, by, (w - 18) * (1 - pf) * (done ? 1 : 0), 6); }
    }
    if (ph === 'reveal') {
      // the tests tick in by name (or the run's real output scrolls by)
      if (s.tests?.length || s.out?.length) this.drawReveal(x, by + barH, w, h - hh - barH - 8, s, s.tests?.length ? s.tests : undefined);
      return;
    }
    this.drawLines(x, by + barH + 2, w, h - hh - barH - 8, s);
  }

  drawBrowser(x: number, y: number, w: number, h: number, s?: Planned): void {
    // a night-mode browser (a white page is harsh in a dark room): address bar, loading line, the action, the page
    const g = this.g; if (!s) return;
    const ph = phaseOf(s, this.t), loading = ph === 'working' || this.t < s.payT;
    g.fillStyle = '#202533'; g.fillRect(x, y, w, 18);
    g.fillStyle = '#2c3344'; roundRect(g, x + 8, y + 3, w - 16, 12, 6); g.fill();
    // while it loads, the tab's spinner sits in the address bar
    if (loading && this.t >= s.headT) { g.save(); g.translate(x + 16, y + 9.5); g.scale(0.62, 0.62); this.spinner(0, 0, s.headT); g.restore(); }
    g.font = `9px ${UI}`; g.fillStyle = '#9aa3b8'; g.textBaseline = 'middle'; g.fillText(fit(g, s.url || '', w - 40), x + (loading ? 24 : 15), y + 9.5);
    const k = ph === 'working' ? 0.2 + 0.6 * (1 - Math.exp(-(this.t - s.headT) / 4)) : Math.min(1, Math.max(0, (this.t - s.headT) / Math.max(0.1, s.payT - s.headT)));
    if (k < 1) { g.fillStyle = this.C.accent; g.fillRect(x, y + 17, w * k, 1.5); }
    if (this.t < s.headT) return;
    const yy = y + 18;
    if (s.page) {
      // a step on a page: the action as the headline, then the page itself, drawn as a wireframe
      const hh = this.drawHead(x, yy, w, s, { color: '#e8ecf6' });
      this.drawPage(x + 8, yy + hh + 4, w - 16, h - 18 - hh - 8, s);
      return;
    }
    g.strokeStyle = this.C.accent; g.lineWidth = 1.8; g.beginPath(); g.arc(x + 15, yy + 12.5, 4, 0, 7); g.stroke(); g.beginPath(); g.moveTo(x + 18, yy + 15.5); g.lineTo(x + 21, yy + 18.5); g.stroke();
    const hh = this.drawHead(x + 16, yy, w - 16, s, { color: '#e8ecf6' });
    g.fillStyle = 'rgba(255,255,255,0.08)'; g.fillRect(x + 8, yy + hh, w - 16, 1);
    if (ph === 'working') return this.drawWorking(x, yy + hh, w, h - hh - 18, s, s.url === 'web search' ? 'searching the web' : 'loading');
    this.drawLines(x, yy + hh + 3, w, h - hh - 24, s);
  }
  /**
   * The page a browser step acts on, as a wireframe: its title (the page's own once the result names it, else its
   * address), a few grey lines of text, and the element the step acts on: a button pressed, a field typed into (dots,
   * never what was typed), a key; the pointer moves to it and clicks once. Laid out from the address, so the same page
   * looks the same each time. A value the step returned shows under it.
   */
  drawPage(x: number, y: number, w: number, h: number, s: Planned): void {
    const g = this.g, P = s.page!, pend = s.ok === null;
    if (h < 40) return;
    g.save(); roundRect(g, x, y, w, h, 5); g.clip();
    g.fillStyle = '#1b2130'; g.fillRect(x, y, w, h);
    g.fillStyle = '#232a3b'; g.fillRect(x, y, w, 20);
    const title = P.title || (s.url || '').replace(/^[^/]*/, '') || s.url || 'page';
    g.font = `bold 11px ${UI}`; g.fillStyle = '#e8ecf6'; g.textBaseline = 'middle'; g.fillText(fit(g, title, w - 16), x + 8, y + 10.5);
    // grey lines of text: widths from the address (the same page, the same look)
    let seed = 7; for (const ch of String(s.url || title)) seed = (seed * 31 + ch.charCodeAt(0)) >>> 0;
    const rnd = () => { seed = (seed * 1103515245 + 12345) >>> 0; return (seed >>> 8) / 16777216; };
    const lines = h > 110 ? 3 : 2;
    for (let i = 0; i < lines; i++) { g.fillStyle = 'rgba(255,255,255,0.1)'; roundRect(g, x + 8, y + 28 + i * 10, (w - 16) * (0.45 + rnd() * 0.5), 5, 2.5); g.fill(); }
    let ey = y + 28 + lines * 10 + 6;
    const act = P.act, target = P.target;
    const el = /^(click|double-click|right-click|point at|pick an option|drag|drop|upload a file|find)$/.test(act) ? 'button' : /^(type into|type|fill in a form)$/.test(act) ? 'field' : act === 'press' ? 'key' : null;
    let tx = 0, ty = 0;
    const landed = this.t >= s.payT && !pend;
    if (el && target) {
      g.font = `bold ${FS - 1.5}px ${UI}`;
      const label = el === 'key' ? target : target.replace(/^["“]|["”]$/g, '');
      const bw = Math.min(w - 16, g.measureText(label).width + 22), bh = 20, bx = x + 8 + (w - 16 - bw) * (0.1 + rnd() * 0.3);
      if (el === 'field') {
        g.font = `10px ${UI}`; g.fillStyle = this.C.dim; g.fillText(fit(g, label, w - 16), x + 8, ey + 5); ey += 11;
        const fw = Math.min(w - 16, 190); g.strokeStyle = landed || this.t >= s.headT + 0.4 ? this.C.accent : 'rgba(255,255,255,0.25)'; g.lineWidth = 1.2; roundRect(g, x + 8, ey, fw, bh, 4); g.stroke();
        // dots for what was typed (never the text itself), appearing as it is typed
        const dots = Math.floor(Math.min(1, Math.max(0, (this.t - s.headT - 0.5) / Math.max(0.3, s.payT - s.headT - 0.5))) * 8);
        g.fillStyle = this.C.text; for (let i = 0; i < dots; i++) { g.beginPath(); g.arc(x + 16 + i * 8, ey + bh / 2, 2, 0, 7); g.fill(); }
        tx = x + 8 + fw - 14; ty = ey + bh / 2;
      } else if (el === 'key') {
        const kw = Math.max(34, g.measureText(label).width + 14); g.fillStyle = landed ? this.C.accent : '#3a4256'; roundRect(g, x + 8, ey, kw, bh, 4); g.fill();
        g.fillStyle = landed ? '#0d0f14' : this.C.text; g.textAlign = 'center'; g.fillText(fit(g, label, kw - 6), x + 8 + kw / 2, ey + bh / 2 + 0.5); g.textAlign = 'left';
      } else {
        g.fillStyle = landed ? this.C.accent : '#33405c'; roundRect(g, bx, ey, bw, bh, 5); g.fill();
        g.fillStyle = landed ? '#0d0f14' : '#dfe7ff'; g.fillText(fit(g, label, bw - 12), bx + 11, ey + bh / 2 + 0.5);
        tx = bx + bw - 9; ty = ey + bh * 0.55; // on the button, clear of its label
      }
      ey += bh + 6;
      // the pointer: from the page's corner to the element, then one click ring as the step lands
      if (tx) {
        const k = ease((this.t - s.headT) / Math.max(0.3, Math.min(0.8, s.payT - s.headT - 0.1)));
        const px = x + w - 30 + (tx - (x + w - 30)) * k, py = y + h - 14 + (ty - (y + h - 14)) * k;
        const ring = this.t - s.payT;
        if (landed && ring < 0.35 && /click/.test(act)) { g.strokeStyle = 'rgba(127,176,255,' + (0.8 * (1 - ring / 0.35)).toFixed(2) + ')'; g.lineWidth = 1.5; g.beginPath(); g.arc(px, py, 4 + ring * 30, 0, 7); g.stroke(); }
        g.fillStyle = '#f4f6fb'; g.strokeStyle = '#111'; g.lineWidth = 1;
        g.beginPath(); g.moveTo(px, py); g.lineTo(px, py + 12); g.lineTo(px + 3.2, py + 9); g.lineTo(px + 5.6, py + 13.6); g.lineTo(px + 7.4, py + 12.8); g.lineTo(px + 5.1, py + 8.4); g.lineTo(px + 9, py + 8.2); g.closePath(); g.fill(); g.stroke();
      }
    } else if (act === 'take a screenshot' && landed) {
      // the viewfinder's corners round the page, once it's taken
      g.strokeStyle = 'rgba(255,255,255,0.55)'; g.lineWidth = 1.5;
      for (const [cx, cy, dx, dy] of [[x + 4, y + 24, 1, 1], [x + w - 4, y + 24, -1, 1], [x + 4, y + h - 4, 1, -1], [x + w - 4, y + h - 4, -1, -1]] as const) { g.beginPath(); g.moveTo(cx, cy + dy * 9); g.lineTo(cx, cy); g.lineTo(cx + dx * 9, cy); g.stroke(); }
    }
    g.restore();
    // a value the step returned, under the page
    if (s.lines.length && ey < y + h - 8) this.drawLines(x - 8, ey - 2, w + 16, y + h - ey, s);
  }
  drawFiles(x: number, y: number, w: number, h: number, s?: Planned): void {
    const g = this.g; if (!s || !s.files || !s.fileT) return;
    const files = s.files;
    const n = files.length, done = s.fileT.filter(t => this.t >= t).length, cur = Math.max(0, done - 1);
    const HD = this.drawHead(x, y, w, s, { color: '#ffe6a0', badge: `${done}/${n}` });
    // progress
    g.fillStyle = 'rgba(255,255,255,0.08)'; g.fillRect(x + 9, y + HD, w - 18, 3);
    g.fillStyle = this.C.yellow; g.fillRect(x + 9, y + HD, (w - 18) * done / n, 3);
    if (this.t < s.headT) return;
    const top = y + HD + 8, listW = n > 1 ? w * 0.5 : 0, rows = Math.max(1, Math.floor((h - HD - 12) / LH));
    const label = (f: { name: string; label?: string }) => f.label || f.name.split('/').pop() || '';
    // the list: names tick off as they're read; the newest at the bottom
    if (n > 1) {
      const first = Math.max(0, done - rows);
      for (let i = first; i < done; i++) {
        const mid = top + (i - first) * LH + LH / 2, on = i === cur && this.t < s.doneT + 0.3;
        if (on) { g.fillStyle = 'rgba(255,209,102,0.16)'; g.fillRect(x + 4, mid - LH / 2 + 1, listW - 4, LH - 2); }
        g.font = `bold 11px ${UI}`; g.fillStyle = on ? this.C.yellow : this.C.green; g.textBaseline = 'middle'; g.fillText(on ? '›' : '✓', x + 9, mid);
        g.font = `${FS}px ${FONT}`; g.fillStyle = on ? this.C.text : (this.C.dim2 || DIM2); g.fillText(fit(g, label(files[i]!), listW - 26), x + 21, mid);
      }
    }
    // a peek at the file being read: texture, not text to read
    const f = files[Math.min(cur, n - 1)], px = x + listW + 6, pw = w - listW - 14;
    if (!f || this.t < s.fileT[0]!) return;
    g.fillStyle = 'rgba(255,255,255,0.05)'; roundRect(g, px, top - 2, pw, h - HD - 12, 4); g.fill();
    g.font = `bold 10.5px ${FONT}`; g.fillStyle = this.C.text; g.textBaseline = 'middle'; g.fillText(fit(g, label(f), pw - 10), px + 6, top + 7);
    g.font = `6.5px ${FONT}`; g.globalAlpha *= 0.6;
    (f.lines.length ? f.lines : ['', '', '', '']).slice(0, Math.floor((h - HD - 34) / 8.5)).forEach((l, i) => {
      if (l) { g.fillStyle = '#9aa3b8'; g.fillText(fit(g, l, pw - 10), px + 6, top + 19 + i * 8.5); }
      else { g.fillStyle = ['#7fb0ff', '#9aa3b8', '#ffd166'][i % 3]; g.fillRect(px + 6 + (i % 3) * 5, top + 17 + i * 8.5, 20 + ((i * 37) % 50), 2.5); }
    });
    g.globalAlpha /= 0.6;
  }

  // the team messenger: newest bubble lit, older ones dimmed; "typing…" before the boss lands
  drawChat(x: number, y: number, w: number, h: number) { this.drawMessenger(x, y, w, h, this.chat.msgs, this.chat.typing, { title: '# ops', who: 'Boss, you', them: 'Boss', themColor: this.C.bossBubble || '#3d63dd', themAv: 'B', themDot: this.C.boss, agent: true }); }
  /** The colleagues window is a team chat everywhere (live, replays, the demo): the conversations down the side, where there is room. */
  drawDM(x: number, y: number, w: number, h: number) {
    if (w > 260) return this.drawTeam(x, y, w, h);
    this.drawDM1(x, y, w, h);
  }
  /** The team chat's conversation in front: the one with the latest message typed or received by now. */
  teamActive(): string {
    let best: Msg | null = null;
    for (const m of this.dmMsgs) if (m.t0 <= this.t && (!best || m.t0 >= best.t0)) best = m;
    return best?.from || this.dmWith || 'colleague';
  }
  /** The team chat: the conversations down the side (the newest first, the one in front marked), its thread beside them. */
  drawTeam(x: number, y: number, w: number, h: number): void {
    const g = this.g, C = this.C, sideW = Math.round(Math.min(170, w * 0.32)), now = this.t;
    // a conversation shows once its first message is being typed or has landed; its preview is its last one sent
    const convs = new Map<string, { name: string; at: number; last: Msg | null }>();
    for (const m of this.dmMsgs) {
      if (m.t0 > now) continue;
      const k = m.from || 'colleague', c = convs.get(k) || { name: k, at: 0, last: null };
      c.at = Math.max(c.at, m.t0); if (sentAt(m) <= now) c.last = m; convs.set(k, c);
    }
    const list = [...convs.values()].sort((a, b) => b.at - a.at);
    const active = this.teamActive();
    g.fillStyle = 'rgba(255,255,255,0.04)'; g.fillRect(x, y, sideW, h);
    g.fillStyle = 'rgba(255,255,255,0.08)'; g.fillRect(x + sideW - 1, y, 1, h);
    g.textBaseline = 'middle'; g.font = `bold 11px ${UI}`; g.fillStyle = C.dim; g.fillText('Team', x + 10, y + 14);
    let ry = y + 28;
    // each colleague one colour (avatar, bubble) in the order they joined: the first keeps the single thread's pink
    const order = [...new Set(this.dmMsgs.map(m => m.from || 'colleague'))], look = (name: string) => COLLEAGUE_LOOK[Math.max(0, order.indexOf(name)) % COLLEAGUE_LOOK.length]!;
    // what was drawn (the smoke checks it: nothing cut off, nothing wider than its row)
    this.teamRows = [];
    for (const c of list.slice(0, 6)) {
      const on = c.name === active, rh = 52, name = plainName(c.name), tw = sideW - 42;
      if (on) { g.fillStyle = 'rgba(255,255,255,0.09)'; roundRect(g, x + 4, ry, sideW - 9, rh, 6); g.fill(); }
      g.fillStyle = look(c.name)[0]; g.beginPath(); g.arc(x + 18, ry + rh / 2, 9, 0, Math.PI * 2); g.fill();
      g.fillStyle = '#fff'; g.font = `bold 10px ${UI}`; g.textAlign = 'center'; g.fillText(name[0]!.toUpperCase(), x + 18, ry + rh / 2 + 0.5); g.textAlign = 'left';
      // the plain name, then the last line sent in up to two rows, wrapped at words: never cut with an ellipsis
      g.fillStyle = on ? C.text || '#e9e4d8' : C.dim; g.font = `${on ? 'bold ' : ''}11px ${UI}`; g.fillText(name, x + 32, ry + 12);
      const row = { name, nameW: g.measureText(name).width, lines: [] as string[], widths: [] as number[], max: tw };
      g.font = `10px ${UI}`; g.fillStyle = C.dim;
      row.lines = linesAtWords(t => g.measureText(t).width, c.last ? (c.last.who === 'me' ? 'you: ' : '') + c.last.text : 'typing', tw, 2);
      row.lines.forEach((l, i) => { g.fillText(l, x + 32, ry + 27 + i * 12); row.widths.push(g.measureText(l).width); });
      this.teamRows.push(row);
      ry += rh + 3;
    }
    if (!list.length) { g.font = `11px ${UI}`; g.fillStyle = C.dim; g.fillText('no one yet', x + 10, ry + 8); }
    // the thread with the colleague in front
    const keep = this.dmMsgs, with0 = this.dmWith; this.dmMsgs = keep.filter(m => (m.from || 'colleague') === active); this.dmWith = plainName(active);
    try { this.drawDM1(x + sideW, y, w - sideW, h, look(active)); } finally { this.dmMsgs = keep; this.dmWith = with0; }
  }
  drawDM1(x: number, y: number, w: number, h: number, [themDot, themColor] = ['#d0508a', '#7a3a62']) { const tp = this.dmTypingUntil ? { who: 'me', ...this.dmTypingUntil } : null; this.drawMessenger(x, y, w, h, this.dmMsgs, tp, { title: '@ ' + (this.dmWith || 'colleague'), who: 'direct message', them: (this.dmWith || 'colleague').split(' ')[0]!, themColor, themAv: (this.dmWith || 'S')[0]!, themDot, agent: true }); }
  drawMessenger(x: number, y: number, w: number, h: number, msgs: Msg[], typing: Typing | null, o: MessengerLook): void {
    const g = this.g, C = this.C;
    const fs = 13, lh = 16, av = 7.5;
    const top = y + 2;
    let cy = y + h - 6;
    // the input: what the dev is typing sits here; on send it leaves and the bubble pops into the thread
    const compH = 24, cx0 = x + 8, cw = w - 16, cyc = y + h - compH - 4;
    cy = cyc - 4;
    const draft = draftAt(msgs, this.t), drafting = draft?.msg;
    g.fillStyle = C.inputBg || 'rgba(255,255,255,0.07)'; roundRect(g, cx0, cyc, cw, compH, 12); g.fill();
    g.font = `12px ${UI}`; g.textBaseline = 'middle';
    if (drafting) {
      let s = draft.typed;
      while (s.length && g.measureText(s).width > cw - 44) s = s.slice(1); // the tail of the draft
      g.fillStyle = '#f2f4f8'; g.fillText(s, cx0 + 10, cyc + compH / 2);
      this.caret(cx0 + 10 + g.measureText(s).width + 1, cyc + compH / 2, 1.4, '#f2f4f8');
    } else { g.fillStyle = C.dim; g.fillText(`Message ${o.title}`, cx0 + 10, cyc + compH / 2); }
    { // the send arrow: lit while there's a draft
      const ax0 = cx0 + cw - 18, ay0 = cyc + compH / 2;
      g.fillStyle = drafting ? (C.accent || '#7fb0ff') : C.dim;
      g.beginPath(); g.moveTo(ax0, ay0 - 5); g.lineTo(ax0 + 9, ay0); g.lineTo(ax0, ay0 + 5); g.lineTo(ax0 + 2, ay0); g.closePath(); g.fill();
    }
    const tp = typing && this.t >= typing.from && this.t < typing.until ? typing : null;
    if (tp) { // "Boss is typing" with three dots (they only bounce when blinking is on)
      cy -= 15;
      const label = tp.who === 'me' ? 'you are typing' : `${o.them} is typing`;
      g.font = `italic 10.5px ${UI}`; g.fillStyle = C.dim; g.textBaseline = 'middle';
      const lx = tp.who === 'me' ? x + w - 30 - g.measureText(label).width : x + 10 + av * 2;
      g.fillText(label, lx, cy + 7);
      const dx = lx + g.measureText(label).width + 5;
      for (let i = 0; i < 3; i++) { g.beginPath(); g.arc(dx + i * 5, cy + 8 - (steady() ? 0 : Math.max(0, Math.sin(this.t * 9 - i)) * 2), 1.4, 0, 7); g.fill(); }
    }
    // the agent thinking (live): on the dev's side, above the input, like someone typing; the thread moves up for it
    if (!tp && o.agent && this.thinkT != null && this.t >= this.thinkT) {
      cy -= 17;
      const label = `thinking…  ${Math.floor(this.t - this.thinkT)} s`;
      g.font = `italic 10.5px ${UI}`; g.fillStyle = C.dim; g.textBaseline = 'middle'; g.textAlign = 'left';
      const lx = x + w - 30 - g.measureText(label).width;
      g.fillText(label, lx, cy + 8);
      this.spinner(lx - 10, cy + 8, this.thinkT, C.dim);
    }
    const visible = msgs.filter(m => sentAt(m) <= this.t).slice(-4);
    g.save(); g.beginPath(); g.rect(x, top, w, y + h - top); g.clip();
    for (let i = visible.length - 1; i >= 0 && cy > top; i--) {
      const m = visible[i], mine = m.who === 'me', newest = i === visible.length - 1;
      const typedN = m.text.length; // a bubble is in the thread only once sent: whole
      g.font = `${fs}px ${UI}`;
      const maxW = w * 0.78 - 14;
      const full = wrap(g, m.text, maxW);
      // choices wrap to two rows rather than being cut
      g.font = `${fs - 1}px ${UI}`;
      const pickedNow = (k: number) => m.picked === k && this.t >= (m.pickedT ?? Infinity);
      const optRows: string[][] = (m.options || []).map((op, k) => { const r = wrap(g, `${k + 1}. ${op}${pickedNow(k) ? '  ← boss picked' : ''}`, maxW - 12); return r.length > 2 ? [r[0]!, fit(g, r.slice(1).join(' '), maxW - 12)] : r; });
      const optW = optRows.length ? Math.max(...optRows.flat().map(l => g.measureText(l).width)) + 12 : 0;
      g.font = `${fs - 2}px ${UI}`;
      const quoteRows: string[] = m.quote ? ((r: string[]) => r.length > 2 ? [r[0]!, fit(g, r.slice(1).join(' '), maxW - 14)] : r)(wrap(g, '↳ ' + m.quote, maxW - 14)) : [];
      const qW = quoteRows.length ? Math.max(...quoteRows.map(l => g.measureText(l).width)) + 10 : 0;
      g.font = `${fs}px ${UI}`;
      const bw = Math.min(maxW, Math.max(optW, qW, ...full.map(l => g.measureText(l).width))) + 16;
      // reveal by characters over the wrapped lines (the layout doesn't jump while typing)
      let left = typedN; const lines = full.map(l => { const s = l.slice(0, Math.max(0, left)); left -= l.length + 1; return s; });
      const optsOn = m.options && typedN >= m.text.length;
      const optsShown = optsOn ? m.options!.filter((_, k) => !m.optT || this.t >= m.optT[k]!) : [];
      const qh = quoteRows.length ? quoteRows.length * (lh - 2) + 6 : 0;
      let bh = full.length * lh + 10 + qh; for (const r of optRows) bh += r.length * lh + 6; if (optRows.length) bh += 2;
      // only whole bubbles: an older one that wouldn't fit is left out rather than shown with its first line cut
      // a message of mine has its ticks under it: their own row, clear of the next bubble's name label
      const slot = bubbleSlot(bh, mine && !!m.cps);
      if (cy - slot.step < top && i < visible.length - 1) break;
      cy -= slot.step;
      const pop = ease((this.t - sentAt(m)) / 0.18);
      g.globalAlpha = (newest ? 1 : 0.5) * pop;
      const ax = mine ? x + w - 8 - av : x + 8 + av, by = cy + slot.top + (1 - pop) * 5;
      g.fillStyle = mine ? '#e8913a' : o.themDot; g.beginPath(); g.arc(ax, by + av, av, 0, 7); g.fill();
      g.fillStyle = '#fff'; g.font = `bold 8px ${UI}`; g.textBaseline = 'middle'; g.textAlign = 'center'; g.fillText(mine ? 'Y' : o.themAv, ax, by + av + 0.5); g.textAlign = 'left';
      const bx = mine ? ax - av - 5 - bw : ax + av + 5;
      g.font = `bold 9px ${UI}`; g.fillStyle = C.dim; const nm = mine ? 'you' : m.isAnswer ? `${o.them} · answer` : o.them;
      g.fillText(nm, mine ? bx + bw - g.measureText(nm).width - 2 : bx + 2, cy + slot.label);
      g.fillStyle = mine ? (C.meBubble || '#2b3a55') : o.themColor; roundRect(g, bx, by, bw, bh, 8); g.fill();
      if (qh) { // the reply quote: which choice this answers
        g.fillStyle = 'rgba(255,255,255,0.16)'; roundRect(g, bx + 6, by + 5, bw - 12, qh - 3, 4); g.fill();
        g.fillStyle = '#ffffff'; g.fillRect(bx + 6, by + 5, 2, qh - 3);
        g.font = `${fs - 2}px ${UI}`; g.fillStyle = '#e4ebff'; quoteRows.forEach((l, j) => g.fillText(l, bx + 12, by + 5 + (lh - 2) / 2 + j * (lh - 2)));
      }
      g.font = `${fs}px ${UI}`; g.fillStyle = '#f2f4f8';
      lines.forEach((l, j) => g.fillText(l, bx + 8, by + 5 + qh + lh / 2 + j * lh));
      if (mine && m.cps) { // sent ✓, then delivered ✓✓ (quick: the beat doesn't wait for it)
        const tick = ticksAt(m, this.t);
        if (tick) { g.font = `9px ${UI}`; g.fillStyle = tick === '✓✓' ? (C.accent || '#7fb0ff') : C.dim; g.fillText(tick, bx + bw - g.measureText(tick).width - 3, by + bh + 7); g.font = `${fs}px ${UI}`; }
      }
      if (optsOn) {
        let oy = by + 6 + full.length * lh;
        optsShown.forEach((op, k) => {
          const r = optRows[k]!, ch = r.length * lh + 2;
          const pk = pickedNow(k);
          g.fillStyle = pk ? 'rgba(127,176,255,0.32)' : 'rgba(255,255,255,0.13)'; roundRect(g, bx + 7, oy, bw - 14, ch, 5); g.fill();
          if (pk) { g.strokeStyle = C.accent; g.lineWidth = 1.5; roundRect(g, bx + 7, oy, bw - 14, ch, 5); g.stroke(); }
          g.font = `${pk ? 'bold ' : ''}${fs - 1}px ${UI}`; g.fillStyle = pk ? '#ffffff' : '#cfe0ff'; r.forEach((row, j) => g.fillText(row, bx + 12, oy + lh / 2 + 1 + j * lh)); oy += ch + 4;
        });
      }
      g.globalAlpha = 1;
    }
    g.restore();
  }

  drawTexts(x: number, y: number, w: number, h: number) {
    const tp = this.textTyping && this.t < this.textTyping.until ? { who: 'them', ...this.textTyping } : null;
    this.drawMessenger(x, y, w, h, this.textMsgs, tp as never, { title: this.textWith, who: 'messages', them: this.textWith, themColor: this.textLook.color, themAv: this.textLook.av, themDot: '#2fb36b' });
  }
  /** The pastime under way, at how far it has got. */
  drawPastime(x: number, y: number, w: number, h: number) {
    const P = this.pastime; if (!P) return;
    const g = this.g, e = Math.max(0, this.t - P.t0), C = this.C, look: Look = { text: C.text, dim: C.dim, red: C.red, green: C.green, yellow: C.yellow, accent: C.accent, pink: C.pink, font: UI };
    g.save(); g.beginPath(); g.rect(x, y, w, h); g.clip();
    const R = P.run;
    if (R.kind === 'snake') drawSnake(g, look, x, y, w, h, R, e);
    else if (R.kind === 'bricks') drawBricks(g, look, x, y, w, h, R, e);
    else if (R.kind === 'mines') drawMines(g, look, x, y, w, h, R, e);
    else if (R.kind === 'feed') drawPosts(g, look, x, y, w, h, R, e);
    else if (R.kind === 'typing') drawTyping(g, look, x, y, w, h, R, e);
    else drawOrder(g, look, x, y, w, h, R, e);
    if (P.paused) drawPaused(g, look, x, y, w, h);
    g.restore();
  }
  drawNotes(x: number, y: number, _w: number, _h: number) {
    const g = this.g, items = this.notesItems;
    const fs = 13; g.font = `${fs}px "Comic Sans MS", "Chalkboard SE", ${UI}`; g.textBaseline = 'middle';
    items.slice(0, 5).forEach((it, i) => {
      if (this.t < (this.notesT || 0) + i * 0.25) return;
      const yy = y + 14 + i * fs * 1.7;
      g.fillStyle = '#3a3320'; g.fillText((it.done ? '☑ ' : '☐ ') + it.text, x + 10, yy);
      if (it.done) { const k = Math.min(1, (this.t - (it.t0 || 0)) / 0.3); g.fillStyle = '#c03030'; g.fillRect(x + 10, yy, g.measureText('☑ ' + it.text).width * k, 1.5); }
    });
  }

  // notifications slide in from the right under the menu bar, one at a time
  drawToasts() {
    const g = this.g;
    for (const n of this.toasts) {
      const age = this.t - n.t0; const k = Math.min(ease(age / 0.25), age > n.dur - 0.3 ? (n.dur - age) / 0.3 : 1);
      const w = Math.min(this.W * 0.68, 250);
      g.font = `11.5px ${UI}`; const lines = wrap(g, n.text, w - 34).slice(0, 3);
      const h = 22 + lines.length * 14, x = this.W - (w + 7) * k, y = MB + 6;
      g.fillStyle = 'rgba(0,0,0,0.5)'; roundRect(g, x + 2, y + 2, w, h, 8); g.fill();
      g.fillStyle = '#f6f6f8'; roundRect(g, x, y, w, h, 8); g.fill();
      g.fillStyle = this.C.boss; g.beginPath(); g.arc(x + 13, y + 13, 6.5, 0, 7); g.fill();
      g.fillStyle = '#fff'; g.font = `bold 8px ${UI}`; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText((n.from[0] || '?').toUpperCase(), x + 13, y + 13.5); g.textAlign = 'left';
      g.fillStyle = '#1c1f2a'; g.font = `bold 10.5px ${UI}`; g.fillText(n.from, x + 25, y + 12);
      g.font = `9px ${UI}`; g.fillStyle = '#889'; g.textAlign = 'right'; g.fillText('now', x + w - 9, y + 12); g.textAlign = 'left';
      g.fillStyle = '#222'; g.font = `${n.typing ? 'italic ' : ''}11.5px ${UI}`;
      lines.forEach((l, j) => g.fillText(l, x + 25, y + 26 + j * 14));
    }
  }

  drawPopups() {
    const g = this.g;
    this.popups.forEach((p, i) => {
      const age = this.t - p.t0; const k = Math.min(ease(age / 0.15), age > p.dur - 0.2 ? (p.dur - age) / 0.2 : 1);
      const w = Math.min(230, this.W - 40), h = 78, x = (this.W - w) / 2 + i * 14, y = (this.H - h) / 2 + i * 12;
      g.globalAlpha = k;
      g.fillStyle = 'rgba(0,0,0,0.5)'; g.fillRect(x + 3, y + 3, w, h);
      g.fillStyle = '#e9e9ee'; roundRect(g, x, y, w, h, 7); g.fill();
      g.fillStyle = p.kind === 'error' ? this.C.red : p.kind === 'warn' ? '#e8a13a' : this.C.accent;
      g.font = `bold 11.5px ${UI}`; g.textBaseline = 'top'; g.fillText((p.kind === 'error' ? '⛔ ' : p.kind === 'warn' ? '⚠ ' : 'ℹ ') + p.title, x + 10, y + 8);
      g.fillStyle = '#222'; g.font = `10.5px ${UI}`;
      wrap(g, p.text, w - 20).slice(0, 2).forEach((l, j) => g.fillText(l, x + 10, y + 26 + j * 13));
      g.fillStyle = '#3d63dd'; roundRect(g, x + w - 52, y + h - 20, 44, 14, 4); g.fill();
      g.fillStyle = '#fff'; g.font = `bold 9px ${UI}`; g.fillText('OK', x + w - 36, y + h - 17);
      g.globalAlpha = 1;
    });
  }
}

function roundRect(g: G, x: number, y: number, w: number, h: number, r: number) { r = Math.min(r, w / 2, h / 2); g.beginPath(); g.moveTo(x + r, y); g.arcTo(x + w, y, x + w, y + h, r); g.arcTo(x + w, y + h, x, y + h, r); g.arcTo(x, y + h, x, y, r); g.arcTo(x, y, x + w, y, r); g.closePath(); }

// app icons: a coloured tile with a drawn glyph (no emoji fonts needed)
function drawIcon(g: G, app: string, x: number, y: number, s: number) {
  g.save();
  g.fillStyle = TILE[app] || '#555'; roundRect(g, x, y, s, s, s * 0.24); g.fill();
  g.strokeStyle = '#fff'; g.fillStyle = '#fff'; g.lineWidth = Math.max(1, s * 0.1); g.lineCap = 'round'; g.lineJoin = 'round';
  const cx = x + s / 2, cy = y + s / 2, u = s / 10;
  g.beginPath();
  switch (app) {
    case 'chat': roundRect(g, x + 2 * u, y + 2.5 * u, 6 * u, 4.2 * u, 1.4 * u); g.fill(); g.beginPath(); g.moveTo(x + 3.5 * u, y + 6 * u); g.lineTo(x + 3 * u, y + 8 * u); g.lineTo(x + 5 * u, y + 6.4 * u); g.fill(); break;
    case 'dm': g.arc(cx, cy, 2.6 * u, 0, 7); g.stroke(); g.beginPath(); g.arc(cx, cy, 1 * u, 0, 7); g.fill(); break;
    case 'texts': roundRect(g, x + 2 * u, y + 2.5 * u, 6 * u, 4.2 * u, 1.4 * u); g.fill(); break;
    case 'feed': g.moveTo(x + 3 * u, y + 3.5 * u); g.lineTo(x + 7 * u, y + 3.5 * u); g.moveTo(x + 3 * u, cy); g.lineTo(x + 7 * u, cy); g.moveTo(x + 3 * u, y + 6.5 * u); g.lineTo(x + 7 * u, y + 6.5 * u); g.stroke(); break;
    case 'typing': roundRect(g, x + 1.8 * u, y + 3.2 * u, 6.4 * u, 3.8 * u, 0.8 * u); g.stroke(); for (let k = 0; k < 3; k++) g.fillRect(x + (2.8 + k * 1.6) * u, y + 4.2 * u, 0.9 * u, 0.9 * u); g.fillRect(x + 3.2 * u, y + 5.7 * u, 3.6 * u, 0.6 * u); break;
    case 'order': g.arc(cx, y + 4.2 * u, 2.2 * u, Math.PI, 0); g.lineTo(cx, y + 8 * u); g.closePath(); g.fill(); break;
    case 'game': g.arc(cx, cy, 2 * u, 0, 7); g.fill(); for (let k = 0; k < 4; k++) { const a = k * Math.PI / 4; g.moveTo(cx + Math.cos(a) * 3.2 * u, cy + Math.sin(a) * 3.2 * u); g.lineTo(cx - Math.cos(a) * 3.2 * u, cy - Math.sin(a) * 3.2 * u); } g.stroke(); break;
    case 'term': g.moveTo(x + 2.5 * u, y + 3.5 * u); g.lineTo(x + 4.5 * u, cy); g.lineTo(x + 2.5 * u, y + 6.5 * u); g.stroke(); g.beginPath(); g.moveTo(x + 5.5 * u, y + 7 * u); g.lineTo(x + 7.5 * u, y + 7 * u); g.stroke(); break;
    case 'tests': g.moveTo(x + 2.5 * u, cy); g.lineTo(x + 4.3 * u, y + 7 * u); g.lineTo(x + 7.5 * u, y + 3 * u); g.stroke(); break;
    case 'search': g.arc(x + 4.4 * u, y + 4.4 * u, 2.2 * u, 0, 7); g.stroke(); g.beginPath(); g.moveTo(x + 6 * u, y + 6 * u); g.lineTo(x + 7.8 * u, y + 7.8 * u); g.stroke(); break;
    case 'git': g.moveTo(x + 3.5 * u, y + 2.5 * u); g.lineTo(x + 3.5 * u, y + 7.5 * u); g.moveTo(x + 3.5 * u, y + 6 * u); g.quadraticCurveTo(x + 6.5 * u, y + 6 * u, x + 6.5 * u, y + 3.5 * u); g.stroke(); g.beginPath(); g.arc(x + 6.5 * u, y + 3.2 * u, 1 * u, 0, 7); g.fill(); break;
    case 'editor': g.moveTo(x + 4 * u, y + 2.5 * u); g.quadraticCurveTo(x + 2.5 * u, y + 2.5 * u, x + 3 * u, cy); g.quadraticCurveTo(x + 2.5 * u, y + 7.5 * u, x + 4 * u, y + 7.5 * u); g.moveTo(x + 6 * u, y + 2.5 * u); g.quadraticCurveTo(x + 7.5 * u, y + 2.5 * u, x + 7 * u, cy); g.quadraticCurveTo(x + 7.5 * u, y + 7.5 * u, x + 6 * u, y + 7.5 * u); g.stroke(); break;
    case 'browser': g.arc(cx, cy, 3 * u, 0, 7); g.stroke(); g.beginPath(); g.ellipse(cx, cy, 1.2 * u, 3 * u, 0, 0, 7); g.moveTo(cx - 3 * u, cy); g.lineTo(cx + 3 * u, cy); g.stroke(); break;
    case 'files': g.fillRect(x + 3.2 * u, y + 2.2 * u, 4.2 * u, 5.4 * u); g.fillStyle = TILE.files!; g.fillRect(x + 4 * u, y + 3.6 * u, 2.6 * u, 0.7 * u); g.fillRect(x + 4 * u, y + 5 * u, 2.6 * u, 0.7 * u); break;
    case 'notes': g.fillStyle = '#5a4a10'; for (let i = 0; i < 3; i++) g.fillRect(x + 2.5 * u, y + (3 + i * 1.7) * u, 5 * u, 0.8 * u); break;
  }
  g.restore();
}

// very small syntax colouring: keywords, strings, comments, numbers
const KW = /\b(def|return|import|from|class|if|else|elif|for|in|while|with|as|try|except|raise|None|True|False|const|let|function|export|async|await|assert|not|and|or)\b/;
function drawCode(g: G, text: string, x: number, y: number) {
  const re = /(#.*$|\/\/.*$|"[^"]*"|'[^']*'|\b\d+(?:\.\d+)?\b|\b\w+\b|\s+|.)/g;
  let m: RegExpExecArray | null, cx = x;
  while ((m = re.exec(text))) {
    const tok = m[0];
    g.fillStyle = /^(#|\/\/)/.test(tok) ? '#6a7390' : /^["']/.test(tok) ? '#c3e88d' : /^\d/.test(tok) ? '#f78c6c' : KW.test(tok) && tok.match(KW)![0] === tok ? '#c792ea' : /^[A-Z]/.test(tok) ? '#ffcb6b' : '#d7dae3';
    g.fillText(tok, cx, y); cx += g.measureText(tok).width;
  }
}
