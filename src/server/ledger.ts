// The ledger: one JSON line per paid call (every attempt that reached a provider), tagged with its
// follow, in <data>/ledger.jsonl. It is the proof that nothing was spent while nobody watched: each row
// has the time the request started and the time it ended.
import { appendFileSync, mkdirSync, readFileSync, existsSync } from 'node:fs';
import { dirname } from 'node:path';

export interface LedgerRow {
  /** ISO time the request was sent, and when it ended. */
  started: string;
  ts: string;
  kind: 'llm' | 'voice';
  provider: string;
  model: string;
  tag: string;
  follow?: string;
  status: number;
  ms: number;
  prompt?: number;
  cached?: number;
  completion?: number;
  reasoning?: number;
  /** US dollars (LLM). */
  cost?: number;
  costSource?: 'provider' | 'priced';
  /** Provider credits (voice). */
  credits?: number;
  creditsSource?: 'header' | 'estimate';
  chars?: number;
  finish?: string;
  error?: string;
}

export interface Ledger {
  file: string | null;
  append(row: LedgerRow): void;
  rows(): LedgerRow[];
  totals(filter?: (r: LedgerRow) => boolean): { calls: number; usd: number; credits: number };
}

/** file null: kept in memory only (tests, a read-only container without a data dir). A row the file couldn't take
 *  is kept in memory too, so the totals still count it. */
export function openLedger(file: string | null, { log = () => {} }: { log?: (m: string) => void } = {}): Ledger {
  const mem: LedgerRow[] = [];
  let warned = false;
  const ledger: Ledger = {
    file,
    append(row) {
      if (!file) { mem.push(row); return; }
      // the call is paid for by now: a ledger that can't be written must never fail it
      try { mkdirSync(dirname(file), { recursive: true }); appendFileSync(file, JSON.stringify(row) + '\n'); }
      catch (e) { mem.push(row); if (!warned) { warned = true; log(`ledger not written (${(e as NodeJS.ErrnoException).code || (e as Error).message})`); } }
    },
    rows() {
      if (!file || !existsSync(file)) return mem.slice();
      return readFileSync(file, 'utf8').split('\n').filter(Boolean).map(l => { try { return JSON.parse(l) as LedgerRow; } catch { return null; } }).filter((r): r is LedgerRow => !!r);
    },
    totals(filter = () => true) {
      const rs = ledger.rows().filter(filter);
      return { calls: rs.length, usd: +rs.reduce((a, r) => a + (r.cost || 0), 0).toFixed(6), credits: rs.reduce((a, r) => a + (r.credits || 0), 0) };
    },
  };
  return ledger;
}
