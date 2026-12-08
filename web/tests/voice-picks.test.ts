// Who is at the desk is chosen where it is used: Pick the dev before an episode and the face button while
// watching, the last pick remembered per browser. Settings has no personality or voice rows; its Your voices
// keeps the list, and Pick the dev offers those voices before a live follow at Improv only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { voiceChips, chosenVoice, pickVoice } from '../src/home/voice-picks.ts';

const src = (p: string) => readFileSync(new URL(p, import.meta.url), 'utf8');
const LIB = [{ id: 'oliver', label: 'Oliver' }, { id: 'juniper', label: 'Juniper' }];
const MINE = [{ id: 'Mine0000Voice', name: 'Mine' }];

test('Settings has no personality or voice rows; the face button still switches them while watching', () => {
  const w = src('../src/watch.ts');
  const groups = w.slice(w.indexOf('this.panel = settingsPanel({'), w.indexOf('onSettings((name, v) => {'));
  assert.ok(groups.length > 1000, 'the Settings groups were found');
  assert.doesNotMatch(groups, /key: 'persona'|key: 'voice'|key: 'liveVoice'|label: 'Personality'/, 'no personality or voice row (the Voice volume stays)');
  assert.match(groups, /ex\('Your voices'/, 'Your voices stays (the list of your own voices)');
  // the face button writes the same settings, and the watch view acts on them (the demo's variant, a live switch)
  const handler = w.slice(w.indexOf('onSettings((name, v) => {'));
  assert.match(handler, /\(name === 'persona' \|\| name === 'voice'\) && this\.demoSource/);
  assert.match(handler, /\/api\/switch\?fid=/);
  const own = src('../src/home/server-settings.ts');
  const block = own.slice(own.indexOf('private drawOwn('), own.indexOf('private drawNarrator('));
  assert.doesNotMatch(block, /role="radio"|data-own|setSetting\('liveVoice', b\./, 'Your voices lists, adds and removes: it picks nothing');
  assert.match(block, /Pick the dev/, 'and says where one is chosen');
});

test('Pick the dev and the face pop-up write the choice through the settings (remembered per browser)', () => {
  const who = src('../src/who-ui.ts');
  assert.match(who, /setSetting\(b\.dataset\.key as Key/, 'the face pop-up');
  assert.match(who, /group\('Personality', 'persona'[^]*group\('Voice', 'voice'[^]*group\('Swearing', 'swear', SWEARING\)/, 'the face pop-up has swearing beside personality and voice');
  const home = src('../src/home/home.ts');
  const setup = home.slice(home.indexOf('showSetup(): void {'), home.indexOf('private stopPreview('));
  assert.match(setup, /setSetting\('persona', b\.dataset\.persona!\)/);
  assert.match(setup, /pickVoice\(chips, b\.dataset\.voice!\)/);
  assert.match(setup, /setSetting\('voice', save\.voice\)/);
  assert.match(setup, /setSetting\('liveVoice', save\.liveVoice\)/);
});

test('the last pick is remembered across page loads', async () => {
  const store = new Map<string, string>();
  const was = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => { store.set(k, v); } } });
  try {
    const url = new URL('../src/settings.ts', import.meta.url).href;
    const first = await import(`${url}?load=1`);
    const chips = voiceChips(LIB, { live: true, speech: 'improv', custom: MINE });
    first.setSetting('persona', 'grumpy');
    const save = pickVoice(chips, 'juniper');
    first.setSetting('voice', save.voice); first.setSetting('liveVoice', save.liveVoice);
    first.setSetting('liveVoice', pickVoice(chips, 'custom:Mine0000Voice').liveVoice);
    const again = await import(`${url}?load=2`); // a fresh page: reads what was saved
    assert.equal(again.setting('persona'), 'grumpy');
    assert.equal(again.setting('voice'), 'juniper');
    assert.equal(again.setting('liveVoice'), 'custom:Mine0000Voice');
  } finally {
    if (was) Object.defineProperty(globalThis, 'localStorage', was); else delete (globalThis as { localStorage?: unknown }).localStorage;
  }
});

test("Pick the dev's voices: the library's; the viewer's own only before a live follow at Improv only", () => {
  assert.deepEqual(voiceChips(LIB, { live: false, speech: 'improv', custom: MINE }).map(c => c.id), ['oliver', 'juniper'], 'the demo: never your own');
  assert.deepEqual(voiceChips(LIB, { live: true, speech: 'mostly-improv', custom: MINE }).map(c => c.id), ['oliver', 'juniper'], 'not at a mix: prepared lines are in the library voices');
  const chips = voiceChips(LIB, { live: true, speech: 'improv', custom: MINE });
  assert.deepEqual(chips.map(c => [c.id, c.label, c.own]), [['oliver', 'Oliver', false], ['juniper', 'Juniper', false], ['custom:Mine0000Voice', 'Mine', true]]);
  // chosen: the own voice when offered and last picked, else the library voice
  assert.equal(chosenVoice(chips, 'juniper', 'custom:Mine0000Voice'), 'custom:Mine0000Voice');
  assert.equal(chosenVoice(chips, 'juniper', ''), 'juniper');
  assert.equal(chosenVoice(voiceChips(LIB, { live: false, custom: MINE }), 'juniper', 'custom:Mine0000Voice'), 'juniper', 'the demo ignores it');
  assert.equal(chosenVoice(chips, 'juniper', 'custom:Gone0000Voice'), 'juniper', 'a removed voice falls back');
  // a click: one chip chosen; a library voice ends an own-voice pick only where those are offered
  assert.deepEqual(pickVoice(chips, 'custom:Mine0000Voice'), { liveVoice: 'custom:Mine0000Voice' });
  assert.deepEqual(pickVoice(chips, 'oliver'), { voice: 'oliver', liveVoice: '' });
  assert.deepEqual(pickVoice(voiceChips(LIB, { live: false, custom: MINE }), 'oliver'), { voice: 'oliver' }, 'the demo keeps the live pick');
  assert.deepEqual(pickVoice(chips, 'nobody'), {});
});
