// The Library's server side: saved sessions with their views, a star, kept clips (a name and a time range
// on the replay), and the replay in real time (full=1) or with the long waits shorter.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { openStore } from '../src/server/store.ts';
import { tmp, startServer } from './helpers.ts';

test('the Library: each view listed on its own (newest first), a star and a clip per view, a view forgotten; bad input refused', async (t) => {
  const root = tmp();
  // a saved session watched twice (written before the server opens the same data folder)
  const st = openStore(join(root, 'data'), { minViewingMs: 0 });
  const rec = st.begin({ id: 'codex:lib1', harness: 'codex', title: 'fix the totals', started: '2026-11-26T01:00:00Z', persona: 'happy', voice: 'oliver', model: 'm', watch: 'page-one' });
  rec.cues([{ t: 1, type: 'say', text: 'hi' } as never, { t: 90, type: 'say', text: 'still here' } as never]);
  rec.close();
  const again = st.begin({ id: 'codex:lib1', harness: 'codex', title: 'fix the totals', persona: 'grumpy', voice: 'oliver', model: 'm', watch: 'page-two' });
  again.cues([{ t: 0, type: 'shot', app: 'term', head: 'x', lines: [] }, { t: 30, type: 'shot', app: 'term', head: 'y', lines: [] }]);
  again.close();
  st.close();
  const s = await startServer(root);
  t.after(() => s.close());

  type Lib = { sessions: Array<{ id: string; views: Array<{ n: number; persona: string; length: number; starred: boolean }> }>; clips: Array<{ name: string; view: number }> };
  let lib = await (await s.api('/api/library')).json() as Lib;
  assert.equal(lib.sessions.length, 1); assert.equal(lib.sessions[0]!.id, 'codex:lib1');
  assert.deepEqual(lib.sessions[0]!.views.map(v => [v.n, v.persona, v.length, v.starred]), [[2, 'grumpy', 30, false], [1, 'happy', 90, false]], 'each view, newest first, its own length');

  assert.equal((await s.api('/api/star', { method: 'POST', body: { id: 'codex:lib1', view: 1, on: true } })).status, 200);
  assert.equal((await s.api('/api/star', { method: 'POST', body: { id: 'codex:lib1', view: 7, on: true } })).status, 404, 'no such view');
  assert.equal((await s.api('/api/star', { method: 'POST', body: { id: 'codex:nope', view: 1, on: true } })).status, 404);
  lib = await (await s.api('/api/library')).json() as Lib;
  assert.deepEqual(lib.sessions[0]!.views.map(v => v.starred), [false, true], 'the star is that view\'s');

  const add = await s.api('/api/clips', { method: 'POST', body: { id: 'codex:lib1', view: 1, name: 'the bit with the totals', start: 10, end: 42.5 } });
  assert.equal(add.status, 200);
  const clip = await add.json() as { id: string; name: string; view: number; start: number; end: number };
  assert.match(clip.id, /^[0-9a-f]{16}$/); assert.equal(clip.end, 42.5); assert.equal(clip.view, 1);
  assert.equal((await s.api('/api/clips', { method: 'POST', body: { id: 'codex:lib1', name: 'no view', start: 1, end: 4 } })).status, 404, 'a clip belongs to a view');
  assert.equal((await s.api('/api/clips', { method: 'POST', body: { id: 'codex:lib1', view: 1, name: 'x', start: 50, end: 40 } })).status, 400, 'end before start');
  assert.equal((await s.api('/api/clips', { method: 'POST', body: { id: 'codex:lib1', view: 1, name: '', start: 1, end: 4 } })).status, 400, 'no name');
  assert.equal((await s.api(`/api/clips?cid=${clip.id}`, { method: 'PUT', body: { name: 'totals, fixed' } })).status, 200);
  lib = await (await s.api('/api/library')).json() as typeof lib;
  assert.deepEqual((lib.clips as Array<{ name: string }>).map(c => c.name), ['totals, fixed']);
  assert.equal((await s.api(`/api/clips?cid=${clip.id}`, { method: 'DELETE' })).status, 204);
  assert.equal((await s.api(`/api/clips?cid=${clip.id}`, { method: 'DELETE' })).status, 404);

  // a view's replay: the long quiet stretch plays shorter, unless full=1; the newest without view=
  const short = await (await s.api('/api/replay?id=codex:lib1&view=1')).json() as { meta: { duration: number; view: number } };
  const full = await (await s.api('/api/replay?id=codex:lib1&view=1&full=1')).json() as { meta: { duration: number } };
  assert.ok(full.meta.duration > short.meta.duration + 30, `full ${full.meta.duration} vs short ${short.meta.duration}`);
  assert.equal(((await (await s.api('/api/replay?id=codex:lib1')).json()) as { meta: { view: number } }).meta.view, 2, 'the newest');

  // forget one view: the other stays
  assert.equal((await s.api('/api/sessions?id=codex:lib1&view=9', { method: 'DELETE' })).status, 404);
  assert.equal((await s.api('/api/sessions?id=codex:lib1&view=1', { method: 'DELETE' })).status, 200);
  lib = await (await s.api('/api/library')).json() as Lib;
  assert.deepEqual(lib.sessions[0]!.views.map(v => v.n), [2]);
  assert.equal((await s.api('/api/replay?id=codex:lib1&view=1')).status, 404);
});

test('saved titles read as plain words in the Library and the picker: markdown marks out, a placeholder reads "Untitled session"', async (t) => {
  const root = tmp();
  const st = openStore(join(root, 'data'), { minViewingMs: 0 });
  for (const [id, title] of [['codex:md1', '# Plan: `tally` — a **shared** budget app'], ['codex:none1', '(no prompt yet)']] as const) {
    const rec = st.begin({ id, harness: 'codex', title, persona: 'happy', voice: 'oliver', model: 'm', watch: `page-${id}` });
    rec.cues([{ t: 1, type: 'say', text: 'hi' } as never, { t: 20, type: 'say', text: 'still here' } as never]);
    rec.close();
  }
  st.close();
  const s = await startServer(root);
  t.after(() => s.close());
  const lib = await (await s.api('/api/library')).json() as { sessions: Array<{ id: string; title: string }> };
  const byId = Object.fromEntries(lib.sessions.map(x => [x.id, x.title]));
  assert.equal(byId['codex:md1'], 'Plan: tally — a shared budget app');
  assert.equal(byId['codex:none1'], 'Untitled session');
  // the picker lists saved sessions whose files are gone with the same titles
  const list = await (await s.api('/api/sessions')).json() as { sessions: Array<{ id: string; title: string }> };
  const titles = Object.fromEntries(list.sessions.map(x => [x.id, x.title]));
  assert.equal(titles['codex:md1'], 'Plan: tally — a shared budget app');
  assert.equal(titles['codex:none1'], 'Untitled session');
});
