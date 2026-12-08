// The models Settings offers for Improv (the live-written lines). With an ElevenLabs key: the account's own list
// (GET /v1/models, the ones that can do text to speech), read once per key and kept for the run; a new key reads it
// again. When it can't be read (a key without that permission answers 401, no network): the catalogue's short list
// (src/config/voices.json liveModels), asked again after a while. A model the catalogue knows keeps its label, hint
// and whether it performs delivery cues; one it doesn't is offered under the API's own name and description, and
// performs none. No speech, no credits.
import { createHash } from 'node:crypto';
import { LIVE_MODELS, LIVE_MODEL_DEFAULT, type LiveModel } from './providers/voice.ts';
import type { LiveModelsResponse } from '../types/settings.ts';

export interface VoiceModels {
  /** The models to offer now (the account's, else the catalogue's). */
  list(): Promise<LiveModelsResponse & { models: LiveModel[] }>;
  /** Is this a model the server knows of (the catalogue, or the account's list as last read)? */
  known(id: string): boolean;
}

/** An API description as one plain line: its first sentence, at most about 140 characters. */
export function oneLine(s: unknown): string {
  const t = String(s ?? '').replace(/\s+/g, ' ').trim();
  const first = /^(.{10,140}?[.!?])(\s|$)/.exec(t)?.[1] ?? t;
  return first.length <= 140 ? first : `${first.slice(0, 140).replace(/\s+\S*$/, '')}…`;
}

/** The account's answer as the models to offer (pure, tested): text-to-speech ones, the catalogue's first in its order. */
export function accountModels(body: unknown, catalogue: readonly LiveModel[] = LIVE_MODELS): LiveModel[] | null {
  const arr = Array.isArray(body) ? body : Array.isArray((body as { models?: unknown })?.models) ? (body as { models: unknown[] }).models : null;
  if (!arr) return null;
  const rows = arr.filter((m): m is Record<string, unknown> => !!m && typeof m === 'object' && typeof (m as Record<string, unknown>).model_id === 'string');
  // the ones that can speak text; an answer that doesn't say (no row has the flag) is taken whole
  const says = rows.some(m => 'can_do_text_to_speech' in m);
  const tts = rows.filter(m => !says || m.can_do_text_to_speech === true);
  const ids = tts.map(m => String(m.model_id));
  const known = catalogue.filter(m => ids.includes(m.id)).map(m => ({ ...m }));
  const rest = tts.filter(m => !catalogue.some(c => c.id === m.model_id))
    .map(m => ({ id: String(m.model_id), label: String(m.name || m.model_id).slice(0, 60), hint: oneLine(m.description), cues: false }));
  return [...known, ...rest];
}

export function voiceModels({ key, baseUrl = 'https://api.elevenlabs.io', fetchImpl = fetch, timeoutMs = 8000, retryMs = 10 * 60_000, now = Date.now }: {
  /** The ElevenLabs key now (null: none set). */
  key: () => string | null; baseUrl?: string; fetchImpl?: typeof fetch; timeoutMs?: number;
  /** After a failed read, the catalogue's list stands this long before the account is asked again. */
  retryMs?: number; now?: () => number;
}): VoiceModels {
  let cache: { fp: string; at: number; models: LiveModel[] | null } | null = null;
  const fpOf = (k: string) => createHash('sha256').update(k).digest('hex').slice(0, 16);
  const fromCatalogue = () => ({ models: LIVE_MODELS.map(m => ({ ...m })), source: 'config' as const, default: LIVE_MODEL_DEFAULT });
  async function read(k: string): Promise<LiveModel[] | null> {
    let res: Response;
    try { res = await fetchImpl(`${baseUrl.replace(/\/$/, '')}/v1/models`, { headers: { 'xi-api-key': k, Accept: 'application/json' }, signal: AbortSignal.timeout(timeoutMs) }); }
    catch { return null; }
    if (!res.ok) return null;
    const list = accountModels(await res.json().catch(() => null));
    return list && list.length ? list : null;
  }
  return {
    async list() {
      const k = key();
      if (!k) return fromCatalogue();
      const fp = fpOf(k);
      if (!cache || cache.fp !== fp || (!cache.models && now() - cache.at >= retryMs)) cache = { fp, at: now(), models: await read(k) };
      return cache.models ? { models: cache.models.map(m => ({ ...m })), source: 'account' as const, default: LIVE_MODEL_DEFAULT } : fromCatalogue();
    },
    known(id: string) {
      // the account's list once read is the truth (it may lack one the catalogue lists); until then, the catalogue
      const k = key(), mine = k && cache?.fp === fpOf(k) ? cache.models : null;
      return mine ? mine.some(m => m.id === id) : LIVE_MODELS.some(m => m.id === id);
    },
  };
}
