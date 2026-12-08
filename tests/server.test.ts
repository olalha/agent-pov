// The HTTP app: the guard every /api route passes, methods, and what the picker returns.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { createPovServer } from '../src/server/server.ts';
import { configFromEnv, DEFAULT_PORT } from '../src/server/config.ts';
import { fixtureText, tmp } from './helpers.ts';

function cfgFor(root: string, extra: Record<string, string> = {}) {
  // POV_WEB off: the API tests never depend on whether a built client happens to exist in web/dist
  return configFromEnv({ PORT: '0', POV_CONFIG_DIR: join(root, 'cfg'), POV_DATA: join(root, 'data'), CLAUDE_PROJECTS: join(root, 'claude'), CODEX_SESSIONS: 'off', OPENCODE_DATA: 'off', POV_WEB: 'off', ...extra });
}

test('config: loopback and port 4310 by default; no folder setting needed (every local session is listed)', () => {
  const c = configFromEnv({});
  assert.equal(c.host, '127.0.0.1'); assert.equal(c.port, DEFAULT_PORT); assert.equal(DEFAULT_PORT, 4310);
  assert.deepEqual(c.overrides, {}, 'the environment sets no settings');
  assert.deepEqual(c.envErrors, []);
  assert.deepEqual(c.caps, { narratorUsd: 0.25, narratorUsdTotal: 3, voiceCredits: 1000, voiceCreditsTotal: 3000 });
});

test('every /api route passes the guard; methods are checked; the picker hides private paths', async (t) => {
  const root = tmp();
  mkdirSync(join(root, 'claude', '-home-dev-scratch-a'), { recursive: true });
  writeFileSync(join(root, 'claude', '-home-dev-scratch-a', '11111111-2222-4333-8444-555555555555.jsonl'), fixtureText('claude-midturn.jsonl'));
  const seen: string[] = [];
  const pov = createPovServer(cfgFor(root), { env: {}, authorize: (_req, url) => { seen.push(url.pathname); return url.searchParams.get('deny') ? { status: 401, error: 'token needed' } : null; } });
  t.after(() => pov.close());
  const { port } = await pov.listen();
  const base = `http://127.0.0.1:${port}`;
  assert.deepEqual(await (await fetch(`${base}/api/health`)).json(), { ok: true });
  const s = await (await fetch(`${base}/api/sessions`)).json() as { sessions: unknown[]; narrator: unknown };
  assert.equal(s.sessions.length, 1);
  assert.equal(s.narrator, null, 'no key, no narrator');
  assert.ok(!JSON.stringify(s).includes(root), 'no private paths');
  assert.equal((await fetch(`${base}/api/sessions?deny=1`)).status, 401);
  assert.equal((await fetch(`${base}/api/beat?fid=x&state=visible`)).status, 405);
  assert.equal((await fetch(`${base}/api/beat?fid=x&state=visible`, { method: 'POST' })).status, 404);
  assert.equal((await fetch(`${base}/api/follow?id=nope`)).status, 404);
  assert.equal((await fetch(`${base}/api/replay?id=nope`)).status, 404);
  assert.equal((await fetch(`${base}/api/voice?id=0123456789abcdef0123456789abcdef`)).status, 404);
  assert.equal((await fetch(`${base}/elsewhere`)).status, 404);
  assert.deepEqual(seen, ['/api/health', '/api/sessions', '/api/sessions', '/api/beat', '/api/beat', '/api/follow', '/api/replay', '/api/voice']);
});
