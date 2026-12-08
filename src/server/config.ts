// Server options from the environment. The user's settings live in settings.json (src/server/settings.ts);
// the environment variables of the same settings override them (`overrides`). Nothing here is secret:
// keys live in the key store (src/server/keys.ts).
import { DEFAULT_PERSONA, personaId } from '../shared/persona-id.ts';
import { join, isAbsolute } from 'node:path';
import { homedir } from 'node:os';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import type { Caps } from '../types/protocol.ts';
import type { SettingsPatch } from '../types/settings.ts';
import type { NarratorChoice } from './providers/narrator.ts';
import { defaultConfigDir } from './keys.ts';
import { settingsFromEnv } from './settings.ts';

export const DEFAULT_PORT = 4310;

export interface ServerConfig {
  host: string;
  port: number;
  configDir: string;
  /** Where configDir is on the machine the agents run on, when the server runs in a container (POV_HOST_CONFIG_DIR,
   *  absolute): the hooks snippet and Setup name the token file there, the path a hook on that machine can read. */
  hostConfigDir: string | null;
  dataDir: string;
  /** Settings the environment sets (hidden folders, boss, narrator and models, per-session caps): they win over settings.json. */
  overrides: SettingsPatch;
  /** Environment values that were not valid settings (ignored, and logged at start). */
  envErrors: string[];
  claudeRoot: string | null;
  codexRoot: string | null;
  opencodeData: string | null;
  /** The narrator's base URL per provider (environment only: a key is only ever sent where its user pointed it). */
  narrator: { baseUrls: Partial<Record<NarratorChoice, string>> };
  /** Chat summaries on OpenRouter use this cheaper model; other providers use the narrator's. */
  summaryModel: string | null;
  elevenLabsBaseUrl: string;
  /** The per-run totals; the per-session caps here are the defaults that settings refine. */
  caps: Caps;
  beatTimeoutMs: number;
  gapMs: number;
  summaryMs: number;
  tz: string;
  persona: string;
  /** Names of tools that relay messages into sessions; they read as "the office". */
  relayNames: string[];
  /** A relaying tool's message prefix, as a regular expression's source (POV_RELAY_PREFIX); none by default. */
  relayPrefix: string | null;
  /** Env-style files whose values are redacted, and a file of secret hashes. */
  secretFiles: string[];
  secretHashes: string | null;
  /** The deployment says a proxy with its own login is in front (POV_BEHIND_PROXY=1 or --behind-proxy): a wide bind is expected. */
  behindProxy: boolean;
  /** Running in the project's container image (POV_IN_CONTAINER=1, set by the Dockerfile): it listens on the container's
   *  own interfaces, and compose.yml publishes the port on 127.0.0.1 only. */
  inContainer: boolean;
  /** The built web client served at / (null: none). */
  webDir: string | null;
}

/** web/dist beside the server, once the client is built. */
const BUILT_CLIENT = fileURLToPath(new URL('../../web/dist/', import.meta.url));

const list = (s: string | undefined) => String(s || '').split(',').map(x => x.trim()).filter(Boolean);
const num = (s: string | undefined, d: number) => (s != null && s !== '' && Number.isFinite(Number(s)) ? Number(s) : d);
const CHOICES: NarratorChoice[] = ['openrouter', 'anthropic', 'openai', 'tensorix', 'scaleway', 'custom'];

export function configFromEnv(env: NodeJS.ProcessEnv = process.env): ServerConfig {
  const home = homedir();
  const baseUrls: Partial<Record<NarratorChoice, string>> = {};
  for (const c of CHOICES) { const u = env[`POV_BASE_URL_${c.toUpperCase()}`]; if (u) baseUrls[c] = u; }
  const configDir = defaultConfigDir(env);
  const fromEnv = settingsFromEnv(env, home);
  return {
    host: env.HOST || '127.0.0.1',
    port: num(env.PORT, DEFAULT_PORT),
    configDir,
    hostConfigDir: env.POV_HOST_CONFIG_DIR && isAbsolute(env.POV_HOST_CONFIG_DIR) ? env.POV_HOST_CONFIG_DIR : null,
    dataDir: env.POV_DATA || join(home, '.local', 'share', 'agent-pov'),
    overrides: fromEnv.patch,
    envErrors: fromEnv.errors,
    claudeRoot: env.CLAUDE_PROJECTS === 'off' ? null : env.CLAUDE_PROJECTS || join(home, '.claude', 'projects'),
    codexRoot: env.CODEX_SESSIONS === 'off' ? null : env.CODEX_SESSIONS || join(home, '.codex', 'sessions'),
    opencodeData: env.OPENCODE_DATA === 'off' ? null : env.OPENCODE_DATA || join(home, '.local', 'share', 'opencode'),
    narrator: { baseUrls },
    summaryModel: env.POV_SUMMARY_MODEL || 'z-ai/glm-5.3-flash',
    elevenLabsBaseUrl: env.POV_BASE_URL_ELEVENLABS || 'https://api.elevenlabs.io',
    caps: {
      narratorUsd: num(env.POV_CAP_USD, 0.25),
      narratorUsdTotal: num(env.POV_CAP_USD_TOTAL, 3),
      voiceCredits: num(env.POV_CAP_CREDITS, 1000),
      voiceCreditsTotal: num(env.POV_CAP_CREDITS_TOTAL, 3000),
    },
    beatTimeoutMs: num(env.POV_BEAT_TIMEOUT_MS, 60000),
    gapMs: num(env.POV_GAP_MS, 1200),
    summaryMs: num(env.POV_SUMMARY_MS, 1500),
    tz: env.POV_TZ || Intl.DateTimeFormat().resolvedOptions().timeZone,
    persona: personaId(env.POV_PERSONA || DEFAULT_PERSONA),
    relayNames: list(env.POV_RELAY_NAMES),
    relayPrefix: env.POV_RELAY_PREFIX || null,
    secretFiles: list(env.POV_SECRET_FILES),
    secretHashes: env.POV_SECRET_HASHES || null,
    behindProxy: /^(1|true|yes)$/i.test(env.POV_BEHIND_PROXY || ''),
    inContainer: /^(1|true|yes)$/i.test(env.POV_IN_CONTAINER || ''),
    webDir: env.POV_WEB === 'off' ? null : env.POV_WEB || (existsSync(BUILT_CLIENT) ? BUILT_CLIENT : null),
  };
}

export const isLoopback = (host: string): boolean => host === '127.0.0.1' || host === '::1' || host === 'localhost';

/**
 * Where to listen. Only this machine by default; anything else needs `--host <address>` on the
 * command line (not just HOST in the environment) and prints a warning.
 */
export function bindFrom(envHost: string, argv: string[]): { host: string; error?: string; warning?: string } {
  const i = argv.indexOf('--host');
  const flag = i >= 0 ? argv[i + 1] : undefined;
  if (i >= 0 && (!flag || flag.startsWith('-'))) return { host: envHost, error: '--host needs an address, e.g. --host 0.0.0.0' };
  const host = flag || envHost;
  if (isLoopback(host)) return { host };
  if (!flag) return { host, error: `Not listening on ${host}: binding beyond this machine needs --host ${host} on the command line.` };
  return { host, warning: `WARNING: listening on ${host}, not only on this machine. Anyone who can reach this port and has the token can watch your sessions and spend your keys. Prefer 127.0.0.1 behind an SSH tunnel or a proxy.` };
}

/** The link to print: the token as a query, on an address a browser on this machine can open. */
export function accessUrl(host: string, port: number, token: string): string {
  const h = host === '0.0.0.0' || host === '::' ? '127.0.0.1' : host.includes(':') ? `[${host}]` : host;
  return `http://${h}:${port}/?token=${token}`;
}
