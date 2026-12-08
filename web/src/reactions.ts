// Reviewed lines from the phrase library, in the page. A person reacts to what happens in the room: a knock, the mosquito, a burp, the dog. A reviewed line
// for that event (the phrase library's reactions), in the episode's voice and personality; with
// swearing off its clean twin. None for this voice and personality: the event does not happen (a sound
// that would get no reaction looks off-cue). The page's own picks (a room event's reaction, a wait's mutter, a
// pastime's non-word sound) all come through one chooser that knows what the dev said lately (Heard): never the line
// just said, and the ones not heard yet first.
import data from '../../src/config/phrases.json' with { type: 'json' };
import levels from '../../src/config/phrase-levels.json' with { type: 'json' };
import notes from '../../src/config/phrase-notes.json' with { type: 'json' };
import pastimeData from '../../src/config/pastime-reactions.json' with { type: 'json' };
import { fits, ownLine, pickPhrase, isFillerPhrase, phraseLine, voicedLine, withLevels, withNotes, type SwearMode, type Picked } from '../../src/shared/phrases.ts';
import { isRoomNeed, roomNeedHolds } from '../../src/shared/room-facts.ts';
import type { Phrase, PhraseLibrary } from '../../src/types/phrases.ts';
import { personaId } from '../../src/shared/persona-id.ts';
import type { Line } from '../../src/types/timeline.ts';
import type { MomentKind } from './pastimes/runs.ts';

const LIB = withLevels(withNotes(data as unknown as PhraseLibrary, notes), levels);
const NEEDS = new Map(LIB.phrases.filter(p => p.needs?.length).map(p => [p.id, p.needs!]));
/** What a prepared line presupposes (its note's needs), by its library id. */
export const needsOf = (phraseId: string | undefined): string[] | undefined => (phraseId ? NEEDS.get(phraseId) : undefined);
/** What the room did so far (event names, seconds), for the lines the page picks itself. */
export interface RoomSoFar { events: ReadonlyArray<{ name: string; t: number }>; now: number }
/** Does what this line presupposes about the room hold now? (no "I should drink some water…" after a sip) */
const roomAgrees = (id: string, room?: RoomSoFar): boolean => !room || (NEEDS.get(id) ?? []).every(n => !isRoomNeed(n) || roomNeedHolds(n, room.events, room.now));
/** The same for a line already picked (by its prepared line). */
export const lineAgreesWithRoom = (l: { phrase?: string } | null | undefined, room: RoomSoFar): boolean => !l?.phrase || roomAgrees(l.phrase, room);
const LEVEL = new Map(LIB.phrases.map(p => [p.id, p.gainDb ?? 0]));
const TWIN = new Map(LIB.phrases.filter(p => p.clean).map(p => [p.id, p.clean!]));

/** How much louder or quieter a line plays than its recording (dB): its own level, else its prepared line's (a view
 *  saved before lines carried one), else 0 (a written line: its clip keeps the performance it was made with). */
export const lineGainDb = (l: { gainDb?: number; phrase?: string }): number => l.gainDb ?? (l.phrase ? LEVEL.get(l.phrase) ?? 0 : 0);
/** The same for a swear's clean twin, which plays at its own level, never the swear's. */
export const cleanGainDb = (l: { clean?: { gainDb?: number }; phrase?: string }): number => l.clean?.gainDb ?? (l.phrase && TWIN.has(l.phrase) ? LEVEL.get(TWIN.get(l.phrase)!) ?? 0 : 0);
const BY_ID = new Map(LIB.phrases.map(p => [p.id, p]));
/** The reviewed non-word sounds that answer a laptop pastime's moment (phrase ids; src/config/pastime-reactions.json):
 *  a lost game (a groan, a sigh, a snort), a won one (a "phew", a laugh), a post liked (a chuckle, a snort). */
export const PASTIME_REACTIONS = pastimeData as Record<MomentKind, string[]>;

/**
 * The prepared lines the dev said lately (phrase ids, the newest last), whoever chose them: the episode's own lines and
 * the page's picks. The page's chooser reads it, so no pick ever repeats the line just said ("Phew…" twice in a row).
 */
export class Heard {
  private ids: string[] = [];
  /** A line was said (a prepared one: its phrase id; a written one has none and is not remembered). */
  said(phrase: string | null | undefined): void { if (phrase) this.ids = [...this.ids.filter(x => x !== phrase), phrase].slice(-40); }
  /** The phrase said last, or null. */
  get last(): string | null { return this.ids.at(-1) ?? null; }
  /** How many lines ago it was said (0: the last one), or Infinity: not lately. */
  ago(phrase: string): number { const i = this.ids.lastIndexOf(phrase); return i < 0 ? Infinity : this.ids.length - 1 - i; }
}

/** A clean twin's swear (by the swear's own link too, where the twin doesn't name it). */
const SWEAR_OF = new Map(LIB.phrases.filter(p => p.swear && p.clean).map(p => [p.clean!, p.id]));
/** Each swear take's bleep spans, by file (seconds in the take; [] where the line has no swear word to bleep). */
const BLEEPS = new Map(LIB.phrases.flatMap(p => p.takes.filter(t => t.bleep).map(t => [t.file, t.bleep!] as const)));

/** Where to bleep a recorded take (its spans), or null when it has none on record. */
export function takeBleeps(file: string | null | undefined): Array<[number, number]> | null {
  return (file && BLEEPS.get(file)) || null;
}

/**
 * A prepared line as the app ships it now (a saved view keeps what it had when it was watched): the library's
 * caption for it (with its swear marks); its take in that voice where the one it named no longer ships; and a
 * line that left the app plays its clean twin when it carries one. Anything else stays as it was.
 */
export function currentLine(l: Line, persona: string, shipped: (file: string) => boolean): Line {
  if (!l.phrase) return l;
  const p = BY_ID.get(l.phrase);
  if (!p) return l.clean ? { ...l, text: l.clean.text, speak: l.clean.text, audio: l.clean.audio, dur: l.clean.dur, parts: [{ audio: l.clean.audio, dur: l.clean.dur, gap: 0 }], clean: undefined } : l;
  const file = l.parts?.[0]?.audio ?? l.audio;
  if (file && !file.startsWith('phrases/')) return l; // voiced live in the viewer's own voice: its words are what that clip says
  const out = { ...l, text: p.caption, speak: p.caption.replace(/\*([^*\n]+)\*/g, '$1') };
  if (!file || shipped(file)) return out;
  const t = p.takes.find(x => x.voice === l.voice && fits(x.fit, persona));
  return t ? { ...out, audio: t.file, dur: +t.dur.toFixed(2), parts: [{ audio: t.file, dur: +t.dur.toFixed(2), gap: 0 }] } : out;
}

/** Is there any reaction to this event that could be said now (this voice and personality, the swearing setting,
 *  not the line just said, nothing the room contradicts)? */
export function canReact(event: string, o: ChooseOptions): boolean {
  return !!chooseFresh(LIB.phrases.filter(p => p.reacts === event).map(p => p.id), o);
}

export interface ChooseOptions { persona: string; voice: string | null; swear: SwearMode; heard?: Heard; room?: RoomSoFar; rand?: () => number }
/**
 * One of these phrases, in this voice and personality (with swearing off, a swearing one's clean twin), chosen fresh:
 * never the one said last, nor one the room contradicts (`room`: a sip just now and "I should drink some water…");
 * one not said lately first, else one of the older half of the rest. Null when nothing
 * fresh fits (a pool of one just said stays quiet rather than say it again).
 */
export function chooseFresh(ids: string[], o: ChooseOptions): Picked | null {
  const voice = o.voice;
  if (!voice) return null;
  const rand = o.rand ?? Math.random, heard = o.heard, usable = (p: Phrase) => p.takes.filter(t => t.voice === voice && fits(t.fit, o.persona));
  const pool = new Map<string, Phrase>();
  for (const id of ids) {
    let p = BY_ID.get(id);
    if (p?.swear && o.swear === 'off' && p.clean) p = BY_ID.get(p.clean); // swearing off: its clean twin (bleeped: the swear itself, bleeped as it plays)
    if (p && usable(p).length && roomAgrees(p.id, o.room)) pool.set(p.id, p); // never one the room just contradicted
  }
  // swearing on or bleeped, the swearing original in: never its clean twin as well (named either way round)
  if (o.swear !== 'off') for (const p of [...pool.values()]) { if (p.twinOf && pool.has(p.twinOf)) pool.delete(p.id); if (p.swear && p.clean) pool.delete(p.clean); }
  let cands = [...pool.values()].filter(p => p.id !== heard?.last);
  if (!cands.length) return null;
  if (heard) {
    const fresh = cands.filter(p => heard.ago(p.id) === Infinity);
    cands = fresh.length ? fresh : [...cands].sort((a, b) => heard.ago(b.id) - heard.ago(a.id)).slice(0, Math.ceil(cands.length / 2));
  }
  // a line recorded for this personality before one both say (the two personalities shouldn't answer a moment alike)
  const mine = cands.filter(p => ownLine(p, voice, o.persona));
  if (mine.length) cands = mine;
  const phrase = cands[Math.min(cands.length - 1, Math.floor(rand() * cands.length))]!, takes = usable(phrase);
  return { phrase, take: takes[Math.min(takes.length - 1, Math.floor(rand() * takes.length))]! };
}

/** A reaction line for this event, or null. */
export function reaction(event: string, o: ChooseOptions): Line | null {
  const p = chooseFresh(LIB.phrases.filter(p => p.reacts === event).map(p => p.id), o);
  return p ? phraseLine(p, `react-${event}-${p.phrase.id}`) : null;
}

/** A reviewed line for a long wait (the library's categories for "wait": idle muttering, sighs and the like), or null. */
export function idleLine(o: ChooseOptions): Line | null {
  const cats = new Set(LIB.categories.filter(c => c.moments?.includes('wait')).map(c => c.id));
  const p = chooseFresh(LIB.phrases.filter(p => cats.has(p.category)).map(p => p.id), o);
  return p ? phraseLine(p, `idle-${p.phrase.id}`) : null;
}

/** A reviewed non-word sound for a pastime's moment (a groan at a lost game, a "phew" at a won one, a snort at a post), or null. */
export function pastimeLine(moment: MomentKind, o: ChooseOptions): Line | null {
  const p = chooseFresh(PASTIME_REACTIONS[moment] ?? [], o);
  return p ? phraseLine(p, `pastime-${moment}-${p.phrase.id}`) : null;
}
/** Every clip a pastime's moment could play in this voice (fetched ahead, so a sound is on time). */
export function pastimeClips(voice: string): string[] {
  return [...new Set(Object.values(PASTIME_REACTIONS).flat())].flatMap(id => BY_ID.get(id)?.takes.filter(t => t.voice === voice).map(t => t.file) ?? []);
}

/**
 * Pick the dev's sample line for a personality and a voice, or null: its signature lines first, in order (lines that
 * show who they are), then a random line of a category that needs no moment before it (`standalone`), never a filler
 * or a reaction; only lines this personality says and the other doesn't. By the swearing setting: a swear plays as
 * itself (bleeped, or heard) or, with swearing off, as its clean twin. `heard`: the samples given so far (by the
 * line's id or its clean twin's); `again`: show this one once more (the swearing setting changed under it).
 */
export function previewLine(persona: string, voice: string, { heard = [], swear = 'on', signatures = [], standalone = [], again }: { heard?: string[]; swear?: SwearMode; signatures?: string[]; standalone?: string[]; again?: string } = {}): Line | null {
  const who = personaId(persona);
  const mine = (p: Phrase) => { const ts = p.takes.filter(t => t.voice === voice); return ts.length > 0 && ts.every(t => t.fit !== 'both' && personaId(t.fit) === who); };
  const family = (id: string) => BY_ID.get(id)?.twinOf ?? SWEAR_OF.get(id) ?? id; // a clean twin counts as its swear
  const said = new Set(heard.map(family));
  const pick = (ids: string[], avoid: Iterable<string> = []) => {
    const p = pickPhrase(LIB, { ids, persona, voice, swear, avoid: [...avoid].flatMap(id => [id, BY_ID.get(id)?.clean ?? id]) });
    return p && mine(p.phrase) ? phraseLine(p, `preview-${p.phrase.id}`) : null;
  };
  if (again) { const l = pick([family(again)]); if (l) return l; }
  for (const id of signatures) if (!said.has(family(id))) { const l = pick([id]); if (l) return l; }
  const cats = new Set(standalone);
  const pool = LIB.phrases.filter(p => cats.has(p.category) && !p.twinOf && !p.reacts && !isFillerPhrase(p) && (mine(p) || (p.clean && BY_ID.get(p.clean) && mine(BY_ID.get(p.clean)!))));
  const ids = pool.map(p => p.id);
  return ids.length ? pick(ids, said) : null;
}

/** Every sample text Pick the dev could show (the box keeps room for the longest), swears as said and as masked. */
export function previewTexts(signatures: string[], standalone: string[]): string[] {
  const cats = new Set(standalone), ids = new Set(signatures), out = new Set<string>();
  for (const p of LIB.phrases) {
    if (!(ids.has(p.id) || ids.has(p.twinOf ?? '') || (cats.has(p.category) && !p.reacts && !isFillerPhrase(p)))) continue;
    out.add(p.caption.replace(/\*([^*]+)\*/g, '$1'));
    if (p.swear) out.add(p.caption.replace(/\*([^*]+)\*/g, (_m, w: string) => '✱'.repeat(Math.max(3, w.length))));
  }
  return [...out];
}

/** The room event a reviewed line answers, by its words (a reaction is marked in the library), or null. */
export function reactsTo(text: string): string | null {
  return LIB.phrases.find(p => p.reacts && p.caption === text)?.reacts ?? null;
}

/**
 * A frozen, voice-independent episode (meta.voice "any") in this voice: each prepared line's take in it, else another
 * from the same category (src/shared/phrases.ts voicedLine); a line with nothing left goes quiet (and its cue with it).
 */
export function inVoice<T extends { meta: Record<string, unknown>; lines: Line[]; cues: Array<{ type: string; line?: string }> }>(tl: T, persona: string, voice: string): T {
  const used: string[] = [], lines: Line[] = [];
  for (const l of tl.lines) {
    const v = voicedLine(LIB, l, persona, voice, used);
    if (!v) continue;
    if (v.phrase) used.push(v.phrase);
    lines.push(v); // its dur is the viewer's take's own length (a longer stored one held its caption)
  }
  const kept = new Set(lines.map(l => l.id));
  return { ...tl, meta: { ...tl.meta, voice, voiced: true }, lines, cues: tl.cues.filter(c => c.type !== 'say' || kept.has(String(c.line))) };
}
