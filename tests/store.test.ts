// The session store: events + timeline saved as they stream, replayed in the timeline shape.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { join } from 'node:path';
import { openStore, splitStacked } from '../src/server/store.ts';
import { checkPatch } from '../src/server/settings.ts';
import { personaId } from '../src/shared/persona-id.ts';
import { loadPersona } from '../src/director/prompt.ts';
import type { Event } from '../src/types/events.ts';
import type { Cue } from '../src/types/timeline.ts';
import { tmp } from './helpers.ts';

const ev = (key: string, t: number): Event => ({ key, t, kind: 'tool_call', id: key, tool: 'Bash', toolKind: 'execute', title: 'ls' });

test('former personality ids (sarcastic, calm) in saved settings and saved views resolve to today\'s', () => {
  assert.deepEqual([personaId('sarcastic'), personaId('calm'), loadPersona('calm').id], ['grumpy', 'happy', 'happy']);
  const store = openStore(tmp(), { minViewingMs: 0 });
  store.begin({ id: 'codex:old', harness: 'codex', title: 'old', persona: 'calm', model: 'm' }).cues([{ t: 0, type: 'camera', shot: 'back', jump: true }]);
  assert.equal(store.replay('codex:old')!.meta.persona, 'happy');
  assert.deepEqual(checkPatch({ voice: { byPersona: { calm: 'juniper', sarcastic: null } } }).patch.voice?.byPersona, { happy: 'juniper', grumpy: null });
});

test('round trip: events (once per key), cues, lines → replay', () => {
  const store = openStore(tmp(), { minViewingMs: 0 });
  const rec = store.begin({ id: 'codex:abc', harness: 'codex', title: 'fix it', started: '2026-11-26T01:00:00Z', persona: 'happy', model: 'm' });
  rec.events([ev('a', 0), ev('b', 1)]);
  rec.events([ev('b', 1), ev('c', 2)]); // b again: kept once
  rec.update({ key: 'a', t: 0, kind: 'user_msg', text: 'fix it', summary: 'Boss wants it fixed' });
  rec.lines([{ id: 'l0', text: 'Right.', speak: 'Right.', dur: 1.2 }]);
  rec.cues([{ t: 0, type: 'camera', shot: 'back', jump: true }, { t: 0.5, type: 'say', line: 'l0', dur: 1.2 }, { t: 0.2, type: 'shot', app: 'term', head: '$ ls', lines: [] }]);
  const evs = store.events('codex:abc');
  assert.deepEqual(evs.map(e => e.key), ['a', 'b', 'c']);
  assert.equal(evs[0]!.summary, 'Boss wants it fixed');
  const r = store.replay('codex:abc')!;
  assert.equal(r.meta.persona, 'happy');
  assert.equal(r.meta.startClock, undefined, 'no story clock');
  assert.equal(r.meta.replay, true);
  assert.equal(r.lines.length, 1);
  const ts = r.cues.map(c => c.t);
  assert.deepEqual(ts, [...ts].sort((a, b) => a - b), 'sorted');
  assert.equal(r.cues[r.cues.length - 1]!.type, 'end');
  assert.ok(r.meta.duration >= 0.5 + 1.2);
  for (const c of r.cues) if (c.type === 'say') assert.ok(r.lines.some(l => l.id === c.line));
  assert.equal(store.info('codex:abc')!.events, 3);
  assert.equal(store.replay('nope'), null);
});

test('one writer per session: a second episode waits until the first is closed', () => {
  const store = openStore(tmp(), { minViewingMs: 0 });
  const a = store.begin({ id: 's', harness: 'claude', title: 't' });
  assert.equal(store.writing('s'), true);
  assert.throws(() => store.begin({ id: 's', harness: 'claude', title: 't' }), (e: NodeJS.ErrnoException) => e.code === 'BUSY');
  a.cues([{ t: 0, type: 'camera', shot: 'back' }]);
  a.close();
  assert.throws(() => a.cues([{ t: 1, type: 'camera', shot: 'back' }]), /closed/);
  assert.equal(store.writing('s'), false);
  const b = store.begin({ id: 's', harness: 'claude', title: 't' });
  assert.equal(b.episode, 2);
  b.cues([{ t: 0, type: 'camera', shot: 'back' }]); // no UNIQUE(session_id, seq) collision
  assert.equal(store.info('s')!.cues, 2);
});

test('every watch is its own view: its own replay from 0, its own length; the newest by default', () => {
  const store = openStore(tmp(), { minViewingMs: 0 });
  const a = store.begin({ id: 's', harness: 'claude', title: 't', persona: 'happy', watch: 'watchA1' });
  a.lines([{ id: 'l0', text: 'One.', speak: 'One.', dur: 1 }]);
  a.cues([{ t: 0, type: 'camera', shot: 'back' }, { t: 3, type: 'say', line: 'l0', dur: 1 }]);
  a.close();
  // the same session opened again (a new watch): a new view, from 0
  const b = store.begin({ id: 's', harness: 'claude', title: 't', persona: 'grumpy', watch: 'watchB1' });
  assert.equal(b.episode, 2); assert.equal(b.offset, 0);
  b.lines([{ id: 'l0', text: 'Two.', speak: 'Two.', dur: 1 }]);
  b.cues([{ t: 0, type: 'camera', shot: 'back' }, { t: 1, type: 'say', line: 'l0', dur: 1 }, { t: 6, type: 'shot', app: 'term', head: 'x', lines: [] }]);
  b.close();
  const says = (r: ReturnType<typeof store.replay>) => r!.cues.filter((c): c is Extract<Cue, { type: 'say' }> => c.type === 'say');
  const one = store.replay('s', { squeeze: false, view: 1 })!, two = store.replay('s', { squeeze: false, view: 2 })!;
  assert.deepEqual(one.lines.map(l => l.text), ['One.']); assert.deepEqual(two.lines.map(l => l.text), ['Two.'], 'each view its own lines');
  assert.deepEqual(says(one).map(c => [c.line, c.t]), [['l0', 3]]); assert.deepEqual(says(two).map(c => [c.line, c.t]), [['t2-l0', 1]], 'each from 0');
  assert.equal(one.meta.view, 1); assert.equal(two.meta.view, 2);
  assert.equal(one.meta.persona, 'happy', 'a view replays with its own personality (a former id read as its personality)'); assert.equal(two.meta.persona, 'grumpy');
  assert.equal(store.replay('s', { squeeze: false })!.meta.view, 2, 'the newest by default');
  assert.deepEqual(store.episodes('s').map(e => [e.n, e.length]), [[1, 4], [2, 6]], 'each its own length');
  assert.equal(store.replay('s', { view: 9 }), null);
});

test('episodes: each viewing with its start, end, personality, voice, model and cost; the saved event keys', () => {
  const store = openStore(tmp(), { minViewingMs: 0 });
  assert.equal(store.lastEpisode('e'), null);
  const t0 = Date.now();
  const a = store.begin({ id: 'e', harness: 'claude', title: 't', persona: 'happy', voice: 'juniper', model: 'm/one' });
  a.events([{ kind: 'user_msg', key: 'k1', t: 0, text: 'go' } as never, { kind: 'turn_end', key: 'k2', t: 1 } as never]);
  a.close({ usd: 0.0123, credits: 42 });
  const b = store.begin({ id: 'e', harness: 'claude', title: 't', persona: 'happy', voice: 'none', model: 'm/two' });
  b.close();
  const eps = store.episodes('e');
  assert.deepEqual(eps.map(e => [e.n, e.persona, e.voice, e.model, e.usd, e.credits]), [[1, 'happy', 'juniper', 'm/one', 0.0123, 42], [2, 'happy', 'none', 'm/two', 0, 0]]);
  assert.ok(eps.every(e => e.length === 0), 'no cues: no length');
  assert.ok(eps.every(e => e.started >= t0 && e.ended >= e.started));
  assert.equal(store.lastEpisode('e')!.n, 2);
  assert.deepEqual([...store.eventKeys('e')].sort(), ['k1', 'k2']);
});

test('replay squeezes long quiet stretches, never what is playing', () => {
  const store = openStore(tmp(), { minViewingMs: 0 });
  const rec = store.begin({ id: 'q', harness: 'claude', title: 't' });
  rec.lines([{ id: 'l0', text: 'Long line.', speak: 'Long line.', dur: 30 }]);
  rec.cues([{ t: 0, type: 'say', line: 'l0', dur: 30 }, { t: 25, type: 'shot', app: 'term', head: 'a', lines: [] }, { t: 300, type: 'shot', app: 'term', head: 'b', lines: [] }]);
  const r = store.replay('q')!;
  const shots = r.cues.filter(c => c.type === 'shot');
  assert.equal(shots[0]!.t, 25, 'inside the line: untouched');
  assert.ok(shots[1]!.t < 40, `the 4-minute wait plays short (${shots[1]!.t})`);
  assert.equal(store.replay('q', { squeeze: false })!.cues.find(c => c.t === 300)?.type, 'shot');
});

test('the same watch coming back (a dropped connection, a hidden tab) goes on with its view; a new watch is a new view', () => {
  const store = openStore(tmp(), { minViewingMs: 0 });
  const a = store.begin({ id: 's', harness: 'claude', title: 't', persona: 'grumpy', watch: 'watchA1' });
  a.lines([{ id: 'l0', text: 'One.', speak: 'One.', dur: 1 }]);
  a.cues([{ t: 0, type: 'camera', shot: 'back' }, { t: 3, type: 'say', line: 'l0', dur: 1 }]);
  a.close({ usd: 0.01, credits: 5 });
  const b = store.begin({ id: 's', harness: 'claude', title: 't', persona: 'grumpy', watch: 'watchA1' });
  assert.equal(b.episode, 1, 'the same view');
  b.watch('watchC1'); // another page watching along
  b.lines([{ id: 'l0', text: 'Two.', speak: 'Two.', dur: 1 }]);
  b.cues([{ t: 1, type: 'say', line: 'l0', dur: 1 }]);
  b.close({ usd: 0.02, credits: 1 });
  assert.equal(store.episodes('s').length, 1, 'one view');
  assert.deepEqual([store.episodes('s')[0]!.usd, store.episodes('s')[0]!.credits], [0.03, 6], 'its cost is both parts');
  const tl = store.replay('s', { squeeze: false })!;
  assert.deepEqual(tl.lines.map(l => l.text), ['One.', 'Two.'], 'both parts, the lines of the second named apart');
  assert.ok(tl.cues.filter(c => c.type === 'say').every((c, i, all) => i === 0 || c.t > all[i - 1]!.t), 'the second part comes after');
  const c = store.begin({ id: 's', harness: 'claude', title: 't', watch: 'watchC1' }); assert.equal(c.episode, 1, 'the page that watched along goes on too'); c.close();
  const d = store.begin({ id: 's', harness: 'claude', title: 't', watch: 'watchD1' }); assert.equal(d.episode, 2, 'a new watch: a new view'); d.close();
  const e = store.begin({ id: 's', harness: 'claude', title: 't' }); assert.equal(e.episode, 3, 'no watch id: a new view'); e.close();
});

test('a viewing of a moment (a click and straight back) is not kept; a longer one is', () => {
  const store = openStore(tmp(), { minViewingMs: 15e3 });
  const a = store.begin({ id: 's', harness: 'claude', title: 't', persona: 'grumpy' });
  a.lines([{ id: 'l0', text: 'One.', speak: 'One.', dur: 1 }]);
  a.cues([{ t: 0, type: 'camera', shot: 'back' }, { t: 1, type: 'say', line: 'l0', dur: 1 }]);
  a.close();
  assert.equal(store.episodes('s').length, 0, 'nothing kept');
  assert.equal(store.replay('s', { squeeze: false })?.lines.length ?? 0, 0, 'no lines kept');
  const kept = openStore(tmp(), { minViewingMs: 0 });
  const b = kept.begin({ id: 's', harness: 'claude', title: 't', persona: 'grumpy' });
  b.cues([{ t: 0, type: 'camera', shot: 'back' }]); b.close();
  assert.equal(kept.episodes('s').length, 1, 'kept when long enough');
});

test('an older store: the stacked timeline splits into its views, each with its own cues, lines, cost, clips; a star goes to the newest', () => {
  const dir = tmp(), db = new DatabaseSync(join(dir, 'sessions.db'));
  // the old tables: no view columns; three follows stacked (the second with a reconnect 1 s after it)
  db.exec(`CREATE TABLE sessions (id TEXT PRIMARY KEY, harness TEXT, title TEXT, started TEXT, last_seen INTEGER, persona TEXT, voice TEXT, model TEXT, takes INTEGER DEFAULT 0, duration REAL DEFAULT 0, start_clock TEXT);
    CREATE TABLE events (session_id TEXT, seq INTEGER, key TEXT, json TEXT, PRIMARY KEY (session_id, key));
    CREATE TABLE cues (session_id TEXT, seq INTEGER, json TEXT, PRIMARY KEY (session_id, seq));
    CREATE TABLE lines (session_id TEXT, id TEXT, json TEXT, PRIMARY KEY (session_id, id));
    CREATE TABLE episodes (session_id TEXT, n INTEGER, started INTEGER, ended INTEGER, persona TEXT, voice TEXT, model TEXT, usd REAL DEFAULT 0, credits INTEGER DEFAULT 0, PRIMARY KEY (session_id, n));
    CREATE TABLE stars (session_id TEXT PRIMARY KEY, at INTEGER);
    CREATE TABLE saved_clips (id TEXT PRIMARY KEY, session_id TEXT, name TEXT, start REAL, end REAL, created INTEGER);`);
  db.prepare("INSERT INTO sessions VALUES ('s', 'claude', 't', null, 1, 'grumpy', 'oliver', 'm', 3, 15, null)").run();
  const cues: Array<Record<string, unknown>> = [
    { t: 0, type: 'camera', shot: 'back', jump: true }, { t: 2, type: 'shot', app: 'term', head: 'a', lines: [] }, { t: 3, type: 'say', line: 'l0', dur: 1 },
    { t: 6, type: 'camera', shot: 'back', jump: true }, { t: 7, type: 'say', line: 't2-l0', dur: 1 },
    { t: 9, type: 'camera', shot: 'back', jump: true }, { t: 10, type: 'say', line: 't2rabc-l0', dur: 1 },
    { t: 13, type: 'camera', shot: 'back', jump: true }, { t: 15, type: 'shot', app: 'term', head: 'b', lines: [] },
  ];
  cues.forEach((c, i) => db.prepare('INSERT INTO cues VALUES (?, ?, ?)').run('s', i, JSON.stringify(c)));
  for (const id of ['l0', 't2-l0', 't2rabc-l0']) db.prepare('INSERT INTO lines VALUES (?, ?, ?)').run('s', id, JSON.stringify({ id, text: id, speak: id, dur: 1 }));
  [[1, 0.01, 0], [2, 0.02, 3], [3, 0, 0]].forEach(([n, usd, cr]) => db.prepare("INSERT INTO episodes VALUES ('s', ?, ?, ?, 'grumpy', 'oliver', 'm', ?, ?)").run(n!, n! * 1000, n! * 1000 + 500, usd!, cr!));
  db.prepare("INSERT INTO saved_clips VALUES ('c1', 's', 'part', 6.5, 8, 1)").run();
  db.prepare("INSERT INTO stars VALUES ('s', 5)").run();
  db.close();
  const store = openStore(dir, { minViewingMs: 0 });
  const eps = store.episodes('s');
  assert.deepEqual(eps.map(e => [e.n, e.length, e.usd, e.credits]), [[1, 4, 0.01, 0], [2, 5, 0.02, 3], [3, 2, 0, 0]], 'three views, each its own length and cost');
  const tl = (n: number) => store.replay('s', { squeeze: false, view: n })!;
  assert.deepEqual(tl(1).lines.map(l => l.id), ['l0']);
  assert.deepEqual(tl(2).lines.map(l => l.id).sort(), ['t2-l0', 't2rabc-l0'], 'a reconnect stays in its view');
  assert.deepEqual(tl(2).cues.filter(c => c.type === 'say').map(c => c.t), [1, 4], 'from 0 on its own times');
  assert.deepEqual(tl(3).cues.filter(c => c.type === 'shot').map(c => c.t), [2]);
  assert.deepEqual(store.savedClips().map(c => [c.view, c.start, c.end]), [[2, 0.5, 2]], 'a clip moves to its view, on its times');
  assert.deepEqual([...store.starred()], ['s#3'], 'the starred session: its newest view');
  // opened again: nothing to split twice
  store.close(); assert.deepEqual(openStore(dir, { minViewingMs: 0 }).episodes('s').map(e => e.length), [4, 5, 2]);
});

test('splitStacked: starts that do not add up keep one view (nothing lost)', () => {
  const cues = [{ seq: 0, t: 0, type: 'camera', jump: true }, { seq: 1, t: 1, type: 'say', line: 'l0', dur: 1 }, { seq: 2, t: 4, type: 'camera', jump: true }, { seq: 3, t: 5, type: 'say', line: 't2-l0', dur: 1 }];
  assert.ok(splitStacked(cues, ['l0', 't2-l0'], [1, 2]), 'two follows, two views');
  assert.equal(splitStacked(cues, ['l0', 't2-l0'], [1, 2, 3]), null, 'three rows, two starts');
  assert.equal(splitStacked(cues.map(c => (c.line === 't2-l0' ? { ...c, line: 't3-l0' } : c)), ['l0', 't3-l0'], [1, 2]), null, 'a line in the wrong view');
});

test('stars, clips and forgetting: each belongs to one view', () => {
  const store = openStore(tmp(), { minViewingMs: 0 });
  for (const w of ['watchA1', 'watchB1']) { const r = store.begin({ id: 's', harness: 'claude', title: 't', watch: w }); r.lines([{ id: 'l0', text: w, speak: w, dur: 1 }]); r.cues([{ t: 0, type: 'say', line: 'l0', dur: 1 }]); r.close(); }
  store.star('s', 1, true);
  const clip = store.addClip({ session: 's', view: 1, name: 'first', start: 0, end: 1 });
  store.addClip({ session: 's', view: 2, name: 'second', start: 0, end: 1 });
  assert.deepEqual([...store.starred()], ['s#1']);
  assert.equal(clip.view, 1);
  assert.equal(store.removeView('s', 9), null, 'no such view');
  store.removeView('s', 1);
  assert.deepEqual(store.episodes('s').map(e => e.n), [2], 'the other view stays');
  assert.deepEqual([...store.starred()], [], 'its star goes'); assert.deepEqual(store.savedClips().map(c => c.name), ['second'], 'its clips go');
  assert.equal(store.replay('s', { view: 1 }), null);
  assert.deepEqual(store.replay('s', { view: 2 })!.lines.map(l => l.text), ['watchB1']);
  assert.equal(store.info('s')!.lines, 1);
  const n = store.begin({ id: 's', harness: 'claude', title: 't', watch: 'watchC1' }); assert.equal(n.episode, 3, 'numbers are not reused'); n.close();
});

test('a view lasts as long as it was watched: a quiet last stretch is kept (full), shorter with the waits skipped', () => {
  const store = openStore(tmp(), { minViewingMs: 0 });
  const rec = store.begin({ id: 's', harness: 'claude', title: 't', watch: 'watchA1' });
  rec.cues([{ t: 0, type: 'shot', app: 'term', head: 'a', lines: [] }, { t: 20, type: 'shot', app: 'term', head: 'b', lines: [] }]);
  rec.close(undefined, 600); // the viewer stayed ten minutes; the agent went quiet after 20 s
  assert.equal(store.episodes('s')[0]!.length, 600);
  const full = store.replay('s', { squeeze: false })!, short = store.replay('s')!;
  assert.ok(full.meta.duration >= 600, `full: ${full.meta.duration}`);
  assert.ok(short.meta.duration < 120, `the waits skipped: ${short.meta.duration}`);
  assert.equal(full.cues.filter(c => c.type === 'watched').length, 1);
});
