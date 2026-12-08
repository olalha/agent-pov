// Drafts the "use when" notes of the repertoire (src/config/phrase-notes.json): for each line, what it presupposes,
// in a few words, plus tags from a fixed vocabulary the compiler and the critic can check. A draft to review: the
// file is data, kept apart from the library so a library rebuild never overwrites it. Existing notes are kept.
//   OPENROUTER_API_KEY=… node tools/phrase-notes.ts [--model deepseek/deepseek-v4.1-flash] [--ledger calls.jsonl] [--out file]
//   ANTHROPIC_API_KEY=… node tools/phrase-notes.ts --provider anthropic [--model claude-sonnet-5-5] …
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openRouter, anthropic } from '../src/server/providers/narrator.ts';
import { openLedger } from '../src/server/ledger.ts';
import type { PhraseLibrary } from '../src/types/phrases.ts';

const args = process.argv.slice(2), opt = (k: string) => { const i = args.indexOf(`--${k}`); return i >= 0 ? args[i + 1] : undefined; };
const LIB = JSON.parse(readFileSync(fileURLToPath(new URL('../src/config/phrases.json', import.meta.url)), 'utf8')) as PhraseLibrary;
const OUT = opt('out') ?? fileURLToPath(new URL('../src/config/phrase-notes.json', import.meta.url));
const notes: Record<string, { use: string; needs?: string[] }> = existsSync(OUT) ? JSON.parse(readFileSync(OUT, 'utf8')) : {};
// the tags a draft may set (the prompt below names all five); the compiler knows a few more, set by hand in the
// notes file (src/director/compile.ts, needs), and existing notes are never redrafted
export const NEEDS = ['prior-ask', 'prior-fail', 'own-change', 'unexpected', 'an-ask'] as const;

const viaAnthropic = opt('provider') === 'anthropic';
const key = viaAnthropic ? process.env.ANTHROPIC_API_KEY : process.env.OPENROUTER_API_KEY;
if (!key) { console.error(`needs ${viaAnthropic ? 'ANTHROPIC_API_KEY' : 'OPENROUTER_API_KEY'}`); process.exit(2); }
const ledger = openLedger(opt('ledger') ?? null);
const llm = viaAnthropic ? anthropic({ key, model: opt('model') ?? 'claude-sonnet-5-5', baseUrl: 'https://api.anthropic.com', ledger })
  : openRouter({ key, model: opt('model') ?? 'deepseek/deepseek-v4.1-flash', baseUrl: 'https://openrouter.ai/api/v1', ledger });
const title = new Map(LIB.categories.map(c => [c.id, c.title ?? c.id]));
const todo = LIB.phrases.filter(p => !notes[p.id]);
const SYSTEM = `You annotate a library of short recorded lines a developer character says while watching a coding agent work.
For each line, write "use": when it fits, in 4 to 10 words, saying what it PRESUPPOSES (what must already have happened
for the line to make sense). Then "needs": zero or more tags from exactly this list, only when the line clearly depends on it:
- "prior-ask": the boss has asked for things before (lines like "Another quick change", "Again???", "Here we go again").
- "prior-fail": something failed earlier in the episode (lines like "Oh, not again…", "One more time").
- "own-change": the dev's own change or fix just failed (lines like "Of course it broke…", "I JUST fixed that").
- "unexpected": something surprising or odd just appeared on screen (lines like "Huh. That's… new.", "Wait, what?").
- "an-ask": the boss's latest message asks for something, a task or a change (lines that take it on: "On it.", "Sure, boss…"; never after thanks or a sign-off).
Most lines need no tag. Answer JSON only: {"notes": {"<id>": {"use": "...", "needs": [...]}}}.`;
for (let i = 0; i < todo.length; i += 25) {
  const batch = todo.slice(i, i + 25);
  const user = batch.map(p => `${p.id} | ${title.get(p.category)} | "${p.caption}"`).join('\n');
  const r = await llm.call({ system: SYSTEM, user, tag: 'phrase-notes', json: true, maxTokens: 4000, timeoutMs: 120000 }); // 25 notes need room (a cut-off reply is not JSON)
  const body = r.text.slice(r.text.indexOf('{'), r.text.lastIndexOf('}') + 1);
  let got: Record<string, { use?: unknown; needs?: unknown }> = {};
  try { got = (JSON.parse(body) as { notes?: typeof got }).notes ?? {}; } catch { const raw = join(tmpdir(), `phrase-notes.raw-${i}.txt`); writeFileSync(raw, r.text); console.error(`batch ${i}: not JSON (${r.text.length} chars), skipped; the reply is in ${raw}`); }
  for (const p of batch) {
    const n = got[p.id]; if (!n || typeof n.use !== 'string') continue;
    const needs = Array.isArray(n.needs) ? n.needs.filter((x): x is string => (NEEDS as readonly string[]).includes(String(x))) : [];
    notes[p.id] = { use: n.use.trim().slice(0, 90), ...(needs.length ? { needs } : {}) };
  }
  console.error(`${Math.min(i + 25, todo.length)} of ${todo.length}: $${(r.usage.cost ?? 0).toFixed(4)}`);
  save(); // after every batch: a failed call later never loses the drafts so far
}
function save(): void {
  const sorted = Object.fromEntries(Object.entries(notes).sort(([a], [b]) => a.localeCompare(b, 'en', { numeric: true })));
  writeFileSync(OUT, JSON.stringify(sorted, null, 1) + '\n');
}
save();
console.error(`${Object.keys(notes).length} notes → ${OUT}`);
