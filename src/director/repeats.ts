// A backstop against a narrator that loops (a weak model copies the lines it was told not to repeat): a
// line that nearly repeats a recent one is dropped, and a sentence said twice in a row inside a line is said
// once. It works the same for every model; the prompt asks for new lines first, this only catches what slips.
import type { Beat } from '../types/director.ts';

// small words that carry no meaning of their own: two lines aren't alike for sharing them
const STOP = new Set(['a', 'an', 'the', 'to', 'of', 'and', 'or', 'i', 'im', 'it', 'its', 'is', 'in', 'on', 'at', 'for', 'from', 'me', 'my', 'so', 'that', 'this', 'just', 'be', 'was', 'are', 'with', 'you']);

/** A line's meaningful words: delivery tags ([sighs]) and punctuation out, lower case, small words out. */
export function keyWords(text: string): Set<string> {
  const ws = text.replace(/\[[^\]]*\]/g, ' ').toLowerCase().replace(/[’']/g, '').split(/[^a-z0-9]+/).filter(w => w && !STOP.has(w));
  return new Set(ws);
}

/** How much two lines share: the shared words over the shorter line's words (0–1). */
export function overlap(a: string, b: string): number {
  const A = keyWords(a), B = keyWords(b), small = Math.min(A.size, B.size);
  if (!small) return 0;
  let n = 0; for (const w of A) if (B.has(w)) n++;
  return n / small;
}

const plain = (s: string) => s.replace(/\[[^\]]*\]/g, ' ').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();

/**
 * True when a line repeats one of the recent ones: the same words, or most of the shorter one's meaningful
 * words again (three quarters of 3–4 words, two thirds of 5 or more: a repeat with a tail added). Short lines
 * ("Fine.") count only when they are the same.
 */
export function isRepeat(text: string, recent: readonly string[]): boolean {
  const p = plain(text), k = keyWords(text);
  return recent.some(r => {
    if (plain(r) === p) return true;
    const small = Math.min(k.size, keyWords(r).size);
    return small >= 3 && overlap(text, r) >= (small >= 5 ? 0.66 : 0.75);
  });
}

/** A sentence said twice in a row inside one line, said once ("Not refreshing the chat. Not refreshing the chat."). */
export function collapseDoubled(text: string): string {
  const parts = text.split(/(?<=[.!?…])\s+/);
  const out: string[] = [];
  for (const s of parts) {
    const prev = out[out.length - 1];
    if (prev != null && plain(s) && plain(s) === plain(prev)) continue;
    out.push(s);
  }
  return out.join(' ');
}

/**
 * The beats with their repeated lines taken out (the beat's look, sound and screen stay) and doubled sentences
 * collapsed. `recent` is what was said lately, oldest first; lines in this same batch count too.
 */
export function guardRepeats(beats: Beat[], recent: readonly string[], window = 10): { beats: Beat[]; dropped: number } {
  const seen = recent.slice(-window);
  let dropped = 0;
  const out = beats.map(b => {
    if (!b.say?.text || b.say.phrase) return b; // a reviewed line has its own "said lately" rule
    const text = collapseDoubled(b.say.text);
    if (isRepeat(text, seen)) { dropped++; const { say: _say, ...rest } = b; return rest; }
    seen.push(text);
    return text === b.say.text ? b : { ...b, say: { ...b.say, text } };
  });
  return { beats: out, dropped };
}

/** The lines a narrator was shown as examples (its bible's quoted lines): never said as they are. */
export function exampleLines(text: string): string[] {
  return [...text.matchAll(/"((?:[^"\\]|\\.){12,160})"/g)].map(m => m[1]!).filter(x => /^[A-Za-z'‘“…]/.test(x) && /[a-z]/i.test(x));
}
/** The beats with any line that copies an example taken out (a weak model reuses them). */
export function guardExamples(beats: Beat[], examples: readonly string[]): { beats: Beat[]; dropped: number } {
  let dropped = 0;
  const out = beats.map(b => {
    if (!b.say?.text || b.say.phrase || !isRepeat(b.say.text, examples)) return b;
    dropped++; const { say: _say, ...rest } = b; return rest;
  });
  return { beats: out, dropped };
}
