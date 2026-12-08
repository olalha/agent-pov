// The voice: ElevenLabs text-to-speech. Live lines (Improv) use the model chosen in Settings, else the catalogue's
// default (Flash: fast; delivery cues such as [sighs] are dropped and leave a pause); a model the catalogue marks
// with `cues` performs them. What each model can do comes from the catalogue (src/config/voices.json), never from its
// name. The base URL is configurable (tests point it at a stub); every attempt is in the ledger.
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import type { VoiceProvider, VoiceRequest, ProviderError } from '../../types/providers.ts';
import type { AccountVoice } from '../../types/settings.ts';
export type { AccountVoice };
import type { Ledger } from '../ledger.ts';
import { personaMeta } from '../../director/prompt.ts';

export const DEFAULT_STABILITY = 0.35; // a little steadier than 0 ("creative"), where Flash wavers

/** One voice of the catalogue (src/config/voices.json, or the file POV_VOICES names). `model`: one this voice needs (it always speaks with it). */
export interface VoiceDef { label: string; provider: string; id: string; gender?: string; library?: boolean; fallback?: string; model?: string; settings?: { stability?: number } }
/** A model for the live-written lines, as the catalogue knows it: a plain hint, whether it performs delivery cues
 *  ([sighs]), and its credits per character for the estimate before a call. */
export interface LiveModel { id: string; label: string; hint: string; cues: boolean; credits?: number }
interface Catalogue { default: string; liveModelDefault: string; liveModels: LiveModel[]; voices: Record<string, VoiceDef> }
/** Read and check a catalogue; a broken one is an error at start, not a silent voice later. */
export function loadVoices(path = process.env.POV_VOICES || fileURLToPath(new URL('../../config/voices.json', import.meta.url))): Catalogue {
  const c = JSON.parse(readFileSync(path, 'utf8')) as Catalogue;
  const keys = Object.keys(c.voices || {});
  if (!keys.length) throw new Error(`${path}: no voices`);
  for (const [k, v] of Object.entries(c.voices)) {
    if (!/^[a-z0-9-]{1,40}$/.test(k) || !v.id || !v.label) throw new Error(`${path}: voice ${k} needs a key of a–z, 0–9, -, an id and a label`);
    if (v.fallback && !c.voices[v.fallback]) throw new Error(`${path}: voice ${k} falls back to ${v.fallback}, which isn't in the catalogue`);
  }
  if (!c.voices[c.default]) throw new Error(`${path}: the default voice ${c.default} isn't in the catalogue`);
  if (!Array.isArray(c.liveModels) || !c.liveModels.length) throw new Error(`${path}: liveModels, the models offered for Improv, is missing or empty`);
  for (const m of c.liveModels) if (!m || typeof m.id !== 'string' || !m.id || typeof m.label !== 'string' || typeof m.hint !== 'string' || typeof m.cues !== 'boolean' || (m.credits != null && !(m.credits > 0))) throw new Error(`${path}: each of liveModels needs an id, a label, a hint and cues (true or false); credits, if given, above 0`);
  if (!c.liveModels.some(m => m.id === c.liveModelDefault)) throw new Error(`${path}: liveModelDefault ${c.liveModelDefault} isn't one of liveModels`);
  return c;
}
const CATALOGUE = loadVoices();
/** The voices by key. */
export const VOICES: Readonly<Record<string, VoiceDef>> = CATALOGUE.voices;
/** The models the catalogue knows for Improv, and the one used when none is chosen. */
export const LIVE_MODELS: readonly LiveModel[] = CATALOGUE.liveModels;
export const LIVE_MODEL_DEFAULT: string = CATALOGUE.liveModelDefault;
/** What the catalogue knows of a model; an unknown one performs no cues and is estimated at 1 credit a character. */
export function modelInfo(id: string): LiveModel { return LIVE_MODELS.find(m => m.id === id) ?? { id, label: id, hint: '', cues: false, credits: 1 }; }
/** Does this model perform delivery cues such as [sighs]? (the text prep keeps them, the narrator may write them) */
export const performsCues = (model: string): boolean => modelInfo(model).cues;
/** Before a call, a cap is checked against this estimate; the response header gives the real number. */
export const estimateCredits = (text: string, model = LIVE_MODEL_DEFAULT): number => Math.ceil(text.length * (modelInfo(model).credits ?? 1));
/** A persona's own voice: the catalogue key its bible gives (`voice:`), else the catalogue's default. */
export const personaVoice = (persona: string): string => { const v = String(personaMeta(persona).voice || ''); return VOICES[v] ? v : CATALOGUE.default; };
/** A voice id's own settings: the model it needs (null: any) and its stability (from its catalogue entry). */
export function voiceSpec(id: string): { model: string | null; stability: number } {
  const v = Object.values(VOICES).find(x => x.id === id);
  return { model: v?.model || null, stability: v?.settings?.stability ?? DEFAULT_STABILITY };
}
/**
 * The model a live line is voiced with: a voice that needs its own model (its catalogue `model`) speaks with that;
 * else the model chosen in Settings when it is one this server knows of (the catalogue's list, or the account's as
 * last read: `known`); an empty or unknown choice is the default.
 */
export function liveModel(voice: string, chosen: string | null | undefined, known: (id: string) => boolean = (id) => LIVE_MODELS.some(m => m.id === id)): string {
  return pickModel(voiceSpec(voice).model, chosen, known);
}
/** The rule itself (pure): a voice's need, else a known choice, else the default. */
export function pickModel(need: string | null, chosen: string | null | undefined, known: (id: string) => boolean, def = LIVE_MODEL_DEFAULT): string {
  return need || (chosen && known(chosen) ? chosen : def);
}
/** 'auto' → the persona's live voice; a catalogue name → its id; 'none' or unknown → no voice. */
export function voiceId(voice: string, persona: string): string | null {
  const name = voice === 'auto' ? personaVoice(persona) : voice;
  return (name && VOICES[name]?.id) || null;
}

/** What a clip is: the exact text spoken, the voice, the model and the settings. */
export interface ClipMeta { text: string; voice: string; model: string; settings: { stability: number }; /** Where its swear words are (seconds; not part of what the clip is). */ bleep?: Array<[number, number]> }
/**
 * A clip's id is a hash of what it is (captions are what the dev says): the same id is the
 * same words in the same voice, and a clip can never stand in for another line's words.
 */
export const clipId = (m: ClipMeta): string => createHash('sha256').update(JSON.stringify([m.text, m.voice, m.model, m.settings.stability])).digest('hex').slice(0, 32);

/** Why a voice lookup failed, in a word the page turns into a sentence. */
export type VoiceLookupReason = 'refused' | 'permission' | 'not-found' | 'unreachable' | 'other';
export const VOICE_LOOKUP_TEXT: Record<VoiceLookupReason, string> = {
  refused: 'ElevenLabs refused the key.',
  permission: "This key can't read voices: give it the Voices (read) permission in ElevenLabs.",
  'not-found': 'ElevenLabs has no voice with that id that this account can use.',
  unreachable: "Couldn't reach ElevenLabs.",
  other: 'ElevenLabs answered with an error.',
};
/** The account's voices: a search (a name or a word of its description), and one voice by id. */
export function elevenVoices({ key, baseUrl = 'https://api.elevenlabs.io', fetchImpl = fetch, timeoutMs = 8000 }: { key: string; baseUrl?: string; fetchImpl?: typeof fetch; timeoutMs?: number }) {
  const shape = (v: Record<string, unknown>): AccountVoice => ({ id: String(v.voice_id || ''), name: String(v.name || v.voice_id || ''), category: String(v.category || ''), preview: typeof v.preview_url === 'string' && /^https:\/\//.test(v.preview_url) ? v.preview_url : null });
  async function get(path: string): Promise<Record<string, unknown>> {
    let res: Response;
    try { res = await fetchImpl(`${baseUrl.replace(/\/$/, '')}${path}`, { headers: { 'xi-api-key': key, Accept: 'application/json' }, signal: AbortSignal.timeout(timeoutMs) }); }
    catch { throw Object.assign(new Error(VOICE_LOOKUP_TEXT.unreachable), { status: 0, reason: 'unreachable' as VoiceLookupReason }); }
    const body = await res.json().catch(() => ({})) as Record<string, unknown>;
    if (res.ok) return body;
    const d = (body.detail && typeof body.detail === 'object' ? body.detail : {}) as Record<string, unknown>, code = `${d.status || ''} ${d.code || ''}`;
    const reason: VoiceLookupReason = /missing_permission/.test(code) ? 'permission' : res.status === 401 || res.status === 403 ? 'refused' : /voice_not_found|not_found/.test(code) || res.status === 404 ? 'not-found' : 'other';
    throw Object.assign(new Error(VOICE_LOOKUP_TEXT[reason]), { status: res.status, reason });
  }
  return {
    async list(search = '', pageSize = 30): Promise<AccountVoice[]> {
      const q = new URLSearchParams({ page_size: String(Math.max(1, Math.min(100, pageSize))) }); if (search.trim()) q.set('search', search.trim().slice(0, 60));
      const b = await get(`/v2/voices?${q}`);
      return (Array.isArray(b.voices) ? b.voices : []).map(v => shape(v as Record<string, unknown>)).filter(v => v.id);
    },
    async get(id: string): Promise<AccountVoice> { return shape(await get(`/v1/voices/${encodeURIComponent(id)}`)); },
  };
}

const perr = (msg: string, status: number): ProviderError => Object.assign(new Error(msg), { status, fatal: [401, 402, 403, 429].includes(status) });

export function elevenLabs({ key, baseUrl = 'https://api.elevenlabs.io', ledger, fetchImpl = fetch }: { key: string; baseUrl?: string; ledger: Ledger; fetchImpl?: typeof fetch }): VoiceProvider {
  return {
    provider: 'elevenlabs',
    async tts({ voice, text, model = LIVE_MODEL_DEFAULT, stability = DEFAULT_STABILITY, tag, follow, timeoutMs = 6000, allowed, marks }: VoiceRequest) {
      if (allowed && !allowed()) throw Object.assign(perr('stopped: no new call', 0), { stopped: true });
      const t0 = Date.now();
      const row = { started: new Date(t0).toISOString(), kind: 'voice' as const, provider: 'elevenlabs', model, tag, ...(follow ? { follow } : {}), chars: text.length };
      let res: Response;
      try {
        // a line with swear words asks for the clip with its character timing (the same speech and price), to bleep them exactly
        const timed = !!marks?.length;
        res = await fetchImpl(`${baseUrl.replace(/\/$/, '')}/v1/text-to-speech/${encodeURIComponent(voice)}${timed ? '/with-timestamps' : ''}?output_format=mp3_44100_128`, {
          method: 'POST',
          headers: { 'xi-api-key': key, 'Content-Type': 'application/json', Accept: timed ? 'application/json' : 'audio/mpeg' },
          body: JSON.stringify({ text, model_id: model, voice_settings: { stability } }),
          signal: AbortSignal.timeout(timeoutMs),
        });
      } catch (e) {
        const timeout = (e as Error).name === 'TimeoutError';
        // the request may have been billed: logged at the estimate
        ledger.append({ ...row, ts: new Date().toISOString(), status: timeout ? 408 : 0, ms: Date.now() - t0, credits: estimateCredits(text, model), creditsSource: 'estimate', error: timeout ? 'timeout' : 'network' });
        throw perr(timeout ? `timeout after ${timeoutMs} ms` : `network: ${(e as Error).message}`, timeout ? 408 : 0);
      }
      if (!res.ok) {
        const msg = (await res.text().catch(() => '')).slice(0, 200);
        ledger.append({ ...row, ts: new Date().toISOString(), status: res.status, ms: Date.now() - t0, credits: 0, error: msg });
        throw perr(`elevenlabs ${res.status}${msg ? `: ${msg}` : ''}`, res.status);
      }
      const { audio, spans } = marks?.length ? timedClip(await res.json().catch(() => ({})), marks) : { audio: Buffer.from(await res.arrayBuffer()), spans: undefined };
      const header = res.headers.get('character-cost');
      const credits = header != null && header !== '' && Number.isFinite(Number(header)) ? Number(header) : estimateCredits(text, model);
      const creditsSource = header != null && header !== '' ? 'header' as const : 'estimate' as const;
      const ms = Date.now() - t0;
      ledger.append({ ...row, ts: new Date().toISOString(), status: res.status, ms, credits, creditsSource });
      if (!audio.length) throw perr('elevenlabs: no audio in the answer', 502);
      return { audio, credits, creditsSource, ms, ...(spans ? { spans } : {}) };
    },
  };
}

/** A little either side of a timed word: the service's character times mark where letters are said, and a bleep
 *  must also cover the breath into the word and its last sound. */
export const MARK_PAD = 0.04;
/** A with-timestamps answer: the clip, and where each marked range of the text is in it (seconds; none without timing). */
export function timedClip(body: unknown, marks: Array<[number, number]>): { audio: Buffer; spans?: Array<[number, number]> } {
  const b = (body && typeof body === 'object' ? body : {}) as { audio_base64?: unknown; alignment?: { character_start_times_seconds?: unknown; character_end_times_seconds?: unknown } | null };
  const audio = Buffer.from(typeof b.audio_base64 === 'string' ? b.audio_base64 : '', 'base64');
  const st = b.alignment?.character_start_times_seconds, en = b.alignment?.character_end_times_seconds;
  if (!Array.isArray(st) || !Array.isArray(en)) return { audio };
  const spans: Array<[number, number]> = [];
  for (const [a, z] of marks) {
    const s = Number(st[a]), e = Number(en[z - 1]);
    if (!Number.isFinite(s) || !Number.isFinite(e) || e <= s) return { audio };
    spans.push([+Math.max(0, s - MARK_PAD).toFixed(3), +(e + MARK_PAD).toFixed(3)]);
  }
  return { audio, spans };
}
