// One way in for every harness: a Reader turns a session on disk into the shared event stream,
// read incrementally, so a live follower can poll it cheaply.
//
//   const r = openReader({ harness: 'codex', path }, { redact });
//   const { events, startedAt, changed } = r.read();   // all events so far (keys are stable)
//
// claude   Claude Code JSONL (<home>/.claude/projects/<dir>/<id>.jsonl)            ./claude.ts
// codex    Codex rollout JSONL (<home>/.codex/sessions/YYYY/MM/DD/rollout-*.jsonl)  ./codex.ts
// opencode OpenCode SQLite (<data>/opencode/opencode.db) or legacy JSON storage    ./opencode.ts
// A broken or truncated file never throws out of read(): bad lines are skipped and reported.
import { statSync, openSync, readSync, closeSync, existsSync } from 'node:fs';
import type { DatabaseSync } from 'node:sqlite';
import type { Event, Harness, Normalised, Reader, Redact } from '../types/events.ts';
import type { Row } from './text.ts';
import { normaliseClaude, noteAgentIds } from './claude.ts';
import { normaliseCodex } from './codex.ts';
import { normaliseOpenCode, loadOpenCodeDB, loadOpenCodeStorage } from './opencode.ts';

export const HARNESSES: Record<Harness, { label: string }> = {
  claude: { label: 'Claude Code' },
  codex: { label: 'Codex' },
  opencode: { label: 'OpenCode' },
};

const gone = (msg: string) => Object.assign(new Error(msg), { code: 'GONE' });

/**
 * Incremental JSONL reader: only the bytes written since the last read; a partial last line (the
 * agent mid-write) is carried over, and the split is on the newline BYTE, so a multi-byte
 * character is never cut in two. A file that shrank was replaced: start over.
 */
export class JsonlTail {
  path: string;
  onError: (msg: string) => void;
  rows: Row[] = [];
  offset = 0;
  partial: Buffer = Buffer.alloc(0);
  errors = 0;
  constructor(path: string, { onError = () => {} }: { onError?: (msg: string) => void } = {}) { this.path = path; this.onError = onError; }
  reset() { this.rows = []; this.offset = 0; this.partial = Buffer.alloc(0); this.errors = 0; }
  /** → rows (all so far), added (new this time), replaced */
  read(): { rows: Row[]; added: number; replaced: boolean } {
    let size: number;
    try { size = statSync(this.path).size; } catch (e) { throw gone(`session file unreadable: ${(e as NodeJS.ErrnoException).code || (e as Error).message}`); }
    let replaced = false;
    if (size < this.offset) { this.reset(); replaced = true; }
    const before = this.rows.length;
    if (size > this.offset) {
      const fd = openSync(this.path, 'r');
      try {
        const buf = Buffer.alloc(size - this.offset);
        const n = readSync(fd, buf, 0, buf.length, this.offset);
        this.offset += n;
        const all = Buffer.concat([this.partial, buf.subarray(0, n)]);
        const cut = all.lastIndexOf(0x0a);
        this.partial = cut < 0 ? all : all.subarray(cut + 1);
        if (cut >= 0) for (const l of all.subarray(0, cut).toString('utf8').split('\n')) {
          if (!l.trim()) continue;
          try { this.rows.push(JSON.parse(l)); } catch (e) { this.errors++; this.onError((e as Error).message); }
        }
      } finally { closeSync(fd); }
    }
    return { rows: this.rows, added: this.rows.length - before, replaced };
  }
}

/**
 * A live follower sends each event once. The last agent notes may still turn into the reply at turn
 * end, so they wait (settledCount); new = not sent yet BY KEY, not by position, because Claude Code
 * writes a mid-turn boss message after the tool call it interrupted (a late row that sorts earlier).
 */
export function settledCount(events: Event[]): number { let n = events.length; while (n > 0 && events[n - 1]!.kind === 'agent_text') n--; return n; }
export function freshEvents(events: Event[], sent: Set<string>): Event[] { return events.slice(0, settledCount(events)).filter(e => !sent.has(e.key)); }

export interface ReaderSource {
  harness: Harness;
  path: string;
  /** OpenCode: an open read-only database (owned by the caller), or a legacy storage dir. */
  db?: DatabaseSync | null;
  storage?: string | null;
  sessionId?: string | null;
}

/** The rows a session's events are anchored to: its first boss message (and Codex's meta row), by index. */
function leadRows(harness: Harness, rows: ReadonlyArray<Record<string, any>>): number[] {
  const at = (f: (r: Record<string, any>) => boolean) => rows.findIndex(r => !!r && f(r));
  const out = harness === 'claude'
    ? [at(r => r.type === 'user' && !r.isSidechain && typeof r.message?.content === 'string')]
    : [at(r => r.type === 'session_meta'), at(r => r.type === 'response_item' && r.payload?.type === 'message' && r.payload.role === 'user')];
  return [...new Set(out.filter(i => i >= 0))].sort((a, b) => a - b);
}
/** Rows of context a later read re-normalises before the new ones (a long turn's calls and results fit). */
export const CONTEXT_ROWS = 400;

export function openReader({ harness, path, db = null, storage = null, sessionId = null }: ReaderSource, { redact, onError }: { redact: Redact; onError?: (msg: string) => void }): Reader {
  if (harness === 'claude' || harness === 'codex') {
    const tail = new JsonlTail(path, { onError });
    // Claude Code: which helper (agentId) each Agent call started, over the whole file, for windows that start later
    const agentIds = new Map<string, string>();
    const norm = (rows: Row[]) => (harness === 'claude' ? normaliseClaude(rows, { redact, agentIds }) : normaliseCodex(rows, { redact }));
    let last: Normalised | null = null;
    return {
      harness, path,
      read() {
        const { added, replaced } = tail.read();
        if (replaced) agentIds.clear();
        if (harness === 'claude' && (added || !last || replaced)) noteAgentIds(!last || replaced ? tail.rows : tail.rows.slice(tail.rows.length - added), agentIds);
        if (!last || replaced) { last = norm(tail.rows); return { ...last, changed: true }; }
        if (!added) return { ...last, changed: false };
        // a long session (tens of thousands of rows) is never rebuilt whole on each write: only the new rows and a
        // window of context before them (a result's call, the turn it belongs to). A follower takes new events by
        // key, so the earlier ones need not be rebuilt; the first read is always whole.
        const from = Math.max(0, tail.rows.length - added - CONTEXT_ROWS);
        // the session's own opening rows lead the window: its first message (times count from it; its event was
        // sent already) and, for Codex, the session's meta row
        const lead = leadRows(harness, tail.rows).filter(i => i < from);
        const window = !from ? tail.rows : [...lead.map(i => tail.rows[i]!), ...tail.rows.slice(from)];
        last = { ...norm(window), startedAt: last.startedAt };
        return { ...last, changed: true };
      },
      watchPath: path,
      close() {},
    };
  }
  if (harness === 'opencode') {
    // SQLite in WAL mode: writes land in -wal first; a change in either file is a change
    const sig = () => [path, `${path}-wal`].map(f => { try { const s = statSync(f); return `${s.size}:${s.mtimeMs}`; } catch { return '-'; } }).join('|');
    let seen: string | null = null, last: Normalised | null = null;
    return {
      harness, path,
      read() {
        const s = sig();
        if (last && s === seen) return { ...last, changed: false };
        seen = s;
        const doc = db && sessionId ? loadOpenCodeDB(db, sessionId) : storage && sessionId ? loadOpenCodeStorage(storage, sessionId) : null;
        if (!doc) throw gone('session not found');
        last = normaliseOpenCode(doc, { redact });
        return { ...last, changed: true };
      },
      watchPath: existsSync(`${path}-wal`) ? `${path}-wal` : path,
      close() {}, // the db handle belongs to the caller (discovery)
    };
  }
  throw new Error(`unknown harness ${String(harness)}`);
}
