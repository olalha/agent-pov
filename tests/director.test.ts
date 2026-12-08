// Director contracts: the compiler's cue shapes (what the player relies on), beat validation, the
// prompt, lint, summaries and the attach recap.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { chunk } from '../src/director/chunk.ts';
import { compile, createTimeline } from '../src/director/compile.ts';
import { validateBeats, parseJSON, applyPatch, newState, direct } from '../src/director/direct.ts';
import { prefix, personaIds, loadPersona, tail } from '../src/director/prompt.ts';
import { BOSS_PRONOUNS } from '../src/types/persona.ts';
import { lintLine, speakText } from '../src/director/lint.ts';
import { summariseText, fallbackFor } from '../src/director/summarise.ts';
import { recap, gist, summariseHistory } from '../src/director/attach.ts';
import { normaliseClaude } from '../src/readers/claude.ts';
import type { Cue, Line } from '../src/types/timeline.ts';
import { fixtureRows, id, fakeNarrator } from './helpers.ts';

const events = normaliseClaude(fixtureRows('claude-midturn.jsonl'), { redact: id }).events;

const SCREEN = new Set(['chat.boss', 'notify', 'chat.reply', 'chat.typing', 'chat.question', 'chat.answer', 'shot', 'colleague.task', 'colleague.report', 'notes', 'popup', 'focus']);
const OTHER = new Set(['camera', 'sfx', 'room', 'say', 'idle', 'end']);
function cueContract(out: { cues: Cue[]; lines: Line[] }) {
  assert.ok(Array.isArray(out.cues) && Array.isArray(out.lines));
  const lineIds = new Set(out.lines.map(l => l.id));
  for (const c of out.cues) {
    assert.equal(typeof c.t, 'number'); assert.ok(c.t >= 0 && Number.isFinite(c.t));
    assert.ok(SCREEN.has(c.type) || OTHER.has(c.type), `known cue type: ${c.type}`);
    if (c.type === 'say') { assert.ok(lineIds.has(c.line), 'say → a line'); assert.ok(c.dur > 0); }
    if (c.type === 'shot') { assert.equal(typeof c.app, 'string'); assert.ok(Array.isArray(c.lines) || Array.isArray(c.files)); assert.equal(typeof c.ev, 'number'); }
    if (c.type === 'chat.boss' || c.type === 'notify' || c.type === 'chat.reply') { assert.equal(typeof c.text, 'string'); assert.ok(c.text.length && c.text.length < 200, 'a summary, not a wall'); }
    if (c.type === 'camera') assert.equal(typeof c.shot, 'string');
    assert.notEqual(c.type, 'clock', 'no story clock: the room shows the viewer\'s own time');
  }
  for (const l of out.lines) { assert.equal(typeof l.text, 'string'); assert.ok(l.dur > 0); }
}

test('compile: a directed script becomes a self-contained timeline the player can play', () => {
  const cs = chunk(events);
  const callChunk = cs.find(c => c.events.some(e => e.kind === 'tool_result'))!;
  const res = callChunk.events.find(e => e.kind === 'tool_result')!;
  const script = { persona: 'grumpy', chunks: [
    { i: callChunk.i, beats: [{ at: 0, screen: [{ tool: 'show', ev: res.n }], say: { text: 'Right, that one works.', p: 2 as const }, camera: 'window' }, { at: 0.2, screen: [{ tool: 'show', ev: 99999 }] }] },
  ] };
  const out = compile({ events }, script);
  cueContract(out);
  const ts = out.cues.map(c => c.t);
  assert.deepEqual(ts, [...ts].sort((a, b) => a - b), 'sorted');
  assert.equal(out.cues[out.cues.length - 1]!.type, 'end');
  assert.equal(out.meta.persona, 'grumpy');
  assert.ok(out.meta.duration > 0);
  // must-show moments appear even though the script skipped them: every boss message and reply
  assert.equal(out.cues.filter(c => c.type === 'chat.boss' || c.type === 'notify').length, events.filter(e => e.kind === 'user_msg').length);
  assert.equal(out.cues.filter(c => c.type === 'chat.reply').length, events.filter(e => e.kind === 'agent_final').length);
  assert.ok(out.cues.some(c => c.type === 'say'));
  // a line lands after its screen, never before it
  const say = out.cues.find(c => c.type === 'say')!, shot = out.cues.find(c => c.type === 'shot' && (c.ev === callChunk.events.find(e => e.kind === 'tool_call')?.n || c.ev === res.n));
  assert.ok(!shot || say.t >= shot.t);
});

test('live timeline: raw screen actions land at "now", director beats react after', () => {
  const tl = createTimeline([]);
  tl.addEvents(events.slice(0, 8));
  tl.hook();
  const evs = tl.byN.slice(0, 8);
  const call = evs.find(e => e.kind === 'tool_call')!;
  tl.addChunk({ i: 'raw', t0: call.t, t1: call.t, events: [call] }, [{ at: 0, screen: [{ tool: 'show', ev: call.n }] }], { startAt: 30, raw: true });
  tl.addChunk({ i: 1, t0: call.t, t1: call.t, events: [call] }, [{ at: 0, say: { text: 'Well, that is a start.', p: 3 } }], { startAt: 31, react: true });
  const out = { cues: tl.cues.slice().sort((a, b) => a.t - b.t), lines: tl.lines };
  cueContract(out);
  assert.ok(out.cues.filter(c => c.type === 'shot').every(c => c.t >= 30));
  assert.ok(out.cues.filter(c => c.type === 'say').every(c => c.t >= 31));
  assert.equal(out.cues.filter(c => c.type === 'shot').length, 1, 'the director never shows the same action twice');
});

test('live idle: an idle chunk with no events of its own still compiles', () => {
  const tl = createTimeline([]);
  assert.doesNotThrow(() => tl.addIdle({ t1: 0 }, [{ at: 1, say: { text: 'Quiet in here.' } }], 30, { startAt: 0, compress: false }));
});

test('beats are validated on arrival: bad ones dropped, bad fields dropped or coerced, never thrown', () => {
  const beats = validateBeats([null, 3, 'x', { at: '1.5', say: { text: 'ok', p: 3 }, screen: [{ tool: 'show', ev: '4' }, { nope: 1 }, 'x'], camera: 7, room: { cans: 1, x: 'y' } }, { say: { text: '' } }]);
  assert.deepEqual(beats, [{ at: 1.5, say: { text: 'ok', p: 3 }, screen: [{ tool: 'show', ev: 4 }], room: { cans: 1 } }, { at: 0 }]);
  assert.deepEqual(validateBeats({ beats: [] }), []);
  assert.deepEqual(parseJSON('```json\n{"beats":[]}\n```'), { beats: [] });
  assert.throws(() => parseJSON('no json here'));
  const s = newState();
  applyPatch(s, { summary: 'x', stress: 4, gags: ['a', 'a', 'b'] }, [{ at: 0, say: { text: 'hi' }, room: { cans: 2 } }]);
  assert.deepEqual([s.summary, s.stress, s.gags, s.lines], ['x', 1, ['a', 'b'], ['hi']]);
});

test('prompt: every persona builds a prefix; the clean examples for personas that never swear', () => {
  assert.ok(personaIds().includes('grumpy') && personaIds().includes('happy'));
  // offline it directs the screen too; live the laptop shows every move by itself and the narrator only voices
  for (const p of personaIds()) {
    assert.match(prefix(p), /## Screen tools[\s\S]*## Who speaks[\s\S]*## When to speak[\s\S]*## Examples/);
    assert.match(prefix(p, { live: true }), /## The laptop \(what the viewer sees\)[\s\S]*## Who speaks[\s\S]*"note"[\s\S]*## Examples/);
    assert.doesNotMatch(prefix(p, { live: true }), /## Screen tools/);
  }
  // the happy one spins (no swearing in its examples); the grumpy one's examples may swear
  assert.ok(prefix('happy').includes('spin it into good news') && !prefix('happy').includes('*fuck'));
  assert.ok(prefix('grumpy').includes('*fucking*'));
  // a voice that can't read [tags] gets none to write; one that can gets the bible's tag list
  assert.doesNotMatch(prefix('grumpy'), /## Audio tags/);
  assert.match(prefix('grumpy'), /the voice reads only words[\s\S]*never write them/);
  assert.match(prefix('grumpy', { tags: true }), /## Audio tags[\s\S]*performed by the voice/);
  assert.equal(loadPersona('grumpy').meta.speechRate, 1, 'played as recorded: faster read as rushed');
  assert.match(tail(newState(), '#0 +0.0s BOSS: "go"', { i: 0, duration: 0, waitAfter: 0, maxLines: 1 }), /## State\n[\s\S]*your last line: none yet[\s\S]*thread:[\s\S]*## Now: chunk 0[\s\S]*or silence\. JSON only\./);
  // the viewer's time of day is mood context only, never a clock or a fact for a line
  const withTod = tail(newState({ timeOfDay: 'afternoon' }), 'x', { i: 0, duration: 0, waitAfter: 0, maxLines: 1 });
  assert.match(withTod, /viewer's time of day: afternoon \(mood only: lines never name a time or a time of day\)/);
  assert.doesNotMatch(withTod, /clock:/);
  assert.match(prefix('grumpy'), /Without it, a line never names a time or a time of day/);
});

test('a line is linted for props, digits and figures; the speech text changes only how words are pronounced', () => {
  assert.equal(lintLine('Another can, another bug.'), 'prop');
  assert.equal(lintLine('Forty-two tests and 3 fails.'), 'digits');
  assert.equal(lintLine('Four red, still.', { figures: false }), 'figures');
  assert.equal(lintLine('One test still red.', { figures: false }), null);
  assert.equal(speakText('At 02:47, *fuck*. 3.5 EUR.'), 'At two forty-seven, fuck. Three point five EUR.', 'pronunciation only: never other words');
  assert.equal(speakText('Fix temps_report.py by 9:05 CET'), 'Fix temps report dot py by nine oh five C.E.T.');
});

test('screen: node:test output reads right, a python replace shows old and new lines', async () => {
  const { shotFor, writeShotFor, testCounts } = await import('../src/shared/screen.ts');
  const { headTail } = await import('../src/readers/text.ts');
  const red = '✖ Japan: a tote is yen (2.85ms)\nℹ pass 10\nℹ fail 4\n✖ failing tests:\n✖ Japan: a tote is yen (2.85ms)';
  assert.deepEqual([testCounts(red).passed, testCounts(red).failed], [10, 4]);
  const long = `${'x'.repeat(300)}\n✖ Korea: the weekend code takes ₩8,000 off (19.4ms)\nℹ pass 15\nℹ fail 1\n${'y'.repeat(300)}`;
  const shot = shotFor({ toolKind: 'execute', command: 'npm test' }, { ok: false, excerpt: headTail(long) })!;
  assert.equal(shot.head, '1 failed · 15 passed');
  assert.deepEqual(shot.lines[0], ['✗ Korea: the weekend code takes ₩8,000 off', 'bad']);
  const q = '"""';
  const command = `python3 - <<'EOF'\np='src/money.js'\ns=open(p).read()\ns=s.replace(${q}export function toMinor(amount) {\n  return Math.round(amount * 100);${q},${q}export function toMinor(amount, currency) {\n  return Math.round(amount * 10 ** CURRENCIES[currency].decimals);${q})\nopen(p,'w').write(s)\nEOF`;
  const w = writeShotFor({ toolKind: 'execute', command })!;
  assert.equal(w.head, 'money.js');
  assert.deepEqual([w.minus, w.plus], [2, 2]);
  assert.deepEqual(w.lines.map(l => l[1]), ['del', 'del', 'add', 'add']);
  assert.match(w.lines[2]![0], /amount, currency/);
});

test('summaries: an LLM line, the cache, and the fallback when the call is too slow', async () => {
  const cache = new Map();
  const fast = fakeNarrator(() => 'Boss wants the export faster because customers are complaining');
  const a = await summariseText('user_msg', 'can you make the export faster? customers are complaining and the support queue is full of tickets about timeouts again', { narrator: fast, cache, timeoutMs: 500 });
  assert.equal(a.source, 'llm');
  const b = await summariseText('user_msg', 'can you make the export faster? customers are complaining and the support queue is full of tickets about timeouts again', { narrator: fast, cache, timeoutMs: 500 });
  assert.equal(b.source, 'cache'); assert.equal(fast.calls.length, 1);
  const slow = fakeNarrator(() => 'too late to matter for the screen, sadly', { delayMs: 200 });
  const c = await summariseText('agent_final', 'Done. All forty tests pass now. The export streams rows instead of building the whole file in memory first.', { narrator: slow, cache: new Map(), timeoutMs: 20 });
  assert.equal(c.source, 'fallback'); assert.equal(c.summary, fallbackFor('agent_final', 'Done. All forty tests pass now. The export streams rows instead of building the whole file in memory first.'));
  const off = await summariseText('user_msg', 'go now please, it is urgent, the customers are waiting and the support team keeps pinging me about it', { narrator: fast, allowed: () => false, timeoutMs: 100 });
  assert.equal(off.source, 'fallback'); assert.equal(fast.calls.length, 1, 'no call when not allowed');
  const short = await summariseText('user_msg', '  actually you know what, centred was fine. ', { narrator: fast, timeoutMs: 100 });
  assert.deepEqual([short.source, short.summary], ['as-written', 'actually you know what, centred was fine.'], 'a short message keeps its own words');
  assert.equal(fast.calls.length, 1, 'and costs no call');
});

test('direct(): a whole session through a narrator, beats validated, idle waits mumbled', async () => {
  const n = fakeNarrator((req) => /## Idle/.test(req.user) ? '{"beats":[{"at":2,"camera":"window"}]}' : '{"beats":[{"at":0,"say":{"text":"Fine.","p":2}},"junk"],"patch":{"summary":"so far"}}');
  const script = await direct(events, n, { persona: 'happy', tag: 'test' });
  assert.equal(script.chunks.length, chunk(events).length);
  assert.ok(script.chunks.every(c => c.beats.every(b => typeof b === 'object')));
  assert.equal(script.finalState.summary, 'so far');
  assert.ok(n.calls.every(c => c.tag.startsWith('test-')));
  const tl = compile({ events }, script);
  cueContract(tl);
});

test('attach recap: a quick catch-up (two or three short lines: the task, where it stands, the last notable thing), no model call', () => {
  const end = recap(events);
  assert.equal(end.waiting, true);
  assert.match(end.lines[0]!, /^The last ask: “/);
  assert.equal(end.lines.at(-1), 'Now waiting for the boss.');
  const mid = recap(events.slice(0, events.findIndex(e => e.kind === 'tool_result' && e.t > 20) + 1));
  assert.equal(mid.midTurn, true);
  assert.match(mid.lines[0]!, /^The ask: “right\. temps\.py is wrong/);
  assert.match(mid.lines[1]!, /^So far: /);
  for (const r of [end, mid]) {
    assert.ok(r.lines.length >= 2 && r.lines.length <= 3, `${r.lines.length} lines`);
    assert.ok(r.lines.every(l => l.length <= 90), `short lines: ${r.lines.join(' | ')}`);
    assert.ok(r.lines.join(' ').length <= 200, 'read in about ten seconds');
  }
  assert.match(mid.story, /Current ask/);
  assert.equal(recap([]).midTurn, false);
  // an ask in a few words: its first sentence, at most nine words, a longer one ending at a word
  assert.equal(gist('Fix the cart totals today. Then the rest.'), 'Fix the cart totals today');
  assert.equal(gist('right. temps.py is wrong for negative numbers, fix it'), 'right. temps.py is wrong for negative numbers, fix it');
  assert.equal(gist('please make the cart round every price to two places, and keep the old receipts'), 'please make the cart round every price to two…');
  // what a person reads: no paste envelope or markdown marks; reads say reads; a name redaction took is left out
  assert.equal(gist('<pasted_content id="275d"> Hi, fix the **totals** in `cart.py` please </pasted_content>'), 'Hi, fix the totals in cart.py please');
  assert.equal(gist('# Plan: the budget'), 'Plan: the budget');
  const odd = recap([
    { kind: 'user_msg', key: 'u', t: 0, text: '<pasted_content id="9"> Tidy the docs </pasted_content>' },
    { kind: 'tool_call', key: 'r', t: 1, id: 'r', toolKind: 'read', title: 'read', locations: ['/x/notes.md'] },
    { kind: 'tool_call', key: 'e1', t: 2, id: 'e1', toolKind: 'edit', title: 'edit', locations: ['/x/budget-«blob».tsx'] },
    { kind: 'tool_call', key: 'e2', t: 3, id: 'e2', toolKind: 'edit', title: 'edit', locations: ['…'] },
  ] as never);
  assert.deepEqual(odd.lines, ['The ask: “Tidy the docs”', 'So far: 1 read, 2 edits.', 'Last: an edit.']);
});

test('the summary call: the viewer\'s lines only when they keep to the limit (never cut); else the counted ones stay', async () => {
  const ok = await summariseHistory(events, { narrator: fakeNarrator(() => '{"summary":"The boss asked for X. It is done.","lines":["The ask: fix the cart totals","Done; waiting for the boss"]}') });
  assert.deepEqual(ok.lines, ['The ask: fix the cart totals', 'Done; waiting for the boss']);
  const long = await summariseHistory(events, { narrator: fakeNarrator(() => `{"summary":"S.","lines":["${'a very long line '.repeat(8)}","b"]}`) });
  assert.equal(long.lines, null);
  assert.equal(long.summary, 'S.');
});

test('the summary call starts from the boss\'s own asks (the first and the current), so the recap names the job, not the last sub-step', async () => {
  const evs = [
    { kind: 'user_msg', key: 'u1', t: 0, text: 'Build the Causeway: the M3 bridge model, loads and all.' },
    ...Array.from({ length: 70 }, (_, i) => ({ kind: 'tool_call', key: `c${i}`, t: 1 + i, id: `c${i}`, toolKind: 'execute', title: 'Task', command: 'Task' })),
    { kind: 'user_msg', key: 'u2', t: 80, text: 'also add the wind loads' },
  ] as never;
  const nar = fakeNarrator(() => '{"summary":"S.","lines":["The Causeway: the M3 bridge model","Wind loads next"]}');
  await summariseHistory(evs, { narrator: nar });
  const call = nar.calls[0]!;
  assert.match(call.user, /^The boss's first ask: "Build the Causeway: the M3 bridge model, loads and all\."\nThe boss's current ask: "also add the wind loads"\n\n/);
  assert.match(call.system, /the boss's job in plain words \(from the boss's asks, never a sub-step or a tool's label such as "Task"\)/);
});

test('the boss pronoun is a setting for every persona, and the prompt carries it (default "the boss")', () => {
  for (const p of personaIds()) {
    assert.match(prefix(p), /## The boss\n- Refer to the boss as "the boss", or use no pronoun at all; never "he", "she" or "they"\./);
    for (const b of BOSS_PRONOUNS) assert.ok(prefix(p, { boss: b }).includes(`Refer to the boss as "${b}"`), `${p}: ${b}`);
  }
  assert.match(prefix('grumpy', { boss: 'she' }), /"she" \("her"\) or as "the boss"\. This overrides any pronoun/);
});

test('one voice channel: vocal sounds are marked on their cues, lines carry their length', () => {
  const tl = createTimeline([]);
  // a wait on the boss (the agent has replied): the dev's idle
  tl.addIdle({ t1: 0, events: [{ kind: 'agent_final', key: 'r', t: 0, n: 0, text: 'Done.' }] as never }, [{ at: 0, sfx: 'exhale' }, { at: 1, sfx: 'knock' }, { at: 2, say: { text: 'Fine then.' } }], 30, { compress: false });
  const sfx = tl.cues.filter(c => c.type === 'sfx');
  assert.deepEqual(sfx.map(c => [c.name, !!c.vocal]), [['exhale', true], ['knock', false]]);
  const say = tl.cues.find(c => c.type === 'say')!;
  assert.ok(say.type === 'say' && say.dur > 0 && tl.lines[0]!.dur === say.dur);
});

test('the bibles and the prompt never gender the dev or the boss (the boss pronoun is a setting)', () => {
  const texts = personaIds().map(p => [`persona ${p}`, prefix(p)] as const);
  for (const [what, text] of texts) {
    // the boss rule itself names the pronouns; everything else uses none
    const rest = text.replace(/## The boss\n[^\n]*\n/g, '');
    const hits = rest.match(/\b(he|him|his|himself|she|her|hers|herself)\b/gi) ?? [];
    assert.deepEqual(hits, [], `${what}: ${hits.slice(0, 5).join(', ')}`);
  }
});

test('the page never genders the dev: voices are named, never labelled male or female', () => {
  const files = (d: string): string[] => readdirSync(d, { withFileTypes: true }).flatMap(e => e.isDirectory() ? files(join(d, e.name)) : /\.(ts|js|html|json)$/.test(e.name) ? [join(d, e.name)] : []);
  const root = fileURLToPath(new URL('../web/src', import.meta.url));
  for (const f of files(root)) {
    // what the viewer reads: string literals (comments may name the catalogue's gender field)
    const strings = readFileSync(f, 'utf8').replace(/\/\/[^\n]*|\/\*[\s\S]*?\*\//g, '').match(/'[^'\n]*'|"[^"\n]*"|`[^`]*`/g) ?? [];
    const hits = strings.filter(t => /\b(?:Male|Female)\b|[♂♀]/.test(t));
    assert.deepEqual(hits, [], f);
  }
});

test('time of day: an hour maps to morning, afternoon, evening or night', async () => {
  const { timeOfDayAt } = await import('../src/server/follower.ts');
  assert.deepEqual([4, 5, 11, 12, 16, 17, 21, 22, 0].map(timeOfDayAt), ['night', 'morning', 'morning', 'afternoon', 'afternoon', 'evening', 'evening', 'night', 'night']);
});
