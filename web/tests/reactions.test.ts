// The page's own picks from the phrase library (a room event's reaction, a wait's mutter): one chooser that knows what
// the dev said lately. Never the line just said (the "Phew…" twice in a row), the ones not said lately first.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Heard, chooseFresh, reaction, idleLine, canReact, previewLine } from '../src/reactions.ts';
import { mulberry32 } from '../src/rng.ts';
import { signaturesOf, standalone } from '../src/home/previews.ts';
import data from '../../src/config/phrases.json' with { type: 'json' };
import type { PhraseLibrary } from '../../src/types/phrases.ts';

const LIB = data as unknown as PhraseLibrary;
const WHO = [['grumpy', 'oliver'], ['grumpy', 'juniper'], ['happy', 'oliver'], ['happy', 'juniper']] as const;

test('Heard: the last line said, and how many lines ago each was', () => {
  const h = new Heard();
  assert.equal(h.last, null); assert.equal(h.ago('a17-10'), Infinity);
  h.said('a17-10'); h.said('a16-01'); h.said(undefined); h.said('a17-10');
  assert.equal(h.last, 'a17-10'); assert.equal(h.ago('a17-10'), 0); assert.equal(h.ago('a16-01'), 1);
});

test('a wait\'s mutters: never the one just said, and every one in the pool before any comes round again', () => {
  for (const [persona, voice] of WHO) {
    const heard = new Heard(), rand = mulberry32(3), said: string[] = [];
    for (let i = 0; i < 400; i++) {
      const l = idleLine({ persona, voice, swear: 'off', heard, rand });
      assert.ok(l, `${persona} ${voice}: a mutter`);
      if (said.length) assert.notEqual(l.phrase, said.at(-1), `${persona} ${voice}: ${l.text} twice in a row`);
      said.push(l.phrase!); heard.said(l.phrase);
    }
    const pool = new Set(said).size;
    assert.equal(new Set(said.slice(0, pool)).size, pool, `${persona} ${voice}: the first ${pool} all different`);
  }
});

test('the bug it fixes: a line id ("idle-a17-10") said is the phrase a17-10, so it is never picked straight after', () => {
  const heard = new Heard();
  for (let i = 0; i < 300; i++) {
    const l = idleLine({ persona: 'happy', voice: 'juniper', swear: 'off', heard, rand: mulberry32(i) })!;
    heard.said(l.phrase);
    const next = idleLine({ persona: 'happy', voice: 'juniper', swear: 'off', heard, rand: mulberry32(i + 1000) })!;
    assert.notEqual(next.phrase, l.phrase);
  }
});

test('room events: a reaction never repeats the line just said; a pool of one just said stays quiet, and the event waits', () => {
  for (const [persona, voice] of WHO) {
    for (const ev of [...new Set(LIB.phrases.filter(p => p.reacts).map(p => p.reacts!))]) {
      if (!canReact(ev, { persona, voice, swear: 'on' })) continue;
      const heard = new Heard(), rand = mulberry32(7);
      let last: string | null = null;
      for (let i = 0; i < 40; i++) {
        const l = reaction(ev, { persona, voice, swear: 'on', heard, rand });
        if (!l) { assert.equal(canReact(ev, { persona, voice, swear: 'on', heard }), false, `${ev}: quiet only when the room's event can't happen now`); heard.said('a16-01'); last = 'a16-01'; continue; }
        assert.notEqual(l.phrase, last, `${persona} ${voice} ${ev}: twice in a row`);
        heard.said(l.phrase); last = l.phrase!;
      }
    }
  }
});

test('swearing off: a swearing line gives way to its clean twin; on: never both in one pool', () => {
  const swears = LIB.phrases.filter(p => p.swear && p.clean);
  assert.ok(swears.length > 0);
  let both = 0;
  for (const p of swears) for (const [persona, voice] of WHO) {
    for (let i = 0; i < 10; i++) {
      const off = chooseFresh([p.id, p.clean!], { persona, voice, swear: 'off', rand: mulberry32(i) });
      if (off) assert.ok(!off.phrase.swear, `${p.id}: clean with swearing off`);
      // the original recorded in this voice and personality: with swearing on, it and never its twin
      if (chooseFresh([p.id], { persona, voice, swear: 'on' })?.phrase.id !== p.id) continue;
      both++;
      assert.equal(chooseFresh([p.id, p.clean!], { persona, voice, swear: 'on', rand: mulberry32(i) })?.phrase.id, p.id);
    }
  }
  assert.ok(both > 0);
});

test('no voice, no line', () => {
  assert.equal(idleLine({ persona: 'happy', voice: null, swear: 'off', heard: new Heard() }), null);
  assert.equal(reaction('knock', { persona: 'happy', voice: null, swear: 'off' }), null);
});

test('Pick the dev\'s preview lines: every one before any comes round again', () => {
  for (const [persona, voice] of WHO) {
    const o = { signatures: signaturesOf(persona), standalone: standalone() }, heard: string[] = [];
    for (let l = previewLine(persona, voice, { heard, ...o }); l && !heard.includes(l.phrase!); l = previewLine(persona, voice, { heard, ...o })) heard.push(l.phrase!);
    assert.ok(heard.length >= 10, `${persona} ${voice}: sample lines (${heard.length})`);
    // a line came round again: every one has been heard, so no new one turns up after it
    for (let i = 0; i < 20; i++) assert.ok(heard.includes(previewLine(persona, voice, { heard, ...o })!.phrase!), `${persona} ${voice}: a line not heard yet, after a repeat`);
  }
});
