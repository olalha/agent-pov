// Repository hygiene: this is an open-source project, so nothing about the machine it was built on, the
// people or tools that built it, or prices from one account may end up in it; and audio generated while
// someone uses the app (clips tied to their episodes) never enters the repository. Fails the build.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const git = spawnSync('git', ['ls-files', '-co', '--exclude-standard'], { cwd: ROOT, encoding: 'utf8' });
const files = git.status === 0 ? git.stdout.split('\n').filter(Boolean).filter(f => existsSync(ROOT + f)) : [];
const BINARY = /\.(png|jpe?g|webp|gif|ico|mp3|wav|ogg|m4a|mp4|webm|ttf|otf|woff2?|glb|gltf|ktx2|hdr|exr|bin|sqlite|db)$/i;
const SKIP = /(^|\/)(package-lock\.json|node_modules\/)/;

/** What must never appear in a tracked text file (the reason is the message). */
const DENY: Array<[RegExp, string, RegExp?]> = [
  [/\badmin\b/i, 'who asked for something (comments explain the code, not the process)'],
  [/\[[a-z]\d{2}-\d+[a-z]?(?:[,;] ?[a-z]\d{2}-\d+[a-z]?)*\]/, 'a review-finding id (comments explain the code, not the process)'],
  [/\bplan §|\bplan Q\d\b|\breview\/\d{3}\b|\bthe prototype\b|\bprototype's\b/i, 'a trace of how it was built (a plan, a review, a lab, a bench): comments say what the code does'],
  [/a busy hour|\$\s?\d+(\.\d+)?\s*(an|per|a)\s+hour|credits\/h\b/i, 'a price from one account (figures come only from the install\'s own ledger)'],
  // a recorded session never enters the repository: no harness markup, session or call ids, temp paths (only
  // the code that cleans them, its tests, and the readers' format fixtures, short scrubbed recordings of made-up tasks, may)
  [/<\/?task_result\b|\b(?:ses|call|msg|prt|toolu)_[A-Za-z0-9]{12,}\b|\/tmp\/opencode|\/var\/folders\//, 'session data (a transcript, tool output or its ids)', /^(src\/director\/compile\.ts|src\/shared\/timeline-check\.ts|tests\/protocol\.test\.ts|tests\/fixtures\/)/],
  [/\b(?:10\.\d{1,3}\.\d{1,3}\.\d{1,3}|192\.168\.\d{1,3}\.\d{1,3}|172\.(?:1[6-9]|2\d|3[01])\.\d{1,3}\.\d{1,3}|100\.(?:6[4-9]|[7-9]\d|1[01]\d|12[0-7])\.\d{1,3}\.\d{1,3})\b/, 'a private network address (one machine\'s network)'],
  [/sk-or-v1-[0-9a-f]{20,}|sk-ant-[\w-]{20,}|\bsk_[0-9a-f]{32,}|\bgh[pousr]_[A-Za-z0-9]{30,}|\bAKIA[0-9A-Z]{16}\b|\bxox[abp]-[\w-]{10,}|-----BEGIN [A-Z ]*PRIVATE KEY-----/, 'a secret (an API key, a token or a private key)'],
];
// The names of one particular setup (its hosts, accounts, tools) are not listed here, which would publish them:
// a git-ignored local/hygiene-deny.txt adds them where it exists (one case-insensitive expression per line).
const LOCAL = ROOT + 'local/hygiene-deny.txt';
if (existsSync(LOCAL)) {
  for (const l of readFileSync(LOCAL, 'utf8').split('\n').map(x => x.trim()).filter(x => x && !x.startsWith('#'))) DENY.push([new RegExp(l, 'i'), 'a name of one setup (local/hygiene-deny.txt)']);
}

test('no traces of one setup or of the build process in the repository', { skip: files.length ? false : 'not a git checkout' }, () => {
  const hits: string[] = [];
  for (const f of files) {
    if (BINARY.test(f) || SKIP.test(f) || f === 'tests/hygiene.test.ts') continue;
    let text: string; try { text = readFileSync(ROOT + f, 'utf8'); } catch { continue; }
    text.split('\n').forEach((line, i) => {
      for (const [re, why, except] of DENY) if (!(except && except.test(f)) && re.test(line)) hits.push(`${f}:${i + 1}: ${why}: ${line.trim().slice(0, 100)}`);
    });
  }
  assert.deepEqual(hits, []);
});

test('audio in the repository is bundled audio only: clips made during use stay in the data folder', { skip: files.length ? false : 'not a git checkout' }, () => {
  const stray = files.filter(f => /\.(mp3|wav|ogg|m4a|opus|flac)$/i.test(f) && !f.startsWith('web/assets/audio/'));
  assert.deepEqual(stray, [], 'audio outside web/assets/audio');
  assert.deepEqual(files.filter(f => /^(data|web\/data)\//.test(f) || /(^|\/)(sessions\.db|consent\.json|keys\.json|token)$/.test(f)), [], 'nothing from a data or config folder');
  const ignore = readFileSync(ROOT + '.gitignore', 'utf8');
  assert.match(ignore, /^\/?data\/?$/m, 'the default data folder is ignored');
});
