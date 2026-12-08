// Chunker: groups normalised events into moments for the director.
// A chunk closes on a quiet gap, on a salient event, or at a cap.
import type { Event, NEvent } from '../types/events.ts';
import type { Chunk, ChunkEvent } from '../types/director.ts';
import { editHead } from '../readers/text.ts';

export const SALIENT = new Set<string>(['user_msg', 'agent_final', 'question', 'answer', 'subagent_start', 'subagent_end', 'turn_end']);

export function chunk(events: Event[], { gap = 2.0, capSeconds = 20, capEvents = 25 } = {}): Array<Chunk & { i: number }> {
  const chunks: Array<{ t0: number; events: NEvent[] }> = [];
  let cur: { t0: number; events: NEvent[] } | null = null;
  const close = () => { if (cur && cur.events.length) chunks.push(cur); cur = null; };
  events.forEach((e, i) => {
    const ev = { ...e, n: i } as NEvent; // n = stable event id the director refers to
    const failed = e.kind === 'tool_result' && e.ok === false;
    if (cur) {
      const last = cur.events[cur.events.length - 1]!;
      if (e.t - last.t > gap || e.t - cur.t0 > capSeconds || cur.events.length >= capEvents) close();
    }
    // salient events open their own chunk (and close the previous one)
    if (SALIENT.has(e.kind) && cur && e.kind !== 'turn_end') close();
    if (!cur) cur = { t0: e.t, events: [] };
    cur.events.push(ev);
    if (SALIENT.has(e.kind) || failed) close();
  });
  close();
  // merge a lone turn_end into the chunk before it, so "waiting" follows the reply
  const out: Array<{ t0: number; events: NEvent[] }> = [];
  for (const c of chunks) {
    if (c.events.length === 1 && c.events[0]!.kind === 'turn_end' && out.length) out[out.length - 1]!.events.push(c.events[0]!);
    else out.push(c);
  }
  return out.map((c, i) => ({ i, t0: c.t0, t1: c.events[c.events.length - 1]!.t, events: c.events }));
}

/** What a written text holds that a person glancing at it would notice: its comments (a TODO first) and the names it defines. */
export function inside(text: string): string {
  const ls = String(text || '').split('\n');
  const comments = ls.map(l => /^\s*(?:\/\/|#|\*|\/\*|--)\s*(.{6,90}?)\s*(?:\*\/)?$/.exec(l)?.[1] ?? '').filter(c => c && !/^[-=*#\/ ]+$/.test(c) && !/^(eslint|@ts-|type: ignore|noqa|prettier)/i.test(c));
  const ranked = [...comments.filter(c => /\b(TODO|FIXME|HACK|XXX|NOTE|WARNING|careful|never|always|why)\b/i.test(c)), ...comments].filter((c, i, a) => a.indexOf(c) === i).slice(0, 2);
  const names = [...new Set(ls.map(l => /^\s*(?:export\s+)?(?:default\s+)?(?:async\s+)?(?:function\*?|class|const|let|def|fn|func|interface|type)\s+([A-Za-z_][\w]{2,40})/.exec(l)?.[1]).filter((x): x is string => !!x))].slice(0, 5);
  const parts = [...(ranked.length ? [`comments: ${ranked.map(c => `"${c}"`).join(', ')}`] : []), ...(names.length ? [`defines: ${names.join(', ')}`] : [])];
  return parts.length ? ` [${parts.join('; ')}]` : '';
}

const COUNTS = /\b\d+ (passed|failed|errors?)\b|^\s*ℹ (pass|fail) \d+\s*$/;

/**
 * Compact text form of a chunk for the prompt: one line per event, ids first.
 * - `notes: false`: the agent's own notes are left out (a narrator that writes lines borrows their names and words,
 *   which the viewer never saw); a chunk of notes alone reads as the dev thinking.
 * - `earlierThan`: events before this #n were held back (routine work just after a line) and come as background.
 * - `screen` (live): what the laptop shows for an event ("[on screen: …]", src/director/screen-note.ts), appended to its line.
 */
export function describeChunk(c: { t0: number; events: ChunkEvent[] }, { notes = true, earlierThan, screen }: { notes?: boolean; earlierThan?: number; screen?: (e: ChunkEvent) => string } = {}): string {
  const lines: string[] = [];
  let split = -1;
  for (const e of c.events) {
    if (split < 0 && earlierThan != null && e.n >= earlierThan) split = lines.length;
    const t = `+${(e.t - c.t0).toFixed(1)}s`;
    switch (e.kind) {
      case 'user_msg': lines.push(`#${e.n} ${t} BOSS${e.midTask ? ' (interrupts while the dev works)' : ''}: "${e.text}"${e.summary ? ` (the chat shows: "${e.summary}")` : ''}`); break;
      // the agent's own note: its intent, never a result (the screen hasn't shown what it announces)
      case 'agent_text': lines.push(notes ? `#${e.n} ${t} (the dev's private note, not shown, intent only) ${e.text.slice(0, 240)}${e.text.length > 240 ? '…' : ''}` : `#${e.n} ${t} (the dev thinks for a moment; nothing on screen)`); break;
      case 'agent_final': lines.push(`#${e.n} ${t} REPLY to boss${e.summary ? ` (the chat shows: "${e.summary}")` : ' (typed into chat, summarised)'}: "${e.text.slice(0, 500)}${e.text.length > 500 ? '…' : ''}"`); break;
      case 'tool_call':
        // a browser action and a message to another agent in words; a command with the agent's own words for it
        if (e.browse) { lines.push(`#${e.n} ${t} BROWSER ${e.browse.act}${e.browse.target ? ` ${e.browse.target}` : ''}${e.browse.url && e.browse.act !== 'open' ? ` (on ${e.browse.url})` : ''}`); break; }
        if (e.msg) { lines.push(`#${e.n} ${t} MESSAGE to a colleague: "${e.msg.text}"`); break; }
        // an edit: which file, new or changed (no line counts: they come from a preview and mislead), and what is in
        // it a person would notice (its comments, the names it defines)
        lines.push(`#${e.n} ${t} ${e.toolKind === 'edit' ? (e.diff && !e.diff.old.trim() ? 'WRITES NEW FILE' : 'EDITS') : e.toolKind.toUpperCase()} ${e.title}${e.desc ? ` (${e.desc})` : ''}${e.toolKind === 'edit' && e.diff ? inside(editHead(e.diff.new)) : ''}${screen?.(e) ?? ''}`); break;
      case 'tool_result': {
        // a read's content and a write that worked add nothing a viewer sees: no result line
        if (e.ok && (e.toolKind === 'read' || e.toolKind === 'edit')) break;
        const ls = (e.excerpt || '').split('\n').filter(l => l.trim() && l !== '…');
        const counts = [...new Set(ls.filter(l => COUNTS.test(l)))];
        // a failed run names the test that failed (the screen shows it), not the output's last lines
        const failing = e.ok ? [] : ls.filter(l => /^✖ (?!failing tests).*\([\d.]+m?s\)\s*$|^(FAILED|ERROR)\s+\S/.test(l)).map(l => `failing test: ${l.replace(/^✖\s*/, '').replace(/\s*\([\d.]+m?s\)\s*$/, '')}`).filter((l, i, a) => a.indexOf(l) === i).slice(0, 2);
        lines.push(`#${e.n} ${t}   ↳ ${e.ok ? 'ok' : 'FAILED'}: ${[...counts, ...failing, ...(failing.length ? [] : ls.slice(-2))].join(' | ').slice(0, 220)}${screen?.(e) ?? ''}`); break;
      }
      case 'question': lines.push(`#${e.n} ${t} ASKS BOSS: ${e.questions.map(q => `"${q.question.slice(0, 140)}" [${q.options.join(' / ')}]`).join('; ')}`); break;
      case 'answer': lines.push(`#${e.n} ${t} BOSS ANSWERS: ${e.answers.map(a => a.a).join('; ')}`); break;
      case 'subagent_start': lines.push(`#${e.n} ${t} HANDS A COLLEAGUE A TASK: ${e.title}`); break;
      case 'subagent_ack': lines.push(`#${e.n} ${t}   ↳ colleague started`); break;
      case 'subagent_end': lines.push(`#${e.n} ${t} COLLEAGUE REPORTS BACK ${e.excerpt || ''}`); break;
      case 'turn_end': lines.push(`#${e.n} ${t} — turn over, now WAITING for the boss${e.pendingSubagents ? ` (colleague still working)` : ''}`); break;
      default: lines.push(`#${e.n} ${t} ${e.kind}`);
    }
  }
  if (c.events.every(e => e.kind === 'agent_text')) lines.push('(nothing visible happens: no screen tools; at most one mutter, or none)');
  if (split > 0) return `Earlier in this stretch (on screen a while ago, while you were quiet: background, not news; a line about it is
about the stretch as a whole, never "still on X" when the screen has moved on):\n${lines.slice(0, split).join('\n')}\nNow:\n${lines.slice(split).join('\n')}`;
  return lines.join('\n');
}
