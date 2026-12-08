// Directing a recorded session from the phrase library alone (no narrator, nothing generated): at each
// moment of the session that calls for a reaction (the boss writes, tests run and pass or fail, an error,
// a colleague…), a reviewed line now and then, and one in a long wait. The same choices as a live follow
// without a narrator (src/server/follower.ts), offline: for the bundled demo (tools/demo.ts).
import type { Event } from '../types/events.ts';
import type { Beat, Script } from '../types/director.ts';
import type { PhraseLibrary } from '../types/phrases.ts';
import { chunk } from './chunk.ts';
import { momentsOf, categoriesFor, pickPhrase, type SwearMode } from '../shared/phrases.ts';

export interface LibraryDirectOptions { persona: string; voice: string; swear?: SwearMode; /** Seconds between two lines at least. */ spacing?: number; /** A wait this long gets a line. */ waitAtLeast?: number; rand?: () => number }

export function directFromLibrary(events: Event[], lib: PhraseLibrary, { persona, voice, swear = 'on', spacing = 12, waitAtLeast = 20, rand = Math.random }: LibraryDirectOptions): Script {
  const chunks = chunk(events), recent: string[] = [];
  let last = -1e9, fails = 0;
  const pick = (moments: string[], t: number): Beat[] => {
    if (t - last < spacing) return [];
    for (const m of moments) for (const cat of categoriesFor(lib, m)) {
      const p = pickPhrase(lib, { category: cat, persona, voice, swear, avoid: recent, rand });
      if (p) { last = t; recent.push(p.phrase.id); if (recent.length > 24) recent.shift(); return [{ at: 0.4, say: { text: '', phrase: p.phrase.id, p: 3 } }]; } // each answers a moment: keep it
    }
    return [];
  };
  const out: Script = { model: 'phrase-library', persona, createdAt: new Date().toISOString(), chunks: [], idles: [] };
  chunks.forEach((c, k) => {
    // a pass after failures is a big win, a failure after a failure a crash-out (as live)
    const ms = momentsOf(c.events).flatMap((m) => {
      if (m === 'test.pass') { const fixed = fails > 0; fails = 0; return fixed ? ['test.fixed', m] : [m]; }
      if (m === 'test.fail') { const again = fails++ > 0; return again ? ['test.fail.again', m] : [m]; }
      return [m];
    });
    out.chunks.push({ i: c.i, t0: c.t0, t1: c.t1, beats: pick(ms, c.t0) });
    const next = chunks[k + 1], wait = next ? next.t0 - c.t1 : 0;
    if (wait >= waitAtLeast) { // well into the wait (halfway, 20 s at most), not right after the last line
      const at = Math.min(20, wait / 2), beats = pick(['wait'], c.t1 + at);
      if (beats.length) out.idles!.push({ after: c.i, beats: beats.map(bt => ({ ...bt, at })) });
    }
  });
  return out;
}
