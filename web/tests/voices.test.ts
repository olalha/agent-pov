// The voices the page knows (src/voices.ts): the server's library voices and each personality's own, a fallback
// with no answer, and the voice that speaks for a choice.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { FALLBACK, voicesFrom, voices, learnVoices, voiceNow } from '../src/voices.ts';

const OPTIONS = {
  voices: [
    { id: 'ada', label: 'Ada', gender: 'female', library: true },
    { id: 'bo', label: 'Bo', gender: 'male', library: true },
    { id: 'cy', label: 'Cy (standard)', gender: 'male' },
    { id: 'dee', label: 'Dee', library: true },
  ],
  personas: [{ id: 'grumpy', voice: 'bo' }, { id: 'happy', voice: 'ada' }, { id: 'quiet', voice: null }],
};

test("the server's answer: its library voices by name, in the choosers' order, and each personality's own", () => {
  const v = voicesFrom(OPTIONS);
  assert.deepEqual(v.library, [{ id: 'bo', label: 'Bo' }, { id: 'ada', label: 'Ada' }], 'library voices only, the standard ones left out');
  assert.deepEqual(v.own, { grumpy: 'bo', happy: 'ada' });
});

test('no answer, or one that names none: the fallback', () => {
  assert.deepEqual(voicesFrom(null), FALLBACK);
  assert.deepEqual(voicesFrom({ voices: [], personas: [] }), FALLBACK);
  assert.equal(FALLBACK.library.length, 2);
  for (const id of Object.values(FALLBACK.own)) assert.ok(FALLBACK.library.some(x => x.id === id), `${id} is a fallback voice`);
});

test('the voice that speaks: the chosen library voice, else the personality\'s own, else the first', () => {
  const v = voicesFrom(OPTIONS);
  assert.equal(voiceNow('grumpy', 'ada', v), 'ada', 'a chosen library voice');
  assert.equal(voiceNow('grumpy', 'default', v), 'bo', 'none chosen: its own');
  assert.equal(voiceNow('calm', 'default', v), 'ada', 'a former id reads as its personality');
  assert.equal(voiceNow('happy', 'cy', v), 'ada', 'a voice that is no library voice counts as none chosen');
  assert.equal(voiceNow('quiet', 'default', v), 'bo', 'no own voice: the first');
  assert.equal(voiceNow('grumpy', 'default', { library: v.library, own: { grumpy: 'cy' } }), 'bo', 'an own voice outside the library: the first');
});

test('the page holds the fallback until the server answers', () => {
  assert.deepEqual(voices(), FALLBACK);
  learnVoices(OPTIONS);
  assert.deepEqual(voices().library.map(x => x.id), ['bo', 'ada']);
  assert.equal(voiceNow('happy', 'default'), 'ada');
  learnVoices({ voices: [], personas: [] });
  assert.deepEqual(voices(), FALLBACK);
});
