// Redaction in front of every model call, the store and the browser.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { makeRedactor, makeFullRedactor, sha256 } from '../src/director/redact.ts';
import { normaliseClaude } from '../src/readers/claude.ts';
import { fixtureRows, tmp } from './helpers.ts';

// a made-up relay: its name, a short form, and the prefix it types in front of a message
const relayNames = ['dispatcher', 'DSP'];
const relayPrefix = '\\[relayed by [^\\]\\n]{1,80}\\]\\s*';

test('a configured relay prefix goes, and the relay never shows by name', () => {
  const r = makeRedactor(null, { relayNames, relayPrefix, hostnames: [] });
  assert.equal(r('[relayed by dispatcher] Start now.'), 'Start now.');
  assert.equal(r('done\n[relayed by dispatcher] next one'), 'done\nnext one', 'at the start of any line');
  assert.equal(r('tell dispatcher at $5; DSP agrees'), 'tell the office at $5; the office agrees');
  assert.equal(r('Dispatcher (DSP) says go'), 'the office says go', 'the short form in brackets goes with it');
  assert.equal(r('Math.dsp(x), [from a test] stay'), 'Math.dsp(x), [from a test] stay', 'code and other brackets are left alone');
  assert.ok(!r('via relay:session_018abcXYZ').includes('session_018'));
});

test('nothing configured: no prefix is assumed and names stay', () => {
  const r = makeRedactor(null, { hostnames: [] });
  assert.equal(r('[relayed by dispatcher] go'), '[relayed by dispatcher] go');
  assert.equal(r('dispatcher'), 'dispatcher');
});

test('paths, emails, tokens and the host name', () => {
  const r = makeRedactor('/srv/work/invoices', { rootAlias: '~/invoicer', hostnames: ['buildhost-7'] });
  assert.equal(r('cd /home/someone/x && ls /Users/Some.One/y'), 'cd ~/x && ls ~/y');
  assert.equal(r('/srv/work/invoices/a.py'), '~/invoicer/a.py');
  assert.equal(r('mail me@example.org'), 'mail «email»');
  assert.equal(r('key sk-abcdefghijklmnopqrstuv'), 'key «redacted»');
  assert.equal(r('ssh buildhost-7 uptime; root@buildhost-7:~#'), 'ssh laptop uptime; root@laptop:~#');
  assert.equal(r('/tmp/claude-501/abc/x.txt'), '/tmp/…');
});

test('the running user\'s name@host reads as dev@laptop (root@host as root@laptop); other names stay', () => {
  const r = makeRedactor(null, { users: ['jsmith'], hostnames: [] });
  assert.equal(r('jsmith@mbp-2:~/x$ ls; ssh root@db1 id'), 'dev@laptop:~/x$ ls; ssh root@laptop id');
  assert.equal(r('agent@box and git@github'), 'agent@box and git@github', 'not this user');
  assert.equal(r('xjsmith@mbp'), 'xjsmith@mbp', 'a longer name is another name');
});

test('a long run of base64 or hex is a blob; a long path of plain words is not', () => {
  const r = makeRedactor(null, { hostnames: [], users: [] });
  assert.equal(r('packages/server/src/controllers/user/profile.ts'), 'packages/server/src/controllers/user/profile.ts');
  assert.equal(r('src/components/UserProfile/EditForm/Settings/index.tsx'), 'src/components/UserProfile/EditForm/Settings/index.tsx');
  assert.equal(r('token eyJhbGciOiJIUzI1NiJ9eyJzdWIiOiIxMjM0NTY3ODkwIn0x end'), 'token «blob» end');
  assert.equal(r('commit 3f786850e387550fdab836ed7e6dc881de23001b'), 'commit «blob»');
});

test('full redactor: secret-file values, literal keys, hashes and key=value pairs', () => {
  const dir = tmp(), f = join(dir, 'env');
  writeFileSync(f, 'export API_THING="value-from-file-123"\nSHORT=abc\n');
  const hashes = join(dir, 'hashes'); writeFileSync(hashes, sha256('hashed-secret-xyz') + '\n');
  const R = makeFullRedactor({ secretFiles: [f], literals: ['literal-key-456789', 'short'], hashFile: hashes, hostnames: [] });
  assert.equal(R.secretCount, 3);
  const out = R('a value-from-file-123 b literal-key-456789 c hashed-secret-xyz d password=hunter22 e abc short');
  assert.equal(out, 'a «redacted» b «redacted» c «redacted» d password=«redacted» e abc short');
});

test('redaction runs on every text field the reader emits', () => {
  const R = makeRedactor(null, { hostnames: [] });
  const out = normaliseClaude(fixtureRows('claude-midturn.jsonl'), { redact: (s) => R(String(s).replace(/temps\.py/g, '/home/someone/temps.py')) });
  const text = JSON.stringify(out.events);
  assert.ok(!text.includes('/home/someone'));
  assert.ok(text.includes('~/temps.py'));
});

test('home folders are redacted on Linux, macOS and Windows, dotted user names included', () => {
  const r = makeRedactor(null, { hostnames: [], users: [] });
  assert.equal(r('cat /home/jane.doe/notes.md'), 'cat ~/notes.md');
  assert.equal(r('ls /Users/jane.doe/code'), 'ls ~/code');
  assert.equal(r('dir "C:\\Users\\Jane Doe\\code"'), 'dir "~\\code"');
  assert.equal(r('dir C:\\Users\\jdoe\\code'), 'dir ~\\code');
  assert.equal(r('{"cwd":"C:\\\\Users\\\\jdoe\\\\app"}'), '{"cwd":"~\\\\app"}');
  assert.equal(r('open c:/users/jdoe/app'), 'open ~/app');
});
