// Consent, enforced on the server: a follow without consent makes no model call and no
// voice call (the ledger shows none), and the screen still plays; consent given while following
// turns the narrator on; the store is 0600 and survives a restart; every provider has a policy line.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { openConsent, DATA_POLICY } from '../src/server/consent.ts';
import { NARRATOR_ORDER } from '../src/server/providers/narrator.ts';
import type { ConsentInfo } from '../src/types/api.ts';
import type { PublicSession, ServerEvents } from '../src/types/protocol.ts';
import { startStub, chatReply } from './stub.ts';
import { tmp, feeder, sseViewer, startServer, until, quiet } from './helpers.ts';

// a different line on every call: the narrator's repeat guard drops a line that nearly repeats one of the last ten.
// Line n takes the words at n, n+1, n+3 and n+7 (mod 16): any two of 16 lines in a row share at most one of them.
// Letters only: a figure the screen doesn't show is dropped.
const WORDS = ['rounding', 'totals', 'invoice', 'coffee', 'deadline', 'printer', 'pigeon', 'spreadsheet', 'tuesday', 'keyboard', 'lamp', 'ticket', 'merge', 'cursor', 'radiator', 'stapler'];
let lineNo = 0;
const freshLine = () => { const [a, b, c, d] = [0, 1, 3, 7].map(k => WORDS[(lineNo + k) % WORDS.length]); lineNo++; return `Right, the ${a} and the ${b}, ${c} ${d}.`; };

const UUID = 'c0c0c0c0-1111-4222-8333-444444444444';
const FAKE_LLM_KEY = 'sk-test-consent-0000-not-real', FAKE_VOICE_KEY = 'el-test-consent-0000-not-real';

test('store: one file, 0600, read back after a restart; a click covers its provider, a pairing any; every provider has a policy', () => {
  const dir = join(tmp(), 'data');
  let t = 1000;
  const c = openConsent(dir, { now: () => t });
  assert.equal(c.get('claude:-x/y'), null);
  assert.equal(c.covers('claude:-x/y', 'openrouter'), false);
  c.grant('claude:-x/y', { provider: 'openrouter', model: 'm/one', via: 'click' });
  t = 2000;
  c.grant('codex:abc', { provider: null, model: null, via: 'pair' });
  assert.equal(statSync(c.path).mode & 0o777, 0o600);
  const again = openConsent(dir);
  assert.deepEqual(again.get('claude:-x/y'), { consented_at: 1000, provider: 'openrouter', model: 'm/one', via: 'click' });
  assert.equal(again.covers('claude:-x/y', 'openrouter'), true);
  assert.equal(again.covers('claude:-x/y', 'anthropic'), false, 'another provider asks again');
  assert.equal(again.covers('claude:-x/y', null), false, 'no narrator, nothing to cover');
  assert.equal(again.covers('codex:abc', 'tensorix'), true, 'a pairing covers any provider');
  assert.throws(() => c.grant('bad id with spaces', { provider: null, model: null, via: 'click' }));
  for (const p of NARRATOR_ORDER) assert.ok(DATA_POLICY[p], p);
  assert.match(DATA_POLICY.openrouter, /data_collection: deny/);
  assert.match(DATA_POLICY.custom, /unknown/);
  writeFileSync(c.path, '{broken');
  assert.equal(openConsent(dir).get('claude:-x/y'), null, 'an unreadable file: every session asks again');
});

test('API: without consent a follow sends nothing (zero ledger rows), the screen still plays; after POST /api/consent the narrator and voice start', { timeout: 180000 }, async (t) => {
  const llm = await startStub((r) => ({ delayMs: 30, ...(String(r.body?.messages?.[0]?.content).startsWith('You shorten chat messages') ? chatReply('The boss wants the report fixed') : chatReply(`{"beats":[{"at":0,"say":{"text":"${freshLine()}","p":3},"camera":"locked"}],"patch":{}}`)) }));
  const eleven = await startStub((r) => ({ delayMs: 20, body: Buffer.alloc(8000, 1), headers: { 'character-cost': String(String(r.body?.text || '').length) } }));
  t.after(async () => { await llm.close(); await eleven.close(); });
  const root = tmp('pov-consent-');
  const dir = join(root, 'claude', '-home-dev-projects-app');
  mkdirSync(dir, { recursive: true });
  const file = join(dir, `${UUID}.jsonl`);
  writeFileSync(file, '');
  const feed = feeder(file);
  feed.push(3);
  const feeding = setInterval(() => feed.push(1), 90);
  t.after(() => clearInterval(feeding));
  const s = await startServer(root, { POV_SPEECH: 'mostly-repertoire', CLAUDE_PROJECTS: join(root, 'claude'), POV_BASE_URL_OPENROUTER: llm.url, POV_BASE_URL_ELEVENLABS: eleven.url, POV_GAP_MS: '120', POV_SUMMARY_MS: '120', POV_CAP_USD: '5', POV_CAP_CREDITS: '100000' }, { env: { OPENROUTER_API_KEY: FAKE_LLM_KEY, ELEVENLABS_API_KEY: FAKE_VOICE_KEY }, hub: { pollMs: 50, idleAfterMs: 1e9, routineHoldMs: 0, bossHoldMs: 100 } });
  t.after(() => s.close());

  // the listing: every session, titled locally, no call of any kind
  const ls = (await (await s.api('/api/sessions')).json() as { sessions: PublicSession[] }).sessions;
  assert.equal(ls.length, 1);
  const id = ls[0]!.id;
  assert.equal(ls[0]!.consented, false);
  assert.ok(ls[0]!.title.length > 3, 'a title from the first prompt');
  assert.equal(llm.requests.length + eleven.requests.length, 0, 'listing calls nothing');

  const info = async () => (await (await s.api(`/api/consent?id=${encodeURIComponent(id)}`)).json()) as ConsentInfo;
  const before = await info();
  assert.deepEqual([before.consented, before.provider, before.given], [false, 'openrouter', null]);
  assert.ok(before.model && before.policy === DATA_POLICY.openrouter && /isn't perfect/.test(before.note));
  assert.equal((await s.api('/api/consent?id=claude:-nope/x')).status, 404);
  assert.equal((await fetch(`${s.base}/api/consent?id=${encodeURIComponent(id)}`)).status, 401, 'behind the token');

  // ---- following without consent
  const v = sseViewer(`${s.base}/api/follow?id=${encodeURIComponent(id)}&voice=auto`, s.headers);
  t.after(() => v.close());
  const hello = await v.hello;
  assert.equal(hello.consent, false);
  assert.equal(hello.narrator?.provider, 'openrouter', 'the narrator the pop-up names');
  const cues = () => v.of('cues').flatMap((c: ServerEvents['cues']) => c.cues);
  assert.ok(await until(() => cues().length > 0, 30000), 'the screen streams locally');
  await quiet(800); // the session goes on (a row every 90 ms): no call may start without consent
  // no narrator yet: at most the prepared lines (picked here, nothing sent), never a written one
  assert.ok(v.of('cues').flatMap((c: ServerEvents['cues']) => c.lines).every((l: { phrase?: string; audio?: string | null }) => l.phrase && !String(l.audio || '').startsWith('/api/voice')), 'only prepared lines before consent');
  assert.equal(s.pov.ledger.rows().length, 0, 'zero calls in the ledger');
  assert.equal(llm.requests.length + eleven.requests.length, 0, 'the stubs saw nothing');

  // ---- the viewer says yes: calls start on the same follow
  const r = await s.api('/api/consent', { method: 'POST', body: { id } });
  assert.equal(r.status, 201);
  const given = await r.json() as ConsentInfo;
  assert.equal(given.consented, true); assert.equal(given.given?.via, 'click'); assert.equal(given.given?.provider, 'openrouter');
  await until(() => s.pov.ledger.rows().some(x => x.kind === 'voice') && v.of('consent').length > 0, 30000);
  assert.deepEqual(v.of('consent'), [{ consent: true }]);
  const rows = s.pov.ledger.rows();
  assert.ok(rows.some(x => x.kind === 'llm' && x.follow === hello.follow), 'the narrator calls now');
  assert.ok(rows.some(x => x.kind === 'voice'), 'and the voice');
  assert.equal((await info()).consented, true);
  assert.equal(((await (await s.api('/api/sessions')).json()) as { sessions: PublicSession[] }).sessions[0]!.consented, true);
  await s.api(`/api/beat?fid=${hello.fid}&state=gone`, { method: 'POST' });
});

test('API: consent needs a narrator (409 with no model key) and a known session (404)', async (t) => {
  const root = tmp();
  const dir = join(root, 'claude', '-home-dev-a');
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, `${UUID}.jsonl`), '');
  feeder(join(dir, `${UUID}.jsonl`)).push(6);
  const s = await startServer(root, { CLAUDE_PROJECTS: join(root, 'claude') });
  t.after(() => s.close());
  const id = `claude:-home-dev-a/${UUID}`;
  const g = await (await s.api(`/api/consent?id=${encodeURIComponent(id)}`)).json() as ConsentInfo;
  assert.deepEqual([g.consented, g.provider, g.policy], [false, null, null]);
  assert.equal((await s.api('/api/consent', { method: 'POST', body: { id } })).status, 409);
  assert.equal((await s.api('/api/consent', { method: 'POST', body: { id: 'claude:-home-dev-a/nope' } })).status, 404);
  assert.equal((await s.api('/api/consent', { method: 'PUT', body: { id } })).status, 405);
});

test('API: consent given under the bare session id covers the follow (one key per session, whatever form it was named in)', { timeout: 180000 }, async (t) => {
  const llm = await startStub(() => ({ delayMs: 20, ...chatReply('{"beats":[],"patch":{}}') }));
  t.after(async () => { await llm.close(); });
  const root = tmp('pov-consent-bare-');
  const dir = join(root, 'claude', '-home-dev-projects-app');
  mkdirSync(dir, { recursive: true });
  const file = join(dir, `${UUID}.jsonl`);
  writeFileSync(file, '');
  const feed = feeder(file);
  feed.push(3);
  const feeding = setInterval(() => feed.push(1), 90);
  t.after(() => clearInterval(feeding));
  const s = await startServer(root, { CLAUDE_PROJECTS: join(root, 'claude'), POV_BASE_URL_OPENROUTER: llm.url, POV_GAP_MS: '120', POV_SUMMARY_MS: '200', POV_CAP_USD: '5' }, { env: { OPENROUTER_API_KEY: FAKE_LLM_KEY }, hub: { pollMs: 50, idleAfterMs: 1e9, routineHoldMs: 0, bossHoldMs: 100 } });
  t.after(() => s.close());
  // the bare id (as typed or pasted), not the listed one
  assert.equal((await s.api('/api/consent', { method: 'POST', body: { id: UUID } })).status, 201);
  const listed = ((await (await s.api('/api/sessions')).json()) as { sessions: PublicSession[] }).sessions[0]!;
  assert.equal(listed.consented, true, 'the listed session shows the consent');
  const v = sseViewer(`${s.base}/api/follow?id=${UUID}`, s.headers);
  t.after(() => v.close());
  const hello = await v.hello;
  assert.equal(hello.consent, true, 'the follow is covered');
  await s.api(`/api/beat?fid=${hello.fid}&state=visible`, { method: 'POST' });
  assert.ok(await until(() => llm.requests.some(r => r.method === 'POST'), 30000), 'the narrator is called');
  await s.api(`/api/beat?fid=${hello.fid}&state=gone`, { method: 'POST' });
  assert.ok(await until(async () => (await s.api(`/api/replay?id=${UUID}`)).status === 200, 30000), 'the episode replays by the bare id too');
});

test('API: with every viewer\'s voice off the server makes no voice calls (the narrator goes on); back on, lines are voiced', { timeout: 180000 }, async (t) => {
  const llm = await startStub((r) => ({ delayMs: 20, ...(String(r.body?.messages?.[0]?.content).startsWith('You shorten chat messages') ? chatReply('The boss wants the report fixed') : chatReply(`{"beats":[{"at":0,"say":{"text":"${freshLine()}","p":3}}],"patch":{}}`)) }));
  const eleven = await startStub(() => ({ delayMs: 10, body: Buffer.alloc(8000, 1), headers: { 'character-cost': '40' } }));
  t.after(async () => { await llm.close(); await eleven.close(); });
  const root = tmp('pov-voiceoff-');
  const dir = join(root, 'claude', '-home-dev-projects-app');
  mkdirSync(dir, { recursive: true });
  const file = join(dir, `${UUID}.jsonl`);
  writeFileSync(file, '');
  const feed = feeder(file);
  feed.push(3);
  const s = await startServer(root, { POV_SPEECH: 'improv', CLAUDE_PROJECTS: join(root, 'claude'), POV_BASE_URL_OPENROUTER: llm.url, POV_BASE_URL_ELEVENLABS: eleven.url, POV_GAP_MS: '120', POV_SUMMARY_MS: '120', POV_CAP_USD: '5', POV_CAP_CREDITS: '100000' }, { env: { OPENROUTER_API_KEY: FAKE_LLM_KEY, ELEVENLABS_API_KEY: FAKE_VOICE_KEY }, hub: { pollMs: 50, idleAfterMs: 1e9, routineHoldMs: 0, bossHoldMs: 100 } });
  t.after(() => s.close());
  assert.equal((await s.api('/api/consent', { method: 'POST', body: { id: UUID } })).status, 201);
  const v = sseViewer(`${s.base}/api/follow?id=${UUID}&voice=auto`, s.headers);
  t.after(() => v.close());
  const hello = await v.hello;
  // this viewer has the voice off: the narrator works, the voice stays silent
  await s.api(`/api/beat?fid=${hello.fid}&state=visible&voice=0`, { method: 'POST' });
  const feeding = setInterval(() => feed.push(1), 90);
  t.after(() => clearInterval(feeding));
  await until(() => llm.requests.filter(r => r.method === 'POST' && !String(r.body?.messages?.[0]?.content).startsWith('You shorten')).length >= 2, 12000);
  assert.ok(llm.requests.length > 0, 'the narrator goes on');
  assert.equal(eleven.requests.filter(r => r.method === 'POST').length, 0, 'no voice calls while nobody hears the voice (a free key check is a GET)');
  // the voice back on: the next lines are voiced
  await s.api(`/api/beat?fid=${hello.fid}&state=visible&voice=1`, { method: 'POST' });
  await until(() => eleven.requests.some(r => r.method === 'POST'), 12000);
  assert.ok(eleven.requests.some(r => r.method === 'POST'), 'voiced again once someone hears it');
  await s.api(`/api/beat?fid=${hello.fid}&state=gone`, { method: 'POST' });
});
