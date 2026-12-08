// Live mode: ONE follower per session, shared by every viewer of it.
//
// The follower reads the session as it grows, puts the agent's moves on screen at once (deterministic),
// and lets the director add the developer's line, camera and sounds a moment later. Every viewer gets
// the same cues. Cost safety (tests/e2e.test.ts checks it end to end):
//   - it narrates (spends) only while at least one viewer beats "visible";
//   - all viewers hidden or asking ("still watching?") → paused at once: the screen keeps reading, no
//     new model or voice call starts;
//   - the last viewer leaves (closed, "gone", or no beat for beatTimeoutMs) → stopped: nothing new starts;
//     a call already in flight finishes and is logged (an aborted call is still billed);
//   - caps per session and per server run, for the narrator ($) and the voice (credits);
//   - consent: a session without recorded consent makes no model call and no voice call at
//     all, not even the "Previously on…" summary; its screen still plays. Consent given while it is
//     followed (POST /api/consent) turns the narrator on for every viewer at once.
// A follow reads the settings once, when it starts: the boss pronoun, the per-session caps, the
// narrator and its model, the voice. Keys stay live (one removed mid-follow ends the narrator).
// Read-only: it never touches or drives the agent.
import { readFileSync, writeFileSync, mkdirSync, watch, type FSWatcher } from 'node:fs';
import { join } from 'node:path';
import { randomBytes } from 'node:crypto';
import type { Event, NEvent, Reader, Redact } from '../types/events.ts';
import type { Beat, Chunk, ChunkEvent, DirectorState, ScreenTool } from '../types/director.ts';
import type { Caps, RecapMsg, Send, Stage, StageMsg, StatusKind, StopReason, ServerEvents, ServerEventName } from '../types/protocol.ts';
import type { Narrator, VoiceProvider, ProviderError } from '../types/providers.ts';
import type { BossPronoun } from '../types/persona.ts';
import type { Settings, SpeechSource, CustomVoice, KeyId, KeyTestResult } from '../types/settings.ts';
import type { Cue, Line } from '../types/timeline.ts';
import { SALIENT, describeChunk } from '../director/chunk.ts';
import { situation, waitOf, runningAt, momentsLog } from '../director/situation.ts';
import { prefix, tail, IDLE_TASK, STILL_TASK, LIVE_SHARE, personaMeta, roomSeen, ROOM_INFO } from '../director/prompt.ts';
import { EDITOR_SYSTEM, EDITOR_TASK, PLANNER_SYSTEM } from '../director/prompt-text.ts';
import { guardShapes, targetOf } from '../director/shapes.ts';
import { screenNote } from '../director/screen-note.ts';
import { parseSetup, watchSetups, setupReading, tallies, tallyReading, movedTallies, stretchReading, implicitSetup, SETUPS_MAX } from '../director/material.ts';
import { prepareVoiceText } from '../director/voice-text.ts';
import { parseJSON, validateBeats, applyPatch, newState, lineBudget, rememberLine } from '../director/direct.ts';
import { guardRepeats, guardExamples, exampleLines } from '../director/repeats.ts';
import { createTimeline, type LiveTimeline } from '../director/compile.ts';
import { summariseText, messageText, fallbackFor, isMessage, type SummaryCache } from '../director/summarise.ts';
import { recap, previously, summariseHistory, LONG_HISTORY, PAIR_CATCHUP } from '../director/attach.ts';
import { describeRoom, ROOM_NAME, ROOM_WINDOW_MS, type RoomEvent } from '../director/room.ts';
import { settledCount, freshEvents } from '../readers/index.ts';
import { personaId, DEFAULT_PERSONA } from '../shared/persona-id.ts';
import { pickPhrase, phraseLineWithTwin, catalogue, closestPhrase, isFillerPhrase, momentsOf, categoriesFor, momentsFor, needsFor, reactiveEvents, isTestCommand } from '../shared/phrases.ts';
import { ScreenQueue, type QueueCue } from '../shared/screen-queue.ts';
import type { Discovery, Entry } from './discovery.ts';
import type { Store, EpisodeWriter, Episode } from './store.ts';
import { loadPhrases } from './phrases.ts';
import { voiceId, voiceSpec, liveModel, performsCues, estimateCredits, clipId, DEFAULT_STABILITY, VOICES, personaVoice, type ClipMeta } from './providers/voice.ts';
import type { VoiceModels } from './voice-models.ts';

/** What the screen showed lately, as text (a setup must name something in it). */
function seenText(hist: Event[]): string {
  return hist.slice(-80).map(e => e.kind === 'tool_call' ? `${e.title} ${e.desc ?? ''} ${e.diff?.path ?? ''}` : e.kind === 'user_msg' || e.kind === 'agent_final' ? `${e.summary ?? ''} ${e.text.slice(0, 300)}` : e.kind === 'tool_result' ? (e.excerpt ?? '').slice(0, 200) : '').join('\n');
}
/** A live written line plays up to about this long (seconds), a BIG moment's longer: the next message would land over it. */
export const LIVE_LINE_MAX_S = 6.5;
/** The editor's verdict as a decision: annoying never plays; flat plays only for a BIG line or after two and a half
 *  quiet minutes; smile, or no verdict, plays. (Letting flat lines play wherever the moment mattered, or after a
 *  quiet minute, costs originality and adds no engagement.) */
export function editorKeeps(verdict: string, { big = false, quiet = Infinity }: { big?: boolean; quiet?: number }): boolean {
  return verdict === 'annoying' ? false : verdict === 'flat' ? big || quiet >= 150 : true;
}
/** The same room event from several viewers (each plays the scene) within this counts once. */
export const ROOM_SAME_MS = 3000;
/** The recap card while the catch-up summary is on its way. */
export const CATCHING_UP = 'Catching up…';
/** At most this many room events a minute per follow. */
export const ROOM_PER_MINUTE = 20;

export type ViewerState = 'visible' | 'hidden' | 'asking';

/** What a follow takes from Settings when it starts. */
export interface FollowSettings {
  boss: BossPronoun;
  caps: Pick<Caps, 'narratorUsd' | 'voiceCredits'>;
  narrator: Settings['narrator'];
  voice: Settings['voice'];
  /** Improv on: the narrator may write new lines; off: Repertoire only. */
  speech?: SpeechSource;
  /** The viewer's own ElevenLabs voices: one may speak at Improv only (every line written and voiced live). */
  customVoices?: CustomVoice[];
  /** The model chosen for Improv ('' or none: the default). */
  improvModel?: string;
}

export interface HubConfig {
  discovery: Discovery;
  store: Store | null;
  /** Where live clips are kept (<data>/clips: <id>.mp3 and <id>.json, what it says), so replays keep their voice; null: memory only. */
  clipDir?: string | null;
  /**
   * The narrator for a follow's pick (provider and models, from Settings at its start), or for the
   * settings in force; and the voice. Getters: keys can change while running.
   */
  narrator: (pick?: Settings['narrator']) => Narrator | null;
  voice: () => VoiceProvider | null;
  /** A key's live check (no speech): run as a follow starts, the answer kept 10 min (a failure 1 min). */
  keyCheck?: (id: KeyId) => Promise<KeyTestResult>;
  /**
   * May this session's content go to this narrator (src/server/consent.ts)? Without it, nothing is
   * ever sent: the default is no.
   */
  consent?: (sessionId: string, narrator: Narrator | null) => boolean;
  redact: Redact;
  /** The per-run totals, and the per-session defaults when there are no settings. */
  caps: Caps;
  /** Read once per follow, at its start. Without it: caps and boss from here, no voice unless asked. */
  followSettings?: () => FollowSettings;
  beatTimeoutMs?: number;
  /** A quiet gap that closes a chunk. */
  gapMs?: number;
  /** Chat summaries: past this the first-sentence fallback shows instead. */
  summaryMs?: number;
  summaryModel?: string | null;
  /** The idle mutter: after this much quiet while the agent waits, at most once per idleEveryMs. */
  idleAfterMs?: number;
  idleEveryMs?: number;
  /** Routine work (writes, reads, commands that worked) waits this long for more before the narrator is asked. */
  routineHoldMs?: number;
  /** A boss message waits this long for a next one (a burst of notes is one moment, one reaction). */
  bossHoldMs?: number;
  /** Quiet while the agent works (a long run, the agent thinking): after this, one "still" call (then 2×, 4×). */
  stillAfterMs?: number;
  /** The agent's turn goes on with nothing running and nothing new: after this, a "thinking…" strip on the laptop (once per quiet). */
  thinkAfterMs?: number;
  /** Routine work (writes, reads, commands that worked) within this of the dev's last line is not offered to the
   *  narrator: it rides along with the next call (pace and cost: about two lines a minute at most in busy work). */
  routineQuietMs?: number;
  /** The editor: each written line is heard once more, as the viewer would hear it, before it plays (a flat one waits
   *  for a better moment, an annoying one never plays). Off: every line the narrator writes plays. */
  editor?: boolean;
  /** The editor's model, when not the narrator's own (e.g. a stronger one judging a cheaper writer). */
  editorModel?: string;
  /** Experimental, off by default (POV_EDITOR_REWRITE): a flat line gets one rewrite with the editor's reason. */
  editorRewrite?: boolean;
  /** Experimental, off by default (POV_PLANNER): a planner call now and then sets one or two running bits with a
   *  planned build-up and payoff. */
  planner?: boolean;
  pollMs?: number;
  /** The same room event within this counts once (several viewers each play the scene). */
  roomSameMs?: number;
  tz?: string;
  defaultPersona?: string;
  boss?: BossPronoun;
  /** For tests: this model for every live line, whatever a voice or Settings say ('' or none: as they say). */
  voiceModel?: string;
  voiceStability?: number;
  /** The models this server knows of (the catalogue, and the account's list once read): a chosen model must be one. */
  voiceModels?: VoiceModels;
  log?: (...a: unknown[]) => void;
  /**
   * For testing (POV_IMPROV_DRYRUN=1): Improv without an ElevenLabs key. Written lines are prepared
   * exactly as for the voice (the voice model's text prep) but no voice call is made: they play as captions.
   */
  improvDryRun?: boolean;
  /** Every pause, resume and stop of a follower (the cost-safety proof reads these). */
  onState?: (s: { follow: string; session: string; at: number; event: 'started' | 'paused' | 'resumed' | 'stopped'; why?: string }) => void;
}

interface Spend { usd: number; credits: number }

export class Viewer {
  /** Whether this viewer hears the voice (its sound on and the level at "+ Voice"); unknown counts as yes. */
  voice: boolean | undefined = undefined;
  fid = randomBytes(4).toString('hex');
  state: ViewerState = 'visible';
  /** The room this viewer's page shows and its light (its heartbeat says): live lines may mention them. */
  room: { scene: string; tod: string } | null = null;
  lastBeat = Date.now();
  follower: Follower;
  send: Send;
  /** Ends this viewer's stream (the server owns the response). */
  close: (reason: StopReason) => void;
  constructor(follower: Follower, send: Send, close: (reason: StopReason) => void) { this.follower = follower; this.send = send; this.close = close; }
}

/** An hour (0–23) → morning, afternoon, evening or night. */
export const timeOfDayAt = (h: number): string => h >= 5 && h < 12 ? 'morning' : h >= 12 && h < 17 ? 'afternoon' : h >= 17 && h < 22 ? 'evening' : 'night';

/** The gap before the next idle call in one wait: 45 s, then about a minute, then 90 s (the narrator may stay silent;
 *  a long wait still gets a chance every minute and a half). */
export const idleGap = (everyMs: number, inWait: number): number => everyMs * Math.min(2, 1 + 0.5 * Math.max(0, inWait));

/** Every follower and viewer of this server run, the run's spend, and the heartbeat backstop. */
export class Hub {
  cfg: Required<Omit<HubConfig, 'onState' | 'summaryModel' | 'boss' | 'followSettings' | 'keyCheck' | 'improvDryRun' | 'voiceModels'>> & Pick<HubConfig, 'onState' | 'summaryModel' | 'boss' | 'followSettings' | 'keyCheck' | 'improvDryRun' | 'voiceModels'>;
  followers = new Map<string, Follower>();
  viewers = new Map<string, Viewer>();
  bySession = new Map<string, Spend>(); // per session, across followers of this run
  total: Spend = { usd: 0, credits: 0 };
  /** Live voice clips by content id (clipId): the audio and exactly what it says; kept 10 min after last use. */
  clips = new Map<string, ClipMeta & { buf: Buffer; at: number }>();
  attachCache = new Map<string, { summary: string; lines: string[] | null; n: number; at: number }>();
  private keyChecks = new Map<KeyId, { at: number; ok: boolean | null; r: Promise<KeyTestResult> }>();
  /** A key's live check, shared by every follow for a while: 10 min when it worked, 1 min when it didn't. */
  checkKey(id: KeyId): Promise<KeyTestResult> | null {
    if (!this.cfg.keyCheck) return null;
    const c = this.keyChecks.get(id), now = Date.now();
    if (c && (c.ok === null || now - c.at < (c.ok ? 600000 : 60000))) return c.r;
    const e = { at: now, ok: null as boolean | null, r: this.cfg.keyCheck(id).catch((x): KeyTestResult => ({ ok: false, error: (x as Error).message || 'The check failed.' })) };
    void e.r.then(x => { e.ok = x.ok; });
    this.keyChecks.set(id, e);
    return e.r;
  }
  /** A key was saved or removed: its next follow checks it afresh. */
  forgetKeyCheck(id: KeyId): void { this.keyChecks.delete(id); }
  private timer: NodeJS.Timeout;
  constructor(cfg: HubConfig) {
    this.cfg = { beatTimeoutMs: 60000, gapMs: 1200, summaryMs: 1500, idleAfterMs: 25000, idleEveryMs: 45000, routineHoldMs: 6000, bossHoldMs: 4000, stillAfterMs: 30000, thinkAfterMs: 12000, routineQuietMs: 30000, editor: true, pollMs: 1000, roomSameMs: ROOM_SAME_MS, tz: Intl.DateTimeFormat().resolvedOptions().timeZone, defaultPersona: DEFAULT_PERSONA, voiceModel: '', voiceStability: DEFAULT_STABILITY, log: () => {}, consent: () => false, ...cfg } as Hub['cfg'];
    // the server backstop: a viewer with no beat for beatTimeoutMs is gone, whatever the proxies did with its tab
    this.timer = setInterval(() => this.sweep(), Math.min(5000, Math.max(50, Math.floor(this.cfg.beatTimeoutMs / 4))));
    this.timer.unref();
  }
  spend(session: string): Spend { let s = this.bySession.get(session); if (!s) this.bySession.set(session, s = { usd: 0, credits: 0 }); return s; }
  /** A viewer joins a session: its follower is created on the first viewer and shared after that. */
  join(entry: Entry, { persona, voice, watch, send, close }: { persona?: string; voice?: string; /** The page's id for this watch (its reconnects go on with the same view). */ watch?: string; send: Send; close: (r: StopReason) => void }): Viewer {
    let f = this.followers.get(entry.id);
    const first = !f;
    if (!f) {
      const settings = this.cfg.followSettings?.();
      const p = persona || this.cfg.defaultPersona;
      // the voice: off in Settings → none; else the one asked for, the persona's pick, or its own
      const v = settings ? (settings.voice.on ? voice || settings.voice.byPersona[p] || 'auto' : 'none') : voice || 'none';
      f = new Follower(this, entry, { persona: p, voice: v, settings });
      this.followers.set(entry.id, f);
    }
    const v = new Viewer(f, send, close);
    this.viewers.set(v.fid, v);
    if (watch) f.joinWatch(watch);
    f.add(v, first);
    return v;
  }
  beat(fid: string, state: string, voice?: boolean, room?: { scene: string; tod: string } | null): boolean {
    const v = this.viewers.get(fid);
    if (!v) return false;
    v.lastBeat = Date.now();
    if (voice !== undefined) v.voice = voice;
    if (room !== undefined) v.room = room && ROOM_INFO[room.scene] && /^(dawn|day|evening|night)$/.test(room.tod) ? room : null;
    if (state === 'gone') { this.leave(fid, 'gone'); return true; }
    v.state = state === 'visible' || state === 'asking' ? state : 'hidden';
    v.follower.update();
    return true;
  }
  leave(fid: string, reason: StopReason): void {
    const v = this.viewers.get(fid);
    if (!v) return;
    this.viewers.delete(fid);
    v.close(reason);
    v.follower.remove(v, reason);
  }
  sweep(): void {
    const now = Date.now();
    for (const [fid, v] of this.viewers) if (now - v.lastBeat > this.cfg.beatTimeoutMs) { this.cfg.log(`viewer ${fid}: no heartbeat for ${Math.round((now - v.lastBeat) / 1000)} s`); this.leave(fid, 'no-heartbeat'); }
    for (const [k, c] of this.clips) if (now - c.at > 600e3) this.clips.delete(k);
  }
  /** A clip by its content id: from memory, else from the clip folder (a replay, a later visit). */
  clip(id: string): (ClipMeta & { buf: Buffer }) | null {
    const m = this.clips.get(id);
    if (m || !this.cfg.clipDir || !/^[0-9a-f]{32}$/.test(id)) return m ?? null;
    try {
      const meta = JSON.parse(readFileSync(join(this.cfg.clipDir, `${id}.json`), 'utf8')) as ClipMeta;
      return { ...meta, buf: readFileSync(join(this.cfg.clipDir, `${id}.mp3`)) };
    } catch { return null; }
  }
  /** Keep a new clip: in memory for now, and on disk for replays (never fails the line if the disk does). */
  keepClip(id: string, c: ClipMeta & { buf: Buffer }): void {
    this.clips.set(id, { ...c, at: Date.now() });
    if (!this.cfg.clipDir) return;
    try {
      mkdirSync(this.cfg.clipDir, { recursive: true });
      const { buf, ...meta } = c;
      writeFileSync(join(this.cfg.clipDir, `${id}.mp3`), buf);
      writeFileSync(join(this.cfg.clipDir, `${id}.json`), JSON.stringify(meta));
    } catch (e) { this.cfg.log('clip not kept on disk:', (e as Error).message); }
  }
  /** A room event from a viewer's scene (a knock, someone passing): the narrator sees it in its next prompt. */
  room(fid: string, name: unknown, t?: unknown): 'ok' | 'same' | 'unknown' | 'bad' | 'limited' {
    const v = this.viewers.get(fid);
    if (!v) return 'unknown';
    const n = typeof name === 'string' ? name.trim().toLowerCase() : '';
    if (!ROOM_NAME.test(n) || (t != null && (typeof t !== 'number' || !Number.isFinite(t) || t < 0))) return 'bad';
    return v.follower.room(n, t as number | undefined);
  }
  /** A viewer switches the personality and/or voice of what it watches: from the next line on (shared by its viewers). */
  retarget(fid: string, { persona, voice }: { persona?: string; voice?: string }): boolean {
    const v = this.viewers.get(fid);
    if (!v) return false;
    const settings = this.cfg.followSettings?.();
    // the voice follows Settings as at the start: off there → none
    const vo = voice === undefined ? undefined : settings && !settings.voice.on ? 'none' : voice;
    v.follower.retarget({ persona, voice: vo });
    return true;
  }
  /** Consent was just recorded for this session: its follower (if any) may start calling. */
  consented(sessionId: string): void { this.followers.get(sessionId)?.consentGiven(); }
  close(): void { clearInterval(this.timer); for (const fid of [...this.viewers.keys()]) this.leave(fid, 'shutdown'); }
}

const withTimeout = <T>(p: Promise<T>, ms: number): Promise<T> => Promise.race([p, new Promise<T>((_, no) => setTimeout(() => no(Object.assign(new Error(`timeout after ${ms} ms`), { status: 408 })), ms).unref())]);
type Job = { idle: true; seconds: number } | { still: true; seconds: number; idle?: false } | { idle?: false; still?: false; c: Chunk };

export class Follower {
  id = randomBytes(4).toString('hex'); // names this follow in the ledger's tags (live-<id>-…)
  hub: Hub;
  entry: Entry;
  persona: string;
  voice: string;
  voiceId: string | null;
  speechRate: number;
  boss: BossPronoun | undefined;
  /** This follow's caps: the per-run totals, and the per-session ones from Settings at its start. */
  caps: Caps;
  /** The narrator provider and models from Settings at its start. */
  private pick: Settings['narrator'] | undefined;
  viewers = new Set<Viewer>();
  stopped = false;
  paused = false;
  /** Consent recorded for this session and narrator: until then nothing leaves the machine. */
  consent = false;
  /** The catch-up summary, held until consent. */
  private catchUp: (() => void) | null = null;
  private source: Reader;
  private sys: string;
  private timeline!: LiveTimeline;
  private state: DirectorState;
  private sent = new Set<string>();
  private summaries: SummaryCache = new Map(); // in memory only: session text never hits the disk here
  private pendingSummaries = new Map<number, Promise<void>>();
  private msgChain: Promise<unknown> = Promise.resolve();
  private pending: NEvent[] = [];
  private queue: Job[] = [];
  private busy = false;
  private ci = 0;
  private t0 = Date.now();
  private sentCues = 0; private sentLines = 0;
  // what went out: every cue and line once. A line waiting for its clip (and its say cue) is held back
  // until the clip is ready or has failed; screen cues never wait for it.
  private out = { cues: new WeakSet<Cue>(), lines: new WeakSet<Line>(), cueFrom: 0, lineFrom: 0 };
  private held = new Set<string>();
  private lastActivity = Date.now(); private lastIdle = 0;
  /** This wait so far: how many mutters, and the lines the dev said in it (both start again with any activity). */
  private idleInWait = 0; private waitSaid: string[] = [];
  private waiting = false; private gone = false;
  /** Where this follow stands (the page's stage line); a late viewer gets it on joining. */
  private stageNow: StageMsg | null = null;
  private recapMsg: RecapMsg | null = null;
  private rec: EpisodeWriter | null = null;
  /** This episode's own spend (the store keeps it per episode). */
  private epSpend: Spend = { usd: 0, credits: 0 };
  private timerPoll?: NodeJS.Timeout; private gapTimer?: NodeJS.Timeout; private debounce?: NodeJS.Timeout;
  private watcher?: FSWatcher;
  private narratorOff: 'key' | 'credit' | 'no-key' | null = null;
  private voiceOff: 'cap' | 'key' | null = null;
  /** A library voice was refused and its premade fallback took over. */
  private fellBack = false;
  private coolUntil = 0;
  private lastStatus: { text: string; at: number } | null = null;
  private saidOnce = new Set<string>();
  /** Improv: written lines allowed (voiced live); off: Repertoire only. */
  private improv = false;
  /** The speech source (four steps); improv = any step but 'repertoire'. */
  private speech: SpeechSource = 'repertoire';
  /** The model chosen for Improv in Settings ('' for the default), read at the start. */
  private improvModel = '';
  private roomLog: RoomEvent[] = [];
  /** Where this watch started on the session's clock (the end of the history at the join): the watch's own time. */
  private from = 0;
  /** Lines that played in this follow, and how many of them were written live (the speech step's measured share). */
  private spoken = 0; private written = 0;
  /** Routine work held back for one call: since when; quiet-at-work calls in this quiet stretch. */
  private pendingSince = 0; private stillInQuiet = 0; private thinkShown = false; private lastLineWall = 0; private heldRoutine: ChunkEvent[] = []; private plannedAt = 0; private planning = false;
  /** Lines the editor heard as a smile (the long-stretch clock restarts on them), and setups waiting for their line to play. */
  private smiles = new Set<string>(); private pendingSetups = new Map<string, { raw: Record<string, unknown> | null; n: number; seen: string }>();
  /** What each line about to play is aimed at (by the event it reacts to), kept when it plays. */
  private pendingTargets = new Map<string, string>();
  /** Test commands seen (their results are never routine). */
  private testCalls = new Set<string>();
  /** The pages watching (their watch ids): the view goes on for any of them coming back. */
  private watches: string[] = [];
  joinWatch(w: string): void { if (this.watches.includes(w)) return; this.watches.push(w); this.rec?.watch(w); }

  constructor(hub: Hub, entry: Entry, { persona, voice, settings }: { persona: string; voice: string; settings?: FollowSettings }) {
    this.hub = hub; this.entry = entry; this.persona = persona; this.voice = voice;
    this.boss = settings?.boss ?? hub.cfg.boss;
    this.caps = { ...hub.cfg.caps, ...settings?.caps };
    this.pick = settings?.narrator;
    this.source = hub.cfg.discovery.reader(entry, { redact: hub.cfg.redact, onError: (m) => hub.cfg.log('skip line:', m) });
    // Improv off (the default): Repertoire, the prepared lines only; on: the narrator may write new lines, voiced live
    // (new lines are voiced live: without an ElevenLabs key, or with the voice off, it stays Repertoire)
    this.speech = settings?.speech && (hub.cfg.improvDryRun || (hub.cfg.voice() && voice !== 'none')) ? settings.speech : 'repertoire'; this.improv = this.speech !== 'repertoire';
    this.state = newState({ fatigue: 0.5 });
    this.custom = settings?.customVoices ?? [];
    this.improvModel = settings?.improvModel ?? '';
    this.voiceId = this.resolveVoice(voice, persona);
    this.sys = this.brief(persona);
    this.speechRate = Number(personaMeta(persona).speechRate) || 1;
    this.consent = this.checkConsent();
  }
  /** The personality and/or voice change: the narrator's character and the voice from the next line; what happened
   *  so far (the state, the mood, what was said) carries on. The viewers hear of it like a new hello for the same follow. */
  retarget({ persona, voice }: { persona?: string; voice?: string }): void {
    const p = persona ? personaId(persona) : this.persona, v = voice ?? this.voice;
    if (p === this.persona && v === this.voice) return;
    if (p !== this.persona) { this.persona = p; this.speechRate = Number(personaMeta(p).speechRate) || 1; }
    this.voice = v; this.voiceId = this.resolveVoice(v, p); this.sys = this.brief(p); this.examples = undefined;
    this.log('switched to', p, v);
    // into the episode at this moment: the page says so as the next line plays, live and in a replay or a clip
    if (this.timeline) { this.timeline.cues.push({ t: +(this.now() + 0.05).toFixed(2), type: 'switch', persona: p, voice: v } as Cue); this.flush(); }
    for (const x of this.viewers) this.add(x, false, true);
  }
  private custom: CustomVoice[] = [];
  /** A voice name ('auto', a catalogue voice, 'none') or one of the viewer's own ('custom:<id>'). One of
   *  their own speaks only at 'Improv only', where every line is written and voiced live (one voice the whole
   *  episode); otherwise the personality's own voice speaks. */
  private resolveVoice(v: string, persona: string): string | null {
    const own = /^custom:([A-Za-z0-9]{8,40})$/.exec(v)?.[1];
    if (!own) return voiceId(v, persona);
    return this.speech === 'improv' && this.custom.some(c => c.id === own) ? own : voiceId('auto', persona);
  }
  /** A reviewed line spoken in one of the viewer's own voices: its bundled recordings go (they are another
   *  voice); a line with a clean twin says the clean words (viewers may have swearing off). */
  private unbundle(l: Line): void { if (l.clean) l.text = l.clean.text; delete l.audio; delete l.parts; delete l.clean; }
  /** One of the viewer's own voices speaks (no bundled recording is in it). */
  private get ownVoice(): boolean { return !!this.voiceId && !Object.values(VOICES).some(x => x.id === this.voiceId); }
  /** As a follow starts (or consent is given): a free check that the keys it will use are accepted (cached
   *  across follows; no tokens, no speech). A refused key says so in plain words now, not at the first line. */
  private async preflight(): Promise<void> {
    if (!this.consent) return; // nothing goes to a provider before the viewer agrees (consent runs it then)
    const n = this.narrator(), choice = (n as (Narrator & { choice?: KeyId }) | null)?.choice;
    const nar = choice ? this.hub.checkKey(choice) : null;
    const voi = this.voiceId && this.speech !== 'repertoire' && this.cfg.voice() ? this.hub.checkKey('elevenlabs') : null;
    // a chosen model the catalogue doesn't know may be one of the account's: its list is read once (no speech)
    const vm = this.cfg.voiceModels, look = voi && this.improvModel && vm && !vm.known(this.improvModel) ? vm.list() : null;
    const cues = performsCues(this.voiceModel());
    const [a, b] = await Promise.all([nar, voi, look]);
    if (this.stopped) return;
    if (look && performsCues(this.voiceModel()) !== cues) this.sys = this.brief(this.persona); // the narrator's rule about cues follows the model
    if (a && !a.ok) { this.narratorOff = a.status === 402 ? 'credit' : 'key'; this.status(`The narrator's key didn't work: ${a.error || 'no answer'} Check it in Settings → Narrator & voice. The screen keeps going.`, 'narrator-off'); }
    if (b && !b.ok) { this.voiceOff = 'key'; this.status(`No new voice lines: the ElevenLabs key didn't work: ${b.error || 'no answer'} Check it in Settings → Narrator & voice. Prepared lines are still spoken.`, 'narrator-off'); }
  }
  /** The live voice's model: a voice's own need, else the model chosen for Improv (when known), else the default
   *  (voice.ts liveModel); the Hub's voiceModel (tests) overrides all. Whether it performs [cues] follows from it (the catalogue). */
  private voiceModel(voice: string = this.voiceId ?? voiceId('auto', this.persona) ?? ''): string {
    if (this.cfg.voiceModel) return this.cfg.voiceModel;
    const vm = this.cfg.voiceModels;
    return liveModel(voice, this.improvModel, vm ? (id) => vm.known(id) : undefined);
  }
  private brief(persona: string): string { return prefix(persona, { boss: this.boss, mode: this.improv ? 'improv' : 'repertoire', mix: this.speech, tags: performsCues(this.voiceModel()), live: true }); }
  private checkConsent(): boolean { try { return !!this.cfg.consent(this.entry.id, this.narrator()); } catch { return false; } }
  private get cfg() { return this.hub.cfg; }
  /** The narrator this follow picked, while its key is set. */
  private narrator(): Narrator | null { return this.cfg.narrator(this.pick); }
  private log(...a: unknown[]) { this.cfg.log(`follow ${this.id}`, ...a); }
  now(): number { return (Date.now() - this.t0) / 1000; }
  /** The timeline's now as the page reads it (cues and pings carry it: the page's clock keeps level with it). */
  stamp(): number { return +this.now().toFixed(2); }
  /** True while a paid call may start: consent given for the narrator in force now, someone watches, not stopped.
   *  The narrator can change under a follow (a key added, replaced, or refused when checked, a provider picked in
   *  Settings): one the viewer didn't agree to gets nothing. */
  private allowed = (): boolean => this.consent && !this.stopped && !this.paused && this.checkConsent();
  private emit<E extends ServerEventName>(event: E, data: ServerEvents[E]) { for (const v of this.viewers) v.send(event, data); }

  // ---- viewers ----
  add(v: Viewer, first: boolean, again = false): void {
    if (!again) this.viewers.add(v);
    const n = this.narrator();
    v.send('hello', {
      fid: v.fid, follow: this.id, session: this.cfg.discovery.pub(this.entry), persona: this.persona, voice: this.voice, voiceKey: Object.entries(VOICES).find(([, v]) => v.id === this.voiceId)?.[0] ?? null, voiced: !!this.voiceId,
      speechRate: this.speechRate, narrator: n ? { provider: n.provider, model: n.model } : null, caps: this.caps, at: first ? 0 : +this.now().toFixed(2),
      serverTime: Date.now(), beatTimeoutMs: this.cfg.beatTimeoutMs, saving: !!this.cfg.store, consent: this.consent,
    });
    if (first) { this.start(); return; }
    // a late viewer: where things stand, then the timeline so far (the page starts at hello.at)
    if (this.recapMsg) v.send('recap', this.recapMsg);
    if (this.stageNow) v.send('stage', this.stageNow);
    v.send('cues', { cues: this.timeline.cues.filter(c => this.out.cues.has(c)).sort((a, b) => a.t - b.t), lines: this.timeline.lines.filter(l => this.out.lines.has(l)), now: this.stamp() });
    this.update();
  }
  remove(v: Viewer, reason: StopReason): void {
    this.viewers.delete(v);
    if (!this.viewers.size) this.stop(reason);
    else this.update();
  }
  /** Narrate while at least one viewer is visible; pause when none is. */
  update(): void {
    if (this.stopped) return;
    const paused = ![...this.viewers].some(v => v.state === 'visible');
    if (paused === this.paused) return;
    this.paused = paused;
    const why = paused ? [...new Set([...this.viewers].map(v => v.state))].join('+') : undefined;
    this.log(paused ? `paused (${why})` : 'resumed');
    this.cfg.onState?.({ follow: this.id, session: this.entry.id, at: Date.now(), event: paused ? 'paused' : 'resumed', why });
  }

  // ---- life cycle ----
  start(): void {
    this.cfg.onState?.({ follow: this.id, session: this.entry.id, at: Date.now(), event: 'started' });
    this.preflight().catch((e) => this.log('key check error:', (e as Error).message)); // never an unhandled rejection
    let first: { events: Event[]; startedAt: string | null } = { events: [], startedAt: null };
    try { first = this.source.read(); } catch (e) { this.gone = true; this.status("The session file can't be read right now. The room stays; new moves show when it comes back.", 'gone'); this.log('read failed:', (e as Error).message); }
    // history builds state only: shown as a quick recap, not replayed
    const hist = first.events.slice(0, settledCount(first.events));
    this.from = hist.at(-1)?.t ?? 0;
    this.setStage('reading', hist.length);
    // a prepared line plays once in a watch (a recording heard twice is a repeat the viewer notices)
    this.timeline = createTimeline([], { phrase: (id) => this.phraseLine(id), improv: this.improv, moments: momentsFor(this.lib), needs: needsFor(this.lib), reactive: reactiveEvents(this.lib), maxUses: 1, maxLineS: LIVE_LINE_MAX_S, filler: (id) => { const p = this.lib.phrases.find(x => x.id === id); return !!p && isFillerPhrase(p); } });
    this.state.maxUses = 1;
    this.timeline.addEvents(hist); for (const e of hist) this.sent.add(e.key);
    // attach: where things stand (no model call), then one cheap summary call for a long history
    const r = recap(hist);
    this.state.ask = r.ask; this.state.summary = r.story; this.waiting = r.waiting;
    // watched before: "Previously on…" covers what happened since the last episode ended (the events not saved yet)
    let last: Episode | null = null, unseen: Event[] | null = null;
    try { last = this.cfg.store?.lastEpisode(this.entry.id) ?? null; if (last) { const keys = this.cfg.store!.eventKeys(this.entry.id); unseen = hist.filter(e => !keys.has(e.key)); } }
    catch (e) { this.log('store:', (e as Error).message); }
    const back = last && unseen ? { since: last.ended, events: unseen } : null;
    const prev = back ? previously(back.events, back.since) : null;
    const counted: RecapMsg = { text: prev ? prev.line : r.line, lines: prev ? prev.lines : r.lines, midTurn: r.midTurn, waiting: r.waiting, events: hist.length, ...(back ? { previously: { since: back.since, newEvents: back.events.length, source: 'local' as const } } : {}) };
    this.recapMsg = counted;
    // a paired session catches up over more of its history, even a shorter one: the user asked to join it mid-way;
    // a session watched before catches up over what it missed only
    const paired = !!this.entry.paired && hist.length >= PAIR_CATCHUP.minEvents;
    const missed = !!back && back.events.length >= PAIR_CATCHUP.minEvents;
    const cached = this.hub.attachCache.get(this.entry.id);
    if (!back && (hist.length > LONG_HISTORY || paired) && cached && Date.now() - cached.at < 3600e3 && hist.length - cached.n < 40) {
      this.state.summary = cached.summary;
      if (cached.lines) this.recapMsg = { ...counted, text: cached.lines.join(' '), lines: cached.lines };
    }
    else if (back ? missed : hist.length > LONG_HISTORY || paired) {
      // one cheap call, and only after consent (held until then)
      const events = back ? back.events : hist, wide = paired || !!back;
      const tag = back ? 'previously' : paired ? 'catchup' : 'attach';
      // while the call runs the card says "Catching up…"; the counted recap only if the call fails or has no lines
      const fallback = () => { if (!this.stopped && this.recapMsg?.pending) { this.recapMsg = counted; this.emit('recap', counted); } };
      this.catchUp = () => {
        if (!this.canSpend()) return fallback();
        const n = this.narrator()!;
        this.catchingUp = true; this.setStage('catching-up', events.length);
        summariseHistory(events, { narrator: n, model: this.summaryModel(n), tag: `live-${this.id}-${tag}`, follow: this.id, allowed: this.allowed, ...(wide ? { last: PAIR_CATCHUP.events, maxChars: PAIR_CATCHUP.maxChars } : {}) })
          .then(x => {
            this.charge(x.cost);
            // the viewer's catch-up from the summary (when its lines kept to the limit), in place of the counted one
            if (!back) {
              this.state.summary = x.summary; this.hub.attachCache.set(this.entry.id, { summary: x.summary, lines: x.lines, n: hist.length, at: Date.now() });
              if (this.stopped || !this.recapMsg) return;
              if (!x.lines) return fallback();
              this.recapMsg = { ...counted, text: x.lines.join(' '), lines: x.lines };
              this.emit('recap', this.recapMsg); return;
            }
            this.state.summary = `${r.story} Since the last watch: ${x.summary}`;
            if (this.stopped || !this.recapMsg) return;
            if (!x.lines) return fallback();
            this.recapMsg = { ...counted, text: `Previously on… ${x.lines.join(' ')}`, lines: x.lines, previously: { ...counted.previously!, source: 'summary' } };
            this.emit('recap', this.recapMsg);
          })
          .catch(e => { this.log('catch-up summary skipped:', (e as Error).message); fallback(); }) // the deterministic story stays
          // the catch-up is over: live or waiting now, from where the agent is (settleStage held it back meanwhile)
          .finally(() => { if (!this.catchingUp) return; this.catchingUp = false; this.stageWant = null; this.settleStage(); });
      };
      if (this.consent && this.canSpend()) this.recapMsg = { ...counted, text: CATCHING_UP, lines: [CATCHING_UP], pending: true };
    }
    this.emit('recap', this.recapMsg);
    if (this.consent) this.runCatchUp();
    // save: the session, its history (already redacted), then everything as it streams (one writer per session)
    try {
      this.rec = this.cfg.store?.begin({ watch: this.watches[0] ?? null, id: this.entry.id, harness: this.entry.harness, title: this.entry.title, started: first.startedAt, persona: this.persona, voice: this.voice, model: this.narrator()?.model ?? null }) ?? null;
      this.rec?.events(hist);
      for (const w of this.watches.slice(1)) this.rec?.watch(w);
    } catch (e) { this.log('store:', (e as Error).message); this.rec = null; }
    this.timeline.hook(); this.flush();
    this.showCurrent(hist);
    this.settleStage();
    // react to writes at once (fs.watch), with a slow poll as the safety net
    this.timerPoll = setInterval(() => this.poll(), this.cfg.pollMs);
    try { this.watcher = watch(this.source.watchPath, () => { clearTimeout(this.debounce); this.debounce = setTimeout(() => this.poll(), 60); }); } catch { /* poll only */ }
    this.log(`${this.entry.harness}: ${hist.length} history events`);
  }
  private runCatchUp(): void { const c = this.catchUp; this.catchUp = null; c?.(); }
  /** Consent recorded while following: the narrator (and the held catch-up) may start now. */
  consentGiven(): void {
    if (this.stopped || this.consent || !this.checkConsent()) return;
    this.consent = true;
    this.log('consent given: the narrator may start');
    this.preflight().catch((e) => this.log('key check error:', (e as Error).message)); // never an unhandled rejection
    this.emit('consent', { consent: true });
    this.runCatchUp();
  }
  /** Nothing new starts after this (a call already in flight finishes and is logged). */
  stop(why: StopReason | string = 'stopped'): void {
    if (this.stopped) return;
    this.stopped = true; this.queue.length = 0; this.pending = [];
    clearInterval(this.timerPoll); clearTimeout(this.gapTimer); clearTimeout(this.debounce); this.watcher?.close(); this.source.close();
    try { this.rec?.close(this.epSpend, this.now()); } catch { /* closed */ }
    if (this.hub.followers.get(this.entry.id) === this) this.hub.followers.delete(this.entry.id);
    const s = this.hub.spend(this.entry.id);
    this.log(`stopped (${why}), session spend $${s.usd.toFixed(4)}, ${s.credits} voice credits; lines ${this.spoken}, written live ${this.written}${this.spoken ? ` (share ${(this.written / this.spoken).toFixed(2)}, step ${this.speech})` : ''}`);
    this.cfg.onState?.({ follow: this.id, session: this.entry.id, at: Date.now(), event: 'stopped', why });
  }
  private setStage(stage: Stage, events?: number, at?: number | null): void {
    if (this.stageNow?.stage === stage && events == null) return;
    this.stageNow = { stage, ...(events != null ? { events } : {}), ...(at != null ? { at: +at.toFixed(2) } : {}) };
    this.emit('stage', this.stageNow);
  }
  /** Live or waiting as last decided (the next settle compares with it), and which decision is the latest. */
  private stageWant: Stage | null = null; private stageSeq = 0;
  /** The catch-up summary is running: its own stage stands until it ends (then live or waiting). */
  private catchingUp = false;
  /**
   * Live or waiting, from what the agent is doing (not while the catch-up runs: it says so itself). The change goes out
   * with the screen it belongs to, never ahead of it: once the messages on their way to the laptop are placed (their
   * summaries), with `at`, the moment the laptop shows it. `from`: the first cue of the batch that changed it.
   */
  private settleStage(from = this.timeline.cues.length): void {
    if (this.catchingUp) return;
    const stage: Stage = this.waiting ? 'waiting' : 'live';
    if (stage === this.stageWant) return;
    this.stageWant = stage; const seq = ++this.stageSeq;
    void this.msgChain.then(() => { if (seq === this.stageSeq && !this.stopped) this.setStage(stage, undefined, this.stageAt(stage, from)); });
  }
  /**
   * When the laptop shows a change of stage (seconds on this follow's timeline), playing the cues so far as it does
   * (src/shared/screen-queue.ts): waiting once the last reply (or question) has been typed and sent; live once the first
   * screen since cue `from` comes to the front. Null: nothing to wait for.
   */
  private stageAt(stage: Stage, from: number): number | null {
    const fresh = new Set(this.timeline.cues.slice(from)), q = new ScreenQueue();
    let at: number | null = null;
    for (const c of [...this.timeline.cues].sort((a, b) => a.t - b.t)) {
      const p = q.place(c as unknown as QueueCue);
      if (!p) continue;
      if (stage === 'waiting' && (c.type === 'chat.reply' || c.type === 'chat.question')) at = p.doneT;
      if (stage === 'live' && fresh.has(c) && (at == null || p.t0 < at)) at = p.t0;
    }
    return at;
  }
  /**
   * A calm line under the scene; the same note isn't repeated within 30 s. A note about a state that stays
   * (no narrator, a limit reached, a key refused) is said once per follow: it would only come back unchanged.
   */
  status(text: string, kind: StatusKind = 'info'): void {
    if (kind === 'budget' || kind === 'narrator-off') { if (this.saidOnce.has(text)) return; this.saidOnce.add(text); }
    if (this.lastStatus?.text === text && Date.now() - this.lastStatus.at < 30000) return;
    this.lastStatus = { text, at: Date.now() };
    this.emit('status', { text, kind });
  }

  // ---- the room ----
  room(name: string, t?: number): 'ok' | 'same' | 'limited' {
    const now = Date.now();
    this.roomLog = this.roomLog.filter(e => now - e.at <= ROOM_WINDOW_MS).slice(-100);
    if (this.roomLog.some(e => e.name === name && now - e.at < this.cfg.roomSameMs)) return 'same';
    if (this.roomLog.filter(e => now - e.at < 60e3).length >= ROOM_PER_MINUTE) return 'limited';
    this.roomLog.push({ name, at: now, ...(t != null ? { t } : {}) });
    return 'ok';
  }
  /** The room as the narrator's next prompt shows it. */
  private seeRoom(): void { this.state.room = describeRoom(this.roomLog, Date.now()); }

  // ---- spending ----
  private summaryModel(n: Narrator): string | undefined { return this.cfg.summaryModel && n.provider === 'openrouter' ? this.cfg.summaryModel : undefined; }
  private charge(usd: number): void { const s = this.hub.spend(this.entry.id); s.usd += usd; this.hub.total.usd += usd; this.epSpend.usd += usd; }
  private chargeCredits(c: number): void { const s = this.hub.spend(this.entry.id); s.credits += c; this.hub.total.credits += c; this.epSpend.credits += c; }
  private underCaps(): boolean { const s = this.hub.spend(this.entry.id); return s.usd < this.caps.narratorUsd && this.hub.total.usd < this.caps.narratorUsdTotal; }
  canSpend(): boolean { return !!this.narrator() && !this.narratorOff && this.allowed() && this.underCaps(); }
  /** The narrator's limit was reached and said so (once: a notice on the change, not on every chunk). */
  private capSaid = false;
  private overBudget(): boolean {
    if (this.underCaps()) return false;
    if (!this.capSaid) { this.capSaid = true; this.status(`The narrator stops here: this ${this.hub.total.usd >= this.caps.narratorUsdTotal ? 'server run' : 'session'}'s limit is reached (Settings → Advanced). Prepared lines carry on now and then.`, 'budget'); }
    return true;
  }
  /** The narrator can't talk right now: no credit → off for this follow; a rate limit or a timeout → a short break. */
  private trouble(e: unknown): void {
    const st = (e as ProviderError)?.status;
    if (st === 402 || st === 401 || st === 403) { this.narratorOff = st === 402 ? 'credit' : 'key'; this.status('The narrator stops: no credit left, or the key was refused (Settings → Narrator & voice). The screen keeps going.', 'narrator-off'); return; }
    if (st === 429) { this.coolUntil = Date.now() + 20000; this.status('The narrator is catching its breath (too many requests). The screen keeps going.', 'narrator-break'); return; }
    if (st === 408 || st === 0 || (st != null && st >= 500)) { this.coolUntil = Date.now() + 10000; this.status("The narrator didn't answer; trying again in a few seconds. The screen keeps going.", 'narrator-break'); }
    // a reply that wasn't valid JSON: that chunk is skipped quietly
  }
  private narratorAway(): boolean {
    if (!this.allowed()) return true; // nobody is watching: the screen goes on, the narrator doesn't
    if (!this.narrator()) { this.status('No narrator (no model key set). The screen keeps going.', 'narrator-off'); return true; }
    if (this.narratorOff) return true;
    return Date.now() < this.coolUntil;
  }
  private narratorOk(): void { if (this.coolUntil) { this.coolUntil = 0; this.status('The narrator is back.', 'ok'); } }

  // ---- reading the session ----
  poll(): void {
    if (this.stopped) return;
    let res;
    try { res = this.source.read(); }
    catch (e) {
      // the file went away or can't be read: the scene stays alive, nothing new arrives
      if (!this.gone) { this.gone = true; this.status('The session file went quiet (moved or unreadable). The room stays; new moves show if it comes back.', 'gone'); this.log('read failed:', (e as Error).message); }
      return;
    }
    if (this.gone) { this.gone = false; this.status('Back on the session.', 'ok'); }
    try {
      if (res.changed) {
        // new = not sent yet (by key, not position: a late row can sort in before sent ones)
        const fresh = freshEvents(res.events, this.sent);
        if (fresh.length) {
          const base = this.timeline.byN.length;
          for (const e of fresh) this.sent.add(e.key);
          this.timeline.addEvents(fresh);
          try { this.rec?.events(fresh); } catch (e) { this.log('store:', (e as Error).message); }
          this.ingest(fresh.map((e, i) => ({ ...e, n: base + i }) as NEvent));
        }
      }
    } catch (e) { this.log('poll:', (e as Error).message); } // one bad batch never stops the follow
    // an occasional idle mutter while the agent waits
    const quiet = Date.now() - this.lastActivity;
    // the agent's turn goes on, nothing runs, nothing new: it is thinking or writing its next step; the laptop says so
    // (honest: no made-up output), once per quiet stretch; the next move on screen replaces it
    if (!this.waiting && !this.paused && !this.thinkShown && quiet > this.cfg.thinkAfterMs && this.timeline.byN.length) {
      this.thinkShown = true;
      const hist = this.history(), lastT = hist.at(-1)?.t ?? 0;
      if (!runningAt(hist, lastT + quiet / 1000)) {
        this.timeline.addChunk({ i: 'raw', t0: lastT, t1: lastT, events: [] }, [{ at: 0, screen: [{ tool: 'think', since: quiet / 1000 }] }], { startAt: this.now() + 0.1, raw: true });
        this.flush();
      }
    }
    if (this.waiting && !this.paused && quiet > this.cfg.idleAfterMs && Date.now() - this.lastIdle > idleGap(this.cfg.idleEveryMs, this.idleInWait) && !this.busy) { this.lastIdle = Date.now(); this.idleInWait++; this.enqueue({ idle: true, seconds: 40 }); }
    // quiet while the agent works (a long run, the agent thinking): a hum, a run-up or nothing, now and then
    else if (!this.waiting && this.improv && !this.paused && !this.busy && !this.pending.length && this.stillInQuiet < 3 && quiet > this.cfg.stillAfterMs * 2 ** this.stillInQuiet) { this.stillInQuiet++; this.enqueue({ still: true, seconds: quiet / 1000 }); }
  }
  // The screen never waits for the director: actions show as they happen (deterministic), the
  // director's mutter, camera and sounds land a moment later as the reaction. A command, a fetch or a
  // search shows at once as "running…" and its result replaces it; edits, reads and messages at once.
  private showNow(evs: NEvent[]): void {
    const screen: ScreenTool[] = [], reads: number[] = [];
    const byId = new Map(this.timeline.byN.filter(e => e.kind === 'tool_call').map(e => [(e as { id: string }).id, e]));
    const RUNS = new Set(['execute', 'fetch', 'search']);
    // a command, a fetch, a search or a browser action: "running…" at its call, its result when it comes
    const runs = (c: unknown): boolean => { const x = c as { toolKind?: string; browse?: unknown } | undefined; return !!x && (RUNS.has(String(x.toolKind)) || !!x.browse); };
    const resultHere = new Set(evs.filter(e => e.kind === 'tool_result').map(e => (e as { id: string }).id));
    for (const e of evs) {
      if (e.kind === 'tool_call' && e.toolKind === 'read') reads.push(e.n);
      else if (e.kind === 'tool_call' && e.toolKind === 'edit') screen.push({ tool: 'show', ev: e.n });
      else if (e.kind === 'tool_call' && e.msg) screen.push({ tool: 'colleague.msg', ev: e.n }); // a message to another agent
      else if (e.kind === 'tool_call' && runs(e)) { if (!resultHere.has(e.id)) screen.push({ tool: 'show', ev: e.n }); }
      else if (e.kind === 'tool_result' && runs(byId.get(e.id))) screen.push({ tool: 'show', ev: e.n });
      else if (e.kind === 'subagent_start') screen.push({ tool: 'colleague.task', ev: e.n });
      else if (e.kind === 'subagent_end') screen.push({ tool: 'colleague.report', ev: e.n });
      // messages: "typing…" now, the summary when it's ready (≤ summaryMs)
      else if (isMessage(e)) { screen.push({ tool: 'chat.typing', who: e.kind === 'user_msg' || e.kind === 'answer' ? 'boss' : 'me', quiet: e.kind === 'user_msg' && !!e.midTask }); this.summarise(e as NEvent & ReturnType<typeof asMsg>); }
    }
    if (reads.length) screen.unshift({ tool: 'speedread', evs: reads });
    if (!screen.length) return;
    const now = evs.filter(e => !isMessage(e)); // messages are placed by summarise(), not by this chunk's safety net
    this.raw(now.length ? now : [{ kind: 'pending_msg', key: evs[0]!.key, t: evs[0]!.t, n: evs[0]!.n }], screen);
  }
  /**
   * On attach the laptop shows where things stand at once, not a blank screen until the next move: the last
   * thing the history put on screen (a command with its result, or still running; an edit; the last message,
   * as written). The chat holds what it held: the boss's last message and the reply after it, there quietly (no
   * sound, no notification, no change of window), so the ask is on the laptop, not only in the recap. No model call.
   */
  private showCurrent(hist: Event[]): void {
    const RUNS = new Set(['execute', 'fetch', 'search']);
    const calls = new Map(hist.flatMap((e, n) => (e.kind === 'tool_call' ? [[e.id, { e, n }] as const] : [])));
    let cur: { n: number; tool: string } | null = null;
    for (let n = hist.length - 1; n >= 0 && n >= hist.length - 300 && !cur; n--) {
      const e = hist[n]!, te = this.timeline.byN[n];
      if (!te) continue;
      if (e.kind === 'tool_result') { const c = calls.get(e.id); if (c && (RUNS.has(c.e.toolKind) || c.e.browse)) cur = { n, tool: 'show' }; continue; }
      if (e.kind === 'tool_call' && (e.toolKind === 'edit' || RUNS.has(e.toolKind) || e.browse)) cur = { n, tool: 'show' };
      else if (isMessage(e)) cur = { n, tool: { user_msg: 'chat.boss', agent_final: 'chat.reply', question: 'chat.question', answer: 'chat.answer' }[(e as ReturnType<typeof asMsg>).kind] };
    }
    const boss = hist.findLastIndex(e => e.kind === 'user_msg');
    const reply = boss < 0 ? -1 : hist.findIndex((e, i) => i > boss && e.kind === 'agent_final');
    const seeds = [boss, reply].filter(n => n >= 0 && (!cur || n < cur.n) && this.timeline.byN[n]);
    const screen = [...seeds.map(n => ({ tool: 'chat.seed', ev: n })), ...(cur ? [{ tool: cur.tool, ev: cur.n }] : [])];
    if (!screen.length) return;
    for (const { ev } of screen) {
      const e = hist[ev]!, te = this.timeline.byN[ev]!;
      if (isMessage(e) && !te.summary) te.summary = fallbackFor((e as ReturnType<typeof asMsg>).kind, messageText(e as ReturnType<typeof asMsg>));
    }
    this.raw(screen.map(x => this.timeline.byN[x.ev] as NEvent), screen);
  }
  /** One live screen action on the shared timeline, "now". */
  private raw(events: ChunkEvent[], screen: ScreenTool[]): void {
    this.timeline.addChunk({ i: 'raw', t0: events[0]!.t, t1: events[events.length - 1]!.t, events }, [{ at: 0, camera: 'locked', screen }], { startAt: this.now() + 0.1, raw: true });
    this.flush();
  }
  /** A message's chat summary (cached per text), then the message itself on screen, in the order written. */
  private summarise(e: NEvent & ReturnType<typeof asMsg>): void {
    const text = messageText(e);
    const n = this.narrator();
    const fallback = { summary: fallbackFor(e.kind, text), source: 'fallback' as const, cost: 0, ms: 0 };
    const summary = (n && this.canSpend() ? summariseText(e.kind, text, { narrator: n, model: this.summaryModel(n), cache: this.summaries, timeoutMs: this.cfg.summaryMs, tag: `live-${this.id}-summary`, follow: this.id, allowed: this.allowed }) : Promise.resolve(fallback)).catch(() => fallback);
    // summaries run in parallel; placing them waits for the message before this one
    const job = Promise.all([summary, this.msgChain]).then(([r]) => {
      this.charge(r.cost || 0);
      if (this.stopped) return;
      e.summary = r.summary; const te = this.timeline.byN[e.n]; if (te) te.summary = r.summary;
      try { const { n: _n, ...saved } = e; this.rec?.update(saved as Event); } catch { /* the store is best effort */ }
      const tool = { user_msg: e.kind === 'user_msg' && e.midTask ? 'notify' : 'chat.boss', agent_final: 'chat.reply', question: 'chat.question', answer: 'chat.answer' }[e.kind];
      this.raw([e], [{ tool, ev: e.n }]);
    }).catch(err => this.log('message placement failed:', (err as Error).message)); // one bad message never blocks the next
    this.msgChain = job;
    this.pendingSummaries.set(e.n, job);
    job.finally(() => this.pendingSummaries.delete(e.n));
  }
  private ingest(evs: NEvent[]): void {
    const from = this.timeline.cues.length;
    this.showNow(evs);
    this.lastActivity = Date.now(); this.idleInWait = 0; this.waitSaid = []; this.stillInQuiet = 0; this.thinkShown = false;
    for (const e of evs) {
      const failed = e.kind === 'tool_result' && e.ok === false;
      if (e.kind === 'tool_call' && e.toolKind === 'execute' && isTestCommand(String(e.command || e.title || ''))) this.testCalls.add(e.id);
      // the boss's notes in a row are one moment: a burst waits a few seconds for the next note (one reaction to all)
      const burst = e.kind === 'user_msg' && this.pending.length > 0 && this.pending.every(p => p.kind === 'user_msg');
      if (SALIENT.has(e.kind) && e.kind !== 'turn_end' && this.pending.length && !burst) this.closeChunk();
      if (!this.pending.length) this.pendingSince = Date.now();
      this.pending.push(e);
      this.waiting = e.kind === 'turn_end' || e.kind === 'question';
      this.settleStage(from);
      if ((SALIENT.has(e.kind) && e.kind !== 'user_msg') || failed || this.pending.length >= 25) this.closeChunk();
    }
    clearTimeout(this.gapTimer);
    if (this.pending.length) this.gapTimer = setTimeout(() => this.gapDue(), this.pending.every(p => p.kind === 'user_msg') ? this.cfg.bossHoldMs : this.cfg.gapMs);
  }
  /** Routine work: writes, reads and commands that worked (no message, no failure, no test run or result). */
  private routine(evs: NEvent[]): boolean {
    return evs.every(e => !SALIENT.has(e.kind) && !(e.kind === 'tool_result' && (e.ok === false || this.testCalls.has(e.id))) && !(e.kind === 'tool_call' && this.testCalls.has(e.id)));
  }
  /** A quiet gap: routine work waits a few seconds more for company (one call for a run of edits); the rest goes now. */
  private gapDue(): void {
    const hold = this.routine(this.pending) ? this.cfg.routineHoldMs - (Date.now() - this.pendingSince) : 0;
    if (hold > 0) { this.gapTimer = setTimeout(() => this.closeChunk(), hold); return; }
    this.closeChunk();
  }
  private closeChunk(): void {
    if (!this.pending.length) return;
    const events = this.pending; this.pending = [];
    if (events[events.length - 1]!.t - events[0]!.t > 120) this.log(`a chunk spans ${Math.round(events[events.length - 1]!.t - events[0]!.t)} s of session time (events read late: ${events.length})`);
    this.enqueue({ c: { i: ++this.ci, t0: events[0]!.t, t1: events[events.length - 1]!.t, events } });
  }
  private enqueue(job: Job): void { if (this.stopped) return; this.queue.push(job); this.drain().catch((e) => { this.busy = false; this.log('queue error:', (e as Error).message); }); }
  private async drain(): Promise<void> {
    if (this.busy) return; this.busy = true;
    while (this.queue.length && !this.stopped) {
      // falling behind: merge waiting chunks into one call
      let job = this.queue.shift()!;
      while ('c' in job && this.queue.length && 'c' in this.queue[0]!) { const nx = this.queue.shift() as { c: Chunk }; job = { c: { ...job.c, t1: nx.c.t1, events: [...job.c.events, ...nx.c.events] } }; }
      // a quiet-at-work call that new events overtook is stale, and so is a wait's call once the wait is over: skip them
      if ('still' in job && job.still && (this.queue.length || Date.now() - this.lastActivity < this.cfg.stillAfterMs)) continue;
      if (job.idle && (!this.waiting || this.queue.length || Date.now() - this.lastActivity < this.cfg.idleAfterMs)) continue;
      try { await (job.idle ? this.directIdle(job.seconds) : 'still' in job && job.still ? this.directStill(job.seconds) : this.directChunk((job as { c: Chunk }).c)); }
      catch (e) { this.log('director error:', (e as Error).message); this.trouble(e); if ('c' in job && !this.stopped) this.timeline.addChunk(job.c, [], { startAt: this.now() + 0.3, react: true }); }
      if (!this.stopped) this.flush();
    }
    this.busy = false;
  }

  /** Every event the timeline has seen, in order (the situation reads them). */
  private history(): Event[] { return (this.timeline?.byN ?? []).filter(Boolean) as Event[]; }
  // ---- directing ----
  private async directChunk(c: Chunk): Promise<void> {
    // the chat shows summaries: wait for this chunk's (≤ summaryMs) so the director sees what the viewer sees
    await Promise.all(c.events.map(e => this.pendingSummaries.get(e.n)).filter(Boolean));
    if (this.stopped) return;
    if (this.narratorAway() || this.overBudget()) { this.timeline.addChunk(c, this.freeBeats(momentsOf(c.events)), { startAt: this.now() + 0.3, react: true }); return; }
    // routine work soon after a line: no call now; it rides along with the next one, which sees the whole stretch
    if (this.improv && this.routine(c.events as NEvent[]) && Date.now() - this.lastLineWall < this.cfg.routineQuietMs) { this.heldRoutine.push(...c.events); return; }
    const earlierThan = this.heldRoutine.length ? c.events[0]!.n : undefined;
    if (this.heldRoutine.length) { c = { ...c, t0: Math.min(c.t0, this.heldRoutine[0]!.t), events: [...this.heldRoutine, ...c.events] }; this.heldRoutine = []; }
    const n = this.narrator()!;
    this.state.timeOfDay = this.timeOfDay(); this.seeRoom();
    const hist = this.history();
    // live: each command and search carries what the laptop shows for it (the tests by name, a search's words, a script in words)
    const callById = new Map(hist.flatMap(e => (e.kind === 'tool_call' ? [[e.id, e] as const] : [])));
    const said = describeChunk(c, { notes: !this.improv, earlierThan, screen: (e) => (e.kind === 'tool_result' ? screenNote(callById.get(e.id), e as Event) : e.kind === 'tool_call' ? screenNote(e as Event) : '') });
    const sit = situation(hist, c.t1, { from: this.from });
    const room = this.roomNow();
    const user = tail(this.state, said, { i: c.i, duration: c.t1 - c.t0, waitAfter: 0, maxLines: lineBudget(), situation: sit, material: this.material(hist, c.t1, !this.waiting), room: this.improv ? roomSeen(room) : '', moments: momentsLog(hist, c.t1, this.from), liveBudget: this.liveBudget(), watching: c.t1 - this.from, now: c.t1, mode: this.improv ? 'improv' : 'repertoire' }, this.reviewed());
    // live: one retry at most and a short timeout, so a slow provider costs a beat, not minutes
    const r = await n.call({ system: this.sys, user, tag: `live-${this.id}-c${c.i}`, follow: this.id, retries: 1, timeoutMs: 15000, allowed: this.allowed });
    this.charge(r.usage.cost || 0);
    this.narratorOk();
    if (this.stopped) return;
    const parsed = parseJSON(r.text);
    // a flat line gets one rewrite with the editor's reason, on the same prompt (its cached prefix): better or silent
    const rewrite = async (line: string, why: string): Promise<Beat | null> => {
      const rr = await n.call({ system: this.sys, user: `${user}\n\nYou wrote: "${line}". An editor heard it as flat (${why || 'forgettable'}). Write a better line for the same moment: specific to its names, the boss's words or what just happened, short, funny; or {"beats": []} when silence is better. JSON only.`, tag: `live-${this.id}-c${c.i}-rewrite`, follow: this.id, retries: 0, timeoutMs: 8000, allowed: this.allowed });
      this.charge(rr.usage.cost || 0);
      return this.guard(validateBeats(parseJSON(rr.text).beats), c.t1, c.events).find(x => x.say?.text && !x.say.phrase) ?? null;
    };
    const beats = this.roomLines(await this.edit(this.guard(validateBeats(parsed.beats), c.t1, c.events), said, c.t1, this.cfg.editorRewrite ? rewrite : undefined), room);
    // a setup rides on its line: it is planted only if that line plays (remember), and only if it names what was shown
    for (const b of beats) if (b.say?.text && !b.say.phrase) this.pendingSetups.set(b.say.text, { raw: b.setup ?? null, n: c.events.at(-1)?.n ?? 0, seen: `${said}\n${sit}\n${seenText(hist)}` });
    // what each line is aimed at, by the event it reacts to (a variety reading for the next calls)
    for (const b of beats) if (b.say?.text && !b.say.phrase) { const on = b.on != null ? c.events.find(e => e.n === b.on) : undefined; const call = on?.kind === 'tool_result' ? callById.get((on as { id: string }).id) : on; this.pendingTargets.set(b.say.text, targetOf(on as never, !!call && call.kind === 'tool_call' && this.testCalls.has(call.id))); }
    if (typeof parsed.note === 'string') this.log(`c${c.i} note: ${parsed.note.slice(0, 120)}`);
    { const pt = parsed.patch as { thread?: unknown; bits?: unknown } | undefined; if (pt && (pt.thread || pt.bits)) this.log(`c${c.i} thread: ${String(pt.thread ?? '')} | bits: ${JSON.stringify(pt.bits ?? null)}`); }
    applyPatch(this.state, parsed.patch, beats, c.t1, { lines: false });
    const linesBefore = this.timeline.lines.length;
    this.timeline.addChunk(c, beats, { startAt: this.now() + 0.3, react: true });
    this.remember(linesBefore, c.t1);
    // the planner (experimental, off by default): every three minutes of watching, or when the boss writes, in the background
    if (this.cfg.planner && !this.planning && (Date.now() - this.plannedAt > 180000 || c.events.some(e => e.kind === 'user_msg'))) void this.plan(hist, c.t1);
    await this.voiceLines(this.timeline.lines.slice(linesBefore));
  }
  /** One planner call: the watch's state in, one or two running bits out (state.plan), for the writer's next calls. */
  private async plan(hist: Event[], now: number): Promise<void> {
    const n = this.narrator(); if (!n || this.stopped || !this.canSpend()) return;
    this.planning = true; this.plannedAt = Date.now();
    try {
      const recent = (this.state.recent ?? []).slice(-6).map(l => `"${l.text}"`).join(' ');
      const user = `## State\n${situation(hist, now, { from: this.from })}earlier in this watch: ${momentsLog(hist, now, this.from).join('; ') || '(nothing yet)'}\nthread: ${this.state.thread || '(none)'}\nrunning jokes so far: ${this.state.bits?.join('; ') || '(none)'}\nthe dev's last lines: ${recent || '(none yet)'}\nstory so far: ${this.state.summary || '(start)'}\nthe boss's current ask: ${this.state.ask || '(none yet)'}\nyour current plan: ${this.state.plan?.join('; ') || '(none yet)'}\n\nSet the plan. JSON only.`;
      const r = await n.call({ system: PLANNER_SYSTEM, user, tag: `live-${this.id}-planner`, follow: this.id, retries: 0, timeoutMs: 10000, maxTokens: 500, allowed: this.allowed });
      this.charge(r.usage.cost || 0);
      const bits = (parseJSON(r.text) as { bits?: unknown }).bits;
      if (Array.isArray(bits)) {
        this.state.plan = bits.slice(0, 2).map(b => { const x = b as Record<string, unknown>; return `${String(x.bit ?? '').slice(0, 80)} (started: ${String(x.started ?? '').slice(0, 90)}; next: ${String(x.next ?? '').slice(0, 110)}; payoff: ${String(x.payoff ?? '').slice(0, 90)})`; }).filter(s => !s.startsWith(' ('));
        this.log(`planner: ${this.state.plan.join(' | ')}`);
      }
    } catch (e) { this.log('planner:', (e as Error).message); }
    finally { this.planning = false; }
  }
  private async directIdle(seconds: number): Promise<void> {
    if (this.narratorAway() || this.overBudget()) {
      // no narrator: a reviewed line for the wait, now and then (free mode)
      const ib = this.freeBeats(['wait']);
      if (ib.length) { const last = this.timeline.byN[this.timeline.byN.length - 1]; this.timeline.addIdle({ t1: last ? last.t : 0, events: this.timeline.byN.slice(-8) }, ib, seconds, { startAt: this.now() + 0.3, compress: false }); }
      return;
    }
    const n = this.narrator()!;
    this.state.timeOfDay = this.timeOfDay(); this.seeRoom();
    // session seconds now (the last event's time plus the quiet since): the room's times and this wait's lines
    const lastT = this.history().at(-1)?.t ?? 0, now = lastT + (Date.now() - this.lastActivity) / 1000;
    const hist = this.history();
    const r = await n.call({ system: this.sys, user: IDLE_TASK(this.state, seconds, this.reviewed(), this.improv ? 'improv' : 'repertoire', situation(hist, lastT, { from: this.from }), waitOf(hist, lastT), { now, said: this.waitSaid, moments: momentsLog(hist, lastT, this.from), material: this.material(hist, now, false), room: this.improv ? roomSeen(this.roomNow()) : '' }), tag: `live-${this.id}-idle`, follow: this.id, retries: 1, timeoutMs: 15000, allowed: this.allowed });
    this.charge(r.usage.cost || 0);
    this.narratorOk();
    if (this.stopped) return;
    const ib = this.roomLines(await this.edit(this.guard(validateBeats(parseJSON(r.text).beats), now, [], ['wait']), `a wait: ${waitOf(hist, lastT)}`, now), this.roomNow());
    applyPatch(this.state, null, ib, now, { lines: false });
    for (const b of ib) if (b.say?.text) this.waitSaid.push(b.say.text);
    const last = this.timeline.byN[this.timeline.byN.length - 1];
    const linesBefore = this.timeline.lines.length;
    this.timeline.addIdle({ t1: last ? last.t : 0, events: this.timeline.byN.slice(-8) }, ib, seconds, { startAt: this.now() + 0.3, compress: false });
    this.remember(linesBefore, now);
    await this.voiceLines(this.timeline.lines.slice(linesBefore));
  }
  /** Quiet while the agent works: one short call; a hum, a run-up or nothing, placed now. */
  private async directStill(seconds: number): Promise<void> {
    if (this.narratorAway() || this.overBudget()) return;
    const n = this.narrator()!;
    this.state.timeOfDay = this.timeOfDay();
    const hist = this.history(), lastT = hist.at(-1)?.t ?? 0, now = lastT + seconds;
    const r = await n.call({ system: this.sys, user: STILL_TASK(this.state, seconds, situation(hist, now, { from: this.from }), runningAt(hist, now) ?? 'the agent thinks (nothing runs)', { now, moments: momentsLog(hist, now, this.from), material: this.material(hist, now, true), room: this.improv ? roomSeen(this.roomNow()) : '' }), tag: `live-${this.id}-still`, follow: this.id, retries: 1, timeoutMs: 15000, allowed: this.allowed });
    this.charge(r.usage.cost || 0);
    this.narratorOk();
    if (this.stopped) return;
    const beats = await this.edit(this.guard(validateBeats(parseJSON(r.text).beats).map(({ on: _on, when: _when, ...b }) => b), now), `quiet at work for ${Math.round(seconds)} s: ${runningAt(hist, now) ?? 'the agent thinks (nothing runs)'}`, now);
    if (!beats.some(b => b.say)) return;
    applyPatch(this.state, null, beats, now, { lines: false });
    const linesBefore = this.timeline.lines.length;
    this.timeline.addChunk({ i: 'raw', t0: lastT, t1: lastT, events: [] }, beats, { startAt: this.now() + 0.3, react: true, work: true });
    this.remember(linesBefore, now);
    await this.voiceLines(this.timeline.lines.slice(linesBefore));
  }
  /** The backstops on a reply's lines: no copy of an example it was shown, no near-repeat of a recent line, the live budget. */
  private guard(beats: Beat[], now: number, events: ReadonlyArray<{ n?: number; kind: string }> = [], moments: string[] = []): Beat[] {
    const ex = guardExamples(beats, this.examples ??= exampleLines(this.sys));
    const rp = guardRepeats(ex.beats, this.state.lines);
    if (ex.dropped || rp.dropped) this.log(`dropped ${ex.dropped} copied example(s), ${rp.dropped} repeated line(s)`);
    const sh = guardShapes(rp.beats, this.state, now);
    if (sh.dropped.length) this.log(`dropped a spent shape: ${sh.dropped.join('; ')}`);
    return this.withinBudget(sh.beats, events, moments);
  }
  private examples: string[] | undefined;
  /**
   * The editor: each line the narrator wrote is heard once more, as the viewer would (EDITOR_SYSTEM); editorKeeps decides.
   * A flat line that would not play gets one rewrite (when the caller offers one), heard again. A failed or unreadable
   * verdict keeps the line (the editor never silences the dev by breaking).
   */
  private async edit(beats: Beat[], moment: string, now: number, rewrite?: (line: string, why: string) => Promise<Beat | null>): Promise<Beat[]> {
    const n = this.narrator();
    if (!this.cfg.editor || !n || !this.improv || this.stopped) return beats;
    const quiet = this.state.lastLineAt == null ? Infinity : now - this.state.lastLineAt;
    const last = (this.state.recent ?? []).slice(-5).map(l => l.text);
    const out: Beat[] = [];
    for (const b of beats) {
      if (!b.say?.text || b.say.phrase || !this.canSpend()) { out.push(b); continue; }
      const hear = async (text: string, big: boolean): Promise<{ verdict: string; why: string }> => {
        try {
          const r = await n.call({ system: EDITOR_SYSTEM, user: EDITOR_TASK(moment, last, text, big), tag: `live-${this.id}-editor`, follow: this.id, retries: 0, timeoutMs: 8000, maxTokens: 300, allowed: this.allowed, ...(this.cfg.editorModel ? { model: this.cfg.editorModel } : {}) });
          this.charge(r.usage.cost || 0);
          const v = parseJSON(r.text) as { verdict?: unknown; why?: unknown };
          return { verdict: String(v.verdict ?? ''), why: String(v.why ?? '') };
        } catch (e) { this.log('editor:', (e as Error).message); return { verdict: '', why: '' }; }
      };
      const { verdict, why } = await hear(b.say.text, b.say.p === 3);
      if (verdict === 'smile' || !verdict) this.smiles.add(b.say.text);
      let keep = editorKeeps(verdict, { big: b.say.p === 3, quiet });
      this.log(`editor ${verdict || '(none)'}${keep ? '' : ' → dropped'}: "${b.say.text.slice(0, 70)}"${why ? ` (${why.slice(0, 80)})` : ''}`);
      if (keep) { out.push(b); continue; }
      const { say: _s, ...rest } = b;
      if (verdict === 'flat' && rewrite && !this.stopped && this.canSpend()) {
        let nb: Beat | null = null;
        try { nb = await rewrite(b.say.text, why); } catch (e) { this.log('rewrite:', (e as Error).message); }
        if (nb?.say?.text) {
          const again = await hear(nb.say.text, nb.say.p === 3);
          keep = editorKeeps(again.verdict, { big: nb.say.p === 3, quiet }) && again.verdict !== 'flat';
          this.log(`editor on the rewrite ${again.verdict || '(none)'}${keep ? '' : ' → dropped'}: "${nb.say.text.slice(0, 70)}"`);
          if (keep) { if (again.verdict === 'smile') this.smiles.add(nb.say.text); out.push({ ...rest, ...nb, on: nb.on ?? b.on }); continue; }
        }
      }
      out.push(rest);
    }
    return out;
  }
  /** The room every visible viewer sees (scene and light), or null when none said or they differ. */
  private roomNow(): { scene: string; tod: string } | null {
    const vs = [...this.viewers].filter(v => v.state === 'visible' && v.room);
    const r = vs[0]?.room;
    return r && vs.every(v => v.room!.scene === r.scene && v.room!.tod === r.tod) ? r : null;
  }
  /** A line the narrator marked as about the room carries the room it was written for (a replay elsewhere leaves it
   *  out); marked with no room given (it can't know one): the mark goes. */
  private roomLines(beats: Beat[], room: { scene: string; tod: string } | null): Beat[] {
    return beats.map(b => {
      if (!b.say?.room) return b;
      const { room: _r, ...say } = b.say;
      return room ? { ...b, say: { ...say, scene: room.scene, tod: room.tod } } : { ...b, say };
    });
  }
  /**
   * Material for the writer (Improv and the middle steps): setups watched for their payoff, the visible repeats, and,
   * after a long stretch of work without a light line, the freshest real material (material.ts). '' in Repertoire.
   */
  private material(hist: Event[], now: number, working: boolean): string {
    if (!this.improv) return '';
    this.state.watchFrom ??= this.from;
    this.state.setups = watchSetups(this.state.setups ?? [], hist, now);
    const room: Record<string, number> = {};
    for (const r of this.roomLog) room[r.name] = (room[r.name] ?? 0) + 1;
    const list = tallies(hist, now, this.from, room), moved = movedTallies(this.state, list);
    return setupReading(this.state, now) + tallyReading(this.state, list) + stretchReading(this.state, hist, now, working, moved);
  }
  /** The lines that really played (the timeline may drop or move one): the narrator's memory and the step's count. */
  private remember(linesBefore: number, t: number): void {
    for (const l of this.timeline.lines.slice(linesBefore)) {
      rememberLine(this.state, l.text, t); this.lastLineWall = Date.now();
      if (l.thought) { this.state.thoughtAt = t; continue; } // a caption: not a spoken line (the step's count, the light-line clock)
      this.spoken++; if (!l.phrase) this.written++;
      // the long-stretch clock restarts on a light line (one the editor heard as a smile; any line without the editor)
      if (!this.cfg.editor || !this.improv || this.smiles.has(l.text)) this.state.lightAt = t;
      // a callback or a payoff on offer is used up once a line plays (the dev made it, or let it go)
      if (!l.thought && this.state.setups?.length) this.state.setups = this.state.setups.filter(s => !(s.paid && (s.offered ?? 0) > 0));
      const tg = this.pendingTargets.get(l.text);
      if (tg) this.state.targets = [...(this.state.targets ?? []), tg].slice(-8);
      const ps = this.pendingSetups.get(l.text);
      if (ps?.raw) { const s = parseSetup(ps.raw, l.text, t, ps.n, ps.seen); if (s) { this.state.setups = [...(this.state.setups ?? []), s].slice(-SETUPS_MAX); this.log(`setup planted: "${s.bet}" until ${s.until}`); } else this.log(`setup not planted (names nothing shown, or malformed): ${JSON.stringify(ps.raw).slice(0, 120)}`); }
      // a line naming something on screen waits, quietly, for that thing to come back (a callback chance)
      else if (ps) { const s = implicitSetup(l.text, t, ps.n, ps.seen); if (s) { this.state.setups = [...(this.state.setups ?? []).filter(x => x.about !== s.about), s].slice(-SETUPS_MAX); this.log(`callback waits on ${s.about}`); } }
    }
    this.pendingSetups.clear(); this.pendingTargets.clear();
  }
  /**
   * The middle speech steps: how many written lines the narrator may spend now. One is in hand at the start; it
   * refills per spoken line at the step's share (mostly-repertoire ~0.3, mostly-improv ~0.67), at most 2 saved up;
   * null when every line is written (Improv) or none is (Repertoire).
   */
  private liveBudget(): number | null {
    if (this.speech === 'improv' || this.speech === 'repertoire') return null;
    return Math.max(0, Math.min(2, Math.floor((LIVE_SHARE[this.speech] ?? 1) * this.spoken + 1e-9) + 1 - this.written));
  }
  /** The cap on written lines, enforced: a written line beyond the budget becomes the recording the narrator named as
   *  its closest ("alt", when it is one this voice and personality can play), else the closest recording by its words
   *  and its moment (closestPhrase), else it is dropped (its beat's other parts stay). */
  private withinBudget(beats: Beat[], events: ReadonlyArray<{ n?: number; kind: string }> = [], moments: string[] = []): Beat[] {
    let left = this.liveBudget();
    if (left == null) return beats;
    return beats.map(b => {
      if (!b.say?.text || b.say.phrase) return b;
      if (left! > 0) { left!--; return b; }
      const v = this.phraseVoice(), avoid = this.recentPhrases;
      const playable = (id?: string) => !!id && !!pickPhrase(this.lib, { ids: [id], persona: this.persona, voice: v, avoid });
      // the moment the line reacts to: the chunk up to its event (a result needs its call to tell a test from a command)
      const upTo = b.on != null ? events.filter(e => (e.n ?? -1) <= b.on!) : [];
      const id = playable(b.say.alt) ? b.say.alt! : closestPhrase(this.lib, b.say.text, { persona: this.persona, voice: v, moments: upTo.length ? momentsOf(upTo).slice(-2) : moments, avoid });
      if (id) { this.log(`over the live budget: ${id === b.say.alt ? 'its' : 'the closest'} recording instead (${id})`); return { ...b, say: { text: '', phrase: id, ...(b.say.p ? { p: b.say.p } : {}) } }; }
      this.log('a written line over the live budget dropped (no recording close to it)'); const { say: _s, ...rest } = b; return rest;
    });
  }
  // ---- the phrase library: reviewed lines with their recordings ----
  private recentPhrases: string[] = []; private lastFree = -1e9;
  /** The voice the library's recordings are picked in: the episode's, or the personality's own (no key needed). */
  private phraseVoice(): string { return Object.entries(VOICES).find(([, v]) => v.id === this.voiceId)?.[0] ?? personaVoice(this.persona); }
  /** The repertoire as the narrator reads it; none at 'Improv only' (every line written, a custom voice may speak). */
  private reviewed(): string { return this.speech === 'improv' ? '' : catalogue(this.lib, this.persona, this.phraseVoice()); }
  private get lib() { return loadPhrases(); }
  /** A reviewed line by id, as a timeline line (its clean twin rides along for viewers who turned swearing off). */
  private phraseLine(id: string): Line | null {
    const v = this.phraseVoice(), p = pickPhrase(this.lib, { ids: [id], persona: this.persona, voice: v, avoid: this.recentPhrases });
    if (!p) return null;
    this.recentPhrases = [...this.recentPhrases.slice(-24), p.phrase.id];
    const line = phraseLineWithTwin(this.lib, p, id, this.persona, v);
    // the voice off in Settings ("Speak the lines aloud"): subtitles only, the recordings too
    if (!this.voiceId) { delete line.audio; delete line.parts; }
    return line;
  }
  /** Test runs that failed in a row (a pass after them is a fix; a failure after one, a failure again). */
  private testFails = 0;
  /** Free mode (no narrator, or none allowed yet): one reviewed line for the first moment that calls for one, at most every 12 s. */
  private freeBeats(moments: string[]): Beat[] {
    // a pass after failures is a big win (test.fixed); a failure after a failure, a crash-out (test.fail.again)
    const ms = moments.flatMap((m) => {
      if (m === 'test.pass') { const fixed = this.testFails > 0; this.testFails = 0; return fixed ? ['test.fixed', m] : [m]; }
      if (m === 'test.fail') { const again = this.testFails++ > 0; return again ? ['test.fail.again', m] : [m]; }
      return [m];
    });
    // nothing leaves the machine for these (bundled lines, picked here): no consent needed, only someone watching
    if (this.stopped || this.paused || !this.lib.phrases.length || this.now() - this.lastFree < 12) return [];
    for (const m of ms) for (const cat of categoriesFor(this.lib, m)) {
      const p = pickPhrase(this.lib, { category: cat, persona: this.persona, voice: this.phraseVoice(), avoid: this.recentPhrases });
      if (p) { this.lastFree = this.now(); return [{ at: 0.4, say: { text: '', phrase: p.phrase.id } }]; }
    }
    return [];
  }
  /** The viewer's time of day (this server's clock, or POV_TZ): mood context for the narrator, never a line's fact. */
  private timeOfDay(): string { return timeOfDayAt(Number(new Date().toLocaleTimeString('en-GB', { hour: '2-digit', hour12: false, timeZone: this.cfg.tz }).slice(0, 2))); }
  /**
   * Voice the new lines (Flash: a few hundred ms). Each line is held back until its own clip is ready
   * or has failed, then goes out at once; trouble → subtitles only, for it and the lines after it.
   */
  private async voiceLines(lines0: Line[]): Promise<void> {
    const lines = lines0.filter(l => !l.thought); // a written thought is a caption, never voiced
    const vp = this.cfg.voice();
    if (this.cfg.improvDryRun && this.improv) { this.dryPrep(lines); return; }
    // nobody hears the voice (sound off, or the level below "+ Voice"): no voice calls; the lines stay captions
    if (!this.voiceId || !vp || this.voiceOff || ![...this.viewers].some(v => v.voice !== false)) { if (this.ownVoice) for (const l of lines) if (l.audio) this.unbundle(l); return; }
    for (const l of lines) this.held.add(l.id);
    try {
      for (const l of lines) {
        // a reviewed line: its recording is bundled, unless one of the viewer's own voices speaks (then it's voiced
        // live like any other, so the episode keeps one voice)
        if (l.audio && !this.ownVoice) { this.held.delete(l.id); if (!this.stopped) this.flush(); continue; }
        if (l.audio) this.unbundle(l);
        const more = await this.voiceOne(vp, this.voiceId, l);
        this.held.delete(l.id);
        if (!this.stopped) this.flush();
        if (!more) return;
      }
    } finally { for (const l of lines) this.held.delete(l.id); } // nothing stays held, whatever happened
  }
  /**
   * One line, voiced in parts (voice-text.ts: each thought its own clip, then its silence); false: voice no
   * more lines now (stopped, paused, a cap, a refused key). A part that fails leaves the whole line
   * without audio (subtitles), never with another line's clip.
   */
  private async voiceOne(vp: VoiceProvider, voice: string, l: Line): Promise<boolean> {
    if (!this.allowed()) return false;
    const spec = voiceSpec(voice);
    const model = this.voiceModel(voice);
    const stability = this.cfg.voiceStability === DEFAULT_STABILITY ? spec.stability : this.cfg.voiceStability;
    const prep = prepareVoiceText(l.text, { tags: performsCues(model), emphasis: personaMeta(this.persona).emphasis === 'calm' ? 'calm' : 'expressive' });
    if (!prep.chunks.length) return true;
    // a line that swears: each clip says where its swear words are (bleeped viewers hear a bleep over exactly them)
    const swears = prep.chunks.some(c => c.swears?.length);
    const parts: Array<{ id: string; buf: Buffer; gap: number; bleep?: Array<[number, number]> }> = [];
    const known = (ch: { swears?: unknown[] }, spans?: Array<[number, number]>) => (!swears ? {} : !ch.swears?.length ? { bleep: [] } : spans ? { bleep: spans } : {});
    for (const ch of prep.chunks) {
      // a clip is what it says, in which voice, model and settings: the same is the same clip (no new call)
      const meta: ClipMeta = { text: ch.text, voice, model, settings: { stability } };
      const id = clipId(meta);
      const have = this.hub.clips.get(id) ?? this.hub.clip(id);
      if (have) { if ('at' in have) (have as { at: number }).at = Date.now(); parts.push({ id, buf: have.buf, gap: ch.gap, ...known(ch, have.bleep) }); continue; }
      const est = estimateCredits(ch.text, model);
      const s = this.hub.spend(this.entry.id), caps = this.caps;
      if (s.credits + est > caps.voiceCredits || this.hub.total.credits + est > caps.voiceCreditsTotal) {
        const run = this.hub.total.credits + est > caps.voiceCreditsTotal;
        this.voiceOff = 'cap';
        this.status(`No new voice lines for this ${run ? 'server run' : 'session'} (the voice cap is reached): new lines show as subtitles; prepared lines are still spoken.`, 'budget');
        return false;
      }
      try {
        const r = await withTimeout(vp.tts({ voice, text: ch.text, model, stability, tag: `live-${this.id}-${l.id}`, follow: this.id, allowed: this.allowed, ...(ch.swears?.length ? { marks: ch.swears } : {}) }), 6000);
        this.chargeCredits(r.credits);
        this.hub.keepClip(id, { ...meta, buf: r.audio, ...(r.spans ? { bleep: r.spans } : {}) });
        parts.push({ id, buf: r.audio, gap: ch.gap, ...known(ch, r.spans) });
      } catch (e) {
        if ((e as { stopped?: boolean }).stopped) return false;
        this.log('voice:', (e as Error).message);
        const st = (e as ProviderError).status;
        // a Voice Library voice refused (a free ElevenLabs plan can't use them through the API): its standard
        // fallback speaks from here on, once, so the episode keeps one voice
        const lib = Object.values(VOICES).find(v => v.id === voice && v.library && v.fallback);
        if (lib && !this.fellBack && st && st >= 400 && st < 500 && st !== 429) {
          const fb = VOICES[lib.fallback!]!;
          this.fellBack = true; this.voiceId = fb.id;
          this.status(`Your ElevenLabs plan can't use ${lib.label} through the API (Voice Library voices need a paid plan): ${fb.label.replace(/ \(.*\)$/, '')} speaks instead.`, 'narrator-off');
          return this.voiceOne(vp, fb.id, l);
        }
        if (st === 401 || st === 402 || st === 403) { this.voiceOff = 'key'; this.status('No new voice lines right now (the ElevenLabs key was refused or has no credit): new lines show as subtitles; prepared lines are still spoken.', 'narrator-off'); return false; }
        return true; // this line: subtitles only
      }
    }
    this.attach(l, prep.caption, prep.chunks.map(c => c.text).join(' '), parts);
    return true;
  }
  /** Improv without a voice (improvDryRun): each written line prepared as the voice would get it (its model's prep), no call. */
  private dryPrep(lines: Line[]): void {
    const model = this.voiceModel();
    for (const l of lines) {
      if (l.audio || l.phrase) continue;
      const prep = prepareVoiceText(l.text, { tags: performsCues(model), emphasis: personaMeta(this.persona).emphasis === 'calm' ? 'calm' : 'expressive' });
      if (!prep.chunks.length) continue;
      l.text = prep.caption; l.speak = prep.chunks.map(c => c.text).join(' ');
    }
    if (!this.stopped) this.flush();
  }
  /** A line gets its own clips: the caption and the spoken words become exactly what the clips say. */
  private attach(l: Line, caption: string, speak: string, parts: Array<{ id: string; buf: Buffer; gap: number; bleep?: Array<[number, number]> }>): void {
    l.text = caption; l.speak = speak;
    l.parts = parts.map(p => ({ audio: `/api/voice?id=${p.id}`, dur: p.buf.length * 8 / 128000 / this.speechRate, gap: p.gap, ...(p.bleep ? { bleep: p.bleep } : {}) })); // 128 kb/s mp3, played at speechRate
    l.audio = l.parts[0]!.audio;
    l.dur = Math.max(l.dur || 0, l.parts.reduce((a, p) => a + p.dur + p.gap, 0));
  }
  /** New cues and lines to every viewer, and into the store (a past session replays with no calls). */
  private flush(): void {
    const tl = this.timeline, sent = this.out;
    const cues: Cue[] = [], lines: Line[] = [];
    // in order, skipping what waits for its clip (a say cue of a held line, the line itself)
    let gap = false;
    for (let i = sent.cueFrom; i < tl.cues.length; i++) {
      const c = tl.cues[i]!;
      if (!sent.cues.has(c)) {
        if (c.type === 'say' && this.held.has(c.line)) { gap = true; continue; }
        sent.cues.add(c); cues.push(c);
      }
      if (!gap) sent.cueFrom = i + 1;
    }
    gap = false;
    for (let i = sent.lineFrom; i < tl.lines.length; i++) {
      const l = tl.lines[i]!;
      if (!sent.lines.has(l)) {
        if (this.held.has(l.id)) { gap = true; continue; }
        sent.lines.add(l); lines.push(l);
      }
      if (!gap) sent.lineFrom = i + 1;
    }
    this.sentCues += cues.length; this.sentLines += lines.length;
    if (cues.length || lines.length) this.emit('cues', { cues: cues.slice().sort((a, b) => a.t - b.t), lines, now: this.stamp() });
    // clips are kept in the clip folder: a replay plays the same voice (memory only: it is subtitles)
    try { this.rec?.lines(this.cfg.clipDir ? lines : lines.map(({ audio: _a, parts: _p, ...l }) => l)); this.rec?.cues(cues); } catch (e) { this.log('store:', (e as Error).message); }
  }
  /** For tests and diagnostics. */
  snapshot(): { viewers: number; paused: boolean; stopped: boolean; cues: number; lines: number; spend: Spend } {
    return { viewers: this.viewers.size, paused: this.paused, stopped: this.stopped, cues: this.sentCues, lines: this.sentLines, spend: { ...this.hub.spend(this.entry.id) } };
  }
}

// the message events a summary is for (a typing helper)
function asMsg(e: Event) { return e as Extract<Event, { kind: 'user_msg' | 'agent_final' | 'question' | 'answer' }>; }
