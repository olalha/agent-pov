// The home menu's pure parts: deep-link routing, the picker's states, the pairing poll, form checks, previews.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { routeFor, hrefFor } from '../src/home/route.ts';
import { groupSessions, actionsFor, metaLine, ago } from '../src/home/sessions.ts';
import { pollPair, normalisePairCode, timeLeft } from '../src/home/pair.ts';
import { parseFolders, parseUsd, parseCredits, parseModel, checkKey, serverError } from '../src/home/forms.ts';
import { personaName, personaBlurb, allBlurbs } from '../src/home/previews.ts';
import type { PublicSession } from '../../src/types/protocol.ts';

const S = (o: Partial<PublicSession>): PublicSession => ({ id: 'a', harness: 'claude', project: 'app', title: 't', mtime: 0, size: 1, state: 'ended', reason: null, ...o });

test('deep links skip the menu; anything malformed lands on the menu with a note', () => {
  assert.deepEqual(routeFor('/', ''), { kind: 'menu' });
  assert.deepEqual(routeFor('/live/abc-123', ''), { kind: 'follow', id: 'abc-123', persona: null, voice: null, autostart: false });
  assert.equal((routeFor('/live/proj%2Fsess.jsonl', '') as { id: string }).id, 'proj/sess.jsonl');
  assert.deepEqual(routeFor('/', '?follow=x1&persona=calm&autostart=1'), { kind: 'follow', id: 'x1', persona: 'calm', voice: null, autostart: true });
  assert.deepEqual(routeFor('/', '?replay=x1&t=42'), { kind: 'replay', id: 'x1', at: 42 });
  assert.deepEqual(routeFor('/', '?replay=x1&view=3'), { kind: 'replay', id: 'x1', at: 0, view: 3 }, 'one view of the session');
  assert.deepEqual(routeFor('/', '?replay=x1&view=nope'), { kind: 'replay', id: 'x1', at: 0 }, 'a bad view: the newest');
  assert.deepEqual(routeFor('/', '?pair=pov-7k3f'), { kind: 'pair', code: 'pov-7K3F' });
  assert.deepEqual(routeFor('/', '?demo'), { kind: 'demo', at: 0 });
  assert.equal(routeFor('/', '?pair=pov-0000').kind, 'menu'); // 0 is not in the alphabet
  assert.equal(routeFor('/', '?follow=a%20b').kind, 'menu');
  assert.match((routeFor('/live/%E0%A4%A', '') as { note: string }).note, /session ID/);
  assert.equal(hrefFor({ kind: 'follow', id: 'a/b', persona: null, voice: null, autostart: false }), '/live/a%2Fb');
  assert.equal(hrefFor({ kind: 'replay', id: 'x', at: 0 }), '/?replay=x');
  assert.equal(hrefFor({ kind: 'replay', id: 'x', at: 0, view: 2, full: true }), '/?replay=x&view=2&full=1');
});

test('the picker groups by state, newest first, paired first; badges and actions follow the plan', () => {
  const list = [S({ id: 'e', state: 'ended', saved: true, mtime: 5 }), S({ id: 'r', state: 'running', mtime: 1 }), S({ id: 'w1', state: 'waiting', mtime: 3 }), S({ id: 'w2', state: 'waiting', mtime: 2, paired: true }), S({ id: 'e2', state: 'ended', mtime: 9 })];
  const g = groupSessions(list);
  assert.deepEqual(g.map(x => [x.key, x.sessions.map(s => s.id)]), [['running', ['r']], ['waiting', ['w2', 'w1']], ['ended', ['e2', 'e']]]);
  assert.deepEqual(actionsFor(S({ state: 'running', saved: true })).map(a => [a.label, a.route.kind]), [['Watch live', 'follow'], ['Replay', 'replay']]);
  assert.deepEqual(actionsFor(S({ state: 'running' })).map(a => a.label), ['Watch live']);
  assert.deepEqual(actionsFor(S({ state: 'ended', saved: true })).map(a => [a.label, a.route.kind]), [['Replay', 'replay']]);
  assert.deepEqual(actionsFor(S({ state: 'ended' })).map(a => [a.label, a.route.kind]), [['Catch up', 'follow']]);
  // where it stands, in a viewer's words: never 'agent open', 'saved' or '(hooks)'
  assert.deepEqual(metaLine(S({ harness: 'codex', project: 'p', state: 'running', reason: 'working', exact: true, mtime: 0 }), 120_000), ['Codex', 'p', 'working now']);
  assert.deepEqual(metaLine(S({ state: 'running', reason: 'writing now', mtime: 0 }), 10_000), ['Claude Code', 'app', 'working now']);
  assert.deepEqual(metaLine(S({ state: 'running', reason: 'agent open', mtime: 0 }), 38 * 60_000), ['Claude Code', 'app', 'quiet for 38 min']);
  assert.deepEqual(metaLine(S({ state: 'waiting', reason: 'waiting for you', mtime: 0, paired: true }), 10_000), ['Claude Code', 'app', 'just now', 'paired']);
  assert.deepEqual(metaLine(S({ state: 'ended', saved: true, mtime: 0 }), 2 * 86400_000), ['Claude Code', 'app', '2 d ago']);
  assert.equal(ago(0, 3 * 3600_000), '3 h ago');
});

test('pairing: polls until paired, gives up when the code expires, stops when asked, retries hiccups', async () => {
  const session = S({ id: 'paired-1', paired: true, state: 'waiting' });
  let clock = 0;
  const answers: Array<() => { ok: boolean; status: number; json(): Promise<unknown> }> = [
    () => { throw new Error('offline'); },
    () => ({ ok: true, status: 200, json: async () => ({ status: 'waiting', expires: 600_000 }) }),
    () => ({ ok: true, status: 200, json: async () => ({ status: 'paired', expires: 600_000, session }) }),
  ];
  const ticks: string[] = [], urls: string[] = [];
  const deps = { fetch: async (u: string) => { urls.push(u); return answers.shift()!(); }, sleep: async (ms: number) => { clock += ms; }, now: () => clock, onTick: (s: { status: string }) => ticks.push(s.status), everyMs: 2000 };
  const r = await pollPair('pov-7K3F', 600_000, deps);
  assert.deepEqual(r, { status: 'paired', session });
  assert.deepEqual(ticks, ['waiting', 'paired']);
  assert.equal(urls[0], '/api/pair/pov-7K3F');
  // expiry: the server's own word, a 404 (forgotten), or the clock past the deadline
  assert.equal((await pollPair('pov-7K3F', 1000, { ...deps, fetch: async () => ({ ok: true, status: 200, json: async () => ({ status: 'expired', expires: 1000 }) }) })).status, 'expired');
  assert.equal((await pollPair('pov-7K3F', 1000, { ...deps, fetch: async () => ({ ok: false, status: 404, json: async () => ({}) }) })).status, 'expired');
  clock = 0;
  assert.equal((await pollPair('pov-7K3F', 1000, { ...deps, fetch: async () => ({ ok: true, status: 200, json: async () => ({ status: 'waiting', expires: 1000 }) }) })).status, 'expired');
  assert.equal((await pollPair('pov-7K3F', 1000, { ...deps, stopped: () => true })).status, 'stopped');
  assert.deepEqual(await pollPair('pov-7K3F', 1e9, { ...deps, fetch: async () => ({ ok: false, status: 401, json: async () => ({}) }) }), { status: 'error', message: 'token' });
  assert.equal(normalisePairCode(' POV-7k3f '), 'pov-7K3F');
  assert.equal(normalisePairCode('pov7k3f'), 'pov-7K3F');
  assert.equal(normalisePairCode('hello'), null);
  assert.equal(timeLeft(10 * 60_000, 1000), '9:59');
});

test('settings forms: folders, caps, models and keys, with errors in plain words', () => {
  assert.deepEqual(parseFolders('/home/me/code/app/\n\n~/work\n/home/me/code/app'), { ok: true, value: ['/home/me/code/app', '~/work'] });
  assert.match((parseFolders('code/app') as { error: string }).error, /full path/);
  assert.match((parseFolders('/') as { error: string }).error, /every session/);
  assert.deepEqual(parseUsd('$0.25'), { ok: true, value: 0.25 });
  assert.match((parseUsd('lots') as { error: string }).error, /dollars/);
  assert.match((parseUsd('80') as { error: string }).error, /\$50/);
  assert.deepEqual(parseCredits('1,000'), { ok: true, value: 1000 });
  assert.equal(parseCredits('10.5').ok, false);
  assert.deepEqual(parseModel(''), { ok: true, value: null });
  assert.deepEqual(parseModel(' deepseek/deepseek-v4.1-flash '), { ok: true, value: 'deepseek/deepseek-v4.1-flash' });
  assert.equal(parseModel('two words').ok, false);
  assert.equal(checkKey('').ok, false);
  assert.match((checkKey('sk-or v1') as { error: string }).error, /spaces/);
  assert.equal(checkKey('short').ok, false);
  assert.deepEqual(checkKey('  sk-or-v1-abcdef123456  '), { ok: true, value: 'sk-or-v1-abcdef123456' });
  assert.match(serverError(401, {}), /link it printed/);
  assert.equal(serverError(400, { errors: ['caps.narratorUsd: dollars from 0 to 50'] }), 'caps.narratorUsd: dollars from 0 to 50');
  assert.equal(serverError(404, { error: 'no such voice.' }), 'No such voice.', 'one full stop, not two');
  assert.equal(serverError(404, { error: 'no such voice' }), 'No such voice.');
  assert.equal(serverError(400, { error: 'not a valid key' }), 'Not a valid key.');
});

test('a personality\'s name comes from the data, else its id capitalised', () => {
  const d = { personas: { a: { name: 'Ay', blurb: '' } } };
  assert.equal(personaName('a', d), 'Ay');
  assert.equal(personaName('zed', d), 'Zed');
  assert.ok(personaName('grumpy') && personaName('happy'), 'the bundled data names each personality');
});

test('a blurb promises swearing only while the dev swears (Swearing on, or bleeped)', () => {
  const d = { personas: { a: { name: 'Ay', blurb: 'Plain.', blurbSwearing: 'Swears.' }, b: { name: 'Bee', blurb: 'Bee.' } } };
  assert.equal(personaBlurb('a', 'on', d), 'Swears.');
  assert.equal(personaBlurb('a', 'bleep', d), 'Swears.');
  assert.equal(personaBlurb('a', 'off', d), 'Plain.');
  assert.equal(personaBlurb('b', 'on', d), 'Bee.');
  assert.deepEqual(allBlurbs(['a', 'b'], d), ['Plain.', 'Swears.', 'Bee.']);
  for (const id of ['grumpy', 'happy']) assert.doesNotMatch(personaBlurb(id, 'off'), /\bswear/i, `${id} at off: no claim of swearing`);
  assert.match(personaBlurb('grumpy', 'bleep'), /\bSwears\b/);
});
