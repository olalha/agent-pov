// What the room just did, as facts both sides read (pure): the narrator sees room events in plain words, and a line
// that presupposes something about the room (its note's needs, src/config/phrase-notes.json) plays only when the room
// agrees: no "I should drink some water…" right after a sip from the mug. Guide, don't hard-code: what to say stays
// the narrator's; this only says what is true now.

/** The shared room events in plain words: what the dev does or hears (the narrator's own events have these names). */
export const ROOM_SAYS: Readonly<Record<string, string>> = {
  coffee: 'a sip of coffee from the mug', knock: 'a knock at the door', phone: 'the phone buzzes on the desk',
  mosquito: 'a mosquito buzzing about', sneeze: 'you sneeze', sniff: 'you sniff', burp: 'you burp', fart: 'you fart',
};
/** A room event as the narrator reads it: its words, else its name. */
export const roomSays = (name: string, says?: string): string => says ?? ROOM_SAYS[name] ?? name;

/** The room events that are a drink (a sip from the mug, a can opened), and how long one counts as "just now". */
export const DRINKS: ReadonlySet<string> = new Set(['coffee', 'can']);
export const DRINK_FRESH_S = 300;
/** The presuppositions about the room a line's note may name, and the room events that break each. */
export const ROOM_NEEDS: Readonly<Record<string, { breaks: ReadonlySet<string>; within: number }>> = {
  'no-drink': { breaks: DRINKS, within: DRINK_FRESH_S },
};
export const isRoomNeed = (need: string): boolean => need in ROOM_NEEDS;
/** Does a room presupposition hold now, given the room's events (name, seconds) so far? */
export function roomNeedHolds(need: string, events: ReadonlyArray<{ name: string; t: number }>, now: number): boolean {
  const n = ROOM_NEEDS[need];
  return !n || !events.some(e => n.breaks.has(e.name) && now - e.t >= 0 && now - e.t <= n.within);
}
/** Would this room event break a line's presuppositions (so the room shouldn't do it just before the line)? */
export const breaksNeeds = (event: string, needs: ReadonlyArray<string> | undefined): boolean => !!needs?.some(n => ROOM_NEEDS[n]?.breaks.has(event));
