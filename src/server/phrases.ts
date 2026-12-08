// The phrase library this install ships (src/config/phrases.json: the reviewed lines and their recordings),
// or another (POV_PHRASES); an unreadable one is an empty library, never a crash.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import type { PhraseLevels, PhraseLibrary, PhraseNotes } from '../types/phrases.ts';
import { EMPTY_LIBRARY, withLevels, withNotes } from '../shared/phrases.ts';

let cached: PhraseLibrary | null = null;
export function loadPhrases(path = process.env.POV_PHRASES || fileURLToPath(new URL('../config/phrases.json', import.meta.url))): PhraseLibrary {
  if (cached && !process.env.POV_PHRASES) return cached;
  try {
    const lib = JSON.parse(readFileSync(path, 'utf8')) as PhraseLibrary;
    const notesPath = path.replace(/phrases\.json$/, 'phrase-notes.json');
    let notes: PhraseNotes = {};
    try { notes = JSON.parse(readFileSync(notesPath, 'utf8')); } catch { /* no notes: lines carry none */ }
    let levels: PhraseLevels = {};
    try { levels = JSON.parse(readFileSync(path.replace(/phrases\.json$/, 'phrase-levels.json'), 'utf8')); } catch { /* no levels: every line at its recording's level */ }
    const all = Array.isArray(lib.phrases) ? lib.phrases : [];
    // a swear's clean twin is a twin even when the file forgot to say so (else it is offered twice, as itself too)
    const twinOf = new Map(all.filter(p => p.swear && p.clean).map(p => [p.clean!, p.id]));
    const phrases = all.map(p => (twinOf.has(p.id) && !p.twinOf ? { ...p, twinOf: twinOf.get(p.id)! } : p));
    cached = withLevels(withNotes({ categories: Array.isArray(lib.categories) ? lib.categories : [], phrases }, notes), levels);
  } catch { cached = EMPTY_LIBRARY; }
  return cached;
}
