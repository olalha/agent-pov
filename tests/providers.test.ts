// Narrator and voice providers against a local stub: request shapes, the ledger, retries that stop
// when the follow does, prices for APIs that report no cost.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { writeFileSync } from 'node:fs';
import { openRouter, anthropic, openAICompatible, makeNarrator, priceTokens, COMPAT_PRESETS, DEFAULT_MODELS } from '../src/server/providers/narrator.ts';
import { elevenLabs, voiceId, timedClip, MARK_PAD } from '../src/server/providers/voice.ts';
import { openLedger } from '../src/server/ledger.ts';
import { startStub, chatReply } from './stub.ts';
import { tmp } from './helpers.ts';

const KEY = 'sk-test-0000-not-a-real-key-1111';

test('OpenRouter: data_collection deny, usage included, JSON mode, its own cost; one ledger row per call', async (t) => {
  const stub = await startStub(() => chatReply('{"beats":[]}'));
  t.after(() => stub.close());
  const ledger = openLedger(join(tmp(), 'ledger.jsonl'));
  const n = openRouter({ key: KEY, model: 'deepseek/deepseek-v4.1-flash', baseUrl: stub.url, ledger });
  const r = await n.call({ system: 'S', user: 'U', tag: 'live-f1-c1', follow: 'f1' });
  assert.equal(r.text, '{"beats":[]}');
  const req = stub.requests[0]!;
  assert.equal(req.path, '/chat/completions');
  assert.equal(req.headers.authorization, `Bearer ${KEY}`);
  assert.deepEqual(req.body.provider, { data_collection: 'deny' });
  assert.deepEqual(req.body.usage, { include: true });
  assert.deepEqual(req.body.response_format, { type: 'json_object' });
  assert.deepEqual(req.body.reasoning, { enabled: false });
  assert.deepEqual(req.body.messages, [{ role: 'system', content: 'S' }, { role: 'user', content: 'U' }]);
  const rows = ledger.rows();
  assert.equal(rows.length, 1);
  assert.equal(rows[0]!.follow, 'f1'); assert.equal(rows[0]!.tag, 'live-f1-c1'); assert.equal(rows[0]!.cost, 0.0002); assert.equal(rows[0]!.costSource, 'provider');
  assert.ok(Date.parse(rows[0]!.started) <= Date.parse(rows[0]!.ts));
  assert.ok(!JSON.stringify(rows).includes(KEY), 'the key is never in the ledger');
});

test('Anthropic Messages API: headers, a cached system prompt, priced from tokens', async (t) => {
  const stub = await startStub(() => ({ json: { model: 'claude-x', content: [{ type: 'text', text: '{"beats":[]}' }], stop_reason: 'end_turn', usage: { input_tokens: 800, cache_read_input_tokens: 200, output_tokens: 100 } } }));
  t.after(() => stub.close());
  const ledger = openLedger(null);
  const n = anthropic({ key: KEY, model: 'claude-haiku-5-5', baseUrl: stub.url, ledger });
  const r = await n.call({ system: 'S', user: 'U', tag: 't', temperature: 0.3 });
  const req = stub.requests[0]!;
  assert.equal(req.path, '/v1/messages');
  assert.equal(req.headers['x-api-key'], KEY);
  assert.equal(req.headers['anthropic-version'], '2023-06-01');
  assert.deepEqual(req.body.system, [{ type: 'text', text: 'S', cache_control: { type: 'ephemeral' } }]);
  assert.deepEqual(req.body.messages, [{ role: 'user', content: 'U' }], 'no assistant prefill: the request ends with the user');
  for (const f of ['temperature', 'top_p', 'top_k']) assert.ok(!(f in req.body), `no ${f}: current Claude models refuse sampling settings`);
  assert.deepEqual(req.body.thinking, { type: 'disabled' }, 'Haiku 5.5: thinking off, as through OpenRouter');
  assert.equal(r.text, '{"beats":[]}');
  assert.deepEqual([r.usage.prompt, r.usage.cached, r.usage.completion, r.usage.costSource], [1000, 200, 100, 'priced']);
  assert.equal(r.usage.cost, priceTokens('claude-haiku-5-5', { prompt: 1000, cached: 200, completion: 100 }));
  assert.equal(priceTokens('claude-haiku-5-5', { prompt: 1e6 }), 0.1, 'the API id has its list price, not the unknown one');
  assert.ok(priceTokens('unknown-model', { prompt: 1e6 }) >= 1, 'an unknown model is priced high, so caps still bite');
});

test('OpenAI-compatible: presets differ only in their fields; a custom base URL works', async (t) => {
  const stub = await startStub(() => chatReply('ok', { prompt_tokens: 10, completion_tokens: 2 }));
  t.after(() => stub.close());
  const ledger = openLedger(null);
  await openAICompatible({ preset: 'openai', key: KEY, model: 'gpt-6-luna', baseUrl: stub.url + '/v1', ledger }).call({ system: 'S', user: 'U', tag: 'a' });
  await openAICompatible({ preset: 'scaleway', key: KEY, model: 'some-model', baseUrl: stub.url + '/scw/v1', ledger }).call({ system: 'S', user: 'U', tag: 'b', temperature: 0.5 });
  await openAICompatible({ preset: 'custom', key: KEY, model: 'm', baseUrl: stub.url + '/my', ledger }).call({ system: 'S', user: 'U', tag: 'c' });
  const [a, b, c] = stub.requests;
  assert.deepEqual([a!.path, b!.path, c!.path], ['/v1/chat/completions', '/scw/v1/chat/completions', '/my/chat/completions']);
  assert.equal(a!.body.max_completion_tokens, 900); assert.equal(a!.body.temperature, undefined); assert.equal(a!.body.reasoning_effort, 'minimal');
  assert.equal(b!.body.max_tokens, 900); assert.equal(b!.body.temperature, 0.5); assert.deepEqual(b!.body.response_format, { type: 'json_object' });
  assert.equal(c!.body.response_format, undefined, 'custom endpoints get no JSON mode they may not support');
  assert.ok(!('provider' in a!.body), 'data_collection is an OpenRouter field only');
  assert.equal(ledger.rows().length, 3);
  assert.equal(COMPAT_PRESETS.tensorix.model, null);
});

test('retries: a 5xx is retried while allowed; a stop between attempts sends nothing new; a 402 is final', async (t) => {
  let n500 = 0, allowed = true;
  // the follow stops while the 503 is on its way back, so the stop always lands in the back-off (whatever the load)
  const stub = await startStub((r) => r.path.startsWith('/credit') ? { status: 402, json: { error: { message: 'no credit' } } } : (n500++ < 1 ? (allowed = false, { status: 503, json: {} }) : chatReply('{}')));
  t.after(() => stub.close());
  const ledger = openLedger(null);
  const ok = await openRouter({ key: KEY, model: 'm', baseUrl: stub.url, ledger, backoffMs: 5 }).call({ system: 'S', user: 'U', tag: 'x', retries: 2 });
  assert.equal(ok.text, '{}');
  assert.deepEqual(ledger.rows().map(r => r.status), [503, 200]);
  n500 = 0; allowed = true;
  const p = openRouter({ key: KEY, model: 'm', baseUrl: stub.url, ledger, backoffMs: 40 }).call({ system: 'S', user: 'U', tag: 'y', retries: 3, allowed: () => allowed });
  await assert.rejects(p, (e: { stopped?: boolean }) => e.stopped === true);
  assert.equal(stub.requests.filter(r => r.body?.messages).length, 3, 'the retry was never sent');
  await assert.rejects(openRouter({ key: KEY, model: 'm', baseUrl: stub.url + '/credit', ledger, backoffMs: 1 }).call({ system: 'S', user: 'U', tag: 'z', retries: 3 }), (e: { status: number; fatal?: boolean }) => e.status === 402 && e.fatal === true);
  assert.equal(stub.requests.filter(r => r.path.startsWith('/credit')).length, 1);
});

test('choosing the narrator: the user pick, else OpenRouter → Anthropic → OpenAI-compatible; no model, no provider', () => {
  const ledger = openLedger(null);
  const keys = (set: string[]) => (n: string) => (set.includes(n) ? KEY : null);
  const base = { models: {}, baseUrls: {} };
  assert.equal(makeNarrator(base, keys([]), ledger), null);
  assert.equal(makeNarrator(base, keys(['ANTHROPIC_API_KEY']), ledger)?.model, 'claude-haiku-5-5', 'an Anthropic key alone narrates, with its default model');
  assert.equal(makeNarrator({ ...base, models: { anthropic: 'claude-haiku-5-5' } }, keys(['ANTHROPIC_API_KEY']), ledger)?.provider, 'anthropic');
  assert.equal(makeNarrator(base, keys(['OPENAI_API_KEY', 'OPENROUTER_API_KEY']), ledger)?.choice, 'openrouter');
  assert.equal(makeNarrator({ ...base, choice: 'openai' }, keys(['OPENAI_API_KEY', 'OPENROUTER_API_KEY']), ledger)?.choice, 'openai');
  assert.equal(makeNarrator({ ...base, choice: 'custom' }, keys(['CUSTOM_LLM_API_KEY']), ledger), null, 'custom needs a URL and a model');
  assert.equal(makeNarrator({ ...base, models: { custom: 'm' }, baseUrls: { custom: 'http://127.0.0.1:9/v1' } }, keys(['CUSTOM_LLM_API_KEY']), ledger)?.choice, 'custom');
  assert.equal(DEFAULT_MODELS.anthropic, 'claude-haiku-5-5');
  assert.equal(makeNarrator(base, keys(['TENSORIX_API_KEY']), ledger), null, 'Tensorix has no default model: unused until one is set');
  // a key refused when last checked is passed over: a working one behind it narrates, the pick included
  const refused = (c: string) => c === 'openrouter';
  assert.equal(makeNarrator({ ...base, refused }, keys(['OPENROUTER_API_KEY', 'ANTHROPIC_API_KEY']), ledger)?.choice, 'anthropic');
  assert.equal(makeNarrator({ ...base, choice: 'openrouter', refused }, keys(['OPENROUTER_API_KEY', 'ANTHROPIC_API_KEY']), ledger)?.choice, 'anthropic');
  assert.equal(makeNarrator({ ...base, refused }, keys(['OPENROUTER_API_KEY']), ledger), null, 'only a refused key: no narrator');
});

test('ElevenLabs: the text as given, credits from the header, every call in the ledger', async (t) => {
  const stub = await startStub((r) => r.body?.text === 'fail' ? { status: 401, body: 'bad key' } : { body: Buffer.alloc(3000, 1), headers: { 'character-cost': '7' } });
  t.after(() => stub.close());
  const ledger = openLedger(null);
  const v = elevenLabs({ key: KEY, baseUrl: stub.url, ledger });
  const text = 'Fine.… Fine.', voice = voiceId('auto', 'grumpy')!;
  const r = await v.tts({ voice, text, tag: 'live-f1-l0', follow: 'f1' });
  assert.deepEqual([r.credits, r.creditsSource, r.audio.length], [7, 'header', 3000]);
  const req = stub.requests[0]!;
  assert.equal(req.path, `/v1/text-to-speech/${voice}?output_format=mp3_44100_128`);
  assert.equal(req.headers['xi-api-key'], KEY);
  assert.deepEqual(req.body, { text, model_id: 'eleven_flash_v2_5', voice_settings: { stability: 0.35 } });
  await assert.rejects(v.tts({ voice: 'x', text: 'fail', tag: 't' }), (e: { status: number; fatal?: boolean }) => e.status === 401 && !!e.fatal);
  await assert.rejects(v.tts({ voice: 'x', text: 'never sent', tag: 't', allowed: () => false }), (e: { stopped?: boolean }) => !!e.stopped);
  assert.equal(stub.requests.length, 2);
  assert.deepEqual(ledger.rows().map(x => [x.kind, x.status, x.credits]), [['voice', 200, 7], ['voice', 401, 0]]);
  assert.equal(voiceId('none', 'happy'), null);
});

test('ElevenLabs: a line with swear words asks for the clip with its timing, and says where each word is (a little either side)', async (t) => {
  const text = "Oh, for fuck's sake.";
  const chars = [...text], st = chars.map((_, i) => i * 0.05), en = chars.map((_, i) => i * 0.05 + 0.05);
  const stub = await startStub(() => ({ json: { audio_base64: Buffer.alloc(2400, 2).toString('base64'), alignment: { characters: chars, character_start_times_seconds: st, character_end_times_seconds: en } }, headers: { 'character-cost': '10' } }));
  t.after(() => stub.close());
  const ledger = openLedger(null);
  const v = elevenLabs({ key: KEY, baseUrl: stub.url, ledger });
  const r = await v.tts({ voice: 'v1', text, tag: 't', marks: [[8, 12]] });
  assert.match(stub.requests[0]!.path, /^\/v1\/text-to-speech\/v1\/with-timestamps\?output_format=mp3_44100_128$/);
  assert.equal(stub.requests[0]!.headers.accept, 'application/json');
  assert.equal(r.audio.length, 2400);
  assert.deepEqual(r.spans, [[+(0.4 - MARK_PAD).toFixed(3), +(0.6 + MARK_PAD).toFixed(3)]], '"fuck": from its first letter to its last');
  assert.deepEqual([r.credits, ledger.rows()[0]!.status], [10, 200]);
  // no swear: the plain clip, no timing asked for
  await v.tts({ voice: 'v1', text: 'Fine.', tag: 't' });
  assert.doesNotMatch(stub.requests[1]!.path, /with-timestamps/);
  // an answer without timing: the clip, and no spans (the page then can't bleep it, so it won't play it bleeped)
  assert.deepEqual(timedClip({ audio_base64: Buffer.from('x').toString('base64') }, [[0, 1]]).spans, undefined);
});

test('ledger: rows on disk, totals by follow, a write failure never fails the call', () => {
  const dir = tmp();
  const l = openLedger(join(dir, 'd', 'ledger.jsonl'));
  l.append({ started: 'a', ts: 'b', kind: 'llm', provider: 'p', model: 'm', tag: 't', follow: 'f1', status: 200, ms: 1, cost: 0.5 });
  l.append({ started: 'a', ts: 'b', kind: 'voice', provider: 'p', model: 'm', tag: 't', follow: 'f2', status: 200, ms: 1, credits: 10 });
  assert.deepEqual(l.totals(r => r.follow === 'f1'), { calls: 1, usd: 0.5, credits: 0 });
  assert.deepEqual(l.totals(), { calls: 2, usd: 0.5, credits: 10 });
  const logs: string[] = [];
  const blocker = join(dir, 'a-file'); writeFileSync(blocker, ''); // a folder that can't be made: its parent is a file
  const bad = openLedger(join(blocker, 'sub', 'ledger.jsonl'), { log: (m) => logs.push(m) });
  assert.doesNotThrow(() => bad.append({ started: 'a', ts: 'b', kind: 'llm', provider: 'p', model: 'm', tag: 't', status: 200, ms: 1 }));
  assert.equal(logs.length, 1);
});
