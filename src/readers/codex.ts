// Codex CLI rollout reader: <codex>/sessions/YYYY/MM/DD/rollout-<time>-<id>.jsonl → the same
// flat, redacted events as the Claude Code reader.
//
// A rollout row is { timestamp, type, payload }. What we read:
//   session_meta                      id, cwd, parent_thread_id (a subagent's own rollout)
//   event_msg task_started            a turn opens (later user messages in it are mid-task)
//   event_msg task_complete | turn_aborted   a turn closes → turn_end
//   response_item message             role user (the boss; context blocks skipped) / assistant (the dev's notes,
//                                     the last one of a turn = the reply)
//   response_item function_call       exec_command / shell (commands), apply_patch, update_plan,
//                                     spawn_agent (a colleague), request_user_input (a question)
//   response_item function_call_output, custom_tool_call(+_output), local_shell_call, web_search_call
// Everything else (reasoning, token counts, world_state, turn_context, developer text) is skipped.
// Rollouts are append-only, so every event's key (call id or line index + block) is stable.
import type { Event, Normalised, Redact, ToolKind, ToolCall, AgentText, UnkeyedEvent } from '../types/events.ts';
import { clip, clipCommand, headTail, screenExcerpt, writeDiff, hardError, type Row } from './text.ts';

// user "messages" that are really context the harness injects
const CONTEXT = /^\s*(<environment_context>|<user_instructions>|<permissions|<skills_instructions>|<collaboration_mode>|<turn_aborted>|# AGENTS\.md instructions|<INSTRUCTIONS>)/;

const textOf = (content: unknown): string => (Array.isArray(content) ? content : []).map((c: Row) => (typeof c?.text === 'string' ? c.text : '')).join('\n').trim();
const parseArgs = (a: unknown): Row => { if (a && typeof a === 'object') return a; try { return JSON.parse(String(a || '{}')); } catch { return {}; } };

// a command line from exec_command {cmd}, shell {command: [...]}, local_shell_call {action: {command}}
function commandOf(args: Row): string {
  if (typeof args.cmd === 'string') return args.cmd;
  const c = args.command;
  if (Array.isArray(c)) {
    // ["bash", "-lc", "<script>"] → the script
    const i = c.findIndex((x: unknown) => x === '-lc' || x === '-c');
    return i >= 0 && c[i + 1] != null ? String(c[i + 1]) : c.join(' ');
  }
  return typeof c === 'string' ? c : '';
}

/** "Process exited with code N … Output:\n…" (exec_command) or {"output","metadata":{"exit_code"}} (shell). */
export function parseOutput(raw: unknown): { text: string; exit: number | null } {
  const s = String(raw ?? '');
  const m = s.match(/^(?:Chunk ID:[^\n]*\n)?(?:Wall time:[^\n]*\n)?(?:Process exited with code (-?\d+)\n)?(?:Original token count:[^\n]*\n)?Output:\n?([\s\S]*)$/);
  if (m) return { text: m[2]!, exit: m[1] != null ? Number(m[1]) : null };
  if (s.startsWith('{')) {
    try { const j = JSON.parse(s); if (typeof j.output === 'string') return { text: j.output, exit: j.metadata?.exit_code ?? null }; } catch { /* plain text */ }
  }
  return { text: s, exit: null };
}

/** apply_patch text → { path, old, new, added } (the first file; '-' lines old, '+' lines new; added: a new file). */
export function patchDiff(patch: unknown): { path: string; old: string; new: string; added: boolean } | null {
  const p = String(patch || '');
  const file = p.match(/^\*\*\* (?:Update|Add|Delete) File: (.+)$/m);
  if (!file) return null;
  const add = /^\*\*\* Add File:/.test(file[0]);
  const all = p.split('\n');
  const body = all.slice(all.findIndex(l => l.startsWith('*** ') && /File:/.test(l)) + 1);
  const old: string[] = [], neu: string[] = [];
  for (const l of body) {
    if (/^\*\*\* (End Patch|Update File|Add File|Delete File)/.test(l)) break;
    if (l.startsWith('@@')) continue;
    if (l.startsWith('-')) old.push(l.slice(1));
    else if (l.startsWith('+')) neu.push(l.slice(1));
    else if (l.startsWith(' ')) { old.push(l.slice(1)); neu.push(l.slice(1)); }
  }
  return { path: file[1]!.trim(), old: add ? '' : old.join('\n'), new: neu.join('\n'), added: add };
}

// a shell command as a tool: plain reads and searches get their own kind (the screen shows them as
// Files / Search either way; the kind lets a burst of reads become one speed-read)
function classify(cmd: string): { kind: ToolKind; path?: string; title?: string } {
  const c = String(cmd || '').trim();
  if (/^apply_patch\b/.test(c) || /\bapply_patch\s*<</.test(c)) return { kind: 'edit' };
  const single = !/[|;&]|\n/.test(c.replace(/2>\/dev\/null/g, ''));
  let m: RegExpMatchArray | null;
  if (single && (m = c.match(/^(?:cat|nl(?:\s+-\w+)*|head(?:\s+-n?\s*\d+)?|sed\s+-n\s+'[^']*')\s+([^\s|;&<>]+)\s*$/))) return { kind: 'read', path: m[1]! };
  if (single && (m = c.match(/^(?:rg|grep)(?:\s+-\S+)*\s+(?:"([^"]+)"|'([^']+)'|(\S+))/))) return { kind: 'search', title: `grep ${m[1] || m[2] || m[3]}` };
  if (single && /^(ls|find|fd|tree)\b/.test(c)) return { kind: 'search', title: c.split(/\s+/)[0] === 'find' ? `glob ${c}` : c };
  return { kind: 'execute' };
}

/** Meta from the first rows (cheap: discovery reads only the head of the file). */
export function codexMeta(rows: Row[]): { id: string | null; cwd: string | null; parent: string | null; started: string | null } {
  const meta = rows.find(r => r?.type === 'session_meta')?.payload || {};
  return { id: meta.id || meta.session_id || null, cwd: meta.cwd || null, parent: meta.parent_thread_id || (meta.source && typeof meta.source === 'object' && meta.source.subagent ? 'subagent' : null), started: meta.timestamp || null };
}

/** The first real boss message (the picker's title). */
export function codexFirstPrompt(rows: Row[]): string | null {
  for (const r of rows) {
    const p = r?.payload;
    if (r?.type === 'response_item' && p?.type === 'message' && p.role === 'user') {
      const t = textOf(p.content);
      if (t && !CONTEXT.test(t) && !t.startsWith('<subagent_notification>')) return t;
    }
  }
  return null;
}

/** Everything the human typed in these rows (not the context Codex injects, not a subagent's notes). */
export function codexUserTexts(rows: Row[]): string[] {
  const out: string[] = [];
  for (const r of rows) {
    const p = r?.payload;
    if (r?.type !== 'response_item' || p?.type !== 'message' || p.role !== 'user') continue;
    const t = textOf(p.content);
    if (t && !CONTEXT.test(t) && !t.startsWith('<subagent_notification>')) out.push(t);
  }
  return out;
}

export function normaliseCodex(rows: Row[], { redact = (s: string) => s }: { redact?: Redact } = {}): Normalised {
  const R = redact;
  const items = rows.map((r, i) => ({ r, i })).filter(({ r }) => r && typeof r === 'object' && r.timestamp && (r.type === 'response_item' || r.type === 'event_msg'));
  const firstUser = items.find(({ r }) => r.type === 'response_item' && r.payload?.type === 'message' && r.payload.role === 'user' && textOf(r.payload.content) && !CONTEXT.test(textOf(r.payload.content)));
  if (!firstUser) return { events: [], startedAt: null };
  const t0 = Date.parse(firstUser.r.timestamp);
  const events: Event[] = [];
  const calls = new Map<string, { tool: string; toolKind: ToolKind; quiet?: boolean }>(); // call_id → the call
  const agents = new Map<string, string>(); // spawned agent id → spawn call id
  let inTurn = false, turnAsked = false, lastText: AgentText | null = null;
  let rowKey = '', blk = 0;
  const emit = <E extends Event = Event>(ev: UnkeyedEvent<E>): E => { const e = { ...ev, key: `${rowKey}:${blk++}` } as unknown as E; events.push(e); return e; };
  const closeTurn = (t: number, extra: { aborted?: boolean } = {}) => {
    if (lastText) (lastText as unknown as { kind: string }).kind = 'agent_final';
    lastText = null; inTurn = false; turnAsked = false;
    emit({ t, kind: 'turn_end', ...extra });
  };

  for (const { r, i } of items) try {
    const t = +((Date.parse(r.timestamp) - t0) / 1000).toFixed(2);
    const p = r.payload || {};
    rowKey = p.call_id ? `${p.call_id}${p.type?.endsWith('_output') ? ':out' : ''}` : `L${i}`; blk = 0;
    if (r.type === 'event_msg') {
      if (p.type === 'task_started') { inTurn = true; turnAsked = false; }
      else if (p.type === 'task_complete') closeTurn(t);
      else if (p.type === 'turn_aborted') closeTurn(t, { aborted: true });
      continue;
    }
    // ---- response items ----
    if (p.type === 'message') {
      const text = textOf(p.content);
      if (!text) continue;
      if (p.role === 'user') {
        if (text.startsWith('<subagent_notification>')) {
          let body: Row = {}; try { body = JSON.parse(text.replace(/^<subagent_notification>\s*/, '').replace(/\s*<\/subagent_notification>\s*$/, '')); } catch { /* keep the raw text */ }
          const st = body.status && typeof body.status === 'object' ? body.status : {};
          const done = st.completed ?? st.errored ?? st.failed ?? '';
          emit({ t, kind: 'subagent_end', id: agents.get(body.agent_path) || body.agent_path || null, status: Object.keys(st)[0] || 'finished', excerpt: clip(R(String(done)), 160) });
          continue;
        }
        if (CONTEXT.test(text)) continue;
        const midTask = inTurn && turnAsked; // typed while the dev works: the boss changing their mind
        turnAsked = true;
        if (!inTurn) inTurn = true; // older rollouts: no task_started rows
        emit({ t, kind: 'user_msg', text: R(text), ...(midTask ? { midTask: true } : {}) });
        continue;
      }
      if (p.role === 'assistant') {
        lastText = emit<AgentText>({ t, kind: 'agent_text', text: R(text) });
        continue;
      }
      continue; // developer / system text
    }
    if (p.type === 'function_call' || p.type === 'custom_tool_call' || p.type === 'local_shell_call') {
      lastText = null;
      const name: string = p.name || (p.type === 'local_shell_call' ? 'shell' : 'tool');
      const args: Row = p.type === 'custom_tool_call' ? { input: p.input } : p.type === 'local_shell_call' ? (p.action || {}) : parseArgs(p.arguments);
      const id: string = p.call_id || p.id || rowKey;
      if (name === 'spawn_agent') {
        emit({ t, kind: 'subagent_start', id, title: R(clip(String(args.message || args.prompt || '').split('\n')[0], 120)), excerpt: clip(R(String(args.message || args.prompt || '')), 240) });
        calls.set(id, { tool: name, toolKind: 'delegate' });
        continue;
      }
      if (/^(wait_agent|wait|send_input|close_agent|resume_agent|list_agents)$/.test(name)) { calls.set(id, { tool: name, toolKind: 'delegate', quiet: true }); continue; }
      if (name === 'request_user_input') {
        const qs = Array.isArray(args.questions) ? args.questions : [];
        emit({ t, kind: 'question', id, questions: qs.map((q: Row) => ({ header: q.header == null ? q.header : R(String(q.header)), question: R(String(q.question || '')), options: (q.options || []).map((o: Row) => R(String(o?.label ?? o))) })) });
        calls.set(id, { tool: name, toolKind: 'ask' });
        continue;
      }
      if (name === 'update_plan') {
        const plan = Array.isArray(args.plan) ? args.plan : [];
        emit({ t, kind: 'tool_call', id, tool: name, toolKind: 'think', title: 'plan update', plan: plan.map((x: Row) => ({ text: R(String(x.step || '')), status: x.status })) });
        calls.set(id, { tool: name, toolKind: 'think' });
        continue;
      }
      const patch = name === 'apply_patch' ? String(args.input ?? args.patch ?? '') : null;
      const cmd = patch == null ? commandOf(args) : '';
      const cls = patch != null ? { kind: 'edit' as ToolKind } : classify(cmd);
      const ev: Omit<ToolCall, 'key'> = { t, kind: 'tool_call', id, tool: patch != null ? 'apply_patch' : name, toolKind: cls.kind, title: '' };
      if (cls.kind === 'edit') {
        const d = patchDiff(patch ?? (cmd.match(/\*\*\* Begin Patch[\s\S]*?\*\*\* End Patch/) || [''])[0]);
        if (d) { ev.diff = !d.added ? { path: R(d.path), old: clip(R(d.old), 600), new: clip(R(d.new), 600) } : writeDiff(R(d.path), R(d.new)); ev.locations = [R(d.path)]; ev.title = `Edit ${R(d.path)}`; }
        else { ev.toolKind = 'execute'; ev.title = R(clip(cmd, 160)); ev.command = R(clipCommand(cmd)); }
      } else if (cls.kind === 'read') { ev.title = `Read ${R(cls.path!)}`; ev.locations = [R(cls.path!)]; ev.command = R(clipCommand(cmd)); }
      else if (cls.kind === 'search') { ev.title = R(clip(cls.title, 160)); ev.command = R(clipCommand(cmd)); }
      else {
        ev.title = R(clip(cmd || name, 160));
        if (cmd) ev.command = R(clipCommand(cmd));
        else if (name !== 'shell' && name !== 'exec_command') { ev.toolKind = /web|fetch|search/i.test(name) ? 'fetch' : /goal|plan|todo|memory/i.test(name) ? 'think' : 'other'; ev.title = name; }
      }
      calls.set(id, { tool: ev.tool, toolKind: ev.toolKind });
      emit(ev);
      continue;
    }
    if (p.type === 'web_search_call') {
      const q = p.action?.query || p.query || '';
      emit({ t, kind: 'tool_call', id: p.id || rowKey, tool: 'web_search', toolKind: 'fetch', title: `search: ${R(q)}` });
      continue;
    }
    if (p.type === 'function_call_output' || p.type === 'custom_tool_call_output' || p.type === 'local_shell_call_output') {
      const call = calls.get(p.call_id);
      const raw: string = typeof p.output === 'string' ? p.output : p.output?.content ?? JSON.stringify(p.output ?? '');
      const noteAgent = () => { try { const j = JSON.parse(raw); if (j.agent_id) agents.set(j.agent_id, p.call_id); } catch { /* not an id */ } };
      if (!call || call.quiet) {
        // the spawned agent's id, so its notification can be matched to the hand-off
        if (call?.tool === 'spawn_agent' || !call) noteAgent();
        continue;
      }
      if (call.tool === 'spawn_agent') { noteAgent(); emit({ t, kind: 'subagent_ack', id: p.call_id, excerpt: '' }); continue; }
      if (call.toolKind === 'ask') {
        let ans: Row = {}; try { ans = JSON.parse(raw); } catch { /* free text */ }
        const answers = ans && typeof ans.answers === 'object' ? Object.entries(ans.answers).map(([q, a]: [string, Row]) => ({ q: clip(R(q), 160), a: R(String(a?.answers?.join?.(', ') ?? a)) })) : [{ q: '', a: R(clip(raw, 160)) }];
        emit({ t, kind: 'answer', id: p.call_id, answers });
        continue;
      }
      const { text, exit } = parseOutput(raw);
      const failedText = /\b(FAILED|Traceback|Error:|error:)\b/.test(text) && !/\b0 failed\b/.test(text);
      const notFound = /: command not found\b/.test(text) && call.toolKind === 'edit';
      const ok = !notFound && !(call.toolKind === 'execute' && hardError(text)) && (exit != null ? exit === 0 && !(call.toolKind === 'execute' && /\b\d+ failed\b/.test(text) && !/\b0 failed\b/.test(text)) : !failedText && !/^(apply_patch verification failed|error)/i.test(text));
      // the narrator's short excerpt; for a command or a search also the longer one the screen shows
      const red = R(text), screen = call.toolKind === 'execute' || call.toolKind === 'search' ? screenExcerpt(red) : '';
      emit({ t, kind: 'tool_result', id: p.call_id, tool: call.tool, toolKind: call.toolKind, ok, excerpt: call.toolKind === 'execute' ? headTail(red) : clip(red), ...(screen ? { screen } : {}) });
      continue;
    }
  } catch { /* a malformed row is skipped, never fatal */ }
  // an open turn's last note stays a note (it may still become the reply)
  return { events, startedAt: firstUser.r.timestamp };
}
