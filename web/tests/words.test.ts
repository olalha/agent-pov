// One name per thing (words.ts): labels come from one place, and no string the page shows uses an old or code name.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { personaLabel, whoLabel, ACTION, NOT_SHOWN } from '../src/words.ts';
import { actionsFor } from '../src/home/sessions.ts';
import type { PublicSession } from '../../src/types/protocol.ts';

test('a personality is one word as a label; who speaks reads "Grumpy · Oliver"', () => {
  assert.equal(personaLabel('happy'), 'Happy'); assert.equal(personaLabel('grumpy'), 'Grumpy');
  assert.equal(personaLabel('calm'), 'Happy', 'a former id reads as its personality');
  assert.equal(whoLabel({ persona: 'grumpy', voice: 'oliver' }), 'Grumpy · Oliver');
  assert.equal(whoLabel({ persona: 'happy', voice: 'auto' }), 'Happy');
});

test('a session offers Watch live, Replay or Catch up, never "from now" or "the last view"', () => {
  const S = (o: Partial<PublicSession>) => ({ id: 'x', harness: 'claude', title: 't', project: 'app', mtime: 0, state: 'ended', saved: false, ...o }) as PublicSession;
  assert.deepEqual(actionsFor(S({ state: 'running' })).map(a => a.label), [ACTION.live]);
  assert.deepEqual(actionsFor(S({ state: 'waiting', saved: true })).map(a => a.label), [ACTION.live, ACTION.replay]);
  assert.deepEqual(actionsFor(S({ state: 'ended', saved: true })).map(a => a.label), [ACTION.replay]);
  assert.deepEqual(actionsFor(S({ state: 'ended' })).map(a => a.label), [ACTION.catchUp]);
});

test('no string the page shows uses a word outside the vocabulary (director, episode, "the happy one" as a label, old actions)', () => {
  const root = fileURLToPath(new URL('../src', import.meta.url));
  const walk = (d: string): string[] => readdirSync(d).flatMap(f => { const p = join(d, f); return statSync(p).isDirectory() ? walk(p) : p.endsWith('.ts') && !p.endsWith('words.ts') ? [p] : []; });
  const bad: string[] = [];
  for (const f of walk(root)) {
    const src = readFileSync(f, 'utf8').split('\n').filter(l => !/^\s*(\/\/|\*|\/\*)/.test(l)).join('\n');
    for (const m of src.matchAll(/(['`])((?:(?!\1)[^\\\n]|\\.)*)\1/g)) if (/\s/.test(m[2]!) && NOT_SHOWN.test(m[2]!)) bad.push(`${f.slice(root.length)}: ${m[2]}`);
  }
  for (const [name, p] of Object.entries((JSON.parse(readFileSync(join(root, 'home/previews.json'), 'utf8')) as { personas: Record<string, { name: string }> }).personas)) assert.doesNotMatch(p.name, /\s/, `${name}: one word`);
  assert.deepEqual(bad, []);
  assert.ok(NOT_SHOWN.test('Watch the episode') && !NOT_SHOWN.test('#episode-btn, .x') && NOT_SHOWN.test('The happy one'));
});

test('the music pop-up: one switch for music on or off (no Pause beside it), the mood under a heading, one at a time', () => {
  const src = readFileSync(new URL('../src/music-ui.ts', import.meta.url), 'utf8');
  assert.doesNotMatch(src, /data-act="play"|'Pause'/, 'no second way to stop it');
  assert.match(src, /data-act="onoff" role="switch"/);
  assert.match(src, /<p class="np mood-h" id="mood-h">Mood/);
  assert.match(src, /role="radiogroup" aria-labelledby="mood-h"/);
  assert.match(src, /auto: 'Auto: fits the room and the time'/); assert.match(src, /all: 'Any mood'/);
});

test('Scenes: the three modes side by side, each with what it does and what a tap on a scene does', async () => {
  const { MODE_LABEL, MODE_HINT } = await import('../src/home/scene-pick.ts');
  assert.deepEqual(Object.values(MODE_LABEL), ['One', 'A few', 'Shuffle']);
  for (const h of Object.values(MODE_HINT)) assert.match(h, /[Tt]ap a scene to switch to it/);
  assert.match(MODE_HINT.shuffle, /never changes by itself while you watch/);
  const home = readFileSync(new URL('../src/home/home.ts', import.meta.url), 'utf8');
  assert.match(home, /<div class="picks modes" role="radiogroup" aria-labelledby="mode-label">\$\{MODES\.map\(/, 'three chips, not a < value > stepper');
  assert.doesNotMatch(home, /data-step=/);
});

test('the docs and the server name Settings by its real groups and blocks ("Settings → <name>")', async () => {
  const { GROUPS } = await import('../src/settings-groups.ts');
  const { BLOCKS } = await import('../src/home/server-settings.ts');
  const names = new Set<string>([...Object.values(GROUPS).filter(Boolean), ...BLOCKS.map(b => b.replace(/\s*\(.*\)$/, '')), 'Your voices']);
  const root = fileURLToPath(new URL('../..', import.meta.url));
  const files = ['README.md', ...readdirSync(join(root, 'docs')).filter(f => f.endsWith('.md')).map(f => `docs/${f}`), ...readdirSync(join(root, 'src/server')).filter(f => f.endsWith('.ts')).map(f => `src/server/${f}`)];
  const bad: string[] = [];
  // what a reader or a viewer sees: the docs' text, the server's strings (never its comments)
  const text = (f: string) => readFileSync(join(root, f), 'utf8').split('\n').filter(l => !f.endsWith('.ts') || !/^\s*(\/\/|\*|\/\*)/.test(l)).map(l => (f.endsWith('.ts') ? l.replace(/\s\/\/ .*$/, '') : l)).join('\n');
  for (const f of files) for (const m of text(f).matchAll(/Settings → (\*\*)?([^\n]{0,40})/g)) if (![...names].some(n => m[2]!.startsWith(n))) bad.push(`${f}: Settings → ${m[2]}`);
  assert.deepEqual(bad, []);
  const page = readFileSync(join(root, 'docs/page.md'), 'utf8');
  assert.doesNotMatch(page.slice(0, 600), /npm|vite|4311/i, 'the user tour opens with what a viewer sees, not build steps');
  assert.doesNotMatch(page, /dev\.html|pastime-clip|previews\.json/, 'developer notes live in develop.md');
});
