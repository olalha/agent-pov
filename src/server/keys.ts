// The key store: API keys on the server only, in <config>/keys.json (mode 0600, the folder 0700),
// written atomically (a temp file, fsync, rename). Environment variables override the file (Docker).
// Keys never go to the browser, the repository, a log or the session store: callers get masked forms,
// and the redactor gets every value so none can leave the process inside other text.
import { join } from 'node:path';
import { homedir } from 'node:os';
import { readPrivate, writePrivate } from './fsutil.ts';
import type { KeyId } from '../types/settings.ts';

export const KEY_NAMES = [
  'OPENROUTER_API_KEY',
  'ANTHROPIC_API_KEY',
  'OPENAI_API_KEY',
  'TENSORIX_API_KEY',
  'SCALEWAY_API_KEY',
  'CUSTOM_LLM_API_KEY',
  'ELEVENLABS_API_KEY',
] as const;
export type KeyName = typeof KEY_NAMES[number];
/** The keys as the API names them (/api/keys/<id>). */
export const KEY_IDS: Record<KeyId, KeyName> = {
  openrouter: 'OPENROUTER_API_KEY', anthropic: 'ANTHROPIC_API_KEY', openai: 'OPENAI_API_KEY', tensorix: 'TENSORIX_API_KEY',
  scaleway: 'SCALEWAY_API_KEY', custom: 'CUSTOM_LLM_API_KEY', elevenlabs: 'ELEVENLABS_API_KEY',
};
export const isKeyName = (n: unknown): n is KeyName => typeof n === 'string' && (KEY_NAMES as readonly string[]).includes(n);

export const defaultConfigDir = (env: NodeJS.ProcessEnv = process.env): string => env.POV_CONFIG_DIR || join(homedir(), '.config', 'agent-pov');

/** "sk-or-v1-abcd…wxyz" → "sk-…wxyz": enough to recognise a key, never enough to use it. */
export const mask = (v: string): string => (v.length <= 8 ? '…' : `${v.slice(0, 3)}…${v.slice(-4)}`);
/** Settings shows only the last four characters ("…a1b2"), and nothing of a short key. */
export const hint = (v: string): string => (v.length >= 12 ? `…${v.slice(-4)}` : '…');

export interface KeyInfo { name: KeyName; set: boolean; source: 'env' | 'file' | null; masked: string | null }

export interface KeyStore {
  path: string;
  get(name: KeyName): string | null;
  source(name: KeyName): 'env' | 'file' | null;
  set(name: KeyName, value: string): void;
  remove(name: KeyName): void;
  /** For Settings: which keys are set, where from, masked. */
  list(): KeyInfo[];
  /** Every key value (for the redactor). */
  values(): string[];
}

/** A key as pasted: trimmed, one line, printable, 8–512 characters. */
export function validKey(v: unknown): v is string {
  return typeof v === 'string' && v.trim() === v && v.length >= 8 && v.length <= 512 && /^[\x21-\x7e]+$/.test(v);
}

export function openKeyStore({ dir = defaultConfigDir(), env = process.env, log = () => {} }: { dir?: string; env?: NodeJS.ProcessEnv; log?: (m: string) => void } = {}): KeyStore {
  const path = join(dir, 'keys.json');
  const read = (): Partial<Record<KeyName, string>> => {
    try {
      // a key file anyone else can read is fixed before it is used
      const text = readPrivate(path, log);
      if (text == null) return {};
      const j = JSON.parse(text);
      const out: Partial<Record<KeyName, string>> = {};
      for (const n of KEY_NAMES) if (validKey(j?.[n])) out[n] = j[n];
      return out;
    } catch (e) { log(`keys.json unreadable (${(e as NodeJS.ErrnoException).code || 'invalid JSON'}): ignored`); return {}; }
  };
  const write = (keys: Partial<Record<KeyName, string>>) => writePrivate(path, JSON.stringify(keys, null, 1) + '\n');
  const fromEnv = (n: KeyName) => { const v = env[n]?.trim(); return v ? v : null; };
  const store: KeyStore = {
    path,
    get(n) { return fromEnv(n) ?? read()[n] ?? null; },
    source(n) { return fromEnv(n) ? 'env' : read()[n] ? 'file' : null; },
    set(n, value) {
      if (!isKeyName(n)) throw new Error('unknown key name');
      if (!validKey(value)) throw new Error('not a valid key (one line, 8–512 printable characters)');
      write({ ...read(), [n]: value });
    },
    remove(n) { const k = read(); if (n in k) { delete k[n]; write(k); } },
    list() { return KEY_NAMES.map(name => { const v = store.get(name); return { name, set: !!v, source: store.source(name), masked: v ? mask(v) : null }; }); },
    values() { const f = read(); return [...new Set(KEY_NAMES.flatMap(n => [fromEnv(n), f[n]]).filter((v): v is string => !!v))]; },
  };
  return store;
}
