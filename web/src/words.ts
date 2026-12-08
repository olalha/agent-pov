// One name per thing, in every label the viewer reads (pure, tested in web/tests/words.test.ts).
//   the dev        the person at the desk (never gendered)
//   the narrator   the model that picks (Repertoire) or writes (Improv) the dev's lines
//   a session      the agent's conversation; a view is one watch of it, kept as its own replay
//   a scene        the room you watch from
//   subtitles      the dev's lines as text under the picture
// A personality is one word everywhere it is a label (Happy, Grumpy: previews.json names them); the actions on a
// session are Watch live (join it now), Replay (a saved view, no model calls) and Catch up (an ended session never
// watched: read, then followed in case it carries on).
import { personaName } from './home/previews.ts';

/** A personality's name as a label: "Happy", "Grumpy". */
export const personaLabel = (id: string): string => personaName(id);

export const ACTION = { live: 'Watch live', replay: 'Replay', catchUp: 'Catch up' } as const;

/** Who speaks, in words: "Grumpy · Oliver" (a voice the viewer didn't pick by name is left out). */
export function whoLabel(w: { persona: string; voice: string }): string {
  const p = personaLabel(w.persona);
  return /^(none|auto|default)$/.test(w.voice) ? p : `${p} · ${w.voice[0]!.toUpperCase()}${w.voice.slice(1)}`;
}

/**
 * Words the interface never shows (each thing has one name above): code names ('director', 'episode'), the long
 * persona names as labels, and action labels the menu doesn't use. Matched against every string the page code shows; a CSS
 * selector or an id (#episode-btn, .episode) is not a word here.
 */
export const NOT_SHOWN = /\bdirector\b|(?<![#.\-\w])episodes?\b(?![-\w])|\bthe (?:happy|grumpy) one\b|Watch live from now|Replay the last view/i;
