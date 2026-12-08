// Settings: <config>/settings.json (0600, written atomically), checked field by field.
// In force = the defaults, then the file, then the environment (POV_HIDE, POV_BOSS, POV_NARRATOR,
// POV_MODEL_<PROVIDER>, POV_CAP_USD, POV_CAP_CREDITS, POV_SPEECH, POV_IMPROV_MODEL, POV_SWEARING, POV_GROSS),
// which wins, as it does for keys (Docker).
// `allow`, in an older settings file: when set, only those folders are listed (Settings uses hidden folders now).
// A follow reads them when it starts: the boss pronoun, the caps, the narrator and its model, the voice.
import { join, resolve } from 'node:path';
import { homedir } from 'node:os';
import type { Settings, SettingsPatch, StillWatching, SettingsResponse, KeyId, KeyHint, KeyCheck, SpeechSource, CustomVoice } from '../types/settings.ts';
import { SPEECH_SOURCES } from '../types/settings.ts';
import type { NarratorChoice } from '../types/providers.ts';
import { BOSS_PRONOUNS, type BossPronoun } from '../types/persona.ts';
import { NARRATOR_ORDER, COMPAT_PRESETS, DEFAULT_MODELS, missing, type NarratorConfig } from './providers/narrator.ts';
import { VOICES } from './providers/voice.ts';
import { personaId } from '../shared/persona-id.ts';
import { personaIds, personaMeta } from '../director/prompt.ts';
import { readPrivate, writePrivate } from './fsutil.ts';
import { hint, KEY_IDS, type KeyName, type KeyStore } from './keys.ts';
import { KEY_INFO } from './setup.ts';

export const STILL_WATCHING: readonly StillWatching[] = [5, 10, 15, 30, 'off'];

/** An ElevenLabs voice id, and how many of the viewer's own voices Settings keeps. */
export const VOICE_ID = /^[A-Za-z0-9]{8,40}$/;
export const MAX_CUSTOM_VOICES = 50;

export const DEFAULT_SETTINGS: Settings = {
  narrator: { provider: null, models: {} },
  voice: { on: true, byPersona: {} },
  boss: 'the boss',
  stillWatching: 10,
  caps: { narratorUsd: 0.25, voiceCredits: 1000 },
  hiddenFolders: [],
  allow: [],
  blinking: false, // cursors, LEDs, signs, flicker: off unless asked for
  speech: 'repertoire', // the prepared, reviewed lines only unless asked for
  improvModel: '', // the catalogue's default (voices.json liveModelDefault)
  swearing: 'off', // the swears are there (part of the grumpy one) but off until a viewer turns them on (bleeped or heard)
  gross: false, // no burps or farts unless this server's owner turns them on
  volumes: { voice: 1, effects: 0.9, ambience: 0.8, music: 0.5 },
  customVoices: [],
};

/** The bounds a cap may take (a typo of 2500 dollars is refused, not obeyed). */
export const CAP_LIMITS = { narratorUsd: 50, voiceCredits: 200000 };
const MODEL = /^[\w.:/@+-]{1,120}$/;
const IMPROV_MODEL = /^[\w.:-]{1,80}$/;
/** Said once at start when an older settings file still has an allow-list. */
export const ALLOW_NOTE = 'Note: settings.json has "allow", from an older version: only its folders are listed. Without it every local session is listed; hide folders with "hiddenFolders" (POV_HIDE) instead.';
const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
const isChoice = (v: unknown): v is NarratorChoice => typeof v === 'string' && (NARRATOR_ORDER as string[]).includes(v);
export const voiceNames = (): string[] => ['auto', 'none', ...Object.keys(VOICES)];

/** A folder as Settings takes it: absolute (or ~/…), one line, not the root; trailing slashes go. */
export function normaliseFolder(v: unknown, home = homedir()): string | null {
  if (typeof v !== 'string') return null;
  const s = v.trim();
  if (!s || s.length > 500 || /[\0\n\r]/.test(s)) return null;
  const abs = s === '~' ? home : s.startsWith('~/') ? join(home, s.slice(2)) : s;
  if (!abs.startsWith('/')) return null;
  const r = resolve(abs);
  return r === '/' ? null : r;
}

/** Checks a change field by field: the good part, and one error per bad or unknown field. */
export function checkPatch(input: unknown, { home = homedir() }: { home?: string } = {}): { patch: SettingsPatch; errors: string[] } {
  const errors: string[] = [], patch: SettingsPatch = {};
  if (!isObj(input)) return { patch, errors: ['settings: an object'] };
  const only = (o: Record<string, unknown>, keys: string[], at: string) => { for (const k of Object.keys(o)) if (!keys.includes(k)) errors.push(`${at}${k}: not a setting`); };
  const num = (v: unknown, lo: number, hi: number) => typeof v === 'number' && Number.isFinite(v) && v >= lo && v <= hi;
  only(input, [...Object.keys(DEFAULT_SETTINGS), 'improv'], ''); // improv: the switch of an older settings file, read as the speech source

  if ('narrator' in input) {
    const n = input.narrator;
    if (!isObj(n)) errors.push('narrator: an object');
    else {
      only(n, ['provider', 'models'], 'narrator.');
      const out: NonNullable<SettingsPatch['narrator']> = {};
      if ('provider' in n) { if (n.provider === null || isChoice(n.provider)) out.provider = n.provider; else errors.push(`narrator.provider: one of ${NARRATOR_ORDER.join(', ')}, or null (the first with a key)`); }
      if ('models' in n) {
        if (!isObj(n.models)) errors.push('narrator.models: an object');
        else {
          const m: Partial<Record<NarratorChoice, string | null>> = {};
          for (const [k, v] of Object.entries(n.models)) {
            if (!isChoice(k)) errors.push(`narrator.models.${k}: not a provider`);
            else if (v === null || v === '') m[k] = null;
            else if (typeof v === 'string' && MODEL.test(v)) m[k] = v;
            else errors.push(`narrator.models.${k}: a model name (letters, digits and . : / @ + - _)`);
          }
          out.models = m;
        }
      }
      patch.narrator = out;
    }
  }
  if ('voice' in input) {
    const v = input.voice;
    if (!isObj(v)) errors.push('voice: an object');
    else {
      only(v, ['on', 'byPersona'], 'voice.');
      const out: NonNullable<SettingsPatch['voice']> = {};
      if ('on' in v) { if (typeof v.on === 'boolean') out.on = v.on; else errors.push('voice.on: true or false'); }
      if ('byPersona' in v) {
        if (!isObj(v.byPersona)) errors.push('voice.byPersona: an object');
        else {
          const personas = personaIds(), names = voiceNames(), m: Record<string, string | null> = {};
          for (const [raw, name] of Object.entries(v.byPersona)) {
            const p = personaId(raw); // a former id is its personality now (src/shared/persona-id.ts)
            if (!personas.includes(p)) errors.push(`voice.byPersona.${raw}: not a persona`);
            else if (name === null) m[p] = null;
            else if (typeof name === 'string' && names.includes(name)) m[p] = name;
            else errors.push(`voice.byPersona.${raw}: one of ${names.join(', ')}`);
          }
          out.byPersona = m;
        }
      }
      patch.voice = out;
    }
  }
  if ('boss' in input) { if (BOSS_PRONOUNS.includes(input.boss as BossPronoun)) patch.boss = input.boss as BossPronoun; else errors.push(`boss: one of ${BOSS_PRONOUNS.join(', ')}`); }
  if ('stillWatching' in input) { if (STILL_WATCHING.includes(input.stillWatching as StillWatching)) patch.stillWatching = input.stillWatching as StillWatching; else errors.push('stillWatching: 5, 10, 15, 30 or "off"'); }
  if ('caps' in input) {
    const c = input.caps;
    if (!isObj(c)) errors.push('caps: an object');
    else {
      only(c, ['narratorUsd', 'voiceCredits'], 'caps.');
      const out: NonNullable<SettingsPatch['caps']> = {};
      if ('narratorUsd' in c) { if (num(c.narratorUsd, 0, CAP_LIMITS.narratorUsd)) out.narratorUsd = c.narratorUsd as number; else errors.push(`caps.narratorUsd: dollars from 0 to ${CAP_LIMITS.narratorUsd}`); }
      if ('voiceCredits' in c) { if (num(c.voiceCredits, 0, CAP_LIMITS.voiceCredits) && Number.isInteger(c.voiceCredits)) out.voiceCredits = c.voiceCredits as number; else errors.push(`caps.voiceCredits: a whole number from 0 to ${CAP_LIMITS.voiceCredits}`); }
      patch.caps = out;
    }
  }
  for (const field of ['hiddenFolders', 'allow'] as const) {
    if (!(field in input)) continue;
    const a = input[field];
    if (!Array.isArray(a) || a.length > 50) { errors.push(`${field}: a list of at most 50 folders`); continue; }
    const out: string[] = [];
    for (const f of a) { const n = normaliseFolder(f, home); if (n) { if (!out.includes(n)) out.push(n); } else errors.push(`${field}: ${JSON.stringify(String(f).slice(0, 80))} is not an absolute folder path (and not /)`); }
    patch[field] = out;
  }
  if ('blinking' in input) { if (typeof input.blinking === 'boolean') patch.blinking = input.blinking; else errors.push('blinking: true or false'); }
  if ('speech' in input) { if (SPEECH_SOURCES.includes(input.speech as SpeechSource)) patch.speech = input.speech as SpeechSource; else errors.push(`speech: one of ${SPEECH_SOURCES.join(', ')}`); }
  else if ('improv' in input) { if (typeof input.improv === 'boolean') patch.speech = input.improv ? 'mostly-repertoire' : 'repertoire'; else errors.push('improv: true or false'); }
  if ('improvModel' in input) {
    // any well-formed id is kept (an account's list is only known once read); one this server doesn't know of speaks as the default
    const v = input.improvModel;
    if (v == null || v === '') patch.improvModel = '';
    else if (typeof v === 'string' && IMPROV_MODEL.test(v.trim())) patch.improvModel = v.trim();
    else errors.push('improvModel: a model id (letters, digits, _ . : -), or empty for the default');
  }
  if ('swearing' in input) { if (input.swearing === 'on' || input.swearing === 'bleep' || input.swearing === 'off') patch.swearing = input.swearing; else errors.push('swearing: on, bleep or off'); }
  if ('gross' in input) { if (typeof input.gross === 'boolean') patch.gross = input.gross; else errors.push('gross: true or false'); }
  if ('customVoices' in input) {
    // the whole list (the routes that add one check it with ElevenLabs first)
    const a = input.customVoices, out: CustomVoice[] = [];
    if (!Array.isArray(a) || a.length > MAX_CUSTOM_VOICES) errors.push(`customVoices: a list of at most ${MAX_CUSTOM_VOICES}`);
    else for (const v of a) {
      if (isObj(v) && typeof v.id === 'string' && VOICE_ID.test(v.id) && typeof v.name === 'string' && v.name.trim() && v.name.length <= 100) { if (!out.some(x => x.id === v.id)) out.push({ id: v.id, name: v.name.trim(), ...(typeof v.category === 'string' && v.category ? { category: v.category.slice(0, 30) } : {}) }); }
      else errors.push('customVoices: each {id (letters and digits), name}');
    }
    patch.customVoices = out;
  }
  if ('volumes' in input) {
    const v = input.volumes;
    if (!isObj(v)) errors.push('volumes: an object');
    else {
      only(v, Object.keys(DEFAULT_SETTINGS.volumes), 'volumes.');
      const out: NonNullable<SettingsPatch['volumes']> = {};
      for (const k of Object.keys(DEFAULT_SETTINGS.volumes) as Array<keyof Settings['volumes']>) if (k in v) { if (num(v[k], 0, 1)) out[k] = v[k] as number; else errors.push(`volumes.${k}: from 0 to 1`); }
      patch.volumes = out;
    }
  }
  return { patch, errors };
}

/** base + a checked change (a new object; base is left alone). */
export function applyPatch(base: Settings, p: SettingsPatch): Settings {
  const s: Settings = structuredClone(base);
  if (p.narrator) {
    if ('provider' in p.narrator) s.narrator.provider = p.narrator.provider ?? null;
    for (const [k, v] of Object.entries(p.narrator.models || {}) as Array<[NarratorChoice, string | null]>) { if (v == null) delete s.narrator.models[k]; else s.narrator.models[k] = v; }
  }
  if (p.voice) {
    if (p.voice.on !== undefined) s.voice.on = p.voice.on;
    for (const [k, v] of Object.entries(p.voice.byPersona || {})) { if (v == null) delete s.voice.byPersona[k]; else s.voice.byPersona[k] = v; }
  }
  if (p.boss) s.boss = p.boss;
  if (p.stillWatching !== undefined) s.stillWatching = p.stillWatching;
  if (p.caps) Object.assign(s.caps, p.caps);
  if (p.hiddenFolders) s.hiddenFolders = [...p.hiddenFolders];
  if (p.allow) s.allow = [...p.allow];
  if (p.blinking !== undefined) s.blinking = p.blinking;
  if (p.speech !== undefined) s.speech = p.speech;
  if (p.improvModel !== undefined) s.improvModel = p.improvModel ?? '';
  if (p.swearing !== undefined) s.swearing = p.swearing;
  if (p.gross !== undefined) s.gross = p.gross;
  if (p.volumes) Object.assign(s.volumes, p.volumes);
  if (p.customVoices) s.customVoices = p.customVoices.map(v => ({ ...v }));
  return s;
}

/** The fields a change touches, as dotted paths ("caps.narratorUsd", "narrator.models.openrouter", "hiddenFolders"). */
export function touched(p: SettingsPatch): string[] {
  const out: string[] = [];
  for (const [k, v] of Object.entries(p)) {
    if (k === 'allow' || k === 'hiddenFolders' || !isObj(v)) { out.push(k); continue; }
    for (const [k2, v2] of Object.entries(v)) {
      if ((k === 'narrator' && k2 === 'models') || (k === 'voice' && k2 === 'byPersona')) for (const k3 of Object.keys(v2 as object)) out.push(`${k}.${k2}.${k3}`);
      else out.push(`${k}.${k2}`);
    }
  }
  return out;
}

/** The settings the environment sets (only those it sets), and what it got wrong. */
export function settingsFromEnv(env: NodeJS.ProcessEnv, home = homedir()): { patch: SettingsPatch; errors: string[] } {
  const raw: Record<string, any> = {};
  const set = (v: string | undefined) => v != null && v.trim() !== '';
  if (set(env.POV_HIDE)) raw.hiddenFolders = env.POV_HIDE!.split(',').map(s => s.trim()).filter(Boolean);
  if (set(env.POV_BOSS)) raw.boss = env.POV_BOSS!.trim();
  if (set(env.POV_NARRATOR)) raw.narrator = { provider: env.POV_NARRATOR!.trim() };
  for (const c of NARRATOR_ORDER) { const m = env[`POV_MODEL_${c.toUpperCase()}`]; if (set(m)) { raw.narrator ??= {}; (raw.narrator.models ??= {})[c] = m!.trim(); } }
  if (set(env.POV_CAP_USD)) (raw.caps ??= {}).narratorUsd = Number(env.POV_CAP_USD);
  if (set(env.POV_CAP_CREDITS)) (raw.caps ??= {}).voiceCredits = Number(env.POV_CAP_CREDITS);
  if (set(env.POV_SPEECH)) raw.speech = env.POV_SPEECH!.trim();
  if (set(env.POV_IMPROV_MODEL)) raw.improvModel = env.POV_IMPROV_MODEL!.trim();
  if (set(env.POV_SWEARING)) raw.swearing = env.POV_SWEARING!.trim().toLowerCase();
  if (set(env.POV_GROSS)) raw.gross = /^(1|true|on|yes)$/i.test(env.POV_GROSS!.trim());
  const r = checkPatch(raw, { home });
  return { patch: r.patch, errors: r.errors.map(e => `environment: ${e}`) };
}

/** Thrown by update(): 400 for a bad value, 409 for a field the environment sets. */
export class SettingsError extends Error { status: number; errors: string[]; constructor(status: number, errors: string[]) { super(errors.join('; ')); this.status = status; this.errors = errors; } }

export interface SettingsStore {
  path: string;
  /** In force: the defaults, the file, then the environment. */
  get(): Settings;
  /** Fields the environment sets. */
  overridden: string[];
  /** Checks, saves (0600, atomic) and returns the settings in force. Throws SettingsError. */
  update(patch: unknown): Settings;
}

export function openSettings({ dir, overrides = {}, log = () => {} }: { dir: string; overrides?: SettingsPatch; log?: (m: string) => void }): SettingsStore {
  const path = join(dir, 'settings.json');
  const overridden = touched(overrides);
  let cache: { text: string | null; settings: Settings } | null = null;
  // the file layer, re-read when the file changes (it may be edited by hand while the server runs)
  const fileLayer = (): Settings => {
    let text: string | null = null;
    try { text = readPrivate(path, log); } catch (e) { log(`settings.json unreadable (${(e as NodeJS.ErrnoException).code || (e as Error).message}): defaults used`); }
    if (cache && cache.text === text) return cache.settings;
    let settings = DEFAULT_SETTINGS;
    if (text != null) {
      try {
        const { patch, errors } = checkPatch(JSON.parse(text));
        if (errors.length) log(`settings.json: ignored ${errors.join('; ')}`);
        settings = applyPatch(DEFAULT_SETTINGS, patch);
      } catch { log('settings.json is not JSON: defaults used'); }
    }
    cache = { text, settings };
    return settings;
  };
  const clash = (p: string) => overridden.some(e => p === e || p.startsWith(e + '.') || e.startsWith(p + '.'));
  return {
    path, overridden,
    get: () => applyPatch(fileLayer(), overrides),
    update(input) {
      const { patch, errors } = checkPatch(input);
      if (errors.length) throw new SettingsError(400, errors);
      const locked = touched(patch).filter(clash);
      if (locked.length) throw new SettingsError(409, locked.map(p => `${p}: set by the environment`));
      writePrivate(path, JSON.stringify(applyPatch(fileLayer(), patch), null, 2) + '\n');
      return applyPatch(fileLayer(), overrides);
    },
  };
}

// ---------------------------------------------------------------- keys, as the API names them
/** "openrouter" or "OPENROUTER_API_KEY" → the id, or null. */
export function keyId(name: string): KeyId | null {
  if (name in KEY_IDS) return name as KeyId;
  const hit = (Object.entries(KEY_IDS) as Array<[KeyId, KeyName]>).find(([, n]) => n === name);
  return hit ? hit[0] : null;
}
/** A key, masked, with its last check (when one is kept: see server.ts). */
export function keyHint(keys: KeyStore, id: KeyId, checks?: (id: KeyId) => KeyCheck | null): KeyHint {
  const v = keys.get(KEY_IDS[id]);
  return { set: !!v, hint: v ? hint(v) : null, source: keys.source(KEY_IDS[id]), ...(checks ? { check: v ? checks(id) : null } : {}) };
}

/** GET /api/settings: settings, which fields the environment holds, masked keys, and the choices. */
export function settingsResponse(s: Settings, overridden: string[], keys: KeyStore, narratorCfg: NarratorConfig, active: { provider: NarratorChoice; model: string } | null, checks?: (id: KeyId) => KeyCheck | null): SettingsResponse {
  const getKey = (n: KeyName) => keys.get(n);
  const label: Record<NarratorChoice, string> = { openrouter: 'OpenRouter', anthropic: 'Anthropic', ...Object.fromEntries(Object.entries(COMPAT_PRESETS).map(([k, p]) => [k, p.label])) } as Record<NarratorChoice, string>;
  return {
    settings: s,
    overridden,
    keys: Object.fromEntries((Object.keys(KEY_IDS) as KeyId[]).map(id => [id, keyHint(keys, id, checks)])) as Record<KeyId, KeyHint>,
    narrator: active,
    options: {
      providers: NARRATOR_ORDER.map(id => ({ id, label: label[id], key: id, defaultModel: DEFAULT_MODELS[id], missing: missing(id, narratorCfg, getKey), ...(narratorCfg.refused?.(id) ? { refused: true } : {}) })),
      voices: Object.entries(VOICES).map(([id, v]) => ({ id, label: v.label, eleven: v.id, ...(v.gender ? { gender: v.gender } : {}), ...(v.library ? { library: true } : {}) })),
      personas: personaIds().map(id => ({ id, voice: personaMeta(id).voice ?? null })),
      pronouns: BOSS_PRONOUNS,
      stillWatching: STILL_WATCHING,
      keyInfo: KEY_INFO,
    },
  };
}
