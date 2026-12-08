// The key store: 0600, atomic writes, environment overrides, masked listing.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { statSync, readdirSync, readFileSync, writeFileSync, chmodSync } from 'node:fs';
import { join } from 'node:path';
import { openKeyStore, mask, validKey } from '../src/server/keys.ts';
import { tmp } from './helpers.ts';

const FAKE = 'sk-test-0000-not-a-real-key-1111';

test('keys.json is written 0600 in a 0700 folder, atomically (no temp file left), and read back', () => {
  const dir = join(tmp(), 'cfg');
  const ks = openKeyStore({ dir, env: {} });
  assert.equal(ks.get('OPENROUTER_API_KEY'), null);
  ks.set('OPENROUTER_API_KEY', FAKE);
  assert.equal(statSync(ks.path).mode & 0o777, 0o600);
  assert.equal(statSync(dir).mode & 0o777, 0o700);
  assert.deepEqual(readdirSync(dir), ['keys.json']);
  assert.equal(openKeyStore({ dir, env: {} }).get('OPENROUTER_API_KEY'), FAKE);
  assert.equal(ks.source('OPENROUTER_API_KEY'), 'file');
  ks.set('ELEVENLABS_API_KEY', 'el-test-2222-3333');
  ks.remove('OPENROUTER_API_KEY');
  assert.deepEqual(Object.keys(JSON.parse(readFileSync(ks.path, 'utf8'))), ['ELEVENLABS_API_KEY']);
});

test('environment variables override the file; values() feeds the redactor', () => {
  const dir = tmp();
  openKeyStore({ dir, env: {} }).set('ANTHROPIC_API_KEY', FAKE);
  const ks = openKeyStore({ dir, env: { ANTHROPIC_API_KEY: 'sk-from-env-4444-5555' } });
  assert.equal(ks.get('ANTHROPIC_API_KEY'), 'sk-from-env-4444-5555');
  assert.equal(ks.source('ANTHROPIC_API_KEY'), 'env');
  assert.deepEqual(ks.values().sort(), [FAKE, 'sk-from-env-4444-5555'].sort());
  const row = ks.list().find(k => k.name === 'ANTHROPIC_API_KEY')!;
  assert.deepEqual(row, { name: 'ANTHROPIC_API_KEY', set: true, source: 'env', masked: 'sk-…5555' });
  assert.ok(!JSON.stringify(ks.list()).includes('from-env'), 'the listing never holds a key');
});

test('bad keys are refused; a key file others can read is fixed; a broken file is ignored', () => {
  const dir = tmp();
  const ks = openKeyStore({ dir, env: {} });
  for (const bad of ['short', 'has space inside it', 'line\nbreak-1234', ' padded-key-1234']) assert.throws(() => ks.set('OPENAI_API_KEY', bad));
  assert.throws(() => ks.set('NOT_A_KEY' as never, FAKE));
  assert.equal(validKey(FAKE), true);
  assert.equal(mask('abcdefghijkl'), 'abc…ijkl');
  ks.set('OPENAI_API_KEY', FAKE);
  chmodSync(ks.path, 0o644);
  const logs: string[] = [];
  assert.equal(openKeyStore({ dir, env: {}, log: (m) => logs.push(m) }).get('OPENAI_API_KEY'), FAKE);
  assert.equal(statSync(ks.path).mode & 0o777, 0o600);
  assert.equal(logs.length, 1);
  writeFileSync(ks.path, '{not json', { mode: 0o600 });
  assert.equal(openKeyStore({ dir, env: {} }).get('OPENAI_API_KEY'), null);
});
