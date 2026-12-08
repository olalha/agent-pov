// A release runs the server as JavaScript (dist/), not from the source: the files it reads at run time
// (the personalities, the voices, the phrase library) must be found from there too.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { tmp } from './helpers.ts';

const ROOT = fileURLToPath(new URL('..', import.meta.url));

test('release: the compiled server finds its personalities, voices and phrases; the launcher is packed', async () => {
  const out = join(tmp(), 'dist');
  execFileSync(process.execPath, [join(ROOT, 'node_modules/typescript/bin/tsc'), '-p', join(ROOT, 'tsconfig.build.json'), '--outDir', out], { stdio: 'pipe' });
  // what tools/build.ts copies beside the JavaScript
  cpSync(join(ROOT, 'src/config'), join(out, 'config'), { recursive: true });
  cpSync(join(ROOT, 'src/director/personas'), join(out, 'director/personas'), { recursive: true });
  const build = readFileSync(join(ROOT, 'tools/build.ts'), 'utf8');
  assert.match(build, /src\/config/); assert.match(build, /src\/director\/personas/);
  const prompt = await import(pathToFileURL(join(out, 'director/prompt.js')).href);
  assert.ok(prompt.loadPersona('grumpy').bible.length > 100 && prompt.loadPersona('happy').bible.length > 100);
  const voice = await import(pathToFileURL(join(out, 'server/providers/voice.js')).href);
  assert.ok(Object.keys(voice.VOICES).length >= 2);
  const phrases = await import(pathToFileURL(join(out, 'server/phrases.js')).href);
  assert.ok(Array.isArray(phrases.loadPhrases().phrases));
  // the package: its launcher and what it ships
  const pkg = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8')) as { bin: Record<string, string>; files: string[] };
  assert.ok(existsSync(join(ROOT, pkg.bin['agent-pov']!)), 'the launcher exists');
  for (const f of ['bin/', 'dist/', 'web/dist/']) assert.ok(pkg.files.includes(f), `${f} is packed`);
  assert.match(readFileSync(join(ROOT, pkg.bin['agent-pov']!), 'utf8'), /\.\.\/dist\/server\/main\.js/);
});

test('installed under a folder with a space in its name, the server still finds its personalities and the built page', async () => {
  const root = join(tmp(), 'agent pov');
  cpSync(join(ROOT, 'src'), join(root, 'src'), { recursive: true });
  mkdirSync(join(root, 'web', 'dist'), { recursive: true });
  const prompt = await import(pathToFileURL(join(root, 'src/director/prompt.ts')).href);
  assert.ok(prompt.PERSONAS_DIR.includes('agent pov'), prompt.PERSONAS_DIR);
  assert.deepEqual(prompt.personaIds(), ['grumpy', 'happy']);
  assert.ok(prompt.loadPersona('grumpy').bible.length > 100);
  const config = await import(pathToFileURL(join(root, 'src/server/config.ts')).href);
  assert.equal(config.configFromEnv({}).webDir, join(root, 'web', 'dist') + '/');
});
