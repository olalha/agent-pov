// The session picker's pure parts (tested): the three states as groups, the meta line and what
// each row offers: running (LIVE) · waiting for you · ended (saved ones replay); a running or
// waiting session that is also saved offers both Watch live and Replay (the words: words.ts).
import type { PublicSession } from '../../../src/types/protocol.ts';
import type { Route } from './route.ts';
import { SERVER_AWAY } from './forms.ts';
import { ACTION } from '../words.ts';

export const HARNESS: Record<string, string> = { claude: 'Claude Code', codex: 'Codex', opencode: 'OpenCode' };

export interface Group { key: 'running' | 'waiting' | 'ended'; title: string; sessions: PublicSession[] }
/** Running, waiting for you, ended; newest first in each; paired ones first within their state. */
export function groupSessions(list: PublicSession[]): Group[] {
  const by = (k: Group['key']) => list.filter(s => s.state === k).sort((a, b) => Number(!!b.paired) - Number(!!a.paired) || b.mtime - a.mtime);
  return [
    { key: 'running', title: 'Running', sessions: by('running') },
    { key: 'waiting', title: 'Waiting for you', sessions: by('waiting') },
    { key: 'ended', title: 'Ended', sessions: by('ended') },
  ];
}

export function ago(ms: number, now: number): string {
  const s = Math.max(0, (now - ms) / 1000);
  if (s < 60) return 'just now';
  if (s < 3600) return `${Math.round(s / 60)} min ago`;
  if (s < 86400) return `${Math.round(s / 3600)} h ago`;
  return `${Math.round(s / 86400)} d ago`;
}

/** How long ago, as a length: "38 min", "2 h", "under a minute". */
function span(ms: number, now: number): string {
  const s = Math.max(0, (now - ms) / 1000);
  return s < 60 ? 'under a minute' : s < 3600 ? `${Math.round(s / 60)} min` : s < 86400 ? `${Math.round(s / 3600)} h` : `${Math.round(s / 86400)} d`;
}
/**
 * "Claude Code · my-app · working now": the harness, the folder and the state in a viewer's words (the group above
 * already says running, waiting or ended). A running session whose agent is open but hasn't written for a while is
 * "quiet for 38 min", never "agent open"; the others say when they last moved. Views are not counted, and "saved"
 * is said by the Replay action, not here.
 */
export function metaLine(s: PublicSession, now: number): string[] {
  const out = [HARNESS[s.harness] || s.harness];
  if (s.project) out.push(s.project);
  if (s.state === 'running') out.push(s.reason === 'agent open' && now - s.mtime >= 60_000 ? `quiet for ${span(s.mtime, now)}` : 'working now');
  else out.push(ago(s.mtime, now));
  if (s.paired) out.push('paired');
  return out;
}

export interface Action { label: string; route: Route; primary: boolean }
export function actionsFor(s: PublicSession): Action[] {
  const live: Route = { kind: 'follow', id: s.id, persona: null, voice: null, autostart: true };
  const replay: Route = { kind: 'replay', id: s.id, at: 0 };
  if (s.state !== 'ended') {
    const a: Action[] = [{ label: ACTION.live, route: live, primary: true }];
    if (s.saved) a.push({ label: ACTION.replay, route: replay, primary: false });
    return a;
  }
  // ended: a saved one replays with no model calls; an unsaved one is read from its file and followed
  return s.saved ? [{ label: ACTION.replay, route: replay, primary: true }] : [{ label: ACTION.catchUp, route: live, primary: true }];
}

// ---------------------------------------------------------------- a session named by its ID (typed, pasted, a link)
/** Where a session's ID is: its file's name (each harness's default folder), or the whole path pasted. */
export const ID_WHERE = "The ID is the session file's name, or paste the file's whole path. Claude Code keeps them in ~/.claude/projects, Codex in ~/.codex/sessions; an OpenCode ID starts with ses_.";
/** Why a session can't be followed from here, in plain words, with the next step. */
export const CANT_FOLLOW = {
  missing: 'No session with that ID on this machine (yet): a new one shows up once its agent has written to it. Check the ID, or try again in a moment.',
  away: SERVER_AWAY,
  'signed-out': 'Signed out: open the link the server printed when it started, then try again.',
} as const;
export type CantFollow = keyof typeof CANT_FOLLOW;
/** An answer's status as a reason the session can't be followed, or null (found, or another answer). */
export function cantFollow(status: number): CantFollow | null {
  return status === 404 ? 'missing' : status === 0 ? 'away' : status === 401 || status === 403 ? 'signed-out' : null;
}

export interface LookUpDeps<T> {
  /** GET /api/consent?id=… (it answers 404 for a session the server can't find). */
  get: () => Promise<{ ok: true; data: T } | { ok: false; status: number; error: string }>;
  sleep: (ms: number) => Promise<void>;
  /** True once the page no longer wants the answer (another pick, the viewer left the screen). */
  stopped: () => boolean;
  /** Called before each quiet retry (the page says it is still looking). */
  onRetry?: (n: number) => void;
  tries?: number; everyMs?: number;
}
/**
 * A session by its ID, before anything else happens to it (the consent pop-up, Pick the dev): found, or the
 * server's last answer. A session the server doesn't know yet is looked for again a few times over ~10 s
 * (a new session's file appears once its agent writes; a typo never does). null: the page stopped asking.
 */
export async function lookUpSession<T>(d: LookUpDeps<T>): Promise<{ ok: true; data: T } | { ok: false; status: number; error: string } | null> {
  const tries = d.tries ?? 4, every = d.everyMs ?? 3000;
  for (let i = 1; ; i++) {
    if (d.stopped()) return null;
    const r = await d.get();
    if (d.stopped()) return null;
    if (r.ok || r.status !== 404 || i >= tries) return r;
    d.onRetry?.(i);
    await d.sleep(every);
  }
}
