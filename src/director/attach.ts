// Attaching to a session that is already running: its history builds the narrator's state (who asked
// what, what the agent has done so far) and a quick catch-up for the viewer (two or three short lines, read in
// about ten seconds: the task, where it stands, the last notable thing); the scene then follows from NOW.
// Small histories need no model call; a long one gets one cheap summary call.
import type { Event, ToolCall, ToolResult } from '../types/events.ts';
import type { Narrator } from '../types/providers.ts';
import { describeChunk } from './chunk.ts';
import { parseJSON } from './direct.ts';

/** Text as a person reads it: no envelope tags a harness wraps a paste in (`<pasted_content id=…>`), no markdown marks. */
export const plain = (s: unknown): string => String(s ?? '').replace(/<\/?[A-Za-z_][\w:-]*(?:\s[^<>]*)?\/?>/g, ' ').replace(/\*\*|`/g, '').replace(/^\s*(?:#{1,6}\s+|>\s+|[-*]\s+)/, '').replace(/\s+/g, ' ').trim();
const clip = (s: unknown, n: number) => { const t = plain(s); return t.length > n ? t.slice(0, n - 1).trimEnd() + '…' : t; };
/** A file's name; '' when redaction took it (a « » mark, or nothing left but dots). */
const base = (p: unknown) => { const b = String(p || '').split('/').filter(Boolean).pop() || ''; return /«|^[.…\s]*$/.test(b) ? '' : b; };
/** Events: past this, one summary call (if the budget allows). */
export const LONG_HISTORY = 120;

export interface Recap {
  ask: string;
  midTurn: boolean;
  waiting: boolean;
  /** The viewer's catch-up as one string (the lines joined). */
  line: string;
  /** The viewer's catch-up: two or three short lines (the task, where it stands, the last notable thing). */
  lines: string[];
  /** The narrator's story so far (state.summary): plain facts only. */
  story: string;
  counts: Partial<Record<'asks' | 'reads' | 'edits' | 'commands' | 'failed' | 'turns', number>>;
}

/** Where things stand, deterministic (no model call). */
export function recap(events: Event[]): Recap {
  const ev = events || [];
  if (!ev.length) { const l = 'A fresh session: watching from the first move.'; return { ask: '', midTurn: false, waiting: false, line: l, lines: [l], story: '', counts: {} }; }
  const lastAskI = ev.findLastIndex(e => e.kind === 'user_msg' && !e.midTask);
  const firstAsk = ev.find(e => e.kind === 'user_msg');
  const askEv = lastAskI >= 0 ? ev[lastAskI] : undefined;
  const ask = askEv?.kind === 'user_msg' ? askEv.text : '';
  const since = ev.slice(Math.max(0, lastAskI));
  const last = ev[ev.length - 1]!;
  const waiting = last.kind === 'turn_end' || last.kind === 'question' || last.kind === 'agent_final';
  const calls = since.filter((e): e is ToolCall => e.kind === 'tool_call');
  const results = since.filter((e): e is ToolResult => e.kind === 'tool_result');
  const files = (k: string) => [...new Set(calls.filter(c => c.toolKind === k).map(c => base(c.locations?.[0] || c.diff?.path)).filter(Boolean))];
  const counts = {
    asks: ev.filter(e => e.kind === 'user_msg').length,
    reads: calls.filter(c => c.toolKind === 'read' || c.toolKind === 'search').length,
    edits: calls.filter(c => c.toolKind === 'edit').length,
    commands: calls.filter(c => c.toolKind === 'execute').length,
    failed: results.filter(r => r.ok === false).length,
    turns: ev.filter(e => e.kind === 'turn_end').length,
  };
  const edited = files('edit');
  const bits: string[] = [];
  if (counts.reads) bits.push(`${counts.reads} ${counts.reads === 1 ? 'read' : 'reads'}`);
  if (counts.edits) bits.push(`${counts.edits} ${counts.edits === 1 ? 'edit' : 'edits'}${edited.length ? ` (${edited.slice(0, 2).join(', ')}${edited.length > 2 ? '…' : ''})` : ''}`);
  if (counts.commands) bits.push(`${counts.commands} ${counts.commands === 1 ? 'command' : 'commands'}${counts.failed ? `, ${counts.failed} failed` : ''}`);
  // the last notable thing: a command that failed, else the last edit (only while it is under way)
  const lastRes = [...results].reverse()[0], lastEdit = [...calls].reverse().find(c => c.toolKind === 'edit');
  const lastThing = lastRes?.ok === false ? 'Last: a command failed.' : lastEdit ? `Last: an edit${base(lastEdit.locations?.[0] || lastEdit.diff?.path) ? ` to ${base(lastEdit.locations?.[0] || lastEdit.diff?.path)}` : ''}.` : '';
  const lines = waiting
    ? [ask ? `The last ask: “${gist(ask)}”` : 'Between jobs.', `Done${bits.length ? `: ${bits.join(', ')}` : ''}.`, 'Now waiting for the boss.']
    : [ask ? `The ask: “${gist(ask)}”` : 'Under way.', bits.length ? `So far: ${bits.join(', ')}.` : 'Just getting started.', lastThing].filter(Boolean);
  const line = lines.join(' ');
  const story = [
    firstAsk?.kind === 'user_msg' && firstAsk !== askEv ? `Session started with: "${clip(firstAsk.text, 120)}".` : '',
    counts.turns ? `${counts.turns} ${counts.turns === 1 ? 'job' : 'jobs'} done before this one.` : '',
    ask ? `Current ask: "${clip(ask, 160)}".` : '',
    bits.length ? `On it so far: ${bits.join(', ')}.` : '',
    waiting ? 'Right now the dev is waiting for the boss.' : 'The dev is in the middle of it.',
  ].filter(Boolean).join(' ');
  return { ask: clip(ask, 120), midTurn: !waiting, waiting, line, lines, story, counts };
}

/** An ask in a few words: its first sentence (with the next ones while it is under four words), at most nine
 *  words (a longer one ends at a word, with "…"). */
export function gist(text: string, words = 9): string {
  const sentences = plain(text).split(/(?<=[.!?])\s/);
  let first = '';
  for (const x of sentences) { first = first ? `${first} ${x}` : x; if (first.split(' ').length >= 4) break; }
  const w = first.split(' ');
  return w.length <= words ? first.replace(/[.!?]$/, '') : `${w.slice(0, words).join(' ').replace(/[,;:.!?]+$/, '')}…`;
}

const ago = (ms: number) => { const m = Math.max(0, Math.round(ms / 60e3)); return m < 1 ? 'just now' : m < 60 ? `${m} min ago` : m < 48 * 60 ? `${Math.round(m / 60)} h ago` : `${Math.round(m / 1440)} days ago`; };

/**
 * "Previously on…": a session opened again, with what happened since its last episode
 * ended (the events not saved yet). Deterministic; the cheap summary call, after consent, may follow.
 */
export function previously(unseen: Event[], endedAt: number, now = Date.now()): { line: string; lines: string[]; events: number } {
  const when = ago(now - endedAt);
  if (!unseen.length) { const lines = ['Nothing new since you last watched.']; return { line: `Previously on… (since you last watched, ${when}): ${lines[0]}`, lines, events: 0 }; }
  const r = recap(unseen);
  // everything missed counts (recap's own counts are the last ask's turn only)
  const calls = unseen.filter((e): e is ToolCall => e.kind === 'tool_call'), failed = unseen.filter((e): e is ToolResult => e.kind === 'tool_result' && e.ok === false).length;
  const c = { asks: r.counts.asks, reads: calls.filter(x => x.toolKind === 'read' || x.toolKind === 'search').length, edits: calls.filter(x => x.toolKind === 'edit').length, commands: calls.filter(x => x.toolKind === 'execute').length, failed }, bits: string[] = [];
  if (c.reads) bits.push(`${c.reads} ${c.reads === 1 ? 'read' : 'reads'}`);
  if (c.edits) bits.push(`${c.edits} ${c.edits === 1 ? 'edit' : 'edits'}`);
  if (c.commands) bits.push(`${c.commands} ${c.commands === 1 ? 'command' : 'commands'}${c.failed ? `, ${c.failed} failed` : ''}`);
  const lines = [
    c.asks ? `${c.asks === 1 ? 'A new ask' : `${c.asks} new asks`}${r.ask ? `${c.asks === 1 ? '' : ', the last'}: “${gist(r.ask)}”` : '.'}` : '',
    bits.length ? `${bits.join(', ')}.`.replace(/^./, x => x.toUpperCase()) : c.asks ? '' : 'A little talk.',
    r.waiting ? 'Now waiting for the boss.' : 'Now in the middle of it.',
  ].filter(Boolean);
  return { line: `Previously on… (since you last watched, ${when}): ${lines.join(' ')}`, lines, events: unseen.length };
}

/**
 * A paired session catches up over more of its history (the user asked to watch it, mid-way):
 * the last 300 events, at most 40,000 characters (~10k tokens; a fraction of a cent on a cheap model).
 */
export const PAIR_CATCHUP = { minEvents: 12, events: 300, maxChars: 40000 };

/** A catch-up line's hard limit (characters): longer ones are refused (the deterministic lines stay), never cut. */
export const RECAP_LINE_MAX = 72;
/**
 * One cheap call for a long history: the last events as the director sees them (capped) → the narrator's story
 * (two sentences, plain facts) and the viewer's catch-up (two or three short lines, each under RECAP_LINE_MAX).
 */
export async function summariseHistory(events: Event[], { narrator, model, timeoutMs = 8000, tag = 'attach', follow, allowed, last = 60, maxChars = 6000 }: { narrator: Narrator; model?: string; timeoutMs?: number; tag?: string; follow?: string; allowed?: () => boolean; last?: number; maxChars?: number }): Promise<{ summary: string; lines: string[] | null; cost: number }> {
  const tailEv = events.slice(-last).map((e, i) => ({ ...e, n: i }));
  // the newest part when it is too long: where it stands matters most
  const text = describeChunk({ t0: tailEv[0]?.t || 0, events: tailEv }).slice(-maxChars);
  // the boss's own words first, whatever the last events were about: the job is what the boss asked
  const asks = events.filter(e => e.kind === 'user_msg' && !e.midTask) as Array<Event & { kind: 'user_msg'; text: string }>;
  const first = asks[0], cur = asks.at(-1);
  const head = [first ? `The boss's first ask: "${clip(first.text, 240)}"` : '', cur && cur !== first ? `The boss's current ask: "${clip(cur.text, 240)}"` : ''].filter(Boolean).join('\n');
  const sys = 'You summarise a coding agent\'s work session for a narrator and a viewer who join late. Plain facts; no names of tools, no file paths, no numbers of lines.\n'
    + '- "summary": two short sentences for the narrator: what the boss asked, what has been done, where it stands.\n'
    + `- "lines": the viewer's catch-up, read in ten seconds: two or three lines, each under ${RECAP_LINE_MAX - 12} characters: the boss's job in plain words (from the boss's asks, never a sub-step or a tool's label such as "Task"), where it stands now, the last notable thing.\n`
    + 'Reply with JSON {"summary":"...","lines":["...","..."]}.';
  const r = await narrator.call({ system: sys, user: head ? `${head}\n\n${text}` : text, tag, follow, model, maxTokens: 260, retries: 0, timeoutMs, allowed });
  const j = parseJSON(r.text), s = j.summary;
  if (typeof s !== 'string' || !s.trim()) throw new Error('no summary in the reply');
  // the viewer's lines only when they keep to the limit: one over it and the deterministic lines stay (nothing is cut)
  const ls = Array.isArray(j.lines) ? j.lines.map((x: unknown) => String(x ?? '').replace(/\s+/g, ' ').trim()).filter(Boolean) : [];
  const lines = ls.length >= 1 && ls.length <= 3 && ls.every((x: string) => x.length <= RECAP_LINE_MAX) ? ls : null;
  return { summary: clip(s, 400), lines, cost: r.usage.cost || 0 };
}
