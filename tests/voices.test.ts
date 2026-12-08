// Your own ElevenLabs voices (Settings: from the account or added by id, checked, named, removable) and the
// keys' free check as a follow starts. Nothing here makes ElevenLabs speak.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { startStub, chatReply } from './stub.ts';
import { tmp, startServer, feeder, sseViewer, sleep, heartbeat, until, quiet } from './helpers.ts';
import { checkPatch } from '../src/server/settings.ts';

const FAKE_KEY = 'kiwi-banana-mango-pear-7a1b2'; // gitleaks:allow (a made-up key)

test('your voices: listed from the account, added by id once ElevenLabs knows it (named from there), removed; nothing spoken', async (t) => {
  const eleven = await startStub((r) => {
    if (r.path.startsWith('/v2/voices')) return { json: { voices: [{ voice_id: 'Acct0000Voice1', name: 'Mira - warm, low', category: 'cloned', preview_url: 'https://example.test/p.mp3' }, { voice_id: 'Acct0000Voice2', name: 'Teo', category: 'premade', preview_url: 'http://insecure.test/p.mp3' }] } };
    if (r.path === '/v1/voices/Known0000Voice') return { json: { voice_id: 'Known0000Voice', name: 'Pip - bright', category: 'professional' } };
    return { status: 400, json: { detail: { status: 'voice_not_found', code: 'voice_not_found' } } };
  });
  t.after(() => eleven.close());
  const s = await startServer(tmp(), { POV_BASE_URL_ELEVENLABS: eleven.url });
  t.after(() => s.close());
  const voices = async (q = '') => (await s.api(`/api/voices${q}`)).json() as Promise<{ custom: Array<{ id: string; name: string }>; account?: Array<{ id: string; name: string; preview: string | null }>; error?: string }>;
  const add = async (id: string) => { const r = await s.api('/api/voices', { method: 'POST', body: { id } }); return { status: r.status, body: await r.json() as { custom?: Array<{ id: string; name: string }>; error?: string } }; };

  // no key: a plain sentence, no call
  assert.match((await voices()).error!, /Set an ElevenLabs key first/);
  assert.equal((await add('Known0000Voice')).status, 409);
  assert.equal(eleven.requests.length, 0);

  await s.api('/api/keys/elevenlabs', { method: 'PUT', body: { value: FAKE_KEY } });
  const listed = await voices('?search=mira');
  assert.deepEqual(listed.account!.map(v => v.id), ['Acct0000Voice1', 'Acct0000Voice2']);
  assert.equal(listed.account![0]!.preview, 'https://example.test/p.mp3');
  assert.equal(listed.account![1]!.preview, null, 'only an https preview is passed on');
  assert.match(eleven.requests[0]!.path, /^\/v2\/voices\?page_size=40&search=mira$/);
  assert.equal(eleven.requests[0]!.headers['xi-api-key'], FAKE_KEY);

  // added by id: checked with ElevenLabs, named from there
  const ok = await add('Known0000Voice');
  assert.equal(ok.status, 200);
  assert.deepEqual(ok.body.custom, [{ id: 'Known0000Voice', name: 'Pip - bright', category: 'professional' }]);
  assert.equal((await add('Unknown000Voice')).status, 404);
  assert.match((await add('Unknown000Voice')).body.error!, /no voice with that id/);
  assert.match((await add('not an id!')).body.error!, /letters and digits/);
  assert.deepEqual((await voices()).custom.map(v => v.id), ['Known0000Voice'], 'kept in Settings');
  const settings = await (await s.api('/api/settings')).json() as { settings: { customVoices: unknown[] } };
  assert.equal(settings.settings.customVoices.length, 1);

  // removed
  const gone = await (await s.api('/api/voices?id=Known0000Voice', { method: 'DELETE' })).json() as { custom: unknown[] };
  assert.deepEqual(gone.custom, []);
  assert.ok(eleven.requests.every(r => r.method === 'GET' && !/text-to-speech/.test(r.path)), 'listing and checking only: nothing spoken');
});

test('the settings take a list of your voices and refuse a malformed one', () => {
  assert.deepEqual(checkPatch({ customVoices: [{ id: 'Abcdefgh12', name: ' Mira ' }] }).patch.customVoices, [{ id: 'Abcdefgh12', name: 'Mira' }]);
  assert.equal(checkPatch({ customVoices: [{ id: 'bad id', name: 'x' }] }).errors.length, 1);
  assert.equal(checkPatch({ customVoices: 'Mira' }).errors.length, 1);
});

test('as a follow starts (once consented), a refused narrator key says so in plain words, and no narrator call is made', async (t) => {
  const llm = await startStub((r) => (r.method === 'GET' ? { status: 401, json: { error: { message: 'bad key' } } } : chatReply('{"beats":[]}')));
  t.after(() => llm.close());
  const root = tmp();
  const dir = join(root, 'claude', '-home-dev-scratch-k');
  mkdirSync(dir, { recursive: true });
  const file = join(dir, '7d4b2c1e-0000-4000-8000-00000000f0aa.jsonl');
  writeFileSync(file, '');
  const feed = feeder(file);
  feed.push(3);
  const s = await startServer(root, { CLAUDE_PROJECTS: join(root, 'claude'), POV_BASE_URL_OPENROUTER: llm.url, POV_GAP_MS: '80', POV_SUMMARY_MS: '80' }, { env: { OPENROUTER_API_KEY: FAKE_KEY }, hub: { pollMs: 40, routineHoldMs: 0, bossHoldMs: 100 } });
  t.after(() => s.close());
  const id = (await (await s.api('/api/sessions')).json() as { sessions: Array<{ id: string }> }).sessions[0]!.id;
  assert.equal((await s.api('/api/consent', { method: 'POST', body: { id } })).status, 201);
  const v = sseViewer(`${s.base}/api/follow?id=${encodeURIComponent(id)}&voice=none`, s.headers);
  t.after(() => v.close());
  const hello = await v.hello;
  const beats = heartbeat(s.api, hello.fid);
  t.after(() => beats.stop());
  await until(() => v.of('status').some((x: { text?: string }) => /narrator's key didn't work/.test(String(x.text))), 30000);
  const st = v.of('status').find((x: { text?: string }) => /narrator's key didn't work/.test(String(x.text))) as { text: string } | undefined;
  assert.ok(st, `a plain status: ${JSON.stringify(v.of('status'))}`);
  assert.match(st!.text, /refused the key.*Settings → Narrator & voice/);
  const shown = v.of('cues').length;
  feed.push(6);
  assert.ok(await until(() => v.of('cues').length > shown, 30000), 'the screen goes on');
  await quiet(400); // and no narrator call follows
  const gets = llm.requests.filter(r => r.method === 'GET');
  assert.equal(gets.length, 1, 'one free check');
  assert.equal(gets[0]!.path, '/key');
  assert.equal(llm.requests.filter(r => r.method === 'POST' && !String(r.body?.messages?.[0]?.content).startsWith('You shorten')).length, 0, 'the narrator stays quiet: its key was refused');
  await beats.stop();
});

for (const [speech, speaks] of [['improv', true], ['mostly-improv', false]] as const) {
  test(`one of your voices speaks the lines at Improv only; at ${speech} ${speaks ? 'it does' : "the personality's own voice speaks instead"}`, async (t) => {
    const llm = await startStub((r) => ({ delayMs: 20, ...(r.method === 'GET' ? { json: { data: {} } } : String(r.body?.messages?.[0]?.content).startsWith('You shorten chat messages') ? chatReply('A short summary') : chatReply('{"beats":[{"at":0,"say":{"text":"Well then, that went fine.","p":3}}],"patch":{}}')) }));
    const eleven = await startStub((r) => (r.method === 'GET' ? { json: { voices: [] } } : { body: Buffer.alloc(1600, 1), headers: { 'character-cost': '10' } }));
    t.after(async () => { await llm.close(); await eleven.close(); });
    const root = tmp();
    const dir = join(root, 'claude', '-home-dev-scratch-v');
    mkdirSync(dir, { recursive: true });
    const file = join(dir, '7d4b2c1e-0000-4000-8000-00000000f0bb.jsonl');
    writeFileSync(file, '');
    const feed = feeder(file);
    feed.push(3);
    const s = await startServer(root, { CLAUDE_PROJECTS: join(root, 'claude'), POV_BASE_URL_OPENROUTER: llm.url, POV_BASE_URL_ELEVENLABS: eleven.url, POV_GAP_MS: '80', POV_SUMMARY_MS: '80' }, { env: { OPENROUTER_API_KEY: FAKE_KEY, ELEVENLABS_API_KEY: FAKE_KEY }, hub: { pollMs: 40, routineHoldMs: 0, bossHoldMs: 100 } });
    t.after(() => s.close());
    assert.equal((await s.api('/api/settings', { method: 'PUT', body: { speech, customVoices: [{ id: 'Mine0000Voice', name: 'Mine' }], narrator: { models: { openrouter: 'test/model-x' } } } })).status, 200);
    const id = (await (await s.api('/api/sessions')).json() as { sessions: Array<{ id: string }> }).sessions[0]!.id;
    assert.equal((await s.api('/api/consent', { method: 'POST', body: { id } })).status, 201);
    const v = sseViewer(`${s.base}/api/follow?id=${encodeURIComponent(id)}&voice=custom:Mine0000Voice`, s.headers);
    t.after(() => v.close());
    const hello = await v.hello;
    const beats = heartbeat(s.api, hello.fid);
    t.after(() => beats.stop());
    for (let i = 0; i < 12; i++) { feed.push(1); await sleep(60); }
    await until(() => eleven.requests.some(r => r.method === 'POST'), 8000);
    const tts = eleven.requests.filter(r => r.method === 'POST').map(r => r.path.split('?')[0]!.split('/').pop());
    assert.ok(tts.length > 0, 'a line was voiced');
    if (speaks) assert.ok(tts.every(x => x === 'Mine0000Voice'), `every line in your voice: ${tts.join(', ')}`);
    else assert.ok(tts.every(x => x !== 'Mine0000Voice'), `your voice waits for Improv only: ${tts.join(', ')}`);
    await beats.stop();
  });
}
