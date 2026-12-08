// The end-to-end check, spending nothing: a local stub LLM (OpenRouter-shaped) and a stub ElevenLabs,
// a recorded session fed line by line into a temp sessions folder, the real server in-process, and two
// SSE viewers. One closes, one hides, then all go. The ledger must show no call started during a pause
// or after a stop. What must happen is waited for with a deadline sized for a slow, busy machine (a CI runner
// running every test file at once); only what must NOT happen gets a fixed quiet window.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { createPovServer } from '../src/server/server.ts';
import { configFromEnv } from '../src/server/config.ts';
import type { ServerEvents } from '../src/types/protocol.ts';
import type { LedgerRow } from '../src/server/ledger.ts';
import { clipId, type ClipMeta } from '../src/server/providers/voice.ts';
import { startStub, chatReply } from './stub.ts';
import { tmp, feeder, sseViewer, until, quiet } from './helpers.ts';

const UUID = '5e5e5e5e-1111-4222-8333-444444444444';
const FAKE_LLM_KEY = 'sk-test-llm-0000-not-real', FAKE_VOICE_KEY = 'el-test-voice-0000-not-real';

test('e2e: two viewers, one closes, one hides, then all go — nothing starts in a pause or after a stop', { timeout: 180000 }, async (t) => {
  const root = tmp('pov-e2e-');
  // the stubs: an OpenRouter-shaped LLM (a narrator line per chunk, a short line per chat summary) and ElevenLabs
  // a different line each time (a repeated line would reuse its clip: content-addressed, no new call)
  const tails = ['of all things', 'once more', 'and again', 'still', 'honestly', 'somehow', 'apparently', 'naturally', 'right on cue', 'as ever', 'who knew', 'bless it'];
  let said = 0;
  const llm = await startStub((r) => ({ delayMs: 60, ...(String(r.body?.messages?.[0]?.content).startsWith('You shorten chat messages') ? chatReply('The boss wants the temperature report fixed today', { prompt_tokens: 380, completion_tokens: 12, cost: 0.00006 }) : chatReply(`{"beats":[{"at":0,"say":{"text":"Right then, the rounding again, ${tails[said++ % tails.length]}.","p":3},"camera":"locked"}],"patch":{"summary":"fixing temps"}}`, { prompt_tokens: 3900, completion_tokens: 150, cost: 0.0004 })) }));
  const eleven = await startStub((r) => ({ delayMs: 40, body: Buffer.alloc(16000, 1), headers: { 'character-cost': String(Math.ceil(String(r.body?.text || '').length * 0.2)) } }));
  t.after(async () => { await llm.close(); await eleven.close(); });

  // a temp sessions folder, the recording fed into it line by line as if it were happening now
  const dir = join(root, 'claude', '-home-dev-scratch-e2e');
  mkdirSync(dir, { recursive: true });
  const file = join(dir, `${UUID}.jsonl`);
  writeFileSync(file, '');
  const feed = feeder(file);
  feed.push(3);
  const feeding = setInterval(() => feed.push(1), 90);
  t.after(() => clearInterval(feeding));

  const states: Array<{ follow: string; at: number; event: string; why?: string }> = [];
  const cfg = configFromEnv({
    PORT: '0', POV_CONFIG_DIR: join(root, 'cfg'), POV_DATA: join(root, 'data'),
    CLAUDE_PROJECTS: join(root, 'claude'), CODEX_SESSIONS: 'off', OPENCODE_DATA: 'off', POV_SPEECH: 'mostly-repertoire',
    POV_BASE_URL_OPENROUTER: llm.url, POV_BASE_URL_ELEVENLABS: eleven.url,
    POV_GAP_MS: '150', POV_SUMMARY_MS: '150', POV_CAP_USD: '5', POV_CAP_USD_TOTAL: '5', POV_CAP_CREDITS: '100000', POV_CAP_CREDITS_TOTAL: '100000',
  });
  // keys come from this env object only: nothing is read from the real environment or home folder
  const pov = createPovServer(cfg, { env: { POV_MIN_VIEWING_S: '0', OPENROUTER_API_KEY: FAKE_LLM_KEY, ELEVENLABS_API_KEY: FAKE_VOICE_KEY }, backoffMs: 5, hub: { pollMs: 50, idleAfterMs: 1e9, routineHoldMs: 0, bossHoldMs: 100, onState: (s) => states.push(s) } });
  t.after(() => pov.close());
  const { port } = await pov.listen();
  const base = `http://127.0.0.1:${port}`;
  // the access token, as hooks and the command line send it (a page sends the cookie instead)
  const headers = { 'X-POV-Token': pov.token.value };
  assert.equal((await fetch(`${base}/api/sessions`)).status, 401, 'no token, no sessions');
  const beat = (fid: string, state: string) => fetch(`${base}/api/beat?fid=${fid}&state=${state}`, { method: 'POST', headers }).then(r => r.status);

  const sessions = await (await fetch(`${base}/api/sessions`, { headers })).json() as { sessions: Array<{ id: string; state: string }>; narrator: { provider: string } };
  const id = sessions.sessions[0]!.id;
  assert.equal(sessions.narrator.provider, 'openrouter');
  assert.equal(llm.requests.length + eleven.requests.length, 0, 'listing sessions calls nothing');
  // the viewer says yes in the consent pop-up (tests/consent.test.ts: without it, nothing is sent)
  assert.equal((await fetch(`${base}/api/consent`, { method: 'POST', headers: { ...headers, 'Content-Type': 'application/json' }, body: JSON.stringify({ id }) })).status, 201);

  // ---- both watch
  const A = sseViewer(`${base}/api/follow?id=${encodeURIComponent(id)}&voice=auto`, headers);
  const helloA = await A.hello;
  const B = sseViewer(`${base}/api/follow?id=${encodeURIComponent(id)}&voice=auto`, headers);
  const helloB = await B.hello;
  assert.equal(helloA.follow, helloB.follow, 'one follower, two viewers');
  assert.notEqual(helloA.fid, helloB.fid);
  assert.equal(helloB.voiced, true);
  const follow = helloA.follow;
  let stateB = 'visible';
  const beats = setInterval(() => { void beat(helloB.fid, stateB); if (!A.ended) void beat(helloA.fid, 'visible'); }, 250);
  t.after(() => clearInterval(beats));
  const calls = () => pov.ledger.rows().filter(r => r.follow === follow);
  const startedAfter = (at: number) => calls().some(r => Date.parse(r.started) > at);
  const voicedLine = () => B.of('cues').flatMap((c: ServerEvents['cues']) => c.lines).find(l => l.audio?.startsWith('/api/voice'));
  const WAIT = 30000; // generous: these waits end as soon as their condition holds
  assert.ok(await until(() => calls().length > 0, WAIT), 'narrating while both watch');
  const T = { closeA: 0, hide: 0, show: 0, gone: 0 };

  // ---- A closes its tab: B keeps the follow alive
  A.close();
  assert.ok(await until(async () => (await beat(helloA.fid, 'visible')) === 404, WAIT), 'the server saw A leave');
  T.closeA = Date.now();
  assert.ok(await until(() => startedAfter(T.closeA), WAIT), 'a call after A left');
  // a voiced line has reached B before B hides. The first line goes narrator → editor → voice; hidden before its
  // voice call starts, that call is (rightly) refused and the line stays a caption, and the stub's later lines read as
  // repeats of it and are dropped: no voiced line would ever come
  assert.ok(await until(() => !!voicedLine(), WAIT), 'a line voiced while B watches');

  // ---- B hides its tab: paused
  stateB = 'hidden'; assert.equal(await beat(helloB.fid, 'hidden'), 204); T.hide = Date.now();
  await quiet(1000); // the session goes on (a row every 90 ms): no call may start while B is hidden

  // ---- B comes back
  stateB = 'visible'; await beat(helloB.fid, 'visible'); T.show = Date.now();
  assert.ok(await until(() => startedAfter(T.show), WAIT), 'narrating again after B came back');
  const voiced = voicedLine();
  const clip = await fetch(`${base}${voiced!.audio}`, { headers });
  assert.equal(clip.status, 200); assert.equal(clip.headers.get('content-type'), 'audio/mpeg');

  // ---- all go
  clearInterval(beats);
  assert.equal(await beat(helloB.fid, 'gone'), 204); T.gone = Date.now();
  assert.ok(await until(() => B.of('stopped').length > 0, WAIT), 'B was told the follow stopped');
  // calls in flight at the stop finish and are logged (every paid request the stubs saw has its ledger row)...
  const paidNow = () => llm.requests.filter(r => r.method === 'POST').length + eleven.requests.filter(r => r.method === 'POST').length;
  assert.ok(await until(() => calls().length >= paidNow(), WAIT), 'calls in flight at the stop are logged');
  await quiet(500); // ...and none may start after it
  assert.deepEqual(B.of('stopped'), [{ reason: 'gone' }]);
  assert.equal(await beat(helloB.fid, 'visible'), 404, 'a stopped viewer is gone');

  // ---- the proof, from the ledger
  const rows: LedgerRow[] = pov.ledger.rows().filter(r => r.follow === follow);
  const ms = (s: string) => Date.parse(s);
  const ev = states.filter(s => s.follow === follow);
  const pauses: Array<[number, number]> = [];
  for (const s of ev) { if (s.event === 'paused') pauses.push([s.at, Infinity]); if ((s.event === 'resumed' || s.event === 'stopped') && pauses.length && pauses[pauses.length - 1]![1] === Infinity) pauses[pauses.length - 1]![1] = s.at; }
  const stoppedAt = ev.find(s => s.event === 'stopped')!.at;
  const startedInPause = rows.filter(r => pauses.some(([a, b]) => ms(r.started) > a && ms(r.started) < b));
  const startedAfterStop = rows.filter(r => ms(r.started) > stoppedAt);
  const loggedAfterStop = rows.filter(r => ms(r.ts) > stoppedAt);
  const afterA = rows.filter(r => ms(r.started) > T.closeA && ms(r.started) < T.hide);
  const afterShow = rows.filter(r => ms(r.started) > T.show && ms(r.started) < T.gone);
  const hhmmss = (x: number) => new Date(x).toISOString().slice(11, 23);
  t.diagnostic(`follow ${follow}: viewers A (closed ${hhmmss(T.closeA)}) and B (hidden ${hhmmss(T.hide)}, back ${hhmmss(T.show)}, gone ${hhmmss(T.gone)})`);
  t.diagnostic(`states: ${ev.map(s => `${s.event}${s.why ? `(${s.why})` : ''} ${hhmmss(s.at)}`).join(' · ')}`);
  t.diagnostic(`ledger: ${rows.length} calls (${rows.filter(r => r.kind === 'llm').length} llm, ${rows.filter(r => r.kind === 'voice').length} voice), $${rows.reduce((a, r) => a + (r.cost || 0), 0).toFixed(5)} (stub), ${rows.reduce((a, r) => a + (r.credits || 0), 0)} credits (stub)`);
  t.diagnostic(`started after A left, B visible: ${afterA.length} · started during the pause: ${startedInPause.length} · started after B came back: ${afterShow.length}`);
  t.diagnostic(`started after the stop: ${startedAfterStop.length} · logged after the stop (in flight at the stop): ${loggedAfterStop.length}`);
  t.diagnostic(`stub requests: llm ${llm.requests.length}, voice ${eleven.requests.length} (key checks included)`);

  assert.ok(rows.length > 0, 'it narrated');
  assert.ok(afterA.length > 0, 'one viewer left, the other kept the follow alive');
  assert.equal(pauses.length, 1, 'one pause: B hidden');
  assert.equal(startedInPause.length, 0, 'no call started during the pause');
  assert.ok(afterShow.length > 0, 'narrating again after B came back');
  assert.equal(startedAfterStop.length, 0, 'no call started after the stop');
  // every paid call (a POST) is in the ledger; a free key check before the follow (a GET) costs nothing and isn't
  const paid = (x: typeof llm) => x.requests.filter(r => r.method === 'POST').length;
  assert.equal(rows.length, paid(llm) + paid(eleven), 'every paid request the stubs saw is in the ledger');
  assert.ok(llm.requests.filter(r => r.method === 'POST').every(r => r.body?.provider?.data_collection === 'deny'), 'every narrator call says data_collection: deny');
  assert.ok(llm.requests.filter(r => r.method !== 'POST').every(r => r.method === 'GET' && !r.body), 'the only other request is the free key check: a GET that sends nothing');
  assert.ok(!JSON.stringify(rows).includes(FAKE_LLM_KEY) && !JSON.stringify(rows).includes(FAKE_VOICE_KEY), 'no key in the ledger');

  // ---- captions are what the dev says: every voiced line's clip holds exactly that line's spoken text, and its
  // id is the hash of what it is (so no clip can stand in for another line)
  const voicedLines = B.of('cues').flatMap((c: ServerEvents['cues']) => c.lines).filter(l => l.audio?.startsWith('/api/voice')); // made for this follow (a prepared line plays its own recording)
  let mismatches = 0;
  for (const l of voicedLines) {
    const meta = await (await fetch(`${base}${l.audio}&meta=1`, { headers })).json() as ClipMeta & { id: string };
    if (meta.text !== l.speak || clipId(meta) !== meta.id || l.audio !== `/api/voice?id=${meta.id}`) mismatches++;
  }
  const byClip = new Map<string, Set<string>>();
  for (const l of voicedLines) { const k = l.audio!; if (!byClip.has(k)) byClip.set(k, new Set()); byClip.get(k)!.add(l.speak); }
  t.diagnostic(`voiced lines: ${voicedLines.length} of ${B.of("cues").flatMap((c: ServerEvents["cues"]) => c.lines).length} lines, caption/clip mismatches: ${mismatches}, voice requests: ${eleven.requests.length}`);
  assert.equal(mismatches, 0, 'every clip says exactly its line');
  assert.ok([...byClip.values()].every(set => set.size === 1), 'one clip, one text');
  // every clip paid for reaches the page with its line (a call in flight at the stop may not)
  const spoken = new Set(voicedLines.map(l => l.speak));
  const lost = eleven.requests.filter(r => r.method === 'POST' && !spoken.has(String(r.body?.text)));
  assert.ok(lost.length <= loggedAfterStop.length, `paid clips that never reached a line: ${lost.length}`);

  // ---- the follow was saved: it replays with no calls
  const before = llm.requests.length;
  const replay = await (await fetch(`${base}/api/replay?id=${encodeURIComponent(id)}`, { headers })).json() as { meta: { replay: boolean }; cues: Array<{ type: string }>; lines: unknown[] };
  assert.equal(replay.meta.replay, true);
  assert.ok(replay.cues.some(c => c.type === 'say') && replay.lines.length > 0);
  assert.equal(replay.cues[replay.cues.length - 1]!.type, 'end');
  assert.equal(llm.requests.length, before, 'a replay makes no calls');
  // the viewing was one episode of the session, with its cost
  const eps = (await (await fetch(`${base}/api/episodes?id=${encodeURIComponent(id)}`, { headers })).json() as { episodes: Array<{ n: number; persona: string; usd: number; credits: number; started: number; ended: number }> }).episodes;
  assert.equal(eps.length, 1);
  assert.ok(eps[0]!.usd > 0 && eps[0]!.credits > 0 && eps[0]!.ended >= eps[0]!.started, 'its cost and its end');
  const listed = (await (await fetch(`${base}/api/sessions`, { headers })).json() as { sessions: Array<{ id: string; episodes: number; saved: boolean }> }).sessions.find(s => s.id === id)!;
  assert.deepEqual([listed.saved, listed.episodes], [true, 1]);
  t.diagnostic(`replay: ${replay.cues.length} cues, ${replay.lines.length} lines, no calls`);
});
