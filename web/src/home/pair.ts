// Pairing, the page's side: ask for a code, show it, then poll its status until the agent's
// chat holds it (paired), it expires, or the page stops asking. Pure except for the injected fetch.
import type { PairCode, PairStatus } from '../../../src/types/api.ts';
import type { PublicSession } from '../../../src/types/protocol.ts';

export const PAIR_RE = /^pov-[23456789ABCDEFGHJKMNPQRSTUVWXYZ]{4}$/;
/** " POV-7k3f " → "pov-7K3F"; null when it can't be a code. */
export function normalisePairCode(s: string): string | null {
  const m = String(s).trim().match(/^pov-?([a-z0-9]{4})$/i);
  return m ? `pov-${m[1]!.toUpperCase()}` : null;
}

export type PairOutcome =
  | { status: 'paired'; session: PublicSession }
  | { status: 'expired' }
  | { status: 'stopped' }
  | { status: 'error'; message: string };

export interface PollDeps {
  fetch: (url: string) => Promise<{ ok: boolean; status: number; json(): Promise<unknown> }>;
  sleep: (ms: number) => Promise<void>;
  now: () => number;
  /** Called on every answer (the page shows the time left). */
  onTick?: (st: PairStatus) => void;
  /** True once the page no longer wants an answer (the panel closed). */
  stopped?: () => boolean;
  everyMs?: number;
}

/** Polls GET /api/pair/<code> until paired or expired. Network hiccups are retried until the code expires. */
export async function pollPair(code: string, expires: number, d: PollDeps): Promise<PairOutcome> {
  const every = d.everyMs ?? 2000;
  let fails = 0;
  for (;;) {
    if (d.stopped?.()) return { status: 'stopped' };
    if (d.now() > expires + 5000) return { status: 'expired' };
    try {
      const r = await d.fetch(`/api/pair/${encodeURIComponent(code)}`);
      if (r.status === 404) return { status: 'expired' };
      if (r.status === 401) return { status: 'error', message: 'token' };
      if (r.ok) {
        fails = 0;
        const st = await r.json() as PairStatus;
        d.onTick?.(st);
        if (st.status === 'paired' && st.session) return { status: 'paired', session: st.session };
        if (st.status === 'expired') return { status: 'expired' };
        expires = st.expires || expires;
      } else if (++fails >= 5) return { status: 'error', message: `The server answered ${r.status}.` };
    } catch {
      if (++fails >= 5) return { status: 'error', message: "The server isn't answering." };
    }
    if (d.stopped?.()) return { status: 'stopped' };
    await d.sleep(every);
  }
}

/** "9:41" left of a code. */
export function timeLeft(expires: number, now: number): string {
  const s = Math.max(0, Math.ceil((expires - now) / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}
export type { PairCode };
