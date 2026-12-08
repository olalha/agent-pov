// The sounds are served apart from the built page: /media/<path>?v=<hash> from web/assets/audio (or POV_MEDIA),
// cached for good when versioned; nothing outside that folder, no dotfiles.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { serveStatic, mediaRoot } from '../src/server/static.ts';
import { tmp } from './helpers.ts';

test('media: a versioned sound is served and cached for good; nothing outside the folder', async (t) => {
  const root = tmp(), web = join(root, 'web', 'dist'), audio = join(root, 'web', 'assets', 'audio', 'sfx');
  mkdirSync(web, { recursive: true }); mkdirSync(audio, { recursive: true });
  writeFileSync(join(web, 'index.html'), '<!doctype html>'); writeFileSync(join(audio, 'ping.mp3'), 'ID3fake'); writeFileSync(join(root, 'secret.txt'), 'no');
  assert.equal(mediaRoot(web, {}), join(root, 'web', 'assets', 'audio'));
  const server = http.createServer((req, res) => serveStatic(web, req, res, new URL(req.url!, 'http://x')));
  await new Promise<void>(r => server.listen(0, '127.0.0.1', r)); t.after(() => server.close());
  const base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  const ok = await fetch(`${base}/media/sfx/ping.mp3?v=abc123`);
  assert.equal(ok.status, 200); assert.equal(ok.headers.get('content-type'), 'audio/mpeg'); assert.match(String(ok.headers.get('cache-control')), /immutable/);
  assert.equal(await ok.text(), 'ID3fake');
  for (const bad of ['/media/sfx/none.mp3', '/media/%2e%2e/%2e%2e/%2e%2e/secret.txt', '/media/.hidden']) assert.equal((await fetch(base + bad)).status, 404, bad);
});
