// One voice per episode (src/shared/voice-mix.ts): every clip in a timeline is in the same voice, unless a line is
// marked as another character's.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { voiceMix } from '../src/shared/voice-mix.ts';

test('one voice per episode: all clips in one voice pass', () => {
  const r = voiceMix([{ id: 'l0', audio: 'a', voice: 'voice-a' }, { id: 'l1', audio: 'b', voice: 'voice-a' }, { id: 'l2', audio: null }]);
  assert.deepEqual(r, { mixed: [], unknown: [] });
});

test('one voice per episode: a clip in another voice is caught, with the lines per voice', () => {
  const r = voiceMix([{ id: 'l0', audio: 'a', voice: 'voice-b' }, { id: 'l1', audio: 'b', voice: 'voice-a' }, { id: 'l2', audio: 'c', voice: 'voice-b' }]);
  assert.deepEqual(r.mixed, [{ character: 'dev', voices: { 'voice-b': ['l0', 'l2'], 'voice-a': ['l1'] } }]);
});

test('one voice per episode: another character may have their own voice, but only one', () => {
  const ok = voiceMix([{ id: 'l0', audio: 'a', voice: 'voice-a' }, { id: 'l1', audio: 'b', voice: 'voice-c', character: 'caller' }]);
  assert.deepEqual(ok.mixed, []);
  const bad = voiceMix([{ id: 'l0', audio: 'a', voice: 'voice-a' }, { id: 'l1', audio: 'b', voice: 'voice-c', character: 'caller' }, { id: 'l2', audio: 'c', voice: 'voice-b', character: 'caller' }]);
  assert.deepEqual(bad.mixed.map(m => m.character), ['caller']);
});

test('one voice per episode: a clip with no known voice is listed, never assumed', () => {
  assert.deepEqual(voiceMix([{ id: 'l0', audio: 'a' }]).unknown, ['l0']);
  assert.deepEqual(voiceMix([{ id: 'l0', audio: 'a' }], () => 'voice-a').unknown, []);
});
