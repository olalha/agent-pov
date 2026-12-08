// The phrase library: short reviewed lines and sounds a person makes ("hmm", "there we go", a sigh), each
// in the voices it was recorded in. Used without a voice key (free mode) and by the narrator, who may
// choose a reviewed line instead of writing one. Built from the review (only kept takes ship).

/** The personality a clip suits: one of them, or both. */
export type Fit = 'grumpy' | 'happy' | 'both';

/** One recording of a phrase, in one voice (a file under web/assets/audio), and the personality it suits (reviewed per clip).
 *  A swear take carries `bleep`: where its swear words are, [start, end] seconds in the take (measured by aligning the
 *  recording with its words; empty when the line has no swear word to bleep). */
export interface PhraseTake { voice: string; file: string; dur: number; fit: Fit; bleep?: Array<[number, number]> }

export interface Phrase {
  /** When the line fits, what it presupposes (src/config/phrase-notes.json, merged at load). */
  use?: string;
  /** Checkable presuppositions: prior-ask, prior-fail, own-change, unexpected, …; about the room: no-drink
   *  (src/shared/room-facts.ts). */
  needs?: string[];
  id: string;
  category: string;
  /** What is said, as written for the voice (with its audio tags). */
  text: string;
  /** What the subtitle shows: the words without the tags, swear words marked *like this* (bleeped or shown by the setting). */
  caption: string;
  /** It swears; `clean` names its clean twin. */
  swear?: boolean;
  clean?: string;
  /** It is the clean twin of this swear. */
  twinOf?: string;
  /** A reaction to a room event (a knock, the mosquito, a burp…): it plays right after that event's sound. */
  reacts?: string;
  /** How much louder or quieter it plays than its recording, in dB (src/config/phrase-levels.json, by its category and
   *  strength; resolved when the library loads). */
  gainDb?: number;
  takes: PhraseTake[];
}

/** A line's note (src/config/phrase-notes.json): when it fits, and what it presupposes. */
export type PhraseNotes = Record<string, { use?: string; needs?: string[] }>;

/** The lines' loudness against each other (src/config/phrase-levels.json): dB by category, and by strength (1–3). */
export interface PhraseLevels { categories?: Record<string, number>; strength?: Record<string, number> }

/** A category, and the moments of a session that call for it (free mode). */
export interface PhraseCategory { id: string; title: string; moments?: string[] }

export interface PhraseLibrary { categories: PhraseCategory[]; phrases: Phrase[] }
