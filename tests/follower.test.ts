// One follower per session, shared by every viewer: it narrates while one viewer is visible, pauses
// when all are hidden or asking, stops when the last one leaves or stops beating.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { Hub, editorKeeps, type HubConfig } from '../src/server/follower.ts';
import { createDiscovery } from '../src/server/discovery.ts';
import { openStore } from '../src/server/store.ts';
import type { ServerEvents, Send, StopReason } from '../src/types/protocol.ts';
import { VOICES } from '../src/server/providers/voice.ts';
import { tmp, id, fakeNarrator, feeder, sleep, until, quiet } from './helpers.ts';

const UUID = '7d4b2c1e-0000-4000-8000-00000000abcd';
const reply = (req: { system: string }) => req.system.startsWith('You shorten chat messages') ? 'Boss wants the temperature report fixed today' : '{"beats":[{"at":0,"say":{"text":"Right then, here we go again.","p":3}}],"patch":{"summary":"working"}}';

function setup(extra: Partial<HubConfig> = {}) {
  const root = tmp();
  const dir = join(root, 'claude', '-home-dev-scratch-a');
  mkdirSync(dir, { recursive: true });
  const file = join(dir, `${UUID}.jsonl`);
  writeFileSync(file, '');
  const feed = feeder(file);
  feed.push(3); // the first ask and a reply: the session exists
  const discovery = createDiscovery({ claudeRoot: join(root, 'claude'), procRoot: join(root, 'proc') });
  const store = openStore(join(root, 'data'), { minViewingMs: 0 });
  const narrator = fakeNarrator(reply);
  const states: Array<{ event: string; at: number; follow: string }> = [];
  // these tests direct written lines: Improv on (Repertoire, the default, has its own test)
  const caps = extra.caps ?? { narratorUsd: 10, narratorUsdTotal: 10, voiceCredits: 0, voiceCreditsTotal: 0 };
  const followSettings = () => ({ boss: 'the boss' as const, caps: { narratorUsd: caps.narratorUsd, voiceCredits: caps.voiceCredits }, narrator: { provider: null, models: {} }, voice: { on: true, byPersona: {} }, speech: 'improv' as const });
  const hub = new Hub({ discovery, store, narrator: () => narrator, consent: () => true, voice: () => null, redact: id, caps: { narratorUsd: 10, narratorUsdTotal: 10, voiceCredits: 0, voiceCreditsTotal: 0 }, followSettings, pollMs: 40, gapMs: 60, summaryMs: 30, beatTimeoutMs: 60000, idleAfterMs: 1e9, routineHoldMs: 0, bossHoldMs: 60, onState: (s) => states.push(s), ...extra });
  const entry = discovery.resolve(UUID)!;
  return { hub, entry, feed, narrator, store, states };
}
/** The routine work a follower holds back for its next call (white box: a test waits for it before it goes on). */
const held = (hub: Hub, id: string): number => (hub.followers.get(id) as unknown as { heldRoutine: unknown[] } | undefined)?.heldRoutine.length ?? 0;
function viewer() {
  const got: Array<{ event: string; data: unknown }> = [];
  let closed: StopReason | null = null;
  const send: Send = (event, data) => { got.push({ event, data: structuredClone(data) }); }; // a copy, as the wire would
  return { got, send, close: (r: StopReason) => { closed = r; }, get closed() { return closed; }, of: <E extends keyof ServerEvents>(e: E) => got.filter(x => x.event === e).map(x => x.data as ServerEvents[E]) };
}

test('two viewers share one follower; one leaves, the other keeps it alive; all hidden → paused; none → stopped', async (t) => {
  const { hub, entry, feed, narrator, store, states } = setup();
  t.after(() => hub.close());
  const a = viewer(), b = viewer();
  const va = hub.join(entry, { persona: 'happy', watch: 'pageA-1', send: a.send, close: a.close });
  const vb = hub.join(entry, { persona: 'grumpy', watch: 'pageB-1', send: b.send, close: b.close });
  assert.equal(hub.followers.size, 1, 'one follower for the session');
  assert.equal(va.follower, vb.follower);
  const f = va.follower;
  assert.equal(b.of('hello')[0]!.persona, 'happy', 'the first viewer chose the persona; later ones share it');
  assert.equal(a.of('hello')[0]!.follow, b.of('hello')[0]!.follow);
  assert.ok(b.of('recap').length === 1 && b.of('cues').length >= 1, 'a late viewer gets the recap and the timeline so far');

  const since = (at: number) => narrator.calls.some(c => c.at >= at);
  feed.push(6);
  assert.ok(await until(() => narrator.calls.length > 0, 30000), 'narrating while both watch');
  assert.ok(narrator.calls.every(c => c.follow === f.id && c.tag.startsWith(`live-${f.id}-`)), 'every call tagged with the follow');

  hub.leave(va.fid, 'closed');
  assert.equal(f.stopped, false, 'the other viewer keeps it alive');
  const leftAt = Date.now();
  feed.push(6);
  assert.ok(await until(() => since(leftAt), 30000), 'still narrating for the viewer that stayed');
  assert.ok(b.of('cues').length > 1);

  hub.beat(vb.fid, 'hidden');
  assert.equal(f.paused, true, 'all hidden → paused at once');
  const pausedAt = Date.now();
  const cuesBefore = b.of('cues').length;
  feed.push(6);
  assert.ok(await until(() => b.of('cues').length > cuesBefore, 30000), 'the screen keeps reading while paused');
  await quiet(300); // a call for those rows would start within this
  assert.equal(narrator.calls.filter(c => c.at >= pausedAt).length, 0, 'no call starts during a pause');

  hub.beat(vb.fid, 'asking');
  assert.equal(f.paused, true, '"still watching?" pauses too');
  hub.beat(vb.fid, 'visible');
  assert.equal(f.paused, false);
  const resumedAt = Date.now();
  feed.push(4);
  assert.ok(await until(() => since(resumedAt), 30000), 'back to narrating');

  hub.beat(vb.fid, 'gone');
  assert.equal(b.closed, 'gone');
  assert.equal(f.stopped, true, 'the last viewer left → stopped');
  assert.equal(hub.followers.size, 0);
  const stoppedAt = Date.now();
  feed.push(6);
  await quiet(300); // a call for those rows would start within this
  assert.equal(narrator.calls.filter(c => c.at >= stoppedAt).length, 0, 'nothing starts after a stop');
  assert.deepEqual(states.map(s => s.event), ['started', 'paused', 'resumed', 'stopped']);
  assert.equal(store.writing(entry.id), false, 'the store writer is closed');

  // the same page back (a hidden tab, a dropped connection): a new follower goes on with the same view;
  // either page that watched it counts
  const c = viewer();
  const vc = hub.join(entry, { watch: 'pageB-1', send: c.send, close: c.close });
  assert.notEqual(vc.follower, f);
  hub.leave(vc.fid, 'closed');
  assert.equal(store.info(entry.id)!.takes, 1);
  assert.equal(store.episodes(entry.id).length, 1, 'one view, gone on with: no new view');
  // opened again (a new watch): a new view of its own
  const d = viewer();
  const vd = hub.join(entry, { watch: 'pageC-1', send: d.send, close: d.close });
  hub.leave(vd.fid, 'closed');
  assert.equal(store.episodes(entry.id).length, 2, 'a new view');
});

test('"Previously on…": opened again, the recap covers what happened since the last episode; its summary call waits for consent', async (t) => {
  let ok = true;
  const narrator = fakeNarrator((req) => req.system.startsWith('You summarise a coding agent') ? '{"summary":"The boss asked for more; two files changed.","lines":["The boss asked for more","Two files changed"]}' : reply(req));
  const { hub, entry, feed, store } = setup({ narrator: () => narrator, consent: () => ok });
  t.after(() => hub.close());
  const a = viewer();
  const va = hub.join(entry, { send: a.send, close: a.close });
  const saved = store.eventKeys(entry.id).size;
  feed.push(2);
  assert.ok(await until(() => store.eventKeys(entry.id).size > saved, 30000), 'the first episode saw the new rows');
  hub.leave(va.fid, 'closed');
  assert.equal(a.of('recap')[0]!.previously, undefined, 'the first episode: no "previously"');
  const ended = store.lastEpisode(entry.id)!.ended;
  // while nobody watches, the agent goes on
  feed.push(20);
  ok = false; // and consent is not (or no longer) on record for this narrator
  const b = viewer();
  hub.join(entry, { send: b.send, close: b.close });
  await quiet(300); // the follow runs without consent: no call may start
  const r = b.of('recap')[0]!;
  assert.match(r.text, /^Previously on… \(since you last watched/);
  assert.ok(r.lines.length >= 2 && r.lines.length <= 3 && r.lines.every(l => l.length <= 90), `a quick catch-up: ${r.lines.join(' | ')}`);
  assert.ok(r.previously && r.previously.since === ended && r.previously.newEvents >= 12 && r.previously.source === 'local');
  assert.equal(b.of('hello')[0]!.consent, false);
  const tagged = () => narrator.calls.filter(c => /-previously$/.test(c.tag || ''));
  assert.equal(tagged().length, 0, 'no summary call before consent');
  assert.equal(narrator.calls.filter(c => c.at > ended).length, 0, 'no call of any kind');
  ok = true; hub.consented(entry.id);
  await until(() => b.of('recap').length > 1, 30000);
  assert.deepEqual(b.of('consent'), [{ consent: true }]);
  assert.equal(tagged().length, 1, 'one summary call, after consent');
  assert.ok(!String(tagged()[0]!.user).includes('morning'), 'over the missed events only, not the first ask');
  const again = b.of('recap')[1]!;
  assert.equal(again.text, 'Previously on… The boss asked for more Two files changed');
  assert.deepEqual(again.lines, ['The boss asked for more', 'Two files changed']);
  assert.equal(again.previously!.source, 'summary');
});

test('a viewer that stops beating is dropped by the server backstop, and the follow stops', async (t) => {
  const { hub, entry, feed, narrator } = setup({ beatTimeoutMs: 250 });
  t.after(() => hub.close());
  const a = viewer();
  const v = hub.join(entry, { send: a.send, close: a.close });
  feed.push(4);
  await until(() => a.closed !== null, 30000);
  assert.equal(a.closed, 'no-heartbeat');
  assert.equal(v.follower.stopped, true);
  assert.ok(a.of('stopped').length === 0, 'the app writes the stopped event; the hub calls close');
  const after = Date.now(); feed.push(6);
  await quiet(300); // a call for those rows would start within this
  assert.equal(narrator.calls.filter(c => c.at >= after).length, 0, 'nothing starts after the backstop');
});

test('one visible viewer is enough: another hidden one does not pause the narrator', async (t) => {
  const { hub, entry } = setup();
  t.after(() => hub.close());
  const a = viewer(), b = viewer();
  const va = hub.join(entry, { send: a.send, close: a.close });
  const vb = hub.join(entry, { send: b.send, close: b.close });
  hub.beat(vb.fid, 'hidden');
  assert.equal(va.follower.paused, false);
  hub.beat(va.fid, 'asking');
  assert.equal(va.follower.paused, true);
  assert.equal(hub.beat('nope', 'visible'), false, 'an unknown viewer is refused');
});

test('caps: past the session cap the narrator stops calling and says so; the screen goes on', async (t) => {
  const { hub, entry, feed, narrator } = setup({ caps: { narratorUsd: 0.00025, narratorUsdTotal: 10, voiceCredits: 0, voiceCreditsTotal: 0 } });
  t.after(() => hub.close());
  const a = viewer();
  hub.join(entry, { send: a.send, close: a.close });
  feed.push(12);
  assert.ok(await until(() => a.of('status').some(s => s.kind === 'budget'), 30000), 'the cap is said');
  await quiet(400); // the rest of the rows are directed: no call, no second notice
  assert.ok(narrator.calls.length >= 2 && narrator.calls.length <= 4, `calls stop at the cap (${narrator.calls.length})`);
  assert.equal(a.of('status').filter(s => s.kind === 'budget').length, 1, 'said once, not at every chunk');
});

test('a notice that stays true (no narrator, a limit reached) is said once per follow, not again every 30 s', async (t) => {
  const real = Date.now.bind(Date); let skew = 0;
  t.mock.method(Date, 'now', () => real() + skew);
  const { hub, entry, feed } = setup({ narrator: () => null });
  t.after(() => hub.close());
  const a = viewer();
  hub.join(entry, { send: a.send, close: a.close });
  const off = () => a.of('status').filter(s => /^No narrator/.test(s.text));
  feed.push(4);
  assert.ok(await until(() => off().length > 0, 30000), 'said');
  for (let k = 0; k < 2; k++) {
    skew += 31000; // past the 30 s within which the same note isn't said again
    const shown = a.of('cues').length;
    feed.push(4);
    await until(() => a.of('cues').length > shown, 30000);
    await quiet(200); // the rows are directed: the note may not come again
  }
  assert.equal(off().length, 1, `said once: ${JSON.stringify(a.of('status').map(s => s.text))}`);
});

test('voice: one voice per episode: a second viewer asking for another voice hears the follow\'s voice', async (t) => {
  let n = 0;
  const say = ['Right, one more go at it.', 'Another file, another guess.', 'Tests again. Brave of us.', 'And now we wait for it.'];
  const { hub, entry, feed } = setup({
    narrator: () => fakeNarrator((req) => req.system.startsWith('You shorten chat messages') ? 'Boss wants it fixed' : `{"beats":[{"at":0,"say":{"text":"${say[n++ % say.length]}","p":3}}],"patch":{}}`),
    voice: () => ({ provider: 'elevenlabs', async tts() { await sleep(20); return { audio: Buffer.alloc(2000, 1), credits: 1, creditsSource: 'header', ms: 20 }; } }),
    caps: { narratorUsd: 10, narratorUsdTotal: 10, voiceCredits: 1000, voiceCreditsTotal: 1000 },
  });
  t.after(() => hub.close());
  const a = viewer(); const b = viewer();
  hub.join(entry, { voice: 'oliver', send: a.send, close: a.close });
  const voiced = () => a.of('cues').flatMap(c => c.lines).filter(l => l.audio);
  feed.push(2);
  assert.ok(await until(() => voiced().length > 0, 30000), 'a voiced line before the second viewer');
  const before = voiced().length;
  hub.join(entry, { voice: 'juniper', send: b.send, close: b.close });
  for (let i = 0; i < 3; i++) { feed.push(2); await sleep(150); }
  assert.ok(await until(() => voiced().length > before, 30000), 'a voiced line after it joined');
  const lines = [...a.of('cues'), ...b.of('cues')].flatMap(c => c.lines).filter(l => l.audio);
  const voices = new Set(lines.map(l => hub.clip(l.audio!.split('id=')[1])?.voice));
  assert.deepEqual([...voices], [VOICES.oliver!.id], 'every clip of the episode is in the voice the follow started with');
});

test('voice: a line goes out once, with its own clip; a failed clip → no audio, never another line\'s; screen cues never wait', async (t) => {
  let n = 0;
  const say = ['Right, one more go at it.', 'This bit will fail, surely.'];
  const { hub, entry, feed } = setup({
    narrator: () => fakeNarrator((req) => req.system.startsWith('You shorten chat messages') ? 'Boss wants it fixed' : `{"beats":[{"at":0,"say":{"text":"${say[n++ % 2]}","p":3}}],"patch":{}}`),
    voice: () => ({ provider: 'elevenlabs', async tts(req) { await sleep(150); if (/fail/.test(req.text)) throw Object.assign(new Error('stub 500'), { status: 500 }); return { audio: Buffer.alloc(2000, 1), credits: 1, creditsSource: 'header', ms: 150 }; } }),
    caps: { narratorUsd: 10, narratorUsdTotal: 10, voiceCredits: 1000, voiceCreditsTotal: 1000 },
  });
  t.after(() => hub.close());
  const v = viewer();
  hub.join(entry, { voice: 'oliver', send: v.send, close: v.close });
  for (let i = 0; i < 10; i++) { feed.push(1); await sleep(50); } // screen work keeps flushing while clips are made
  const said = () => v.of('cues').flatMap(c => c.lines);
  assert.ok(await until(() => said().some(l => /fail/.test(l.text)) && said().some(l => !/fail/.test(l.text) && l.audio), 30000), 'it narrated both kinds of line');
  await quiet(300); // a clip in the making finishes: no line may go out again
  const lines = said();
  assert.equal(new Set(lines.map(l => l.id)).size, lines.length, 'each line goes out once');
  for (const l of lines) {
    if (/fail/.test(l.text)) assert.ok(!l.audio, `no clip, no audio: ${l.id}`);
    else assert.match(l.audio!, /^\/api\/voice\?id=[0-9a-f]{32}$/, `out with its clip: ${l.id}`);
  }
  const ids = new Set(lines.filter(l => l.audio).map(l => l.audio));
  assert.equal(ids.size, 1, 'the same words, the same clip; a different text never gets it');
  for (const c of v.of('cues').flatMap(c => c.cues)) if (c.type === 'say') assert.ok(lines.some(l => l.id === c.line), 'a say cue never arrives before its line');
});

test('voice: clips are kept in the clip folder: after memory forgets them, the same address still plays', async (t) => {
  const clipDir = join(tmp(), 'clips');
  const say = ['Right, one more go at it.', 'Another file. Another guess.'];
  let n = 0;
  const { hub, entry, feed } = setup({
    clipDir,
    narrator: () => fakeNarrator((req) => req.system.startsWith('You shorten chat messages') ? 'Boss wants it fixed' : `{"beats":[{"at":0,"say":{"text":"${say[n++ % 2]}","p":3}}],"patch":{}}`),
    voice: () => ({ provider: 'elevenlabs', async tts(req) { await sleep(10); return { audio: Buffer.from(`clip:${req.text}`), credits: 1, creditsSource: 'header', ms: 10 }; } }),
    caps: { narratorUsd: 10, narratorUsdTotal: 10, voiceCredits: 1000, voiceCreditsTotal: 1000 },
  });
  t.after(() => hub.close());
  const v = viewer();
  hub.join(entry, { voice: 'oliver', send: v.send, close: v.close });
  for (let i = 0; i < 4; i++) { feed.push(1); await sleep(80); }
  const inParts = () => v.of('cues').flatMap(c => c.lines).filter(l => l.parts?.length);
  assert.ok(await until(() => inParts().length >= 1, 30000), 'voiced lines, in parts');
  const lines = inParts();
  const ids = lines.flatMap(l => l.parts!.map(p => p.audio.split('id=')[1]!));
  hub.clips.clear();
  for (const id of ids) {
    const c = hub.clip(id);
    assert.ok(c && c.buf.toString().startsWith('clip:'), `from disk: ${id}`);
    assert.equal(c!.voice, VOICES.oliver!.id, 'with what it is: the voice id');
  }
  assert.equal(hub.clip('0'.repeat(32)), null);
});

test('voice: a written line that swears has its clips timed: each part says where its swear words are, a part with none says so too', async (t) => {
  const clipDir = join(tmp(), 'clips');
  const asked: Array<{ text: string; marks?: Array<[number, number]> }> = [];
  const { hub, entry, feed } = setup({
    clipDir,
    narrator: () => fakeNarrator((req) => req.system.startsWith('You shorten chat messages') ? 'Boss wants it fixed' : '{"beats":[{"at":0,"say":{"text":"Not again. Oh, for *fuck*\'s sake.","p":3}}],"patch":{}}'),
    voice: () => ({ provider: 'elevenlabs', async tts(req) { asked.push({ text: req.text, marks: req.marks }); await sleep(10); return { audio: Buffer.from(`clip:${req.text}`), credits: 1, creditsSource: 'header', ms: 10, ...(req.marks ? { spans: [[0.4, 0.62]] as Array<[number, number]> } : {}) }; } }),
    caps: { narratorUsd: 10, narratorUsdTotal: 10, voiceCredits: 1000, voiceCreditsTotal: 1000 },
  });
  t.after(() => hub.close());
  const v = viewer();
  hub.join(entry, { voice: 'oliver', send: v.send, close: v.close });
  for (let i = 0; i < 3; i++) { feed.push(1); await sleep(80); }
  const swears = () => v.of('cues').flatMap(c => c.lines).find(l => l.parts?.length && /\*fuck\*/.test(l.text));
  assert.ok(await until(() => !!swears(), 30000), 'the line, its swear marked in the caption');
  const line = swears();
  assert.deepEqual(line!.parts!.map(p => p.bleep), [[], [[0.4, 0.62]]], 'the clip without a swear: nothing to bleep; the one with it: where it is');
  assert.deepEqual(asked.find(a => /fuck/.test(a.text))?.marks, [[8, 12]], 'the swear word asked to be timed');
  assert.equal(asked.find(a => !/fuck/.test(a.text))?.marks, undefined, 'a clip without a swear: no timing asked');
  // the clip keeps its timing for a later line or a replay
  const id = line!.parts![1]!.audio.split('id=')[1]!;
  hub.clips.clear();
  assert.deepEqual(hub.clip(id)?.bleep, [[0.4, 0.62]]);
});

test('free mode: with no narrator, the session\'s moments get reviewed lines with their recordings (no speech is generated)', async (t) => {
  const libFile = join(tmp(), 'phrases.json');
  const take = { voice: 'oliver', fit: 'both', file: 'phrases/oliver/a3-01-oliver-2.mp3', dur: 1.1 };
  writeFileSync(libFile, JSON.stringify({
    categories: ['boss.message', 'start', 'read', 'research', 'error', 'done', 'test.run', 'wait'].map((m, i) => ({ id: `C${i}`, title: m, moments: [m] })),
    phrases: ['boss.message', 'start', 'read', 'research', 'error', 'done', 'test.run', 'wait'].map((m, i) => ({ id: `p-${i}`, category: `C${i}`, text: `[sighs] ${m}…`, caption: `${m}…`, takes: [take] })),
  }));
  process.env.POV_PHRASES = libFile;
  t.after(() => { delete process.env.POV_PHRASES; });
  let tts = 0;
  // as the server wires it: with no narrator there is nothing to consent to, so consent is never on record
  const { hub, entry, feed } = setup({ narrator: () => null, consent: (_id, n) => !!n, voice: () => ({ provider: 'elevenlabs', async tts() { tts++; throw new Error('no speech in free mode'); } }) as never });
  t.after(() => hub.close());
  const v = viewer();
  hub.join(entry, { voice: 'oliver', send: v.send, close: v.close });
  assert.equal(v.of('hello')[0]!.consent, false, 'no consent on record');
  assert.equal(v.of('hello')[0]!.voiced, true, 'the dev speaks: the prepared lines play their recordings');
  for (let i = 0; i < 8; i++) { feed.push(1); await sleep(60); }
  assert.ok(await until(() => v.of('cues').some(c => c.lines.length > 0), 30000), 'a reviewed line for a moment');
  await quiet(300); // the last rows are directed: not a line at every moment, no speech made
  const lines = v.of('cues').flatMap(c => c.lines);
  for (const l of lines) { assert.equal(l.audio, 'phrases/oliver/a3-01-oliver-2.mp3'); assert.equal(l.voice, 'oliver'); assert.match(l.text, /…$/); assert.doesNotMatch(l.text, /\[/, 'the caption has no tags'); }
  assert.ok(lines.length <= 2, 'now and then, not at every moment');
  assert.equal(tts, 0, 'no speech generated');
});

test('a viewer switches the personality and voice mid-follow: the same follow, the new character from the next call', async (t) => {
  const { hub, entry, feed, narrator, store } = setup();
  t.after(() => hub.close());
  const a = viewer();
  const va = hub.join(entry, { persona: 'happy', send: a.send, close: a.close });
  const directed = () => narrator.calls.filter(c => !c.system.startsWith('You shorten'));
  feed.push(4);
  assert.ok(await until(() => directed().length > 0, 30000), 'narrating before the switch');
  const before = directed().at(-1);
  assert.equal(hub.retarget('nobody', { persona: 'grumpy' }), false, 'only a known viewer can switch');
  assert.equal(hub.retarget(va.fid, { persona: 'grumpy', voice: 'oliver' }), true);
  const hellos = a.of('hello');
  assert.equal(hellos.length, 2, 'the viewers hear of it as a hello');
  assert.equal(hellos[1]!.follow, hellos[0]!.follow, 'the same follow: the screen and the clock carry on');
  assert.equal(hellos[1]!.persona, 'grumpy');
  assert.equal(hellos[1]!.voice, 'oliver');
  // the switch goes into the episode at this moment (a replay or a clip says it at the same point)
  // (a hello to the same follow resends the cues so far; the page keeps each once)
  const sw = [...new Set(a.of('cues').flatMap(c => c.cues).filter(c => c.type === 'switch').map(c => JSON.stringify(c)))].map(x => JSON.parse(x) as { persona: string; voice: string });
  assert.equal(sw.length, 1, 'one switch cue'); assert.deepEqual([sw[0]!.persona, sw[0]!.voice], ['grumpy', 'oliver']);
  feed.push(6);
  assert.ok(await until(() => directed().at(-1) !== before, 30000), 'a call after the switch');
  const after = directed().at(-1)!;
  assert.notEqual(after.system, before!.system, 'the new character speaks from the next call');
  hub.leave(va.fid, 'closed');
  assert.deepEqual(store.switches(entry.id, store.lastEpisode(entry.id)!.n).map(w => w.persona), ['grumpy'], 'saved with the view');
});

test('attach to a long history: after the catch-up the stage goes on to live or waiting (the chip never stays on "catching up")', async (t) => {
  const { hub, entry, feed } = setup();
  t.after(() => hub.close());
  feed.push(260); // a long history: one catch-up call runs (consent given in this setup)
  const a = viewer();
  hub.join(entry, { persona: 'happy', send: a.send, close: a.close });
  await until(() => { const st = a.of('stage').map(s => s.stage); return st.includes('catching-up') && ['live', 'waiting'].includes(st.at(-1)!); }, 30000);
  const stages = a.of('stage').map(s => s.stage);
  assert.ok(stages.includes('catching-up'), `the catch-up ran (${stages.join(' → ')})`);
  assert.ok(['live', 'waiting'].includes(stages.at(-1)!), `then live or waiting, last: ${stages.join(' → ')}`);
});

test('attach: the stages (the history read, then live or waiting) and the laptop shows where things stand at once', async (t) => {
  const { hub, entry, feed, narrator } = setup();
  t.after(() => hub.close());
  feed.push(9); // a history with work in it
  const a = viewer();
  hub.join(entry, { persona: 'happy', send: a.send, close: a.close });
  await until(() => ['live', 'waiting'].includes(a.of('stage').at(-1)?.stage ?? ''), 30000);
  await quiet(100); // showing where things stand may not call a model
  const stages = a.of('stage');
  assert.equal(stages[0]!.stage, 'reading', 'first: the history read');
  assert.ok(stages[0]!.events! > 0, 'with how many events');
  assert.ok(['live', 'waiting'].includes(stages.at(-1)!.stage), 'then live or waiting');
  const screen = a.of('cues').flatMap(c => c.cues).filter(c => c.type === 'shot' || c.type.startsWith('chat.'));
  assert.ok(screen.length >= 1, 'the last screen of the history shows before anything new happens');
  assert.equal(narrator.calls.filter(c => c.tag.endsWith('-summary')).length, 0, 'showing it costs no model call');
  // a late viewer is told where things stand too
  const b = viewer();
  hub.join(entry, { persona: 'happy', send: b.send, close: b.close });
  assert.deepEqual(b.of('stage').at(-1), stages.at(-1));
});

test('live: "waiting for you" rides the timeline: it goes out after the reply is on its way, for the moment the laptop has sent it; "live" with the next screen', async (t) => {
  const { ScreenQueue } = await import('../src/shared/screen-queue.ts');
  const { hub, entry, feed } = setup();
  t.after(() => hub.close());
  feed.push(2); // the first turn over, the boss asks again: the agent is at work
  const a = viewer();
  hub.join(entry, { persona: 'happy', send: a.send, close: a.close });
  const stage = () => a.of('stage').at(-1)?.stage;
  assert.ok(await until(() => stage() === 'live', 30000), 'live: the agent is at work');
  feed.push(7); // work, then the reply (its summary takes a moment)
  await until(() => a.of('cues').some(b => b.cues.some(c => c.type === 'chat.reply')), 30000);
  feed.push(1); // the turn ends
  await until(() => stage() === 'waiting', 30000);
  const order = a.got.filter(x => x.event === 'stage' || x.event === 'cues');
  const w = order.findIndex(x => x.event === 'stage' && (x.data as { stage: string }).stage === 'waiting');
  assert.ok(w > 0, 'waiting went out');
  const cues = order.slice(0, w).flatMap(x => (x.event === 'cues' ? (x.data as { cues: Array<{ t: number; type: string }> }).cues : []));
  assert.ok(cues.some(c => c.type === 'chat.reply'), 'the reply went out before the stage that follows it');
  // the reply as the page's laptop plays it: typed, then sent; the chip changes then, not when the turn ended
  const q = new ScreenQueue(); let sent = 0;
  for (const c of [...new Map(cues.map(c => [JSON.stringify(c), c])).values()].sort((x, y) => x.t - y.t)) { const p = q.place(c as never); if (p && c.type === 'chat.reply') sent = p.doneT; }
  const st = order[w]!.data as { at?: number };
  assert.ok(st.at != null && Math.abs(st.at - sent) < 0.02, `waiting at ${st.at}, the reply sent at ${sent.toFixed(2)}`);
  // the boss writes again: live, with the first new screen
  feed.push(1);
  assert.ok(await until(() => stage() === 'live', 30000), 'live again');
  const live = a.of('stage').at(-1)!;
  assert.ok(live.at != null && live.at >= st.at! - 0.01, 'live comes with a screen after the reply');
});

test('free mode needs no ElevenLabs key either: the prepared lines play, and the page may say its own (voiced, a voice key)', async (t) => {
  const { hub, entry } = setup({ narrator: () => null, consent: (_id, n) => !!n, voice: () => null });
  t.after(() => hub.close());
  const v = viewer();
  hub.join(entry, { send: v.send, close: v.close });
  const h = v.of('hello')[0]!;
  assert.equal(h.voiced, true);
  assert.ok(h.voiceKey, 'the personality\'s voice: the room\'s idle lines and reactions play in it');
});

test('"Speak the lines aloud" off: subtitles only, the prepared lines\' recordings too; Improv waits for a voice', async (t) => {
  const libFile = join(tmp(), 'phrases.json');
  const take = { voice: 'oliver', fit: 'both', file: 'phrases/oliver/a3-01-oliver-2.mp3', dur: 1.1 };
  writeFileSync(libFile, JSON.stringify({
    categories: ['boss.message', 'start', 'read', 'research', 'error', 'done', 'test.run', 'wait'].map((m, i) => ({ id: `C${i}`, title: m, moments: [m] })),
    phrases: ['boss.message', 'start', 'read', 'research', 'error', 'done', 'test.run', 'wait'].map((m, i) => ({ id: `p-${i}`, category: `C${i}`, text: `${m}…`, caption: `${m}…`, takes: [take] })),
  }));
  process.env.POV_PHRASES = libFile;
  t.after(() => { delete process.env.POV_PHRASES; });
  const off = () => ({ boss: 'the boss' as const, caps: { narratorUsd: 10, voiceCredits: 0 }, narrator: { provider: null, models: {} }, voice: { on: false, byPersona: {} }, speech: 'improv' as const });
  const { hub, entry, feed } = setup({ narrator: () => null, consent: (_id, n) => !!n, voice: () => ({ provider: 'elevenlabs', async tts() { throw new Error('no speech with the voice off'); } }) as never, followSettings: off });
  t.after(() => hub.close());
  const v = viewer();
  const vv = hub.join(entry, { voice: 'oliver', send: v.send, close: v.close });
  assert.equal(v.of('hello')[0]!.voiced, false);
  assert.equal(v.of('hello')[0]!.voiceKey, null, 'no voice: the page says no lines of its own');
  assert.equal((vv.follower as unknown as { improv: boolean }).improv, false, 'no new lines without a voice to say them');
  for (let i = 0; i < 8; i++) { feed.push(1); await sleep(60); }
  assert.ok(await until(() => v.of('cues').some(c => c.lines.length > 0), 30000), 'the prepared lines still come, as subtitles');
  await quiet(300); // the last rows are directed: none of their lines may carry a recording
  const lines = v.of('cues').flatMap(c => c.lines);
  for (const l of lines) { assert.ok(!l.audio && !l.parts, `no recording: ${l.id}`); assert.match(l.text, /…$/); }
});

test('joining a long session: the card says "Catching up…" until the summary is in; the counted recap only if the call fails', async (t) => {
  for (const fails of [false, true]) {
    const narrator = fakeNarrator((req) => {
      if (req.system.startsWith('You summarise a coding agent')) { if (fails) throw Object.assign(new Error('stub 500'), { status: 500 }); return '{"summary":"The boss asked for the report; tests pass.","lines":["Task: the temperature report","Now: the tests pass"]}'; }
      return reply(req);
    }, { delayMs: 60 });
    const { hub, entry, feed } = setup({ narrator: () => narrator });
    t.after(() => hub.close());
    feed.push(260); // a history past LONG_HISTORY events
    const a = viewer();
    hub.join(entry, { send: a.send, close: a.close });
    const first = a.of('recap')[0]!;
    assert.equal(first.pending, true); assert.deepEqual(first.lines, ['Catching up…']);
    await until(() => a.of('recap').length > 1, 30000);
    const last = a.of('recap').at(-1)!;
    assert.equal(last.pending, undefined, 'the card gets its real words');
    if (fails) assert.notDeepEqual(last.lines, ['Catching up…'], 'the counted recap when the call fails');
    else assert.deepEqual(last.lines, ['Task: the temperature report', 'Now: the tests pass']);
    hub.close();
  }
});

test('live clock: every cues batch carries the follow\'s now, so a page whose hello came late (a slow history read) keeps level with the screen', async (t) => {
  const { hub, entry, feed } = setup();
  t.after(() => hub.close());
  feed.push(9);
  // the history read takes a while (a big session file): the hello leaves only after it
  const d = hub.cfg.discovery;
  hub.cfg.discovery = { ...d, reader: (e, o) => { const r = d.reader(e, o), read = r.read.bind(r); r.read = () => { const t0 = Date.now(); while (Date.now() - t0 < 300); return read(); }; return r; } };
  const a = viewer();
  const v = hub.join(entry, { persona: 'happy', send: a.send, close: a.close });
  assert.equal(a.of('hello')[0]!.at, 0, 'the first viewer is told the timeline starts now');
  const batches = a.of('cues');
  assert.ok(batches.length && batches.every(b => typeof b.now === 'number' && b.now >= 0.29), `each batch says where the timeline is (${batches.map(b => b.now)})`);
  const shown = batches.find(b => b.cues.some(c => c.type === 'shot' || c.type.startsWith('chat.')))!;
  const screen = shown.cues.filter(c => c.type === 'shot' || c.type.startsWith('chat.'));
  assert.ok(screen.every(c => c.t >= shown.now! - 0.01 && c.t - shown.now! < 0.5), 'the current screen is placed at the now it names, not 0.3 s into a page clock started at the hello');
  // later batches and a late viewer's catch-up carry it too, never going back
  feed.push(4);
  assert.ok(await until(() => a.of('cues').length > batches.length, 30000), 'new batches');
  const nows = a.of('cues').map(c => c.now!);
  assert.ok(nows.every((n, i) => typeof n === 'number' && (i === 0 || n >= nows[i - 1]!)), 'every batch is stamped, in order');
  const b = viewer();
  hub.join(entry, { persona: 'happy', send: b.send, close: b.close });
  assert.ok(b.of('cues')[0]!.now! >= nows.at(-1)!, 'a late viewer\'s catch-up is stamped too');
  assert.ok(Math.abs(v.follower.stamp() - v.follower.now()) < 0.01, 'pings carry the same clock (app.ts sends follower.stamp())');
});

test('the agent thinking: its turn goes on with nothing running and nothing new → one "thinking…" strip on the laptop; none while a command runs or the boss is waited on', async (t) => {
  /** A follow given `rows` more rows; the "thinking…" strips it has shown so far. */
  const follow = (rows: number) => {
    const { hub, entry, feed } = setup({ thinkAfterMs: 150 });
    t.after(() => hub.close());
    const a = viewer();
    hub.join(entry, { persona: 'happy', send: a.send, close: a.close });
    feed.push(rows);
    return () => a.of('cues').flatMap(c => c.cues).filter(c => c.type === 'think');
  };
  const mid = follow(6); // a new ask, a command and its result: the agent is at work, nothing runs
  assert.ok(await until(() => mid().length > 0, 30000), 'a quiet stretch mid-turn shows it');
  const running = follow(5), over = follow(1);
  await quiet(500); // well past the 150 ms of quiet: no second strip, and none for the other two
  assert.equal(mid().length, 1, 'once per quiet stretch');
  assert.ok(Number(mid()[0]!.since) >= 0, 'its counter starts from the agent\'s last move');
  assert.equal(running().length, 0, 'a command still running shows as running, not thinking');
  assert.equal(over().length, 0, 'the turn is over: waiting, not thinking');
});

test('pace: routine work within a minute of the dev\'s last line makes no call; it rides along with the next one', async (t) => {
  const { hub, entry, feed, narrator } = setup({ routineQuietMs: 60000, improvDryRun: true }); // written lines without a voice (test switch)
  t.after(() => hub.close());
  const a = viewer();
  hub.join(entry, { persona: 'happy', send: a.send, close: a.close });
  const chunkCalls = () => narrator.calls.filter(c => /-c\d+$/.test(c.tag));
  feed.push(2); // the turn ends (a call, a line), the boss asks again (a call)
  await until(() => chunkCalls().length >= 2 && a.of('cues').some(c => c.lines.length > 0), 30000);
  const before = chunkCalls().length;
  feed.push(4); // two commands that worked: routine
  assert.ok(await until(() => held(hub, entry.id) > 0, 30000), 'the routine work is held');
  await quiet(200); // and no call starts for it
  assert.equal(chunkCalls().length, before, 'no call for routine work right after a line');
  feed.push(4); // the agent's reply and the end of the turn: a call, with the commands in it
  await until(() => chunkCalls().length > before + 1, 30000);
  const next = chunkCalls()[before]!.user.split('## Now')[1] ?? '';
  assert.match(next, /EXECUTE/, 'the held commands are in the next call');
  assert.match(next, /replied|REPLY|turn over/i, 'with what came after them');
  assert.match(next, /Earlier in this stretch \(on screen a while ago[^]*EXECUTE[^]*\nNow:\n[^]*(REPLY|turn over)/, 'the held work is background, what is new comes after "Now:"');
});

test('the editor: a written line it hears as annoying never plays, a smile plays, a flat one soon after another gets one rewrite, heard again', async (t) => {
  const lines = ['The ledger has opinions about this.', 'Temperatures. In a config file. Bold.', 'Fine, Celsius it is, then.'];
  const verdicts = ['annoying', 'smile', 'flat'];
  let k = 0, v = 0;
  const ed = fakeNarrator((req) => req.system.startsWith('You edit a comedy voice-over')
    ? JSON.stringify({ verdict: verdicts[Math.min(v++, verdicts.length - 1)], why: 'test' })
    : req.system.startsWith('You shorten chat messages') ? 'Boss wants the temperature report fixed today'
    : req.tag.endsWith('-rewrite') ? JSON.stringify({ beats: [{ at: 0, say: { text: 'The config had one job. One.', p: 2 } }] })
    : JSON.stringify({ beats: [{ at: 0, say: { text: lines[Math.min(k++, lines.length - 1)], p: 2 } }] }));
  const logs: string[] = [];
  const { hub, entry, feed } = setup({ improvDryRun: true, editorRewrite: true, narrator: () => ed, log: (...m: unknown[]) => { logs.push(m.join(' ')); } });
  t.after(() => hub.close());
  const a = viewer();
  hub.join(entry, { persona: 'happy', send: a.send, close: a.close });
  const said = () => a.of('cues').flatMap(c => c.lines).map(l => l.text);
  feed.push(2); // the turn ends (line 1: annoying), the boss asks (line 2: a smile)
  await until(() => said().includes(lines[1]!), 30000);
  feed.push(4); // routine work right after a line: held
  await until(() => held(hub, entry.id) > 0, 30000);
  feed.push(4); // the reply and the end of the turn (line 3: flat, but the moment matters)
  await until(() => logs.some(l => l.includes('editor on the rewrite')), 30000);
  const played = said();
  assert.ok(!played.includes(lines[0]!), 'the annoying line never plays');
  assert.ok(played.includes(lines[1]!), 'the smile plays');
  assert.ok(logs.some(l => l.includes(`editor flat → dropped: "${lines[2]}"`)), 'a flat line soon after another does not play');
  assert.ok(ed.calls.some(c => c.tag.endsWith('-rewrite') && c.user.includes(`You wrote: "${lines[2]}". An editor heard it as flat (test)`)), 'it gets one rewrite with the editor\'s reason');
  assert.ok(logs.some(l => l.includes('editor on the rewrite flat → dropped: "The config had one job. One."')), 'the rewrite is heard again (flat again: it does not play)');
  // the decision itself
  assert.equal(editorKeeps('flat', { quiet: 20 }), false);
  assert.equal(editorKeeps('flat', { quiet: 160 }), true, 'after a long quiet a mild line beats a dead room');
  assert.equal(editorKeeps('flat', { quiet: 5, big: true }), true);
  assert.equal(editorKeeps('annoying', { quiet: 500, big: true }), false);
  assert.equal(editorKeeps('', { quiet: 0 }), true, 'no verdict: the line plays');
});

test('the planner (experimental, off by default): when the boss writes, one call sets running bits, and the writer sees them in its state', async (t) => {
  const pl = fakeNarrator((req) => req.system.startsWith('You plan the running bits')
    ? JSON.stringify({ bits: [{ bit: 'the unit nobody reads', started: 'the boss: read config.ini first', next: 'suspect the config again', payoff: 'the test passes in the right unit' }] })
    : req.system.startsWith('You shorten chat messages') ? 'Boss wants the temperature report fixed today'
    : '{"beats":[],"patch":{}}');
  const logs: string[] = [];
  const { hub, entry, feed } = setup({ improvDryRun: true, planner: true, narrator: () => pl, log: (...m: unknown[]) => { logs.push(m.join(' ')); } });
  t.after(() => hub.close());
  const a = viewer();
  hub.join(entry, { persona: 'happy', send: a.send, close: a.close });
  feed.push(2); // the boss writes: a planner call
  assert.ok(await until(() => logs.some(l => l.includes('planner: ')), 30000), 'the plan is made');
  feed.push(8); // more work and the reply: the writer's state carries the plan
  await until(() => pl.calls.some(c => /-c\d+$/.test(c.tag) && c.user.includes('planned bits')), 30000);
  assert.ok(pl.calls.some(c => /-c\d+$/.test(c.tag) && /planned bits \([^)]*\): the unit nobody reads \(started: the boss: read config\.ini first; next: suspect the config again; payoff: the test passes in the right unit\)/.test(c.user)));
  const off = setup({ improvDryRun: true }); t.after(() => off.hub.close());
  const b = viewer(); off.hub.join(off.entry, { persona: 'happy', send: b.send, close: b.close }); off.feed.push(2);
  await until(() => off.narrator.calls.some(c => /-c\d+$/.test(c.tag) && c.user.includes('BOSS: "right. temps.py is wrong')), 30000); // the call for the boss's message
  await quiet(200); // a planner call would follow it
  assert.equal(off.narrator.calls.filter(c => c.tag.endsWith('-planner')).length, 0, 'off by default');
});

test('a setup rides on a line that plays, must name what was shown, and its payoff reaches the next call when a real event settles it', async (t) => {
  let k = 0;
  const logs: string[] = [];
  const nar = fakeNarrator((req) => req.system.startsWith('You shorten chat messages') ? 'Boss wants the temperature report fixed today'
    : req.system.startsWith('You edit a comedy voice-over') ? '{"verdict":"smile","why":"t"}'
    : /-c\d+$/.test(req.tag) && k++ === 1 ? JSON.stringify({ beats: [{ at: 0, say: { text: 'temps.py. Of course it is temps.py.', p: 2 }, setup: { about: 'temps.py', bet: 'the next command shows it is still wrong', until: 'command.done' } }] })
    : /-c\d+$/.test(req.tag) && k === 1 ? JSON.stringify({ beats: [{ at: 0, say: { text: 'A ghost in the database.', p: 2 }, setup: { about: 'the haunted database', bet: 'it haunts us', until: 'command.done' } }] })
    : '{"beats":[],"patch":{}}');
  const { hub, entry, feed } = setup({ improvDryRun: true, narrator: () => nar, log: (...m: unknown[]) => { logs.push(m.join(' ')); } });
  t.after(() => hub.close());
  const a = viewer();
  hub.join(entry, { persona: 'happy', send: a.send, close: a.close });
  feed.push(2); // the turn ends (a line naming nothing shown: its setup is refused), the boss asks about temps.py (a grounded setup)
  await until(() => logs.some(l => l.includes('setup planted')), 30000);
  assert.ok(logs.some(l => l.includes('setup not planted') && l.includes('haunted database')), 'a setup about something never shown is refused');
  assert.ok(logs.some(l => l.includes('setup planted: "the next command shows it is still wrong" until command.done')));
  feed.push(4); feed.push(4); // commands finish (the payoff), then the reply and the end of the turn: a call that sees it
  await until(() => nar.calls.some(c => /-c\d+$/.test(c.tag) && c.user.includes('A SETUP PAID OFF')), 30000);
  const paid = nar.calls.find(c => /-c\d+$/.test(c.tag) && c.user.includes('A SETUP PAID OFF'))!.user;
  assert.match(paid, /A SETUP PAID OFF: at \d+:\d\d you said "temps\.py\. Of course it is temps\.py\." \(your bet: the next command shows it is still wrong\); now a command finished/);
});

test('the room: a live line about the room carries the room every visible viewer sees; none given, the mark goes', async (t) => {
  let k = 0;
  const nar = fakeNarrator((req) => req.system.startsWith('You shorten chat messages') ? 'Boss wants the temperature report fixed today'
    : req.system.startsWith('You edit a comedy voice-over') ? '{"verdict":"smile","why":"t"}'
    : /-c\d+$/.test(req.tag) ? JSON.stringify({ beats: [{ at: 0, say: { text: ['The drip in the bucket agrees with me.', 'Even the rats have left for the night.', 'Racks humming like they know something.', 'Footsteps upstairs. Someone is having fun.'][Math.min(k++, 3)], p: 2, room: true } }] })
    : '{"beats":[],"patch":{}}');
  const logs: string[] = [];
  const { hub, entry, feed } = setup({ improvDryRun: true, narrator: () => nar, log: (...m: unknown[]) => { logs.push(m.join(' ')); } });
  t.after(() => hub.close());
  const a = viewer();
  hub.join(entry, { persona: 'happy', send: a.send, close: a.close });
  const fid = a.of('hello')[0]!.fid;
  assert.equal(hub.beat(fid, 'visible', undefined, { scene: 'closet', tod: 'night' }), true);
  feed.push(2);
  await until(() => a.of('cues').some(c => c.lines.length > 0), 30000);
  const line = a.of('cues').flatMap(c => c.lines)[0]!;
  assert.equal(line.scene, 'closet'); assert.equal(line.tod, 'night');
  assert.ok(nar.calls.some(c => /-c\d+$/.test(c.tag) && c.user.includes('the room the viewer sees: a basement server closet')));
  hub.beat(fid, 'visible', undefined, { scene: 'moonbase', tod: 'night' }); // not a room the app has: no room
  const before = a.of('cues').flatMap(c => c.lines).length;
  feed.push(4); feed.push(4);
  await until(() => a.of('cues').flatMap(c => c.lines).length > before, 30000);
  const later = a.of('cues').flatMap(c => c.lines).slice(before);
  assert.ok(later.length && later.every(l => !l.scene), 'no room given: the line carries none');
});

test('Repertoire live: a written thought reaches the page as an unvoiced caption, and the narrator sees when it last had one', async (t) => {
  const nar = fakeNarrator((req) => req.system.startsWith('You shorten chat messages') ? 'Boss wants the temperature report fixed today'
    : /-c\d+$/.test(req.tag) ? '{"beats":[{"at":0,"say":{"thought":"temps.py again. It knows my name."}}]}'
    : '{"beats":[]}');
  const { hub, entry, feed } = setup({ narrator: () => nar }); // no voice: Repertoire
  t.after(() => hub.close());
  const a = viewer();
  hub.join(entry, { persona: 'happy', send: a.send, close: a.close });
  feed.push(2);
  await until(() => a.of('cues').some(c => c.lines.length > 0), 30000);
  const l = a.of('cues').flatMap(c => c.lines)[0]!;
  assert.equal(l.text, 'temps.py again. It knows my name.'); assert.equal(l.thought, true); assert.ok(!l.audio);
  feed.push(8);
  await until(() => nar.calls.some(c => /-c\d+$/.test(c.tag) && c.user.includes('your last written thought:')), 30000);
  assert.ok(nar.calls.some(c => /-c\d+$/.test(c.tag) && /your last written thought: [\d.]+ min ago/.test(c.user)));
});

test('joining a live session: the chat already holds the boss\'s last ask (and the reply after it), quietly, before the current screen', async (t) => {
  const join = async (rows: number) => {
    const { hub, entry, feed } = setup();
    t.after(() => hub.close());
    feed.push(rows - 3); // the setup wrote the first 3 rows
    const a = viewer();
    hub.join(entry, { persona: 'happy', send: a.send, close: a.close }); // the current screen goes out with the join
    await quiet(150); // nothing may follow it: no ping, no notification
    return a.of('cues').flatMap(c => c.cues).filter(c => c.type !== 'camera');
  };
  // mid-task: the ask is in the chat, the command it led to on screen
  const mid = await join(9);
  const seeds = mid.filter(c => c.type === 'chat.seed') as Array<{ who: string; text: string; t: number }>;
  assert.deepEqual(seeds.map(s => s.who), ['boss'], 'the boss\'s last ask, no reply yet');
  assert.match(seeds[0]!.text, /temps\.py is wrong/);
  const shot = mid.find(c => c.type === 'shot')!;
  assert.ok(shot && shot.t >= seeds[0]!.t, 'then the current screen');
  assert.ok(!mid.some(c => c.type === 'chat.boss' || c.type === 'notify' || (c.type === 'sfx' && /ping/.test(String((c as { name?: string }).name)))), 'no ping, no notification');
  // the turn is over: the reply is the current screen, the ask before it is already there
  const done = await join(13);
  assert.deepEqual(done.filter(c => c.type === 'chat.seed').map(c => (c as { who: string }).who), ['boss']);
  assert.ok(done.some(c => c.type === 'chat.reply'), 'the reply shows as now');
});

test('a callback chance is used up once a line plays while it is on offer', async (t) => {
  let k = 0;
  const nar = fakeNarrator((req) => req.system.startsWith('You shorten chat messages') ? 'Boss wants the temperature report fixed today'
    : req.system.startsWith('You edit a comedy voice-over') ? '{"verdict":"smile","why":"t"}'
    : /-c\d+$/.test(req.tag) ? JSON.stringify({ beats: [{ at: 0, say: { text: ['temps.py. Of course it is temps.py.', 'And there it is again, the little rascal.', 'Config first, the boss said. Fine.', 'Celsius, apparently, is a lifestyle.', 'The report will have opinions.'][Math.min(k++, 4)], p: 2 } }] })
    : '{"beats":[]}');
  const { hub, entry, feed } = setup({ improvDryRun: true, routineQuietMs: 0, narrator: () => nar });
  t.after(() => hub.close());
  const a = viewer();
  hub.join(entry, { persona: 'happy', send: a.send, close: a.close });
  const chunkCalls = () => nar.calls.filter(c => /-c\d+$/.test(c.tag));
  // the session in four parts, each once the narrator has taken up the one before
  for (const rows of [2, 4, 4, 6]) { const n = chunkCalls().length; feed.push(rows); await until(() => chunkCalls().length > n, 30000); }
  await until(() => chunkCalls().length >= 6, 30000);
  const offered = chunkCalls().filter(c => c.user.includes('A CALLBACK CHANCE'));
  assert.ok(offered.length >= 1, 'temps.py came back: a callback chance');
  assert.equal(offered.length, 1, 'offered once: the line that played with it used it up');
});

test("Improv's voice model follows Settings: a model that performs cues keeps [sighs] in what is spoken and the narrator may write them; Flash, the default, drops them and the narrator is told not to", async (t) => {
  const run = async (improvModel: string) => {
    const nar = fakeNarrator((req) => req.system.startsWith('You shorten chat messages') ? 'Boss wants the temperature report fixed today'
      : req.system.startsWith('You edit a comedy voice-over') ? '{"verdict":"smile","why":"t"}'
      : /-c\d+$/.test(req.tag) ? JSON.stringify({ beats: [{ at: 0, say: { text: '[sighs] Fine. It works, apparently.', p: 2 } }] })
      : '{"beats":[],"patch":{}}');
    const followSettings = () => ({ boss: 'the boss' as const, caps: { narratorUsd: 10, voiceCredits: 0 }, narrator: { provider: null, models: {} }, voice: { on: true, byPersona: {} }, speech: 'improv' as const, improvModel });
    const { hub, entry, feed } = setup({ improvDryRun: true, narrator: () => nar, followSettings });
    t.after(() => hub.close());
    const a = viewer();
    hub.join(entry, { persona: 'happy', send: a.send, close: a.close });
    feed.push(2);
    await until(() => a.of('cues').some(c => c.lines.some(l => /works/.test(l.text))), 30000);
    const line = a.of('cues').flatMap(c => c.lines).find(l => /works/.test(l.text))!;
    const sys = nar.calls.find(c => /-c\d+$/.test(c.tag))!.system;
    hub.close();
    return { speak: String(line.speak ?? ''), sys };
  };
  const v3 = await run('eleven_v3'), flash = await run(''), unknown = await run('no_such_model');
  assert.match(v3.speak, /\[sighs\]/, 'v3 performs the cue'); assert.match(v3.sys, /Audio tags \(\[sighs\]/);
  assert.doesNotMatch(flash.speak, /\[sighs\]/, 'Flash: the cue goes'); assert.match(flash.sys, /## Delivery: the voice reads only words/);
  assert.doesNotMatch(unknown.speak, /\[sighs\]/, 'an unknown model speaks as the default'); assert.match(unknown.sys, /the voice reads only words/);
});
