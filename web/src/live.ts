// Following a live session over the server's SSE protocol (src/types/protocol.ts), with cost safety.
//
// The server narrates (and spends) only while this page beats "visible" (POST /api/beat, every 20 s).
// A hidden tab, or an unanswered "Still watching?", pauses the narrator and the voice at once; hidden
// for 60 s, or the question unanswered for 2 min, stops the follow; closing the tab says "gone" (a
// beacon, which survives the page going away); and with no beat for 60 s the server stops it anyway.
//
// The view stays out of here: it gets hooks (status, recap, cues, the question, a halt) and decides
// how they look, so the same follow works under any menu or watch layout.
import { setting } from './settings.ts';
import { renewedHere } from './home/api.ts';
import type { CuesMsg, HelloMsg, RecapMsg, Stage, StageMsg, StatusMsg, StoppedMsg } from '../../src/types/protocol.ts';

/** hidden: the tab was hidden too long (resumes by itself) · away: no answer to "Still watching?" · server: the server stopped it · gone: this page said so. */
export type HaltReason = 'hidden' | 'away' | 'server' | 'gone' | 'signed-out';
/** first: a fresh follow · same: a reconnect to the follow already playing (cues come again) · new: the server started a new follow. */
export type HelloKind = 'first' | 'same' | 'new';
/** Where the follow stands, for the page: the server's stages, plus this page's own (connecting; paused while away; back and catching up; failed: the server refused the follow). */
export type LiveStage = Stage | 'connecting' | 'paused' | 'resuming' | 'failed';

export interface LiveHooks {
  hello(h: HelloMsg, kind: HelloKind): void;
  /** Where the follow's timeline is now (seconds), as a cues batch or a ping was sent: the page's clock keeps level. */
  clock?(now: number): void;
  cues(c: CuesMsg): void;
  recap(r: RecapMsg): void;
  /** Consent was given (here or in another tab): the narrator starts on this follow. */
  consent(): void;
  /** Where the follow stands now (events: how many earlier events it read or catches up on; at: live or waiting shows
   *  then, on the follow's timeline, with the screen it belongs to). */
  stage(s: LiveStage, events?: number, at?: number): void;
  status(text: string, warn?: boolean): void;
  toast(text: string): void;
  /** Show "Still watching?" with the moment the follow stops if unanswered, or hide it (null). */
  ask(stopsAt: number | null): void;
  halted(reason: HaltReason): void;
  /** The server refused the follow (no such session here, its folder is hidden, or signed out): the stream is closed for good. */
  failed(): void;
}
export interface LiveOptions {
  /** Whether this page hears the voice now (the server makes no voice calls while no viewer does). */
  voiceOn?: () => boolean;
  /** The room this page shows and its light (the scene, and dawn/day/evening/night): live lines may mention them. */
  room?: () => { scene: string; tod: string } | null;
  persona?: string | null; voice?: string | null;
}

const BEAT_MS = 20000, HIDDEN_STOP_MS = 60000, ASK_GRACE_MS = 120000;

export class LiveFollow {
  id: string; hooks: LiveHooks; opts: LiveOptions;
  es: EventSource | null = null;
  fid: string | null = null; follow: string | null = null;
  asking = false; halted: HaltReason | null = null;
  lastTouch = Date.now(); lastPing = 0;
  /** Cues already handed on for the follow playing now: a reconnect to it sends them all again. */
  private seen = new Set<string>();
  private beatTimer: ReturnType<typeof setInterval> | undefined; private hiddenTimer: ReturnType<typeof setTimeout> | undefined;
  private askTimer: ReturnType<typeof setTimeout> | undefined; private checkTimer: ReturnType<typeof setInterval> | undefined;
  private quietTimer: ReturnType<typeof setInterval> | undefined;
  private lastMove = 0;
  private off: Array<() => void> = [];

  /** This watch's id: every connect of it sends it, so a dropped connection or a hidden tab coming back goes on with
   *  the same view; opening the session again (a new LiveFollow) is a new view. */
  readonly watch = Array.from(crypto.getRandomValues(new Uint8Array(9)), b => b.toString(36).padStart(2, '0')).join('').slice(0, 16);
  constructor(id: string, hooks: LiveHooks, opts: LiveOptions = {}) { this.id = id; this.hooks = hooks; this.opts = opts; }

  get beatState(): 'visible' | 'hidden' | 'asking' { return document.hidden ? 'hidden' : this.asking ? 'asking' : 'visible'; }
  beat(state: 'visible' | 'hidden' | 'asking' | 'gone' = this.beatState): void {
    if (!this.fid) return;
    const v = this.opts.voiceOn?.();
    const r = state === 'gone' ? null : this.opts.room?.() ?? null;
    const u = `/api/beat?fid=${encodeURIComponent(this.fid)}&state=${state}${v === undefined ? '' : `&voice=${v ? 1 : 0}`}${r ? `&scene=${encodeURIComponent(r.scene)}&tod=${encodeURIComponent(r.tod)}` : ''}`;
    // 'gone' as a beacon: it survives the page going away, and a follow that already ended (its 404)
    // makes no console noise
    if (state === 'gone' && navigator.sendBeacon?.(u)) return;
    fetch(u, { method: 'POST', keepalive: true }).catch(() => {});
  }

  start(): void {
    const on = <K extends keyof WindowEventMap>(ev: K, fn: (e: WindowEventMap[K]) => void, o?: AddEventListenerOptions) => { addEventListener(ev, fn, o); this.off.push(() => removeEventListener(ev, fn, o)); };
    // any tap, key or scroll counts as "still here" (and answers the question)
    const touched = () => this.touched();
    for (const ev of ['pointerdown', 'keydown', 'wheel', 'touchstart'] as const) on(ev, touched, { passive: true, capture: true });
    on('pointermove', () => { if (Date.now() - this.lastMove > 2000) { this.lastMove = Date.now(); this.touched(); } }, { passive: true });
    on('pagehide', () => { if (this.es) { this.beat('gone'); this.es.close(); this.es = null; } });
    const vis = () => this.visibility();
    document.addEventListener('visibilitychange', vis); this.off.push(() => document.removeEventListener('visibilitychange', vis));
    this.checkTimer = setInterval(() => this.checkStill(), 5000);
    this.quietTimer = setInterval(() => { if (this.es && this.es.readyState === 1 && this.lastPing && Date.now() - this.lastPing > 40000) this.hooks.status('No word from the server for a while. The room stays; reconnecting…', true); }, 10000);
    this.connect();
  }
  /** Stop following for good (leaving the view): nothing more is spent. */
  dispose(): void {
    if (this.es) { this.beat('gone'); this.es.close(); this.es = null; }
    clearInterval(this.beatTimer); clearTimeout(this.hiddenTimer); clearTimeout(this.askTimer); clearInterval(this.checkTimer); clearInterval(this.quietTimer);
    for (const f of this.off) f();
    this.off = []; this.fid = null;
  }
  /** Any sign of a viewer: it answers "Still watching?". */
  touched(): void { this.lastTouch = Date.now(); if (this.asking) { this.hideAsk(); this.beat(); } }
  resume(): void { if (!this.halted) return; this.resuming = this.halted === 'hidden'; this.halted = null; this.lastTouch = Date.now(); this.connect(); }
  /** Back after a pause while away: the next connect says so ("paused while you were away, catching up"). */
  private resuming = false;

  private startBeats(): void { clearInterval(this.beatTimer); this.beatTimer = setInterval(() => this.beat(), BEAT_MS); this.beat(); }
  // stop following: nothing more is spent. 'hidden' resumes by itself when the tab is back; the others ask.
  private halt(reason: HaltReason): void {
    if (this.halted) return;
    this.halted = reason;
    // 'gone' first, then the stream closes a moment later, so the server hears why (closing at once
    // would race the beacon: the follow is already gone when it lands, and the page logs a 404)
    const es = this.es;
    if (es) { this.beat('gone'); this.es = null; setTimeout(() => es.close(), 300); }
    clearInterval(this.beatTimer); this.beatTimer = undefined; this.fid = null; this.hideAsk();
    if (reason === 'hidden') { this.hooks.status("Paused while the tab is hidden; picks up again when you're back."); this.hooks.stage('paused'); }
    else this.hooks.status(reason === 'away' ? 'Stopped following to save credits (no answer to "Still watching?").' : reason === 'gone' ? 'Stopped following.' : reason === 'signed-out' ? 'Signed out: a new access token was made. Open the new link the server printed to sign in again.' : 'This follow was stopped by the server (no heartbeat). Nothing more is spent.', true);
    this.hooks.halted(reason);
  }
  private askStill(): void {
    this.asking = true; this.beat();
    const until = Date.now() + ASK_GRACE_MS;
    this.hooks.ask(until);
    clearTimeout(this.askTimer); this.askTimer = setTimeout(() => { if (this.asking) this.halt('away'); }, until - Date.now());
  }
  private hideAsk(): void { if (!this.asking) return; this.asking = false; clearTimeout(this.askTimer); this.hooks.ask(null); }
  /** Minutes without a tap or key before asking (0 = never): the stillWatching setting. */
  private stillAfterMin(): number {
    const v = setting('stillWatching'); return v === 'off' ? 0 : Number(v) || 10;
  }
  private checkStill(): void {
    if (!this.es || this.halted || this.asking || document.hidden) return;
    const mins = this.stillAfterMin();
    if (mins && Date.now() - this.lastTouch > mins * 60000) this.askStill();
  }
  private visibility(): void {
    if (document.hidden) {
      this.beat('hidden');
      clearTimeout(this.hiddenTimer); this.hiddenTimer = setTimeout(() => { if (document.hidden) this.halt('hidden'); }, HIDDEN_STOP_MS);
    } else {
      clearTimeout(this.hiddenTimer); this.lastTouch = Date.now();
      if (this.halted === 'hidden') this.resume(); else this.beat();
    }
  }
  private connect(): void {
    this.es?.close();
    this.halted = null;
    this.hooks.status('Connecting…'); this.hooks.stage(this.resuming ? 'resuming' : 'connecting'); this.resuming = false;
    const p = new URLSearchParams({ id: this.id, w: this.watch });
    if (this.opts.persona) p.set('persona', this.opts.persona);
    if (this.opts.voice) p.set('voice', this.opts.voice);
    const es = this.es = new EventSource(`/api/follow?${p}`);
    const data = <T,>(e: Event) => JSON.parse((e as MessageEvent).data) as T;
    es.addEventListener('hello', (e) => {
      const d = data<HelloMsg>(e); this.lastPing = Date.now();
      // the same follow again (a reconnect): it sends every cue again, so skip those already played;
      // a new follow starts a new timeline at its own "now"
      const kind: HelloKind = this.follow == null ? 'first' : this.follow === d.follow ? 'same' : 'new';
      if (kind !== 'same') this.seen.clear();
      this.follow = d.follow; this.fid = d.fid || null; this.startBeats();
      this.hooks.hello(d, kind);
    });
    es.addEventListener('recap', (e) => this.hooks.recap(data<RecapMsg>(e)));
    es.addEventListener('stage', (e) => { const d = data<StageMsg>(e); this.hooks.stage(d.stage, d.events, d.at); });
    es.addEventListener('consent', () => this.hooks.consent());
    es.addEventListener('cues', (e) => {
      this.lastPing = Date.now();
      const d = data<CuesMsg>(e);
      if (typeof d.now === 'number') this.hooks.clock?.(d.now);
      const cues = d.cues.filter((c) => { const k = JSON.stringify(c); if (this.seen.has(k)) return false; this.seen.add(k); return true; });
      this.hooks.cues({ cues, lines: d.lines });
    });
    es.addEventListener('ping', (e) => { this.lastPing = Date.now(); const d = data<{ now?: number }>(e); if (typeof d?.now === 'number') this.hooks.clock?.(d.now); });
    // the server ended this follow (no heartbeat): don't let EventSource reconnect by itself
    es.addEventListener('stopped', (e) => {
      es.close();
      if (this.es !== es) return; // a stream this page already left
      const d = data<StoppedMsg>(e); this.es = null; this.fid = null;
      // a new access token ends every stream; the page that made it carries on with its new cookie
      if (d.reason === 'signed-out' && renewedHere()) { this.connect(); return; }
      this.halt(d.reason === 'gone' ? 'gone' : d.reason === 'signed-out' ? 'signed-out' : 'server');
    });
    es.addEventListener('status', (e) => { const d = data<StatusMsg>(e); this.hooks.status(d.text, d.kind !== 'ok'); if (d.kind !== 'ok') this.hooks.toast(d.text); });
    es.onerror = () => {
      // the browser retries by itself after a dropped line; a refused stream (not found, hidden, signed out) is
      // closed for good: the page says why and offers the way back, never "Connecting…" forever
      if (es.readyState === 2) {
        if (this.es !== es) return;
        this.es = null; clearInterval(this.beatTimer); this.beatTimer = undefined; this.fid = null;
        this.hooks.stage('failed'); this.hooks.failed(); return;
      }
      this.hooks.status('Connection lost. The room stays; reconnecting…', true);
    };
  }
}
