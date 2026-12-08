// Session discovery across harnesses, for the picker. Read-only and local: it lists every session of
// every harness on this machine (except hidden folders), titles each by its first human prompt,
// redacted and shortened, and never calls a model. Nothing it reads leaves the machine: the narrator
// sees a session only after consent (src/server/consent.ts).
//
//   const d = createDiscovery({ claudeRoot, codexRoot, opencodeData, hide, redact });
//   d.list()          → { sessions: [PublicSession], harnesses: { claude: {available, note}, … } }
//   d.resolve(input)  → entry (with private source info) | null    (an id, a bare UUID, or a pasted path)
//
// id     claude:<project-dir>/<uuid> · codex:<uuid> · opencode:<ses_id>
// state  running  the agent is mid-turn: written in the last 2 min, or its harness process is open
//        waiting  it answered (or asked) and the session is still open: its process is running, or the
//                 last event is under 45 min old
//        ended    closed, or quiet past that window
//        With hooks (src/server/hooks.ts) the state is exact (`exact: true`): running from the prompt to
//        Stop, waiting until SessionEnd; the file wins only when it shows a later turn (a missed hook).
// Hidden folders (Settings `hiddenFolders`, POV_HIDE): their sessions are neither listed nor resolved.
// An `allow` list from an older settings file still narrows the listing to those folders.
// Pairing (src/server/pairing.ts): search() looks for a code in what the human typed, in every session
// folder (the code is the consent); pair() then lists and follows that one session, even when hidden.
// Process checks read /proc for this user's harness processes: they work only when the server runs on
// the same host as the agent (not inside a container).
import { readdirSync, statSync, existsSync, openSync, readSync, closeSync, readFileSync, readlinkSync, mkdirSync, writeFileSync, renameSync } from 'node:fs';
import { join, basename, resolve, dirname } from 'node:path';
import { homedir } from 'node:os';
import { DatabaseSync } from 'node:sqlite';
import type { Harness, Reader, Redact } from '../types/events.ts';
import type { PublicSession, SessionState } from '../types/protocol.ts';
import { parseRows, type Row } from '../readers/text.ts';
import { claudeFirstPrompt, claudeUserTexts } from '../readers/claude.ts';
import { codexMeta, codexFirstPrompt, codexUserTexts } from '../readers/codex.ts';
import { openReader } from '../readers/index.ts';
import { hookState, type HookStates } from './hooks.ts';

/** A first prompt as a title: one line, without markdown marks (a heading's #, **bold**, `code`, a quote's >, a list's -). */
export const readableTitle = (t: string): string => t.replace(/\*\*|__|`/g, '').replace(/\[([^\]\n]+)\]\([^)\s]+\)/g, '$1').replace(/(^|[\s(])[*_]([^*_\s](?:[^*_\n]*[^*_\s])?)[*_](?=[\s.,;:!?)]|$)/g, '$1$2').replace(/^\s*(?:#{1,6}\s+|>\s+|[-*+]\s+)/, '').replace(/\s+/g, ' ').trim();
/** A saved session's title as the Library and the picker show it: plain words (titles stored by older versions
 * kept the prompt's markdown marks); a placeholder or nothing reads "Untitled session". */
export const savedTitle = (t: unknown): string => {
  const s = readableTitle(String(t ?? ''));
  return !s || /^\(no prompt yet\)$/i.test(s) ? 'Untitled session' : s;
};

export const ACTIVE_MS = 2 * 60 * 1000;
export const WAITING_MS = 45 * 60 * 1000;
const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i;
/** A path as Claude Code names its project dirs: every non-alphanumeric character → '-'. */
export const dirName = (cwd: string): string => String(cwd || '').replace(/[^A-Za-z0-9]/g, '-');

export interface Folders {
  list: string[];
  /** A Claude Code project dir name (lossy: '/', '.' and '-' all read as '-'), on a '-' boundary. */
  dir(d: string): boolean;
  /** A working directory: the folder itself or anything under it. */
  cwd(cwd: string | null | undefined): boolean;
  paths(): string[];
}

/** A set of folders (absolute paths; "~" is the home folder): hidden ones, or the legacy allow-list. */
export function makeFolders(folders: string[] | string | null | undefined, home = homedir()): Folders {
  const raw = Array.isArray(folders) ? folders : String(folders || '').split(',');
  const list = [...new Set(raw.map(s => s.trim()).filter(Boolean).map(s => (s === '~' ? home : s.startsWith('~/') ? join(home, s.slice(2)) : s)).filter(s => s.startsWith('/')).map(s => resolve(s)))];
  const dirs = list.map(dirName);
  return {
    list,
    dir: (d) => dirs.some(p => d === p || d.startsWith(p + '-')),
    cwd: (cwd) => !!cwd && list.some(p => cwd === p || cwd.startsWith(p.endsWith('/') ? p : p + '/')),
    paths: () => list,
  };
}

function readHead(path: string, bytes = 512 * 1024): string {
  const fd = openSync(path, 'r');
  try { const buf = Buffer.alloc(bytes); const n = readSync(fd, buf, 0, bytes, 0); const s = buf.subarray(0, n).toString('utf8'); return n < bytes ? s : s.slice(0, s.lastIndexOf('\n') + 1); }
  finally { closeSync(fd); }
}
function readTail(path: string, size: number, bytes = 96 * 1024): string {
  const fd = openSync(path, 'r');
  try { const start = Math.max(0, size - bytes); const buf = Buffer.alloc(size - start); const n = readSync(fd, buf, 0, buf.length, start); const s = buf.subarray(0, n).toString('utf8'); return start ? s.slice(s.indexOf('\n') + 1) : s; }
  finally { closeSync(fd); }
}

// ---- where a session stands, from its last rows: working (mid-turn) or waiting (turn over / a question) ----
type RawState = 'working' | 'waiting';
export function claudeState(rows: Row[]): RawState {
  for (let i = rows.length - 1; i >= 0; i--) {
    const r = rows[i];
    if (r?.isSidechain) continue;
    if (r?.type === 'system' && r.subtype === 'turn_duration') return 'waiting';
    if (r?.type === 'assistant') {
      const c: Row[] = Array.isArray(r.message?.content) ? r.message.content : [];
      if (c.some(b => b.type === 'tool_use' && b.name === 'AskUserQuestion')) return 'waiting';
      if (c.some(b => b.type === 'tool_use')) return 'working';
      return r.message?.stop_reason === 'end_turn' ? 'waiting' : 'working';
    }
    if (r?.type === 'user' || (r?.type === 'attachment' && r.attachment?.type === 'queued_command')) return 'working';
  }
  return 'waiting';
}
export function codexState(rows: Row[]): RawState {
  for (let i = rows.length - 1; i >= 0; i--) {
    const p = rows[i]?.payload;
    if (rows[i]?.type !== 'event_msg' && rows[i]?.type !== 'response_item') continue;
    if (p?.type === 'task_complete' || p?.type === 'turn_aborted') return 'waiting';
    if (p?.type === 'function_call' && p.name === 'request_user_input') return 'waiting';
    if (p?.type === 'task_started' || rows[i]?.type === 'response_item') return 'working';
  }
  return 'waiting';
}

// ---- harness processes of this user, by working directory (host only; best effort) ----
const PROC_RE = /(^|\/)(claude|codex|opencode)(\.exe|\.js)?$/;
export function harnessProcesses(procRoot = '/proc', uid: number | undefined = process.getuid?.()): Map<string, Set<string>> {
  const out = new Map<string, Set<string>>(); // cwd → harnesses
  let pids: string[]; try { pids = readdirSync(procRoot).filter(p => /^\d+$/.test(p)); } catch { return out; }
  for (const pid of pids) {
    try {
      if (uid != null && statSync(join(procRoot, pid)).uid !== uid) continue;
      const argv = readFileSync(join(procRoot, pid, 'cmdline'), 'utf8').split('\0').filter(Boolean);
      const hit = argv.slice(0, 3).map(a => a.match(PROC_RE)).find(Boolean);
      if (!hit) continue;
      const cwd = readlinkSync(join(procRoot, pid, 'cwd'));
      if (!out.has(cwd)) out.set(cwd, new Set());
      out.get(cwd)!.add(hit[2]!);
    } catch { /* gone, or not ours */ }
  }
  return out;
}

// rows where the agent did something (a tool call, a reply); 0 = the boss asked, nothing happened yet
const agentActs = (rows: Row[], isAct: (r: Row) => boolean) => rows.reduce((n, r) => n + (r && isAct(r) ? 1 : 0), 0);

/** A session file holding a pairing code in a human message. */
export interface SearchHit {
  needle: string;
  id: string;
  harness: Harness;
  native: string;
  path: string;
  /** Claude Code: the project dir name. OpenCode: the session id. */
  dir?: string;
  sessionId?: string;
  mtime: number;
}

/** A discovered session, with the private bits (paths) that never leave the server. */
export interface Entry extends PublicSession {
  native: string;
  cwd: string | null;
  acts: number;
  raw: RawState;
  source: { harness: Harness; path: string; sessionId?: string };
}

export interface DiscoveryOptions {
  claudeRoot?: string | null;
  codexRoot?: string | null;
  /** OpenCode's data dir (holding opencode.db), or null. */
  opencodeData?: string | null;
  /** Folders whose sessions are never listed (Settings `hiddenFolders`, POV_HIDE). */
  hide?: Folders | string[] | string;
  /** An older settings file's allow-list: when not empty, only these folders are listed. */
  only?: Folders | string[] | string;
  /** At most this many newest session files per harness are read for the listing. */
  maxScan?: number;
  redact?: Redact;
  procRoot?: string;
  /** Hook events per session: exact states. */
  hooks?: HookStates | null;
  /** Where the paired sessions are kept, so a restart keeps them (the data folder's paired-sessions.json), or null. */
  pairedFile?: string | null;
  now?: () => number;
  waitingMs?: number;
  log?: (...a: unknown[]) => void;
}

export interface Discovery {
  harnesses(): Record<Harness, { available: boolean; note?: string | null }>;
  list(opts?: { limit?: number }): { sessions: PublicSession[]; harnesses: ReturnType<Discovery['harnesses']> };
  ids(): Set<string>;
  resolve(input: string): Entry | null;
  find(input: string): Entry | null;
  reader(entry: Entry, opts?: { redact?: Redact; onError?: (m: string) => void }): Reader;
  pub(entry: Entry): PublicSession;
  /** Hidden folders (or the legacy allow-list) changed in Settings: what is listed follows at once. */
  setFolders(f: { hide?: string[]; only?: string[] }): void;
  /** Forget cached entries (the redactor learned a new key: titles are made again). */
  invalidate(): void;
  /** Are this working directory's sessions listed (not in a hidden folder)? */
  visible(cwd: string): boolean;
  /**
   * Sessions changed since `since` (epoch ms) in ANY folder whose human messages hold one of the
   * needles (as a whole word, any case). Newest first; at most `maxFiles` files are read.
   */
  search(needles: string[], since: number, opts?: { maxFiles?: number }): SearchHit[];
  /** List and follow this session from now on, even in a hidden folder. */
  pair(hit: SearchHit): void;
  close(): void;
}

const asFolders = (f: Folders | string[] | string | undefined): Folders => (typeof f === 'object' && !Array.isArray(f) ? f : makeFolders(f));

export function createDiscovery({ claudeRoot = null, codexRoot = null, opencodeData = null, hide, only, maxScan = 300, redact = (s) => s, procRoot = '/proc', hooks = null, pairedFile = null, now = () => Date.now(), waitingMs = WAITING_MS, log = () => {} }: DiscoveryOptions): Discovery {
  let H = asFolders(hide), O = asFolders(only);
  // a Claude Code dir name is lossy ('/', '.' and '-' all read '-'): a hidden folder errs toward hiding
  const A = {
    dir: (d: string) => !H.dir(d) && (!O.list.length || O.dir(d)),
    cwd: (cwd: string | null | undefined) => !(cwd && H.cwd(cwd)) && (!O.list.length || O.cwd(cwd)),
    /** Claude Code: the dir name already passed; the cwd it recorded can still be hidden. */
    hiddenCwd: (cwd: string | null | undefined) => !!cwd && H.cwd(cwd),
  };
  const cache = new Map<string, { sig: string; info: Entry | null }>(); // path → entry
  const codexIndex = new Map<string, string>(); // codex id → path
  let ocdb: DatabaseSync | null = null, ocPath: string | null = null, procCache = { at: 0, map: new Map<string, Set<string>>() };
  const paired = new Map<string, SearchHit>(); // entry id → where it lives
  // paired sessions outlive a restart: kept in a file, read back while their session file still exists
  if (pairedFile) {
    try { for (const h of JSON.parse(readFileSync(pairedFile, 'utf8')) as SearchHit[]) if (h?.id && h.path && existsSync(h.path)) paired.set(h.id, h); }
    catch { /* none yet */ }
  }
  const savePaired = () => {
    if (!pairedFile) return;
    try { mkdirSync(dirname(pairedFile), { recursive: true }); const tmp = `${pairedFile}.${process.pid}.tmp`; writeFileSync(tmp, JSON.stringify([...paired.values()]), { mode: 0o600 }); renameSync(tmp, pairedFile); } catch { /* kept in memory */ }
  };
  const project = (cwd: string) => redact(String(cwd || '')).replace(/^\/home\/[^/]+/, '~');
  /** The first prompt, made readable (tags and markdown marks out, redacted, one line, at most 90 characters); without one, where it works. */
  const title = (t: unknown, where?: string, acted = false) => {
    const s = redact(readableTitle(String(t || '').replace(/<[^>]+>[\s\S]*?<\/[^>]+>/g, ''))).trim();
    if (s) return s.length > 90 ? s.slice(0, 89) + '…' : s;
    return where ? `${acted ? 'Working' : 'A new session'} in ${where}` : 'A new session';
  };
  const procs = () => { if (now() - procCache.at > 3000) procCache = { at: now(), map: harnessProcesses(procRoot) }; return procCache.map; };

  function opencodeDB(): DatabaseSync | null {
    if (!opencodeData) return null;
    const f = join(opencodeData, 'opencode.db');
    if (!existsSync(f)) return null;
    if (!ocdb || ocPath !== f) { try { ocdb = new DatabaseSync(f, { readOnly: true }); ocPath = f; } catch (e) { log('opencode db:', (e as Error).message); return null; } }
    return ocdb;
  }
  const harnesses = () => ({
    claude: { available: !!claudeRoot && existsSync(claudeRoot) },
    codex: { available: !!codexRoot && existsSync(codexRoot) },
    opencode: { available: !!opencodeDB(), note: opencodeDB() ? null : 'OpenCode: run agent-pov on the same machine' },
  });
  const blank = { state: 'ended' as SessionState, reason: null };

  // ---- Claude Code ----
  function claudeEntries(): Entry[] {
    const out: Entry[] = [];
    if (!claudeRoot || !existsSync(claudeRoot)) return out;
    const files: Array<{ path: string; dir: string; mtime: number }> = [];
    for (const dir of readdirSync(claudeRoot)) {
      if (!A.dir(dir)) continue;
      let ls: string[]; try { ls = readdirSync(join(claudeRoot, dir)).filter(f => f.endsWith('.jsonl')); } catch { continue; }
      for (const f of ls) { try { files.push({ path: join(claudeRoot, dir, f), dir, mtime: statSync(join(claudeRoot, dir, f)).mtimeMs }); } catch { /* gone */ } }
    }
    // the newest files only: a machine may hold thousands of old sessions
    for (const f of files.sort((a, b) => b.mtime - a.mtime).slice(0, maxScan)) { const e = claudeEntry(f.path, f.dir); if (e && !A.hiddenCwd(e.cwd)) out.push(e); }
    for (const p of paired.values()) if (p.harness === 'claude' && !out.some(e => e.id === p.id)) { const e = claudeEntry(p.path, p.dir!); if (e) out.push(e); }
    return out;
  }
  function claudeEntry(path: string, dir: string): Entry | null {
    let st; try { st = statSync(path); } catch { return null; }
    const sig = `${st.size}:${st.mtimeMs}`;
    let c = cache.get(path);
    if (!c || c.sig !== sig) {
      let t: string | null = null, raw: RawState = 'waiting', cwd: string | null = null, acts = 0;
      try {
        const rows = parseRows(readHead(path, 200 * 1024));
        t = claudeFirstPrompt(rows); cwd = rows.find(r => r.cwd)?.cwd || null;
        const tail = parseRows(readTail(path, st.size));
        raw = claudeState(tail);
        const act = (r: Row) => r.type === 'assistant' && !r.isSidechain;
        acts = agentActs(rows, act) || agentActs(tail, act);
      } catch (e) { log('claude head:', (e as Error).message); }
      const native = basename(path, '.jsonl');
      c = { sig, info: { harness: 'claude', id: `claude:${dir}/${native}`, native, cwd, project: cwd ? project(cwd) : dir.replace(/^-(?:home|Users)-[^-]+-/, '~/').replace(/-/g, '/'), title: title(t, cwd ? project(cwd) : undefined, acts > 0), raw, acts, mtime: st.mtimeMs, size: st.size, ...blank, source: { harness: 'claude', path } } };
      cache.set(path, c);
    }
    return c.info;
  }

  // ---- Codex ----
  function codexFiles(): string[] {
    const out: string[] = [];
    if (!codexRoot || !existsSync(codexRoot)) return out;
    const walk = (d: string, depth: number) => { let ls; try { ls = readdirSync(d, { withFileTypes: true }); } catch { return; } for (const x of ls) { if (x.isDirectory() && depth < 3) walk(join(d, x.name), depth + 1); else if (x.isFile() && /^rollout-.*\.jsonl$/.test(x.name)) out.push(join(d, x.name)); } };
    walk(codexRoot, 0);
    return out;
  }
  /** The newest rollouts (by modification time), at most maxScan, and every paired one. */
  function codexRecent(): string[] {
    const files = codexFiles().map(path => { try { return { path, mtime: statSync(path).mtimeMs }; } catch { return null; } }).filter((x): x is { path: string; mtime: number } => !!x);
    const keep = files.sort((a, b) => b.mtime - a.mtime).slice(0, maxScan).map(f => f.path);
    for (const p of paired.values()) if (p.harness === 'codex' && !keep.includes(p.path)) keep.push(p.path);
    return keep;
  }
  function codexEntry(path: string): Entry | null {
    let st; try { st = statSync(path); } catch { return null; }
    const sig = `${st.size}:${st.mtimeMs}`;
    let c = cache.get(path);
    if (!c || c.sig !== sig) {
      let info: Entry | null = null;
      try {
        const rows = parseRows(readHead(path));
        const m = codexMeta(rows);
        const id = m.id || (basename(path).match(UUID) || [])[0];
        if (id) codexIndex.set(id, path);
        // a colleague's own rollout belongs to its parent session; hidden folders are never listed
        if (id && !m.parent && (A.cwd(m.cwd) || paired.has(`codex:${id}`))) {
          const tail = parseRows(readTail(path, st.size));
          const act = (r: Row) => r.type === 'response_item' && (r.payload?.type === 'function_call' || r.payload?.type === 'custom_tool_call' || (r.payload?.type === 'message' && r.payload.role === 'assistant'));
          info = { harness: 'codex', id: `codex:${id}`, native: id, cwd: m.cwd, project: project(m.cwd || ''), title: title(codexFirstPrompt(rows), project(m.cwd || '') || undefined, agentActs(tail, act) > 0), raw: codexState(tail), acts: agentActs(rows, act) || agentActs(tail, act), mtime: st.mtimeMs, size: st.size, ...blank, source: { harness: 'codex', path } };
        }
      } catch (e) { log('codex head:', (e as Error).message); }
      c = { sig, info };
      cache.set(path, c);
    }
    return c.info;
  }

  // ---- OpenCode (SQLite; only the session/message/part tables; hidden folders left out) ----
  function opencodeEntries(): Entry[] {
    const db = opencodeDB(); if (!db) return [];
    const out: Entry[] = [];
    try {
      const rows = db.prepare('SELECT id, directory, title, time_created, time_updated FROM session WHERE parent_id IS NULL AND time_archived IS NULL ORDER BY time_updated DESC LIMIT ?').all(Math.min(maxScan, 1000)) as Row[];
      for (const s of rows) if (A.cwd(s.directory)) out.push(opencodeEntry(db, s));
      for (const p of paired.values()) {
        if (p.harness !== 'opencode' || out.some(e => e.native === p.sessionId)) continue;
        const s = db.prepare('SELECT id, directory, title, time_created, time_updated FROM session WHERE id = ?').get(p.sessionId!) as Row;
        if (s) out.push(opencodeEntry(db, s));
      }
    } catch (e) { log('opencode list:', (e as Error).message); }
    return out;
  }
  function opencodeEntry(db: DatabaseSync, s: Row): Entry {
    // first prompt and where the session stands: its first user text, its last message
    const firstText = db.prepare("SELECT p.data FROM part p JOIN message m ON m.id = p.message_id WHERE p.session_id = ? AND json_extract(m.data, '$.role') = 'user' AND json_extract(p.data, '$.type') = 'text' ORDER BY m.time_created, p.id LIMIT 1").get(s.id) as Row;
    const last = db.prepare('SELECT data FROM message WHERE session_id = ? ORDER BY time_created DESC, id DESC LIMIT 1').get(s.id) as Row;
    let t: string | null = null, raw: RawState = 'waiting';
    try { t = JSON.parse(firstText?.data || '{}').text?.replace(/^"([\s\S]*)"$/, '$1'); } catch { /* none */ }
    try { const m = JSON.parse(last?.data || '{}'); raw = m.role === 'user' || !m.time?.completed || m.finish === 'tool-calls' ? 'working' : 'waiting'; } catch { /* keep */ }
    const acts = (db.prepare("SELECT COUNT(*) AS n FROM message WHERE session_id = ? AND json_extract(data, '$.role') = 'assistant'").get(s.id) as Row)?.n || 0;
    return { harness: 'opencode', id: `opencode:${s.id}`, native: s.id, cwd: s.directory, project: project(s.directory), title: title(t || s.title, project(s.directory) || undefined, acts > 0), raw, acts, mtime: s.time_updated, size: 0, ...blank, source: { harness: 'opencode', path: ocPath!, sessionId: s.id } };
  }

  /** running · waiting · ended, decided per call (the cached entry keeps what its rows said). */
  function decorate(list: Entry[]): Entry[] {
    const p = procs(), t = now();
    // the newest session per (harness, cwd) gets the running process
    const newest = new Map<string, Entry>();
    for (const e of list) { const k = `${e.harness}|${e.cwd}`; if (!newest.has(k) || newest.get(k)!.mtime < e.mtime) newest.set(k, e); }
    for (const e of list) {
      const recent = t - e.mtime < ACTIVE_MS;
      const isNewest = newest.get(`${e.harness}|${e.cwd}`) === e;
      const open = !!e.cwd && isNewest && !!p.get(e.cwd)?.has(e.harness);
      // waiting for you: at least one agent reply, the newest in its folder, and still recent (or still open)
      const waitingRecent = e.raw === 'waiting' && e.acts > 0 && isNewest && t - e.mtime < waitingMs;
      if (e.raw === 'working' && (recent || open)) { e.state = 'running'; e.reason = recent ? 'writing now' : 'agent open'; }
      else if (e.raw === 'waiting' && (open || waitingRecent)) { e.state = 'waiting'; e.reason = 'waiting for you'; }
      else { e.state = 'ended'; e.reason = null; }
      // the session's own hooks know better than file age (unless the file shows a later turn)
      e.paired = paired.has(e.id);
      const exact = hookState(hooks?.get(e.harness, e.native, e.source?.path) ?? null, e, t);
      e.exact = !!exact;
      if (exact) { e.state = exact; e.reason = exact === 'running' ? 'working' : exact === 'waiting' ? 'waiting for you' : null; }
    }
    return list;
  }

  const pub = ({ source: _s, cwd: _c, native: _n, raw: _r, acts: _a, ...e }: Entry): PublicSession => e;
  const all = () => decorate([...claudeEntries(), ...codexRecent().map(codexEntry).filter((e): e is Entry => !!e), ...opencodeEntries()]);
  const rank: Record<SessionState, number> = { running: 2, waiting: 1, ended: 0 };
  const d: Discovery = {
    harnesses,
    // the picker: sessions where the agent did something (an empty or never-answered session is noise),
    // repeats of one first ask in one folder folded into one row (the newest, or the live one) with a count
    list({ limit = 40 } = {}) {
      const sorted = all().filter(e => e.acts > 0 || e.state !== 'ended' || e.paired).sort((a, b) => (rank[b.state] - rank[a.state]) || (b.mtime - a.mtime));
      const rows = new Map<string, PublicSession>();
      for (const e of sorted) {
        const k = `${e.cwd || e.project}|${e.title}`;
        const row = rows.get(k);
        if (row) row.repeats = (row.repeats || 1) + 1; else rows.set(k, { ...pub(e), repeats: 1 });
      }
      return { sessions: [...rows.values()].slice(0, limit), harnesses: harnesses() };
    },
    // every id discovery knows (listed or folded): saved sessions outside it have lost their files (or are hidden)
    ids() { return new Set(all().map(e => e.id)); },
    // an id from the picker, a bare UUID / ses_ id, or a pasted path to a session file (with its state)
    resolve(input) {
      const e = d.find(input);
      return e ? (all().find(x => x.id === e.id) || e) : null;
    },
    find(input) {
      const s = String(input || '').trim();
      if (!s || s.length > 600) return null;
      let m: RegExpMatchArray | null;
      const byId = (id: string) => all().find(e => e.id === id) || null;
      if ((m = s.match(/^claude:([\w.-]+)\/([\w.-]+)$/)) || (m = s.match(/^(-[\w.-]+)\/([\w-]+)$/))) {
        const pairedHere = paired.has(`claude:${m[1]}/${m[2]}`);
        if ((!A.dir(m[1]!) && !pairedHere) || /\.\./.test(m[1]! + m[2]!) || !claudeRoot) return null;
        const e = claudeEntry(join(claudeRoot, m[1]!, `${m[2]}.jsonl`), m[1]!);
        return e && (pairedHere || !A.hiddenCwd(e.cwd)) ? e : null;
      }
      if ((m = s.match(/^codex:([\w-]+)$/))) {
        // by the id in the file name first (no read), then by what the heads say
        let p = codexIndex.get(m[1]!) || codexFiles().find(f => basename(f).endsWith(`${m![1]}.jsonl`));
        if (!p) { all(); p = codexIndex.get(m[1]!); }
        return p ? codexEntry(p) : null;
      }
      if ((m = s.match(/^opencode:(ses_\w+)$/)) || (m = s.match(/^(ses_\w+)$/))) return byId(`opencode:${m[1]}`);
      // a pasted path: Claude Code's or Codex's own layout, wherever it was mounted
      if ((m = s.match(/\.claude\/projects\/([\w.-]+)\/([\w-]+)\.jsonl$/))) return d.find(`claude:${m[1]}/${m[2]}`);
      if ((m = s.match(/rollout-[^/]*?(\w{8}-\w{4}-\w{4}-\w{4}-\w{12})\.jsonl$/))) return d.find(`codex:${m[1]}`);
      // a bare UUID: Claude Code first, then Codex (any age: by the file name, not the listing)
      if ((m = s.match(new RegExp(`^${UUID.source}$`, 'i')))) {
        const u = m[0];
        if (claudeRoot && existsSync(claudeRoot)) for (const dir of readdirSync(claudeRoot)) if (existsSync(join(claudeRoot, dir, `${u}.jsonl`))) { const e = d.find(`claude:${dir}/${u}`); if (e) return e; }
        return d.find(`codex:${u}`);
      }
      return null;
    },
    reader(entry, { redact: r = redact, onError } = {}) {
      const src = entry.source;
      if (src.harness === 'opencode') return openReader({ harness: 'opencode', path: src.path, db: opencodeDB(), sessionId: src.sessionId }, { redact: r, onError });
      return openReader({ harness: src.harness, path: src.path }, { redact: r, onError });
    },
    pub,
    // cached entries remember whether their folder was listed (codex): forget them
    setFolders(f) { if (f.hide) H = makeFolders(f.hide); if (f.only) O = makeFolders(f.only); d.invalidate(); },
    invalidate() { cache.clear(); codexIndex.clear(); },
    visible: (cwd) => A.cwd(cwd),
    search(needles, since, { maxFiles = 400 } = {}) {
      const want = needles.map(n => ({ n, re: new RegExp(`(^|[^A-Za-z0-9])${n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}($|[^A-Za-z0-9])`, 'i') }));
      const found = (texts: string[], pre: typeof want) => pre.filter(w => texts.some(t => w.re.test(t))).map(w => w.n);
      const hits: SearchHit[] = [];
      // the JSONL harnesses: recent files only, the tail only, the raw text first (cheap), then the rows
      const files: Array<{ path: string; mtime: number; size: number; harness: 'claude' | 'codex'; dir?: string }> = [];
      if (claudeRoot && existsSync(claudeRoot)) for (const dir of readdirSync(claudeRoot)) {
        let ls: string[]; try { ls = readdirSync(join(claudeRoot, dir)).filter(f => f.endsWith('.jsonl')); } catch { continue; }
        for (const f of ls) { try { const st = statSync(join(claudeRoot, dir, f)); if (st.isFile() && st.mtimeMs >= since) files.push({ path: join(claudeRoot, dir, f), mtime: st.mtimeMs, size: st.size, harness: 'claude', dir }); } catch { /* gone */ } }
      }
      for (const path of codexFiles()) { try { const st = statSync(path); if (st.mtimeMs >= since) files.push({ path, mtime: st.mtimeMs, size: st.size, harness: 'codex' }); } catch { /* gone */ } }
      files.sort((a, b) => b.mtime - a.mtime);
      for (const f of files.slice(0, maxFiles)) {
        try {
          const tail = readTail(f.path, f.size, 1024 * 1024);
          const pre = want.filter(w => w.re.test(tail));
          if (!pre.length) continue;
          const rows = parseRows(tail);
          if (f.harness === 'claude') {
            const native = basename(f.path, '.jsonl');
            for (const n of found(claudeUserTexts(rows), pre)) hits.push({ needle: n, id: `claude:${f.dir}/${native}`, harness: 'claude', native, path: f.path, dir: f.dir, mtime: f.mtime });
          } else {
            const m = codexMeta(parseRows(readHead(f.path, 64 * 1024)));
            const id = m.id || (basename(f.path).match(UUID) || [])[0];
            if (!id || m.parent) continue; // a colleague's own rollout: its "user" text is the agent's
            for (const n of found(codexUserTexts(rows), pre)) hits.push({ needle: n, id: `codex:${id}`, harness: 'codex', native: id, path: f.path, mtime: f.mtime });
          }
        } catch (e) { log('pair search:', (e as Error).message); }
      }
      // OpenCode: user text parts written since then, in top-level sessions of any folder
      const db = opencodeDB();
      if (db && want.length) {
        try {
          const rows = db.prepare(`SELECT p.session_id AS sid, p.data AS data, s.time_updated AS updated FROM part p JOIN message m ON m.id = p.message_id JOIN session s ON s.id = p.session_id
            WHERE s.parent_id IS NULL AND m.time_created >= ? AND json_extract(m.data, '$.role') = 'user' AND json_extract(p.data, '$.type') = 'text' AND (${want.map(() => 'p.data LIKE ?').join(' OR ')})
            ORDER BY m.time_created DESC LIMIT 50`).all(since, ...want.map(w => `%${w.n}%`)) as Row[];
          for (const r of rows) {
            let part: Row = {}; try { part = JSON.parse(r.data); } catch { continue; }
            if (part.synthetic) continue;
            for (const n of found([String(part.text || '')], want)) hits.push({ needle: n, id: `opencode:${r.sid}`, harness: 'opencode', native: r.sid, path: ocPath!, sessionId: r.sid, mtime: r.updated });
          }
        } catch (e) { log('pair search (opencode):', (e as Error).message); }
      }
      return hits.sort((a, b) => b.mtime - a.mtime);
    },
    pair(hit) {
      paired.set(hit.id, hit); savePaired();
      cache.delete(hit.path); // a codex rollout in a hidden folder was cached as not listed
    },
    close() { try { ocdb?.close(); } catch { /* closed */ } ocdb = null; },
  };
  return d;
}
