// Attention: where the dev's eyes go, decided at runtime from what the laptop is doing.
// The director's camera words are only hints; the cues on the timeline say when the dev works.
//
//   focus    the agent is working: eyes on the laptop, reading the active window, tiny head motion.
//            Locked close while new screen text lands (cues, typing, the laptop's queue and holds)
//            and while a line said at the screen plays (+1 s); the head comes home ~1 s BEFORE a
//            screen cue lands (the player looks ahead), so nothing changes on screen off-camera
//   glance   a short MOTIVATED look away (a knock, a can, a director hint) and back: 0.6–1.8 s,
//            at most one per glanceCD seconds while working (a knock or a skin's gag may interrupt)
//   wander   truly idle: waiting on the boss (after a reply or a question). A tool wait gets at
//            most ONE look (a glance and back, once the screen has been still STILL s), never a
//            tour, however long the agent works (the dev mirrors the agent). Sit back, look somewhere,
//            linger, drift to something near (the skin's gags and the things it names to look
//            at), sometimes check the screen; the waiting lines play here only
//   stretch  a gesture (stretch, rub eyes, neck roll): after long focus, or on a long wait
//
// Cause before effect: the camera never anticipates an event. A ping, a message or new
// screen work while the dev looks away: the sound/cue first, then the head turns back after a human 0.2–0.5 s
// (reactTo). Already on the screen: no move at all.
// The working rule: while working only quick looks (a short look up or aside, a stretch, a
// blink) and straight back; the bigger look-arounds only while waiting on the boss or in a long run;
// never a look away while words are being typed on screen (even a knock waits for the typing).
//
// rig.state mirrors the state (clip tools trace it). Settings 'camera' (calm | normal |
// lively) scales glance frequency, wander range, dwell and speeds.
// Pure: no three.js, no DOM. The rig is anything with the RigLike shape (camera.ts; a fake in tests).
import { setting, onSettings } from './settings.ts';
import type { CameraLevel } from './settings.ts';
import { mulberry32 } from './rng.ts';
import type { IdleGag } from './scenes/types.ts';
import type { LookOpts, GestureName } from './camera.ts';

/** What attention needs from the camera rig (camera.ts CameraRig). */
export interface RigLike {
  shots: Record<string, unknown>;
  alias: Record<string, string>;
  external: { shot: string; t: number } | null;
  state: string | null;
  calm: number; micro: number;
  target: string;
  gest: unknown;
  readonly gesturing: boolean;
  resolve(shot: string): string;
  set(shot: string, opts?: LookOpts): void;
  jump(shot: string, portrait?: boolean, opts?: LookOpts): void;
  anchor(name: string): { lean: number };
  angleTo(shot: string): number;
  /** Degrees right and up from where the head points now to an anchor (the side a look goes to). */
  dirTo?(shot: string): [number, number];
  gesture(name: string): number;
  longBlink?(len?: number): void;
  readAt(u: number, v: number): void;
}
/** The parts of a cue attention reads (any timeline cue fits). */
export interface AttnCue { type: string; ok?: boolean | null; app?: string; dur?: number; idle?: boolean; realWait?: number; name?: string; shot?: string; snap?: boolean; jump?: boolean }
export interface Frame { typing?: boolean; burst?: boolean; busy?: boolean; screenIn?: number; laptop?: unknown }
type Want = { shot: string; t: number; interrupt?: boolean; dur?: number; at?: number };
type Next = { shot: string; t: number; now?: boolean; at?: number; dwell?: number };
interface FixOpts extends LookOpts { dwell?: number }
type Speed = { vmax: number; amax: number };

// screen activity: the agent is working
// ('shot' = a tool view: term/tests/search/git/editor/browser/files)
const WORK = new Set(['shot', 'colleague.task', 'notes', 'popup', 'focus', 'chat.reply', 'chat.typing']);
// someone talks to the dev: eyes to the screen at once
const BOSS = new Set(['chat.boss', 'notify', 'chat.answer', 'colleague.report']);
const QUIET = 9; // seconds with nothing on screen before a working turn counts as a quiet stretch
const STILL = 5;       // a tool wait may get its one look once the screen has been still this long
const KNOCK_BEAT = 0.35; // the knock first, a beat, then the head turns
const SMALL = 40;      // degrees: while working (or in a tool wait) a look goes no further than this
const TYPING_HOLD = 0.8; // seconds after the typing stops before anything may pull the eyes away
const REACT = [0.2, 0.5]; // seconds from an event to the head starting to turn (a human reaction)
const WORK_RARE = 1.5;   // while working, looks and fatigue gestures come this much less often (rare, never constant)
// Zen (no session, the dev only passes the time): while looking around, the eyes come back to the screen more often
// and rest there longer; on a pastime, the looks away come less often. Still a look around now and then, just less.
const ZEN = { check: 0.4, screenRest: 1.6, glanceCD: 1.4 };
// speed caps per kind of move (deg/s, deg/s²): a startle is quicker than turning back
// (≤ 90° in any 0.5 s even for a startle; lively scales these up 1.2×, calm down 0.8×)
const SPEED = { startle: { vmax: 165, amax: 700 }, glance: { vmax: 140, amax: 560 }, back: { vmax: 110, amax: 420 },
  resume: { vmax: 100, amax: 380 }, snap: { vmax: 160, amax: 650 }, drift: { vmax: 55, amax: 200 }, notice: { vmax: 120, amax: 480 } };
const MAIN = new Set(['back', 'window', 'door', 'desk']);
/** How often the chair is heard as the dev moves in it: leaning back into it as a look around begins, sitting back an
 *  inch, the big stretch. Some of these moves, never all, and never two creaks within CREAK_GAP seconds. Drawn from a
 *  stream of its own (`srng`), so where the head goes and when the room's events come keep their timing. */
export const CREAK = { lean: 0.5, sitBack: 0.3, stretch: 0.7 } as const;
export const CREAK_GAP = 30;
/** Where each head move leaves the eyes. 'laptop': the face stays on the screen (a slight tilt, a nod), so a pastime
 *  goes on; 'away': clearly at something else, so the laptop holds (a game is paused first). Focus is on the laptop;
 *  a glance and a look around are away. */
export const GESTURE_EYES: Record<GestureName, 'laptop' | 'away'> = { stretch: 'away', rubEyes: 'away', neck: 'laptop', flinch: 'laptop', relief: 'laptop' };
/** Small looks just off the screen while working, with nothing in particular there (a thought, a glance aside):
 *  [name, degrees right, degrees up]. The varied quick looks pick among these and the near sights. */
const ASIDE: Array<[string, number, number]> = [['up', 3, 17], ['up-left', -19, 12], ['up-right', 19, 12], ['left', -27, 3], ['right', 27, 3], ['down-left', -17, -10], ['down-right', 17, -10]];
/** A quick look: a named sight, or the screen with an offset (an ASIDE look); `key` names the move. */
type Quick = { shot: string; off?: [number, number]; key: string; side: number };
/** Looks beside the room's leaned-back view while waiting (the room at large, a little to one side): [name, degrees
 *  right, degrees up] from the 'back' view. With these every room has looks on both sides, whatever its sights. */
const WAIT_ASIDE: Array<[string, number, number]> = [['right', 32, 0], ['right-up', 26, 14], ['right-down', 24, -10], ['left', -24, 2], ['up', 4, 18]];
/** A look around while waiting (the varied looks): a sight, or the leaned-back view with an offset; `side` is which way
 *  from the screen (-1 left, 1 right, 0 ahead). */
type WaitLook = Quick;
// everything that changes the screen (the player looks ahead for these: isScreenCue)
const SCREEN = new Set([...WORK, ...BOSS, 'chat.question', 'chat.answer']);
export const isScreenCue = (type: string): boolean => SCREEN.has(type);
// what an idle line is about, when the skin's own anchor/alias/gag names don't say: word → anchor
const ABOUT: Record<string, string> = { rain: 'window', street: 'window', city: 'window', sky: 'window', daylight: 'window', sunrise: 'window', moon: 'window', neon: 'window', view: 'window',
  can: 'desk', mug: 'desk', tea: 'desk', coffee: 'desk', ashtray: 'desk', plant: 'desk', plate: 'desk', lasagne: 'desk',
  knock: 'door', hallway: 'door', clock: 'clock', drip: 'pipe', sensor: 'lights', lights: 'ceiling', ceiling: 'ceiling' };

export interface Profile { glanceCD: number; honour: number; dwell: number; speed: number; check: number; range: number; micro: number; stretchAfter: number }
export const PROFILES: Record<CameraLevel, Profile> = {
  calm:   { glanceCD: 60, honour: 0.35, dwell: 1.35, speed: 0.8, check: 0.35, range: 80, micro: 0.7, stretchAfter: 120 },
  normal: { glanceCD: 45, honour: 0.7, dwell: 1.0, speed: 1.0, check: 0.25, range: 120, micro: 1.0, stretchAfter: 90 },
  lively: { glanceCD: 30, honour: 1.0, dwell: 0.75, speed: 1.2, check: 0.18, range: 180, micro: 1.3, stretchAfter: 70 },
};
const clamp = (x: number, a: number, b: number) => Math.max(a, Math.min(b, x));

export class Attention {
  rig: RigLike; onSfx: (name: string) => void; gags: IdleGag[]; gagShots: Set<string>;
  level: CameraLevel = 'normal'; P: Profile = PROFILES.normal;
  rng: () => number = Math.random;
  t = 0; mode: 'wait' | 'work' = 'wait'; working = false;
  lastWork = -1e9; turnEndAt: number | null = null; replyWatch = false; replyDoneAt: number | null = null;
  waitSince = 0; waitLen = 0;
  state: 'focus' | 'glance' | 'wander' | 'stretch' = 'wander'; kind: string | null = null; until = 2; fixAt = 0; prevFix = 'back'; recent: string[] = [];
  /**
   * Varied looks (every episode and Zen; ?glances=0 turns them off). While working, quick looks: a weighted pick among
   * the near sights and small looks beside the screen, never the same move twice in a row, the last few rarer, the other
   * side favoured after a look one way; different lengths; now and then a second look before coming back. While
   * waiting, the looks around: both sides (the room's sights and looks beside its leaned-back view), not always the
   * same first look, the same memory and side balance, and now and then a short look at something else before going
   * back to what the eyes were on. Their choices come from a stream of their own (`vrng`): the main one is drawn
   * exactly as the plain looks draw it, so the timing of everything else (stretches, the room's own events) stays.
   * Off: the plain picks.
   */
  varied = false;
  quickLog: string[] = []; chain: (Quick & { dur: number }) | null = null;
  vrng: () => number = mulberry32(7919);
  /** The chair's creaks (CREAK): a stream of their own, seeded with the others. */
  srng: () => number = mulberry32(104729);
  waitLog: string[] = []; waitFirst: { key: string; side: number } | null = null; waitCur: WaitLook | null = null;
  /** A short look at something else in the middle of a look around, then back to it (the varied looks). */
  sub: { at: number; end: number; look: WaitLook; back: WaitLook; on: boolean } | null = null;
  lastGlance = -1e9; focusSince = -1e9; fatigueFrom = 0; lastStretch = -1e9;
  lastSitBack = -1e9; sitBackUntil = 0; lastCreak = -1e9; lastReact = -1e9;
  want: Want | null = null; next: Next | null = null; seed: { shot: string; t: number } | null = null; notWorkingSince: number | null = null;
  readNext = 0; readHold: { u: number; v: number; until: number } | null = null; readU = 0; readV = 0.1;
  /** An idle cue is playing (a wait on the boss, as the compiler places them). */
  idleCue = false;
  /** A pastime on the laptop (idle modes): the eyes stay on it; a glance away, never a wander. One that begins while the
   *  eyes are away (a look around the room) has them back on the laptop once that look is over (the pastime waits). */
  pastime = false;
  /** Zen: fewer looks around (see ZEN); the player sets it. */
  zen = false;
  /** Asked before a look away from the laptop starts: the seconds a game in front takes to show its pause screen (the
   *  player pauses it), 0 with nothing to pause. The look then starts after them: pause, look, come back, resume. */
  beforeAway: ((t: number) => number) | null = null;
  /** A look away waiting for that pause (the eyes stay on the screen until `at`); `strong`: an event's look (a knock),
   *  which a later small look doesn't replace. */
  heldAway: { at: number; go: (t: number) => void; strong: boolean } | null = null;
  private leaving = false;
  bossWait = false; lastActive = -1e9; lineHold = 0; screenIn = Infinity; toolLook = false; reactAt: number | null = null; reactHow = 'return'; blinkAt: number | null = null;
  lastExternal: RigLike['external'] = null; typedAt: number | null = null; laptop: unknown = null;
  offSettings: () => void;
  constructor(rig: RigLike, { onSfx, gags = [], lookAt = [] }: { onSfx?: (name: string) => void; gags?: IdleGag[]; lookAt?: string[] } = {}) {
    this.rig = rig; this.onSfx = onSfx || (() => {});
    this.gags = gags;
    // what the skin points at (its gags' shots, the things it names to look at): lit, meant to be seen
    this.gagShots = new Set(gags.map(g => g.shot && rig.resolve(g.shot)).filter((s): s is string => !!s));
    for (const l of lookAt) { const a = this.lineShot(l); if (a !== 'back') this.gagShots.add(a); }
    this.setLevel(setting('camera'));
    this.offSettings = onSettings((name, value) => { if (name === 'camera') this.setLevel(value as CameraLevel); });
    this.reset(0);
  }
  setLevel(level: string) { this.level = level in PROFILES ? level as CameraLevel : 'normal'; this.P = PROFILES[this.level]; this.rig.micro = this.P.micro; }
  // seek/load: everything from scratch; the seed makes the same seek give the same motion
  reset(t = 0) {
    this.rng = mulberry32(Math.round(t * 1000) + 1);
    this.vrng = mulberry32(Math.round(t * 1000) + 7919);
    this.srng = mulberry32(Math.round(t * 1000) + 104729);
    this.waitLog = []; this.waitFirst = null; this.waitCur = null; this.sub = null; this.heldAway = null;
    this.noJumpUntil = -Infinity;
    this.t = t; this.mode = 'wait'; this.working = false;
    this.lastWork = -1e9; this.turnEndAt = null; this.replyWatch = false; this.replyDoneAt = null;
    this.waitSince = t; this.waitLen = 0;
    this.state = 'wander'; this.kind = null; this.until = t + 2; this.fixAt = t; this.prevFix = 'back'; this.recent = []; this.quickLog = []; this.chain = null;
    this.lastGlance = -1e9; this.focusSince = -1e9; this.fatigueFrom = t; this.lastStretch = -1e9;
    this.lastSitBack = -1e9; this.sitBackUntil = 0; this.lastCreak = -1e9; this.lastReact = -1e9;
    this.want = null; this.next = null; this.seed = null; this.notWorkingSince = null;
    this.readNext = 0; this.readHold = null; this.readU = 0; this.readV = 0.1;
    this.bossWait = false; this.idleCue = false; this.lastActive = -1e9; this.lineHold = 0; this.screenIn = Infinity; this.toolLook = false; this.reactAt = null; this.blinkAt = null;
    this.lastExternal = this.rig.external;
  }
  dispose() { this.offSettings(); }
  random() { return this.rng(); }
  look(shot: string, opts: LookOpts = {}) { this.rig.set(shot, { by: 'attn', ...opts }); }

  // ---- inputs: every cue the player applies (instant = rebuilt by a seek) ----
  cue(c: AttnCue, t: number, instant: boolean) {
    const type = c.type;
    if (BOSS.has(type)) { this.work(t); this.replyWatch = false; this.bossWait = false; if (!instant) this.boss(t, type); }
    else if (WORK.has(type)) {
      this.work(t);
      if (!instant && this.state !== 'focus' && !(this.state === 'glance' && this.kind === 'external') && !(type === 'chat.typing' || type === 'chat.reply')) this.reactTo(t, this.state === 'wander' ? 'resume' : 'return');
      // a reply hands the turn back to the boss: once it's on screen, the dev waits on the boss
      this.replyWatch = this.bossWait = type === 'chat.reply'; this.replyDoneAt = null;
      if (!instant && type === 'shot' && c.ok === false) this.react('flinch', t);
      else if (!instant && c.ok === true && type === 'shot' && c.app === 'tests') this.react('relief', t);
    } else if (type === 'chat.question') { this.work(t); this.turnEndAt = t + 3.5; this.bossWait = true; }
    // a line about the screen (anything but an idle mutter): eyes on it until it's over (+1 s)
    // (an 'idle' line is a mutter in a wait: the dev may keep looking around)
    else if (type === 'say' && !instant && !c.idle) {
      this.lineHold = Math.max(this.lineHold, t + (c.dur || 2.5) + 1);
      if (this.state !== 'focus' && !(this.state === 'glance' && this.kind === 'external')) this.enterFocus(t, 'return');
    }
    else if (type === 'idle') { this.toWait(t); this.waitLen = c.dur ?? c.realWait ?? 8; this.idleCue = true; }
    else if (type === 'sfx' && !instant) this.sound(c.name, t);
    else if (type === 'camera') this.hint(c, t, instant);
  }
  work(t: number) { this.mode = 'work'; this.lastWork = this.lastActive = t; this.turnEndAt = null; this.toolLook = false; this.idleCue = false; }
  toWait(t: number) { if (this.mode !== 'wait') { this.mode = 'wait'; this.waitSince = t; } this.replyWatch = false; this.turnEndAt = null; }
  boss(t: number, type: string) {
    // a glance-to-screen: from anywhere, at once (a colleague's report less urgently)
    // already on the screen: nothing moves (no zoom, no jump). Away: back after a reaction time, and the
    // eyes land on the message (the notification corner or the chat)
    if (this.state === 'focus') { this.heldAway = null; return; } // a look about to go stays on the message instead
    const at = this.reactTo(t, type === 'colleague.report' ? 'resume' : 'snap');
    this.readHold = type === 'notify' ? { u: 0.3, v: 0.35, until: at + 1.6 } : { u: -0.15, v: 0.05, until: at + 1.6 };
  }
  // something happened on screen while the dev looks away: turn back after a human reaction time (once)
  reactTo(t: number, how = 'return'): number {
    if (this.reactAt == null) { this.reactAt = t + REACT[0] + this.rng() * (REACT[1] - REACT[0]); this.reactHow = how; }
    else if (how === 'snap') this.reactHow = 'snap';
    return this.reactAt;
  }
  // sounds that pull the eyes: a knock (an interrupt) and the dev's own can/lighter on the desk
  sound(name: string | undefined, t: number) {
    if (name === 'knock') this.request('door', t, { interrupt: true, dur: 1.5 + this.rng() * 0.3, after: KNOCK_BEAT });
    else if (name === 'can_open' || name === 'can_crush' || name === 'lighter') this.request('desk', t, { dur: 0.9 + this.rng() * 0.6 });
  }
  // the director's camera word: 'locked' = focus (default), anything else = a glance request
  hint(c: AttnCue, t: number, instant: boolean) {
    const shot = c.shot || 'locked';
    if (c.jump) { if (!instant && t >= this.noJumpUntil) this.settleOn(shot, t); return; }
    if (instant) { this.seed = shot !== 'locked' ? { shot, t } : null; return; }
    // 'locked' while idle: a look at the screen from the seat (the boss's real snap comes
    // with the message cue itself, so a hint never pulls the dev out of a wait)
    if (shot === 'locked') {
      if (this.state === 'wander' && this.prevFix !== 'locked') this.next = { shot: 'locked', t, now: !!c.snap };
      return;
    }
    if (this.state === 'wander') { this.next = { shot, t }; return; }
    this.seed = { shot, t }; // remembered: if the turn ends soon, the wander starts there
    if (this.state !== 'focus') return;
    if (shot === 'back') this.sitBack(t);
    else this.request(shot, t, {});
  }
  request(shot: string, t: number, { interrupt = false, dur, after = 0 }: { interrupt?: boolean; dur?: number; after?: number } = {}) {
    if (this.state === 'wander') { this.next = { shot, t, now: interrupt, at: t + after, dwell: interrupt ? 3 + this.rng() * 1.5 : undefined }; return; }
    // a tool wait gets one look at most, whatever asks for it (a knock included): never a tour
    if (!this.working && !this.bossWait && this.toolLook) return;
    // mid-work only some requests win (Settings 'camera': honour); a knock always does
    if (interrupt || (this.state === 'focus' && this.rng() < this.P.honour)) this.want = { shot, t, interrupt, dur, at: t + after };
  }
  // the player asks before an idle gag: 'now' | 'wait' | 'drop'. Gags play only while idle,
  // except interrupts (a knock, a phone): those may pull a glance even mid-work.
  gag(gag: IdleGag, t: number): 'now' | 'wait' | 'drop' {
    const interrupt = /knock|phone/i.test(gag.name);
    if (this.state === 'wander') {
      if (gag.shot) this.fixate(gag.shot, t, { dwell: (4 + this.rng() * 1.5) * Math.max(1, this.P.dwell), fovK: 0.85, w: (3.4 + this.rng() * 1.5) * this.P.speed, reach: true, ...this.speed(SPEED.notice) });
      return 'now';
    }
    if (interrupt && this.state === 'focus') {
      if (this.typingLock(t)) return 'wait'; // never a look away mid-typing: the player holds the gag (≤ 4 s)
      if (gag.shot) this.startGlance({ shot: gag.shot, interrupt: true, dur: 1.8 }, t); return 'now';
    }
    // on a pastime the eyes stay on the laptop: any room event gets a short glance (never a wander), then back to it;
    // while the pastime itself keeps the hands busy (a text being typed, one landing) it waits, never dropped
    if (this.pastime && this.state === 'focus' && this.mode === 'wait') {
      if (this.working || this.typingLock(t)) return 'wait';
      if (gag.shot) this.startGlance({ shot: gag.shot, dur: 1.2 + this.rng() * 0.6 }, t); return 'now';
    }
    // a gag waits (up to 4 s, the player's limit) for the wander to start; mid-work it's dropped
    return this.state === 'focus' && this.working ? 'drop' : 'wait';
  }
  /** A small sound in the room while the agent works (the room clock's): it is heard, and gets at most a quick glance
   *  when the screen is quiet and it is near (never while words are being typed, never over a line about the screen). */
  ambient(gag: IdleGag, t: number): 'now' | 'wait' {
    if (this.typingLock(t)) return 'wait';
    const shot = gag.shot ? this.rig.resolve(gag.shot) : null;
    if (shot && this.state === 'focus' && t >= this.lineHold && this.screenIn > 3 && t - this.lastGlance > 4 && !this.rig.gesturing && this.rig.angleTo(shot) <= SMALL) this.startGlance({ shot, dur: 0.8 }, t);
    return 'now';
  }
  // the anchor a word or line is about: a word naming one of the skin's anchors, aliases or gags, else a
  // common prop word (ABOUT), else the room at large
  lineShot(text: string): string {
    const R = this.rig, words = String(text).toLowerCase().replace(/\[[^\]]*\]/g, ' ').match(/[a-z]+/g) || [];
    for (const raw of words) {
      for (const w of [raw, raw.replace(/s$/, '')]) {
        if (w !== 'locked' && w !== 'back' && R.shots[w]) return w;
        if (R.alias[w]) return R.resolve(w);
        const g = this.gags.find(x => x.name.toLowerCase() === w && x.shot); if (g) return R.resolve(g.shot!);
        const a = ABOUT[w]; if (a) return R.shots[a] || R.alias[a] ? R.resolve(a) : 'back';
      }
    }
    return 'back';
  }
  // a failure makes the dev recoil, a pass lets them settle back an inch (rare, and only on screen)
  react(name: string, t: number) {
    if (this.state !== 'focus' || this.rig.gesturing || t - this.lastReact < 12) return;
    if (this.rig.gesture(name)) this.lastReact = t;
  }
  sitBack(t: number) {
    // only on a still, silent screen with nothing about to land (never while text arrives)
    if (t - this.lastSitBack < 20 || this.rig.gesturing || t < this.lineHold || t - this.lastActive < 2 || this.screenIn < 4) return;
    this.lastSitBack = t; this.sitBackUntil = t + 3 + this.rng() * 2;
    // leaned back an inch, eyes still on the screen, same field of view (it stays big)
    this.look('locked', { lean: 0.15 + this.rng() * 0.07, leanW: 1.5, w: 3, fovK: 1 });
    this.creak(t, CREAK.sitBack);
  }
  /** The chair, as the dev moves in it: heard on some moves (`chance`), never two creaks close together. */
  creak(t: number, chance: number) {
    if (t - this.lastCreak < CREAK_GAP || this.srng() >= chance) return;
    this.lastCreak = t; this.onSfx('creak');
  }

  // ---- per frame ----
  update(dt: number, t: number, playing: boolean, { typing = false, burst = false, busy = false, screenIn = Infinity, laptop = null }: Frame = {}) {
    const R = this.rig;
    // a skin moved the eyes itself (a gag's close-up): let it have them for a moment
    if (R.external && R.external !== this.lastExternal) { this.lastExternal = R.external; this.onExternal(t); }
    // micro motion: still when locked in, looser when idle (eased, so it never pops)
    const calm = this.state === 'focus' ? 0.25 : this.state === 'glance' ? 0.5 : 1;
    R.calm += (calm - R.calm) * Math.min(1, dt * 1.2);
    R.state = this.state;
    if (!playing) return; // paused: the head hovers where it is; the rig keeps breathing
    this.t = t; this.laptop = laptop; this.screenIn = screenIn;
    if (typing) this.typedAt = t;
    this.activity(t, typing, burst, busy);
    const working = this.working, quietScreen = t >= this.lineHold && screenIn > 2.5;
    // an event happened while the dev looked away: after the reaction time, back to the screen (never before it)
    if (this.reactAt != null && t >= this.reactAt) {
      const how = this.reactHow; this.reactAt = null;
      if (this.state !== 'focus') { this.enterFocus(t, how); R.state = this.state; return; }
    }
    switch (this.state) {
      case 'focus': {
        // a look away waiting for the game's pause screen: the eyes stay on the screen until it shows, then go
        const h = this.heldAway;
        if (h && this.typingLock(t)) this.heldAway = null; // never a look away mid-typing
        else if (h) {
          if (t < h.at) { this.reading(t, typing); break; }
          this.heldAway = null; this.leaving = true;
          try { h.go(t); } finally { this.leaving = false; }
          break;
        }
        if (this.canWander(t)) {
          this.notWorkingSince ??= t;
          if (t - this.notWorkingSince > 0.8) { this.enterWander(t); break; }
        } else this.notWorkingSince = null;
        if (this.sitBackUntil && (t > this.sitBackUntil || t < this.lineHold || t - this.lastActive < 0.5)) { this.sitBackUntil = 0; this.look('locked', { w: 3.5, leanW: 2.2 }); }
        const w = this.want;
        if (w && this.typingLock(t)) { if (t - w.t > (w.interrupt ? 6 : 2.5)) this.want = null; } // typing: nothing pulls the eyes away
        else if (w && t >= (w.at ?? 0)) {
          if (w.interrupt) { this.want = null; this.startGlance(w, t); break; } // an event (a knock): the one real turn
          if (quietScreen && t - this.lastGlance >= this.P.glanceCD * (working ? WORK_RARE : 1) * (this.zen ? ZEN.glanceCD : 1) && t - this.focusSince >= 6) {
            this.want = null;
            // while working only a quick look: where it was asked if that's near, else somewhere near
            if (this.varied && working && this.rig.angleTo(w.shot) > SMALL) { if (this.quickGlance(t, 0.5, 1.1)) { if (this.rng() < 0.5) this.blinkAt = t + 0.25 + this.rng() * 0.2; break; } }
            const shot = !working || this.rig.angleTo(w.shot) <= SMALL ? w.shot : this.nearShot(SMALL);
            if (shot) { this.startGlance({ ...w, shot, dur: working ? 0.7 + this.rng() * 0.4 : w.dur }, t); if (working && this.rng() < 0.5) this.blinkAt = t + 0.25 + this.rng() * 0.2; break; }
          }
          if (t - w.t > (w.interrupt ? 6 : 2.5)) this.want = null; // the moment passed
        }
        // a tool wait whose screen has gone still: one look somewhere (where the director pointed,
        // or something near), then back. Only one per wait.
        if (!working && !this.bossWait && !this.toolLook && quietScreen && t - this.lastActive >= STILL && t - this.lastGlance > 4 && !R.gesturing && !this.canWander(t) && !this.typingLock(t)) {
          const asked = this.seed && t - this.seed.t < 12 && this.seed.shot !== 'back' && this.seed.shot !== 'locked' ? this.seed.shot : null;
          if (this.varied && !(asked && R.angleTo(asked) <= SMALL)) { this.toolLook = true; if (this.quickGlance(t, 0.7, 1.4)) break; }
          const shot = asked && R.angleTo(asked) <= SMALL ? asked : this.nearShot(SMALL); // a quick look, not a turn
          this.toolLook = true;
          if (shot) { this.startGlance({ shot, dur: 0.9 + this.rng() * 0.6 }, t); break; }
        }
        // fatigue: after a long focus, at a quiet moment, rub the eyes or roll the neck
        if (t - this.fatigueFrom > this.P.stretchAfter * (working ? WORK_RARE : 1) && quietScreen && t - this.lastActive > 2 && t - this.lastGlance > 8 && !R.gesturing && !this.typingLock(t)) {
          if (this.startGesture(this.pickW([['rubEyes', 3], ['neck', 3], ['stretch', 1]]), t)) break;
        }
        this.reading(t, typing);
        break;
      }
      case 'glance':
        // one short eyelid blink inside a working look-up, even with Blinking off (a deliberate blink: camera.ts)
        if (this.blinkAt && t >= this.blinkAt) { this.blinkAt = null; this.rig.longBlink?.(0.16); }
        // words start landing on screen: eyes back at once (never a look away while typing)
        if (typing && this.kind !== 'external') { this.enterFocus(t, 'return'); break; }
        // back to the screen; only a wait on the boss may turn a glance into a wander
        if (t >= this.until && this.chain) { const c = this.chain; this.chain = null; this.startGlance(c, t); this.quickLog.push(c.key); break; } // a second look before coming back
        if (t >= this.until) { if (working || !this.canWander(t)) this.enterFocus(t, 'return'); else this.enterWander(t, true); }
        break;
      case 'wander':
        if (working) { if (this.reactAt == null) this.reactTo(t, 'resume'); break; }
        // a hint waits until the current look has lasted ~6 s (one look per ~8 s); a knock doesn't
        if (this.next && t >= (this.next.at ?? 0) && (this.next.now || t - this.fixAt >= 6 * this.P.dwell)) {
          const n = this.next; this.next = null;
          this.fixate(n.shot, t, n.now ? { dwell: n.dwell, w: 6 * this.P.speed, ...this.speed(SPEED.startle) } : {});
          if (this.varied) { this.waitLog.push(n.shot); this.waitCur = { shot: n.shot, key: n.shot, side: 0 }; }
          break;
        }
        if (this.sub) {
          // the short look at something else, then back to what the eyes were on (the varied looks; camera only)
          const sb = this.sub, lean = (q: WaitLook) => Math.max(0.35, R.anchor(q.shot).lean);
          if (!sb.on && t >= sb.at) { sb.on = true; this.look(sb.look.shot, { w: 5 * this.P.speed, lean: lean(sb.look), leanW: 1.2, fovK: 0.4, drift: 0.5, ...this.speed(SPEED.notice), ...(sb.look.off ? { off: sb.look.off } : {}) }); this.waitLog.push(sb.look.key); }
          else if (sb.on && t >= sb.end) { this.sub = null; this.look(sb.back.shot, { w: 3.5 * this.P.speed, lean: lean(sb.back), leanW: 1.2, fovK: 0.5, drift: 0.5, ...this.speed(SPEED.drift), ...(sb.back.off ? { off: sb.back.off } : {}) }); this.waitLog.push(sb.back.key); }
        }
        if (t >= this.until) this.nextFixation(t);
        break;
      case 'stretch':
        if (t >= this.until) { if (working || this.pastime) this.enterFocus(t, 'return'); else { this.state = 'wander'; this.nextFixation(t); } }
        else if (working && this.reactAt == null) this.reactTo(t, 'return');
        break;
    }
    R.state = this.state;
  }
  // is the agent working? screen activity opens a turn; a finished reply, a question, an idle
  // cue or a long quiet stretch closes it
  // busy = the laptop still has something landing (queued shots, a shot's hold, words revealing)
  activity(t: number, typing: boolean, burst: boolean, busy = false) {
    const active = typing || !!burst || busy;
    if (active) this.lastActive = t;
    if (this.replyWatch) {
      if (active) this.replyDoneAt = null;
      else if (this.replyDoneAt == null) this.replyDoneAt = t;
      else if (t - this.replyDoneAt > 1.5) this.toWait(t);
    }
    if (this.turnEndAt != null && t >= this.turnEndAt && !active) this.toWait(t);
    if (this.mode === 'work' && !active && t - this.lastWork > QUIET) this.toWait(t);
    this.working = this.mode === 'work' || active;
  }
  typingLock(t: number): boolean { return this.typedAt != null && t - this.typedAt < TYPING_HOLD; }
  // truly idle: not working, no line about the screen playing, nothing about to land, and either
  // waiting on the boss or a tool wait whose screen has been still a while
  canWander(t: number): boolean {
    // the dev mirrors the agent: a slow look around only while waiting for the boss (the agent replied or asked, or
    // an idle cue: replays place those in the waits on the boss). While the agent works (thinking, a long run, a
    // colleague) the eyes stay on the work: a glance now and then, never a wander
    return !this.pastime && !this.working && t >= this.lineHold && this.screenIn > 2.5 && (this.bossWait || (this.idleCue && t - this.lastActive >= 4));
  }
  onExternal(t: number) {
    if (this.state === 'glance' && this.kind === 'external') { this.until = t + 0.3; return; } // the skin looked back
    if (this.state === 'focus') { this.heldAway = null; this.beforeAway?.(t); } // the skin turned the head itself: the pause at once
    this.state = 'glance'; this.kind = 'external'; this.until = t + 6; this.lastGlance = t;
  }

  // ---- transitions ----
  /** Where the eyes are now, by the head move under way (GESTURE_EYES): true while on the laptop. */
  eyesOnLaptop(): boolean { return this.state === 'focus' || (this.state === 'stretch' && GESTURE_EYES[this.kind as GestureName] === 'laptop'); }
  /** A look away from the focus: a game in front is paused first and the move waits for its pause screen (true: held;
   *  it starts then). A look asked for while one waits takes its place, unless the waiting one is an event's. */
  private pauseFirst(t: number, go: (t: number) => void, strong = false): boolean {
    if (this.state !== 'focus' || this.leaving) return false;
    if (this.heldAway) { if (strong || !this.heldAway.strong) this.heldAway = { ...this.heldAway, go, strong: strong || this.heldAway.strong }; return true; }
    const d = this.beforeAway?.(t) ?? 0;
    if (!(d > 0)) return false;
    this.heldAway = { at: t + d, go, strong };
    return true;
  }
  enterFocus(t: number, how: string) {
    const from = this.state;
    this.heldAway = null;
    this.state = 'focus'; this.kind = null; this.focusSince = t; this.want = null; this.blinkAt = null; this.reactAt = null; this.next = null; this.notWorkingSince = null; this.sitBackUntil = 0; this.chain = null;
    if (from === 'wander' || from === 'stretch') this.fatigueFrom = t; // a break resets fatigue
    const s = this.P.speed;
    if (how === 'snap') { this.rig.gest = null; this.look('locked', { w: 10, leanW: 3.6, z: 0.7, ...this.speed(SPEED.snap) }); } // the boss: eyes front (a stretch is abandoned)
    else if (how === 'return') this.look('locked', { w: (5.5 + this.rng() * 2) * s, leanW: 2.6, ...this.speed(SPEED.back) }); // back from a glance: slower than the startle
    else this.look('locked', { w: (3.4 + this.rng() * 1.4) * s, leanW: 1.9, ...this.speed(SPEED.resume) });                // back to work: turn, lean in
    this.readNext = 0;
  }
  startGlance(w: { shot: string; interrupt?: boolean; dur?: number; off?: [number, number] }, t: number) {
    if (this.pauseFirst(t, (t2) => this.startGlance(w, t2), !!w.interrupt)) return;
    const R = this.rig, ang = R.angleTo(w.shot);
    // long enough for the head to get there and see it: 0.6–1.8 s
    const dur = w.dur ?? clamp(0.55 + ang / 150 + this.rng() * 0.5, 0.6, 1.8);
    this.state = 'glance'; this.kind = w.interrupt ? 'interrupt' : 'glance'; this.until = t + dur; this.lastGlance = t;
    // a glance is a head turn: the body stays leaned in, the view barely narrows
    const a = R.anchor(w.shot);
    this.look(w.shot, { w: (7 + this.rng() * 2.5) * this.P.speed, lean: clamp(a.lean, -0.1, 0.15), leanW: 2.5, fovK: 0.25, shiftK: 0.3, drift: 0, ...this.speed(w.interrupt ? SPEED.startle : SPEED.glance), ...(w.off ? { off: w.off } : {}) });
    if (!this.working && !this.bossWait) this.toolLook = true; // a tool wait's one look
  }
  speed(sp: Speed): Speed { const k = this.P.speed; return { vmax: sp.vmax * k, amax: sp.amax * k }; }
  // somewhere lit and near (within max degrees) for a quick look; null when nothing is that near
  nearShot(max = 100): string | null {
    const R = this.rig, cand: Array<[string, number]> = [];
    for (const n of Object.keys(R.shots)) {
      if (n === 'locked' || n === 'back' || !(MAIN.has(n) || this.gagShots.has(n))) continue;
      const ang = R.angleTo(n); if (ang > max) continue;
      cand.push([n, 1 / (1 + (ang / 40) ** 2)]);
    }
    return cand.length ? this.pickW(cand) : max >= 100 ? 'desk' : null;
  }
  /** The varied quick looks' candidates, weighted (see `varied`): the near sights and the looks beside the screen. */
  quickLooks(max = SMALL): Array<[Quick, number]> {
    const R = this.rig, out: Array<[Quick, number]> = [];
    // the room's own sights in reach (about half the picks; the usual ones and the skin's gags first), and the looks beside the screen
    for (const n of Object.keys(R.shots)) {
      if (n === 'locked' || n === 'back' || n === 'ceiling') continue;
      const ang = R.angleTo(n); if (ang > max) continue;
      out.push([{ shot: n, key: n, side: Math.sign(R.dirTo?.(n)[0] ?? 0) }, (1.6 / (1 + (ang / 40) ** 2)) * (MAIN.has(n) || this.gagShots.has(n) ? 1 : 0.6)]);
    }
    for (const [name, r, u] of ASIDE) out.push([{ shot: 'locked', off: [r, u], key: `aside:${name}`, side: Math.sign(Math.round(r / 5)) }, 0.4]);
    const last = this.quickLog[this.quickLog.length - 1], lastSide = out.find(([q]) => q.key === last)?.[0].side ?? 0;
    return out.filter(([q]) => q.key !== last).map(([q, w]) => [q, w * (this.quickLog.slice(-4).includes(q.key) ? 0.25 : 1) * (lastSide && q.side === lastSide ? 0.5 : lastSide && q.side === -lastSide ? 1.4 : 1)]);
  }
  /** A varied quick look of `min`–`max` s, sometimes followed by a second one before the eyes come back. */
  quickGlance(t: number, min: number, max: number): boolean {
    const cand = this.quickLooks(); if (!cand.length) return false;
    const q = this.pickW(cand), dur = min + this.rng() * (max - min);
    this.startGlance({ shot: q.shot, off: q.off, dur }, t); this.quickLog.push(q.key); if (this.quickLog.length > 8) this.quickLog.shift();
    const rest = cand.filter(([c]) => c.key !== q.key);
    if (rest.length && this.rng() < 0.28) { const c = this.pickW(rest); this.chain = { ...c, dur: 0.4 + this.rng() * 0.5 }; }
    return true;
  }
  enterWander(t: number, fromGlance = false) {
    if (!fromGlance && this.pauseFirst(t, (t2) => this.enterWander(t2))) return;
    const prev = this.state;
    this.state = 'wander'; this.kind = null; this.recent = []; this.want = null;
    if (fromGlance) { this.fixate(this.rig.target, t, { dwell: this.dwell(0.7), w: 2.5 }); return; } // linger where the glance landed
    if (prev === 'focus') this.creak(t, CREAK.lean);
    const seed = this.seed && t - this.seed.t < 10 && this.seed.shot !== 'back' ? this.seed.shot : null; this.seed = null;
    // sit back: the room at large first (varied: a look either way, not the same first look as the last wait), then
    // where the director pointed (if just now)
    const q = this.varied ? this.pickV(this.waitLooks(true)) : null;
    if (q) { this.waitFirst = { key: q.key, side: q.side }; this.fixWait(q, t, { dwell: this.dwell(0.8), w: (2.2 + this.rng()) * this.P.speed, leanW: 1.4 }); }
    else this.fixate('back', t, { dwell: this.dwell(0.8), w: (2.2 + this.rng()) * this.P.speed, leanW: 1.4 });
    if (seed) this.next = { shot: seed, t };
  }
  /** No jump cue before this time (an episode entered by the menu's tilt starts where the tilt landed). */
  noJumpUntil = -Infinity;
  /**
   * Pick up where a scripted move left the head (the menu's tilt down to the laptop): focused on the
   * screen, no jump; the timeline's opening jump cue (if any) is let go for 2 s.
   */
  continueAt(t: number): void {
    this.state = 'focus'; this.focusSince = t; this.fatigueFrom = t; this.fixAt = t; this.prevFix = 'locked';
    this.noJumpUntil = t + 2;
    // the seek's settle may have just put the head on another anchor: back on the screen in the same
    // task, before any frame is drawn (the tilt ended exactly here, so nothing visibly moves)
    this.rig.jump('locked');
    this.rig.calm = 0.25; this.rig.state = 'focus';
  }
  settleOn(shot: string, t: number) {
    this.state = 'wander'; const a = this.rig.anchor(shot);
    this.rig.jump(shot, undefined, { lean: shot === 'locked' ? 0 : Math.max(0.35, a.lean), fovK: shot === 'back' ? 1 : 0.5 });
    this.fixAt = t; this.until = t + 1.5 + this.rng() * 2; this.prevFix = shot;
  }
  // after a seek: the state the timeline is in, at rest
  settle(t: number, { typing = false, burst = false, busy = false, screenIn = Infinity }: Frame = {}) {
    this.t = t; this.screenIn = screenIn;
    if (this.replyWatch && !typing && !busy) this.toWait(t);
    this.activity(t, typing, burst, busy);
    if (this.working || !this.canWander(t)) { this.state = 'focus'; this.focusSince = t - 10; this.fatigueFrom = t; this.rig.jump('locked'); }
    else { const s = this.seed && t - this.seed.t < 6 ? this.seed.shot : 'back'; this.seed = null; this.settleOn(s, t); }
    this.rig.calm = this.state === 'focus' ? 0.25 : 1;
    this.rig.state = this.state;
  }
  fixate(shot: string, t: number, { dwell, w, leanW, fovK = 0.5, reach = false, ...rest }: FixOpts = {}) {
    const R = this.rig, a = R.anchor(shot), s = this.P.speed, screen = R.resolve(shot) === 'locked';
    this.sub = null;
    // most moves are slow drifts; now and then something catches the eye
    const quick = w == null && this.rng() < 0.18 && R.angleTo(shot) < 45; // a big turn is always a slow drift
    const ww = w ?? (quick ? 5.5 + this.rng() * 2 : 2.2 + this.rng() * 1.8) * s;
    const sp = rest.vmax ? { vmax: rest.vmax, amax: rest.amax } : this.speed(quick ? SPEED.notice : SPEED.drift);
    this.look(shot, {
      w: ww, leanW: leanW ?? 1.3 + this.rng() * 0.8, ...sp,
      lean: screen ? 0.5 + this.rng() * 0.35 : Math.max(0.35, a.lean), // sitting back, even to check the screen
      fovK: screen ? 0 : fovK, drift: screen ? 0 : 0.5 + this.rng() * 0.5, reach, ...(rest.off ? { off: rest.off } : {}),
    });
    this.fixAt = t; this.until = t + (dwell ?? (screen ? (3 + this.rng() * 2) * this.P.dwell * (this.zen ? ZEN.screenRest : 1) : this.dwell(1)));
    this.prevFix = R.resolve(shot);
    this.recent.push(this.prevFix); if (this.recent.length > 3) this.recent.shift();
  }
  dwell(k = 1) { return (6 + this.rng() * 4) * this.P.dwell * k; } // one look per ~8 s: idle is calm
  nextFixation(t: number) {
    const R = this.rig, P = this.P, idleFor = t - this.waitSince;
    // a pastime began during this look around: back to the laptop now that the look is over
    if (this.pastime) { this.enterFocus(t, 'resume'); return; }
    // a long wait: stretch, rub the eyes, roll the neck (rare)
    if (idleFor > 8 && t - this.lastStretch > 45 && this.rng() < (this.waitLen >= 25 ? 0.22 : 0.1)) {
      if (this.startGesture(this.pickW([['stretch', 2], ['rubEyes', 1], ['neck', 1]]), t)) return;
    }
    // sometimes back to the screen, still leaned back: done yet?
    if (this.prevFix !== 'locked' && idleFor > 3 && this.rng() < (this.zen ? Math.max(P.check, ZEN.check) : P.check)) { this.fixate('locked', t); return; }
    // otherwise somewhere near where the eyes already are, not where they just were
    const cand: Array<[string, number]> = [];
    for (const n of Object.keys(R.shots)) {
      if (n === 'locked' || n === this.prevFix) continue;
      const ang = R.angleTo(n);
      if (ang > P.range) continue;
      let w = 1 / (1 + (ang / 45) ** 2);
      if (this.recent.includes(n)) w *= 0.2;
      // the room's usual sights and what the skin points at first; the rest can be dark corners
      if (!MAIN.has(n) && !this.gagShots.has(n)) w *= n === 'ceiling' ? 0.4 : 0.6;
      if (n === 'back') w *= 1.5;
      cand.push([n, w]);
    }
    if (this.varied) {
      if (cand.length) this.rng(); // the plain pick's draw: what comes after keeps its timing
      const q = this.pickV(this.waitLooks(false));
      if (q) { this.fixWait(q, t, {}); return; }
    }
    this.fixate(cand.length ? this.pickW(cand) : 'back', t);
  }
  /** Where a shot is from the screen (degrees right, up), when the rig can say. */
  fromScreen(n: string): [number, number] | null {
    const R = this.rig; if (!R.dirTo) return null;
    const d = R.dirTo(n), s = R.dirTo('locked'); return [d[0] - s[0], d[1] - s[1]];
  }
  /** The varied looks around while waiting, weighted: the room's sights within the persona's range of the screen (the
   *  usual ones and the skin's first), easier the less the head turns, and looks beside the leaned-back view; left and
   *  right as likely as each other; never the look just taken (nor, first in a wait, the last wait's first look), the
   *  last few rarer, the other side favoured. */
  waitLooks(first: boolean): Array<[WaitLook, number]> {
    const R = this.rig, out: Array<[WaitLook, number]> = [], side = (x: number) => (x > 5 ? 1 : x < -5 ? -1 : 0);
    for (const n of Object.keys(R.shots)) {
      if (n === 'locked') continue;
      const d = this.fromScreen(n);
      if ((d ? Math.hypot(d[0], d[1]) : R.angleTo(n)) > this.P.range) continue;
      let w = (1 / (1 + (R.angleTo(n) / 70) ** 2)) * (MAIN.has(n) || this.gagShots.has(n) ? 1 : n === 'ceiling' ? 0.4 : 0.6);
      if (n === 'back') w *= first ? 1.2 : 0.8; // the room at large: a usual way to begin a wait
      out.push([{ shot: n, key: n, side: d ? side(d[0]) : 0 }, w]);
    }
    const b = this.fromScreen('back');
    for (const [name, r, u] of WAIT_ASIDE) out.push([{ shot: 'back', off: [r, u], key: `aside:${name}`, side: b ? side(b[0] + r) : Math.sign(r) }, 0.45]);
    // either way as likely as the other, whichever side of the room has more to look at (night shift: nearly all left)
    const sum = (sd: number) => out.reduce((a, [q, w]) => a + (q.side === sd ? w : 0), 0), L = sum(-1), Rt = sum(1);
    if (L > 0 && Rt > 0) for (const o of out) if (o[0].side) o[1] *= (L + Rt) / 2 / (o[0].side < 0 ? L : Rt);
    const last = this.waitLog[this.waitLog.length - 1], lastSide = out.find(([q]) => q.key === last)?.[0].side ?? 0, fs = first ? this.waitFirst : null;
    const bal = (q: WaitLook, s0: number, same: number, other: number) => (s0 && q.side === s0 ? same : s0 && q.side === -s0 ? other : 1);
    return out.filter(([q]) => q.key !== last && q.key !== fs?.key)
      .map(([q, w]) => [q, w * (this.waitLog.slice(-4).includes(q.key) ? 0.25 : 1) * bal(q, lastSide, 0.55, 1.5) * (fs ? bal(q, fs.side, 0.6, 1.4) : 1)]);
  }
  /** A weighted pick on the varied looks' own stream. */
  pickV<T>(list: Array<[T, number]>): T | null { if (!list.length) return null; let r = this.vrng() * list.reduce((a, [, w]) => a + w, 0); return (list.find(([, w]) => (r -= w) <= 0) || list[0]!)[0]; }
  /** A varied look around: the fixation, its memory, and now and then a short look at something else in its middle. */
  fixWait(q: WaitLook, t: number, opts: FixOpts) {
    this.fixate(q.shot, t, { ...opts, ...(q.off ? { off: q.off } : {}) });
    this.waitLog.push(q.key); if (this.waitLog.length > 8) this.waitLog.shift();
    this.waitCur = q;
    const d = this.until - t;
    if (d < 4.5 || this.vrng() >= 0.2) return;
    const o = this.pickV(this.waitLooks(false).map(([x, w]) => [x, w * (q.side && x.side === -q.side ? 1.3 : 1)] as [WaitLook, number]));
    const at = t + d * (0.35 + this.vrng() * 0.2), len = 0.9 + this.vrng() * 0.9;
    if (o && at + len < this.until - 1) this.sub = { at, end: at + len, look: o, back: q, on: false };
  }
  startGesture(name: string, t: number): boolean {
    if (GESTURE_EYES[name as GestureName] !== 'laptop' && !this.rig.gesturing && this.pauseFirst(t, (t2) => { this.startGesture(name, t2); })) return true;
    const dur = this.rig.gesture(name);
    if (!dur) return false;
    this.state = 'stretch'; this.kind = name; this.until = t + dur + 0.2; this.lastStretch = t; this.fatigueFrom = t;
    if (name === 'stretch') this.creak(t, CREAK.stretch);
    return true;
  }
  pickW<T>(list: Array<[T, number]>): T { let r = this.rng() * list.reduce((a, [, w]) => a + w, 0); return (list.find(([, w]) => (r -= w) <= 0) || list[0]!)[0]; }
  // eyes on the active window: typing walks along the line, otherwise fixations jump around it
  reading(t: number, typing: boolean) {
    const R = this.rig;
    if (this.readHold) { if (t < this.readHold.until) { R.readAt(this.readHold.u, this.readHold.v); return; } this.readHold = null; }
    if (t < this.readNext) return;
    const cx = 0; // one full-width focal window
    if (typing) {
      this.readU += 0.07 + this.rng() * 0.05;
      if (this.readU > cx + 0.22) { this.readU = cx - 0.24; this.readV -= 0.06; if (this.readV < -0.25) this.readV = 0.15; }
      this.readNext = t + 0.28 + this.rng() * 0.25;
    } else {
      this.readU = cx + (this.rng() - 0.5) * 0.45; this.readV = (this.rng() - 0.4) * 0.4;
      this.readNext = t + 0.5 + this.rng() * 1.2;
    }
    R.readAt(this.readU, this.readV);
  }
}
