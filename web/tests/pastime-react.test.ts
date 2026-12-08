// A laptop pastime's moments (a game lost or won, a post liked) and the dev's non-word sounds for them: tied to what
// shows (never before it), rare and spread out, never the same sound twice in a row; a wait's mutter keeps clear of them.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { playSnake, playBricks, playMines, scrollFeed, typeTest, trackOrder, momentsOf, momentsBetween } from '../src/pastimes/runs.ts';
import { answersMoment, mutterClear, PASTIME_REACT, AFTER_MOMENT } from '../src/pastime-react.ts';
import { pastimeLine, pastimeClips, Heard, PASTIME_REACTIONS } from '../src/reactions.ts';
import { mulberry32 } from '../src/rng.ts';
import data from '../../src/config/phrases.json' with { type: 'json' };
import type { PhraseLibrary } from '../../src/types/phrases.ts';

const LIB = data as unknown as PhraseLibrary;
const WHO = [['grumpy', 'oliver'], ['grumpy', 'juniper'], ['happy', 'oliver'], ['happy', 'juniper']] as const;
const posts = Array.from({ length: 12 }, (_, i) => ({ by: `acct${i}`, text: `post number ${i} with a few words in it` }));

test('a game\'s moment is its end as it sounds (the crash, the boom, the win), never before it; a liked post is funny', () => {
  for (let seed = 1; seed <= 60; seed++) {
    const snake = playSnake(seed), sm = momentsOf(snake);
    assert.deepEqual(sm.map(m => m.kind), ['loss']); assert.equal(sm[0]!.at, snake.sounds.find(s => s.sound === 'game_over')!.at);
    assert.ok(sm[0]!.at >= snake.crashAt, 'not before the crash');
    const mines = playMines(seed), mm = momentsOf(mines);
    assert.equal(mm.length, 1);
    if (mines.outcome === 'loss') { assert.equal(mm[0]!.kind, 'loss'); assert.ok(mm[0]!.at >= mines.boom!.at, 'not before the boom'); }
    else assert.equal(mm[0]!.kind, 'win');
    const bricks = playBricks(seed), bm = momentsOf(bricks);
    assert.deepEqual(bm.map(m => m.kind), [bricks.outcome]); assert.ok(bm[0]!.at >= bricks.endAt);
    const typing = typeTest(seed, 'the quick brown fox jumps over the lazy dog'), tm = momentsOf(typing);
    assert.deepEqual(tm.map(m => m.kind), typing.sounds.some(s => s.sound === 'game_win') ? ['win'] : []);
    const feed = scrollFeed(seed, posts);
    assert.deepEqual(momentsOf(feed).map(m => m.at), feed.likes.map(l => l.at));
    assert.ok(momentsOf(feed).every(m => m.kind === 'funny'));
  }
  const order = trackOrder(3, { order: { dish: 'noodles', place: 'Wok', driver: 'Sam' }, minutes: 6, trip: 12, final: true, notes: [], done: 'Delivered' });
  assert.deepEqual(momentsOf(order), []);
  const run = playSnake(5), at = momentsOf(run)[0]!.at;
  assert.deepEqual(momentsBetween(run, 0, at - 0.01), []); assert.deepEqual(momentsBetween(run, at - 0.01, at), ['loss']); assert.deepEqual(momentsBetween(run, at, at + 5), []);
});

test('which moments get a sound: never within three minutes of the last, never in Zen\'s first minute, never right after a line', () => {
  const base = { t: 600, lastAnswer: -1e9, lineEnd: -1e9, zenSince: null };
  assert.equal(answersMoment('win', base, 0), true);
  assert.equal(answersMoment('win', { ...base, lastAnswer: 600 - PASTIME_REACT.gap + 1 }, 0), false, 'too soon after the last');
  assert.equal(answersMoment('win', { ...base, t: 30, zenSince: 0 }, 0), false, 'Zen settles in first');
  assert.equal(answersMoment('win', { ...base, lineEnd: 595 }, 0), false, 'the dev just spoke');
  assert.equal(answersMoment('funny', base, 0.99), false, 'only some of the time');
});

test('an hour of Zen with a moment every 15–45 s: the sounds come rarely and spread out (never two within three minutes)', () => {
  const r = mulberry32(11), kinds = ['loss', 'win', 'funny'] as const;
  let t = 0, lastAnswer = -1e9; const answered: number[] = [];
  while (t < 3600) {
    t += 15 + r() * 30;
    if (answersMoment(kinds[Math.floor(r() * 3)]!, { t, lastAnswer, lineEnd: lastAnswer + 2, zenSince: 0 }, r())) { answered.push(t); lastAnswer = t; }
  }
  assert.ok(answered.length >= 6 && answered.length <= 20, `${answered.length} in an hour`);
  for (let i = 1; i < answered.length; i++) assert.ok(answered[i]! - answered[i - 1]! >= PASTIME_REACT.gap);
  assert.ok(answered[0]! >= PASTIME_REACT.settle);
});

test('the sounds: non-word ones only, two or more for every moment in every voice and personality, never the same twice in a row', () => {
  const nonWord = new Set(LIB.phrases.filter(p => p.category === 'A17').map(p => p.id));
  for (const ids of Object.values(PASTIME_REACTIONS)) for (const id of ids) assert.ok(nonWord.has(id), `${id} is a non-word sound`);
  for (const [persona, voice] of WHO) for (const moment of ['loss', 'win', 'funny'] as const) {
    const heard = new Heard(), seen = new Set<string>(); let last: string | null = null;
    for (let i = 0; i < 60; i++) {
      const l = pastimeLine(moment, { persona, voice, swear: 'off', heard, rand: mulberry32(i) });
      assert.ok(l, `${persona} ${voice} ${moment}`);
      assert.notEqual(l.phrase, last, `${persona} ${voice} ${moment}: ${l.text} twice in a row`);
      heard.said(l.phrase); last = l.phrase!; seen.add(l.phrase!);
    }
    assert.ok(seen.size >= 2, `${persona} ${voice} ${moment}: ${seen.size} sounds`);
  }
  for (const v of ['oliver', 'juniper']) assert.ok(pastimeClips(v).length >= 6 && pastimeClips(v).every(f => f.includes(`/${v}/`)), v);
});

test('a wait\'s mutter keeps clear of a pastime\'s moment: none just after one (the demo\'s boom, then the coffee line), none that a moment would land in', () => {
  // the happy demo: the mines boom at 221.0 s, the page's mutter at 222.5 s
  assert.equal(mutterClear({ t: 222.5, lastMoment: 221.0, momentIn: Infinity, len: 3.2 }), false);
  assert.equal(mutterClear({ t: 221.0 + AFTER_MOMENT, lastMoment: 221.0, momentIn: Infinity, len: 3.2 }), true);
  assert.equal(mutterClear({ t: 300, lastMoment: -1e9, momentIn: 2.5, len: 3.2 }), false, 'a game about to end');
  assert.equal(mutterClear({ t: 300, lastMoment: -1e9, momentIn: 9, len: 3.2 }), true);
});
