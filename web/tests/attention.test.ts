// The camera rules, checked on the attention module with a fake rig: the head reacts after an
// event (never before), stays put when already on the screen, never looks away while words are typed,
// and while working only takes quick, small looks, sometimes with one short blink.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Attention, GESTURE_EYES, CREAK_GAP } from '../src/attention.ts';
import type { RigLike } from '../src/attention.ts';

// angles from the screen to each anchor (degrees); 'desk' is the only one within a quick look's 40°
const ANGLES: Record<string, number> = { locked: 0, back: 60, window: 90, door: 100, desk: 30, clock: 70 };
/** Which way each anchor is from the screen (degrees right): the desk is to the left. */
const SIDE: Record<string, number> = { locked: 0, back: 0, window: 90, door: -100, desk: -30, clock: 70 };
function fakeRig() {
  const calls: Array<{ t: number; shot: string; off?: [number, number] }> = [], blinks: Array<{ t: number; len: number }> = [];
  let now = 0;
  const rig: RigLike & { calls: typeof calls; blinks: typeof blinks; at(t: number): void } = {
    shots: Object.fromEntries(Object.keys(ANGLES).map(k => [k, {}])), alias: {},
    external: null, state: null, calm: 1, micro: 1, target: 'back', gest: null, gesturing: false,
    resolve: (s) => (s in ANGLES ? s : 'back'),
    set(shot, o) { calls.push({ t: now, shot, ...(o?.off ? { off: o.off } : {}) }); this.target = shot; },
    jump(shot) { this.target = shot; },
    anchor: () => ({ lean: 0.5 }),
    angleTo(shot) { return Math.abs((ANGLES[shot] ?? 60) - (ANGLES[this.target] ?? 0)); },
    dirTo(shot) { return [(SIDE[shot] ?? 0) - (SIDE[this.target] ?? 0), 0]; },
    gesture: () => 0,
    longBlink(len = 0.6) { blinks.push({ t: now, len }); },
    readAt() {},
    calls, blinks, at(t) { now = t; },
  };
  return rig;
}
type Frame = { typing?: boolean };
/** Run attention from t0 to t1 at 60 fps; frame(t) gives the screen state at t. */
function run(a: Attention, rig: ReturnType<typeof fakeRig>, t0: number, t1: number, frame: (t: number) => Frame = () => ({})) {
  for (let t = t0; t < t1; t += 1 / 60) { rig.at(t); a.update(1 / 60, t, true, { screenIn: Infinity, ...frame(t) }); }
}
function working(rng = 1) {
  const rig = fakeRig(), a = new Attention(rig);
  a.reset(0); a.rng = mulberryish(rng);
  a.cue({ type: 'shot', app: 'term', ok: true }, 0, true);
  a.settle(0, {});
  rig.calls.length = 0;
  return { rig, a };
}
// a tiny deterministic generator, so each test can try several seeds
function mulberryish(seed: number) { let s = seed * 9301 + 49297; return () => { s = (s * 9301 + 49297) % 233280; return s / 233280; }; }

test('a boss message while the dev looks away: the head turns back 0.2–0.5 s after it, never before', () => {
  for (let seed = 1; seed <= 10; seed++) {
    const rig = fakeRig(), a = new Attention(rig);
    a.reset(0); a.rng = mulberryish(seed);
    run(a, rig, 0, 4);                       // idle: wandering
    assert.equal(a.state, 'wander');
    rig.calls.length = 0;
    rig.at(4); a.cue({ type: 'chat.boss' }, 4, false);
    run(a, rig, 4, 5);
    const back = rig.calls.find(c => c.shot === 'locked');
    assert.ok(back, 'turns back to the screen');
    assert.ok(back.t >= 4.2 - 1e-9 && back.t <= 4.5 + 1 / 60, `turned at ${back.t.toFixed(3)} s`);
    assert.ok(!rig.calls.some(c => c.t < 4.2 - 1e-9), 'nothing moves before the reaction time');
  }
});

test('already on the screen: a message moves nothing', () => {
  const { rig, a } = working();
  assert.equal(a.state, 'focus');
  rig.at(1); a.cue({ type: 'chat.boss' }, 1, false);
  run(a, rig, 1, 2.5);
  assert.deepEqual(rig.calls, []);
});

test('never a look away while words are typed, not even for a knock', () => {
  const { rig, a } = working();
  run(a, rig, 0, 10, () => ({ typing: true }));
  rig.at(10); a.cue({ type: 'sfx', name: 'knock' }, 10, false);
  run(a, rig, 10, 12, () => ({ typing: true }));
  assert.ok(!rig.calls.some(c => c.shot === 'door'), 'no look at the door while typing');
  run(a, rig, 12, 15, () => ({ typing: false }));
  const door = rig.calls.find(c => c.shot === 'door');
  assert.ok(door, 'the knock gets its look once the typing stops');
  assert.ok(door.t >= 12.8 - 1e-9, `not before the typing hold: ${door.t.toFixed(2)} s`);
});

test('while working only quick, small looks (and maybe one short blink), then straight back', () => {
  let blinked = 0;
  for (let seed = 1; seed <= 12; seed++) {
    const { rig, a } = working(seed);
    a.setLevel('lively'); // honours every hint: the test is about where and how long, not how often
    a.focusSince = -10;
    const keepWorking = (t: number) => { if (Math.abs(t % 2) < 1 / 60) a.cue({ type: 'shot', app: 'term', ok: true }, t, true); return {}; };
    rig.at(1); a.cue({ type: 'camera', shot: 'window' }, 1, false);
    run(a, rig, 1, 4, keepWorking);
    const look = rig.calls.find(c => c.shot !== 'locked');
    assert.ok(look, `seed ${seed}: a look happens`);
    assert.equal(look.shot, 'desk', 'the far window becomes a near look');
    const back = rig.calls.find(c => c.shot === 'locked' && c.t > look.t);
    assert.ok(back && back.t - look.t <= 1.1 + 1 / 30, `back after ${back ? (back.t - look.t).toFixed(2) : '∞'} s`);
    for (const b of rig.blinks) { assert.equal(b.len, 0.16); assert.ok(b.t >= look.t && b.t <= back.t); blinked++; }
  }
  assert.ok(blinked > 0, 'some quick looks carry one short blink');
});

test('an idle gag mid-work is dropped; a knock mid-typing waits', () => {
  const { rig, a } = working();
  run(a, rig, 0, 1);
  assert.equal(a.gag({ name: 'cat', shot: 'desk' }, 1), 'drop');
  rig.at(1); a.update(1 / 60, 1, true, { typing: true });
  assert.equal(a.gag({ name: 'knock', shot: 'door' }, 1.02), 'wait');
});

test('varied quick looks while working: many places on both sides, never the same move twice in a row, different lengths, sometimes a second look', () => {
  const moves: string[] = [], lengths: number[] = []; let seconds = 0, chained = 0;
  for (let seed = 1; seed <= 6; seed++) {
    const { rig, a } = working(seed);
    a.varied = true; a.setLevel('lively'); a.focusSince = -10;
    const keepWorking = (t: number) => { if (Math.abs(t % 2) < 1 / 60) a.cue({ type: 'shot', app: 'term', ok: true }, t, true); return {}; };
    // a director hint every 30 s, far away: each becomes a quick look near the screen
    for (let k = 0; k < 20; k++) { const t0 = 1 + k * 30; rig.at(t0); a.cue({ type: 'camera', shot: 'window' }, t0, false); run(a, rig, t0, t0 + 30, keepWorking); }
    const away = rig.calls.filter(c => c.shot !== 'locked' || c.off);
    const key = (c: { shot: string; off?: [number, number] }) => (c.off ? `aside ${c.off.join(',')}` : c.shot);
    for (let i = 0; i < away.length; i++) {
      moves.push(key(away[i]!));
      const back = rig.calls.find(c => c.t > away[i]!.t && c.shot === 'locked' && !c.off);
      if (back) lengths.push(+(back.t - away[i]!.t).toFixed(2));
      if (i && back && away[i - 1] && rig.calls.indexOf(away[i]!) === rig.calls.indexOf(away[i - 1]!) + 1) chained++;
    }
    for (let i = 1; i < away.length; i++) assert.notEqual(key(away[i]!), key(away[i - 1]!), `seed ${seed}: the same move twice in a row (${key(away[i]!)})`);
    // the working rule holds: a look beside the screen stays small (40° at most)
    for (const c of away) if (c.off) assert.ok(Math.hypot(...c.off) <= 40, `a small look: ${c.off}`);
    seconds += 600;
  }
  const distinct = new Set(moves);
  assert.ok(distinct.size >= 6, `many different moves: ${[...distinct].join(' · ')}`);
  const right = moves.filter(m => /^aside (\d|[1-9])/.test(m) && !/^aside -/.test(m)).length, left = moves.filter(m => /^aside -/.test(m) || m === 'desk').length;
  assert.ok(left > 0 && right > 0, `both sides: ${left} left, ${right} right`);
  assert.ok(Math.max(...lengths) - Math.min(...lengths) > 0.4, `different lengths: ${Math.min(...lengths)}–${Math.max(...lengths)} s`);
  assert.ok(chained > 0, 'now and then a second look before coming back');
  assert.ok(moves.length / seconds * 60 < 3, `still rare while working: ${moves.length} looks in ${seconds / 60} min`);
});

test('the plain looks are unchanged when the varied ones are off (the demo keeps its camera)', () => {
  // the same seed with varied off picks the near sight every time
  const { rig, a } = working(3);
  a.setLevel('lively'); a.focusSince = -10;
  const keepWorking = (t: number) => { if (Math.abs(t % 2) < 1 / 60) a.cue({ type: 'shot', app: 'term', ok: true }, t, true); return {}; };
  for (let k = 0; k < 6; k++) { const t0 = 1 + k * 30; rig.at(t0); a.cue({ type: 'camera', shot: 'window' }, t0, false); run(a, rig, t0, t0 + 30, keepWorking); }
  const away = rig.calls.filter(c => c.shot !== 'locked' || c.off);
  assert.ok(away.length > 0 && away.every(c => c.shot === 'desk' && !c.off), away.map(c => c.shot).join(', '));
});

/** Work for 8 s, the reply, a 45 s wait on the boss, the boss's message: n times. Returns what the rig was asked and
 *  the state changes and sounds, with their times. */
function waits(varied: boolean, n = 16, seed = 5, creaks?: () => number) {
  const rig = fakeRig(), sfx: Array<[number, string]> = [], states: Array<[number, string]> = [];
  let now = 0;
  const a = new Attention(rig, { onSfx: (name) => sfx.push([+now.toFixed(3), name]) });
  a.reset(seed); a.varied = varied; a.setLevel('normal');
  if (creaks) a.srng = creaks;
  let t = 1, was = '';
  const step = (t1: number, f: (u: number) => void = () => {}) => { for (; now < t1; now += 1 / 60) { f(now); rig.at(now); a.update(1 / 60, now, true, { screenIn: Infinity }); if (a.state !== was) { was = a.state; states.push([+now.toFixed(3), a.state]); } } };
  now = t;
  for (let k = 0; k < n; k++) {
    step(t + 8, (u) => { if (Math.abs(u % 1) < 1 / 60) a.cue({ type: 'shot', app: 'term', ok: true }, u, false); });
    a.cue({ type: 'chat.reply' }, now, false); t = now;
    step(t + 45); t = now;
    a.cue({ type: 'chat.boss' }, now, false);
  }
  return { rig, a, sfx, states };
}

test('varied looks around while waiting: both ways, not always the same first look, never the same move twice in a row, different lengths', () => {
  const { rig } = waits(true);
  const key = (c: { shot: string; off?: [number, number] }) => (c.off ? `${c.shot} ${c.off.join(',')}` : c.shot);
  const around = rig.calls.filter(c => c.shot !== 'locked');
  const side = (c: { shot: string; off?: [number, number] }) => (SIDE[c.shot] ?? 0) + (c.off?.[0] ?? 0);
  const left = around.filter(c => side(c) < -5).length, right = around.filter(c => side(c) > 5).length;
  assert.ok(left >= 4 && right >= 4 && Math.min(left, right) / Math.max(left, right) > 0.3, `both ways: ${left} left, ${right} right`);
  for (let i = 1; i < around.length; i++) assert.notEqual(key(around[i]!), key(around[i - 1]!), `the same move twice in a row: ${key(around[i]!)}`);
  assert.ok(new Set(around.map(key)).size >= 6, `many different moves: ${[...new Set(around.map(key))].join(' · ')}`);
  // the first look of each wait (after the reply): not always the same, never the same twice running
  const firsts: string[] = []; let prev = 'locked';
  for (const c of rig.calls) { if (prev === 'locked' && c.shot !== 'locked') firsts.push(key(c)); prev = c.off ? 'x' : c.shot; }
  assert.ok(new Set(firsts).size >= 3, `first looks: ${firsts.join(' · ')}`);
  const lengths = around.map((c, i) => { const nx = rig.calls[rig.calls.indexOf(c) + 1]; return nx ? nx.t - c.t : null; }).filter((x): x is number => x != null);
  assert.ok(Math.max(...lengths) - Math.min(...lengths) > 3, `different lengths: ${Math.min(...lengths).toFixed(1)}–${Math.max(...lengths).toFixed(1)} s`);
  assert.ok(lengths.some(l => l < 2), 'now and then a short look at something else');
});

test('the varied looks around move only the camera: every state change and every sound comes at the same time as with the plain ones', () => {
  const plain = waits(false), varied = waits(true);
  assert.deepEqual(varied.states, plain.states, 'the same states at the same times (stretches included)');
  assert.deepEqual(varied.sfx, plain.sfx, 'the same sounds (the chair) at the same times');
  assert.ok(plain.sfx.length > 0, 'the chair creaks in the waits');
  assert.notDeepEqual(varied.rig.calls.map(c => c.shot), plain.rig.calls.map(c => c.shot), 'only where the eyes go differs');
});

test('the chair creaks on some of the moves in it, not all, never two close together; the same seed creaks at the same times', () => {
  const { sfx, states } = waits(false, 16, 5);
  const leans = states.filter(([, s], i) => s === 'wander' && states[i - 1]?.[1] === 'focus').length;
  const creaks = sfx.filter(([, n]) => n === 'creak').map(([t]) => t);
  assert.ok(leans >= 12, `lean-backs: ${leans}`);
  assert.ok(creaks.length >= 3 && creaks.length <= leans * 0.75, `${creaks.length} creaks on ${leans} lean-backs`);
  for (let i = 1; i < creaks.length; i++) assert.ok(creaks[i]! - creaks[i - 1]! >= CREAK_GAP, `creaks ${creaks[i - 1]} and ${creaks[i]}`);
  assert.deepEqual(waits(false, 16, 5).sfx, sfx, 'a replay creaks the same');
});

test('the creaks come from a stream of their own: always or never creaking, the head moves the same', () => {
  const always = waits(true, 8, 5, () => 0), never = waits(true, 8, 5, () => 0.999);
  assert.ok(always.sfx.length > 0 && never.sfx.length === 0);
  assert.deepEqual(always.states, never.states);
  assert.deepEqual(always.rig.calls, never.rig.calls);
});

/** A long wait on the boss, looking around (as Zen's room stretches are); the share of time the eyes are off the screen. */
function lookAround(zen: boolean, seconds = 600, seed = 3) {
  const rig = fakeRig(), a = new Attention(rig);
  a.reset(seed); a.varied = true; a.setLevel('normal'); a.zen = zen;
  a.cue({ type: 'chat.reply' }, 1, false);
  let away = 0;
  for (let t = 1; t < seconds; t += 1 / 60) { rig.at(t); a.update(1 / 60, t, true, { screenIn: Infinity }); if (rig.target !== 'locked' || a.state === 'stretch') away += 1 / 60; }
  return { rig, a, share: away / seconds };
}

test('a pastime begun while the dev looks around: back to the laptop once that look is over, then the eyes stay on it', () => {
  const { rig, a } = lookAround(false, 60);
  assert.equal(a.state, 'wander');
  a.pastime = true;
  let t = 60, back: number | null = null;
  for (; t < 120; t += 1 / 60) { rig.at(t); a.update(1 / 60, t, true, { screenIn: Infinity }); if (back == null && (a.state as string) === 'focus') back = t; }
  assert.ok(back != null && back - 60 < 12, `back on the laptop after ${back == null ? 'never' : (back - 60).toFixed(1) + ' s'}`);
  assert.equal(a.state, 'focus');
});

test('Zen: the dev still looks around, just less (the eyes rest on the screen more often and longer)', () => {
  const plain = lookAround(false), zen = lookAround(true);
  assert.ok(zen.share < plain.share - 0.1, `away ${(plain.share * 100).toFixed(0)} % → ${(zen.share * 100).toFixed(0)} % in Zen`);
  assert.ok(zen.share > 0.3, `still looks around: ${(zen.share * 100).toFixed(0)} %`);
});

test('on a pastime, a room event gets a short glance and the eyes come back to the laptop (never a look around)', () => {
  const rig = fakeRig(), a = new Attention(rig);
  a.reset(2); a.setLevel('normal'); a.pastime = true;
  a.cue({ type: 'chat.reply' }, 0, false);
  run(a, rig, 0, 10);
  assert.equal(a.state, 'focus', 'on the laptop for the pastime');
  assert.equal(a.gag({ name: 'can', shot: 'desk' } as never, 10), 'now');
  assert.equal(a.state, 'glance');
  let back: number | null = null, wandered = false;
  for (let t = 10; t < 30; t += 1 / 60) { rig.at(t); a.update(1 / 60, t, true, { screenIn: Infinity }); if (a.state === 'wander') wandered = true; if (back == null && a.state === 'focus') back = t; }
  assert.ok(back != null && back - 10 < 2.5, `back after ${back == null ? 'never' : (back - 10).toFixed(1) + ' s'}`);
  assert.ok(!wandered, 'never a look around on a pastime');
});

test('on a pastime, a room event that comes while a text is being typed waits for it (never dropped), then gets its glance', () => {
  const rig = fakeRig(), a = new Attention(rig);
  a.reset(4); a.setLevel('normal'); a.pastime = true;
  a.cue({ type: 'chat.reply' }, 0, false);
  run(a, rig, 0, 10);
  assert.equal(a.state, 'focus');
  // the dev types a reply in the texts (the pastime keeps the hands busy)
  run(a, rig, 10, 12, () => ({ typing: true }));
  assert.equal(a.gag({ name: 'can', shot: 'desk' } as never, 12), 'wait', 'it waits while the typing goes on');
  run(a, rig, 12, 14);
  assert.equal(a.gag({ name: 'can', shot: 'desk' } as never, 14), 'now', 'then it plays, with a glance');
  assert.equal(a.state, 'glance');
});

test('a small sound in the room while the agent works: at most a quick glance, never while words are typed or a line plays', () => {
  const { rig, a } = working();
  run(a, rig, 0, 8);
  rig.calls.length = 0;
  // typing: the sound waits (the player holds it a few seconds), no look
  rig.at(8); a.update(1 / 60, 8, true, { typing: true, screenIn: Infinity });
  assert.equal(a.ambient({ name: 'phone', shot: 'desk', work: true }, 8.02), 'wait');
  assert.equal(rig.calls.length, 0);
  run(a, rig, 8.02, 10);
  // quiet screen: a quick glance at the desk (near), then straight back
  assert.equal(a.ambient({ name: 'phone', shot: 'desk', work: true }, 10), 'now');
  assert.equal(a.state, 'glance');
  run(a, rig, 10, 12);
  assert.equal(a.state, 'focus', 'back on the screen within a second or so');
  assert.deepEqual(rig.calls.map(c => c.shot), ['desk', 'locked']);
  // far away (the window behind): heard, no turn
  rig.calls.length = 0;
  assert.equal(a.ambient({ name: 'gust', shot: 'window', work: true }, 20), 'now');
  assert.equal(rig.calls.length, 0, 'a far sound gets no look while working');
  // a line about the screen playing: heard, no look
  a.cue({ type: 'say', dur: 3 }, 21, false);
  assert.equal(a.ambient({ name: 'phone', shot: 'desk', work: true }, 21.5), 'now');
  assert.equal(rig.calls.filter(c => c.shot === 'desk').length, 0);
});

// Zen, a game on the laptop: every head move is tagged eyes-on-the-laptop or away; only a look away holds the pastime,
// and a game in front is paused (its pause screen up) before the head goes
test('head moves are tagged: a neck roll, a flinch, relief keep the eyes on the laptop; a glance, the big stretch, rubbing the eyes are away', () => {
  assert.deepEqual(Object.entries(GESTURE_EYES).filter(([, e]) => e === 'laptop').map(([n]) => n).sort(), ['flinch', 'neck', 'relief']);
  const rig = { ...fakeRig(), gesture: () => 2.6 }, a = new Attention(rig);
  a.reset(2); a.pastime = true;
  a.cue({ type: 'chat.reply' }, 0, false);
  run(a, rig, 0, 10);
  let asked = 0; a.beforeAway = () => { asked++; return 0.5; };
  assert.ok(a.eyesOnLaptop());
  assert.ok(a.startGesture('neck', 10));
  assert.equal(a.state, 'stretch'); assert.ok(a.eyesOnLaptop(), 'a neck roll: the face stays on the screen');
  assert.equal(asked, 0, 'nothing to pause for a tilt');
  run(a, rig, 10, 14);
  assert.equal(a.state, 'focus', 'back to the pastime after the roll');
  assert.ok(a.startGesture('rubEyes', 14));
  assert.equal(asked, 1, 'rubbing the eyes: the game is paused first');
  assert.equal(a.state, 'focus', 'still on the screen while the pause screen comes up');
  run(a, rig, 14, 14.6);
  assert.equal(a.state, 'stretch'); assert.ok(!a.eyesOnLaptop(), 'eyes shut: away');
});

test('a room event during a game: pause first, then the look, then back (the move waits for the pause screen)', () => {
  const rig = fakeRig(), a = new Attention(rig);
  a.reset(2); a.setLevel('normal'); a.pastime = true;
  a.cue({ type: 'chat.reply' }, 0, false);
  run(a, rig, 0, 10);
  const asked: number[] = []; a.beforeAway = (t) => { asked.push(t); return 0.5; };
  rig.calls.length = 0;
  assert.equal(a.gag({ name: 'can', shot: 'desk' } as never, 10), 'now', 'the sound plays now');
  assert.deepEqual(asked, [10]);
  assert.equal(a.state, 'focus'); assert.ok(a.heldAway);
  run(a, rig, 10, 10.45);
  assert.equal(a.state, 'focus', 'the head waits for the pause screen');
  assert.ok(!rig.calls.some(c => c.shot === 'desk'));
  run(a, rig, 10.45, 10.6);
  assert.equal(a.state, 'glance', 'then it turns');
  assert.ok(rig.calls.some(c => c.shot === 'desk' && c.t >= 10.5));
  let back: number | null = null;
  for (let t = 10.6; t < 20; t += 1 / 60) { rig.at(t); a.update(1 / 60, t, true, { screenIn: Infinity }); if (back == null && a.state === 'focus') back = t; }
  assert.ok(back != null && back < 13, 'and comes back to the game');
  assert.equal(asked.length, 1, 'one pause for one look');
});

test('nothing to pause (a feed, no game): a look away starts at once', () => {
  const rig = fakeRig(), a = new Attention(rig);
  a.reset(2); a.setLevel('normal'); a.pastime = true;
  a.cue({ type: 'chat.reply' }, 0, false);
  run(a, rig, 0, 10);
  a.beforeAway = () => 0;
  assert.equal(a.gag({ name: 'can', shot: 'desk' } as never, 10), 'now');
  assert.equal(a.state, 'glance');
});

test('a boss message while a look waits for the pause: the look is dropped, the eyes stay on the screen', () => {
  const rig = fakeRig(), a = new Attention(rig);
  a.reset(2); a.setLevel('normal'); a.pastime = true;
  a.cue({ type: 'chat.reply' }, 0, false);
  run(a, rig, 0, 10);
  a.beforeAway = () => 0.5;
  a.gag({ name: 'can', shot: 'desk' } as never, 10);
  a.cue({ type: 'chat.boss' }, 10.2, false);
  run(a, rig, 10.2, 11);
  assert.equal(a.state, 'focus'); assert.equal(a.heldAway, null);
});

test('a game is paused only while it is being played: its end screen (game over, a win) needs no pause', async () => {
  const { inPlay } = await import('../src/pastime-hold.ts');
  const snake = { kind: 'snake', crashAt: 20, length: 24 } as never, mines = { kind: 'mines', endAt: 30, length: 34 } as never, feed = { kind: 'feed', length: 40 } as never;
  assert.ok(inPlay(snake, 10)); assert.ok(!inPlay(snake, 21), 'game over on screen');
  assert.ok(inPlay(mines, 29)); assert.ok(!inPlay(mines, 31));
  assert.ok(!inPlay(feed, 5), 'a feed is never paused: it just stops');
});
