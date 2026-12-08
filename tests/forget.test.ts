// Forgetting a saved session: its views and the clips only it used go; clips another saved
// session still uses stay; the agent's own session file is never touched.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { openStore } from '../src/server/store.ts';
import { tmp, startServer } from './helpers.ts';

const A = 'a'.repeat(32), B = 'b'.repeat(32);
const line = (id: string, clip: string) => ({ id, text: 'Hi.', speak: 'Hi.', dur: 1, audio: `/api/voice?id=${clip}`, parts: [{ audio: `/api/voice?id=${clip}`, dur: 1, gap: 0 }] });

test('forget: the session\'s saved parts and its own clips go; shared clips stay; 404 and refusals', async (t) => {
  const root = tmp(), data = join(root, 'data'), clips = join(data, 'clips');
  mkdirSync(clips, { recursive: true });
  for (const c of [A, B]) { writeFileSync(join(clips, `${c}.mp3`), 'x'); writeFileSync(join(clips, `${c}.json`), '{}'); }
  const store = openStore(data, { minViewingMs: 0 });
  for (const [id, cs] of [['claude:-home-dev-x/one', [A, B]], ['claude:-home-dev-x/two', [B]]] as const) {
    const rec = store.begin({ id, harness: 'claude', title: id });
    rec.lines(cs.map((c, i) => line(`l${i}`, c)));
    rec.close();
  }
  store.close();
  const s = await startServer(root);
  t.after(() => s.close());
  const del = (id: string) => s.api(`/api/sessions?id=${encodeURIComponent(id)}`, { method: 'DELETE' });
  const r = await del('claude:-home-dev-x/one');
  assert.equal(r.status, 200);
  assert.deepEqual(await r.json(), { removed: true, clips: 1 });
  assert.equal(existsSync(join(clips, `${A}.mp3`)), false, 'a clip only it used: gone');
  assert.equal(existsSync(join(clips, `${B}.mp3`)), true, 'a clip another session uses: kept');
  assert.equal((await del('claude:-home-dev-x/one')).status, 404, 'nothing saved any more');
  assert.equal(s.pov.store!.has('claude:-home-dev-x/two'), true);
  assert.equal((await fetch(`${s.base}/api/sessions?id=x`, { method: 'DELETE' })).status, 401, 'needs the token');
});
