// Settings and keys: settings.json checked field by field (0600, atomic), the environment
// wins, keys masked and never returned, a key test makes one tiny call (to a local stub), and a follow
// reads the boss pronoun, the caps and the model when it starts.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { statSync, readFileSync, writeFileSync, mkdirSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { checkPatch, applyPatch, touched, settingsFromEnv, openSettings, normaliseFolder, DEFAULT_SETTINGS, SettingsError, keyId } from '../src/server/settings.ts';
import type { SettingsResponse } from '../src/types/settings.ts';
import type { SetupResponse } from '../src/types/api.ts';
import { startStub, chatReply } from './stub.ts';
import { tmp, startServer, fixtureText, feeder, sseViewer, sleep, heartbeat, until, quiet } from './helpers.ts';

const FAKE_KEY = 'kiwi-banana-mango-pear-7a1b2'; // gitleaks:allow (a made-up key)

test('checkPatch: each field checked, unknown fields refused; applyPatch merges; touched names the paths', () => {
  const ok = checkPatch({ narrator: { provider: 'anthropic', models: { anthropic: 'claude-haiku-5-5', openrouter: null } }, voice: { on: false, byPersona: { happy: 'juniper', grumpy: null } }, boss: 'they', stillWatching: 'off', caps: { narratorUsd: 0.5, voiceCredits: 2000 }, hiddenFolders: ['/home/dev/code/', '~/scratch', '/home/dev/code'], allow: ['~/x'], blinking: true, volumes: { music: 0.2 } }, { home: '/home/dev' });
  assert.deepEqual(ok.errors, []);
  assert.deepEqual(ok.patch.hiddenFolders, ['/home/dev/code', '/home/dev/scratch'], 'absolute, ~ expanded, no trailing slash, no repeats');
  assert.deepEqual(ok.patch.allow, ['/home/dev/x'], 'an older settings file\'s allow-list still parses');
  const s = applyPatch(DEFAULT_SETTINGS, ok.patch);
  assert.equal(s.narrator.provider, 'anthropic'); assert.deepEqual(s.narrator.models, { anthropic: 'claude-haiku-5-5' });
  assert.deepEqual(s.voice, { on: false, byPersona: { happy: 'juniper' } }, 'null clears a voice');
  assert.deepEqual(s.volumes, { voice: 1, effects: 0.9, ambience: 0.8, music: 0.2 }, 'volumes merge');
  assert.equal(DEFAULT_SETTINGS.boss, 'the boss', 'defaults untouched'); assert.equal(DEFAULT_SETTINGS.stillWatching, 10);
  assert.equal(DEFAULT_SETTINGS.swearing, 'off', 'swearing is off until a viewer turns it on');
  assert.deepEqual(touched(ok.patch).sort(), ['allow', 'blinking', 'hiddenFolders', 'boss', 'caps.narratorUsd', 'caps.voiceCredits', 'narrator.models.anthropic', 'narrator.models.openrouter', 'narrator.provider', 'stillWatching', 'voice.byPersona.grumpy', 'voice.byPersona.happy', 'voice.on', 'volumes.music'].sort());
  const bad = checkPatch({ boss: 'Sir', stillWatching: 7, caps: { narratorUsd: 2500, voiceCredits: 1.5 }, hiddenFolders: ['relative/path', '/'], narrator: { provider: 'acme', models: { acme: 'x', openai: 'bad model name' } }, voice: { byPersona: { nobody: 'eric', happy: 'someone' } }, volumes: { music: 2 }, theme: 'dark' });
  for (const field of ['boss', 'stillWatching', 'caps.narratorUsd', 'caps.voiceCredits', 'hiddenFolders: "relative/path"', 'hiddenFolders: "/"', 'narrator.provider', 'narrator.models.acme', 'narrator.models.openai', 'voice.byPersona.nobody', 'voice.byPersona.happy', 'volumes.music', 'theme']) assert.ok(bad.errors.some(e => e.startsWith(field)), field);
  assert.deepEqual(checkPatch('nope').errors, ['settings: an object']);
  assert.equal(normaliseFolder('/a/b/../c/'), '/a/c');
  assert.equal(keyId('openrouter'), 'openrouter'); assert.equal(keyId('ELEVENLABS_API_KEY'), 'elevenlabs'); assert.equal(keyId('nope'), null);
});

test('the store: settings.json 0600 and atomic; the environment wins and its fields are locked; a hand-broken file falls back', () => {
  const dir = join(tmp(), 'cfg');
  const env = settingsFromEnv({ POV_HIDE: '/srv/code, ~/x', POV_BOSS: 'she', POV_CAP_USD: '1', POV_MODEL_OPENROUTER: 'm/one', POV_NARRATOR: 'nope' }, '/home/dev');
  assert.deepEqual(env.patch, { hiddenFolders: ['/srv/code', '/home/dev/x'], boss: 'she', caps: { narratorUsd: 1 }, narrator: { models: { openrouter: 'm/one' } } });
  assert.equal(env.errors.length, 1); assert.match(env.errors[0]!, /^environment: narrator\.provider/);
  const logs: string[] = [];
  const st = openSettings({ dir, overrides: env.patch, log: (m) => logs.push(m) });
  assert.deepEqual(st.get().hiddenFolders, ['/srv/code', '/home/dev/x']);
  assert.equal(st.get().stillWatching, 10);
  const after = st.update({ stillWatching: 5, caps: { voiceCredits: 50 }, narrator: { models: { anthropic: 'claude-haiku-5-5' } } });
  assert.equal(after.stillWatching, 5); assert.equal(after.caps.voiceCredits, 50); assert.equal(after.caps.narratorUsd, 1, 'the environment still wins');
  assert.equal(statSync(st.path).mode & 0o777, 0o600);
  assert.deepEqual(readdirSync(dir), ['settings.json'], 'no temp file left');
  assert.ok(!('boss' in JSON.parse(readFileSync(st.path, 'utf8')) && JSON.parse(readFileSync(st.path, 'utf8')).boss === 'she'), 'environment values are not written into the file');
  for (const locked of [{ boss: 'he' }, { hiddenFolders: ['/tmp/x'] }, { caps: { narratorUsd: 0.1 } }, { narrator: { models: { openrouter: 'm/two' } } }]) {
    assert.throws(() => st.update(locked), (e: SettingsError) => e.status === 409 && /set by the environment/.test(e.message), JSON.stringify(locked));
  }
  assert.throws(() => st.update({ boss: 'Sir' }), (e: SettingsError) => e.status === 400);
  writeFileSync(st.path, '{"stillWatching": 30, "boss": 12');
  assert.equal(openSettings({ dir, log: (m) => logs.push(m) }).get().stillWatching, 10, 'not JSON: defaults');
  writeFileSync(st.path, JSON.stringify({ stillWatching: 30, boss: 12 }));
  const half = openSettings({ dir, log: (m) => logs.push(m) }).get();
  assert.equal(half.stillWatching, 30, 'the good fields of a hand-edited file stay'); assert.equal(half.boss, 'the boss');
  assert.ok(logs.some(l => /not JSON/.test(l)) && logs.some(l => /ignored boss/.test(l)));
});

test('API: settings with keys masked; a key stored 0600 and never returned; delete; bad and unknown keys', async (t) => {
  const s = await startServer(tmp());
  t.after(() => s.close());
  const view = await (await s.api('/api/settings')).json() as SettingsResponse;
  assert.deepEqual(view.settings, DEFAULT_SETTINGS);
  assert.deepEqual(view.keys.openrouter, { set: false, hint: null, source: null, check: null });
  assert.equal(view.narrator, null);
  assert.deepEqual(view.options.stillWatching, [5, 10, 15, 30, 'off']);
  assert.deepEqual(view.options.pronouns, ['he', 'she', 'they', 'the boss']);
  assert.ok(view.options.providers.find(p => p.id === 'anthropic')!.missing === 'key');
  assert.ok(view.options.personas.some(p => p.id === 'happy'));

  const put = await s.api('/api/keys/openrouter', { method: 'PUT', body: { value: FAKE_KEY } });
  assert.equal(put.status, 200);
  const putText = await put.text();
  assert.deepEqual(JSON.parse(putText), { set: true, hint: '…a1b2', source: 'file', check: null }, 'a new key: not checked yet');
  const keysFile = join(s.cfg.configDir, 'keys.json');
  assert.equal(statSync(keysFile).mode & 0o777, 0o600);
  const after = await (await s.api('/api/settings')).text();
  assert.ok(!after.includes(FAKE_KEY) && !putText.includes(FAKE_KEY), 'the key never comes back');
  const v2 = JSON.parse(after) as SettingsResponse;
  assert.deepEqual(v2.keys.openrouter, { set: true, hint: '…a1b2', source: 'file', check: null });
  assert.deepEqual(v2.narrator, { provider: 'openrouter', model: 'deepseek/deepseek-v4.1-flash' });
  assert.equal((await s.api('/api/keys/OPENROUTER_API_KEY', { method: 'DELETE' })).status, 200, 'the env name works too');
  assert.deepEqual((await (await s.api('/api/settings')).json() as SettingsResponse).keys.openrouter.set, false);
  assert.equal((await s.api('/api/keys/openrouter', { method: 'PUT', body: { value: 'short' } })).status, 400);
  assert.equal((await s.api('/api/keys/openrouter', { method: 'PUT', body: { value: 'two words here' } })).status, 400);
  assert.equal((await s.api('/api/keys/acme', { method: 'PUT', body: { value: FAKE_KEY } })).status, 404);
  assert.equal((await s.api('/api/keys/openrouter', { method: 'POST' })).status, 405);
  assert.equal((await fetch(`${s.base}/api/keys/openrouter`, { method: 'PUT', headers: { ...s.headers, 'Content-Type': 'text/plain' }, body: JSON.stringify({ value: FAKE_KEY }) })).status, 415);
  assert.equal((await fetch(`${s.base}/api/settings`)).status, 401, 'settings need the token');
  assert.equal((await fetch(`${s.base}/api/keys/openrouter`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ value: FAKE_KEY }) })).status, 401);
});

test('API: PUT settings saves and answers; bad values 400 with reasons; the environment 409; folders take effect at once; a new key is redacted at once', async (t) => {
  const root = tmp();
  const proj = join(root, 'claude', '-home-dev-scratch-a');
  mkdirSync(proj, { recursive: true });
  // a session whose first ask holds what will become a key
  writeFileSync(join(proj, '11111111-2222-4333-8444-555555555555.jsonl'), fixtureText('claude-midturn.jsonl').replace(/("message":\{"role":"user","content":")morning/, `$1use ${FAKE_KEY} for this. morning`));
  const s = await startServer(root, { CLAUDE_PROJECTS: join(root, 'claude'), POV_CAP_CREDITS: '300' });
  t.after(() => s.close());
  const list = async () => (await (await s.api('/api/sessions')).json() as { sessions: Array<{ id: string; title: string }> }).sessions;
  assert.equal((await list()).length, 1, 'listed with no folder setting');
  const r = await s.api('/api/settings', { method: 'PUT', body: { hiddenFolders: ['/home/dev/scratch'], boss: 'she' } });
  assert.equal(r.status, 200);
  const v = await r.json() as SettingsResponse;
  assert.deepEqual(v.settings.hiddenFolders, ['/home/dev/scratch']); assert.equal(v.settings.boss, 'she');
  assert.deepEqual(v.overridden, ['caps.voiceCredits']);
  assert.equal(statSync(join(s.cfg.configDir, 'settings.json')).mode & 0o777, 0o600);
  assert.equal((await list()).length, 0, 'a hidden folder leaves the list at once');
  await s.api('/api/settings', { method: 'PUT', body: { hiddenFolders: [] } });
  const ls = await list();
  assert.equal(ls.length, 1, 'and comes back at once');
  assert.ok(ls[0]!.title.includes(FAKE_KEY), 'not a key yet');
  await s.api('/api/keys/custom', { method: 'PUT', body: { value: FAKE_KEY } });
  const t2 = (await list())[0]!.title;
  assert.ok(!t2.includes(FAKE_KEY) && t2.includes('«redacted»'), 'a key set in Settings is redacted at once');
  const bad = await s.api('/api/settings', { method: 'PUT', body: { boss: 'Sir', volumes: { music: 3 } } });
  assert.equal(bad.status, 400);
  assert.equal((await bad.json() as { errors: string[] }).errors.length, 2);
  const locked = await s.api('/api/settings', { method: 'PUT', body: { caps: { voiceCredits: 5 } } });
  assert.equal(locked.status, 409);
  assert.equal((await s.api('/api/settings', { method: 'PUT', body: '{not json' })).status, 400);
  assert.equal((await s.api('/api/settings', { method: 'POST', body: {} })).status, 405);
});

test('API: the key test makes one tiny call to that provider (a stub; ElevenLabs lists a voice, nothing spoken) and says ok or why not; one at a time', async (t) => {
  let status = 200;
  // with `hold` on, the provider keeps a key test waiting (its reply in `held`) while the server is asked again
  let hold = false;
  const held: Array<() => void> = [];
  const llm = await startStub(async () => {
    if (hold) await new Promise<void>(ok => held.push(ok));
    return status === 200 ? chatReply('ok', { prompt_tokens: 20, completion_tokens: 1, cost: 0.000001 }) : { status, json: { error: { message: 'no' } } };
  });
  let elevenStatus = 200;
  const eleven = await startStub((r) => (elevenStatus !== 200 ? { status: elevenStatus, json: { detail: { status: elevenStatus === 401 ? 'invalid_api_key' : 'missing_permissions' } } } : r.path.startsWith('/v2/voices') ? { json: { voices: [{ voice_id: 'abcdefgh12', name: 'Test voice' }] } } : { body: Buffer.alloc(800, 1), headers: { 'character-cost': '1' } }));
  t.after(async () => { await llm.close(); await eleven.close(); });
  // no pause between two tests of one key here (2 s outside tests: checked at the end)
  const s = await startServer(tmp(), { POV_BASE_URL_OPENROUTER: llm.url, POV_BASE_URL_ANTHROPIC: llm.url, POV_BASE_URL_ELEVENLABS: eleven.url }, { keyTestGapMs: 0 });
  t.after(() => s.close());
  const testKey = async (id: string) => (await s.api(`/api/keys/${id}/test`, { method: 'POST' })).json() as Promise<{ ok: boolean; error?: string; model?: string; status?: number }>;
  assert.deepEqual(await testKey('openrouter'), { ok: false, error: 'No key set.' });
  assert.equal(llm.requests.length, 0);
  await s.api('/api/keys/openrouter', { method: 'PUT', body: { value: FAKE_KEY } });
  hold = true;
  const first = s.api('/api/keys/openrouter/test', { method: 'POST' });
  assert.ok(await until(() => held.length > 0, 30000), 'the first test is at the provider');
  assert.equal((await s.api('/api/keys/openrouter/test', { method: 'POST' })).status, 429, 'a second test while one runs is refused');
  hold = false; for (const go of held) go();
  assert.equal((await first).status, 200);
  assert.equal(llm.requests.length, 1, 'one call');
  const req = llm.requests[0]!;
  assert.equal(req.path, '/chat/completions');
  assert.equal(req.body.max_tokens, 16); assert.deepEqual(req.body.provider, { data_collection: 'deny' });
  assert.equal(req.headers.authorization, `Bearer ${FAKE_KEY}`);
  const rows = s.pov.ledger.rows();
  assert.equal(rows.length, 1); assert.equal(rows[0]!.tag, 'key-test');
  status = 401;
  const refused = await testKey('openrouter');
  assert.equal(refused.ok, false); assert.equal(refused.status, 401); assert.match(refused.error!, /refused the key/);
  // an Anthropic key alone works: its default model is used until one is picked
  status = 200;
  await s.api('/api/keys/anthropic', { method: 'PUT', body: { value: FAKE_KEY } });
  const anth = await testKey('anthropic');
  assert.equal(anth.ok, true);
  assert.equal(llm.requests.at(-1)!.path, '/v1/messages', 'exactly that provider, not the first with a key');
  assert.equal(llm.requests.at(-1)!.body.model, 'claude-haiku-5-5', 'the default model');
  // a provider with no default (Tensorix): nothing is sent until a model is picked
  await s.api('/api/keys/tensorix', { method: 'PUT', body: { value: FAKE_KEY } });
  const before = llm.requests.length;
  assert.match((await testKey('tensorix')).error!, /Pick a model/);
  assert.equal(llm.requests.length, before);
  await s.api('/api/keys/elevenlabs', { method: 'PUT', body: { value: FAKE_KEY } });
  // ElevenLabs: one voice listed, nothing spoken (no credits)
  const el = await testKey('elevenlabs');
  assert.equal(el.ok, true);
  assert.equal(eleven.requests.length, 1);
  assert.equal(eleven.requests[0]!.method, 'GET'); assert.match(eleven.requests[0]!.path, /^\/v2\/voices\?page_size=1/);
  assert.ok(!eleven.requests.some(r => /text-to-speech/.test(r.path)), 'no speech');
  elevenStatus = 401;
  const elBad = await testKey('elevenlabs') as { ok: boolean; error?: string };
  assert.equal(elBad.ok, false); assert.match(elBad.error!, /refused the key/);
  elevenStatus = 403;
  const elLimited = await testKey('elevenlabs') as { ok: boolean; note?: string };
  assert.equal(elLimited.ok, true, 'signed in but not allowed to list voices: the key itself works'); assert.match(elLimited.note!, /Voices \(read\)/);
  assert.ok(!JSON.stringify(s.pov.ledger.rows()).includes(FAKE_KEY), 'no key in the ledger');
  // outside tests, a key just tested waits 2 s before the next test
  const d = await startServer(tmp(), { POV_BASE_URL_OPENROUTER: llm.url });
  t.after(() => d.close());
  await d.api('/api/keys/openrouter', { method: 'PUT', body: { value: FAKE_KEY } });
  assert.equal((await d.api('/api/keys/openrouter/test', { method: 'POST' })).status, 200);
  assert.equal((await d.api('/api/keys/openrouter/test', { method: 'POST' })).status, 429, 'not again right after a test');
});

test('API: a key\'s last check is kept until the key changes; a refused key shows in Keys, the Narrator and Setup, and the narrator passes it over for a working key', async (t) => {
  let status = 401;
  const llm = await startStub(() => (status === 200 ? { delayMs: 5, ...chatReply('ok', { prompt_tokens: 20, completion_tokens: 1, cost: 0.000001 }) } : { status, json: { error: { message: 'no' } } }));
  t.after(async () => { await llm.close(); });
  const s = await startServer(tmp(), { POV_BASE_URL_OPENROUTER: llm.url, POV_BASE_URL_ANTHROPIC: llm.url }, { keyTestGapMs: 0 });
  t.after(() => s.close());
  const settings = async () => (await s.api('/api/settings')).json() as Promise<SettingsResponse>;
  const keysItem = async () => ((await (await s.api('/api/setup')).json()) as SetupResponse).items.find(i => i.id === 'keys')!;
  const testKey = async (id: string) => (await s.api(`/api/keys/${id}/test`, { method: 'POST' })).json() as Promise<{ ok: boolean; status?: number }>;
  await s.api('/api/keys/openrouter', { method: 'PUT', body: { value: FAKE_KEY } });
  let st = await settings();
  assert.equal(st.keys.openrouter.check, null, 'not checked yet');
  assert.equal(st.narrator?.provider, 'openrouter', 'a key not checked yet narrates');
  assert.equal((await testKey('openrouter')).status, 401);
  st = await settings();
  assert.deepEqual([st.keys.openrouter.check?.ok, st.keys.openrouter.check?.refused, st.keys.openrouter.check?.status], [false, true, 401]);
  assert.equal(st.narrator, null, 'the only model key was refused: no narrator (prepared lines; nothing sent, no consent pop-up)');
  assert.equal(st.options.providers.find(p => p.id === 'openrouter')?.refused, true);
  let k = await keysItem();
  assert.equal(k.state, 'missing'); assert.match(k.detail, /The OpenRouter key was refused when last checked/); assert.match(k.next!, /Replace the OpenRouter key/);
  // a working key behind it narrates; the refused one is still named
  status = 200;
  await s.api('/api/keys/anthropic', { method: 'PUT', body: { value: FAKE_KEY } });
  assert.equal((await settings()).narrator?.provider, 'anthropic');
  k = await keysItem();
  assert.equal(k.state, 'warn'); assert.match(k.detail, /refused when last checked, so it is passed over/);
  assert.equal((await testKey('anthropic')).ok, true);
  assert.deepEqual([(await settings()).keys.anthropic.check?.ok, (await settings()).keys.anthropic.check?.refused], [true, false], 'a working check is kept too');
  // a blip is no verdict: the refusal stays until the key changes or a test says otherwise
  status = 429;
  await testKey('openrouter');
  assert.equal((await settings()).keys.openrouter.check?.status, 401);
  // a new key: its old check is forgotten, and it narrates again (first in order)
  status = 200;
  await s.api('/api/keys/openrouter', { method: 'PUT', body: { value: `${FAKE_KEY}x` } });
  st = await settings();
  assert.equal(st.keys.openrouter.check, null); assert.equal(st.narrator?.provider, 'openrouter');
  assert.equal((await keysItem()).state, 'ok');
});

test('a follow calls only the narrator the viewer agreed to: when the narrator changes under it (a key added), the new provider gets nothing', { timeout: 180000 }, async (t) => {
  const llm = await startStub(() => ({ delayMs: 10, ...chatReply('{"beats":[],"patch":{}}') }));
  t.after(async () => { await llm.close(); });
  const root = tmp('pov-switch-');
  const dir = join(root, 'claude', '-home-dev-projects-app');
  mkdirSync(dir, { recursive: true });
  const uuid = 'c0c0c0c0-2222-4222-8333-444444444444', file = join(dir, `${uuid}.jsonl`);
  writeFileSync(file, '');
  const feed = feeder(file);
  feed.push(3);
  const feeding = setInterval(() => feed.push(1), 90);
  t.after(() => clearInterval(feeding));
  const s = await startServer(root, { CLAUDE_PROJECTS: join(root, 'claude'), POV_BASE_URL_OPENROUTER: llm.url, POV_BASE_URL_ANTHROPIC: llm.url, POV_GAP_MS: '120', POV_SUMMARY_MS: '120', POV_CAP_USD: '5' }, { hub: { pollMs: 50, idleAfterMs: 1e9 } });
  t.after(() => s.close());
  await s.api('/api/keys/anthropic', { method: 'PUT', body: { value: FAKE_KEY } });
  const id = `claude:-home-dev-projects-app/${uuid}`;
  assert.equal((await s.api('/api/consent', { method: 'POST', body: { id } })).status, 201, 'agreed to Anthropic');
  const v = sseViewer(`${s.base}/api/follow?id=${encodeURIComponent(id)}`, s.headers);
  t.after(() => v.close());
  const hello = await v.hello;
  assert.equal(hello.consent, true); assert.equal(hello.narrator?.provider, 'anthropic');
  await s.api(`/api/beat?fid=${hello.fid}&state=visible`, { method: 'POST' });
  assert.ok(await until(() => llm.requests.some(r => r.path === '/v1/messages'), 30000), 'the agreed narrator is called');
  // an OpenRouter key added mid-follow: the narrator's choice now names OpenRouter, which nobody agreed to
  await s.api('/api/keys/openrouter', { method: 'PUT', body: { value: `${FAKE_KEY}o` } });
  const at = llm.requests.length;
  await quiet(1000); // the session goes on (a row every 90 ms): no call may go to OpenRouter
  assert.equal(llm.requests.slice(at).filter(r => r.path === '/chat/completions').length, 0, 'no call to a provider not agreed to');
  await s.api(`/api/beat?fid=${hello.fid}&state=gone`, { method: 'POST' });
});

test('a follow reads the settings when it starts: boss pronoun, caps, model and voice; a later change waits for the next follow', async (t) => {
  const llm = await startStub((r) => ({ delayMs: 20, ...(String(r.body?.messages?.[0]?.content).startsWith('You shorten chat messages') ? chatReply('A short summary') : chatReply('{"beats":[{"at":0,"say":{"text":"Well then.","p":3}}],"patch":{}}')) }));
  t.after(() => llm.close());
  const root = tmp();
  const dir = join(root, 'claude', '-home-dev-scratch-f');
  mkdirSync(dir, { recursive: true });
  const file = join(dir, '7d4b2c1e-0000-4000-8000-00000000f011.jsonl');
  writeFileSync(file, '');
  const feed = feeder(file);
  feed.push(3);
  const s = await startServer(root, { CLAUDE_PROJECTS: join(root, 'claude'), POV_BASE_URL_OPENROUTER: llm.url, POV_GAP_MS: '80', POV_SUMMARY_MS: '80' }, { env: { OPENROUTER_API_KEY: FAKE_KEY }, hub: { pollMs: 40, idleAfterMs: 1e9 } });
  t.after(() => s.close());
  await s.api('/api/settings', { method: 'PUT', body: { boss: 'she', caps: { narratorUsd: 0.07, voiceCredits: 12 }, narrator: { models: { openrouter: 'test/model-x' } }, voice: { on: false } } });
  const id = (await (await s.api('/api/sessions')).json() as { sessions: Array<{ id: string }> }).sessions[0]!.id;
  assert.equal((await s.api('/api/consent', { method: 'POST', body: { id } })).status, 201);
  const v = sseViewer(`${s.base}/api/follow?id=${encodeURIComponent(id)}&voice=auto`, s.headers);
  t.after(() => v.close());
  const hello = await v.hello;
  assert.equal(hello.caps.narratorUsd, 0.07); assert.equal(hello.caps.voiceCredits, 12);
  assert.equal(hello.caps.narratorUsdTotal, 3, 'the per-run total stays the server\'s');
  assert.equal(hello.voice, 'none', 'voice off in Settings wins over the page asking');
  assert.deepEqual(hello.narrator, { provider: 'openrouter', model: 'test/model-x' });
  // mid-follow change: this follow keeps what it started with
  await s.api('/api/settings', { method: 'PUT', body: { boss: 'he', narrator: { models: { openrouter: 'test/model-y' } } } });
  const beats = heartbeat(s.api, hello.fid);
  t.after(() => beats.stop());
  const directed = () => llm.requests.filter(r => r.method === 'POST' && !String(r.body?.messages?.[0]?.content).startsWith('You shorten chat messages'));
  for (let i = 0; i < 12; i++) { feed.push(1); await sleep(60); }
  assert.ok(await until(() => directed().length > 0, 30000), 'it narrated');
  const direct = directed();
  assert.ok(direct.every(r => r.body.model === 'test/model-x'), 'the model from the start');
  assert.ok(direct.every(r => String(r.body.messages[0].content).includes('Refer to the boss as "she"')), 'the pronoun from the start');
  await beats.stop();
});

test('the speech source: four steps; an older settings file\'s Improv switch reads as the cautious mix; the environment sets it', () => {
  assert.equal(DEFAULT_SETTINGS.speech, 'repertoire', 'the prepared lines only, unless asked for');
  for (const v of ['repertoire', 'mostly-repertoire', 'mostly-improv', 'improv']) assert.deepEqual(checkPatch({ speech: v }).patch, { speech: v });
  assert.match(checkPatch({ speech: 'lots' }).errors.join(), /^speech: one of repertoire, mostly-repertoire, mostly-improv, improv$/);
  assert.deepEqual(checkPatch({ improv: true }).patch, { speech: 'mostly-repertoire' });
  assert.deepEqual(checkPatch({ improv: false }).patch, { speech: 'repertoire' });
  assert.equal(settingsFromEnv({ POV_SPEECH: 'improv' }).patch.speech, 'improv');
  assert.match(settingsFromEnv({ POV_SPEECH: 'nope' }).errors.join(), /speech/);
});

test('the app redacts its own access token from what it reads, the old one too after a new token', async (t) => {
  const root = tmp();
  const proj = join(root, 'claude', '-home-dev-scratch-a');
  mkdirSync(proj, { recursive: true });
  const s = await startServer(root, { CLAUDE_PROJECTS: join(root, 'claude') });
  t.after(() => s.close());
  const old = s.pov.token.value;
  // a session that pasted the sign-in link (a printed server log, say)
  writeFileSync(join(proj, '11111111-2222-4333-8444-555555555555.jsonl'), fixtureText('claude-midturn.jsonl').replace(/("message":\{"role":"user","content":")morning/, `$1open http://127.0.0.1:4310/?token=${old} please. mor`));
  const title = async () => ((await (await s.api('/api/sessions')).json()) as { sessions: Array<{ title: string }> }).sessions[0]!.title;
  const t1 = await title();
  assert.ok(!t1.includes(old) && t1.includes('«redacted»'), 'the current token never shows');
  s.pov.token.renew();
  const fresh = s.pov.token.value;
  writeFileSync(join(proj, '11111111-2222-4333-8444-666666666666.jsonl'), fixtureText('claude-midturn.jsonl').replace(/("message":\{"role":"user","content":")morning/, `$1old ${old} new ${fresh}. mor`));
  const titles = ((await (await fetch(`${s.base}/api/sessions`, { headers: { 'X-POV-Token': fresh } })).json()) as { sessions: Array<{ title: string }> }).sessions.map(x => x.title).join(' ');
  assert.ok(!titles.includes(old) && !titles.includes(fresh), 'after a new token: neither the old nor the new one shows');
});
