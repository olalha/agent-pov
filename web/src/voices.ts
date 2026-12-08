// The voices the page knows: the library voices (the prepared lines are recorded in them) and each personality's own
// voice. The server's settings name them (options.voices from src/config/voices.json, options.personas[].voice from
// each persona's front matter); ServerSettings hands each answer to learnVoices. Until one comes, or with no answer at
// all (the demo plays without the access token), FALLBACK stands in. Every chooser (Pick the dev, the face button) and
// every replay asks here, so they agree. Pure, so it is tested.
import { personaId } from '../../src/shared/persona-id.ts';
import type { SettingsResponse } from '../../src/types/settings.ts';

export interface Voices {
  /** The library voices, in the order the choosers show them (by name only: the dev is never gendered). */
  library: Array<{ id: string; label: string }>;
  /** Each personality's own voice, by personality id. */
  own: Record<string, string>;
}

/** With no answer from the server: the voices the bundled lines are recorded in, and whose they are. */
export const FALLBACK: Voices = {
  library: [{ id: 'oliver', label: 'Oliver' }, { id: 'juniper', label: 'Juniper' }],
  own: { grumpy: 'oliver', happy: 'juniper' },
};

/** The voices a settings answer names; FALLBACK for a part it lacks. The catalogue's gender only orders the choosers
 *  (male first); the page shows names only. */
export function voicesFrom(options: Pick<SettingsResponse['options'], 'voices' | 'personas'> | null | undefined): Voices {
  const lib = (options?.voices ?? []).filter(v => v.library && v.gender);
  const library = lib.length ? [...lib].sort((a, b) => String(b.gender).localeCompare(String(a.gender))).map(v => ({ id: v.id, label: v.label })) : FALLBACK.library;
  const own: Record<string, string> = {};
  for (const p of options?.personas ?? []) if (p.voice) own[personaId(p.id)] = p.voice;
  return { library, own: Object.keys(own).length ? own : FALLBACK.own };
}

let known: Voices = FALLBACK;
/** The voices as the server last named them (FALLBACK until it has). */
export const voices = (): Voices => known;
/** The server answered (server-settings.ts): its voices from now on. */
export function learnVoices(options: Pick<SettingsResponse['options'], 'voices' | 'personas'>): void { known = voicesFrom(options); }

/** The voice that will speak: the one the viewer chose (a library voice), else the personality's own, else the first.
 *  Every chooser shows this one as chosen, so one voice is always selected. */
export function voiceNow(persona: string, voice: string, v: Voices = known): string {
  const ok = (id: string | undefined): id is string => !!id && v.library.some(x => x.id === id);
  if (ok(voice)) return voice;
  const own = v.own[personaId(persona)];
  return ok(own) ? own : v.library[0]?.id ?? FALLBACK.library[0]!.id;
}
