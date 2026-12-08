// A line the page picks itself (a reaction, a wait's mutter) starts once its clips are here, never late on a slow
// connection: it waits a moment for them, then is let go. (The playback-timing gate proves it on a throttled phone.)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
const src = (f: string) => readFileSync(new URL(`../src/${f}`, import.meta.url), 'utf8');

test('a page-picked line waits for its clips, then plays or is let go', () => {
  const player = src('player.ts'), audio = src('audio.ts');
  const m = player.match(/export const READY_WAIT = \{ react: ([\d.]+), idle: ([\d.]+) \} as const;/);
  assert.ok(m, 'the waits are named');
  assert.ok(Number(m![1]) > 0 && Number(m![1]) <= 2, 'a reaction stays close to what it answers');
  assert.ok(Number(m![2]) >= Number(m![1]), 'a mutter has no cause to keep up with');
  assert.match(player, /this\.audio\.voiceReady\(pr\.line\.parts\) \|\| this\.t >= pr\.at \+ READY_WAIT\.react/);
  assert.match(player, /else if \(this\.audio\.voiceReady\(pi\.line\.parts\)\) \{ this\.pendingIdle = null; this\.say\(pi\.line\); \}/);
  assert.match(player, /pi\.line = idleLine\(this\.pickFor\(\)\); this\.prefetchParts\(pi\.line\?\.parts\);/, 'a line picked again is fetched too');
  assert.match(audio, /\.then\(\(buf\) => \{ this\.voiceSettled\.add\(url\); return buf; \}\)/, 'a clip counts as here once decoded, or failed for good');
});
