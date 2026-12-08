// Pairing: a code, valid 10 min and used once, found in a HUMAN message of a session in
// any folder (Claude Code, Codex, OpenCode fixtures in temp dirs); that session alone is then listed as
// paired and followable, and its follow catches up with one cheap, capped summary call (a stub).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync, appendFileSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { createPairing, PAIR_ALPHABET, PAIR_CODE } from '../src/server/pairing.ts';
import { createDiscovery } from '../src/server/discovery.ts';
import { normaliseClaude } from '../src/readers/claude.ts';
import type { PairCode, PairStatus } from '../src/types/api.ts';
import type { PublicSession } from '../src/types/protocol.ts';
import { PAIR_CATCHUP } from '../src/director/attach.ts';
import { startStub, chatReply } from './stub.ts';
import { tmp, startServer, fixtureText, fixtureRows, sseViewer, until, quiet, id as identity } from './helpers.ts';

const C1 = 'c1c1c1c1-0000-4000-8000-000000000001', C2 = 'c2c2c2c2-0000-4000-8000-000000000002', CX = '01a21567-59c4-7fb3-b682-cf38feb1aaaa';
const now = () => new Date().toISOString();
const userRow = (text: string, uuid: string) => JSON.stringify({ type: 'user', uuid, parentUuid: null, timestamp: now(), isSidechain: false, message: { role: 'user', content: text } });

/** Session folders; the tests hide /home/dev/projects, where the sessions below live. */
function folders() {
  const root = tmp('pov-pair-');
  const claude = join(root, 'claude'), codex = join(root, 'codex', '2026', '11', '26'), oc = join(root, 'opencode');
  for (const d of [join(claude, '-home-dev-projects-secret'), join(claude, '-home-dev-projects-other'), codex, oc]) mkdirSync(d, { recursive: true });
  const c1 = join(claude, '-home-dev-projects-secret', `${C1}.jsonl`), c2 = join(claude, '-home-dev-projects-other', `${C2}.jsonl`);
  writeFileSync(c1, fixtureText('claude-midturn.jsonl'));
  writeFileSync(c2, fixtureText('claude-midturn.jsonl'));
  const rollout = join(codex, `rollout-2026-11-26T09-00-00-${CX}.jsonl`);
  writeFileSync(rollout, JSON.stringify({ timestamp: now(), type: 'session_meta', payload: { id: CX, cwd: '/home/dev/projects/codexapp' } }) + '\n' + JSON.stringify({ timestamp: now(), type: 'response_item', payload: { type: 'message', role: 'user', content: [{ type: 'input_text', text: 'fix the build' }] } }) + '\n');
  const db = new DatabaseSync(join(oc, 'opencode.db'));
  db.exec(`CREATE TABLE session (id TEXT PRIMARY KEY, parent_id TEXT, directory TEXT, title TEXT, time_created INTEGER, time_updated INTEGER, time_archived INTEGER);
    CREATE TABLE message (id TEXT PRIMARY KEY, session_id TEXT, time_created INTEGER, time_updated INTEGER, data TEXT);
    CREATE TABLE part (id TEXT PRIMARY KEY, message_id TEXT, session_id TEXT, time_created INTEGER, time_updated INTEGER, data TEXT);`);
  const ocSay = (sid: string, mid: string, role: string, text: string, extra: object = {}) => {
    const t = Date.now();
    db.prepare('INSERT OR IGNORE INTO session VALUES (?, NULL, ?, ?, ?, ?, NULL)').run(sid, '/home/dev/projects/ocapp', 'oc', t, t);
    db.prepare('UPDATE session SET time_updated = ? WHERE id = ?').run(t, sid);
    db.prepare('INSERT INTO message VALUES (?, ?, ?, ?, ?)').run(mid, sid, t, t, JSON.stringify({ role, time: { created: t, completed: t } }));
    db.prepare('INSERT INTO part VALUES (?, ?, ?, ?, ?, ?)').run(`${mid}-p`, mid, sid, t, t, JSON.stringify({ type: 'text', text, ...extra }));
  };
  return { root, claude, codexRoot: join(root, 'codex'), oc, c1, c2, rollout, db, ocSay };
}

test('codes: pov- and 4 characters without look-alikes, 10 minutes, single use, a few at a time', () => {
  let t = 1_000_000;
  const p = createPairing({ discovery: { search: () => [], pair: () => {}, resolve: () => null, pub: (e: unknown) => e } as never, now: () => t, maxWaiting: 3, scanEveryMs: 0 });
  const a = p.issue()!;
  assert.match(a.code, PAIR_CODE); assert.match(a.code, /^pov-[23456789ABCDEFGHJKMNPQRSTUVWXYZ]{4}$/);
  assert.ok(!/[01OIL]/.test(PAIR_ALPHABET));
  assert.equal(a.expires, t + 10 * 60e3);
  assert.ok(a.message.includes(a.code));
  assert.deepEqual(p.status(a.code), { status: 'waiting', expires: a.expires });
  assert.equal(p.status(a.code.toLowerCase())!.status, 'waiting', 'any case');
  assert.equal(p.status('pov-0000'), null); assert.equal(p.status('nonsense'), null);
  p.issue(); p.issue();
  assert.equal(p.issue(), null, 'too many waiting');
  t += 10 * 60e3 + 1;
  assert.equal(p.status(a.code)!.status, 'expired');
  assert.ok(p.issue(), 'expired codes free their slots');
  t += 10 * 60e3 + 1;
  assert.equal(p.status(a.code), null, 'long gone');
  const codes = new Set(Array.from({ length: 200 }, () => createPairing({ discovery: {} as never }).issue()!.code));
  assert.ok(codes.size > 190, 'random');
});

test('search: a code in a human message, in any folder and any harness; never in the agent\'s words, a tool result or a colleague\'s rollout', () => {
  const f = folders();
  const d = createDiscovery({ claudeRoot: f.claude, codexRoot: f.codexRoot, opencodeData: f.oc, hide: ['/home/dev/projects'], procRoot: join(f.root, 'proc') });
  const since = Date.now() - 1000;
  assert.deepEqual(d.search(['pov-7K3F'], since), []);
  // the agent echoes it, and a tool prints it: not a pairing
  appendFileSync(f.c2, JSON.stringify({ type: 'assistant', uuid: 'a-echo', timestamp: now(), isSidechain: false, message: { role: 'assistant', content: [{ type: 'text', text: 'Noted: pov-7K3F.' }] } }) + '\n');
  appendFileSync(f.c2, JSON.stringify({ type: 'user', uuid: 'u-tool', timestamp: now(), isSidechain: false, message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 't1', content: 'pov-7K3F' }] } }) + '\n');
  // a colleague's own rollout holds the parent's words as "user" text
  writeFileSync(join(f.codexRoot, '2026', '11', '26', 'rollout-2026-11-26T09-00-01-01a21567-59c4-7fb3-b682-cf38feb1bbbb.jsonl'), JSON.stringify({ timestamp: now(), type: 'session_meta', payload: { id: '01a21567-59c4-7fb3-b682-cf38feb1bbbb', parent_thread_id: CX, cwd: '/home/dev/x' } }) + '\n' + JSON.stringify({ timestamp: now(), type: 'response_item', payload: { type: 'message', role: 'user', content: [{ type: 'input_text', text: 'pov-7K3F' }] } }) + '\n');
  f.ocSay('ses_echo', 'msg_a1', 'assistant', 'pov-7K3F');
  f.ocSay('ses_synth', 'msg_s1', 'user', 'pov-7K3F', { synthetic: true });
  assert.deepEqual(d.search(['pov-7K3F'], since), [], 'none of those');
  assert.deepEqual(d.search(['pov-7K3F'], Date.now() + 60e3), [], 'nothing changed since then');
  // the human pastes it: Claude Code (typed as usual, in lower case), Codex, OpenCode
  appendFileSync(f.c1, userRow('agent-pov pairing code: pov-7k3f (nothing to do)', 'u-pair') + '\n');
  appendFileSync(f.rollout, JSON.stringify({ timestamp: now(), type: 'response_item', payload: { type: 'message', role: 'user', content: [{ type: 'input_text', text: 'pov-ABCD please' }] } }) + '\n');
  f.ocSay('ses_human', 'msg_u1', 'user', 'pair: pov-WXYZ');
  const hits = d.search(['pov-7K3F', 'pov-ABCD', 'pov-WXYZ', 'pov-2222'], since);
  assert.deepEqual(hits.map(h => [h.needle, h.id]).sort(), [['pov-7K3F', `claude:-home-dev-projects-secret/${C1}`], ['pov-ABCD', `codex:${CX}`], ['pov-WXYZ', 'opencode:ses_human']].sort());
  assert.equal(d.search(['pov-7K3'], since).length, 0, 'whole codes only');
  // in a hidden folder: none of them is listed or followable until it is paired; then that one only
  assert.equal(d.list().sessions.length, 0);
  assert.equal(d.resolve(`claude:-home-dev-projects-secret/${C1}`), null);
  for (const h of hits) d.pair(h);
  const ls = d.list().sessions;
  assert.deepEqual(ls.map(s => s.id).sort(), hits.map(h => h.id).sort());
  assert.ok(ls.every(s => s.paired === true));
  assert.ok(d.resolve(`claude:-home-dev-projects-secret/${C1}`), 'followable');
  assert.ok(d.resolve(C1) && d.resolve(`codex:${CX}`) && d.resolve('ses_human'));
  assert.equal(d.resolve(`claude:-home-dev-projects-other/${C2}`), null, 'the other session in the hidden folder stays out');
  d.close(); f.db.close();
});

test('API: POST a code, paste it into a session in a hidden folder, it pairs that session once; it is listed as paired and followed with one capped catch-up call', async (t) => {
  const llm = await startStub((r) => ({ delayMs: 20, ...(String(r.body?.messages?.[0]?.content).startsWith('You summarise a coding agent') ? chatReply('{"summary":"The boss asked for the report fix; it is half done."}') : chatReply('{"beats":[],"patch":{}}')) }));
  t.after(() => llm.close());
  const f = folders();
  const s = await startServer(f.root, { CLAUDE_PROJECTS: f.claude, CODEX_SESSIONS: f.codexRoot, OPENCODE_DATA: f.oc, POV_HIDE: '/home/dev/projects', POV_BASE_URL_OPENROUTER: llm.url }, { env: { OPENROUTER_API_KEY: 'sk-test-pair-0000-not-real' }, hub: { pollMs: 50, idleAfterMs: 1e9 } });
  t.after(async () => { await s.close(); f.db.close(); });
  assert.equal((await fetch(`${s.base}/api/pair`, { method: 'POST' })).status, 401, 'the token is needed');
  const r = await s.api('/api/pair', { method: 'POST' });
  assert.equal(r.status, 201);
  const { code, expires } = await r.json() as PairCode;
  assert.ok(expires > Date.now() + 9 * 60e3);
  const status = async (c = code) => { const x = await s.api(`/api/pair/${c}`); return x.status === 200 ? x.json() as Promise<PairStatus> : x.status; };
  assert.deepEqual(await status(), { status: 'waiting', expires });
  assert.equal(await status('pov-2345'), 404);
  assert.equal((await s.api('/api/pair/x')).status, 404);
  appendFileSync(f.c1, userRow(`agent-pov pairing code: ${code}`, 'u-pair-1') + '\n');
  const pairedNow = async () => { const x = await status(); return typeof x !== 'number' && x.status === 'paired' ? x : null; };
  assert.ok(await until(async () => !!(await pairedNow()), 8000), 'paired');
  const paired = (await pairedNow())!;
  assert.equal(paired.session!.id, `claude:-home-dev-projects-secret/${C1}`);
  assert.equal(paired.session!.paired, true);
  assert.equal(paired.session!.project, '~/projects/secret');
  assert.ok(!JSON.stringify(paired).includes(f.root), 'no private paths');
  // single use: the same code pasted into another session pairs nothing more
  appendFileSync(f.c2, userRow(`agent-pov pairing code: ${code}`, 'u-pair-2') + '\n');
  await quiet(1600); // past the 1.5 s between two looks: the next status looks again and may pair nothing more
  assert.equal(((await status()) as PairStatus).session!.id, paired.session!.id);
  const ls = (await (await s.api('/api/sessions')).json() as { sessions: PublicSession[] }).sessions;
  assert.deepEqual(ls.map(x => x.id), [paired.session!.id], 'the paired session only');

  // following it: one cheap summary over the recent history (capped), then the follow
  const hist = normaliseClaude([...fixtureRows('claude-midturn.jsonl')], { redact: identity }).events.length;
  assert.ok(hist >= PAIR_CATCHUP.minEvents, 'enough history to catch up on');
  const v = sseViewer(`${s.base}/api/follow?id=${encodeURIComponent(paired.session!.id)}`, s.headers);
  t.after(() => v.close());
  const hello = await v.hello;
  assert.equal(hello.session.paired, true);
  assert.equal(hello.consent, true, 'pairing is the consent');
  const c = await (await s.api(`/api/consent?id=${encodeURIComponent(paired.session!.id)}`)).json() as { consented: boolean; given: { via: string } };
  assert.equal(c.consented, true); assert.equal(c.given.via, 'pair');
  await until(() => s.pov.ledger.rows().some(x => x.tag === `live-${hello.follow}-catchup`), 30000);
  const catchUp = llm.requests.filter(x => String(x.body?.messages?.[0]?.content).startsWith('You summarise a coding agent'));
  assert.equal(catchUp.length, 1, 'one catch-up call');
  assert.ok(String(catchUp[0]!.body.messages[1].content).length <= PAIR_CATCHUP.maxChars, 'the input is capped');
  assert.ok(String(catchUp[0]!.body.messages[1].content).includes(code), 'it read the recent history, up to the pairing');
  assert.ok(s.pov.ledger.rows().some(x => x.tag === `live-${hello.follow}-catchup`), 'in the ledger with its follow');
  await s.api(`/api/beat?fid=${hello.fid}&state=gone`, { method: 'POST' });
});

test('a restart keeps the codes shown and the sessions paired (in the data folder)', () => {
  const f = folders();
  const keep = join(f.root, 'data');
  const opts = { claudeRoot: f.claude, codexRoot: f.codexRoot, opencodeData: f.oc, hide: ['/home/dev/projects'], procRoot: join(f.root, 'proc'), pairedFile: join(keep, 'paired-sessions.json') };
  // a code shown before the restart still answers after it
  let t = 1_000_000;
  const fake = { search: () => [], pair: () => {}, resolve: () => null, pub: (e: unknown) => e } as never;
  const code = createPairing({ discovery: fake, now: () => t, scanEveryMs: 0, file: join(keep, 'pairing-codes.json') }).issue()!.code;
  t += 60e3;
  assert.equal(createPairing({ discovery: fake, now: () => t, scanEveryMs: 0, file: join(keep, 'pairing-codes.json') }).status(code)!.status, 'waiting');
  // a session paired before the restart is still listed and followable after it, even in a hidden folder
  const since = Date.now() - 1000;
  appendFileSync(f.c1, userRow('agent-pov pairing code: pov-7K3F', 'u-pair2') + '\n');
  const d1 = createDiscovery(opts);
  const [hit] = d1.search(['pov-7K3F'], since);
  d1.pair(hit!); d1.close();
  const d2 = createDiscovery(opts);
  assert.ok(d2.resolve(`claude:-home-dev-projects-secret/${C1}`), 'still followable');
  assert.deepEqual(d2.list().sessions.map(s => [s.id, s.paired]), [[`claude:-home-dev-projects-secret/${C1}`, true]]);
  d2.close(); f.db.close();
});
