// Choosing from the phrase library (src/types/phrases.ts): by category or id, for a personality and a
// voice, never a recent one again; with swearing off a swear gives way to its clean twin (bleeped, the swear
// plays with its bleep spans: the page bleeps exactly the words its take's alignment found).
import { roomSays } from './room-facts.ts';
import { personaId } from './persona-id.ts';
import type { Fit, Phrase, PhraseLevels, PhraseLibrary, PhraseNotes, PhraseTake } from '../types/phrases.ts';
export type { Fit };
import type { Line } from '../types/timeline.ts';

export type SwearMode = 'on' | 'bleep' | 'off';
export const EMPTY_LIBRARY: PhraseLibrary = { categories: [], phrases: [] };

/** Does a clip suit this personality? (a personality with neither label: only clips for both) */
export function fits(fit: Fit, persona: string): boolean {
  return fit === 'both' || fit === personaId(persona);
}

/** The phrases a viewer may hear: swears (heard, or bleeped) or their clean twins by the swearing setting, never both. */
function allowed(lib: PhraseLibrary, swear: SwearMode): Phrase[] {
  return lib.phrases.filter(p => (swear === 'off' ? !p.swear : !p.twinOf));
}
/** A line this personality says and the other doesn't, in this voice (every take of it in the voice is for this
 *  personality alone: neither a take for both nor a take of the same words for the other one). */
export const ownLine = (p: Phrase, voice: string, persona: string): boolean => {
  const inVoice = p.takes.filter(t => t.voice === voice);
  return inVoice.length > 0 && inVoice.every(t => t.fit !== 'both' && personaId(t.fit) === personaId(persona));
};

export interface PickOptions { category?: string; ids?: string[]; persona: string; voice: string; swear?: SwearMode; avoid?: Iterable<string>; rand?: () => number }
export interface Picked { phrase: Phrase; take: PhraseTake }

/** A phrase (and one of its takes in this voice) for a moment, or null when none fits. */
export function pickPhrase(lib: PhraseLibrary, { category, ids, persona, voice, swear = 'on', avoid = [], rand = Math.random }: PickOptions): Picked | null {
  const recent = new Set(avoid);
  const byId = new Map(lib.phrases.map(p => [p.id, p]));
  // an id asked for that swears, with swearing off: its clean twin instead
  const wanted = ids ? ids.map(id => { const p = byId.get(id); return p?.swear && swear === 'off' && p.clean ? byId.get(p.clean) : p; }).filter((p): p is Phrase => !!p) : null;
  const usable = (p: Phrase) => p.takes.filter(t => t.voice === voice && fits(t.fit, persona)); // the clips this voice and personality may play
  const pool = (wanted ?? allowed(lib, swear).filter(p => !category || p.category === category)).filter(p => usable(p).length);
  const fresh = pool.filter(p => !recent.has(p.id));
  const any = fresh.length ? fresh : wanted ? pool : [];
  // a line recorded for this personality before one both say: the two personalities shouldn't answer a moment alike
  const mine = any.filter(p => ownLine(p, voice, persona));
  const from = mine.length ? mine : any;
  if (!from.length) return null;
  const phrase = from[Math.min(from.length - 1, Math.floor(rand() * from.length))]!;
  const takes = usable(phrase);
  return { phrase, take: takes[Math.min(takes.length - 1, Math.floor(rand() * takes.length))]! };
}

/** A picked phrase as a timeline line: its caption, its recording (one part), the voice it was made in, its level. */
export function phraseLine(p: Picked, id: string): Line {
  return { id, text: p.phrase.caption, speak: p.phrase.caption.replace(/\*([^*\n]+)\*/g, '$1'), dur: +p.take.dur.toFixed(2), audio: p.take.file, parts: [{ audio: p.take.file, dur: +p.take.dur.toFixed(2), gap: 0 }], voice: p.take.voice, phrase: p.phrase.id, strength: intensity(p.phrase), ...(p.phrase.reacts ? { reacts: p.phrase.reacts } : {}), ...(p.phrase.gainDb ? { gainDb: p.phrase.gainDb } : {}) };
}

/** A line's level against the others (dB): its category's offset plus its strength's (src/config/phrase-levels.json). */
export function levelDb(p: Phrase, levels: PhraseLevels): number {
  return Math.round(((levels.categories?.[p.category] ?? 0) + (levels.strength?.[String(intensity(p))] ?? 0)) * 10) / 10;
}
/** The library with each phrase's note merged in (its use and what it presupposes), as it loads. */
export function withNotes(lib: PhraseLibrary, notes: PhraseNotes): PhraseLibrary {
  return { ...lib, phrases: lib.phrases.map(p => (notes[p.id] ? { ...p, ...(notes[p.id]!.use ? { use: notes[p.id]!.use } : {}), ...(notes[p.id]!.needs?.length ? { needs: notes[p.id]!.needs } : {}) } : p)) };
}
/** The library with each phrase's level resolved (gainDb), as it loads. */
export function withLevels(lib: PhraseLibrary, levels: PhraseLevels): PhraseLibrary {
  return { ...lib, phrases: lib.phrases.map((p) => { const g = levelDb(p, levels); return g ? { ...p, gainDb: g } : p; }) };
}

/** How the narrator sees one line: `id "caption"`. A swear shows as a neutral description (its clean twin's
 *  words), so the narrator model judges the moment, not the word; a reaction names what it answers. */
export function catalogueEntry(lib: PhraseLibrary, p: Phrase): string {
  const twin = p.swear && p.clean ? lib.phrases.find(x => x.id === p.clean) : null;
  const said = p.swear ? (twin ? `"${twin.caption}" (said with swearing)` : '(a swear)') : `"${p.caption}"`;
  return `${p.id} ${'•'.repeat(intensity(p))} ${said}${p.reacts ? ` (after: ${roomSays(p.reacts)})` : ''}${p.use ? ` (use: ${p.use.replace(/[|.]+$/g, '').replace(/\|/g, '/')})` : ''}`;
}

/** Categories of lines with no content of their own, listed last, for when nothing else fits: A1 Thinking and A17
 *  Non-word sounds (the category ids of src/config/phrases.json). */
export const FILLER_CATEGORIES = new Set(['A1', 'A17']);
/** A caption made only of generic interjections ("Okay… okay.", "Hmm…", "Here we go"): a filler wherever it sits. */
const GENERIC = /^(?:\s|[.,!?…—-]|hmm+|hm|mm+|huh|okay|ok|right|so|well|ugh|oof|uh|um|ah|oh|ooh|phew|yes|yeah|nope|no|nice|cool|fine|sure|wow|alright|come on|here we go|let me see|let's see|there we go|wait|hang on)+$/i;
export const isFillerPhrase = (p: Phrase): boolean => FILLER_CATEGORIES.has(p.category) || GENERIC.test(p.caption);

/**
 * The prepared lines a narrator may choose for this voice and personality, by category (for its prompt): in each
 * category the lines with something to say first, the fillers after them, and within each the lines recorded for
 * this personality before the ones both personalities say; the filler categories last of all, marked. Empty when
 * there are none.
 */
export function catalogue(lib: PhraseLibrary, persona: string, voice: string | string[], swear: SwearMode = 'on'): string {
  const voices = Array.isArray(voice) ? voice : [voice];
  const ok = allowed(lib, swear).filter(p => voices.every(v => p.takes.some(t => t.voice === v && fits(t.fit, persona))));
  if (!ok.length) return '';
  const own = (p: Phrase) => voices.every(v => ownLine(p, v, persona));
  const cats = [...lib.categories.filter(c => !FILLER_CATEGORIES.has(c.id)), ...lib.categories.filter(c => FILLER_CATEGORIES.has(c.id))];
  return cats.map(c => {
    const ps = ok.filter(p => p.category === c.id);
    const rank = (p: Phrase) => (isFillerPhrase(p) ? 2 : 0) + (own(p) ? 0 : 1);
    const sorted = [...ps].sort((a, b) => rank(a) - rank(b)); // stable: the library's order within a rank
    return ps.length ? `${c.title}${FILLER_CATEGORIES.has(c.id) ? ' (fillers: only when nothing above fits, and rarely)' : ''}: ${sorted.map(p => catalogueEntry(lib, p)).join(' | ')}` : '';
  }).filter(Boolean).join('\n');
}

const CONTENT_SKIP = new Set(['the', 'and', 'but', 'for', 'with', 'that', 'this', 'its', 'was', 'are', 'just', 'not', 'you', 'all', 'one', 'now', 'dont', 'thats', 'what', 'out', 'yet', 'too', 'how', 'our', 'your', 'got', 'get', 'have', 'has', 'had', 'there', 'here', 'then', 'than', 'from', 'into', 'about', 'they', 'them', 'were', 'will', 'would', 'could', 'should', 'again', 'okay', 'yeah']);
const contentWords = (s: string): Set<string> => new Set(s.toLowerCase().replace(/[’']/g, '').split(/[^a-z]+/).filter(w => w.length > 2 && !CONTENT_SKIP.has(w)));

/**
 * The recording closest to a written line (the middle speech steps, when the live-line budget is spent and the
 * narrator named no usable "alt"): the most words in common with the line or its use note, a category the moment
 * calls for counting as much as a shared word, fillers last. Null when nothing is close (silence beats a random line).
 */
export function closestPhrase(lib: PhraseLibrary, text: string, { persona, voice, moments = [], avoid = [] }: { persona: string; voice: string; moments?: string[]; avoid?: Iterable<string> }): string | null {
  const words = contentWords(text), recent = new Set(avoid);
  const cats = new Set(moments.flatMap(m => categoriesFor(lib, m)));
  let best: { id: string; score: number } | null = null;
  for (const p of allowed(lib, 'on')) {
    if (recent.has(p.id) || !p.takes.some(t => t.voice === voice && fits(t.fit, persona))) continue;
    const cap = contentWords(p.caption), use = contentWords(p.use ?? '');
    let shared = 0, noted = 0;
    for (const w of words) { if (cap.has(w)) shared++; else if (use.has(w)) noted++; }
    const near = shared + noted * 0.5 + (cats.has(p.category) ? 1 : 0), score = near - (isFillerPhrase(p) ? 0.5 : 0);
    if (near >= 1 && (!best || score > best.score)) best = { id: p.id, score };
  }
  return best?.id ?? null;
}

/** The categories a moment of the session calls for (the library says which: `moments`). */
export function categoriesFor(lib: PhraseLibrary, moment: string): string[] {
  return lib.categories.filter(c => c.moments?.includes(moment)).map(c => c.id);
}

/** A shell command that runs tests (most test runners by name). */
export const isTestCommand = (cmd = ''): boolean => /\b(test|tests|pytest|jest|vitest|mocha|rspec|phpunit|go test|cargo test|npm (run )?test|pnpm test|yarn test|node --test|unittest)\b/i.test(cmd);

/**
 * The moments in a stretch of the session that a person reacts to, in order: the boss writes
 * (boss.message), the agent starts work (start), runs the tests (test.run) and they pass or fail
 * (test.pass, test.fail), hits an error (error), reads code (read), looks things up (research), hands work to a colleague
 * (colleague.start) or hears back (colleague.back), and finishes (done). The library maps them to
 * categories (`moments`), so the reactions are data, not code.
 */
type Ev = { kind: string; id?: unknown; toolKind?: unknown; command?: unknown; title?: unknown; ok?: unknown };
export function momentsOf(events: ReadonlyArray<object>): string[] {
  const out: string[] = [], tests = new Set<string>();
  for (const e of events as ReadonlyArray<Ev>) {
    const id = String(e.id ?? '');
    if (e.kind === 'user_msg' || e.kind === 'pending_msg') out.push('boss.message');
    else if (e.kind === 'subagent_start') out.push('colleague.start');
    else if (e.kind === 'subagent_end') out.push('colleague.back');
    else if (e.kind === 'agent_final') out.push('done');
    else if (e.kind === 'tool_call') {
      if (e.toolKind === 'execute' && isTestCommand(String(e.command || e.title || ''))) { tests.add(id); out.push('test.run'); }
      else if (e.toolKind === 'search' || e.toolKind === 'fetch') out.push('research');
      else if (e.toolKind === 'edit' && !out.includes('start')) out.push('start');
      else if (e.toolKind === 'read' && !out.includes('read')) out.push('read');
    } else if (e.kind === 'tool_result') {
      if (tests.has(id)) out.push(e.ok ? 'test.pass' : 'test.fail');
      else if (e.ok === false) out.push('error');
    }
  }
  return out;
}

/** A prepared line as a timeline line, with its clean twin riding along for viewers who turned swearing off. */
export function phraseLineWithTwin(lib: PhraseLibrary, p: Picked, id: string, persona: string, voice: string): Line {
  const line = phraseLine(p, id);
  const twin = p.phrase.swear && p.phrase.clean ? pickPhrase(lib, { ids: [p.phrase.clean], persona, voice, swear: 'off' }) : null;
  return twin ? { ...line, clean: { text: twin.phrase.caption, audio: twin.take.file, dur: +twin.take.dur.toFixed(2), ...(twin.phrase.gainDb ? { gainDb: twin.phrase.gainDb } : {}) } } : line;
}

/**
 * A prepared line in another voice or personality (the demo played in the viewer's choice): the same line when it was recorded for
 * them; else another from the same category, not one used lately; else null (the moment goes quiet).
 */
export function remapLine(lib: PhraseLibrary, line: Line, { persona, voice, avoid = [], rand = Math.random }: { persona: string; voice: string; avoid?: Iterable<string>; rand?: () => number }): Line | null {
  const from = lib.phrases.find(p => p.id === line.phrase);
  if (!from) return null;
  const same = pickPhrase(lib, { ids: [from.id], persona, voice, rand });
  const p = same ?? pickPhrase(lib, { category: from.category, persona, voice, avoid, swear: from.swear ? 'on' : from.twinOf ? 'off' : 'on', rand });
  return p ? { ...phraseLineWithTwin(lib, p, line.id, persona, voice), p: line.p } : null;
}

/** How strong a line is, 1–3: a full crash-out is 3, a swear or a big win 2, CAPS or !!! one more; the rest 1.
 *  The narrator sees it, to keep the big lines for the big moments. By category (src/config/phrases.json): A9 Full
 *  crash-outs, A8 Quick swears, A6 Big wins and relief. */
export const BASE_INTENSITY: Readonly<Record<string, number>> = { A9: 3, A8: 2, A6: 2 };
export function intensity(p: Phrase): number {
  const loud = /[A-Z]{3,}|!!!|\?\?\?/.test(p.text.replace(/\[[^\]]*\]/g, ''));
  return Math.min(3, (BASE_INTENSITY[p.category] ?? 1) + (loud ? 1 : 0));
}

/**
 * A voice-independent line (a frozen episode names its prepared lines by id): its recording in this voice,
 * the same line when it was recorded for them, else another from its category; with its clean twin. Null: quiet.
 */
export function voicedLine(lib: PhraseLibrary, line: Line, persona: string, voice: string, avoid: string[] = []): Line | null {
  return line.phrase ? remapLine(lib, line, { persona, voice, avoid }) : line;
}
/** A line's longest recording across these voices (a voice-independent timeline schedules for the longest). */
export function longestTake(p: Phrase, persona: string, voices: string[]): number {
  return Math.max(0, ...p.takes.filter(t => voices.includes(t.voice) && fits(t.fit, persona)).map(t => t.dur));
}

/** A phrase's moments (its category's, from the library): what must have happened for the line to make sense. */
export function momentsFor(lib: PhraseLibrary): (phraseId: string) => string[] | undefined {
  const cats = new Map(lib.categories.map(c => [c.id, c.moments ?? []]));
  const byId = new Map(lib.phrases.map(p => [p.id, p.category]));
  return (id) => cats.get(byId.get(id) ?? '');
}

/** A phrase's checkable presuppositions (its note's needs: prior-ask, prior-fail, own-change, unexpected). */
export function needsFor(lib: PhraseLibrary): (phraseId: string) => string[] | undefined {
  const byId = new Map(lib.phrases.map(p => [p.id, p.needs]));
  return (id) => byId.get(id);
}

/** The room events the repertoire has an answer for (a line marked "after: <event>"). */
export const reactiveEvents = (lib: PhraseLibrary): Set<string> => new Set(lib.phrases.map(p => p.reacts).filter((x): x is string => !!x));
