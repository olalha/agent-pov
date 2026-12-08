// Pairing by a short code. agent-pov shows "pov-7K3F"; the user pastes a one-line message
// holding it into their agent's chat (Claude Code, Codex or OpenCode). The server looks for the code
// in the human messages of sessions changed since the code was made, in every session folder, and
// pairs that one session: it is listed (as paired) and can be followed even in a hidden folder. The
// pairing is the consent, for that session only: onPair records it (src/server/consent.ts).
//
// A code: 4 characters from an alphabet without look-alikes (no 0/O, 1/I/L), valid 10 minutes, used
// once. Looking happens when the page asks for the code's status, at most every 1.5 s, so nothing is
// read while nobody waits. The follow then catches up with one cheap summary of the recent history.
import { randomInt } from 'node:crypto';
import { readFileSync, writeFileSync, renameSync, mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import type { Discovery } from './discovery.ts';
import type { PairCode, PairStatus } from '../types/api.ts';

export const PAIR_ALPHABET = '23456789ABCDEFGHJKMNPQRSTUVWXYZ';
export const PAIR_TTL_MS = 10 * 60e3;
export const PAIR_CODE = /^pov-([2-9A-HJKMNP-Z]{4})$/i;
/** A session file changed a little before the code was made can't hold it; this covers clock skew. */
const SLACK_MS = 5000;

interface Rec { code: string; created: number; expires: number; status: 'waiting' | 'paired'; session?: string }

export interface Pairing {
  /** null: too many codes are waiting already. */
  issue(): PairCode | null;
  /** null: no such code (never made, or long gone). */
  status(code: string): PairStatus | null;
  /** Looks for every waiting code now (status() calls it, throttled). */
  scan(): void;
}

export function createPairing({ discovery, onPair = () => {}, now = () => Date.now(), ttlMs = PAIR_TTL_MS, scanEveryMs = 1500, maxWaiting = 5, log = () => {}, file = null }: { /** Where the codes are kept, so a restart keeps them, or null. */ file?: string | null; discovery: Discovery; /** A session was paired: record its consent. */ onPair?: (sessionId: string) => void; now?: () => number; ttlMs?: number; scanEveryMs?: number; maxWaiting?: number; log?: (...a: unknown[]) => void }): Pairing {
  const codes = new Map<string, Rec>();
  // codes outlive a restart (a code shown in the page, not yet pasted, still works afterwards)
  if (file) { try { for (const r of JSON.parse(readFileSync(file, 'utf8')) as Rec[]) if (r?.code && now() <= r.expires + ttlMs) codes.set(r.code, r); } catch { /* none yet */ } }
  const save = () => {
    if (!file) return;
    try { mkdirSync(dirname(file), { recursive: true }); const tmp = `${file}.${process.pid}.tmp`; writeFileSync(tmp, JSON.stringify([...codes.values()]), { mode: 0o600 }); renameSync(tmp, file); } catch { /* kept in memory */ }
  };
  let lastScan = -Infinity;
  const norm = (c: string) => { const m = String(c || '').trim().match(PAIR_CODE); return m ? `pov-${m[1]!.toUpperCase()}` : null; };
  const waiting = () => [...codes.values()].filter(r => r.status === 'waiting' && now() <= r.expires);
  // expired codes answer "expired" for another ttl, then go
  const gc = () => { for (const [k, r] of codes) if (now() > r.expires + ttlMs) codes.delete(k); };

  const p: Pairing = {
    issue() {
      gc();
      if (waiting().length >= maxWaiting) return null;
      let code: string;
      do code = `pov-${Array.from({ length: 4 }, () => PAIR_ALPHABET[randomInt(PAIR_ALPHABET.length)]).join('')}`; while (codes.has(code));
      const r: Rec = { code, created: now(), expires: now() + ttlMs, status: 'waiting' };
      codes.set(code, r); save();
      return { code, expires: r.expires, message: `agent-pov pairing code: ${code} (nothing to do, just a quick "ok")` };
    },
    status(c) {
      gc();
      const k = norm(c); const r = k ? codes.get(k) : undefined;
      if (!r) return null;
      if (r.status === 'waiting' && now() <= r.expires) p.scan();
      if (r.status === 'paired') {
        const e = r.session ? discovery.resolve(r.session) : null;
        return { status: 'paired', expires: r.expires, ...(e ? { session: discovery.pub(e) } : {}) };
      }
      return { status: now() > r.expires ? 'expired' : 'waiting', expires: r.expires };
    },
    scan() {
      if (now() - lastScan < scanEveryMs) return;
      lastScan = now();
      const open = waiting();
      if (!open.length) return;
      const hits = discovery.search(open.map(r => r.code), Math.min(...open.map(r => r.created)) - SLACK_MS);
      for (const h of hits) { // newest first: if the code was pasted twice, the latest session wins
        const r = codes.get(h.needle);
        if (!r || r.status !== 'waiting' || h.mtime < r.created - SLACK_MS) continue;
        discovery.pair(h);
        r.status = 'paired'; r.session = h.id; save();
        try { onPair(h.id); } catch (e) { log('pair consent:', (e as Error).message); }
        log(`paired ${h.harness} session by code`);
      }
    },
  };
  return p;
}
