// Swearing, as the viewer set it (Settings, Pick the dev), in what the dev says (pure, tested):
//   on       the swear is heard;
//   bleeped  the swear word is bleeped, exactly over the word (a recorded take's spans from its alignment, a live
//            clip's from the voice service's timing), and masked in the caption;
//   off      a prepared line plays its clean twin; a written line that swears is not said.
// A line whose swear can't be placed exactly is never bleeped by guesswork: a prepared one plays its clean twin, a
// written one is not said.
import type { Line } from '../../src/types/timeline.ts';
import type { Swear } from './settings.ts';
import type { Span } from './bleep.ts';
import { takeBleeps } from './reactions.ts';

/** A swear word as a line marks it: *word* (the narrator writes them so, the phrase library's captions too). */
const MARK = /\*([^*\n]+)\*/g;
const TAGS = /\s*\[[^\]]+\]\s*/g;
export const hasSwear = (text: string): boolean => /\*[^*\n]+\*/.test(text);

/** A line's clips in order (a line with one clip has one part). */
export type Part = { audio: string; dur: number; gap: number; bleep?: Span[] };
export const partsOf = (l: Pick<Line, 'audio' | 'parts' | 'dur'>): Part[] => (l.parts?.length ? l.parts : l.audio ? [{ audio: l.audio, dur: l.dur, gap: 0 }] : []);

export interface Rendered { text: string }
/**
 * A line's caption: what the dev says, a swear as said (on) or masked (bleeped). Delivery cues ([mutters], [sighs]) are
 * for the voice only: the caption never shows them. Null: the line is not said (it swears, and swearing is off).
 */
export function renderLine(text: string, swear: Swear): Rendered | null {
  const plain = text.replace(TAGS, ' ').replace(/\s+/g, ' ').trim();
  if (swear === 'off' && hasSwear(plain)) return null;
  return { text: plain.replace(MARK, (_m, w: string) => (swear === 'bleep' ? '✱'.repeat(Math.max(3, w.length)) : w)) };
}

/** The clean twin a prepared line carries, as the line. */
type Said = Pick<Line, 'text' | 'dur' | 'audio' | 'parts'> & Partial<Pick<Line, 'clean' | 'speak'>>;
const cleanOf = <T extends Said>(l: T): T => ({ ...l, text: l.clean!.text, speak: l.clean!.text, audio: l.clean!.audio, dur: l.clean!.dur, parts: [{ audio: l.clean!.audio, dur: l.clean!.dur, gap: 0 }], clean: undefined });

/**
 * The line as this viewer hears it, or null when it is not said: on, as it is; off, a prepared swear's clean twin
 * (a written one that swears: null); bleeped, each clip with the spans to bleep (a part of a line with no swear: none).
 */
export function heardAs<T extends Said>(l: T, swear: Swear): T | null {
  if (swear === 'on') return l;
  const parts = partsOf(l), marked = hasSwear(l.text);
  // a prepared swear (it carries its clean twin): bleeped when every clip's spans are on record, else the twin
  const spans = parts.map(p => p.bleep ?? takeBleeps(p.audio));
  const exact = spans.every(Boolean);
  if (l.clean) return swear === 'bleep' && exact ? { ...l, parts: parts.map((p, i) => ({ ...p, bleep: spans[i]! })) } : cleanOf(l);
  if (!marked) return l;
  if (swear === 'off') return null;
  // a written line: bleeped where the voice service said where the words are; unvoiced (a caption), masked
  if (!parts.length) return l;
  return exact ? { ...l, parts: parts.map((p, i) => ({ ...p, bleep: spans[i]! })) } : null;
}
