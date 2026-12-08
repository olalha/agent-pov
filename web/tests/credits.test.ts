// Every bundled sound is credited: CREDITS.md names its file (as `sfx/x.mp3` under the audio folder, or by its
// full path), a folder glob (`…/lib/*.mp3`) covers it, or it is listed by name under a heading that names its folder.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join, relative, dirname } from 'node:path';

const repo = fileURLToPath(new URL('../../', import.meta.url));
const audio = join(repo, 'web/assets/audio');
const credits = readFileSync(join(repo, 'CREDITS.md'), 'utf8');
const walk = (d: string): string[] => readdirSync(d).flatMap(f => (statSync(join(d, f)).isDirectory() ? walk(join(d, f)) : [join(d, f)]));

// the names in backticks, each with the folder of the heading it sits under (a heading may name one)
const named: Array<{ name: string; under: string | null }> = [];
let under: string | null = null;
for (const line of credits.split('\n')) {
  if (line.startsWith('#')) { under = /`(web\/assets\/audio\/[^`]+\/)`/.exec(line)?.[1] ?? null; continue; }
  if (!line.startsWith('|')) continue;
  const cell = line.split('|')[1]!;
  for (const m of cell.matchAll(/`([^`]+)`/g)) named.push({ name: m[1]!, under });
  // a numbered run, `l0.mp3` … `l25.mp3`
  const run = /`([a-z_-]*)(\d+)\.mp3` … `\1(\d+)\.mp3`/.exec(cell);
  if (run) for (let n = +run[2]!; n <= +run[3]!; n++) named.push({ name: `${run[1]}${n}.mp3`, under });
}
const covers = (rel: string): boolean => named.some(({ name, under }) => {
  const full = `web/assets/audio/${rel}`;
  // where the name points: a full path; else under the audio folder, or inside its heading's folder
  const at = name.startsWith('web/') ? [name] : [`web/assets/audio/${name}`, ...(under ? [`${under}${name}`] : [])];
  return at.some(a => (a.endsWith('/*.mp3') ? dirname(full) === a.slice(0, -6) : a === full));
});

test('every bundled sound has its row in CREDITS.md', () => {
  const files = walk(audio).filter(f => /\.(mp3|ogg|wav)$/.test(f)).map(f => relative(audio, f));
  assert.ok(files.length > 50, `sounds found: ${files.length}`);
  const missing = files.filter(f => !covers(f));
  assert.deepEqual(missing.slice(0, 20), [], `${missing.length} uncredited`);
});
