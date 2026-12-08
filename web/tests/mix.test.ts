// The mix's levels: the volume sliders and the data's trims as bus gains (mix.ts), and audio.ts using them.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { musicGain, musicBusGain, MUSIC_LEVEL_DB, dbGain, liftGain, ROOM_LIFT_DB } from '../src/mix.ts';
import { DEFAULTS } from '../src/settings.ts';

const audio = readFileSync(new URL('../src/audio.ts', import.meta.url), 'utf8');
const db = (g: number) => 20 * Math.log10(g);

test('the music sits 4 dB up on its bus (data, so saved volumes get it too): the default slider plays it about where 80 % of a plain gain would', () => {
  assert.equal(MUSIC_LEVEL_DB, 4);
  assert.ok(Math.abs(db(musicBusGain(DEFAULTS.volMusic)) - db(0.8)) < 0.2, `${db(musicBusGain(DEFAULTS.volMusic)).toFixed(2)} dB`);
  for (const v of [0, 0.25, 0.5, 0.75, 1]) assert.ok(Math.abs(musicBusGain(v) - musicGain(v) * dbGain(4)) < 1e-12);
  assert.equal(musicBusGain(0), 0, 'off is off');
  assert.ok(musicGain(1) > musicGain(0.5) && musicGain(0.5) === 0.5, 'the slider itself is as it was');
});

test('audio.ts sets the music bus from the trimmed gain, at the start and on every volume change', () => {
  assert.equal(audio.match(/musicBusGain\(this\.vol\.music\)/g)?.length, 2);
  assert.doesNotMatch(audio, /[^s]musicGain\(/);
});

test('where nobody talks (the menu, Zen) the room and the music come up a few dB; with the dev talking, or a voice heard, they don\'t', () => {
  assert.ok(ROOM_LIFT_DB >= 3 && ROOM_LIFT_DB <= 6, `${ROOM_LIFT_DB} dB`);
  assert.ok(Math.abs(db(liftGain(true, false)) - ROOM_LIFT_DB) < 1e-9);
  assert.equal(liftGain(true, true), 1, 'a voice preview in the menu: the room as under the dev');
  assert.equal(liftGain(false, false), 1, 'an episode: as it was');
  assert.equal(liftGain(false, true), 1);
});

test('the lift carries the room, its effects and the music; the voice and the interface go round it; a heard voice takes it away', () => {
  assert.match(audio, /this\.ambBus\.connect\(this\.lift\)/);
  assert.match(audio, /this\.sfxBus\.connect\(this\.lift\)/);
  assert.match(audio, /this\.musicBus\.connect\(this\.lift\)/);
  assert.match(audio, /this\.voiceBus\.connect\(this\.master\)/);
  assert.match(audio, /this\.uiBus\.connect\(this\.master\)/);
  assert.match(audio, /this\.lift\.connect\(this\.master\)/);
  assert.match(audio, /private speechDip[\s\S]*?this\.voiceHeard = dip; this\.liftTo\(/);
});

test('the modes set it: the menu and Zen up, an episode level (into it with the tilt down, back up with the tilt up; deep links too)', () => {
  const home = readFileSync(new URL('../src/home/home.ts', import.meta.url), 'utf8'), watch = readFileSync(new URL('../src/watch.ts', import.meta.url), 'utf8');
  assert.match(home, /async start\([\s\S]*?setQuietMode\(route\.kind === 'zen', 1\.8\)[\s\S]*?playPath\(tiltDownPath/, 'into an episode: with the tilt down');
  assert.match(home, /back\(to[\s\S]*?setQuietMode\(true, 1\.8\)[\s\S]*?this\.menuShot\(1\.8\)/, 'back to the menu: with the tilt up');
  assert.match(watch, /  zen\(\): void \{[\s\S]*?setQuietMode\(true\)/);
  assert.match(watch, /  follow\(id[\s\S]*?setQuietMode\(false\)/);
  assert.match(watch, /  async replaySaved\([\s\S]*?setQuietMode\(false\)/);
  assert.match(audio, /private quietMode = true/, 'a page opens on the menu (or the wake screen): up');
});
