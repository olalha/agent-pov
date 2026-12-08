// Personality ids. The two personalities are "the grumpy one" (expressive, negative) and "the happy one"
// (generic, positive); ids grumpy and happy. Former ids still found in saved settings, sessions, episodes
// and reviewed clips resolve here, in the server and in the page alike.

export const DEFAULT_PERSONA = 'grumpy';
/** Former ids, and what they are now. */
export const PERSONA_ALIAS: Readonly<Record<string, string>> = { sarcastic: 'grumpy', calm: 'happy', nightshift: 'grumpy' };
/** A personality id as stored now (a former id resolves to its personality). */
export const personaId = (id: string | null | undefined): string => (id && PERSONA_ALIAS[id]) || id || DEFAULT_PERSONA;
