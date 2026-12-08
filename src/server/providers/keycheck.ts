// A key's live check (on save and "Test" in Settings): one tiny call to exactly that provider. (Before a
// follow starts, keyAuth below checks the key for free: its info or the model list, no prompt.) An LLM gets a one-word prompt with a 16-token answer, through the same provider code as a
// follow (so it is in the ledger, tagged key-test). ElevenLabs lists one voice: no speech, no credits.
// Tests point every base URL at a local stub.
import type { KeyId, KeyTestResult } from '../../types/settings.ts';
import type { NarratorChoice, ProviderError } from '../../types/providers.ts';
import type { Ledger } from '../ledger.ts';
import { KEY_IDS, type KeyName } from '../keys.ts';
import { makeNarrator, missing, DEFAULT_BASE_URLS, type NarratorConfig } from './narrator.ts';
import { elevenVoices, type VoiceLookupReason } from './voice.ts';

export interface KeyCheckDeps {
  getKey: (n: KeyName) => string | null;
  ledger: Ledger;
  /** The models in Settings and the base URLs in force. */
  narrator: NarratorConfig;
  elevenLabsBaseUrl: string;
  timeoutMs?: number;
}

/** A provider's refusal in words a person can act on. */
export function explain(status: number | undefined, fallback: string): string {
  if (status === 401 || status === 403) return 'The provider refused the key.';
  if (status === 402) return 'The key works but has no credit left.';
  if (status === 429) return 'Too many requests right now: try again in a minute.';
  if (status === 408) return 'No answer in time.';
  if (status === 0) return "Couldn't reach the provider.";
  if (status === 404) return 'The provider does not know that model (or the endpoint is wrong).';
  return fallback;
}

export async function checkKey(id: KeyId, d: KeyCheckDeps): Promise<KeyTestResult> {
  const timeoutMs = d.timeoutMs ?? 15000;
  if (!d.getKey(KEY_IDS[id])) return { ok: false, error: 'No key set.' };
  try {
    if (id === 'elevenlabs') {
      const t0 = Date.now();
      try { await elevenVoices({ key: d.getKey('ELEVENLABS_API_KEY')!, baseUrl: d.elevenLabsBaseUrl, timeoutMs }).list('', 1); }
      catch (e) {
        const { status, reason, message } = e as Error & { status: number; reason: VoiceLookupReason };
        // signed in, but not allowed to list voices: the key itself is good (speech has its own permission)
        if (reason === 'permission') return { ok: true, ms: Date.now() - t0, note: message };
        return { ok: false, status, error: reason === 'other' ? explain(status, message) : message };
      }
      return { ok: true, ms: Date.now() - t0 };
    }
    const c: NarratorChoice = id;
    const why = missing(c, d.narrator, d.getKey);
    if (why === 'model') return { ok: false, error: 'Pick a model for this provider first.' };
    if (why === 'url') return { ok: false, error: 'This endpoint needs a base URL (POV_BASE_URL_CUSTOM).' };
    // exactly this provider: with nothing missing, makeNarrator takes the choice as given (a key refused before is tried again)
    const n = makeNarrator({ ...d.narrator, choice: c, refused: undefined }, d.getKey, d.ledger)!;
    const r = await n.call({ system: 'This is a connection test. Reply with the single word: ok', user: 'ok?', tag: 'key-test', maxTokens: 16, temperature: 0, json: false, retries: 0, timeoutMs });
    return { ok: true, ms: r.ms, model: r.model };
  } catch (e) {
    const st = (e as ProviderError).status;
    return { ok: false, status: st, error: explain(st, `The provider answered ${st || 'with an error'}.`) };
  }
}

/**
 * Before a follow starts: is the key accepted? Free and silent (no tokens, no speech, nothing in the ledger):
 * OpenRouter's key info, Anthropic's or an OpenAI-compatible endpoint's model list, ElevenLabs' voice list.
 * Only a refusal (401, 402, 403) is a failure; anything else (no model list, a blip) isn't held against the
 * key: the first real call still says what went wrong.
 */
export async function keyAuth(id: KeyId, d: KeyCheckDeps & { fetchImpl?: typeof fetch }): Promise<KeyTestResult> {
  const key = d.getKey(KEY_IDS[id]);
  if (!key) return { ok: false, error: 'No key set.' };
  if (id === 'elevenlabs') return checkKey(id, d);
  const base = (d.narrator.baseUrls?.[id] ?? DEFAULT_BASE_URLS[id])?.replace(/\/$/, '');
  if (!base) return { ok: true, note: 'Not checked: no base URL.' };
  const [url, headers]: [string, Record<string, string>] = id === 'openrouter' ? [`${base}/key`, { Authorization: `Bearer ${key}` }]
    : id === 'anthropic' ? [`${base}/v1/models?limit=1`, { 'x-api-key': key, 'anthropic-version': '2023-06-01' }]
    : [`${base}/models`, { Authorization: `Bearer ${key}` }];
  const t0 = Date.now();
  try {
    const res = await (d.fetchImpl ?? fetch)(url, { headers, signal: AbortSignal.timeout(d.timeoutMs ?? 8000) });
    await res.body?.cancel().catch(() => {});
    if (res.status === 401 || res.status === 402 || res.status === 403) return { ok: false, status: res.status, error: explain(res.status, '') };
    return res.ok ? { ok: true, ms: Date.now() - t0 } : { ok: true, note: `Not checked (the provider answered ${res.status}).` };
  } catch { return { ok: true, note: 'Not checked: the provider could not be reached.' }; }
}
