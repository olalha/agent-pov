// The room-event log the narrator sees beside the screen events: what happened in the room lately
// (a knock, someone walking past, the lift, a mosquito), with counts and how long ago. It is a fact,
// not a rule: the narrator reacts to "knock ×3 in the last 4 min" the way a person would; no code says
// what to say at the third knock.

export interface RoomEvent {
  /** What happened, as the scene names it ("knock", "cleaner", "lift"). */
  name: string;
  /** Epoch ms, when the server heard of it. */
  at: number;
  /** Seconds on the follow's timeline, as the page played it. */
  t?: number;
}

/** A room event's name: lower case, a few words, nothing else. */
export const ROOM_NAME = /^[a-z][a-z0-9 _'-]{0,31}$/;
/** How far back the narrator is told. */
export const ROOM_WINDOW_MS = 30 * 60e3;

const span = (ms: number) => (ms < 60e3 ? `${Math.max(1, Math.round(ms / 1000))} s` : `${Math.round(ms / 60e3)} min`);

/** "knock ×3 in the last 4 min (latest 20 s ago); lift (2 min ago)", newest first; '' when nothing happened. */
export function describeRoom(log: RoomEvent[], now: number, windowMs = ROOM_WINDOW_MS): string {
  const by = new Map<string, RoomEvent[]>();
  for (const e of log) if (now - e.at <= windowMs) { const a = by.get(e.name) ?? []; a.push(e); by.set(e.name, a); }
  return [...by.entries()]
    .map(([name, es]) => ({ name, n: es.length, first: Math.min(...es.map(e => e.at)), last: Math.max(...es.map(e => e.at)) }))
    .sort((a, b) => b.last - a.last)
    .map(g => (g.n === 1 ? `${g.name} (${span(now - g.last)} ago)` : `${g.name} ×${g.n} in the last ${span(now - g.first)} (latest ${span(now - g.last)} ago)`))
    .join('; ');
}
