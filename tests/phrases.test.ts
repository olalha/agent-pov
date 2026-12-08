// The phrase library: a pick suits the personality and the voice, never repeats a recent one, and with
// swearing off a swear gives way to its clean twin; the narrator's catalogue lists only what may play.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { pickPhrase, phraseLine, catalogue, categoriesFor, closestPhrase, fits, remapLine } from '../src/shared/phrases.ts';
import type { PhraseLibrary } from '../src/types/phrases.ts';

const take = (voice: string, fit: 'grumpy' | 'happy' | 'both', n = 1) => ({ voice, fit, file: `phrases/${voice}/x${n}.mp3`, dur: 1.2 });
const LIB: PhraseLibrary = {
  categories: [{ id: 'A5', title: 'Small wins', moments: ['test.pass'] }, { id: 'A8', title: 'Quick swears', moments: ['test.fail'] }],
  phrases: [
    { id: 'a5-01', category: 'A5', text: 'There we go…', caption: 'There we go…', takes: [take('oliver', 'both'), take('juniper', 'both')] },
    { id: 'a5-02', category: 'A5', text: '[chuckles] Nice…', caption: 'Nice…', takes: [take('oliver', 'grumpy')] },
    { id: 'a5-03', category: 'A5', text: '[happy] Oh, good…', caption: 'Oh, good…', takes: [take('juniper', 'happy'), take('juniper', 'grumpy', 2)] },
    { id: 'a8-01', category: 'A8', text: 'Fuck…', caption: 'Fuck…', swear: true, clean: 'a8-01c', takes: [take('oliver', 'grumpy')] },
    { id: 'a8-01c', category: 'A8', text: 'Crap…', caption: 'Crap…', twinOf: 'a8-01', takes: [take('oliver', 'grumpy', 2)] },
  ],
};

test('phrases: personality and voice decide; recent ones are skipped', () => {
  assert.equal(fits('both', 'happy'), true); assert.equal(fits('grumpy', 'happy'), false);
  const happy = new Set(Array.from({ length: 20 }, (_, i) => pickPhrase(LIB, { category: 'A5', persona: 'happy', voice: 'juniper', rand: () => i / 20 })!.phrase.id));
  assert.deepEqual([...happy].sort(), ['a5-01', 'a5-03']);
  // a line only this personality says comes before one the other would say too (a take for both, or the same words
  // recorded for each, like a5-03 in Juniper's voice)
  const own: PhraseLibrary = { ...LIB, phrases: [...LIB.phrases, { id: 'a5-04', category: 'A5', text: 'Lovely.', caption: 'Lovely.', takes: [take('juniper', 'happy', 4)] }] };
  const first = new Set(Array.from({ length: 20 }, (_, i) => pickPhrase(own, { category: 'A5', persona: 'happy', voice: 'juniper', rand: () => i / 20 })!.phrase.id));
  assert.deepEqual([...first], ['a5-04']);
  assert.ok(['a5-01', 'a5-03'].includes(pickPhrase(own, { category: 'A5', persona: 'happy', voice: 'juniper', avoid: ['a5-04'], rand: () => 0 })!.phrase.id), 'a shared line once the own ones were said lately');
  assert.equal(pickPhrase(LIB, { category: 'A5', persona: 'happy', voice: 'oliver', rand: () => 0 })!.phrase.id, 'a5-01', 'only what this voice recorded');
  // the personality is per clip: of a5-03's two Juniper takes, a happy episode only ever gets the happy one
  for (let i = 0; i < 10; i++) { const p = pickPhrase(LIB, { ids: ['a5-03'], persona: 'happy', voice: 'juniper', rand: () => i / 10 })!; assert.equal(p.take.file, 'phrases/juniper/x1.mp3'); }
  assert.equal(pickPhrase(LIB, { ids: ['a5-03'], persona: 'grumpy', voice: 'juniper', rand: () => 0 })!.take.file, 'phrases/juniper/x2.mp3');
  assert.equal(pickPhrase(LIB, { category: 'A5', persona: 'grumpy', voice: 'oliver', rand: () => 0 })!.phrase.id, 'a5-02', 'its own line first');
  assert.equal(pickPhrase(LIB, { category: 'A5', persona: 'grumpy', voice: 'oliver', avoid: ['a5-02'], rand: () => 0 })!.phrase.id, 'a5-01');
  assert.equal(pickPhrase(LIB, { ids: ['a5-01', 'a5-02'], persona: 'grumpy', voice: 'oliver', rand: () => 0 })!.phrase.id, 'a5-02', 'from a list of ids too');
  assert.equal(pickPhrase(LIB, { category: 'A5', persona: 'grumpy', voice: 'oliver', avoid: ['a5-01', 'a5-02'] }), null, 'all recent: nothing, rather than a repeat');
});

test('phrases: a swear or its clean twin, by the swearing setting, never both', () => {
  assert.equal(pickPhrase(LIB, { category: 'A8', persona: 'grumpy', voice: 'oliver', swear: 'on' })!.phrase.id, 'a8-01');
  assert.equal(pickPhrase(LIB, { category: 'A8', persona: 'grumpy', voice: 'oliver', swear: 'off' })!.phrase.id, 'a8-01c');
  assert.equal(pickPhrase(LIB, { category: 'A8', persona: 'grumpy', voice: 'oliver', swear: 'bleep' })!.phrase.id, 'a8-01', 'bleeped: the swear (its take says where to bleep)');
  assert.equal(pickPhrase(LIB, { ids: ['a8-01'], persona: 'grumpy', voice: 'oliver', swear: 'bleep' })!.phrase.id, 'a8-01');
  assert.equal(pickPhrase(LIB, { ids: ['a8-01'], persona: 'grumpy', voice: 'oliver', swear: 'off' })!.phrase.id, 'a8-01c', 'asked for by id: still the twin');
});

test('phrases: a line, the narrator\'s catalogue, the moments, captions', () => {
  const p = pickPhrase(LIB, { ids: ['a5-02'], persona: 'grumpy', voice: 'oliver' })!;
  assert.deepEqual(phraseLine(p, 'p1'), { id: 'p1', text: 'Nice…', speak: 'Nice…', dur: 1.2, audio: 'phrases/oliver/x1.mp3', parts: [{ audio: 'phrases/oliver/x1.mp3', dur: 1.2, gap: 0 }], voice: 'oliver', phrase: 'a5-02', strength: 1 });
  const cat = catalogue(LIB, 'grumpy', 'oliver', 'off');
  assert.match(cat, /Small wins: a5-02 • "Nice…" \| a5-01 • "There we go…"/, 'its own lines before the shared ones');
  assert.match(cat, /a8-01c •• "Crap…"/); assert.doesNotMatch(cat, /Fuck/);
  assert.equal(catalogue({ categories: [], phrases: [] }, 'happy', 'juniper'), '');
  assert.deepEqual(categoriesFor(LIB, 'test.pass'), ['A5']);
});

test('phrases: the moments of a stretch of the session, in order', async () => {
  const { momentsOf } = await import('../src/shared/phrases.ts');
  const ev = (o: object) => ({ t: 0, n: 0, key: 'k', ...o });
  assert.deepEqual(momentsOf([
    ev({ kind: 'user_msg', text: 'center the div' }),
    ev({ kind: 'tool_call', id: 'a', tool: 'Edit', toolKind: 'edit', title: 'Edit app.css' }),
    ev({ kind: 'tool_call', id: 'b', tool: 'Bash', toolKind: 'execute', title: 'npm test', command: 'npm test' }),
    ev({ kind: 'tool_result', id: 'b', ok: false, excerpt: '1 failing' }),
    ev({ kind: 'tool_call', id: 'c', tool: 'WebSearch', toolKind: 'search', title: 'flexbox center' }),
    ev({ kind: 'tool_result', id: 'd', ok: false, excerpt: 'ENOENT' }),
    ev({ kind: 'subagent_start', id: 's', title: 'look into it', excerpt: '' }),
    ev({ kind: 'subagent_end', id: 's', excerpt: '' }),
    ev({ kind: 'agent_final', text: 'done' }),
  ]), ['boss.message', 'start', 'test.run', 'test.fail', 'research', 'error', 'colleague.start', 'colleague.back', 'done']);
});

test('phrases: a beat naming a reviewed line becomes that recording; an unknown one is dropped', async () => {
  const { createTimeline } = await import('../src/director/compile.ts');
  const tl = createTimeline([], { phrase: (id) => (id === 'a5-01' ? { id: 'x', text: 'There we go…', speak: 'There we go…', dur: 1.2, audio: 'phrases/oliver/x1.mp3', parts: [{ audio: 'phrases/oliver/x1.mp3', dur: 1.2, gap: 0 }], voice: 'oliver' } : null) });
  tl.addChunk({ i: 0, t0: 0, t1: 2, events: [] } as never, [{ at: 0.2, say: { text: '', phrase: 'a5-01' } }, { at: 6, say: { text: '', phrase: 'nope' } }], { startAt: 0, raw: true });
  assert.equal(tl.lines.length, 1);
  assert.deepEqual({ text: tl.lines[0]!.text, audio: tl.lines[0]!.audio, voice: tl.lines[0]!.voice, parts: tl.lines[0]!.parts?.length }, { text: 'There we go…', audio: 'phrases/oliver/x1.mp3', voice: 'oliver', parts: 1 });
  assert.ok(tl.cues.some(c => c.type === 'say' && (c as { line: string }).line === tl.lines[0]!.id));
});

test('a recorded session directed from the library alone: lines where the moments call for them, spaced, a fix after a failure a big win', async () => {
  const { directFromLibrary } = await import('../src/director/library-direct.ts');
  const { compile } = await import('../src/director/compile.ts');
  const tk = (voice: string) => ({ voice, fit: 'both' as const, file: `phrases/${voice}/x.mp3`, dur: 1 });
  const lib: PhraseLibrary = {
    categories: [{ id: 'A3', title: 'boss', moments: ['boss.message'] }, { id: 'A6', title: 'big win', moments: ['test.fixed'] }, { id: 'A7', title: 'setback', moments: ['test.fail'] }, { id: 'A16', title: 'idle', moments: ['wait'] }],
    phrases: [['a3-01', 'A3'], ['a6-01', 'A6'], ['a7-01', 'A7'], ['a16-01', 'A16']].map(([id, category]) => ({ id: id!, category: category!, text: `${id}…`, caption: `${id}…`, takes: [tk('oliver')] })),
  };
  let n = 0; const ev = (t: number, o: object) => ({ t, n: n++, key: `k${n}`, ...o }) as never;
  const events = [
    ev(0, { kind: 'user_msg', text: 'fix the tests' }),
    ev(20, { kind: 'tool_call', id: 'a', tool: 'Bash', toolKind: 'execute', title: 'npm test', command: 'npm test' }), ev(22, { kind: 'tool_result', id: 'a', ok: false, excerpt: 'fail' }),
    ev(80, { kind: 'tool_call', id: 'b', tool: 'Bash', toolKind: 'execute', title: 'npm test', command: 'npm test' }), ev(82, { kind: 'tool_result', id: 'b', ok: true, excerpt: 'pass' }),
  ];
  const script = directFromLibrary(events, lib, { persona: 'happy', voice: 'oliver', rand: () => 0 });
  const said = script.chunks.flatMap(c => c.beats.map(b => b.say?.phrase)).filter(Boolean);
  assert.deepEqual(said, ['a3-01', 'a7-01', 'a6-01'], 'the boss, the failure, then the fix as a big win');
  assert.deepEqual(script.idles!.map(i => i.beats[0]!.say!.phrase), ['a16-01'], 'one line in the long wait before the second run');
  const tl = compile({ events }, script, { phrase: (id) => ({ id, text: `${id}…`, speak: `${id}…`, dur: 1, audio: 'phrases/oliver/x.mp3', parts: [{ audio: 'phrases/oliver/x.mp3', dur: 1, gap: 0 }], voice: 'oliver' }) });
  assert.ok(tl.lines.length >= 3 && tl.lines.every(l => l.audio === 'phrases/oliver/x.mp3'), 'every line is a bundled recording');
});

test('Repertoire: only prepared lines play, a written one is dropped; the narrator may cause a room event', async () => {
  const { createTimeline } = await import('../src/director/compile.ts');
  const line = { id: 'x', text: 'There we go…', speak: 'There we go…', dur: 1.2, audio: 'phrases/oliver/x1.mp3', parts: [{ audio: 'phrases/oliver/x1.mp3', dur: 1.2, gap: 0 }], voice: 'oliver' };
  const beats = [{ at: 0.2, say: { text: '', phrase: 'a5-01' } }, { at: 14, say: { text: 'A line the narrator wrote itself, right here.' } }, { at: 20, event: 'fart' }, { at: 20.5, event: 'burp' }];
  const rep = createTimeline([], { phrase: () => line, improv: false });
  rep.addChunk({ i: 0, t0: 0, t1: 40, events: [] } as never, beats, { startAt: 0, raw: true });
  assert.deepEqual(rep.lines.map(l => l.text), ['There we go…'], 'Repertoire: the written line is gone');
  assert.deepEqual(rep.cues.filter(c => c.type === 'event').map(c => (c as { name: string }).name), [], 'no room moments while the agent works');
  // the room lives in the waits on the boss (the agent replied): there the narrator may cause an event, one a minute
  const wait = createTimeline([], { phrase: () => line, improv: false });
  wait.addIdle({ t1: 0, events: [{ kind: 'agent_final', key: 'r', t: 0, n: 0, text: 'Done.' }] as never }, [{ at: 2, event: 'fart' }, { at: 3, event: 'burp' }], 40, { compress: false });
  assert.deepEqual(wait.cues.filter(c => c.type === 'event').map(c => (c as { name: string }).name), ['fart'], 'one room event a minute at most');
  // a room event the repertoire has an answer for fires only with its answer
  const answered = createTimeline([], { phrase: (id) => (id === 'a18-11' ? { ...line, phrase: 'a18-11', reacts: 'fart' } : line), improv: false, reactive: new Set(['fart']) });
  answered.addIdle({ t1: 0, events: [{ kind: 'agent_final', key: 'r', t: 0, n: 0, text: 'Done.' }] as never }, [{ at: 2, event: 'fart' }], 40, { compress: false });
  assert.equal(answered.cues.filter(c => c.type === 'event').length, 0, 'no answer placed: the event does not fire');
  const imp = createTimeline([], { phrase: () => line, improv: true });
  imp.addChunk({ i: 0, t0: 0, t1: 40, events: [] } as never, beats, { startAt: 0, raw: true }); // long enough for two lines within the speech budget
  assert.equal(imp.lines.length, 2, 'Improv: the written line plays too');
});

test('Repertoire: the narrator sees a swear as a neutral description, a reaction with what it answers; the prompt says so', async () => {
  const lib: PhraseLibrary = { categories: [...LIB.categories, { id: 'A18', title: 'Reactions to room events' }], phrases: [...LIB.phrases, { id: 'a18-11', category: 'A18', text: '[whispers] Nobody heard that…', caption: 'Nobody heard that…', reacts: 'fart', takes: [take('oliver', 'grumpy')] }] };
  const cat = catalogue(lib, 'grumpy', 'oliver', 'on');
  assert.match(cat, /a8-01 •• "Crap…" \(said with swearing\)/);
  assert.doesNotMatch(cat, /Fuck/);
  assert.match(cat, /a18-11 • "Nobody heard that…" \(after: you fart\)/);
  const { prefix, tail } = await import('../src/director/prompt.ts');
  const { newState, applyPatch } = await import('../src/director/direct.ts');
  const rep = prefix('grumpy', { mode: 'repertoire' });
  assert.match(rep, /## Your repertoire[\s\S]*adults who chose this[\s\S]*## Principles[\s\S]*Cause before effect/);
  assert.doesNotMatch(rep, /## How they talk|## Audio tags|Asterisks mark|## Camera \(the dev's eyes\)/, 'the Repertoire prompt is its own: no line-writing advice, no camera words');
  assert.doesNotMatch(prefix('grumpy', { mode: 'improv' }), /## Your repertoire/);
  const st = newState(); applyPatch(st, null, [{ at: 0, say: { text: '', phrase: 'a8-01' } }]);
  assert.match(tail(st, '#0 +0.0s BOSS: "go"', { i: 0, duration: 1, waitAfter: 0, maxLines: 1, mode: 'repertoire', situation: 'in flight: nothing\n' }, cat), /in flight: nothing[\s\S]*your repertoire[\s\S]*said lately \(don't use these again yet; silence beats a repeat\): a8-01/);
});

test('a saved prepared line in another voice or personality: the same line if recorded for it, else another from its category, else quiet', () => {
  const saved = { ...phraseLine(pickPhrase(LIB, { ids: ['a5-02'], persona: 'grumpy', voice: 'oliver' })!, 'L1'), p: 2 };
  assert.equal(saved.phrase, 'a5-02');
  assert.equal(remapLine(LIB, saved, { persona: 'grumpy', voice: 'oliver' })!.phrase, 'a5-02', 'the same line, recorded for it');
  const other = remapLine(LIB, saved, { persona: 'happy', voice: 'juniper', rand: () => 0 })!;
  assert.ok(['a5-01', 'a5-03'].includes(other.phrase!) && other.id === 'L1' && other.voice === 'juniper', 'another line from the same category, in the new voice');
  const none = remapLine({ ...LIB, phrases: LIB.phrases.filter(p => p.id === 'a5-02') }, saved, { persona: 'happy', voice: 'juniper' });
  assert.equal(none, null, 'nothing in the category for them: the moment goes quiet');
});

test('the shipped library: one take per line, voice and personality; every take on disk; nothing stronger than the F, S and B words', () => {
  const lib = JSON.parse(readFileSync(new URL('../src/config/phrases.json', import.meta.url), 'utf8')) as PhraseLibrary;
  // past the agreed level: nothing of the calibre of "motherfucker", no slur, no religious oath with the F-word, no "bitch"
  const TOO_STRONG = /mother[\s-]*f|\bm\.?f\.?(?:er|ing)?\b|c[u*]nt|n[i1*]gg|f[a@]gg?ot|\bretard|\bspaz|\btranny|\bkike|\bchink|\bwetback|\bpaki\b|\bjesus\W+(?:\w+\W+)?christ\b|\bbitch/i;
  for (const p of lib.phrases) {
    assert.doesNotMatch(`${p.text} ${p.caption}`, TOO_STRONG, p.id);
    for (const t of p.takes) assert.ok(existsSync(new URL(`../web/assets/audio/${t.file}`, import.meta.url)), t.file);
    for (const voice of new Set(p.takes.map(t => t.voice))) for (const persona of ['grumpy', 'happy'])
      assert.ok(p.takes.filter(t => t.voice === voice && fits(t.fit, persona)).length <= 1, `${p.id} ${voice} ${persona}: one take`);
  }
});

test('the shipped library: a sound that is no word reads as a subtitle cue ("(sighs)"), never as a spelling of the sound ("Hhh…")', () => {
  const lib = JSON.parse(readFileSync(new URL('../src/config/phrases.json', import.meta.url), 'utf8')) as PhraseLibrary;
  const SPELT = /\b(?:h{2,}\w*|ha{2,}h\w*|pf+t\w*|heh+|ha!|hm+-hm+-\w*)/i;
  for (const p of lib.phrases) assert.doesNotMatch(p.caption, SPELT, `${p.id}: "${p.caption}"`);
  const cues = lib.phrases.filter(p => /^\([a-z ]+\)$/.test(p.caption)).map(p => p.caption);
  assert.ok(['(sighs)', '(hums)', '(snorts)', '(laughs)'].every(c => cues.includes(c)), cues.join(' '));
});

test('the shipped library: every line is in a category it lists; the tiny-nitpick lines wait for a narrator who reads the ask (no moment calls for them)', () => {
  const lib = JSON.parse(readFileSync(new URL('../src/config/phrases.json', import.meta.url), 'utf8')) as PhraseLibrary;
  const cats = new Set(lib.categories.map(c => c.id));
  for (const p of lib.phrases) assert.ok(cats.has(p.category), `${p.id}: category ${p.category} isn't listed`);
  const pixels = lib.phrases.filter(p => /\bpixels?\b/i.test(p.caption));
  assert.ok(pixels.length, 'the nitpick lines ship');
  for (const p of pixels) for (const m of ['boss.message', 'start', 'done']) assert.ok(!categoriesFor(lib, m).includes(p.category), `${p.id}: free mode would say it at ${m}`);
});

test('the shipped library: where each personality has lines of its own for a moment, a fresh pick never gives both the same line', () => {
  const lib = JSON.parse(readFileSync(new URL('../src/config/phrases.json', import.meta.url), 'utf8')) as PhraseLibrary;
  for (const c of lib.categories) for (const voice of ['oliver', 'juniper']) for (const swear of ['on', 'off'] as const) {
    const said = (persona: string) => new Set(Array.from({ length: 30 }, (_, i) => pickPhrase(lib, { category: c.id, persona, voice, swear, rand: () => i / 30 })?.phrase.id).filter(Boolean));
    const g = said('grumpy'), h = said('happy');
    for (const id of g) assert.ok(!h.has(id), `${c.id} ${voice} swearing ${swear}: both say ${id}`);
  }
});

test('a wait line only while the dev really waits: not when the agent is back at work after a wait, not on a helper left running, yes on a long run', async () => {
  const { createTimeline } = await import('../src/director/compile.ts');
  const lib = (id: string) => ({ id: `x-${id}`, text: `${id}…`, speak: `${id}…`, dur: 1, phrase: id, audio: 'phrases/oliver/x.mp3', parts: [{ audio: 'phrases/oliver/x.mp3', dur: 1, gap: 0 }], voice: 'oliver' });
  const moments = (id: string) => (id.startsWith('a16') ? ['wait'] : id.startsWith('a4') ? ['running'] : undefined);
  let n = 0; const ev = (t: number, o: object) => ({ t, n: n++, key: `k${n}`, ...o }) as never;
  const said = (tl: ReturnType<typeof createTimeline>) => tl.lines.map(l => (l as { phrase?: string }).phrase);
  // the agent replied and the boss waited 40 s; a helper it started never reported back. Then the agent is back: git log.
  const reply = [ev(0, { kind: 'user_msg', text: 'check the log' }), ev(1, { kind: 'subagent_start', id: 'h1', agent: 'helper', task: 'look around' }), ev(3, { kind: 'agent_final', text: 'Done.' }), ev(4, { kind: 'turn_end', pendingSubagents: 1 })];
  const back = [ev(44, { kind: 'user_msg', text: 'and now?' }), ev(45, { kind: 'tool_call', id: 'g', tool: 'Bash', toolKind: 'execute', title: 'git log', command: 'git log' })];
  const live = createTimeline([...reply, ...back], { phrase: lib, moments, improv: false });
  live.addChunk({ i: 0, t0: 0, t1: 4, events: reply }, [], { startAt: 0, react: true });
  live.addIdle({ t1: 4, events: reply }, [{ at: 2, say: { text: '', phrase: 'a4-01' } }], 40, { startAt: 6, compress: false });
  live.addChunk({ i: 1, t0: 44, t1: 45, events: back }, [{ at: 0.5, say: { text: '', phrase: 'a16-06' } }], { startAt: 50, react: true });
  assert.deepEqual(said(live), [], 'no "still going…" in the wait on the boss (the helper left running is no run), no idle mutter as the agent gets back to work');
  // the same command running long (a minute, its result known in a replay): a "still going…" fits, and an idle mutter too
  const long = [ev(100, { kind: 'tool_call', id: 'b', tool: 'Bash', toolKind: 'execute', title: 'npm run build', command: 'npm run build' })];
  const done = [ev(160, { kind: 'tool_result', id: 'b', ok: true, excerpt: 'built' })];
  const replay = createTimeline([...long, ...done], { phrase: lib, moments, improv: false });
  replay.addChunk({ i: 0, t0: 100, t1: 100, events: long }, [{ at: 0.5, say: { text: '', phrase: 'a4-02' } }]);
  assert.deepEqual(said(replay), ['a4-02'], 'a long run the dev waits on: a "still going…" line fits');
  // live, where the result isn't known yet: the call has to have run a while on the timeline first
  const run = [ev(200, { kind: 'tool_call', id: 'c', tool: 'Bash', toolKind: 'execute', title: 'npm test', command: 'npm test' })];
  const now = createTimeline(run, { phrase: lib, moments, improv: false });
  now.addChunk({ i: 0, t0: 200, t1: 200, events: run }, [{ at: 0.5, say: { text: '', phrase: 'a4-03' } }], { startAt: 10, react: true });
  assert.deepEqual(said(now), [], 'a call just started: not yet "still going…"');
  now.addChunk({ i: 1, t0: 200, t1: 200, events: [] }, [{ at: 0, say: { text: '', phrase: 'a16-07' } }], { startAt: 25, react: true });
  assert.deepEqual(said(now), ['a16-07'], '15 s into the run: an idle mutter fits');
});

test('phrases: the recording closest to a written line (budget spent, no usable alt): shared words, the moment, never a recent one, else none', () => {
  const lib: PhraseLibrary = { ...LIB, phrases: [...LIB.phrases, { id: 'a5-04', category: 'A5', text: 'Green. Actually green, for once.', caption: 'Green. Actually green, for once.', takes: [take('oliver', 'both')] }] };
  const o = { persona: 'grumpy', voice: 'oliver' };
  assert.equal(closestPhrase(lib, 'Nice. Actually nice, for once.', o), 'a5-04', 'the most words in common');
  assert.equal(closestPhrase(lib, 'Nice. Actually nice.', { ...o, avoid: ['a5-04'] }), 'a5-02', 'the next closest when that one was said lately (a filler, but close)');
  assert.equal(closestPhrase(LIB, 'Finally!', { ...o, moments: ['test.pass'] }), 'a5-01', 'no shared word: a line of the category the moment calls for');
  assert.equal(closestPhrase(lib, 'The invoice table has a password in it.', o), null, 'nothing close: silence beats a random line');
  assert.equal(closestPhrase(lib, 'Actually green, for once.', { persona: 'happy', voice: 'juniper' }), null, 'only what this voice and personality can play');
});

test('Repertoire: a written thought plays as a caption the dev does not say (no audio, marked), at most one every 90 s', async () => {
  const { createTimeline, THOUGHT_GAP } = await import('../src/director/compile.ts');
  const { validateBeats } = await import('../src/director/direct.ts');
  const line = { id: 'x', text: 'There we go…', speak: 'There we go…', dur: 1.2, audio: 'phrases/oliver/x1.mp3', parts: [{ audio: 'phrases/oliver/x1.mp3', dur: 1.2, gap: 0 }], voice: 'oliver' };
  const beats = validateBeats([{ at: 0.2, say: { phrase: 'a5-01' } }, { at: 10, say: { thought: 'Third time in ledger.ts. It knows me now.' } }, { at: 40, say: { thought: 'Still the half cent.' } }, { at: 12, say: { text: 'A spoken line the narrator wrote.' } }]);
  assert.deepEqual(beats[1]!.say, { text: 'Third time in ledger.ts. It knows me now.', thought: true, p: 1 });
  const rep = createTimeline([], { phrase: () => line, improv: false });
  rep.addChunk({ i: 0, t0: 0, t1: 200, events: [] } as never, beats, { startAt: 0, raw: true });
  assert.deepEqual(rep.lines.map(l => [l.text, !!l.thought, l.audio ?? null]), [['There we go…', false, 'phrases/oliver/x1.mp3'], ['Third time in ledger.ts. It knows me now.', true, null]], 'the thought plays unvoiced; the second came too soon; a written spoken line is still dropped');
  assert.equal(THOUGHT_GAP, 90);
});

test('live Improv: a written line too long to finish before the next message plays only for a BIG moment', async () => {
  const { createTimeline } = await import('../src/director/compile.ts');
  const { LIVE_LINE_MAX_S } = await import('../src/server/follower.ts');
  const long = 'This is the kind of line that goes on and on about the ledger and the rounding and the boss and everything else that happened today';
  const tl = createTimeline([], { improv: true, maxLineS: LIVE_LINE_MAX_S });
  tl.addChunk({ i: 0, t0: 0, t1: 120, events: [] } as never, [{ at: 0, say: { text: long, p: 2 } }, { at: 20, say: { text: 'Half a cent. Again.', p: 2 } }, { at: 60, say: { text: `${long}, really`, p: 3 } }], { startAt: 0, raw: true });
  assert.deepEqual(tl.lines.map(l => l.text), ['Half a cent. Again.', `${long}, really`], 'the long p2 line goes; a short one and a BIG one play');
  assert.ok(tl.dropped.some(d => d.reason === 'long'));
  const replay = createTimeline([], { improv: true }); // offline compile (the demo): no cap
  replay.addChunk({ i: 0, t0: 0, t1: 60, events: [] } as never, [{ at: 0, say: { text: long, p: 2 } }], { startAt: 0, raw: true });
  assert.equal(replay.lines.length, 1);
});

test('a line\'s level against the others: its category\'s offset plus its strength\'s, resolved into the line (and its clean twin\'s own)', async () => {
  const { levelDb, withLevels, phraseLineWithTwin } = await import('../src/shared/phrases.ts');
  const levels = { categories: { A8: -1, A17: -3 }, strength: { 1: 0, 2: 1.5, 3: 3 } };
  const loud = { id: 'a9-x', category: 'A9', text: 'Are you KIDDING me???', caption: 'Are you KIDDING me???', takes: [] };
  assert.equal(levelDb(loud, levels), 3, 'a crash-out (strength 3)');
  assert.equal(levelDb({ ...loud, category: 'A17', text: 'Hhh…' }, levels), -3, 'a sigh');
  assert.equal(levelDb({ ...loud, category: 'A5', text: 'Nice…' }, levels), 0);
  const shout = { ...LIB, phrases: LIB.phrases.map(p => (p.id === 'a8-01' ? { ...p, text: 'FUCK!!!', caption: 'FUCK!!!' } : p)) };
  const lib = withLevels(shout, levels), byId = new Map(lib.phrases.map(p => [p.id, p]));
  assert.equal(byId.get('a8-01')!.gainDb, 2, 'a shouted swear: strength 3 (+3), its category -1');
  assert.equal(byId.get('a8-01c')!.gainDb, 0.5, 'its clean twin, said quietly: strength 2 (+1.5), -1');
  assert.equal(byId.get('a5-01')!.gainDb, undefined, 'level: nothing to carry');
  const swear = pickPhrase(lib, { ids: ['a8-01'], persona: 'grumpy', voice: 'oliver', swear: 'on' })!;
  const line = phraseLineWithTwin(lib, swear, 'l1', 'grumpy', 'oliver');
  assert.equal(line.gainDb, 2);
  assert.equal(line.clean!.gainDb, 0.5, 'the clean twin at its own level');
  assert.equal(phraseLine(pickPhrase(lib, { ids: ['a5-01'], persona: 'happy', voice: 'oliver' })!, 'l2').gainDb, undefined);
});

test('the shipped levels: every category and strength they name exists, and a crash-out plays well above a sigh', async () => {
  const { loadPhrases } = await import('../src/server/phrases.ts');
  const levels = JSON.parse(readFileSync(new URL('../src/config/phrase-levels.json', import.meta.url), 'utf8')) as { categories: Record<string, number>; strength: Record<string, number> };
  const lib = loadPhrases(), cats = new Set(lib.categories.map(c => c.id));
  for (const c of Object.keys(levels.categories)) assert.ok(cats.has(c), `a category of the library: ${c}`);
  assert.deepEqual(Object.keys(levels.strength).sort(), ['1', '2', '3']);
  for (const v of [...Object.values(levels.categories), ...Object.values(levels.strength)]) assert.ok(Math.abs(v) <= 6, `${v} dB: a nudge, not a remix`);
  const mean = (cat: string) => { const ps = lib.phrases.filter(p => p.category === cat); return ps.reduce((a, p) => a + (p.gainDb ?? 0), 0) / ps.length; };
  assert.ok(mean('A9') - mean('A17') >= 5, `crash-outs ${mean('A9')} dB, non-word sounds ${mean('A17')} dB`);
  assert.ok(lib.phrases.some(p => p.gainDb), 'resolved as the library loads');
});

test('live: a prepared filler (a hum, an "Okay…") plays at most every four minutes; other lines are not held back', async () => {
  const { createTimeline, FILLER_GAP } = await import('../src/director/compile.ts');
  const mk = (id: string) => ({ id: 'x', text: id === 'f' ? 'Okay… okay.' : 'Half a cent. Again.', speak: '', dur: 1.2, audio: `phrases/oliver/${id}.mp3`, parts: [{ audio: `phrases/oliver/${id}.mp3`, dur: 1.2, gap: 0 }], voice: 'oliver', phrase: id });
  const tl = createTimeline([], { phrase: (id) => mk(id), improv: false, filler: (id) => id.startsWith('f'), speech: 1 });
  tl.addChunk({ i: 0, t0: 0, t1: 60, events: [] } as never, [{ at: 0, say: { text: '', phrase: 'f1' } }, { at: 30, say: { text: '', phrase: 'f2' } }, { at: 50, say: { text: '', phrase: 'g' } }], { startAt: 0, raw: true });
  tl.addChunk({ i: 1, t0: 60, t1: 70, events: [] } as never, [{ at: 0, say: { text: '', phrase: 'f3' } }], { startAt: FILLER_GAP + 20, raw: true });
  assert.deepEqual(tl.lines.map(l => l.phrase), ['f1', 'g', 'f3'], 'the second filler 30 s later goes; a real line plays; a filler four minutes on plays');
});
