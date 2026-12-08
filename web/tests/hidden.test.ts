// A hidden tab holds a replay where it is and lets it go on from there (src/hidden.ts); Zen keeps its sound playing
// while its picture waits; live follows and the menu go on.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { HiddenHold, SoundHold, holdFor, type Showing } from '../src/hidden.ts';

test('a hidden tab: a replay is held whole, Zen its picture and clock only (its sound goes on), live and the menu nothing', () => {
  let showing: Showing = 'replay'; const calls: string[] = [];
  const h = new HiddenHold(() => showing, (what, on) => calls.push(`${what} ${on}`));
  h.change(true); h.change(true); // a second "hidden" (some browsers send it twice) holds once
  assert.deepEqual(calls, ['all true']); assert.equal(h.held, 'all');
  h.change(false); h.change(false);
  assert.deepEqual(calls, ['all true', 'all false']); assert.equal(h.held, null);
  showing = 'zen'; h.change(true); assert.equal(h.held, 'picture'); h.change(false);
  assert.deepEqual(calls.slice(2), ['picture true', 'picture false'], 'Zen: the picture waits, the sound plays on');
  for (const s of ['live', null] as Showing[]) { showing = s; h.change(true); h.change(false); }
  assert.equal(calls.length, 4, 'live and the menu: nothing held');
  // held during a replay that ended while hidden: it is still let go on return (the stage and the sound come back)
  showing = 'replay'; h.change(true); showing = null; h.change(false);
  assert.deepEqual(calls.slice(4), ['all true', 'all false']);
  assert.equal(holdFor('zen'), 'picture'); assert.equal(holdFor('replay'), 'all'); assert.equal(holdFor('live'), null);
});

function engine({ voicePlaying = true, music = { on: true, paused: false, track: 'x' as string | null } } = {}) {
  const log: string[] = [];
  const a = {
    ctx: { suspend: async () => { log.push('ctx.suspend'); }, resume: async () => { log.push('ctx.resume'); } },
    voiceEl: { paused: !voicePlaying, ended: false, pause() { this.paused = true; log.push('voice.pause'); }, async play() { this.paused = false; log.push('voice.play'); } },
    music: { on: music.on, paused: music.paused, now: () => music.track, pause() { this.paused = true; log.push('music.pause'); }, resume() { this.paused = false; log.push('music.resume'); } },
  };
  return { a, log };
}

test('the sound holds mid-line (the mix clock stops, the voice and the music pause) and restarts only what was playing', () => {
  const { a, log } = engine(), s = new SoundHold();
  s.set(a, true); s.set(a, true);
  assert.deepEqual(log, ['ctx.suspend', 'voice.pause', 'music.pause']);
  s.set(a, false);
  assert.deepEqual(log.slice(3), ['ctx.resume', 'voice.play', 'music.resume']);
  // music the viewer paused, and no line being spoken: they stay as they were
  const q = engine({ voicePlaying: false, music: { on: true, paused: true, track: 'x' } }), s2 = new SoundHold();
  s2.set(q.a, true); s2.set(q.a, false);
  assert.deepEqual(q.log, ['ctx.suspend', 'ctx.resume']);
  // before the first tap there is no mix at all: nothing to hold
  const n = engine(); const s3 = new SoundHold(); s3.set({ ...n.a, ctx: null }, true);
  assert.deepEqual(n.log, []);
});
