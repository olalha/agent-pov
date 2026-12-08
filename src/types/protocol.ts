// The live protocol between the server and the page.
//
//   GET  /api/follow?id=…&persona=…&voice=…   Server-Sent Events: hello, recap, cues, status, consent, stopped (and ping)
//   POST /api/beat?fid=…&state=…              the page's heartbeat, about every 20 s
//
// One follower per session, shared by every viewer: each stream is a viewer with its own fid.
import type { Cue, Line } from './timeline.ts';
import type { Harness } from './events.ts';

/**
 * Where a session stands:
 * running: the agent is mid-turn · waiting: it answered and the session is still open (or recent) ·
 * ended: closed, or quiet past the waiting window.
 */
export type SessionState = 'running' | 'waiting' | 'ended';

/** A session as the picker shows it (no private paths). */
export interface PublicSession {
  id: string;
  harness: Harness;
  project: string;
  title: string;
  mtime: number;
  size: number;
  state: SessionState;
  /** Why it is running or waiting: "writing now", "agent open", "working", "waiting for you". */
  reason: string | null;
  /** The state comes from the session's hooks (exact), not from file activity. */
  exact?: boolean;
  /** Paired by a code: listed and followable even in a hidden folder. */
  paired?: boolean;
  /** Consent is recorded for this session and the narrator in force (the picker can skip the pop-up). */
  consented?: boolean;
  repeats?: number;
  saved?: boolean;
  /** How many times it was watched (episodes saved). */
  episodes?: number;
}

export interface Caps {
  /** Narrator spend per session and per server run, in US dollars. */
  narratorUsd: number;
  narratorUsdTotal: number;
  /** Voice credits per session and per server run. */
  voiceCredits: number;
  voiceCreditsTotal: number;
}

export interface HelloMsg {
  /** This viewer's id: the page sends it with every beat. */
  fid: string;
  /** The shared follower's id: every paid call it makes is tagged with it in the ledger. */
  follow: string;
  session: PublicSession;
  persona: string;
  voice: string;
  /** The catalogue key of the voice this follow speaks in (bundled lines, like a room's idle mutters, play in it), or null. */
  voiceKey: string | null;
  /** The dev speaks: prepared lines play their recordings (no key needed), new lines are voiced live with an
   *  ElevenLabs key. false: the voice is off in Settings (subtitles only). */
  voiced: boolean;
  speechRate: number;
  /** The narrator's provider and model, or null when no key is set (the screen still plays). */
  narrator: { provider: string; model: string } | null;
  caps: Caps;
  /** Seconds on the follow's timeline right now: a late viewer starts here. */
  at: number;
  serverTime: number;
  beatTimeoutMs: number;
  saving: boolean;
  /**
   * Consent is recorded for this session and narrator. false: nothing is sent to any
   * model or voice; the screen still plays. The page asks (GET/POST /api/consent); a `consent` event
   * follows when it is given.
   */
  consent: boolean;
}

export interface RecapMsg {
  text: string; midTurn: boolean; waiting: boolean; events: number;
  /** The catch-up the viewer reads: two or three short lines (the task, where it stands, the last notable thing). */
  lines: string[];
  /**
   * The session has a past episode: `text` is the "Previously on…" catch-up of what happened since it
   * ended (epoch ms), over `newEvents` events. A second recap may follow with the cheap summary (source).
   */
  previously?: { since: number; newEvents: number; source: 'local' | 'summary' };
  /** A summary is on its way: the card says so (lines: "Catching up…") and waits for it, with no countdown. */
  pending?: boolean;
}
/** `now`: seconds on the follow's timeline as this was sent. A stamp is never newer than the server's clock (the
 *  transit only makes it look older), so the page keeps its own clock level with the latest one, never behind it. */
export interface CuesMsg { cues: Cue[]; lines: Line[]; now?: number }

export type StatusKind = 'info' | 'ok' | 'gone' | 'error' | 'budget' | 'narrator-off' | 'narrator-break';
export interface StatusMsg { text: string; kind: StatusKind }

/** gone: the page said so · closed: the stream dropped · no-heartbeat: the server backstop · shutdown: the server stops ·
 *  signed-out: a new access token signed this browser out. */
export type StopReason = 'gone' | 'closed' | 'no-heartbeat' | 'shutdown' | 'signed-out';
export interface StoppedMsg { reason: StopReason }

/**
 * Where a follow stands, for the page's stage line: the history read (how many events), catching up on it
 * (one cheap summary call), then live (the agent at work) or waiting (the agent's turn is over: it waits
 * for the boss). Live and waiting ride the timeline: `at` is when the laptop shows the change (seconds on the
 * follow's timeline: waiting once the reply has been typed and sent, live once the first new screen is up), and
 * the page changes its line then.
 */
export type Stage = 'reading' | 'catching-up' | 'live' | 'waiting';
export interface StageMsg { stage: Stage; events?: number; at?: number }

/** Consent was given while following: the narrator starts. */
export interface ConsentMsg { consent: true }

export interface ServerEvents {
  hello: HelloMsg;
  consent: ConsentMsg;
  recap: RecapMsg;
  stage: StageMsg;
  cues: CuesMsg;
  status: StatusMsg;
  stopped: StoppedMsg;
  /** t: the server's wall clock (ms); now: seconds on the follow's timeline (as on `cues`). */
  ping: { t: number; now?: number };
}
export type ServerEventName = keyof ServerEvents;
export type Send = <E extends ServerEventName>(event: E, data: ServerEvents[E]) => void;
