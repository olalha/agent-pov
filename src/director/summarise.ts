// Message summaries for the laptop's chat: the boss's prompts, the agent's replies, its questions
// and the boss's answers become one chat-style line of ~12–15 words with the same meaning.
// One small LLM call per message (cached by a hash of kind + text), and a deterministic fallback
// (the first sentence, trimmed) when the call fails or is too slow.
// Live mode calls summariseText() with a time limit and an in-memory cache; replay can summarise a
// whole session first (summariseEvents) so its timeline carries the summaries and plays with no calls.
import { createHash } from 'node:crypto';
import type { Event } from '../types/events.ts';
import type { Script } from '../types/director.ts';
import type { Narrator, LlmResult } from '../types/providers.ts';
import { fallbackSummary, shortOption } from '../shared/screen.ts';
import { chunk } from './chunk.ts';

export { fallbackSummary };
export const KINDS = new Set(['user_msg', 'agent_final', 'question', 'answer']);
export type MessageEvent = Extract<Event, { kind: 'user_msg' | 'agent_final' | 'question' | 'answer' }>;
export const isMessage = (e: Event): e is MessageEvent => KINDS.has(e.kind);

const SYSTEM = `You shorten chat messages for a tiny on-screen messenger. A developer's real work session is replayed; viewers glance at the chat for a second or two.
Rewrite the message as ONE chat line of 8 to 14 words (hard limit: 14 words) that keeps its meaning.
Write natural, grammatical English that a person would actually type: no telegraphese, no dropped words
("how report_currency applies", never "how apply report_currency"). The boss may be terse and lower-case.
- the main ask or outcome first; keep the key facts (test counts, totals, currencies, the decision asked for); drop details
- keep the speaker's own short, memorable words VERBATIM when the message has them (like "it's a mess", "go", "sorry",
  "quick one", "I want to see the diffs"): people remember those
- same speaker and register: the BOSS writes terse and casual (lower case is fine); the DEVELOPER writes in the first person
- add nothing: no facts, order, conditions, opinions or jokes that are not in the message
- no time words (tonight, today, this morning, earlier, yesterday) and nothing about the session, the model or its tools
  ("this session's model has no image input"): only the work and its outcome
- plain text: no markdown, no quotes around the line, no emoji, no preamble
Output only the line.`;
const ROLE: Record<string, string> = {
  user_msg: 'BOSS → developer (a request or instruction; keep their own sign-off or aside if there is one, e.g. "go.", "quick one", "it\'s a mess")',
  agent_final: 'DEVELOPER → boss (the reply after the work: lead with the outcome)',
  question: 'DEVELOPER → boss (multiple-choice questions; ask them briefly as one line, without listing the options)',
  answer: 'BOSS → developer (the options they picked; terse, 5 to 12 words)',
};

/** A message that fits the chat as it is: one plain line of at most 14 words (no markdown, no code). */
export const asWritten = (text: string): boolean => { const t = text.trim(); return !!t && !/\n|```|\*\*|^#|`/.test(t) && t.split(/\s+/).length <= 14 && t.length <= 110; };

/** The text a message event carries, per kind. */
export function messageText(ev: MessageEvent): string {
  if (ev.kind === 'question') return ev.questions.map(q => `${q.question} [${q.options.join(' / ')}]`).join('\n');
  if (ev.kind === 'answer') return ev.answers.map(a => a.a).join('\n');
  return String(ev.text || '');
}
export const summaryKey = (kind: string, text: string): string => createHash('sha256').update(`${kind}\n${text}`).digest('hex').slice(0, 16);
export function fallbackFor(kind: string, text: string): string {
  if (kind === 'answer') return text.split('\n').map(a => shortOption(a, 40)).join(' · ');
  if (kind === 'question') return fallbackSummary(text.split('\n').map(q => q.replace(/\s*\[[^\]]*\]$/, '')).join(' '));
  return fallbackSummary(text);
}
/** A usable line: plain, one line, 3+ words (length is checked by the caller). */
export function cleanSummary(s: unknown): string | null {
  let t = String(s || '').replace(/<think>[\s\S]*?<\/think>/g, '').split('\n').map(x => x.trim()).filter(Boolean)[0] || '';
  t = t.replace(/^(summary|line|boss|developer|you|me)\s*:\s*/i, '').replace(/^["'“”‘’`]+|["'“”‘’`]+$/g, '').replace(/\*\*|__|`/g, '').replace(/\s+/g, ' ').trim();
  return t && t.split(' ').length >= 3 ? t : null;
}
const MAX_WORDS = 16;
/** Too long: cut at the last clause break before the limit (else at the limit, with an ellipsis). */
export function trimToClause(t: string, max = MAX_WORDS): string {
  const w = t.split(' '); if (w.length <= max) return t;
  const head = w.slice(0, max).join(' '), cut = Math.max(head.lastIndexOf(','), head.lastIndexOf(';'), head.lastIndexOf(' —'));
  return cut > head.length * 0.5 ? head.slice(0, cut).trim() : head.replace(/[,;:–-]+$/, '') + '…';
}

// the words a narrator's line picks up from a message: quoted phrases, names, longer shared words
const COMMON = new Set(['there', 'their', 'these', 'those', 'where', 'which', 'while', 'about', 'after', 'before', 'every', 'should', 'would', 'could', 'still', 'again', 'other', 'being', 'right', 'thing', 'things']);
export function keepHints(text: string, lines: string[]): string[] {
  const msg = String(text), low = msg.toLowerCase(), out = new Set<string>();
  for (const raw of lines) {
    const l = String(raw).replace(/\[[^\]]+\]/g, ' ');
    // a quote opens after a space and closes before a space or punctuation ("'It's a mess.'")
    for (const m of l.matchAll(/(?:^|\s)'(.{2,40}?)'(?=[\s.,!?]|$)/g)) { const q = m[1]!.replace(/[.!?,]+$/, '').trim(); if (q && low.includes(q.toLowerCase())) out.add(q.toLowerCase()); }
    // a name: capitalised in the message in mid-sentence ("ask Doreen before")
    for (const m of l.matchAll(/\b([A-Z][a-z]{2,})\b/g)) if (new RegExp(`[a-z,;:]\\s+${m[1]}\\b`).test(msg)) out.add(m[1]!);
    for (const w of l.toLowerCase().match(/\b[a-z]{5,}\b/g) || []) if (!COMMON.has(w) && new RegExp(`\\b${w}\\b`).test(low) && ![...out].some(x => x.toLowerCase().includes(w))) out.add(w);
  }
  return [...out].slice(0, 4);
}
/** Per message event of a session: the lines its chunk says in a directed script. */
export function linesByMessage(events: Event[], script: Script): Map<number, string[]> {
  const byChunk = new Map((script.chunks || []).map(c => [c.i, (c.beats || []).filter(b => b.say?.text).map(b => String(b.say!.text))]));
  const out = new Map<number, string[]>();
  for (const c of chunk(events)) for (const e of c.events) if (KINDS.has(e.kind)) out.set(e.n, byChunk.get(c.i) || []);
  return out;
}

export interface SummaryCacheEntry { kind: string; summary: string; model: string; ts: string }
export type SummaryCache = Map<string, SummaryCacheEntry>;
export interface SummaryResult { summary: string; source: 'cache' | 'llm' | 'fallback' | 'as-written'; cost: number; ms: number; error?: string }

/**
 * One message → its chat line. timeoutMs: give up and use the fallback (a late answer still lands in
 * the cache for next time). allowed: checked before every call (no call once the follow stopped).
 */
export async function summariseText(kind: string, text: string, { narrator, model, cache = null, timeoutMs = 0, tag = 'summary', follow, keep = [], allowed }: { narrator: Narrator; model?: string; cache?: SummaryCache | null; timeoutMs?: number; tag?: string; follow?: string; keep?: string[]; allowed?: () => boolean }): Promise<SummaryResult> {
  // a message already short enough for the chat is shown as written: no call, no rewording (the boss's own words)
  if (asWritten(text)) return { summary: text.trim().replace(/\s+/g, ' '), source: 'as-written', cost: 0, ms: 0 };
  const k = summaryKey(kind, keep.length ? `${text}\nkeep: ${keep.join(' | ')}` : text);
  const has = (s: string) => keep.every(w => s.toLowerCase().includes(w.toLowerCase()));
  const keepNote = keep.length ? `\n\nThe line MUST contain these words from the message, verbatim: ${keep.map(w => `"${w}"`).join(', ')}.` : '';
  const hit = cache?.get(k); if (hit?.summary) return { summary: hit.summary, source: 'cache', cost: 0, ms: 0 };
  const t0 = Date.now();
  const usedModel = model || narrator.model;
  const ask = (extra = ''): Promise<{ r: LlmResult; summary: string | null }> => narrator.call({ system: SYSTEM, user: `${ROLE[kind] || 'message'}:\n\n${text.slice(0, 3000)}${keepNote}${extra}`, tag, follow, model, temperature: 0.3, maxTokens: 400, json: false, retries: timeoutMs ? 0 : 2, allowed })
    .then(r => ({ r, summary: cleanSummary(r.text) }));
  // offline only (live has no time): one more try when a hint the line needs got lost, and one when it runs long
  const call = ask().then(async (v) => {
    const count = (s: string) => keep.filter(w => s.toLowerCase().includes(w.toLowerCase())).length;
    for (let i = 0; i < 2 && keep.length && !timeoutMs && v.summary && !has(v.summary); i++) {
      const v2 = await ask(`\n\n(Your last line, "${v.summary}", lost some of those words.)`).catch(() => null);
      if (v2?.summary) { v2.r.usage.cost = (v2.r.usage.cost || 0) + (v.r.usage.cost || 0); if (count(v2.summary) >= count(v.summary)) v = v2; }
    }
    if (v.summary && v.summary.split(' ').length > MAX_WORDS && !timeoutMs) {
      const v2 = await ask(`\n\n(Your last line had ${v.summary.split(' ').length} words: "${v.summary}". At most 13 words.)`).catch(() => null);
      if (v2?.summary) v2.r.usage.cost = (v2.r.usage.cost || 0) + (v.r.usage.cost || 0);
      if (v2?.summary && v2.summary.split(' ').length < v.summary.split(' ').length) v = v2;
    }
    return v.summary ? { ...v, summary: trimToClause(v.summary) } : v;
  });
  let out: { r: LlmResult; summary: string | null } | null | { error: Error };
  try {
    out = timeoutMs ? await Promise.race([call, new Promise<null>(res => setTimeout(() => res(null), timeoutMs).unref())]) : await call;
  } catch (e) { out = { error: e as Error }; }
  const set = (summary: string) => cache?.set(k, { kind, summary, model: usedModel, ts: new Date().toISOString() });
  if (out && 'summary' in out && out.summary) { set(out.summary); return { summary: out.summary, source: 'llm', cost: out.r.usage.cost || 0, ms: Date.now() - t0 }; }
  // too slow or failed: the fallback now; a late answer still lands in the cache for next time
  if (out === null) call.then(v => { if (v?.summary) set(v.summary); }).catch(() => {});
  return { summary: fallbackFor(kind, text), source: 'fallback', cost: out && 'r' in out ? out.r.usage.cost || 0 : 0, ms: Date.now() - t0, ...(out && 'error' in out ? { error: out.error.message } : {}) };
}

/** Every message event of a session, one after another (the provider's rate limits). Sets ev.summary. */
export async function summariseEvents(events: Event[], { narrator, model, cache = new Map(), script = null, log = () => {} }: { narrator: Narrator; model?: string; cache?: SummaryCache; script?: Script | null; log?: (m: string) => void }): Promise<{ cost: number }> {
  let cost = 0;
  const lines = script ? linesByMessage(events, script) : new Map<number, string[]>();
  for (const [n, ev] of events.entries()) {
    if (!isMessage(ev)) continue;
    const text = messageText(ev), keep = keepHints(text, lines.get(n) || []);
    const r = await summariseText(ev.kind, text, { narrator, model, cache, keep, tag: 'summary' });
    cost += r.cost; ev.summary = r.summary;
    log(`${ev.kind.padEnd(11)} [${r.source}]${keep.length ? ` keep ${JSON.stringify(keep)}` : ''} ${r.summary}`);
  }
  return { cost };
}
