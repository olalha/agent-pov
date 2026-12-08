// The scorecard and the judge (tools/): a made-up watch (an event log) and the agent's own session file. The judge
// is tested against the local stub: nothing here calls a paid API.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadRun, stateAt, failureIn, outputCounts } from '../tools/score-input.ts';
import { scoreRun, isFiller, clipTwin, patternKeys, texture, compare, renderMarkdown, distinctive, BAR } from '../tools/scorecard.ts';
import { voicePrep, runText } from '../tools/score-text.ts';
import { parseReply, toResult, judgeRun, userPrompt, SYSTEM } from '../tools/judge.ts';
import { openLedger } from '../src/server/ledger.ts';
import { startStub } from './stub.ts';

const F = (f: string) => fileURLToPath(new URL(`./fixtures/scorecard/${f}`, import.meta.url));
const spec = { name: 'W:1', session: 'W-watch', narrator: 'N', mode: 'mostly-repertoire' as const, events: F('watch.events.jsonl'), agent: F('agent.jsonl') };

test('a live watch: measured from consent to the viewer leaving, cues once each, the agent state from its own file', () => {
  const run = loadRun(spec);
  assert.equal(run.start, 5);
  assert.equal(run.end, 60);
  assert.equal(run.cues.filter(c => c.type === 'say').length, 2, 'a cue sent twice plays once');
  assert.equal(run.recap[0], 'Task: tidy the shop page');
  assert.equal(stateAt(run, 10), 'work');
  assert.equal(stateAt(run, 30), 'boss', 'after the turn ends the agent waits for the boss');
});

test('the scorecard: a failure shown as a pass, filler, the live share, tags the live voice never gets', () => {
  const s = scoreRun(loadRun(spec));
  assert.equal(s.counts.lines, 2);
  assert.equal(s.counts.live, 1);
  assert.equal(s.checks.logical.screenMismatch!.value, 1, 'the traceback under "Run the tests" is a failure');
  assert.equal(s.checks.logical.screenMismatch!.pass, false);
  assert.equal(s.checks.funny.fillerShare!.value, 0.5);
  assert.equal(s.checks.voice.liveShare!.value, 0.5);
  assert.equal(s.checks.voice.liveShare!.pass, false, 'mostly-repertoire wants a live line about 1 in 4 to 1 in 3');
  assert.equal(s.checks.voice.tagsNotVoiced!.value, 1, 'the live voice model reads no tags');
  assert.equal(s.checks.funny.judge!.value, null, 'no judge: not measured');
  assert.equal(s.step, 'mostly-repertoire');
  assert.match(renderMarkdown([s]), /\| W:1 \| mostly-repertoire \|/);
});

test('definitions: filler, a clip twin, sentence patterns, texture, distinctive words', () => {
  assert.equal(isFiller({ id: 'a', text: 'Okay… okay.', dur: 1 }), true);
  assert.equal(isFiller({ id: 'a', text: 'Again???', dur: 1 }), false);
  assert.equal(isFiller({ id: 'a', text: 'Something specific', dur: 1, phrase: 'a17-01' }), true, 'a non-word sound from the catalogue');
  assert.equal(clipTwin('Okay, that works!'), 'a5-06');
  assert.equal(clipTwin('The ledger finally balances, against all odds.'), null);
  assert.ok(patternKeys('Thin routes, thick sums. Lovely.').includes('ends "… lovely."'));
  assert.ok(patternKeys('Routes now. Thin ones. The boss says thin.').some(k => k.startsWith('rhythm ')));
  assert.deepEqual(texture('Hmm… wait — no, the other one…'), { hum: true, trails: true, interrupts: true });
  assert.deepEqual(distinctive('So money.ts and previousPeriod, 88 times'), ['money.ts', 'previousPeriod', '88']);
});

test('ground truth from tool output: failures whatever the exit status, and the counts', () => {
  assert.equal(failureIn('2 passed, 0 failed', false), null);
  assert.equal(failureIn('Traceback (most recent call last):\n0 failed', false), 'a traceback');
  assert.equal(failureIn('ok', true), 'the tool reported an error');
  assert.deepEqual(outputCounts('test result: ok. 31 passed; 0 failed\ntest result: ok. 3 passed; 0 failed'), { passed: 34, failed: 0 });
});

test('the voice text of a live line: the parts and pauses the voice gets, the tags it does not', () => {
  const p = voicePrep('[sighs] Two green ticks. Lovely.', 'grumpy', 'oliver');
  assert.deepEqual(p.tagsWritten, ['[sighs]']);
  assert.deepEqual(p.tagsSent, []);
  assert.deepEqual(p.chunks.map(c => c.text), ['Two green ticks.', 'Lovely.']);
  assert.match(runText(loadRun(spec), { title: 't', ids: true, prep: true, window: true }), /voice gets: "Two green ticks\." ·0\.8s· "Lovely\."  \| not voiced: \[sighs\]/);
});

test('compare: before and after per run, better and worse marked', () => {
  const a = scoreRun(loadRun(spec)), b = structuredClone(a);
  b.checks.logical.screenMismatch!.value = 0;
  assert.match(compare([a], [b]), /1→0 ▲/);
  assert.ok(BAR.deadWorkS > 0);
});

test('the judge: a deterministic prompt, the effort on the request, no sampling settings, a priced ledger row, kept until the prompt changes', async () => {
  const run = loadRun(spec);
  assert.equal(userPrompt(run), userPrompt(loadRun(spec)));
  assert.match(userPrompt(run), /\[L0\]/);
  const reply = { lines: [{ id: 'L0', verdict: 'smile', why: 'dry', prep: 'the sigh is lost' }, { id: 'L1', verdict: 'flat', why: 'filler' }], scores: { funny: { score: 3, reason: 'ok' } }, callbacks: [], drops: [{ t: '00:40', why: 'nothing' }], contradictions: [] };
  const stub = await startStub(() => ({ json: { model: 'stub', content: [{ type: 'text', text: '```json\n' + JSON.stringify(reply) + '\n```' }], stop_reason: 'end_turn', usage: { input_tokens: 1000, output_tokens: 500 } } }));
  const dir = mkdtempSync(join(tmpdir(), 'judge-'));
  try {
    const ledger = openLedger(join(dir, 'ledger.jsonl'));
    const r = await judgeRun(spec, { key: 'fake-key', ledger, baseUrl: stub.url, out: dir });
    assert.equal(stub.requests.length, 1);
    const body = stub.requests[0]!.body;
    assert.equal(body.model, 'claude-sonnet-5-5');
    assert.deepEqual(body.output_config, { effort: 'medium' });
    assert.equal(body.temperature, undefined);
    assert.equal(body.system[0].text, SYSTEM);
    assert.equal(r.result!.lines[0]!.verdict, 'smile');
    assert.equal(r.result!.lines[0]!.prep, 'problem');
    assert.equal(r.result!.scores.funny.score, 3);
    assert.equal(r.result!.scores.logical.score, 0, 'a missing score reads as 0');
    assert.ok(r.usd > 0);
    assert.equal(ledger.rows()[0]!.tag, 'judge-W:1');
    const again = await judgeRun(spec, { key: 'fake-key', ledger, baseUrl: stub.url, out: dir });
    assert.equal(again.reused, true);
    assert.equal(stub.requests.length, 1, 'the same prompt is not asked again');
    // the scorecard reads the verdicts: a smile line, the judge's scores
    const s = scoreRun(run, JSON.parse(readFileSync(join(dir, 'W_1.json'), 'utf8')));
    assert.equal(s.judge!.smile, 1);
    assert.equal(s.checks.voice.prepProblems!.value, 1);
  } finally { await stub.close(); rmSync(dir, { recursive: true, force: true }); }
});

test('a reply wrapped in prose or a code fence still parses; missing lines default to flat', () => {
  assert.deepEqual(parseReply('Here:\n```json\n{"a":1}\n```'), { a: 1 });
  const r = toResult('x', 'm', 0, { lines: [] }, ['L0'], 'h');
  assert.equal(r.lines[0]!.verdict, 'flat');
  assert.equal(r.lines[0]!.why, 'not judged');
});
