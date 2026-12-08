// Player: plays a compiled timeline on the Stage (a replay — a saved view or the demo, which is a replay shipped with
// the app — or live as it arrives). One engine: what differs comes from the timeline's data, never from where it came from.
// Deterministic; seeking rebuilds the screen and room by replaying cues instantly up to the target.
// Where the eyes go is the attention module's call (attention.ts): camera cues are hints.
import { liveLag, keepsPace, clockSync, slewStep, ReplayClock } from './live-clock.ts';
import { personaId as canonicalPersona } from '../../src/shared/persona-id.ts';
import { hasSound } from './audio.ts';
import { IdleLife } from './idle-life.ts';
import { RoomClock, type RoomDue } from './room-clock.ts';
import type { PastimeRun, MomentKind } from './pastimes/runs.ts';
import type { Place } from './pastimes/pick.ts';
import { SHARED_GAGS, GAG_CAPTION, GROSS, roomAllows, lightsUp, LIGHT_UP } from './gags.ts';
import { canReact, reaction, idleLine, reactsTo, pastimeLine, pastimeClips, Heard, lineGainDb, cleanGainDb, needsOf, lineAgreesWithRoom, currentLine } from './reactions.ts';
import { waitAhead, gagAgrees } from './room-agree.ts';
import { roomSays } from '../../src/shared/room-facts.ts';
import { dbGain } from './mix.ts';
import { answersMoment, mutterClear, PASTIME_REACT } from './pastime-react.ts';
import { renderLine, heardAs, partsOf } from './swearing.ts';
import { audioUrl } from './assets.ts';
import { Attention, isScreenCue } from './attention.ts';
import { isVocal } from './voice.ts';
import type { Stage } from './stage.ts';
import type { Audio } from './audio.ts';
import type { Laptop } from './laptop.ts';
import { shownOk } from './laptop.ts';
import type { IdleGag } from './scenes/types.ts';
import type { Cue, Line, TimelineMeta, Shot } from '../../src/types/timeline.ts';
import type { Swear } from './settings.ts';
import { holdPastimes, inPlay, PAUSE_BEAT, RESUME_BEAT } from './pastime-hold.ts';
import { heldEvent, talking, fitsNow, lineLen, type Speech } from './line-gate.ts';

/** What the player tells the page: the subtitle band, the clock, the end. */
export interface PlayerUI {
  subtitle(text: string, tag?: string, o?: { unspoken?: boolean }): void;
  /** A short note over the scene (a switch of personality or voice, said as its first line plays). */
  toast?(text: string): void;
  time(t: number, duration: number): void;
  ended(): void;
}
/** A timeline as the player holds it (live: open-ended). */
export interface PlayTimeline { meta: Partial<TimelineMeta> & { duration: number; voiced?: boolean }; lines: Line[]; cues: AnyCue[]; dropped?: Array<{ t?: number; text?: string }> }
type AnyCue = Cue | (Record<string, any> & { t: number; type: string });
type C = Record<string, any> & { t: number; type: string };

// busy: the laptop has queued screens still to show (the camera's timing is tuned on this)
const screenBusy = (L: Laptop) => L.queue.length > 0;

import { captionLabel, isUnspoken, roomFits } from './caption.ts';
import { whoLabel } from './words.ts';

/** "Grumpy · Oliver": who speaks, in words (words.ts). */
export const whoIs = whoLabel;

/** How long a line the page picks itself may wait for its clips (seconds past its time), then it is let go. */
export const READY_WAIT = { react: 1.5, idle: 3 } as const;

export class Player {
  stage: Stage; audio: Audio; ui: PlayerUI;
  demo: PlayTimeline | null = null; lines = new Map<string, Line>();
  t = 0; idx = 0; playing = false;
  /** Stop here (a kept clip's end), or 0: play to the end. */
  until = 0;
  swear: Swear = 'on';
  /** The replay's playhead clock (live-clock.ts): the wall clock from where it last started, frame time only in a
   *  frame-stepped capture. Live runs on the server's timeline instead (liveStart). */
  private clock = new ReplayClock();
  /** How fast a replay plays (1: real time). */
  get rate(): number { return this.clock.rate; }
  set rate(r: number) { this.clock.setRate(r, this.t, performance.now()); }
  /** Burps and farts (the setting): off leaves them out of the idle life. */
  gross = true;
  subtitleUntil = 0;
  attn: Attention;
  live = false; liveStart = 0;
  workload = 0;
  pendingGag: { at: number; gag: IdleGag; narrated?: boolean; work?: boolean; /** The narrator heard of it already (the food's arrival). */ told?: boolean } | null = null;
  /** A room event the clock made due while the dev was talking (or about to): it waits for the line to end. */
  heldDue: { due: RoomDue; since: number } | null = null;
  /** The line under way ends then (player time; its clip may run a little later: audio.speaking). */
  lineUntil = 0;
  /** Lines said so far (a clip's end belongs to the newest only). */
  private sayN = 0;
  /** The room's own clock (room-clock.ts): when something happens in the room, apart from the lines. */
  room = new RoomClock();
  /** The second half of a gag's move (the mug back down), due at its time. */
  pendingSfx: Array<{ at: number; name: string }> = [];
  /** A narrated room event this viewer's settings skipped (no gross sounds): its reaction line is skipped too. */
  private skippedEvent: { name: string; t: number } | null = null;
  /** A reaction due right after what it answers (a room event's sound, a pastime's moment), with the head's own small
   *  move for a pastime's (a lost game: a flinch; a won one: relief). */
  pendingReact: { at: number; line: Line; gesture?: 'flinch' | 'relief' } | null = null;
  /** The last moment of a laptop pastime (a game lost or won, a post liked), and the last one the dev answered. */
  private lastMoment = -1e9; private lastAnswer = -1e9;
  /** The voice whose pastime sounds are fetched (once per voice). */
  private momentClips: string | null = null;
  /** The dev's voice is heard now (the sound on, at the voice layer): a pastime's non-word sound only then. The watch view sets it. */
  voiceHeard: () => boolean = () => true;
  /** The prepared lines said lately (the episode's and the page's own): the page's picks never repeat the one just said. */
  heard = new Heard();
  private get personaId(): string { return canonicalPersona(String(this.demo?.meta.persona || '')); }
  pendingIdle: { at: number; line?: ReturnType<typeof idleLine> } | null = null;
  lastGag: string | null = null;
  /** When each idle gag last played (a gag's `every` spaces two of it). */
  gagAt: Record<string, number> = {};
  /** What the room did in this episode (event names, seconds): the lines the page picks itself agree with it. */
  roomLog: Array<{ name: string; t: number }> = [];
  private roomDid(name: string, t = this.t): void { this.roomLog.push({ name, t }); if (this.roomLog.length > 50) this.roomLog.shift(); }
  lastSfx: Record<string, number> = {};

  constructor(stage: Stage, audio: Audio, ui: PlayerUI) {
    this.stage = stage; this.audio = audio; this.ui = ui;
    // the dev's message leaves the chat input: a short send sound
    stage.laptop.onSend = () => this.sfxNow('msg_send');
    stage.laptop.onResult = (ok) => this.sfxNow(ok ? 'success' : 'error');
    stage.laptop.onPastimeSound = (n) => this.pastimeSound(n);
    stage.laptop.onPastimeMoment = (k) => this.pastimeMoment(k);
    this.wireLife();
    this.attn = this.makeAttention();
    stage.onFrame = (dt) => this.frame(dt);
  }
  private makeAttention(): Attention {
    const s = this.stage;
    const a = new Attention(s.rig, { onSfx: (n) => this.sfxNow(n), gags: s.skin.idle || [], lookAt: s.skin.lookAt || [] });
    a.varied = this._varied;
    a.beforeAway = () => this.pauseForLook();
    return a;
  }
  /** A look away is about to start: a game (or the typing test) in front and under way is paused first, with a click and
   *  its pause screen; the head goes once that shows (the seconds returned). A feed, a delivery or the texts just hold. */
  private pauseForLook(): number {
    const L = this.stage.laptop, P = L.pastime;
    if (!this.playing || !P || P.paused || !L.pastimeInFront() || !inPlay(P.run, L.t - P.t0)) return 0;
    L.pausePastime(); this.pastimeSound('click'); this.backOn = null;
    return PAUSE_BEAT;
  }
  /** Since when the eyes have been back on a paused game (it resumes a beat after they land). */
  private backOn: number | null = null;
  private _varied = false;
  /** Varied quick looks while working (attention.ts `varied`): live, replays, idle modes, Zen; the watch view sets it. */
  get variedGlances(): boolean { return this._varied; }
  set variedGlances(on: boolean) { this._varied = on; this.attn.varied = on; }
  /** The stage swapped its scene: attention learns the new room's anchors and gags; the pastimes, where the dev sits. */
  sceneChanged(): void { this.attn.dispose(); this.attn = this.makeAttention(); this.attn.reset(this.t); this.life.place = this.place; }
  /** Where the dev sits (the scene says): the texts, the feed and the delivery fit it. */
  private get place(): Place { return this.stage.skin.place ?? 'home'; }
  /** The next load or live start continues the head where a scripted move (the menu's tilt) left it. */
  continuous = false;
  /** How the dev passes a wait on the boss (idle-life.ts), in every episode (live, replays, the demo) and in Zen: a pastime
   *  on the laptop (eyes on it, paused while they're away) or a look around the room (the laptop unchanged), and what
   *  comes next. */
  life = new IdleLife();
  /** The idle life tells the page what the room did, when the food arrives, and knows where the dev sits. */
  private wireLife(): void {
    this.life.says = (what) => this.onRoomEvent?.(what, this.t);
    this.life.arrive = () => this.arrival();
    this.life.place = this.place;
  }
  /** For the page tools only (`?seed=N`): the pastimes in a wait come from this seed, the same on every play. */
  seedLife(rng: () => number): void { this.life = new IdleLife(rng); this.wireLife(); }
  /** Zen: no session and no talking; the dev only passes the time (idle modes, the room's sounds). */
  zen = false;
  /** The idle life as the page's tools read it (glance-log, pastime-clip). */
  get idleMode(): 'pastime' | 'room' | null { return this.life.mode; }
  get pastimeOn() { return this.life.on; }
  get pastimes() { return this.life.pastimes; }
  /** Something happened in the room (an idle gag played): a live follow tells the narrator (a room event). */
  onRoomEvent: ((name: string, t: number) => void) | null = null;
  /** The catalogue key of the voice this episode speaks in: a room's idle mutters play in it, when bundled. */
  voiceKey: string | null = null;
  load(demo: PlayTimeline, at = 0): void {
    this.live = false; this.zen = false;
    this.demo = demo; this.lines = new Map(demo.lines.map(l => [l.id, l]));
    this.seek(at);
    if (this.continuous) { this.continuous = false; this.attn.continueAt(this.t); }
  }
  // live: an open-ended timeline fed in batches; time runs on the wall clock. A late viewer joins a
  // follow at `at` seconds: the cues before that are applied instantly when they arrive (catchUp).
  startLive(at = 0): void {
    this.live = true;
    this.demo = { meta: { duration: Infinity }, lines: [], cues: [] }; this.lines = new Map();
    this.t = at; this.idx = 0; this.playing = true; this.stage.laptop.reset(); this.stage.paused = false;
    this.attn.reset(at); this.room.reset(at, 0); this.pendingGag = null; this.heldDue = null; this.lineUntil = 0; this.pendingSfx = []; this.roomLog = [];
    if (this.continuous) { this.continuous = false; this.attn.continueAt(at); }
    this.liveStart = performance.now() - at * 1000; // the server's timeline t=0 is "now" minus at (the hello)
    this.slewLeft = 0;
  }
  /** A reconnect to a new follow: its timeline starts again at `at`; the room and the screen stay as they are. */
  restartLive(at = 0): void {
    if (!this.demo) return this.startLive(at);
    this.demo.cues.length = 0; this.idx = 0; this.t = at; this.liveStart = performance.now() - at * 1000; this.slewLeft = 0;
  }
  /** Live: what is left to slew in (seconds) to keep level with the server's timeline (clockSync). */
  private slewLeft = 0;
  /** Live: the server's timeline was at `server` seconds when it sent this (a cues batch, a ping). The page's clock
   *  catches up with it: at once for a big gap (the cues already past are applied as on joining), else slewed in. */
  syncLive(server: number | undefined): void {
    if (!this.live || typeof server !== 'number' || !Number.isFinite(server)) return;
    const s = clockSync((performance.now() - this.liveStart) / 1000 + this.slewLeft, server);
    if (s.jump) { this.liveStart -= (s.jump + this.slewLeft) * 1000; this.slewLeft = 0; this.catchUp(); }
    else this.slewLeft += s.slew;
  }
  addLive({ cues, lines }: { cues: AnyCue[]; lines: Line[] }): void {
    const D = this.demo!;
    for (const l of lines) { if (!this.lines.has(l.id)) D.lines.push(l); this.lines.set(l.id, l); }
    // new cues land at or after "now"; keep the unapplied tail sorted
    const tailCues = D.cues.splice(this.idx).concat(cues).sort((a, b) => a.t - b.t);
    D.cues.push(...tailCues);
    this.catchUp();
  }
  // cues already in the past when they arrive (a late viewer's first batch) are applied instantly, as a
  // seek would: no burst of sounds, no head whipping round for things that happened before the dev sat down
  private catchUp(): void {
    if (!this.live) return;
    const now = (performance.now() - this.liveStart) / 1000, cues = this.demo!.cues, L = this.stage.laptop;
    if (!(this.idx < cues.length && cues[this.idx]!.t < now - 0.5)) return;
    let last = L.t;
    while (this.idx < cues.length && cues[this.idx]!.t < now - 0.5) {
      const c = cues[this.idx]!;
      L.update(Math.max(0, c.t - last), { draw: false, seek: true }); last = Math.max(last, c.t);
      this.apply(c, true); this.idx++;
    }
    this.t = now;
    this.attn.settle(now, { typing: L.isTyping(), burst: !!L.burst, busy: screenBusy(L), screenIn: this.nextScreenIn() });
  }
  get duration(): number { return this.demo?.meta.duration || 0; }
  play(): void { this.playing = true; this.stage.paused = false; this.clock.anchor(this.t, performance.now()); }
  pause(): void { this.playing = false; this.audio.stopVoice(); }
  /** After a hold (a hidden tab): the replay goes on from where it was held, not from before the hold. */
  resumeClock(): void { this.clock.anchor(this.t, performance.now()); }
  seek(t: number): void {
    // rebuild state: reset, then fast-apply every cue before t, simulating time between them
    const s = this.stage, L = s.laptop;
    L.reset(); s.setRoom({ cans: 3, butts: 2, droop: 0, smoking: true });
    this.audio.stopVoice(); this.pendingGag = null; this.heldDue = null; this.lineUntil = 0; this.pendingSfx = []; this.pendingReact = null; this.pendingIdle = null; this.lastMoment = this.lastAnswer = -1e9; this.life.reset(); this.gagAt = {}; this.roomLog = []; this.attn.pastime = false;
    this.t = 0; this.idx = 0; this.subtitleUntil = 0; this.ui.subtitle(''); this.pendingSwitch = null; this.lastSwitch = null;
    this.attn.reset(t);
    const cues = this.demo!.cues;
    let last = 0;
    while (this.idx < cues.length && cues[this.idx]!.t <= t) {
      const c = cues[this.idx]!;
      L.update(c.t - last, { draw: false, seek: true }); last = c.t;
      this.apply(c, true); this.idx++;
    }
    L.update(t - last, { draw: false, seek: true });
    this.t = t;
    this.room.reset(t, this.idx);
    this.attn.settle(t, { typing: L.isTyping(), burst: !!L.burst, busy: screenBusy(L), screenIn: this.nextScreenIn() });
    this.clock.anchor(t, performance.now());
    this.ui.time(this.t, this.duration);
  }
  frame(dt: number): void {
    if (!this.demo) return;
    const L = this.stage.laptop, before = this.t;
    if (this.playing) {
      // every episode keeps real time: live on the server's timeline (a slow device must not drift behind the session),
      // a replay (the demo, a saved view, Zen, a video export) on the wall clock, so a slow device shows fewer frames,
      // never a slower episode with captions hanging behind voices that run on audio time; a frame-stepped capture
      // (the stage's manual mode) moves by the frames it is given, so stepping stays exact
      if (this.live) {
        if (this.slewLeft > 0) { const k = slewStep(this.slewLeft, dt); this.slewLeft -= k; this.liveStart -= k * 1000; }
        this.t = (performance.now() - this.liveStart) / 1000;
      }
      else this.t = this.clock.time(performance.now(), this.stage.manualMode ? dt : undefined);
      // the laptop keeps that pace: the stage gives it at most 0.1 s a frame, so on a slow device (or after the tab was
      // away) it would fall behind and hold every screen too long
      if (keepsPace({ live: this.live, manual: this.stage.manualMode })) {
        const lag = liveLag(this.t, L.t, dt);
        // a pastime the eyes are away from doesn't move while the laptop catches up either
        if (lag) { if (!this.attn.eyesOnLaptop() || L.pastime?.paused) holdPastimes(L, lag.by); L.update(lag.by, { draw: false, seek: lag.silent }); }
      }
      const cues = this.demo.cues;
      while (this.idx < cues.length && cues[this.idx]!.t <= this.t) { this.apply(cues[this.idx]!, false); this.idx++; }
      this.prefetchAhead();
      if (!this.live && this.until && this.t >= this.until) { this.until = 0; this.playing = false; this.ui.ended(); } // a kept clip's end
      if (!this.live && this.t >= this.duration) { this.playing = false; this.ui.ended(); }
      this.ui.time(this.t, this.duration);
    }
    const typing = this.playing && L.isTyping();
    this.attn.zen = this.zen;
    this.attn.pastime = this.life.mode === 'pastime';
    this.attn.update(dt, this.t, this.playing, { typing: L.isTyping(), burst: !!L.burst, busy: screenBusy(L), screenIn: this.nextScreenIn(), laptop: L });
    // while the eyes are away (a head move tagged away: attention.ts GESTURE_EYES), nothing on the laptop moves (a pastime
    // waits for them; a paused game shows its pause screen); a slight tilt or nod keeps them on it. Back on a paused
    // game for a beat: a click, and it goes on.
    if (this.playing && (!this.attn.eyesOnLaptop() || L.pastime?.paused)) holdPastimes(L, dt);
    if (this.playing && L.pastime?.paused) {
      if (!this.attn.eyesOnLaptop() || this.attn.heldAway) this.backOn = null;
      else if ((this.backOn ??= this.t) <= this.t - RESUME_BEAT) { this.backOn = null; L.resumePastime(); this.pastimeSound('click'); }
    }
    this.audio.tick(dt, typing);
    this.workload = (this.workload || 0) + ((typing || L.burst ? 1 : 0) - (this.workload || 0)) * Math.min(1, dt * 0.5);
    this.audio.setWorkload(this.workload);
    this.stage.workload = this.workload;
    if (this.subtitleUntil && this.t > this.subtitleUntil) { this.ui.subtitle(''); this.subtitleUntil = 0; }
    if (L.pastime) this.fetchMomentClips();
    // the wait's pastime, its next steps, what comes after it (idle-life.ts)
    if (this.playing) {
      this.life.zen = this.zen;
      this.life.frame(L, { dt: Math.max(0, Math.min(5, this.t - before)), waiting: this.attn.bossWait, eyesOn: this.attn.eyesOnLaptop(), screenIn: (s) => this.nextScreenIn(s) });
      this.attn.pastime = this.life.mode === 'pastime';
    }
    // the room's own clock: an event in a wait (spread through it, widening), or a small sound while the agent works
    if (this.playing) {
      const waiting = this.attn.bossWait && this.attn.mode === 'wait';
      const due = this.room.tick({ t: this.t, waiting, zen: this.zen, waitLen: this.attn.idleCue ? this.attn.waitLen : undefined, pos: this.idx });
      if (due && !this.pendingGag && !this.heldDue) this.heldDue = { due, since: this.t };
      // a random event never cuts the dev off: one due while a line plays (or just before one) waits for it to end;
      // gone if the wait it belongs to is over first, or after HELD_MAX
      const hd = this.heldDue;
      if (hd && !this.pendingGag) {
        const now = heldEvent({ kind: hd.due.kind, since: hd.since }, { ...this.speech(), waiting });
        if (now === 'drop') this.heldDue = null;
        else if (now === 'go') { this.heldDue = null; this.roomEvent(hd.due); }
      }
    }
    while (this.playing && this.pendingSfx.length && this.pendingSfx[0]!.at <= this.t) this.sfxNow(this.pendingSfx.shift()!.name);
    const pg = this.pendingGag;
    // the event itself (after its footsteps) waits for a line under way too; a narrated one is placed with its line
    if (pg && this.playing && this.t >= pg.at && !pg.narrated && talking(this.speech())) pg.at = this.t + 0.1;
    if (pg && this.playing && this.t >= pg.at) {
      // idle gags play while the dev is idle (a knock or a phone may interrupt work); a small sound while the agent
      // works gets at most a quick glance; the attention module turns the head to it
      const go = pg.work ? this.attn.ambient(pg.gag, this.t) : this.attn.gag(pg.gag, this.t);
      if (go === 'now') {
        this.pendingGag = null; this.room.heard(this.t);
        // any event counts for what comes next: the page's own clock never repeats the narrator's coffee soon after
        this.lastGag = pg.gag.name; this.gagAt[pg.gag.name] = this.t; this.roomDid(pg.gag.name);
        this.stage.event(pg.gag.name);
        if (pg.gag.sfx) this.audio.sfx(pg.gag.sfx); // a vocal one (a burp) waits its turn on the voice channel (audio.ts)
        if (pg.gag.then && hasSound(pg.gag.then.sfx)) this.pendingSfx.push({ at: this.t + pg.gag.then.s, name: pg.gag.then.sfx });
        if (/knock/i.test(pg.gag.name)) this.caption('knock');
        else if (GAG_CAPTION[pg.gag.name]) this.caption(GAG_CAPTION[pg.gag.name]!);
        // a small sound while the agent works is no news for the narrator (no line about it)
        if (!pg.work && !pg.told) this.onRoomEvent?.(roomSays(pg.gag.name, pg.gag.says), this.t); // in plain words
        if (pg.gag.react && !pg.narrated && !pg.work && !this.zen) { // a person reacts: a reviewed line, a beat after the sound (a narrated event's reaction is the narrator's to place)
          const line = reaction(pg.gag.react, this.pickFor());
          if (line) { this.pendingReact = { at: this.t + 0.9, line }; this.prefetchParts(line.parts); }
        }
      } else if (go === 'drop' || this.t - pg.at > 4) this.pendingGag = null;
    }
    const pr = this.pendingReact;
    // the reaction: never over a line, never cut by the next one (it plays whole, or not at all)
    // a reaction starts once its clips are here (fetched when it was picked): a moment later on a slow connection,
    // never heard late; one still not here READY_WAIT.react after its time is let go
    if (pr && this.playing && this.t >= pr.at && (this.audio.voiceReady(pr.line.parts) || this.t >= pr.at + READY_WAIT.react)) {
      this.pendingReact = null;
      if (this.audio.voiceReady(pr.line.parts) && fitsNow(this.speech(), lineLen(pr.line))) { this.say(pr.line); if (pr.gesture) this.attn.react(pr.gesture, this.t); }
    }
    const pi = this.pendingIdle;
    if (pi && this.playing && this.t >= pi.at) {
      // only while the wait is still on: the agent back at work (a screen came, or is about to) gets no idle mutter
      // nor next to a pastime's moment (a lost game gets its own answer or nothing, never a line about something else)
      const len = Math.max(3.2, lineLen(pi.line));
      if (!(!this.subtitleUntil && !this.pendingReact && fitsNow(this.speech(), len) && this.attn.bossWait && this.nextScreenIn(2) === Infinity
        && mutterClear({ t: this.t, lastMoment: this.lastMoment, momentIn: this.stage.laptop.pastimeMomentIn(), len }))) this.pendingIdle = null;
      else {
        // a reviewed line for the wait (the phrase library), never the one just said, nor one the room just
        // contradicted (a sip since it was picked): then another is picked, its clips fetched
        if (pi.line && (pi.line.phrase === this.heard.last || !lineAgreesWithRoom(pi.line, this.roomSoFar()))) { pi.line = idleLine(this.pickFor()); this.prefetchParts(pi.line?.parts); }
        // it starts once its clips are here: a mutter is the page's own, so a moment later on a slow connection is
        // fine; one still not here READY_WAIT.idle after its time is let go rather than heard late
        if (!pi.line) this.pendingIdle = null;
        else if (this.audio.voiceReady(pi.line.parts)) { this.pendingIdle = null; this.say(pi.line); }
        else if (this.t >= pi.at + READY_WAIT.idle) this.pendingIdle = null;
      }
    }
  }
  /** The room's gags that may happen now: in a wait (Zen too: the look may be the only answer there, it never talks)
   *  or, while the agent works, only the small ambient sounds marked `work`. */
  gagPool(work: boolean, into: number): IdleGag[] {
    // the rest of the wait as the timeline has it: what the room plays later and what the lines to come presuppose
    const ahead = waitAhead(this.demo?.cues ?? [], this.idx, this.t, (id) => needsOf(this.lines.get(id)?.phrase));
    return [...(this.stage.skin.idle ?? []), ...SHARED_GAGS].filter(g => (!g.sfx || hasSound(g.sfx)) && (this.gross || !GROSS.has(g.name)) && g.name !== this.lastGag && gagAgrees(g.name, ahead)
      && !(g.every && this.t - (this.gagAt[g.name] ?? -1e9) < g.every)
      && (work ? !!g.work && !g.react : (!g.react || g.reactOptional || this.zen || canReact(g.react, this.pickFor())) && into >= (g.after ?? 0)));
  }
  /** The room clock says something happens now: which, weighted, on the clock's own stream (a replay picks the same). */
  private roomEvent(due: RoomDue): void {
    const work = due.kind === 'work', gag = this.room.choose(this.gagPool(work, due.into).map(g => [g, g.weight || 1] as [IdleGag, number]));
    if (!gag) return;
    this.lastGag = gag.name; this.gagAt[gag.name] = this.t;
    const lead = !work && gag.lead && hasSound(gag.lead.sfx) ? gag.lead : null; // footsteps first, then the knock
    if (lead) this.audio.sfx(lead.sfx);
    this.pendingGag = { at: this.t + (lead?.s ?? 0), gag, ...(work ? { work } : {}) };
  }
  /** The food reached the door: the room's own arrival (a knock, the lift, a bell), its sound and a look; a live narrator
   *  hears of it. Scenes without one (or a muted sound) let it pass quietly. */
  private arrival(): void {
    this.onRoomEvent?.('the food delivery arrives', this.t);
    const g = this.stage.skin.arrival;
    if (!g || (g.sfx && !hasSound(g.sfx))) return;
    const lead = g.lead && hasSound(g.lead.sfx) ? g.lead : null; // footsteps first, then the knock
    if (lead) this.audio.sfx(lead.sfx);
    this.pendingGag = { at: this.t + Math.max(0.4, lead?.s ?? 0), gag: g, narrated: true, told: true };
  }
  /** Zen's opening, behind the menu's tilt down: a calm pastime goes up on the laptop as the lock slides off. */
  zenPrelude(): PastimeRun { const L = this.stage.laptop; L.reset(); this.life.place = this.place; return this.life.prelude(L); }
  /** Zen begins: the prelude's pastime carries on (`elapsed` seconds in), or a calm one opens at once; the eyes stay on it. */
  openZen(adopt?: { run: PastimeRun; elapsed: number } | null): void {
    this.life.place = this.place;
    this.life.open(this.stage.laptop, adopt);
    this.attn.pastime = true;
  }
  /** A pastime's own sound: quiet, under the room (part of the Effects layer). */
  pastimeSound(name: string): void { if (this.playing && hasSound(name)) this.audio.pastime(name); }
  /** A pastime's moment shows (pastime-react.ts): now and then the dev answers it with a reviewed non-word sound, a beat
   *  later, in this episode's voice (Zen: the viewer's), only while it is heard and the wait goes on. */
  private pastimeMoment(kind: MomentKind): void {
    this.lastMoment = this.t;
    if (!this.playing || this.pendingReact || !this.voiceKey || !this.voiceHeard() || this.nextScreenIn(3) !== Infinity) return;
    if (!answersMoment(kind, { t: this.t, lastAnswer: this.lastAnswer, lineEnd: this.lineUntil, zenSince: this.zen ? 0 : null }, Math.random())) return;
    const line = pastimeLine(kind, this.pickFor());
    if (!line) return;
    const [a, b] = PASTIME_REACT.after;
    this.pendingReact = { at: this.t + a + Math.random() * (b - a), line, ...(kind === 'loss' ? { gesture: 'flinch' as const } : kind === 'win' ? { gesture: 'relief' as const } : {}) };
    this.lastAnswer = this.t;
  }
  /** A pastime is up: the sounds its moments could get, in this voice, are fetched now (a handful of short clips). */
  private fetchMomentClips(): void {
    if (this.momentClips === this.voiceKey || !this.voiceKey || !this.audio.enabled) return;
    this.momentClips = this.voiceKey;
    for (const f of pastimeClips(this.voiceKey)) this.audio.prefetchVoice(f);
  }
  apply(cue: AnyCue, instant: boolean): void {
    const c = cue as C;
    const s = this.stage, L = s.laptop, A = this.audio;
    // a scene can swap a sound (sfxMap: { knock: 'x' }) or mute it (null: no lighter in space)
    // a vocal sound (a sigh…) right before a line would be cut by it: skip it (one voice channel, voice.ts)
    const sfx = (n: string, vocal = false) => { if (instant) return; const m = s.skin.sfxMap; const name = m && n in m ? m[n] : n; if (!name) return; if ((vocal || isVocal(name)) && this.nextSayWithin(1.8)) { A.vskipped++; return; } A.sfx(name); };
    // every cue tells the attention module what the dev is doing (working, waiting, a knock, a hint)
    // first, so a scene event fired by the cue (a text on the dev's phone: eyes to the phone) can still turn the head
    // a lighter is part of lighting up (the room's smoking change below), never a sound of its own; no exhale unlit
    if (c.type === 'sfx' && !roomAllows(String(c.name), !!s.roomState().smoking)) return;
    this.attn.cue(c, instant ? c.t : this.t, instant);
    switch (c.type) {
      case 'camera': break; // a hint for the attention module (above)
      case 'sfx': if (c.name === 'success' || c.name === 'error') break; if (!instant) { if (c.name === 'knock') { s.event('knock'); this.caption('knock'); } sfx(c.name, !!c.vocal); } break;
      case 'event': { // a room event the narrator chose: played as the room's own (its sound, a look, a caption)
        if (instant) { this.roomDid(String(c.name), c.t); break; } // passed over in a seek: the room still did it
        const name = String(c.name), g = [...(s.skin.idle ?? []), ...SHARED_GAGS].find(x => x.name === name);
        if ((g && GROSS.has(g.name) && !this.gross) || (g?.sfx && !hasSound(g.sfx))) { this.skippedEvent = { name, t: this.t }; break; }
        if (g) { const lead = g.lead && hasSound(g.lead.sfx) ? g.lead : null; if (lead) this.audio.sfx(lead.sfx); this.pendingGag = { at: this.t + (lead?.s ?? 0), gag: g, narrated: true }; }
        else if (s.event(name)) { this.caption(name); if (hasSound(name)) sfx(name); this.roomDid(name); } // the scene's own (a knock in a room that knocks its own way)
        else if (hasSound(name)) { sfx(name); this.caption(name); this.roomDid(name); }
        break;
      }
      case 'room': {
        const st = s.roomState(), p: Record<string, unknown> = {};
        if (c.cans) p.cans = Math.min(12, st.cans + Number(c.cans)); if (c.butts) p.butts = Math.min(8, st.butts + Number(c.butts));
        if (typeof c.smoking === 'boolean') p.smoking = c.smoking;
        // lighting up: the lighter, a moment, the smoke, then the first exhale (in that order, as one action)
        const lights = !instant && lightsUp(!!st.smoking, c);
        s.setRoom(p); if (!instant && c.cans && !this.recent('can_open')) sfx('can_open');
        if (c.cans && Number(c.cans) > 0) this.roomDid('can', instant ? c.t : this.t); // a drink (src/shared/room-facts.ts DRINKS)
        if (lights) { sfx(LIGHT_UP.sfx); this.attn.sound(LIGHT_UP.sfx, this.t); this.pendingSfx.push({ at: this.t + LIGHT_UP.then.s, name: LIGHT_UP.then.sfx }); }
        break;
      }
      case 'chat.boss': L.chatBoss(c.text); if (!instant) { s.event('bossMessage'); if (!this.recent('ping')) { sfx('ping'); this.caption('ping'); } } break;
      case 'notify': L.bossNotify('Boss', c.text); if (!instant) { s.event('bossMessage'); if (!this.recent('ping')) { sfx('ping'); this.caption('ping'); } } break;
      case 'chat.reply': L.chatReply(c.text); break;
      case 'chat.typing': L.chatTyping(c.who, { quiet: !!c.quiet }); break;
      case 'chat.seed': L.chatSeed(c.who === 'me' ? 'me' : 'boss', String(c.text ?? '')); break; // already there: no sound, no window change
      case 'dm.typing': L.dmTyping(); break;
      case 'chat.question': L.chatQuestion(c.text, c.options); break;
      case 'chat.answer': L.chatAnswer(c.text, c.picked ?? -1, c.quote ?? null); if (!instant) { sfx('ping'); this.caption('ping'); } break;
      // one cue per tool view: the laptop picks the window (terminal, tests, search, git, editor, browser, files)
      case 'shot':
        L.show(c as unknown as Shot);
        // the result's sound is the laptop's, on the frame it shows (onResult); the room hears of a failure it shows
        if (!instant && shownOk(c as unknown as Shot) === false) s.event('failure');
        if (!instant && c.ok === true && c.app === 'tests') s.event('success');
        if (!instant && c.app === 'files') sfx('click');
        if (!instant && c.app === 'browser') sfx('click');
        break;
      case 'colleague.task': L.dm(c.to, c.text, true); if (!instant) sfx('msg_send'); break; // a message to a colleague
      case 'colleague.report': L.dm(c.from, c.text, false); if (!instant) sfx('click'); break; // the boss's ping is the boss's
      case 'notes': L.notes(c.items); break;
      case 'popup': L.popup(c.title, c.text, { kind: c.kind, dur: 3.5 }); if (!instant) sfx(c.kind === 'error' ? 'error' : 'click'); break;
      case 'focus': L.focus(c.app); break;
      case 'think': L.thinking(Number(c.since) || 0); break;
      case 'idle':
        // set-specific idle line (the shared script never mentions props): only in a wait on the
        // boss (after a reply or a question), not while a tool runs, and only if the wait stays quiet
        // Zen: the wait goes on (no boss); a new stretch may pass the time the other way, but what's under way carries on
        if (this.zen) this.attn.bossWait = true;
        if (!instant && this.attn.bossWait && !this.zen) {
          // the mutter is picked now and its clips fetched, so it plays on time even on a slow connection
          const line = idleLine(this.pickFor());
          this.pendingIdle = { at: this.t + 2.5, line }; this.prefetchParts(line?.parts);
        }
        // a wait on the boss: one coherent way to pass it, chosen once (in Zen, per stretch)
        if (!instant && this.attn.bossWait) { this.life.zen = this.zen; this.life.stretch(this.attn.random()); this.attn.pastime = this.life.mode === 'pastime'; }
        // the room's events come from its own clock (room-clock.ts), not from the idle cue; the cue still takes its one
        // draw from the random stream, so what comes after keeps its timing
        if (!instant && !c.quiet) this.attn.random();
        break;
      case 'say': if (!instant) this.say(c as { line?: string }); break;
      // the personality or the voice changed here: said as the next line plays (passed over in a seek: remembered)
      case 'switch': { const w = c as unknown as { persona: string; voice: string }; this.lastSwitch = { persona: w.persona, voice: w.voice }; if (!instant) this.pendingSwitch = this.lastSwitch; break; }
      case 'end': break;
    }
  }
  /** What the page's own picks need: this episode's voice and personality, the swearing setting, what was said lately. */
  private pickFor() { return { persona: this.personaId, voice: this.voiceKey, swear: this.swear, heard: this.heard, room: this.roomSoFar() }; }
  /** What the room did so far in this episode (for lines that presuppose something about it). */
  private roomSoFar() { return { events: this.roomLog, now: this.t }; }
  // a sound caption for muted viewers ([knock], [ping]) in the subtitle band: steady, 1.6 s, never
  // over a line (and not just before one)
  caption(label: string): void {
    if ((this.subtitleUntil && this.t < this.subtitleUntil) || this.nextSayWithin(1.2)) return;
    this.ui.subtitle(`[${label}]`); this.subtitleUntil = this.t + 1.6;
  }
  // a sound the attention module asks for (the chair creaks when the dev sits back)
  sfxNow(n: string): void { if (!this.playing) return; const m = this.stage.skin.sfxMap; const name = m && n in m ? m[n] : n; if (name && !this.recent(name)) this.audio.sfx(name); }
  recent(name: string): boolean { const r = this.lastSfx[name]; const now = this.t; if (r != null && now - r < 0.6) return true; this.lastSfx[name] = now; return false; }
  // seconds until the next cue that changes the screen (the head comes home before it lands)
  nextScreenIn(max = 3): number { const cues = this.demo?.cues || []; for (let i = this.idx; i < cues.length && cues[i]!.t < this.t + max; i++) if (isScreenCue(cues[i]!.type)) return Math.max(0, cues[i]!.t - this.t); return Infinity; }
  /** Where the dev's lines stand now (line-gate.ts). */
  speech(): Speech { return { t: this.t, lineUntil: this.lineUntil, voicePlaying: this.audio.enabled && this.audio.speaking(), sayWithin: (s) => this.nextSayWithin(s) }; }
  nextSayWithin(sec: number): boolean { const cues = this.demo?.cues || []; for (let i = this.idx; i < cues.length && cues[i]!.t < this.t + sec; i++) if (cues[i]!.type === 'say') return true; return false; }
  /** A line as this viewer hears it by the swearing setting (swearing.ts), a prepared one as the app ships it now
   *  (reactions.ts currentLine: a saved view's lines get today's captions and takes); null: not said. A swear's clean
   *  twin plays at its own level, never the swear's (phrase-levels.json). */
  private asHeard(l: Line | undefined): Line | null {
    if (!l) return null;
    const cur = currentLine(l, this.personaId, (f) => !!audioUrl(f)), h = heardAs(cur, this.swear);
    return h && cur.clean && h.text === cur.clean.text ? { ...h, gainDb: cleanGainDb(cur) } : h;
  }
  private prefetchParts(parts: Array<{ audio: string }> | undefined): void { if (this.audio.enabled) for (const p of parts || []) this.audio.prefetchVoice(p.audio); }
  /** A switch waiting for its first line to be said, and the last one passed (a clip that starts after it says who speaks). */
  pendingSwitch: { persona: string; voice: string } | null = null;
  lastSwitch: { persona: string; voice: string } | null = null;
  /** Lines whose clips are fetched (by id), and when it last looked ahead. */
  private prefetched = new Set<string>(); private prefetchAt = -1;
  /** The voice clips of the lines due in the next 20 s, fetched and decoded now: a line then starts on its
   *  cue, not when its file arrives (a phone on a slow connection). Only while the sound is on. */
  private prefetchAhead(): void {
    if (Math.abs(this.t - this.prefetchAt) < 0.5 || !this.audio.enabled || !this.demo) return;
    this.prefetchAt = this.t;
    const cues = this.demo.cues;
    for (let i = this.idx; i < cues.length && cues[i]!.t < this.t + 20; i++) {
      const c = cues[i] as { type: string; line?: string };
      if (c.type !== 'say' || !c.line || this.prefetched.has(c.line)) continue;
      this.prefetched.add(c.line);
      const l = this.asHeard(this.lines.get(c.line));
      for (const p of l ? partsOf(l) : []) this.audio.prefetchVoice(p.audio);
    }
  }
  /** A line said now: a timeline's (by id), or one the page picked (its words, clips and level; `phrase`: the reviewed line it is). */
  say(c: { line?: string | null; text?: string; parts?: Line['parts']; gainDb?: number; phrase?: string }): void {
    const line: Pick<Line, 'text' | 'dur' | 'audio' | 'parts' | 'thought' | 'scene' | 'tod' | 'gainDb' | 'phrase'> | null = c.text
      ? heardAs(c.parts?.length ? { text: c.text, dur: c.parts.reduce((a, p) => a + p.dur + p.gap, 0), audio: c.parts[0]!.audio, parts: c.parts, phrase: c.phrase, ...(c.gainDb ? { gainDb: c.gainDb } : {}) } : { text: c.text, dur: 2.6, audio: null, phrase: c.phrase }, this.swear)
      : c.line ? this.asHeard(this.lines.get(c.line)) : null;
    if (!line) return;
    // a live line about the room was written for one room and light: another one leaves it out
    if (!roomFits(line, this.stage.skin?.id, this.stage.tod)) return;
    // the answer to a room event this viewer didn't get (no gross sounds) is skipped with it
    const sk = this.skippedEvent;
    if (sk && this.t - sk.t < 8 && reactsTo(line.text) === sk.name) return;
    const r = renderLine(line.text, this.swear);
    if (!r) return;
    this.heard.said(line.phrase);
    if (this.pendingSwitch) { this.ui.toast?.(`Now: ${whoIs(this.pendingSwitch)}`); this.pendingSwitch = null; }
    const dur = line.dur || 2;
    this.lineUntil = this.t + dur;
    // a caption is what the dev says: in a voiced session a line with no clip (a scene's idle line, a live line
    // past the voice cap) reads as a thought, never as speech that didn't happen
    const voicedHere = this.demo?.meta?.voiced ?? this.demo?.lines?.some(l => l.audio);
    const unspoken = isUnspoken(line, !!voicedHere);
    // the caption shows when the voice is heard (a clip can take a moment to start); with the sound off or no
    // clip, at once; and never later than 1.5 s
    let shown = false;
    const show = () => { if (shown) return; shown = true; this.ui.subtitle(r.text, captionLabel(unspoken), { unspoken }); this.subtitleUntil = this.t + dur + 0.6; };
    const heard = !!(line.parts?.length || line.audio) && this.audio.enabled;
    if (!heard) show(); else { this.subtitleUntil = this.t + dur + 2; setTimeout(show, 1500); }
    // the caption goes 0.6 s after the voice really ends (a take shorter than the stored length); this line's
    // end only, never a later line's or a sound caption's
    const mine = ++this.sayN;
    const onEnd = () => { if (mine !== this.sayN || !shown) return; this.subtitleUntil = Math.min(this.subtitleUntil, this.t + 0.6); this.lineUntil = Math.min(this.lineUntil, this.t); };
    // each clip with its bleeps, if any (swearing.ts heardAs put them there), at the line's own level (a crash-out above a sigh)
    const gain = dbGain(lineGainDb(line)); // phrase-levels.json
    const parts = partsOf(line);
    if (parts.length) this.audio.voiceParts(parts, { rate: this.demo?.meta.speechRate || 1, dur, gain, onStart: show, onEnd });
  }
}
