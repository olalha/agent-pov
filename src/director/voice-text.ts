// Voice text preparation: the one place a line becomes what the voice reads. Used by live voicing and the
// bundled recordings alike, so every clip follows the same rules:
//   - split delivery: each thought is its own clip, with real silence after it (a model reads a long
//     line in one breath, whatever its punctuation); the boss's quoted words are set apart, longer;
//   - words: "colleague", never "subagent" (in the caption too, so captions stay what is said);
//   - emphasis by personality: caps and !!! / ??? stay for an expressive one; a calm one keeps one mark;
//   - pronunciation only: numbers, times and symbols spoken as words (lint.ts speakText);
//   - audio tags ([sighs]) stay for a model that reads them, and go for one that doesn't.
// What the dev says is the narrator's to write; this only prepares it to be spoken.
import { speakText } from './lint.ts';

export interface VoiceChunk {
  /** Exactly what the voice reads for this clip. */
  text: string;
  /** Seconds of silence after it (0 after the last). */
  gap: number;
  /** The swear words in `text` (the caption marked them *like this*), as [start, end) character ranges: the voice
   *  service times them, so a viewer with swearing bleeped hears a bleep over exactly those words. */
  swears?: Array<[number, number]>;
}
export interface VoicePrep {
  /** The caption: the line as said (tags kept for display), with the word fixes applied. */
  caption: string;
  /** The clips to render, in order. */
  chunks: VoiceChunk[];
}
export interface PrepOptions {
  /** The model performs [tags] (voice.ts performsCues); otherwise they are dropped and their place becomes a pause. */
  tags?: boolean;
  /** 'expressive': caps and !!! kept (runs of more than three shortened); 'calm': one mark at most. */
  emphasis?: 'expressive' | 'calm';
}

/** Silence after a thought, and after the boss's quoted words (seconds). */
export const GAP = { clause: 0.45, thought: 0.8, quote: 1.1 }; // a breath at a clause, a real break between thoughts, longer after a quote (the boss's words)

const TAG = /\[[^\]]{1,30}\]/g;
const OPEN = `'‘"“`, CLOSE = `'’"”`;

/** "subagent" → "colleague" (keeping case and number), in caption and speech alike. */
export function wordFixes(s: string): string {
  return s.replace(/\b(sub)-?(agent)(s?)\b/gi, (m, _a: string, _b: string, pl: string) => {
    const w = `colleague${pl}`;
    return m === m.toUpperCase() ? w.toUpperCase() : m[0] === m[0]!.toUpperCase() ? w[0]!.toUpperCase() + w.slice(1) : w;
  });
}

/** Emphasis by personality: an expressive one keeps up to three marks in a row, a calm one one. */
export function emphasis(s: string, mode: 'expressive' | 'calm' = 'expressive'): string {
  return mode === 'calm' ? s.replace(/([!?])[!?]+/g, '$1') : s.replace(/([!?])([!?]{2})[!?]+/g, '$1$2');
}

const LONG = 9, CLAUSE_MIN = 3;
const words = (s: string) => s.replace(TAG, ' ').trim().split(/\s+/).filter(Boolean).length;
/** A piece into clauses: after each semicolon, and at the commas of a long sentence where both sides have a few words; quotes stay whole. */
function clauses(p: string): string[] {
  if (/['‘’"“”]/.test(p.replace(/(\w)['’](\w)/g, '$1$2'))) return [p];
  const out: string[] = [];
  for (const part of p.split(/(?<=;)\s+/)) {
    if (words(part) <= LONG) { out.push(part); continue; }
    let cur = '';
    for (const seg of part.split(/(?<=,)\s+/)) { cur = cur ? `${cur} ${seg}` : seg; if (words(cur) >= CLAUSE_MIN) { out.push(cur); cur = ''; } }
    if (cur) { if (out.length && words(cur) < CLAUSE_MIN) out[out.length - 1] += ` ${cur}`; else out.push(cur); }
  }
  // a short tail joins the clause before it
  for (let i = out.length - 1; i > 0; i--) if (words(out[i]!) < CLAUSE_MIN) { out[i - 1] += ` ${out[i]}`; out.splice(i, 1); }
  return out;
}

/**
 * Split a line into thoughts: at sentence ends and dashes, and after a closing quote that a reply
 * follows; then each into clauses (a semicolon; the commas of a long sentence). `clause`: the break
 * after this piece is only a breath.
 */
export function thoughts(line: string): Array<{ text: string; quote: boolean; clause?: boolean }> {
  const out: Array<{ text: string; quote: boolean; clause?: boolean }> = [];
  // sentence-ish pieces: end marks (. ! ? …) or a spaced dash, followed by the next thought
  // (not after an initial or a short abbreviation: "B. Halvorsen", "Dr. Who", "e.g. this")
  const pieces = line.split(/(?<!\b(?:[A-Z]|Mr|Mrs|Ms|Dr|St|vs|e\.g|i\.e)\.)(?<=[.!?…]['’"”]?)\s+(?=[\['‘"“A-Z])|\s+[—–]\s+/);
  for (let p of pieces) {
    p = p.trim();
    if (!p) continue;
    const quote = OPEN.includes(p[0]!) || /^\[[^\]]*\]\s*['‘"“]/.test(p);
    const last = out[out.length - 1];
    // a bare tag or a lone word-less piece joins the next thought
    if (last && !last.text.replace(TAG, '').trim()) { last.text = `${last.text} ${p}`; last.quote = last.quote || quote; continue; }
    if (quote) { out.push({ text: p, quote: CLOSE.includes(p.replace(/[.!?…,]+$/, '').slice(-1)) }); continue; }
    const cs = clauses(p);
    cs.forEach((c, i) => out.push({ text: c, quote: false, ...(i < cs.length - 1 ? { clause: true } : {}) }));
  }
  return out;
}

/** Swear words: asterisks (the bleep marker) stay only around these; elsewhere they are emphasis a line can't have. */
const SWEAR = /^(?:f+u+c*k\w*|motherf\w*|shit\w*|bull\w*|damn\w*|goddamn\w*|bastard\w*|bitch\w*|ass(?:hole)?\w*|piss\w*|crap\w*|hell|bloody|christ|jesus|for f\w+ sake|son of a \w+)$/i;
/** "*grep*" → "grep": only a swear keeps its asterisks (they get it bleeped). */
export function keepSwearMarks(s: string): string { return s.replace(/\*([^*\n]{1,40})\*/g, (m, w: string) => (SWEAR.test(w.trim().replace(/['’]s$/, '')) ? m : w)); }

/** Where the words a caption marks as swears (*word*) are in the text the voice reads, in order. */
export function swearRanges(marked: string, spoken: string): Array<[number, number]> {
  const out: Array<[number, number]> = [], low = spoken.toLowerCase();
  let from = 0;
  for (const m of marked.matchAll(/\*([^*\n]+)\*/g)) {
    const w = m[1]!.trim().toLowerCase(), at = low.indexOf(w, from);
    if (!w || at < 0) continue;
    out.push([at, at + w.length]); from = at + w.length;
  }
  return out;
}

export function prepareVoiceText(text: string, { tags = false, emphasis: mode = 'expressive' }: PrepOptions = {}): VoicePrep {
  const caption = emphasis(wordFixes(keepSwearMarks(String(text || '').replace(/\s+/g, ' ').trim())), mode);
  const parts = thoughts(caption);
  const chunks: VoiceChunk[] = [];
  parts.forEach((p, i) => {
    let s = speakText(p.text);
    s = tags ? s : s.replace(TAG, ' ');
    s = s.replace(/\s+/g, ' ').trim();
    if (!s.replace(TAG, '').replace(/[\s.,!?…'"‘’“”—–-]/g, '')) return; // nothing to say (a tag alone, on a model without tags)
    const swears = swearRanges(p.text, s);
    chunks.push({ text: s, gap: i === parts.length - 1 ? 0 : p.quote ? GAP.quote : p.clause ? GAP.clause : GAP.thought, ...(swears.length ? { swears } : {}) });
  });
  if (chunks.length) chunks[chunks.length - 1]!.gap = 0;
  return { caption, chunks };
}
