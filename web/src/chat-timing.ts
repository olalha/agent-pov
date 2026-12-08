// When a chat message is sent. The dev's own messages are typed into the input first (at cps characters per
// second) and leave it when the last character is in; everyone else's land at t0. Pure: tested.
export interface TimedMsg { who: string; text: string; t0: number; cps?: number | null }

/** When the dev's typed message is sent (it sits in the input until then); others' messages land at t0. */
export const sentAt = (m: TimedMsg): number => (m.who === 'me' && m.cps ? m.t0 + m.text.length / m.cps : m.t0);

/** How many of the dev's typed messages leave the input in (t, T]: one send sound each. */
export function sendsIn(msgs: Iterable<TimedMsg>, t: number, T: number): number {
  let n = 0;
  for (const m of msgs) { const s = sentAt(m); if (m.who === 'me' && m.cps && s > t && s <= T) n++; }
  return n;
}

/** How many messages from the other side land in (t, T]: one received sound each, on the frame its bubble shows. */
export function arrivalsIn(msgs: Iterable<TimedMsg>, t: number, T: number): number {
  let n = 0;
  for (const m of msgs) if (m.who !== 'me' && m.t0 > t && m.t0 <= T) n++;
  return n;
}

/** The draft in the input at time t (typed so far), or null when nothing is being typed. */
export function draftAt(msgs: Iterable<TimedMsg>, t: number): { msg: TimedMsg; typed: string } | null {
  for (const m of msgs) if (m.who === 'me' && m.cps && t >= m.t0 && t < sentAt(m)) return { msg: m, typed: m.text.slice(0, Math.floor((t - m.t0) * m.cps)) };
  return null;
}

/** The delivery ticks under a sent bubble: none for 0.3 s, then ✓ (sent), then ✓✓ (delivered) after 0.9 s. */
export const ticksAt = (m: TimedMsg, t: number): '' | '✓' | '✓✓' => { const k = t - sentAt(m); return k > 0.9 ? '✓✓' : k > 0.3 ? '✓' : ''; };

/**
 * Where a chat bubble's parts sit, from the top of its slot (its name label): the label row, the bubble, the
 * sent/delivered ticks under a message of mine, and the step to the slot above. The ticks get a row of their
 * own, so they never land on the next bubble's name label.
 */
export const BUBBLE = { label: 5, top: 11, gap: 15, tickRow: 10, half: 5 } as const;
export function bubbleSlot(bh: number, ticks: boolean): { label: number; top: number; ticks: number; step: number } {
  return { label: BUBBLE.label, top: BUBBLE.top, ticks: BUBBLE.top + bh + 7, step: bh + BUBBLE.gap + (ticks ? BUBBLE.tickRow : 0) };
}
