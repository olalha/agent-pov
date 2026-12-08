// OpenCode reader → the same flat, redacted events as the Claude Code reader.
//
// OpenCode keeps a session as messages (user / assistant) made of parts. Since 1.x the store is
// SQLite (<data>/opencode/opencode.db: tables session, message, part; message.data and part.data
// hold the JSON below); older versions wrote the same objects as files under
// <data>/opencode/storage/{session,message,part}. Both loaders return one document:
//   { session: { id, directory, title, parentID, created, updated },
//     messages: [{ info: { id, role, time: { created, completed }, finish, parentID, error }, parts: [part] }] }
// part: { id, type: text | tool | reasoning | step-start | step-finish | file | patch | subtask …,
//         text, synthetic, time: { start, end },
//         tool, callID, state: { status: pending|running|completed|error, input, output, metadata, title, time } }
// Only the session/message/part tables are read, and only for sessions the caller allows.
import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import type { Event, Normalised, Redact, ToolKind, ToolCall, AgentText, UnkeyedEvent } from '../types/events.ts';
import { clip, clipCommand, headTail, screenExcerpt, writeDiff, hardError, browserAction, pageUrl, type Row } from './text.ts';
import { patchDiff } from './codex.ts';

export interface OpenCodeDoc {
  session: { id: string; directory?: string; title?: string; parentID?: string | null; created?: number; updated?: number };
  messages: Array<{ info: Row; parts: Row[] }>;
}

const KIND: Record<string, ToolKind> = {
  read: 'read', list: 'search', glob: 'search', grep: 'search', codesearch: 'search',
  edit: 'edit', write: 'edit', multiedit: 'edit', patch: 'edit', apply_patch: 'edit',
  bash: 'execute', shell: 'execute',
  webfetch: 'fetch', websearch: 'fetch',
  task: 'delegate', question: 'ask', todowrite: 'think', todoread: 'think', skill: 'think',
};
// `opencode run "…"` stores the prompt with its shell quotes
const unquote = (s: unknown) => String(s ?? '').trim().replace(/^"([\s\S]*)"$/, '$1');
const DONE = new Set(['stop', 'length', 'error', 'content-filter', 'other']);

function toolTitle(tool: string, i: Row, R: Redact): string {
  switch (tool) {
    case 'read': return `Read ${R(i.filePath || i.path || '')}`;
    case 'edit': case 'multiedit': return `Edit ${R(i.filePath || '')}`;
    case 'write': return `Write ${R(i.filePath || '')}`;
    case 'bash': case 'shell': return R(clip(i.command || '', 160));
    case 'grep': return `grep ${R(String(i.pattern || ''))}${i.path ? ' ' + R(i.path) : ''}`;
    case 'glob': return `glob ${R(String(i.pattern || ''))}`;
    case 'list': return `ls ${R(i.path || '.')}`;
    case 'webfetch': return `fetch ${R(String(i.url || ''))}`;
    case 'websearch': return `search: ${R(String(i.query || ''))}`;
    case 'todowrite': case 'todoread': return 'plan update';
    default: return tool;
  }
}

export function normaliseOpenCode(doc: Row, { redact = (s: string) => s }: { redact?: Redact } = {}): Normalised {
  const R = redact;
  const msgs: Array<{ info: Row; parts: Row[] }> = (doc?.messages || []).filter((m: Row) => m?.info?.time?.created != null)
    .slice().sort((a: Row, b: Row) => (a.info.time.created - b.info.time.created) || String(a.info.id).localeCompare(String(b.info.id)));
  const userText = (m: Row): string => (m.parts || []).filter((p: Row) => p?.type === 'text' && !p.synthetic && !p.ignored && String(p.text || '').trim()).map((p: Row) => p.text).join('\n').trim();
  const first = msgs.find(m => m.info.role === 'user' && userText(m));
  if (!first) return { events: [], startedAt: null };
  const t0: number = first.info.time.created;
  const T = (ms: number | undefined) => +(((ms ?? t0) - t0) / 1000).toFixed(2);
  const events: Event[] = [];
  const emit = <E extends Event = Event>(key: string, ev: UnkeyedEvent<E>): E => { const e = { ...ev, key } as unknown as E; events.push(e); return e; };
  let turnOpen = false, lastText: AgentText | null = null;
  let page: string | undefined; // the page the browser is on (from the last "open")

  for (const m of msgs) try {
    const info = m.info;
    if (info.role === 'user') {
      const text = userText(m);
      if (!text) continue;
      const id = (m.parts || []).find((p: Row) => p?.type === 'text' && !p.synthetic)?.id || info.id;
      emit(`${id}`, { t: T(info.time.created), kind: 'user_msg', text: R(unquote(text)), ...(turnOpen ? { midTask: true } : {}) }); // typed while the dev works
      turnOpen = true; lastText = null;
      continue;
    }
    if (info.role !== 'assistant') continue;
    for (const p of m.parts || []) {
      if (!p || typeof p !== 'object') continue;
      if (p.type === 'text') {
        // a text part still streaming has no end time yet: hold it back, it will grow
        if (!String(p.text || '').trim() || p.synthetic || (!p.time?.end && !info.time?.completed)) continue;
        lastText = emit<AgentText>(`${p.id}`, { t: T(p.time?.start ?? info.time.created), kind: 'agent_text', text: R(String(p.text).trim()) });
        continue;
      }
      if (p.type !== 'tool') continue;
      const st = p.state || {}, i = st.input || {};
      if (st.status === 'pending' || !st.status) continue; // input not complete yet
      lastText = null;
      const tool = String(p.tool || 'tool'), toolKind: ToolKind = KIND[tool] || (/fetch|search|web/i.test(tool) ? 'fetch' : 'other');
      const id: string = p.callID || p.id;
      const t = T(st.time?.start ?? info.time.created), tEnd = T(st.time?.end ?? st.time?.start ?? info.time.created);
      const finished = st.status === 'completed' || st.status === 'error';
      const out = String(st.output ?? st.error ?? '');
      if (tool === 'task') {
        emit(`${p.id}:call`, { t, kind: 'subagent_start', id, title: R(String(i.description || '')), excerpt: clip(R(String(i.prompt || '')), 240) });
        if (finished) emit(`${p.id}:result`, { t: tEnd, kind: 'subagent_end', id, status: st.status === 'error' ? 'failed' : 'completed', excerpt: clip(R(out), 160) });
        continue;
      }
      if (tool === 'question') {
        const qs = Array.isArray(i.questions) ? i.questions : i.question ? [i] : [];
        emit(`${p.id}:call`, { t, kind: 'question', id, questions: qs.map((q: Row) => ({ header: q.header == null ? q.header : R(String(q.header)), question: R(String(q.question || '')), options: (q.options || []).map((o: Row) => R(String(o?.label ?? o))) })) });
        if (finished) emit(`${p.id}:result`, { t: tEnd, kind: 'answer', id, answers: [{ q: '', a: R(clip(out, 160)) }] });
        continue;
      }
      const ev: Omit<ToolCall, 'key'> = { t, kind: 'tool_call', id, tool, toolKind, title: toolTitle(tool, i, R) };
      const loc = i.filePath || i.path; if (loc && toolKind !== 'execute') ev.locations = [R(loc)];
      if (tool === 'edit') ev.diff = { path: R(i.filePath || ''), old: clip(R(i.oldString || ''), 600), new: clip(R(i.newString || ''), 600) };
      if (tool === 'multiedit') ev.diff = { path: R(i.filePath || ''), old: clip(R((i.edits || []).map((e: Row) => e.oldString).join('\n')), 600), new: clip(R((i.edits || []).map((e: Row) => e.newString).join('\n')), 600) };
      if (tool === 'write') ev.diff = writeDiff(R(i.filePath || ''), R(String(i.content || '')));
      if (tool === 'patch' || tool === 'apply_patch') {
        const d = patchDiff(i.patchText || i.patch || i.input || '');
        if (d) { ev.diff = !d.added ? { path: R(d.path), old: clip(R(d.old), 600), new: clip(R(d.new), 600) } : writeDiff(R(d.path), R(d.new)); ev.locations = [R(d.path)]; ev.title = `Edit ${R(d.path)}`; } else ev.toolKind = 'other';
      }
      if (tool === 'todowrite') ev.plan = (i.todos || []).map((x: Row) => ({ text: R(String(x.content || '')), status: x.status }));
      if (toolKind === 'execute') { ev.command = R(clipCommand(i.command || '')); if (i.description) ev.desc = R(clip(String(i.description), 100)); }
      const browse = browserAction(tool, i, R, page);
      if (browse) { ev.browse = browse; if (tool.endsWith('navigate') && i.url) { page = R(pageUrl(i.url)); ev.browse.url = page; } }
      emit(`${p.id}:call`, ev);
      if (finished) {
        const exit = st.metadata?.exit;
        // a read's output is wrapped (<path>…<content>\n1: line …</content>): keep the file's lines
        const text = toolKind === 'execute' ? String(st.metadata?.output ?? out)
          : tool === 'read' ? out.replace(/^[\s\S]*?<content>\n?/, '').replace(/<\/content>[\s\S]*$/, '').replace(/^\s*\d+: ?/gm, '').replace(/\n*\(End of file[^)]*\)\s*$/, '') : out;
        const ok = st.status !== 'error' && (exit == null || exit === 0) && !(toolKind === 'execute' && hardError(text));
        // the narrator's short excerpt; for a command, a search or a browser step also the longer one the screen shows
        const red = R(text), screen = toolKind === 'execute' || toolKind === 'search' || ev.browse ? screenExcerpt(red) : '';
        emit(`${p.id}:result`, { t: tEnd, kind: 'tool_result', id, tool, toolKind, ok, excerpt: toolKind === 'execute' ? headTail(red) : clip(red), ...(screen ? { screen } : {}) });
      }
    }
    // the turn is over when an assistant step finishes for good (not to call tools)
    if (info.time?.completed && (DONE.has(info.finish) || info.error)) {
      if (lastText) (lastText as unknown as { kind: string }).kind = 'agent_final';
      lastText = null; turnOpen = false;
      emit(`${info.id}:end`, { t: T(info.time.completed), kind: 'turn_end', ...(info.error ? { aborted: true } : {}) });
    }
  } catch { /* a malformed message is skipped, never fatal */ }
  events.sort((a, b) => a.t - b.t); // stable: parts keep their order within a moment
  return { events, startedAt: new Date(t0).toISOString() };
}

// ---------------------------------------------------------------- loaders
const parse = (s: unknown): Row => { try { return JSON.parse(String(s)); } catch { return null; } };

/** SQLite (OpenCode 1.x). `db` is an open node:sqlite DatabaseSync (read-only). */
export function loadOpenCodeDB(db: DatabaseSync, sessionId: string): OpenCodeDoc | null {
  const s = db.prepare('SELECT id, parent_id, directory, title, time_created, time_updated FROM session WHERE id = ?').get(sessionId) as Row;
  if (!s) return null;
  const msgs = db.prepare('SELECT id, time_created, data FROM message WHERE session_id = ? ORDER BY time_created, id').all(sessionId) as Row[];
  const parts = db.prepare('SELECT id, message_id, data FROM part WHERE session_id = ? ORDER BY message_id, id').all(sessionId) as Row[];
  const byMsg = new Map<string, Row[]>();
  for (const p of parts) { const d = parse(p.data); if (!d) continue; if (!byMsg.has(p.message_id)) byMsg.set(p.message_id, []); byMsg.get(p.message_id)!.push({ ...d, id: p.id }); }
  return {
    session: { id: s.id, directory: s.directory, title: s.title, parentID: s.parent_id, created: s.time_created, updated: s.time_updated },
    messages: msgs.map(m => { const info = parse(m.data) || {}; info.id = m.id; info.time = info.time || { created: m.time_created }; return { info, parts: byMsg.get(m.id) || [] }; }),
  };
}

/** Legacy JSON storage (OpenCode < 1.x): <storage>/session/<project>/<id>.json, message/<id>/*.json, part/<msg>/*.json. */
export function loadOpenCodeStorage(storage: string, sessionId: string): OpenCodeDoc | null {
  let session: Row = null;
  const sdir = join(storage, 'session');
  if (existsSync(sdir)) for (const proj of readdirSync(sdir)) { const f = join(sdir, proj, `${sessionId}.json`); if (existsSync(f)) { session = parse(readFileSync(f, 'utf8')); break; } }
  if (!session) return null;
  const mdir = join(storage, 'message', sessionId);
  const messages: OpenCodeDoc['messages'] = [];
  for (const f of existsSync(mdir) ? readdirSync(mdir).filter(f => f.endsWith('.json')) : []) {
    const info = parse(readFileSync(join(mdir, f), 'utf8')); if (!info) continue;
    const pdir = join(storage, 'part', info.id);
    const parts = existsSync(pdir) ? readdirSync(pdir).filter(f => f.endsWith('.json')).sort().map(f => parse(readFileSync(join(pdir, f), 'utf8'))).filter(Boolean) : [];
    messages.push({ info, parts });
  }
  return { session: { id: session.id, directory: session.directory, title: session.title, parentID: session.parentID, created: session.time?.created, updated: session.time?.updated }, messages };
}

export function openCodeFirstPrompt(doc: Row): string | null {
  for (const m of (doc?.messages || []).slice().sort((a: Row, b: Row) => a.info.time.created - b.info.time.created)) {
    if (m.info.role !== 'user') continue;
    const t = (m.parts || []).filter((p: Row) => p?.type === 'text' && !p.synthetic).map((p: Row) => p.text).join('\n').trim();
    if (t) return unquote(t);
  }
  return null;
}
