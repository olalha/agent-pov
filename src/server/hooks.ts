// Opt-in hooks: an exact signal for where a session stands, from Claude Code, Codex or
// OpenCode. The user adds a snippet to one project (Claude Code and Codex: command hooks; OpenCode: a
// small plugin file); it posts each event to /api/hook?harness=… with the token header. agent-pov never
// writes those files and never installs anything.
//
//   running:          UserPromptSubmit · OpenCode session.status busy or retry
//   waiting for you:  SessionStart, Stop, Notification (Claude Code asks), PermissionRequest (Codex asks)
//                     · OpenCode session.idle, session.status idle, permission.asked, question.asked
//   ended:            SessionEnd · OpenCode session.deleted
//
// The latest state per session is kept in the data folder (a restart keeps it); discovery prefers it
// over file-age guessing, see hookState() for when the file knows better.
import { readFileSync, writeFileSync, renameSync, mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import type { Harness } from '../types/events.ts';
import type { SessionState } from '../types/protocol.ts';
import type { HookSnippet } from '../types/api.ts';

/** Each event's state; an OpenCode session.status carries its status type (`session.status:idle`). */
const STATE: Record<string, SessionState> = {
  SessionStart: 'waiting', UserPromptSubmit: 'running', Stop: 'waiting', SessionEnd: 'ended', Notification: 'waiting', PermissionRequest: 'waiting',
  'session.idle': 'waiting', 'session.status:idle': 'waiting', 'session.status:busy': 'running', 'session.status:retry': 'running',
  'permission.asked': 'waiting', 'question.asked': 'waiting', 'session.deleted': 'ended',
};
/** The events each harness's snippet sends. */
export const SNIPPET_EVENTS: Record<Harness, string[]> = {
  claude: ['SessionStart', 'UserPromptSubmit', 'Stop', 'SessionEnd', 'Notification'],
  codex: ['SessionStart', 'UserPromptSubmit', 'Stop', 'SessionEnd', 'PermissionRequest'],
  opencode: ['session.status', 'session.idle', 'permission.asked', 'question.asked', 'session.deleted'],
};

export interface HookRecord { state: SessionState; event: string; at: number }
export interface ParsedHook { harness: Harness; sessionId: string; event: string; /** The project folder the hook ran in, if sent. */ cwd?: string; /** The session's file, if sent (Codex: how its hook finds the listing). */ path?: string }

const HARNESSES: Harness[] = ['claude', 'codex', 'opencode'];
const SESSION_ID = /^[\w.-]{1,128}$/;

/**
 * A hook's body: Claude Code and Codex send their hook input as it is (hook_event_name, session_id,
 * cwd, transcript_path); the OpenCode plugin sends {event, session_id, status, cwd}. The harness comes
 * from the body or the address (?harness=).
 */
export function parseHook(body: unknown, harnessHint?: string | null): ParsedHook | { error: string } {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return { error: 'a JSON object' };
  const b = body as Record<string, unknown>;
  const name = String(b.event ?? b.hook_event_name ?? '');
  const status = typeof b.status === 'string' ? b.status : (b.status as { type?: unknown } | undefined)?.type;
  const event = name === 'session.status' ? `session.status:${String(status ?? '')}` : name;
  if (!(event in STATE)) return { error: `event: one of ${Object.keys(STATE).join(', ')}` };
  const sid = b.session_id ?? b.sessionID;
  if (typeof sid !== 'string' || !SESSION_ID.test(sid)) return { error: 'session_id: the session\'s id' };
  for (const f of ['cwd', 'transcript_path'] as const) if (b[f] != null && (typeof b[f] !== 'string' || (b[f] as string).length > 2000)) return { error: `${f}: a path` };
  const harness = (b.harness ?? harnessHint ?? 'claude') as Harness;
  if (!HARNESSES.includes(harness)) return { error: `harness: one of ${HARNESSES.join(', ')}` };
  return { harness, sessionId: sid, event, ...(typeof b.cwd === 'string' && b.cwd.startsWith('/') ? { cwd: b.cwd } : {}), ...(typeof b.transcript_path === 'string' && b.transcript_path.startsWith('/') ? { path: b.transcript_path } : {}) };
}

/** The latest hook event per session (by id, and by file when sent), bounded, kept in a file when given one. */
export class HookStates {
  private map = new Map<string, HookRecord>();
  private paths = new Map<string, string>(); // a session file → its key
  private dirs = new Map<string, number>();
  private max: number; private now: () => number; private file: string | null; private timer: ReturnType<typeof setTimeout> | null = null;
  constructor({ max = 2000, now = () => Date.now(), file = null }: { max?: number; now?: () => number; file?: string | null } = {}) {
    this.max = max; this.now = now; this.file = file;
    if (file) {
      try {
        const d = JSON.parse(readFileSync(file, 'utf8')) as { states?: Array<[string, HookRecord]>; paths?: Array<[string, string]>; dirs?: Array<[string, number]> };
        const fresh = (r: HookRecord) => this.now() - r.at < HOOK_WAITING_MS; // older ones would be ignored anyway
        for (const [k, r] of d.states ?? []) if (r && STATE[r.event] && fresh(r)) this.map.set(k, r);
        for (const [p, k] of d.paths ?? []) if (this.map.has(k)) this.paths.set(p, k);
        for (const [c, at] of d.dirs ?? []) this.dirs.set(c, at);
      } catch { /* none yet, or unreadable: start empty */ }
    }
  }
  record(h: ParsedHook): HookRecord {
    const k = `${h.harness}:${h.sessionId}`, r: HookRecord = { state: STATE[h.event]!, event: h.event, at: this.now() };
    this.map.delete(k); this.map.set(k, r);
    if (h.path) { this.paths.delete(h.path); this.paths.set(h.path, k); }
    while (this.map.size > this.max) this.map.delete(this.map.keys().next().value!);
    while (this.paths.size > this.max) this.paths.delete(this.paths.keys().next().value!);
    if (h.cwd) { this.dirs.delete(h.cwd); this.dirs.set(h.cwd, r.at); while (this.dirs.size > 200) this.dirs.delete(this.dirs.keys().next().value!); }
    this.save();
    return r;
  }
  /** Project folders whose hooks posted (the Setup page's "hooks installed"). */
  projects(): Array<{ cwd: string; at: number }> { return [...this.dirs].map(([cwd, at]) => ({ cwd, at })).sort((a, b) => b.at - a.at); }
  /** A session's latest hook state, by its id, else by its file (a Codex hook names the session file). */
  get(harness: Harness, sessionId: string, path?: string): HookRecord | null {
    const byPath = path ? this.paths.get(path) : undefined;
    return this.map.get(`${harness}:${sessionId}`) ?? (byPath ? this.map.get(byPath) ?? null : null);
  }
  get size(): number { return this.map.size; }
  /** Written half a second after the last change, atomically. */
  private save(): void {
    if (!this.file || this.timer) return;
    this.timer = setTimeout(() => { this.timer = null; this.flush(); }, 500);
    this.timer.unref?.();
  }
  flush(): void {
    if (!this.file) return;
    if (this.timer) { clearTimeout(this.timer); this.timer = null; }
    try {
      mkdirSync(dirname(this.file), { recursive: true });
      const tmp = `${this.file}.${process.pid}.tmp`;
      writeFileSync(tmp, JSON.stringify({ states: [...this.map], paths: [...this.paths], dirs: [...this.dirs] }), { mode: 0o600 });
      renameSync(tmp, this.file);
    } catch { /* the state stays in memory */ }
  }
}

/** Writes after the hook event, by this much, count as the file's own news. */
export const HOOK_SLACK_MS = 5000;
/** Running by hooks, with no event and no write for this long: the agent likely died mid-turn. */
export const HOOK_RUNNING_MS = 2 * 3600e3;
/** Waiting by hooks, with nothing for this long: the SessionEnd was likely missed. */
export const HOOK_WAITING_MS = 24 * 3600e3;

/**
 * The hook's state for a session, or null when the file knows better: a write well after the event
 * that shows a later turn (a missed hook: the server was down), or a long silence.
 */
export function hookState(h: HookRecord | null, file: { mtime: number; raw: 'working' | 'waiting' }, now: number): SessionState | null {
  if (!h) return null;
  const newer = file.mtime > h.at + HOOK_SLACK_MS;
  if (newer && (h.state === 'ended' || (h.state === 'running' && file.raw === 'waiting') || (h.state === 'waiting' && file.raw === 'working'))) return null;
  const quiet = now - Math.max(h.at, file.mtime);
  if (h.state === 'running' && quiet > HOOK_RUNNING_MS) return null;
  if (h.state === 'waiting' && quiet > HOOK_WAITING_MS) return null;
  return h.state;
}

/** A POSIX shell single-quoted word. */
export const shq = (s: string): string => `'${s.replace(/'/g, `'\\''`)}'`;

/**
 * The hook command (Claude Code, Codex): curl posts the hook's input as it is, prints nothing (a
 * SessionStart or UserPromptSubmit hook's output would land in the agent's context), gives up after 2 s,
 * and always exits 0, so a stopped agent-pov never blocks the agent. The token is read from its file
 * each time, so the project holds nothing secret; `token` puts it inline instead (when that file isn't
 * reachable, e.g. the server runs in a container).
 */
export function hookCommand({ port, tokenPath, token, harness = 'claude' }: { port: number; tokenPath: string; token?: string; harness?: Harness }): string {
  const auth = token ? `-H ${shq(`X-POV-Token: ${token}`)}` : `-H "X-POV-Token: $(cat ${shq(tokenPath)})"`;
  return `curl -s -o /dev/null -m 2 -X POST -H 'Content-Type: application/json' ${auth} --data-binary @- ${shq(`http://127.0.0.1:${port}/api/hook?harness=${harness}`)} || true`;
}

/** The OpenCode plugin: subscribes to the session events and posts them (OpenCode's plugin API v2). */
export function openCodePlugin({ port, tokenPath, token }: { port: number; tokenPath: string; token?: string }): string {
  const tokenLine = token ? `const token = () => ${JSON.stringify(token)}` : `const token = () => { try { return readFileSync(${JSON.stringify(tokenPath)}, 'utf8').trim() } catch { return '' } }`;
  return `// agent-pov: tells agent-pov on this machine where this project's sessions stand (working, waiting for
// you, ended). Remove this file to stop. It sends only the event, the session id, its status and the folder.
import { readFileSync } from 'node:fs'
const url = ${JSON.stringify(`http://127.0.0.1:${port}/api/hook?harness=opencode`)}
${tokenLine}
const types = ${JSON.stringify(SNIPPET_EVENTS.opencode)}

export default {
  id: 'agent-pov',
  async setup(ctx) {
    const controller = new AbortController()
    void (async () => {
      try {
        for await (const event of ctx.event.subscribe({ types, signal: controller.signal })) {
          const p = event.properties || {}
          const body = { event: event.type, session_id: p.sessionID || p.info?.id, status: p.status?.type, cwd: ctx.location?.directory }
          fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-POV-Token': token() }, body: JSON.stringify(body), signal: AbortSignal.timeout(2000) }).catch(() => {})
        }
      } catch { /* stopped */ }
    })()
    return () => controller.abort()
  },
}
`;
}

export function hookSnippet({ cwd, port, tokenPath, token, allowed, harness = 'claude' }: { cwd: string; port: number; tokenPath: string; token?: string; allowed: boolean; harness?: Harness }): HookSnippet {
  const dir = cwd.replace(/\/+$/, '');
  const secret = token ? 'The snippet holds the access token: keep that file private.' : 'It reads the access token from its file each time: nothing secret goes into the project.';
  const tail = ['agent-pov never writes this file and never installs anything; remove it to stop.', ...(allowed ? [] : ['This folder is hidden (Settings, hidden folders): its sessions are not listed unless you pair one.'])];
  if (harness === 'opencode') {
    return { cwd, harness, file: `${dir}/.opencode/plugins/agent-pov.js`, allowed, settings: null, text: openCodePlugin({ port, tokenPath, token }),
      note: ['Save this as that file (OpenCode loads plugins from .opencode/plugins; ~/.config/opencode/plugins works for every project).', secret, ...tail].join(' ') };
  }
  const command = hookCommand({ port, tokenPath, token, harness });
  const settings: NonNullable<HookSnippet['settings']> = { hooks: {} };
  for (const e of SNIPPET_EVENTS[harness]) settings.hooks[e] = [{ hooks: [{ type: 'command', command, timeout: 5 }] }];
  const where = harness === 'codex'
    ? ['Merge these hooks into this project\'s .codex/hooks.json (or ~/.codex/hooks.json for every project).', 'Codex runs new hooks only after you review them: type /hooks in Codex once.']
    : ['Merge these hooks into this project\'s .claude/settings.local.json (Claude Code keeps that file out of git; .claude/settings.json works too, but is usually committed).'];
  return { cwd, harness, file: harness === 'codex' ? `${dir}/.codex/hooks.json` : `${dir}/.claude/settings.local.json`, allowed, settings, text: JSON.stringify(settings, null, 2), note: [...where, secret, ...tail].join(' ') };
}
