// The voice model for Improv: what the catalogue says of each model, the choice and how it resolves, the account's
// list with its fallback, and the setting. No ElevenLabs call: fetch is stubbed.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmp } from './helpers.ts';
import { LIVE_MODELS, LIVE_MODEL_DEFAULT, modelInfo, performsCues, estimateCredits, pickModel, liveModel, loadVoices, VOICES } from '../src/server/providers/voice.ts';
import { voiceModels, accountModels, oneLine } from '../src/server/voice-models.ts';
import { checkPatch, settingsFromEnv, DEFAULT_SETTINGS } from '../src/server/settings.ts';
import { prepareVoiceText } from '../src/director/voice-text.ts';

test('what a model can do comes from the catalogue: Flash is the default and performs no cues; v3 and v4 perform them; an unknown model none', () => {
  assert.equal(LIVE_MODEL_DEFAULT, 'eleven_flash_v2_5');
  assert.equal(performsCues('eleven_flash_v2_5'), false);
  assert.equal(performsCues('eleven_v3'), true); assert.equal(performsCues('eleven_v4'), true);
  assert.equal(performsCues('eleven_some_new_model'), false, 'unknown: no cues');
  assert.equal(modelInfo('eleven_some_new_model').label, 'eleven_some_new_model');
  // the cap's estimate follows the catalogue (Flash half a credit a character), an unknown model a whole one
  assert.equal(estimateCredits('x'.repeat(100), 'eleven_flash_v2_5'), 50);
  assert.equal(estimateCredits('x'.repeat(100), 'eleven_v3'), 100);
  assert.equal(estimateCredits('x'.repeat(100), 'eleven_some_new_model'), 100);
  assert.equal(estimateCredits('x'.repeat(100)), 50, 'no model named: the default');
  for (const m of LIVE_MODELS) { assert.ok(m.hint.length > 20 && !/\d+\s*(credits?|%|\$|ms)\b/i.test(m.hint), `${m.id}: a plain hint, no figures`); }
});

test('the model a live line is voiced with: a voice that needs its own model keeps it; else a known choice; an unknown or empty one is the default', () => {
  const known = (id: string) => ['eleven_flash_v2_5', 'eleven_v3', 'acct_model'].includes(id);
  assert.equal(pickModel(null, 'eleven_v3', known), 'eleven_v3');
  assert.equal(pickModel(null, 'acct_model', known), 'acct_model', 'one of the account\'s');
  assert.equal(pickModel(null, 'gone_model', known), LIVE_MODEL_DEFAULT, 'unknown: the default');
  assert.equal(pickModel(null, '', known), LIVE_MODEL_DEFAULT);
  assert.equal(pickModel(null, null, known), LIVE_MODEL_DEFAULT);
  assert.equal(pickModel('eleven_multilingual_v2', 'eleven_v3', known), 'eleven_multilingual_v2', 'a voice that needs a model wins');
  // the bundled voices need none: they follow the choice
  for (const v of Object.values(VOICES)) assert.equal(liveModel(v.id, 'eleven_v4'), 'eleven_v4', v.label);
  assert.equal(liveModel(VOICES.oliver!.id, 'no_such'), LIVE_MODEL_DEFAULT);
});

test('the text prep follows the model: cues stay for one that performs them, go (a pause) for one that does not', () => {
  const line = '[sighs] Fine. It works.';
  const v3 = prepareVoiceText(line, { tags: performsCues('eleven_v3') }).chunks.map(c => c.text).join(' ');
  const flash = prepareVoiceText(line, { tags: performsCues('eleven_flash_v2_5') }).chunks.map(c => c.text).join(' ');
  assert.match(v3, /\[sighs\]/); assert.doesNotMatch(flash, /\[sighs\]/);
});

test('the catalogue: Improv\'s models and their default are checked as it loads', () => {
  const dir = tmp(), path = join(dir, 'v.json');
  const base = { default: 'a', voices: { a: { label: 'A', provider: 'elevenlabs', id: 'x1' } } };
  writeFileSync(path, JSON.stringify(base));
  assert.throws(() => loadVoices(path), /liveModels/);
  writeFileSync(path, JSON.stringify({ ...base, liveModelDefault: 'm2', liveModels: [{ id: 'm1', label: 'M1', hint: 'One.', cues: false }] }));
  assert.throws(() => loadVoices(path), /liveModelDefault m2 isn't one of liveModels/);
  writeFileSync(path, JSON.stringify({ ...base, liveModelDefault: 'm1', liveModels: [{ id: 'm1', label: 'M1', hint: 'One.' }] }));
  assert.throws(() => loadVoices(path), /cues/);
  writeFileSync(path, JSON.stringify({ ...base, liveModelDefault: 'm1', liveModels: [{ id: 'm1', label: 'M1', hint: 'One.', cues: false }] }));
  assert.equal(loadVoices(path).liveModelDefault, 'm1');
});

const ACCOUNT = [
  { model_id: 'eleven_v3', name: 'Eleven v3 (alpha)', description: 'Our most expressive model.', can_do_text_to_speech: true },
  { model_id: 'eleven_flash_v2_5', name: 'Eleven Flash v2.5', description: 'Ultra low latency.', can_do_text_to_speech: true },
  { model_id: 'eleven_brand_new', name: 'Eleven Brand New', description: 'A model with a long description that goes on. And on, with a second sentence nobody needs here.', can_do_text_to_speech: true },
  { model_id: 'eleven_english_sts_v2', name: 'Speech to speech', description: 'Changes a voice.', can_do_text_to_speech: false },
];

test("the account's list: text-to-speech models only; known ones with the catalogue's words and cues, the catalogue's order first; others by the API's name, no cues", () => {
  const m = accountModels(ACCOUNT)!;
  assert.deepEqual(m.map(x => x.id), ['eleven_flash_v2_5', 'eleven_v3', 'eleven_brand_new']);
  assert.equal(m[0]!.label, 'Flash v2.5'); assert.equal(m[1]!.cues, true);
  assert.deepEqual(m[2], { id: 'eleven_brand_new', label: 'Eleven Brand New', hint: 'A model with a long description that goes on.', cues: false });
  assert.equal(accountModels({ models: ACCOUNT })!.length, 3, 'a wrapped answer too');
  assert.equal(accountModels({ detail: 'nope' }), null);
  assert.equal(oneLine('x'.repeat(300)).length <= 141, true);
});

test("the list for Settings: the account's (read once per key, again for a new key); a refused key (401) or no network: the catalogue's, asked again later", async () => {
  let calls = 0, status = 200, key: string | null = 'key-one', clock = 0;
  const fetchImpl = (async (url: string, init: RequestInit) => {
    calls++;
    assert.match(String(url), /\/v1\/models$/); assert.equal((init.headers as Record<string, string>)['xi-api-key'], key);
    return new Response(status === 200 ? JSON.stringify(ACCOUNT) : '{"detail":{"status":"missing_permissions"}}', { status });
  }) as unknown as typeof fetch;
  const vm = voiceModels({ key: () => key, baseUrl: 'http://stub.invalid', fetchImpl, retryMs: 1000, now: () => clock });
  assert.equal(vm.known('eleven_brand_new'), false, 'before the list is read: the catalogue only');
  const a = await vm.list();
  assert.equal(a.source, 'account'); assert.equal(a.default, LIVE_MODEL_DEFAULT); assert.equal(calls, 1);
  assert.equal(vm.known('eleven_brand_new'), true); assert.equal(vm.known('eleven_v4'), false, "the account's list is the truth once read");
  await vm.list(); assert.equal(calls, 1, 'kept');
  key = 'key-two'; status = 401;
  const b = await vm.list();
  assert.equal(calls, 2, 'a new key reads it again'); assert.equal(b.source, 'config');
  assert.deepEqual(b.models.map(m => m.id), LIVE_MODELS.map(m => m.id));
  assert.equal(vm.known('eleven_v4'), true, 'the catalogue stands for a key that cannot list');
  await vm.list(); assert.equal(calls, 2, 'not asked again at once');
  clock += 1000; status = 200;
  assert.equal((await vm.list()).source, 'account', 'asked again after a while'); assert.equal(calls, 3);
  key = null;
  assert.equal((await vm.list()).source, 'config', 'no key: the catalogue'); assert.equal(calls, 3);
  const down = voiceModels({ key: () => 'k', fetchImpl: (async () => { throw new TypeError('fetch failed'); }) as unknown as typeof fetch });
  assert.equal((await down.list()).source, 'config', 'no network: the catalogue');
});

test('the setting: empty is the default; a well-formed id is kept; a malformed one is refused; the environment can set it', () => {
  assert.equal(DEFAULT_SETTINGS.improvModel, '');
  assert.deepEqual(checkPatch({ improvModel: 'eleven_v3' }).patch, { improvModel: 'eleven_v3' });
  assert.deepEqual(checkPatch({ improvModel: null }).patch, { improvModel: '' });
  assert.deepEqual(checkPatch({ improvModel: '' }).patch, { improvModel: '' });
  for (const bad of ['has space', 'x'.repeat(81), 42, '../etc']) assert.ok(checkPatch({ improvModel: bad }).errors.some(e => e.startsWith('improvModel:')), String(bad));
  assert.deepEqual(settingsFromEnv({ POV_IMPROV_MODEL: ' eleven_v4 ' }).patch, { improvModel: 'eleven_v4' });
});
