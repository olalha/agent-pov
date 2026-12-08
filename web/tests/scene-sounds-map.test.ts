// A first visit loads only the shared sounds and its room's own (src/scene-sound-map.ts); src/scene-sounds.json
// says which are whose and must match the sources (run `node tools/scene-sounds.ts` after a change).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { namesIn, roomSounds, soundsFor } from '../src/scene-sound-map.ts';
import { scanSources } from '../tools/scene-sounds-scan.ts';

test('src/scene-sounds.json is current (else: node tools/scene-sounds.ts)', () => {
  const file = JSON.parse(readFileSync(new URL('../src/scene-sounds.json', import.meta.url), 'utf8'));
  assert.deepEqual(file, scanSources());
});

test('a room owns the sounds only its own code names, or its prefix; shared code and loops keep theirs for all', () => {
  const names = new Set(['knock', 'gong', 'dog_bark', 'closet_drip', 'closet_hum', 'lift_ding']);
  const map = roomSounds({
    closet: `ev: () => sfx('closet_drip'); const x = "knock";`,
    coworking: 'idle: [{ sfx: \'gong\' }, { sfx: "dog_bark" }, { sfx: `lift_ding` }]',
    openplan: "sfx('lift_ding') // 'not_a_sound'",
  }, `play('knock')`, names, new Set(['closet_hum']));
  assert.deepEqual(map, { closet: ['closet_drip'], coworking: ['dog_bark', 'gong', 'lift_ding'], openplan: ['lift_ding'] });
  assert.deepEqual([...namesIn('a("gong") b(\'gongs\') c(`dog_bark`)', names)], ['gong', 'dog_bark']);
});

test('a room loads the shared sounds, its own and the ones it shares with another room; never another room\'s alone', () => {
  const map = { closet: ['closet_drip'], coworking: ['dog_bark', 'gong', 'lift_ding'], openplan: ['lift_ding'] };
  const all = ['knock', 'knock~2', 'gong', 'dog_bark~b', 'closet_drip', 'lift_ding', 'type_tick_1'];
  assert.deepEqual(soundsFor('openplan', map, all), ['knock', 'knock~2', 'lift_ding', 'type_tick_1']);
  assert.deepEqual(soundsFor('coworking', map, all), ['knock', 'knock~2', 'gong', 'dog_bark~b', 'lift_ding', 'type_tick_1']);
  assert.deepEqual(soundsFor('', map, all), ['knock', 'knock~2', 'type_tick_1'], 'no room yet: the shared ones');
});

test('every room in the map exists, and the busiest rooms own their gag sounds', () => {
  const file = JSON.parse(readFileSync(new URL('../src/scene-sounds.json', import.meta.url), 'utf8')) as Record<string, string[]>;
  assert.deepEqual(Object.keys(file).sort(), ['afterhours', 'closet', 'coworking', 'nightshift', 'openplan', 'orbital', 'skyscraper']);
  assert.ok(file.coworking!.includes('dog_bark') && file.skyscraper!.includes('helicopter_pass') && file.orbital!.includes('orbital_chime'));
});
