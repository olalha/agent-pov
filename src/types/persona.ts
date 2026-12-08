// A personality: front matter (how it is directed and voiced) plus the character bible.

export interface PersonaMeta {
  /** A voice from the catalogue (src/config/voices.json), by its key. */
  voice: string | null;
  /** Playback rate of the voice, pitch preserved. */
  speechRate?: number;
  swearing: 'on' | 'off' | 'bleep';
  /** How the voice text keeps emphasis (src/director/voice-text.ts): caps and !!! kept, or toned down. */
  emphasis?: 'expressive' | 'calm';
  /** Share of the runtime the dev may speak. */
  speech: number;
  /** Lines in a whole ~5-minute episode, at most. */
  maxLines: number;
  /** Replaces "a comedy" in the director's opening. */
  frame?: string;
  tone?: string;
  /** off: the lint drops lines that say amounts, counts or times aloud. */
  figures?: 'on' | 'off';
}

export interface Persona {
  id: string;
  meta: PersonaMeta;
  /** The bible: the markdown after the front matter. */
  bible: string;
}

/** How the narrator refers to the boss (a setting for every persona; default "the boss"). */
export type BossPronoun = 'he' | 'she' | 'they' | 'the boss';
export const BOSS_PRONOUNS: readonly BossPronoun[] = ['he', 'she', 'they', 'the boss'];
