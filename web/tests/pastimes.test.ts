// The laptop's pastimes: every game plays out differently (its own seed: the path, the food, the layout, the moves and
// the outcome), as a person plays (pauses, misses, the odd wrong guess), and ends; the material is dealt without
// repeats; the next pastime is never one of the last two; the content keeps the house rules; every sound exists.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { playSnake, playBricks, playMines, scrollFeed, typeTest, trackOrder, soundsBetween } from '../src/pastimes/runs.ts';
import { Deck } from '../src/pastimes/deck.ts';
import { Pastimes, THREADS, POSTS, ORDERS, ORDER_NOTES, ORDER_DONE, KINDS, ORDER_EVERY, THREAD_GAP, fits, type Place } from '../src/pastimes/pick.ts';
import { mulberry32 } from '../src/rng.ts';
import CONTENT from '../src/pastimes/content.json' with { type: 'json' };

const seeds = Array.from({ length: 120 }, (_, i) => i * 7919 + 17);

test('snake: a different path and different food every game; it ends, sooner or later, in a crash', () => {
  const runs = seeds.map(playSnake);
  assert.ok(new Set(runs.map(r => r.bodies.slice(0, 15).map(b => b[0]).join(','))).size >= seeds.length - 2, 'the paths differ');
  assert.ok(new Set(runs.map(r => [...new Set(r.foods)].slice(0, 3).join(','))).size >= seeds.length * 0.95, 'the food turns up in different places');
  const scores = runs.map(r => r.scores.at(-1)!), lengths = runs.map(r => r.length);
  assert.ok(Math.max(...scores) - Math.min(...scores) >= 10, `scores vary: ${Math.min(...scores)}–${Math.max(...scores)}`);
  assert.ok(lengths.every(l => l > 4 && l < 100), `lengths ${Math.min(...lengths).toFixed(0)}–${Math.max(...lengths).toFixed(0)} s`);
  for (const r of runs) { assert.ok(r.sounds.some(s => s.sound === 'game_over')); assert.equal(r.sounds.filter(s => s.sound === 'game_blip').length, r.scores.at(-1)); }
});

test('bricks: the paddle guesses (some misses), and the games end both ways', () => {
  const runs = seeds.map(playBricks), wins = runs.filter(r => r.outcome === 'win').length;
  assert.ok(wins >= 10 && wins <= seeds.length - 30, `wins ${wins} of ${seeds.length}`);
  assert.ok(runs.some(r => r.outcome === 'win' && r.misses.length > 0), 'a win after a miss or two');
  assert.ok(new Set(runs.map(r => Array.from(r.paddle.slice(30, 90)).map(v => v.toFixed(2)).join())).size >= seeds.length * 0.9, 'the paddle moves differently');
  assert.ok(new Set(runs.map(r => r.breaks.slice(0, 6).map(b => b.brick).join(','))).size >= seeds.length * 0.8, 'the bricks go in a different order');
  assert.ok(runs.every(r => r.length > 5 && r.length < 100));
});

test('mines: a different layout every game, thinking pauses, flags, and the odd wrong guess', () => {
  const runs = seeds.map(playMines), losses = runs.filter(r => r.outcome === 'loss');
  assert.equal(new Set(runs.map(r => r.mine.map(Number).join(''))).size, seeds.length, 'every layout differs');
  assert.ok(losses.length >= 20 && losses.length <= seeds.length - 30, `losses ${losses.length} of ${seeds.length}`);
  assert.ok(losses.every(r => r.boom && r.mine[r.boom.cell] && r.opens.length >= 5), 'a loss is a click on a mine, never on the first few clicks');
  const gaps = runs.flatMap(r => r.opens.slice(1).map((o, i) => o.at - r.opens[i]!.at));
  assert.ok(Math.min(...gaps) < 0.4 && Math.max(...gaps) > 1.8, `pauses ${Math.min(...gaps).toFixed(2)}–${Math.max(...gaps).toFixed(2)} s`);
  assert.ok(runs.some(r => r.flags.length > 2));
  for (const r of runs.filter(x => x.outcome === 'win')) { const open = new Set(r.opens.flatMap(o => o.cells)); assert.equal(open.size, r.mine.filter(m => !m).length, 'a win opens every safe cell'); }
});

test('the feed, the typing test and the delivery: each ends, and goes differently each time', () => {
  const feeds = seeds.slice(0, 30).map(s => scrollFeed(s, POSTS.slice(0, 8)));
  assert.ok(new Set(feeds.map(f => f.flicks.map(t => t.toFixed(1)).join())).size === 30 && feeds.every(f => f.length < 60));
  const tests = seeds.slice(0, 30).map(s => typeTest(s, CONTENT.typing[0]!));
  assert.ok(tests.every(t => t.keys.at(-1)!.typed === CONTENT.typing[0]), 'the line ends typed right (typos fixed)');
  assert.ok(tests.some(t => t.accuracy < 100) && new Set(tests.map(t => t.wpm)).size > 8, 'typos sometimes, speeds vary');
  const look = (s: number, final: boolean) => trackOrder(s, { order: ORDERS[0]!, minutes: final ? 3 : 9, trip: 12, final, notes: ['one', 'two'], done: 'Delivered.' });
  const orders = seeds.slice(0, 30).flatMap(s => [look(s, false), look(s, true)]);
  assert.ok(orders.every(o => o.length < 50 && o.notes.length >= 1));
  for (const o of orders.filter(x => x.arriveAt != null)) assert.ok(o.arrivingAt! < o.arriveAt! && o.arriveAt! < o.deliveredAt! && o.deliveredAt! < o.length, 'arriving, the door, delivered, in that order');
  assert.ok(orders.filter(o => o.arriveAt == null).every(o => o.minutes.every(m => m.min > 0)), 'only the last look arrives');
  const r = feeds[0]!; assert.deepEqual(soundsBetween(r, -1, r.length), r.sounds.map(s => s.sound));
});

test('the decks deal everything once before anything comes round again; what does not fit waits in the pack', () => {
  const d = new Deck([1, 2, 3, 4, 5], mulberry32(3)), a = d.take(5), b = d.take(5);
  assert.deepEqual([...a].sort(), [1, 2, 3, 4, 5]); assert.deepEqual([...b].sort(), [1, 2, 3, 4, 5]);
  const e = new Deck([1, 2, 3, 4, 5, 6], mulberry32(5)), odd = e.take(3, n => n % 2 === 1);
  assert.deepEqual([...odd].sort(), [1, 3, 5]);
  assert.equal(e.pick(n => n % 2 === 1), undefined, 'a preference never reshuffles: all odd ones were dealt');
  assert.deepEqual([...e.take(3)].sort(), [2, 4, 6], 'the even ones waited in the pack');
  assert.equal(new Deck([1, 2], mulberry32(1)).next(() => false), undefined);
  const p = new Pastimes(mulberry32(9)), seen = new Set<string>();
  const homeThreads = THREADS.filter(t => fits(t.at, 'home') && !t.after);
  for (let i = 0; i < homeThreads.length; i++) { const th = p.thread(i * 900); const k = th.with + th.messages[0]!.text; assert.ok(!seen.has(k), `a thread twice: ${k}`); seen.add(k); }
});

test('the texts fit the room: nothing from home (the next room, the kettle) in an office or on the station', () => {
  for (const place of ['home', 'office', 'orbit'] as Place[]) {
    const p = new Pastimes(mulberry32(11), place);
    for (let i = 0; i < 300; i++) {
      const th = p.thread(i * 200);
      assert.ok(fits(th.at, place), `${th.with} (${th.at}) in the ${place}`);
      if (place !== 'home') assert.ok(!th.messages.some(m => /next room|kettle|sighing at the screen/.test(m.text)), `${th.messages[0]!.text} away from home`);
      if (place === 'orbit') assert.ok(!['Team chat', 'Facilities'].includes(th.with));
      if (place !== 'orbit') assert.ok(!['Ground', 'Resupply'].includes(th.with));
    }
    const notes = ORDER_NOTES.filter(n => fits(n.at, place)), done = ORDER_DONE.filter(n => fits(n.at, place));
    assert.ok(notes.length >= 15 && done.length >= 5, `${place}: ${notes.length} notes, ${done.length} delivered lines`);
    if (place === 'orbit') assert.ok(!notes.some(n => /street|bin lorry|bicycle|level crossing|pothole|goose|lift/.test(n.text)), 'no street life in orbit');
    assert.ok(THREADS.filter(t => fits(t.at, place)).length >= 60, `${place}: enough threads`);
  }
});

test('small stories: each part comes after the one before, minutes apart; a thread that comes after the food waits for it', () => {
  const arcs = new Map<string, number[]>();
  for (const it of [...THREADS, ...POSTS]) if (it.arc) arcs.set(it.arc, [...(arcs.get(it.arc) ?? []), it.part ?? 1]);
  assert.ok([...arcs.keys()].length >= 10, 'stories in the texts and the feed');
  for (const [arc, parts] of arcs) assert.deepEqual([...parts].sort(), parts.map((_, i) => i + 1), `${arc}: parts 1..n, each once`);
  for (const seed of [1, 2, 3, 4]) {
    const p = new Pastimes(mulberry32(seed), 'home'), seen = new Map<string, Array<{ part: number; t: number }>>();
    let afterAt = -1;
    for (let t = 0; t < 4 * 3600; t += 240) {
      if (t === 3600) p.happened('delivery', t);
      const th = p.thread(t);
      if (th.after) { assert.ok(t >= 3600, 'the after-the-food thread only after the food'); afterAt = t; }
      if (th.arc) seen.set(th.arc, [...(seen.get(th.arc) ?? []), { part: th.part ?? 1, t }]);
      for (const post of p.feed(t + 120, 8)) if (post.arc) seen.set(post.arc, [...(seen.get(post.arc) ?? []), { part: post.part ?? 1, t: t + 120 }]);
    }
    assert.ok(afterAt >= 3600 && afterAt <= 3600 + 600, `the thread about the food comes soon after it (${afterAt})`);
    assert.ok([...seen.values()].filter(v => v.length >= 2).length >= 3, `seed ${seed}: stories move on (${[...seen.entries()].map(([a, v]) => a + v.length).join(' ')})`);
    for (const [arc, v] of seen) for (let i = 1; i < v.length; i++) {
      if (v[i]!.part === 1) continue; // a story told again, much later, from the start
      assert.equal(v[i]!.part, v[i - 1]!.part + 1, `${arc}: in order`);
      assert.ok(v[i]!.t - v[i - 1]!.t >= (THREADS.some(x => x.arc === arc) ? THREAD_GAP : 300), `${arc}: minutes apart`);
    }
  }
});

test('the food: looked at every few minutes, never two new orders close together, and it arrives', () => {
  const p = new Pastimes(mulberry32(21), 'office');
  const looks: Array<{ t: number; final: boolean; min: number; notes: string[] }> = [];
  for (let t = 0; t < 2 * 3600; t += 10) {
    if (p.trip ? t >= p.trip.nextAt : t - p.lastDelivery > ORDER_EVERY) {
      const r = p.run('order', t);
      assert.equal(r.kind, 'order');
      if (r.kind === 'order') looks.push({ t, final: r.arriveAt != null, min: r.minutes[0]!.min, notes: r.notes.map(n => n.text) });
    }
  }
  const finals = looks.filter(l => l.final);
  assert.ok(finals.length >= 2, `orders arrive (${finals.length})`);
  for (let i = 1; i < looks.length; i++) {
    assert.ok(looks[i]!.t - looks[i - 1]!.t >= 60);
    if (!looks[i - 1]!.final) assert.ok(looks[i]!.min <= looks[i - 1]!.min, 'the minutes go down from one look to the next');
  }
  for (let i = 1; i < finals.length; i++) assert.ok(finals[i]!.t - finals[i - 1]!.t > ORDER_EVERY, 'a new order only a while after the last');
  // within one order no note comes twice, and the driver's name is always filled in
  let order: string[] = [];
  for (const l of looks) { for (const n of l.notes) { assert.ok(!order.includes(n), `twice in one order: ${n}`); assert.ok(!n.includes('{driver}')); order.push(n); } if (l.final) order = []; }
});

test('another round: a snake game after a loss usually goes worse than the best so far', () => {
  const p = new Pastimes(mulberry32(31));
  let worse = 0;
  for (let i = 0; i < 40; i++) { const r = p.run('snake', 0, { round: 2, best: 18 }); assert.equal(r.round, 2); assert.equal(r.best, 18); if (r.kind === 'snake' && r.scores.at(-1)! < 18) worse++; }
  assert.ok(worse >= 30, `worse ${worse} of 40`);
  assert.equal(p.run('snake', 0).round, undefined, 'a first game carries no round');
});

test('the next pastime: never one of the last two kinds, the food on its way checked when due', () => {
  const p = new Pastimes(mulberry32(4)), kinds: string[] = [];
  for (let i = 0; i < 300; i++) { const t = i * 30, due = !!p.trip && t >= p.trip.nextAt, k = p.nextKind(t); kinds.push(k); if (due) assert.equal(k, 'order', 'a look at the food when due'); if (k === 'order') p.run('order', t); }
  for (let i = 2; i < kinds.length; i++) if (kinds[i] !== 'order') assert.ok(kinds[i] !== kinds[i - 1] && kinds[i] !== kinds[i - 2], `${kinds.slice(i - 2, i + 1)}`);
  for (const k of KINDS) assert.ok(kinds.includes(k), `${k} comes up`);
});

test('the content: plenty of it, no duplicates, nothing stronger than the F, S and B words, no slurs, no brands', () => {
  assert.ok(THREADS.length >= 60 && THREADS.reduce((a, t) => a + t.messages.length, 0) >= 300, 'hundreds of messages');
  assert.ok(POSTS.length >= 200, 'hundreds of posts');
  assert.ok(THREADS.every(t => t.messages.some(m => m.who === 'me') && t.messages.some(m => m.who === 'them')), 'both sides in every thread');
  assert.equal(new Set(POSTS.map(p => p.text.toLowerCase())).size, POSTS.length, 'no post twice');
  assert.equal(new Set(THREADS.map(t => t.messages.map(m => m.text).join('|'))).size, THREADS.length, 'no thread twice');
  const all = [...THREADS.flatMap(t => t.messages.map(m => m.text)), ...POSTS.flatMap(p => [p.by, p.text, ...(p.poll ?? []).map(o => o[0])]), ...CONTENT.typing, ...CONTENT.orders, ...ORDER_NOTES.map(n => n.text), ...ORDER_DONE.map(n => n.text)];
  const TOO_STRONG = /mother[\s-]*f|\bm\.?f\.?(?:er|ing)?\b|c[u*]nt|n[i1*]gg|f[a@]gg?ot|\bretard|\bspaz|\btranny|\bkike|\bchink|\bwetback|\bpaki\b/i;
  const BRANDS = /\b(uber|deliveroo|just eat|netflix|spotify|youtube|iphone|android|google|facebook|instagram|tiktok|twitter|amazon|ikea|tesco|starbucks|zoom|slack|jira|excel|whatsapp|tetris|nokia)\b/i;
  assert.deepEqual(all.filter(t => TOO_STRONG.test(t)), []);
  assert.deepEqual(all.filter(t => BRANDS.test(t)), []);
  assert.ok(POSTS.every(p => p.text.length <= 140), 'posts fit four lines on a card');
  assert.ok(POSTS.filter(p => p.poll).every(p => p.poll!.reduce((a, o) => a + o[1], 0) === 100), 'a poll adds up');
  assert.ok(POSTS.filter(p => p.pic).every(p => ['jar', 'crisp', 'scream', 'pigeon', 'plant', 'sofa', 'glove', 'wardrobe'].includes(p.pic!)), 'every drawing exists');
  assert.ok(POSTS.filter(p => p.re).every(p => POSTS.some(q => q.by === p.re)), 'a reply answers an account in the feed');
});

test('the content has voices: recurring accounts, friends who text their own way, nothing everyone has heard before', () => {
  const by = new Map<string, number>(); for (const p of POSTS) by.set(p.by, (by.get(p.by) ?? 0) + 1);
  assert.ok([...by.values()].filter(n => n >= 3).length >= 8, 'at least eight accounts come back');
  assert.ok(POSTS.some(p => p.poll) && POSTS.some(p => p.re) && POSTS.some(p => /^[A-Z ,.'!:]{20,}$/.test(p.text)), 'polls, replies, headlines');
  // recycled internet and programmer jokes: the punchlines everyone knows
  const RECYCLED = /10 kinds of people|someone else's computer|other people's computers|works on my machine|two hard things|can i join you|udp|anti-gravity|light attracts bugs|i'm a teapot|unexpected item|undocumented|coffee into (code|errors)|cereal is soup|hot dog a sandwich|tabs vs spaces|centre a div|now i have two problems|turning it off and leaving it off|lol .*condolence/i;
  const text = [...THREADS.flatMap(t => t.messages.map(m => m.text)), ...POSTS.map(p => p.text), ...CONTENT.typing];
  assert.deepEqual(text.filter(t => RECYCLED.test(t)), []);
  // no motif worn out: a duck, a pigeon or an off-and-on-again at most three times in all the material
  for (const motif of [/rubber duck/i, /pigeon/i, /off and on again/i]) assert.ok(text.filter(t => motif.test(t)).length <= 3, `${motif} comes up too often`);
  // the dev doesn't win every exchange the same way: few "define …" or "which …" comebacks
  const mine = THREADS.flatMap(t => t.messages.filter(m => m.who === 'me').map(m => m.text));
  assert.ok(mine.filter(m => /^define\b/i.test(m)).length <= 1 && mine.filter(m => /^which\b/i.test(m)).length <= 3);
  // no one the dev texts shares a name with a colleague in the team chat (the director's list)
  const compile = readFileSync(new URL('../../src/director/compile.ts', import.meta.url), 'utf8');
  const colleagues = (compile.match(/COLLEAGUE_NAMES = \[([^\]]+)\]/)![1]!.match(/'([^']+)'/g) ?? []).map(s => s.slice(1, -1));
  assert.ok(colleagues.length > 10);
  const people = [...Object.keys(CONTENT.contacts), ...ORDERS.map(o => o.driver), ...THREADS.flatMap(t => t.messages.map(m => /^(\w+): /.exec(m.text)?.[1]).filter((n): n is string => !!n))];
  assert.deepEqual(people.filter(n => colleagues.includes(n)), []);
});

test('every sound a pastime makes is one the app has', () => {
  const m = JSON.parse(readFileSync(new URL('../src/audio-manifest.json', import.meta.url), 'utf8')) as Record<string, unknown>;
  const names = new Set(seeds.slice(0, 20).flatMap(s => [playSnake(s), playBricks(s), playMines(s), trackOrder(s, { order: ORDERS[0]!, minutes: 2, trip: 10, final: true, notes: ['x'], done: 'y' }), typeTest(s, CONTENT.typing[0]!)].flatMap(r => r.sounds.map(x => x.sound))));
  for (const n of [...names, 'text_in', 'msg_send']) assert.ok(m[n], `no recording for ${n}`);
});

test('the typing test has a little drama: a clean run is rare, a bad start now and then (cleared, a second go), a best to beat', () => {
  const runs = seeds.map(s => typeTest(s, CONTENT.typing[3]!));
  const flawless = runs.filter(r => r.accuracy === 100).length, restarted = runs.filter(r => r.restarted);
  assert.ok(flawless / runs.length < 0.15, `flawless ${flawless} of ${runs.length}`);
  assert.ok(restarted.length >= 8 && restarted.length <= 35, `restarts ${restarted.length} of ${runs.length}`);
  for (const r of restarted) {
    const cleared = r.keys.findIndex((k, i) => i > 0 && k.typed === '' && r.keys[i - 1]!.typed.length > 5);
    assert.ok(cleared > 0, 'a bad start is cleared before the second go');
    assert.ok(r.accuracy < 100);
  }
  assert.ok(runs.every(r => r.keys.at(-1)!.typed === CONTENT.typing[3]), 'every test ends typed right');
  const p = new Pastimes(mulberry32(8)), a = p.run('typing', 0), b = p.run('typing', 60);
  assert.equal(a.best, undefined, 'the first test has nothing to beat');
  assert.ok(a.kind === 'typing' && b.best === a.wpm, 'the next one shows the best so far');
});
