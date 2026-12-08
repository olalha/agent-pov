// Every sound the manifest names and every clip the demo plays is bundled (Vite gives each a hashed URL),
// and the bundled demo holds nothing about the machine it was recorded on.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const web = fileURLToPath(new URL('..', import.meta.url));
const audio = (f: string) => `${web}assets/audio/${f}`;

test('every manifest sound is a bundled file', () => {
  const m = JSON.parse(readFileSync(`${web}src/audio-manifest.json`, 'utf8')) as Record<string, { file: string }>;
  const missing = Object.entries(m).filter(([, e]) => e.file.startsWith('/') || e.file.includes('?') || !existsSync(audio(e.file)));
  assert.deepEqual(missing, []);
  assert.ok(existsSync(audio('silence.mp3')));
});

// A sound the code names but the manifest lacks plays nothing, silently: this test lists every such name. Give the
// moment a sound the app has, take the call out, or put null in a scene's sfxMap to mute it there on purpose.
test('every sound a scene, a room event or the page names is one the app has', () => {
  const m = JSON.parse(readFileSync(`${web}src/audio-manifest.json`, 'utf8')) as Record<string, unknown>;
  const have = new Set(Object.keys(m).map(k => k.split('~')[0]));
  const walk = (d: string): string[] => readdirSync(d).flatMap(f => (statSync(join(d, f)).isDirectory() ? walk(join(d, f)) : /\.(ts|js)$/.test(f) ? [join(d, f)] : []));
  const named = new Map<string, string>();
  for (const f of walk(`${web}src`)) {
    const src = readFileSync(f, 'utf8').replace(/^\s*\/\/.*$/gm, '').replace(/ \/\/ .*$/gm, ''), at = f.slice(web.length); // not the comments
    const pats = [/\bsfx: '([a-z0-9_]+)'/g, /(?:\bplaySfx\((?:R\.stage|stage), |\baudio\.sfx\(|\bsfxNow\(|\bthis\.sfx\(|\bsfx\(|\.sfx\?\.\(|\bplay\?\.\()'([a-z0-9_]+)'/g, /sound: '([a-z0-9_]+)'/g];
    for (const re of pats) for (const x of src.matchAll(re)) named.set(x[1]!, at);
    for (const map of src.matchAll(/sfxMap: \{([^}]*)\}/g)) for (const x of map[1]!.matchAll(/: '([a-z0-9_]+)'/g)) named.set(x[1]!, at);
  }
  const missing = [...named].filter(([n]) => !have.has(n)).map(([n, at]) => `${n} (${at})`);
  assert.ok(named.size > 30, `names found: ${named.size}`);
  assert.deepEqual(missing, []);
});

const DEMOS = readdirSync(`${web}assets/demo`).filter(f => f.endsWith('.json'));

test('every demo line plays a bundled recording, in each voice', async () => {
  assert.ok(DEMOS.length >= 2, `demos: ${DEMOS.length}`);
  const { inVoice } = await import('../src/reactions.ts');
  const { FALLBACK } = await import('../src/voices.ts');
  for (const f of DEMOS) {
    const d = JSON.parse(readFileSync(`${web}assets/demo/${f}`, 'utf8')) as { meta: { voice?: string; persona?: string }; lines: Array<{ id: string; audio?: string; clean?: { audio: string } }>; cues: Array<{ type: string; line?: string }> };
    // a voice-independent demo: resolved in each voice, its lines play bundled recordings (a few may go quiet)
    const versions = d.meta.voice === 'any' ? FALLBACK.library.map(({ id: v }) => inVoice(d as never, String(d.meta.persona), v) as unknown as typeof d) : [d];
    for (const x of versions) {
      const bad = x.lines.filter(l => !l.audio || l.audio.startsWith('/') || !existsSync(audio(l.audio)) || (l.clean && !existsSync(audio(l.clean.audio))));
      assert.deepEqual(bad.map(l => l.id), [], f);
      assert.ok(x.lines.length >= d.lines.length * 0.9, `${f}: ${d.lines.length - x.lines.length} of ${d.lines.length} lines have no recording in a voice`);
    }
  }
});

test('the demos hold no home paths, hosts or e-mail addresses', () => {
  for (const f of DEMOS) {
    const text = readFileSync(`${web}assets/demo/${f}`, 'utf8');
    assert.doesNotMatch(text, /\/(home|Users)\/[\w.-]+/, f);
    assert.doesNotMatch(text, /[\w.+-]+@[\w-]+\.[\w.]+/, f);
    assert.doesNotMatch(text, /\b(?:localhost|127\.0\.0\.1):\d+/, f);
  }
});
