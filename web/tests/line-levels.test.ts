// A prepared line plays at its level (src/config/phrase-levels.json): a crash-out above a sigh, in the demo, replays,
// live and the voice preview; a swear's clean twin at its own; a view saved before lines carried a level gets its
// prepared line's; a written line stays at its clip's.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { lineGainDb, cleanGainDb, inVoice } from '../src/reactions.ts';
import type { Line } from '../../src/types/timeline.ts';

const src = (f: string) => readFileSync(new URL(`../src/${f}`, import.meta.url), 'utf8');

test('a line\'s level: its own, else its prepared line\'s, else none; a clean twin\'s own', () => {
  assert.equal(lineGainDb({ gainDb: 3, phrase: 'a17-03' }), 3);
  assert.equal(lineGainDb({ phrase: 'a17-03' }), -3, 'an older saved line: from its phrase');
  assert.equal(lineGainDb({ phrase: 'a9-02' }), 3);
  assert.equal(lineGainDb({}), 0, 'a written line');
  assert.equal(cleanGainDb({ clean: { gainDb: 1.5 }, phrase: 'a9-02' }), 1.5);
  assert.equal(cleanGainDb({ clean: {}, phrase: 'a9-02' }), 3, 'the twin of a crash-out is a crash-out too');
});

test('the grumpy demo: its crash-out plays 6 dB over its sighs', () => {
  const tl = JSON.parse(readFileSync(new URL('../assets/demo/tinyshop-grumpy.json', import.meta.url), 'utf8')) as { meta: Record<string, unknown>; lines: Line[]; cues: Array<{ type: string; line?: string }> };
  const v = inVoice(tl, 'grumpy', 'oliver'), by = (id: string) => v.lines.find(l => l.phrase === id);
  assert.equal(by('a9-02')?.gainDb, 3);
  assert.equal(by('a17-03')?.gainDb, -3);
});

test('the voice plays at the line\'s level (on each clip\'s trim, so a bleep\'s tone follows it); the player, the reactions and the preview pass it', () => {
  const audio = src('audio.ts'), player = src('player.ts'), home = src('home/home.ts');
  assert.match(audio, /parts\.map\(p => trimGain\(p\.audio\) \* gain\), parts\.map\(p => p\.bleep\)/, 'decoded clips: the level on each trim');
  assert.match(audio, /this\.voiceTrim\.gain\.value = trimGain\(p\.audio\) \* gain/, 'the element\'s way too');
  assert.match(audio, /this\.bleepAt\(onClock\(spans, this\.ctx\.currentTime, rate\), \[\], trimGain\(p\.audio\) \* gain\)/, 'its bleeps at the same level');
  assert.match(player, /const gain = dbGain\(lineGainDb\(line\)\)/);
  assert.match(player, /\.\.\.\(c\.gainDb \? \{ gainDb: c\.gainDb \} : \{\}\)/, 'a line the page picks keeps its level');
  assert.match(player, /this\.say\(pr\.line\)/, 'a reaction is said whole, its level with it');
  assert.match(player, /this\.pendingIdle = null; this\.say\(pi\.line\);/, 'a wait\'s mutter too');
  assert.match(home, /gain: dbGain\(line \? lineGainDb\(line\) : 0\)/);
});
