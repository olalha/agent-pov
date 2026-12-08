// The first-run checklist: GET /api/setup, data only. Every unmet item says what to do
// next; keys are masked, the token is named by its file, paths under home read "~/…".
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { setupChecklist, tildify, requiredNode, type SetupInput } from '../src/server/setup.ts';
import type { SetupResponse } from '../src/types/api.ts';
import type { KeyHint } from '../src/types/settings.ts';
import { tmp, startServer } from './helpers.ts';

const none: KeyHint = { set: false, hint: null, source: null };
const keys = (over: Record<string, KeyHint> = {}) => ({ openrouter: none, anthropic: none, openai: none, tensorix: none, scaleway: none, custom: none, elevenlabs: none, ...over }) as SetupInput['keys'];
const base = (over: Partial<SetupInput> = {}): SetupInput => ({
  harnesses: { claude: { available: false }, codex: { available: false }, opencode: { available: false } },
  folders: { claude: '/home/dev/.claude/projects', codex: '/home/dev/.codex/sessions', opencode: null },
  nodeVersion: '22.1.0', required: 24, token: { path: '/home/dev/.config/agent-pov/token', hint: '…a1b2' }, keys: keys(), narrator: null, voiceOn: true,
  hookProjects: [], host: '127.0.0.1', loopback: true, port: 4310, hiddenFolders: [], home: '/home/dev', ...over,
});
const item = (r: SetupResponse, id: string) => r.items.find(i => i.id === id)!;

test('checklist: nothing found → not ready, and every unmet item says what to do next', () => {
  const r = setupChecklist(base());
  assert.equal(r.ready, false); assert.equal(r.mode, 'free');
  assert.equal(item(r, 'harness.claude').state, 'missing');
  assert.match(item(r, 'harness.claude').next!, /start Claude Code once|CLAUDE_PROJECTS/i);
  assert.equal(item(r, 'harness.claude').detail, 'Not found at ~/.claude/projects');
  assert.match(item(r, 'harness.opencode').detail, /OPENCODE_DATA=off/);
  assert.equal(item(r, 'node').state, 'missing'); assert.match(item(r, 'node').next!, /Node 24 or newer/);
  assert.equal(item(r, 'keys').state, 'info'); assert.match(item(r, 'keys').next!, /model key/);
  assert.match(item(r, 'keys').detail, /^No key: the dev says prepared lines/, 'no key: prepared lines, never "comes later"');
  assert.match(item(r, 'hooks').next!, /into that project's settings \(the snippet says which file\)/);
  assert.equal(item(r, 'token').data!.path, '~/.config/agent-pov/token');
  for (const i of r.items) if (i.state === 'missing' || i.state === 'warn') assert.ok(i.next, `${i.id} says what to do`);
  assert.equal('sessions' in r, false, 'no count when the caller does not know it');
  assert.equal(setupChecklist(base({ sessions: 4 })).sessions, 4, 'the count of listed sessions, for the status line');
});

test('checklist: a key refused when last checked says so with the step that mends it; with no narrator left it is needed', () => {
  const ok = base({ harnesses: { claude: { available: true }, codex: { available: false }, opencode: { available: false } }, nodeVersion: '24.3.0' });
  const refused = (status: number) => ({ set: true, hint: '…9f9f', source: 'file' as const, check: { ok: false, refused: true, status, at: 1 } });
  const alone = setupChecklist({ ...ok, keys: keys({ openrouter: refused(401) }), narrator: null });
  assert.equal(alone.mode, 'free'); assert.equal(item(alone, 'keys').state, 'missing');
  assert.match(item(alone, 'keys').detail, /^The OpenRouter key was refused when last checked\. No key: the dev says prepared lines/);
  assert.match(item(alone, 'keys').next!, /Replace the OpenRouter key in Settings → Narrator & voice \(check you copied all of it\)/);
  const broke = setupChecklist({ ...ok, keys: keys({ openrouter: refused(402) }), narrator: null });
  assert.match(item(broke, 'keys').detail, /OpenRouter key has no credit left/);
  const behind = setupChecklist({ ...ok, keys: keys({ openrouter: refused(403), anthropic: { set: true, hint: '…a1a1', source: 'file', check: { ok: true, refused: false, at: 1 } } }), narrator: { provider: 'anthropic', model: 'm' } });
  assert.equal(item(behind, 'keys').state, 'warn', 'another key narrates'); assert.match(item(behind, 'keys').detail, /passed over/);
  const voice = setupChecklist({ ...ok, keys: keys({ openrouter: { set: true, hint: '…9f9f', source: 'file' }, elevenlabs: refused(401) }), narrator: { provider: 'openrouter', model: 'm' }, speech: 'improv' });
  assert.equal(voice.mode, 'repertoire', 'a refused ElevenLabs key: no Improv'); assert.equal(item(voice, 'keys').state, 'warn');
  assert.match(item(voice, 'keys').detail, /ElevenLabs key was refused when last checked: no new lines \(Improv\); the prepared lines are still spoken/);
  assert.equal((item(voice, 'keys').data!.keys as Array<{ id: string; refused: boolean }>).find(x => x.id === 'elevenlabs')!.refused, true);
});

test('checklist: a harness, Node 24, keys → ready; the mode follows the keys; off loopback warns', () => {
  const ok = base({ harnesses: { claude: { available: true }, codex: { available: false }, opencode: { available: false } }, nodeVersion: '24.3.0' });
  const r = setupChecklist(ok);
  assert.equal(r.ready, true);
  assert.equal(item(r, 'harness.codex').state, 'info', 'another harness missing is optional once one is found');
  assert.equal(item(r, 'harness.claude').detail, 'Sessions from ~/.claude/projects');
  const written = setupChecklist({ ...ok, keys: keys({ openrouter: { set: true, hint: '…9f9f', source: 'file' } }), narrator: { provider: 'openrouter', model: 'm/x' } });
  assert.equal(written.mode, 'repertoire'); assert.match(item(written, 'keys').next!, /ElevenLabs.*Improv/);
  assert.match(item(written, 'keys').detail, /prepared line for each moment, spoken/, 'a model key alone: the prepared lines are spoken');
  assert.doesNotMatch(item(written, 'keys').detail, /subtitles/);
  const keyList = item(written, 'keys').data!.keys as Array<{ id: string; set: boolean; hint: string | null; unlocks: string }>;
  assert.deepEqual(keyList.find(k => k.id === 'openrouter'), { id: 'openrouter', label: 'OpenRouter', set: true, hint: '…9f9f', source: 'file', unlocks: keyList.find(k => k.id === 'openrouter')!.unlocks, getAt: 'https://openrouter.ai/keys', refused: false });
  const both = { ...ok, keys: keys({ openrouter: { set: true, hint: '…9f9f', source: 'file' }, elevenlabs: { set: true, hint: '…e1e1', source: 'env' } }), narrator: { provider: 'openrouter' as const, model: 'm/x' } };
  const prepared = setupChecklist(both);
  assert.equal(prepared.mode, 'repertoire', 'ElevenLabs set, Repertoire only chosen'); assert.equal(item(prepared, 'keys').next, null);
  const full = setupChecklist({ ...both, speech: 'mostly-repertoire' });
  assert.equal(full.mode, 'improv'); assert.equal(item(full, 'keys').next, null); assert.match(item(full, 'keys').detail, /^Improv: /);
  const quiet = setupChecklist({ ...both, speech: 'improv', voiceOn: false });
  assert.equal(quiet.mode, 'repertoire', 'the voice off in Settings'); assert.match(item(quiet, 'keys').next!, /voice is off/); assert.match(item(quiet, 'keys').detail, /subtitles only/);
  const open = setupChecklist({ ...ok, host: '0.0.0.0', loopback: false });
  assert.equal(item(open, 'bind').state, 'warn');
  assert.match(item(open, 'bind').next!, /your own authentication/); assert.match(item(open, 'bind').next!, /token alone is not enough/);
  // a deployment that declares the proxy in front (POV_BEHIND_PROXY): a calm line, no warning
  const proxied = setupChecklist({ ...ok, host: '0.0.0.0', loopback: false, behindProxy: true });
  assert.equal(item(proxied, 'bind').state, 'ok'); assert.equal(item(proxied, 'bind').next, null);
  assert.match(item(proxied, 'bind').detail, /^Behind your proxy/);
  assert.equal(item(setupChecklist({ ...ok, behindProxy: true }), 'bind').detail, '127.0.0.1:4310: this machine only.', 'on this machine the flag changes nothing');
  const boxed = item(setupChecklist({ ...ok, host: '0.0.0.0', loopback: false, inContainer: true }), 'bind');
  assert.equal(boxed.state, 'ok', 'in the container image the wide bind is the container\'s own: compose publishes on 127.0.0.1');
  assert.match(boxed.detail, /compose\.yml publishes the port on 127\.0\.0\.1 only/);
  assert.equal(tildify('/home/dev/a', '/home/dev'), '~/a'); assert.equal(tildify('/srv/a', '/home/dev'), '/srv/a');
  assert.equal(requiredNode(), 24, 'from package.json');
});

test('API: GET /api/setup behind the token; masked keys, no token, hooks per project once one posts', async (t) => {
  const root = tmp();
  mkdirSync(join(root, 'claude'), { recursive: true });
  const KEY = 'sk-test-setup-0000-not-real-1234';
  const s = await startServer(root, { CLAUDE_PROJECTS: join(root, 'claude'), POV_HIDE: '/srv/private' }, { env: { OPENROUTER_API_KEY: KEY } });
  t.after(() => s.close());
  assert.equal((await fetch(`${s.base}/api/setup`)).status, 401);
  const get = async () => (await (await s.api('/api/setup')).json()) as SetupResponse;
  const r = await get();
  assert.equal(r.ready, true); assert.equal(r.mode, 'repertoire');
  assert.equal(item(r, 'harness.claude').state, 'ok');
  assert.equal(item(r, 'bind').state, 'ok');
  assert.match(item(r, 'listing').detail, /1 hidden folder/);
  const text = JSON.stringify(r);
  assert.ok(!text.includes(KEY) && !text.includes(s.pov.token.value), 'no key, no token');
  assert.equal(item(r, 'token').data!.hint, `…${s.pov.token.value.slice(-4)}`);
  assert.equal(item(r, 'hooks').state, 'info');
  assert.equal((await s.api('/api/hook', { method: 'POST', body: { hook_event_name: 'Stop', session_id: 'abc-1', cwd: '/srv/app' } })).status, 204);
  const h = item(await get(), 'hooks');
  assert.equal(h.state, 'ok'); assert.deepEqual((h.data!.projects as Array<{ project: string }>).map(p => p.project), ['/srv/app']);
  assert.equal((await s.api('/api/setup', { method: 'POST', body: {} })).status, 405);
});
