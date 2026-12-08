// Claude Code session JSONL (<projects>/<dir>/<id>.jsonl) → the flat, redacted event stream.
import type { Event, Normalised, Redact, ToolKind, ToolCall, AgentText, UnkeyedEvent } from '../types/events.ts';
import { clip, clipCommand, headTail, screenExcerpt, writeDiff, bashFailed, stripReminders, stripHarnessNotes, browserAction, isBrowserTool, agentMessage, pageUrl, type Row } from './text.ts';

const KIND: Record<string, ToolKind> = {
  Read: 'read', Glob: 'search', Grep: 'search', LS: 'read', NotebookRead: 'read',
  Edit: 'edit', MultiEdit: 'edit', Write: 'edit', NotebookEdit: 'edit',
  Bash: 'execute', BashOutput: 'execute', KillShell: 'execute',
  WebSearch: 'fetch', WebFetch: 'fetch',
  Task: 'delegate', Agent: 'delegate', AskUserQuestion: 'ask', TodoWrite: 'think', ExitPlanMode: 'think',
};

export function toolTitle(name: string, input: Row, R: Redact): string {
  const i = input || {};
  switch (name) {
    case 'Read': return `Read ${R(i.file_path)}`;
    case 'Edit': case 'MultiEdit': return `Edit ${R(i.file_path)}`;
    case 'Write': return `Write ${R(i.file_path)}`;
    case 'Bash': return R(clip(i.command, 160));
    case 'Grep': return `grep ${R(String(i.pattern ?? ''))}${i.path ? ' ' + R(i.path) : ''}`;
    case 'Glob': return `glob ${R(String(i.pattern ?? ''))}`;
    case 'WebSearch': return `search: ${R(String(i.query ?? ''))}`;
    case 'WebFetch': return `fetch ${R(String(i.url ?? ''))}`;
    case 'TodoWrite': return 'plan update';
    default: return name;
  }
}

function resultText(block: Row, row: Row): string {
  const c = block.content;
  if (typeof c === 'string') return c;
  if (Array.isArray(c)) return c.map((x: Row) => (x.type === 'text' ? x.text : '')).join('\n');
  const tr = row.toolUseResult;
  if (tr && typeof tr === 'object') return [tr.stdout, tr.stderr].filter(Boolean).join('\n');
  return '';
}

// a message the human types while the agent is mid-turn is stored as an attachment
// (queued_command, origin human), not as a user row: it's the boss changing their mind
const isMidTurn = (r: Row): boolean => r.type === 'attachment' && r.attachment?.type === 'queued_command' && r.attachment?.origin?.kind === 'human' && r.attachment?.commandMode !== 'bash';

// A helper's (a background Agent's) report back: a queued attachment from a 'peer' with handback set, or a meta
// user row "Another Claude session sent a message: <agent-message from=…> [Subagent hand-back] … The report
// follows: <the report, indented>". → { agent: its agentId, report } or null.
const HANDBACK = /^Another Claude session sent a message:\s*<agent-message from="([^"]+)">\s*\[Subagent hand-back\][\s\S]*?The report follows:\n([\s\S]*?)(?:<\/agent-message>|$)/;
function handback(r: Row): { agent: string; report: string } | null {
  const o = r.type === 'attachment' ? r.attachment?.origin : r.origin;
  if (r.type === 'attachment') return r.attachment?.type === 'queued_command' && o?.kind === 'peer' && o.handback && o.from ? { agent: String(o.from), report: String(o.handbackReportText || '') } : null;
  if (r.type !== 'user' || typeof r.message?.content !== 'string') return null;
  const m = HANDBACK.exec(r.message.content.trim());
  return m ? { agent: m[1]!, report: String(o?.handbackReportText || m[2]!.replace(/^ {2}/gm, '')).trim() } : null;
}
/** agentId → the Agent call that started it, from the call's own result (Claude Code names the agent there). */
export function noteAgentIds(rows: Row[], into: Map<string, string>): Map<string, string> {
  for (const r of rows) {
    if (r?.type !== 'user' || !Array.isArray(r.message?.content)) continue;
    for (const b of r.message.content) {
      if (b?.type !== 'tool_result') continue;
      const id = r.toolUseResult?.agentId || (typeof b.content === 'string' ? b.content : Array.isArray(b.content) ? b.content.map((x: Row) => x?.text || '').join('\n') : '').match(/\bagentId: (\w+)/)?.[1];
      if (id) into.set(String(id), String(b.tool_use_id));
    }
  }
  return into;
}
const tagOf = (s: string, name: string): string | undefined => new RegExp(`<${name}>([\\s\\S]*?)</${name}>`).exec(s)?.[1]?.trim();

export function normaliseClaude(rowsIn: Row[], { redact, agentIds }: { redact: Redact; agentIds?: Map<string, string> }): Normalised {
  const R = redact;
  const rows = (rowsIn || []).filter(r => r && typeof r === 'object'); // a line holding `null` or a number is not a row
  const msgRows = rows.filter(r => (r.type === 'user' || r.type === 'assistant' || (r.type === 'system' && r.subtype === 'turn_duration') || isMidTurn(r) || (r.type === 'attachment' && handback(r))) && r.timestamp && !r.isSidechain);
  msgRows.sort((a, b) => String(a.timestamp).localeCompare(String(b.timestamp)));
  const firstUser = msgRows.find(r => r.type === 'user' && typeof r.message?.content === 'string');
  if (!firstUser) return { events: [], startedAt: null };
  const t0 = Date.parse(firstUser.timestamp);
  const T = (r: Row) => +((Date.parse(r.timestamp) - t0) / 1000).toFixed(2);
  const events: Event[] = [];
  let rowKey = '', blk = 0;
  let page: string | undefined; // the page the browser is on (from the last "open")
  const emit = <E extends Event = Event>(ev: UnkeyedEvent<E>): E => { const e = { ...ev, key: `${rowKey}:${blk++}` } as unknown as E; events.push(e); return e; };
  const calls = new Map<string, { tool: string; toolKind: ToolKind }>();
  // helpers: agentId → the Agent call that started it (a live read's window may start after the call: the reader
  // keeps the map over the whole file); each helper reports back once
  const agents = noteAgentIds(rows, new Map(agentIds ?? []));
  const back = new Set<string>();
  const ended = (t: number, agent: string | undefined, call: string | undefined, status: string, report: string) => {
    const id = call || (agent ? agents.get(agent) : undefined) || null;
    const k = id || agent || '';
    if (k && back.has(k)) return;
    if (k) back.add(k);
    emit({ t, kind: 'subagent_end', id, status, excerpt: clip(R(stripReminders(report)), 160) });
  };
  // the last agent_text of the current turn becomes agent_final; lastStop is how its message ended. A message
  // that went on to call a tool ends 'tool_use': its text is a note, even when a live read lands before the
  // tool_use row is written (Claude Code writes the note and the call as separate rows, seconds apart)
  let lastText: AgentText | null = null, lastStop: unknown = null;
  const finalise = (e: AgentText) => { (e as unknown as { kind: string }).kind = 'agent_final'; e.text = e.full ?? e.text; };
  const isReply = () => !!lastText && lastStop !== 'tool_use';

  for (const r of msgRows) try {
    const t = T(r);
    // a stable identity per event (row uuid + block), so a live follower can tell new
    // events from old even when a late row sorts in before ones it already sent
    rowKey = r.uuid || `${r.type}@${r.timestamp}`; blk = 0;
    const hb = handback(r);
    if (hb) { ended(t, hb.agent, undefined, 'completed', hb.report); continue; }
    if (isMidTurn(r)) {
      const text = stripReminders(String(r.attachment.prompt || ''));
      if (text) emit({ t, kind: 'user_msg', text: R(text), midTask: true });
      continue;
    }
    if (r.type === 'system') { // end of a turn
      if (lastText) finalise(lastText);
      lastText = null;
      emit({ t, kind: 'turn_end', pendingSubagents: r.pendingBackgroundAgentCount || 0 });
      continue;
    }
    const content = r.message?.content;
    if (r.type === 'user') {
      // a user row that isn't a tool result starts a new turn: the text before it was the reply (a harness that
      // writes no turn_end row)
      if (!(Array.isArray(content) && content.some((b: Row) => b?.type === 'tool_result'))) { if (isReply()) finalise(lastText!); lastText = null; }
      if (typeof content === 'string') {
        const text = stripReminders(content);
        if (!text) continue;
        if (/<task-notification>/.test(text)) {
          // a background task finished: a helper (an Agent call) reports back; a background command, a monitor or a
          // tool's task is no colleague, and a helper still waiting on its own work hasn't finished
          const summary = tagOf(text, 'summary') || '', call = tagOf(text, 'tool-use-id'), task = tagOf(text, 'task-id');
          const helper = /^Agent\b/.test(summary) || (!!call && /^(Agent|Task)$/.test(calls.get(call)?.tool || '')) || (!!task && agents.has(task));
          if (helper && !/waiting on its own background work/.test(summary)) {
            const status = /\bfailed\b/.test(summary) ? 'failed' : /\bstopped\b/.test(summary) ? 'stopped' : tagOf(text, 'status') || 'completed';
            ended(t, task, call, status, tagOf(text, 'result') || '');
          }
          continue;
        }
        const said = bossText(r, text);
        if (said) emit({ t, kind: 'user_msg', text: R(said) });
        continue;
      }
      if (Array.isArray(content)) for (const b of content) {
        if (b.type === 'tool_result') {
          const call = calls.get(b.tool_use_id);
          const raw = stripHarnessNotes(resultText(b, r)); // Claude Code's own notes to the model are not output
          const ok = !b.is_error && !(call?.tool === 'Bash' && bashFailed(raw));
          if (call?.tool === 'AskUserQuestion') {
            const ans = r.toolUseResult?.answers || {};
            emit({ t, kind: 'answer', id: b.tool_use_id, answers: Object.entries(ans).map(([q, a]) => ({ q: clip(R(q), 160), a: R(a as string) })) });
            continue;
          }
          if (call && (call.tool === 'Agent' || call.tool === 'Task')) {
            const bg = /async|background|launched/i.test(raw.slice(0, 300));
            if (bg) emit({ t, kind: 'subagent_ack', id: b.tool_use_id, excerpt: clip(R(raw), 160) });
            else emit({ t, kind: 'subagent_end', id: b.tool_use_id, excerpt: clip(R(raw), 160) });
            continue;
          }
          // the narrator's short excerpt; for a command, a search or a browser step also the longer one the screen shows
          const red = R(raw), screen = call && (call.tool === 'Bash' || call.toolKind === 'search' || isBrowserTool(call.tool)) ? screenExcerpt(red) : '';
          emit({ t, kind: 'tool_result', id: b.tool_use_id, tool: call?.tool, toolKind: call?.toolKind, ok, excerpt: call?.tool === 'Bash' ? headTail(red) : clip(red), ...(screen ? { screen } : {}) });
        } else if (b.type === 'text') {
          const said = bossText(r, stripReminders(b.text));
          if (said) emit({ t, kind: 'user_msg', text: R(said) });
        }
      }
      continue;
    }
    if (r.type === 'assistant' && Array.isArray(content)) for (const b of content) {
      if (b.type === 'text' && String(b.text || '').trim()) {
        lastText = emit<AgentText>({ t, kind: 'agent_text', text: clip(R(b.text), 300), full: R(String(b.text).trim()) });
        lastStop = r.message?.stop_reason ?? null;
      } else if (b.type === 'tool_use') {
        lastText = null;
        const tool: string = b.name, toolKind = KIND[tool] || 'other', i = b.input || {};
        calls.set(b.id, { tool, toolKind });
        if (tool === 'AskUserQuestion') {
          emit({ t, kind: 'question', id: b.id, questions: (i.questions || []).map((q: Row) => ({ header: q.header == null ? q.header : R(String(q.header)), question: R(q.question), options: (q.options || []).map((o: Row) => R(o.label)) })) });
          continue;
        }
        if (tool === 'Agent' || tool === 'Task') {
          emit({ t, kind: 'subagent_start', id: b.id, title: R(i.description || ''), excerpt: clip(R(i.prompt || ''), 240) });
          continue;
        }
        const ev: Omit<ToolCall, 'key'> = { t, kind: 'tool_call', id: b.id, tool, toolKind, title: toolTitle(tool, i, R) };
        const loc = i.file_path || i.path || i.notebook_path; if (loc) ev.locations = [R(loc)];
        if (tool === 'Edit') ev.diff = { path: R(i.file_path), old: clip(R(i.old_string), 600), new: clip(R(i.new_string), 600) };
        if (tool === 'MultiEdit') ev.diff = { path: R(i.file_path), old: clip(R((i.edits || []).map((e: Row) => e.old_string).join('\n')), 600), new: clip(R((i.edits || []).map((e: Row) => e.new_string).join('\n')), 600) };
        if (tool === 'Write') ev.diff = writeDiff(R(i.file_path), R(String(i.content ?? '')));
        if (tool === 'TodoWrite') ev.plan = (i.todos || []).map((x: Row) => ({ text: R(x.content), status: x.status }));
        if (tool === 'Bash') { ev.command = R(clipCommand(i.command)); if (i.description) ev.desc = R(clip(String(i.description), 100)); }
        const browse = browserAction(tool, i, R, page);
        if (browse) { ev.browse = browse; if (tool.endsWith('navigate') && i.url) { page = R(pageUrl(i.url)); ev.browse.url = page; } }
        const msg = agentMessage(tool, i, R);
        if (msg) { const helper = agents.get(msg.to); if (helper) msg.to = helper; ev.msg = msg; } // a message to a helper goes to that colleague
        emit(ev);
      }
    }
  } catch { /* a malformed row (unknown schema, truncated write) is skipped, never fatal */ }
  // the rows end here: the last text is the reply, unless its message is still on its way to a tool call
  if (isReply()) finalise(lastText!);
  for (const e of events) if (e.kind === 'agent_text' || e.kind === 'agent_final') delete (e as AgentText).full;
  return { events, startedAt: firstUser.timestamp };
}

/**
 * Everything the human typed in these rows: prompts and messages typed mid-turn (never tool results,
 * the agent's words or a subagent's). Pairing looks for its code here.
 */
export function claudeUserTexts(rows: Row[]): string[] {
  const out: string[] = [];
  for (const r of rows) {
    if (!r || typeof r !== 'object' || r.isSidechain || r.isMeta) continue;
    if (isMidTurn(r)) { out.push(stripReminders(String(r.attachment.prompt || ''))); continue; }
    if (r.type !== 'user') continue;
    const c = r.message?.content;
    if (typeof c === 'string') out.push(stripReminders(c));
    else if (Array.isArray(c)) for (const b of c) if (b?.type === 'text') out.push(stripReminders(b.text));
  }
  return out.filter(Boolean);
}

/** Text a person typed, not the harness's own: a compaction summary, an interruption marker, a command echo. */
const SYNTHETIC = /^(This session is being continued from a previous conversation|\[Request interrupted|Caveat: The messages below|<(command-|local-command)|The [\w-]+ plugin sent a message:|Another Claude session sent a message:)/;
/** A message another session sent this one (Claude Code's cross-session messages): the body inside the envelope. */
const RELAYED = /<cross-session-message\b[^>]*>([\s\S]*?)(?:<\/cross-session-message>|$)/;
/** A user row's typed text: a plain string, or the text blocks of a content array (tool results are not typed). */
export function userText(r: Row): string | null {
  const c = r?.message?.content;
  if (typeof c === 'string') return c;
  if (Array.isArray(c)) { const t = c.filter((b: { type?: string; text?: string }) => b?.type === 'text' && typeof b.text === 'string').map((b: { text: string }) => b.text).join('\n'); return t || null; }
  return null;
}
/** What a user row says as the boss: typed text, or the body of a message another session sent (a session one
 *  agent drives); never the harness's own words (a compaction summary, a plugin's notice, a command echo). */
export function bossText(r: Row, text: string): string | null {
  if (!text || r?.isCompactSummary) return null;
  const relayed = RELAYED.exec(text);
  if (relayed) return relayed[1]!.replace(/^\s*From [^:\n]{1,60}:\s*/i, '').trim() || null;
  if (r?.isMeta || SYNTHETIC.test(text.trim())) return null;
  return text;
}
/** The first real boss message (the picker's title). */
export function claudeFirstPrompt(rows: Row[]): string | null {
  for (const r of rows) {
    if (r?.type !== 'user' || r.isMeta || r.isCompactSummary || r.isSidechain) continue;
    const t = userText(r);
    if (!t || SYNTHETIC.test(t.trim())) continue;
    if (t.replace(/<[^>]+>[\s\S]*?<\/[^>]+>/g, '').trim()) return t;
  }
  // nothing typed (a session another one drives): the first message it was sent, without the envelope or a "From …:" sender
  for (const r of rows) {
    if (r?.type !== 'user' || r.isSidechain || r.isCompactSummary) continue;
    const m = RELAYED.exec(userText(r) ?? '');
    const body = m?.[1]!.replace(/^\s*From [^:\n]{1,60}:\s*/i, '').trim();
    if (body) return body;
  }
  return null;
}
