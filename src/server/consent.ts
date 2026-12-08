// Consent: nothing of a session leaves the machine before its viewer says yes.
// Listing, states and titles are local. The first narration of a session needs a recorded consent:
// the page shows the narrator's provider, model and data policy, and POST /api/consent records the
// answer. Pairing by code is consent too (the user pasted the code into that session's chat).
//
// Enforced on the server: a follower of a session without consent makes no model call and no voice
// call (src/server/follower.ts); the screen still plays locally.
//
// One small JSON file, <data>/consent.json (0600, written atomically). The server process is its only
// writer and keeps it in memory; a hand edit is read at the next start.
//
// A consent given in the pop-up covers the provider it named: switching the narrator to another
// provider asks again. A pairing covers any provider (no provider was shown).
import { join } from 'node:path';
import type { NarratorChoice } from '../types/providers.ts';
import { readPrivate, writePrivate } from './fsutil.ts';

/** Each provider's data policy, as the consent pop-up says it. Data, one table. */
export const DATA_POLICY: Record<NarratorChoice, string> = {
  openrouter: "data_collection: deny (providers that don't keep or train on your data)",
  tensorix: 'zero data retention (EU)',
  scaleway: 'EU, no training on your data',
  anthropic: "API data isn't used for training by default",
  openai: "API data isn't used for training by default",
  custom: "unknown: check your provider's terms",
};

/** What the pop-up says beside the policy. */
export const CONSENT_NOTE = "The session's recent history once (to catch up), then each new step while you watch, redacted (secrets, keys, home paths, emails, this machine's name); nothing while the tab is hidden or after you stop. Redaction isn't perfect: the provider may still see private things.";

export interface ConsentRecord {
  /** Epoch ms. */
  consented_at: number;
  provider: NarratorChoice | null;
  model: string | null;
  /** click: the pop-up · pair: a pairing code pasted into the session. */
  via: 'click' | 'pair';
}

export interface ConsentStore {
  path: string;
  get(id: string): ConsentRecord | null;
  /** May this session's content go to this provider? */
  covers(id: string, provider: NarratorChoice | null | undefined): boolean;
  grant(id: string, rec: Omit<ConsentRecord, 'consented_at'>): ConsentRecord;
}

const MAX = 5000;
const ID = /^[\w:./-]{1,600}$/;

export function openConsent(dataDir: string, { log = () => {}, now = () => Date.now() }: { log?: (m: string) => void; now?: () => number } = {}): ConsentStore {
  const path = join(dataDir, 'consent.json');
  const map = new Map<string, ConsentRecord>();
  try {
    const text = readPrivate(path, log);
    if (text != null) {
      const raw = JSON.parse(text) as Record<string, ConsentRecord>;
      for (const [id, r] of Object.entries(raw || {})) if (ID.test(id) && r && typeof r.consented_at === 'number' && (r.via === 'click' || r.via === 'pair')) map.set(id, { consented_at: r.consented_at, provider: r.provider ?? null, model: r.model ?? null, via: r.via });
    }
  } catch (e) { log(`consent.json unreadable (${(e as Error).message}): every session asks again`); }
  const save = () => writePrivate(path, JSON.stringify(Object.fromEntries(map), null, 1) + '\n');
  return {
    path,
    get: (id) => map.get(id) ?? null,
    covers(id, provider) {
      const r = map.get(id);
      if (!r || !provider) return false;
      return r.via === 'pair' || r.provider === provider;
    },
    grant(id, rec) {
      if (!ID.test(id)) throw new Error('not a session id');
      const r: ConsentRecord = { consented_at: now(), provider: rec.provider ?? null, model: rec.model ?? null, via: rec.via };
      map.delete(id); map.set(id, r);
      while (map.size > MAX) map.delete(map.keys().next().value!);
      save();
      return r;
    },
  };
}
