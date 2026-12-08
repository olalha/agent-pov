// The first-run checklist, as data: GET /api/setup. The Setup page shows it on the first
// start and any time after. Each item has a state and, when it isn't met, a plain next step.
// Nothing here is secret: keys are masked, the token is named by its file, paths read "~/…".
import { readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import type { Harness } from '../types/events.ts';
import type { KeyId, KeyHint, SpeechSource } from '../types/settings.ts';
import type { NarratorChoice } from '../types/providers.ts';
import type { SetupItem, SetupResponse, SetupMode } from '../types/api.ts';

/** The Node major version package.json asks for ("engines": {"node": ">=24"}). */
export function requiredNode(): number {
  try {
    const pkg = JSON.parse(readFileSync(new URL('../../package.json', import.meta.url), 'utf8')) as { engines?: { node?: string } };
    return Number(String(pkg.engines?.node || '').match(/\d+/)?.[0]) || 24;
  } catch { return 24; }
}

/** A path under the home folder reads "~/…". */
export const tildify = (p: string, home = homedir()): string => (p === home ? '~' : p.startsWith(home + '/') ? '~' + p.slice(home.length) : p);

const HARNESS: Record<Harness, { label: string; env: string; next: string }> = {
  claude: { label: 'Claude Code', env: 'CLAUDE_PROJECTS', next: 'Start Claude Code once (it makes the folder), or set CLAUDE_PROJECTS to its projects folder.' },
  codex: { label: 'Codex', env: 'CODEX_SESSIONS', next: 'Start Codex once, or set CODEX_SESSIONS to its sessions folder.' },
  opencode: { label: 'OpenCode', env: 'OPENCODE_DATA', next: 'Run agent-pov on the same machine as OpenCode (it reads opencode.db), or set OPENCODE_DATA to its data folder.' },
};

/** What each key is for, and where to get one (null: see the provider's own site). */
export const KEY_INFO: Record<KeyId, { label: string; unlocks: string; getAt: string | null }> = {
  openrouter: { label: 'OpenRouter', unlocks: 'the narrator (many models)', getAt: 'https://openrouter.ai/keys' },
  anthropic: { label: 'Anthropic', unlocks: 'the narrator (Claude models)', getAt: 'https://console.anthropic.com/settings/keys' },
  openai: { label: 'OpenAI', unlocks: 'the narrator (OpenAI models)', getAt: 'https://platform.openai.com/api-keys' },
  tensorix: { label: 'Tensorix', unlocks: 'the narrator (EU, zero data retention)', getAt: null },
  scaleway: { label: 'Scaleway', unlocks: 'the narrator (EU)', getAt: 'https://console.scaleway.com/iam/api-keys' },
  custom: { label: 'Custom endpoint', unlocks: 'the narrator (any OpenAI-compatible endpoint)', getAt: null },
  elevenlabs: { label: 'ElevenLabs', unlocks: 'Improv, new lines voiced on the fly (with a narrator key; the prepared lines need no key). The default voices come from the Voice Library and need a paid ElevenLabs plan; on a free plan standard voices speak instead', getAt: 'https://elevenlabs.io/app/settings/api-keys' },
};

/** One sentence per mode: README and docs/keys.md say the same. */
export const MODES: Record<SetupMode, string> = {
  free: 'No key: the dev says prepared lines (the Repertoire) now and then, picked by what happens on screen. Nothing is sent anywhere.',
  repertoire: 'Repertoire: a narrator follows the session and picks the prepared line for each moment, spoken in the chosen voice. The prepared lines are free; the narrator uses your model key.',
  improv: 'Improv: the narrator also writes new lines, voiced on the fly with your ElevenLabs key (capped per session).',
};

export interface SetupInput {
  harnesses: Record<Harness, { available: boolean; note?: string | null }>;
  folders: Record<Harness, string | null>;
  nodeVersion?: string;
  required?: number;
  token: { path: string; hint: string };
  keys: Record<KeyId, KeyHint>;
  /** The narrator the keys and settings give, or null. */
  narrator: { provider: NarratorChoice; model: string } | null;
  voiceOn: boolean;
  /** Where the dev's words come from (Settings); anything past 'repertoire' is Improv. */
  speech?: SpeechSource;
  /** Project folders whose hooks posted in this run. */
  hookProjects: Array<{ cwd: string; at: number }>;
  host: string;
  loopback: boolean;
  /** The deployment declared a proxy with its own login in front (POV_BEHIND_PROXY / --behind-proxy). */
  behindProxy?: boolean;
  /** It runs in the project's container image (POV_IN_CONTAINER), whose compose.yml publishes the port on 127.0.0.1 only. */
  inContainer?: boolean;
  port: number | null;
  hiddenFolders: string[];
  /** How many sessions are listed now (hidden folders left out). */
  sessions?: number;
  home?: string;
}

export function setupChecklist(i: SetupInput): SetupResponse {
  const home = i.home ?? homedir(), items: SetupItem[] = [];
  // harnesses and their session folders
  const found = (Object.keys(HARNESS) as Harness[]).filter(h => i.harnesses[h]?.available);
  for (const h of Object.keys(HARNESS) as Harness[]) {
    const ok = !!i.harnesses[h]?.available, folder = i.folders[h];
    items.push({
      id: `harness.${h}`, label: HARNESS[h].label, state: ok ? 'ok' : found.length ? 'info' : 'missing',
      detail: ok ? `Sessions from ${tildify(folder!, home)}` : folder ? `Not found at ${tildify(folder, home)}` : `Off (${HARNESS[h].env}=off)`,
      next: ok ? null : HARNESS[h].next,
      data: { folder: folder ? tildify(folder, home) : null, found: ok },
    });
  }
  // Node
  const version = i.nodeVersion ?? process.versions.node, required = i.required ?? requiredNode();
  const nodeOk = Number(version.split('.')[0]) >= required;
  items.push({ id: 'node', label: 'Node.js', state: nodeOk ? 'ok' : 'missing', detail: `Node ${version} (needs ${required} or newer)`, next: nodeOk ? null : `Install Node ${required} or newer, then start agent-pov again.`, data: { version, required } });
  // the access token
  items.push({
    id: 'token', label: 'Access token', state: 'ok',
    detail: `In use: ${i.token.hint}, stored in ${tildify(i.token.path, home)} (readable by you only). This browser is signed in.`,
    next: null,
    data: { hint: i.token.hint, path: tildify(i.token.path, home), how: 'The token is the key to this page: anyone with the link can watch your sessions and spend your keys, so keep it to yourself. Open the link the server printed when it started (it ends in ?token=…) to sign a browser in; open the same link in another browser to sign that one in too. Settings → Access → New token (or starting the server with --new-token) makes a new one and signs every other browser out.' },
  });
  // keys and the mode they unlock: a key counts once it isn't refused (its last check said no, or no credit)
  const refused = (Object.keys(KEY_INFO) as KeyId[]).filter(id => i.keys[id]?.set && i.keys[id]?.check?.refused);
  const voice = !!i.keys.elevenlabs?.set && !refused.includes('elevenlabs') && i.voiceOn;
  const mode: SetupMode = !i.narrator ? 'free' : voice && (i.speech ?? 'repertoire') !== 'repertoire' ? 'improv' : 'repertoire';
  const keys = (Object.keys(KEY_INFO) as KeyId[]).map(id => ({ id, label: KEY_INFO[id].label, set: !!i.keys[id]?.set, hint: i.keys[id]?.hint ?? null, source: i.keys[id]?.source ?? null, unlocks: KEY_INFO[id].unlocks, getAt: KEY_INFO[id].getAt, refused: refused.includes(id) }));
  // a refused key says so first, with the step that mends it; it is "needed" when it leaves no narrator at all
  const said = refused.map(id => `The ${KEY_INFO[id].label} key ${i.keys[id]!.check!.status === 402 ? 'has no credit left' : 'was refused'} when last checked${id === 'elevenlabs' ? ': no new lines (Improv); the prepared lines are still spoken' : i.narrator ? ', so it is passed over' : ''}.`);
  const noNarrator = !i.narrator && refused.some(id => id !== 'elevenlabs');
  items.push({
    id: 'keys', label: 'Keys and mode', state: noNarrator ? 'missing' : refused.length ? 'warn' : mode === 'free' ? 'info' : 'ok',
    detail: `${said.length ? `${said.join(' ')} ` : ''}${MODES[mode]}${i.narrator ? ` Narrator: ${KEY_INFO[i.narrator.provider].label}, ${i.narrator.model}.` : ''}${i.voiceOn ? '' : ' The voice is off in Settings: the lines are subtitles only.'}`,
    next: refused.length ? `Replace the ${refused.map(id => KEY_INFO[id].label).join(' and the ')} key in Settings → Narrator & voice (check you copied all of it), or press Test there once it has credit again.`
      : !i.voiceOn ? 'The voice is off in Settings → Narrator & voice ("Speak the lines aloud"): turn it on to hear the dev.'
      : mode === 'free' ? 'Optional: add a model key in Settings (OpenRouter, Anthropic, OpenAI, Tensorix, Scaleway or a custom endpoint) for a narrator that picks the line for each moment.'
      : mode === 'repertoire' ? (i.keys.elevenlabs?.set ? null : 'Optional: add an ElevenLabs key in Settings for Improv, new lines voiced on the fly.') : null,
    data: { mode, modes: MODES, keys },
  });
  // hooks, per project (only what posted in this run is known)
  items.push({
    id: 'hooks', label: 'Hooks (optional, per project)', state: i.hookProjects.length ? 'ok' : 'info',
    detail: i.hookProjects.length ? `Hooks posted from ${i.hookProjects.length} project${i.hookProjects.length === 1 ? '' : 's'} since the server started.` : 'No hook has posted since the server started. Without hooks, running and waiting are read from the session files (close, not exact).',
    next: i.hookProjects.length ? null : "For exact running / waiting states, paste the hooks snippet agent-pov makes for that project (GET /api/hooks/snippet?cwd=<project>) into that project's settings (the snippet says which file). agent-pov never writes it for you.",
    data: { projects: i.hookProjects.map(p => ({ project: tildify(p.cwd, home), at: p.at })) },
  });
  // where it listens: this machine only; behind a declared proxy (calm); or wide open (a warning)
  if (!i.loopback && i.behindProxy) items.push({
    id: 'bind', label: 'Listening on', state: 'ok',
    detail: `Behind your proxy (${i.host}${i.port ? `:${i.port}` : ''} inside; the deployment says a proxy with its own login is in front).`,
    next: null,
    data: { host: i.host, loopback: false, behindProxy: true, warning: null },
  });
  else if (!i.loopback && i.inContainer) items.push({
    id: 'bind', label: 'Listening on', state: 'ok',
    detail: `Inside the container (${i.host}${i.port ? `:${i.port}` : ''} there); compose.yml publishes the port on 127.0.0.1 only: this machine.`,
    next: 'Publish it wider only behind your own login (a proxy with a login, a VPN or an SSH tunnel).',
    data: { host: i.host, loopback: false, behindProxy: false, warning: null },
  });
  else items.push({
    id: 'bind', label: 'Listening on', state: i.loopback ? 'ok' : 'warn',
    detail: i.loopback ? `${i.host}${i.port ? `:${i.port}` : ''}: this machine only.` : `${i.host}${i.port ? `:${i.port}` : ''}: reachable beyond this machine.`,
    next: i.loopback ? null : 'Anyone who can reach this port and has the token can watch your sessions and spend your keys. Put it behind your own authentication (a proxy with a login, a VPN or an SSH tunnel), never bare: the token alone is not enough on the open internet. Or start it without --host.',
    data: { host: i.host, loopback: i.loopback, behindProxy: false, warning: i.loopback ? null : 'Never expose it bare: keep it behind your own login.', options: ['A proxy with a login', 'A VPN', 'An SSH tunnel'] },
  });
  // what is listed
  items.push({
    id: 'listing', label: 'Sessions listed', state: 'info',
    detail: `Every local session${i.hiddenFolders.length ? `, except ${i.hiddenFolders.length} hidden folder${i.hiddenFolders.length === 1 ? '' : 's'}` : ''}. Titles are made on this machine; nothing is sent anywhere until you agree for a session.`,
    next: null,
    data: { hiddenFolders: i.hiddenFolders.map(f => tildify(f, home)) },
  });
  return { ready: found.length > 0 && nodeOk, mode, items, ...(i.sessions != null ? { sessions: i.sessions } : {}) };
}
