// The room agrees with what the dev says (pure, tested). The page's own room events (the room clock's) never contradict
// the timeline: no sip from the mug just before a line that says "I should drink some water…", and no event the same
// wait already plays later (the narrator's coffee would come twice). Lines the page picks itself (a wait's mutter) check
// what the room just did. The facts are src/shared/room-facts.ts; what each line presupposes is its note.
import { isScreenCue } from './attention.ts';
import { breaksNeeds } from '../../src/shared/room-facts.ts';

/** How far ahead the page looks for the rest of a wait (seconds): its next screen ends the wait sooner. */
export const AHEAD_S = 240;
export interface Ahead { events: Set<string>; needs: string[] }
/**
 * The rest of this wait, from cue `idx` at time `now`: the room events it plays and what its lines presuppose (until
 * the agent's next screen, or AHEAD_S).
 */
export function waitAhead(cues: ReadonlyArray<{ t: number; type: string; name?: unknown; line?: unknown }>, idx: number, now: number, needsOf: (lineId: string) => ReadonlyArray<string> | undefined): Ahead {
  const out: Ahead = { events: new Set(), needs: [] };
  for (let i = idx; i < cues.length && cues[i]!.t <= now + AHEAD_S; i++) {
    const c = cues[i]!;
    if (isScreenCue(c.type)) break;
    if (c.type === 'event' && typeof c.name === 'string') out.events.add(c.name);
    if (c.type === 'say' && typeof c.line === 'string') out.needs.push(...(needsOf(c.line) ?? []));
  }
  return out;
}
/** May the room do this now? Not if the wait plays it later, nor if it would break a line still to come. */
export const gagAgrees = (name: string, ahead: Ahead): boolean => !ahead.events.has(name) && !breaksNeeds(name, ahead.needs);
