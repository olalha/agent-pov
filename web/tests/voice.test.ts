// One voice channel: speech and voice-like sounds never overlap. Speech wins.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { VoiceChannel, overlaps, isVocal, speechDucks } from '../src/voice.ts';
import { readFileSync } from 'node:fs';

test('the vocal sounds are the shared set', () => {
  assert.ok(isVocal('exhale') && isVocal('throat_clear') && !isVocal('knock') && !isVocal('ping'));
});

test('a vocal sound is skipped while a line plays or is due, and while another vocal sound plays', () => {
  const ch = new VoiceChannel();
  ch.claim(10, 3, 1);                                          // a line from 10 s for 3 s (+0.3 s margin)
  assert.equal(ch.tryVocal('exhale', 11, 12.5), null);         // inside the line
  assert.equal(ch.tryVocal('exhale', 13.1, 14.5), null);       // inside the margin
  assert.ok(ch.tryVocal('exhale', 13.4, 14.8));                // after it
  assert.equal(ch.tryVocal('throat_clear', 14, 15), null);     // over the exhale
  assert.equal(ch.skipped, 3);
  assert.deepEqual(overlaps(ch.vlog, 20), []);
});

test('a line cuts a vocal sound that is still playing', () => {
  const ch = new VoiceChannel(); let stoppedAt = -1;
  ch.tryVocal('muffled_voice', 0, 5, false, (at) => { stoppedAt = at; });
  ch.claim(2, 2, 1); ch.started(2.05, 'l1.mp3'); ch.ended(4);
  assert.equal(stoppedAt, 2);
  assert.ok(ch.vlog[0]!.end! <= 2.1);
  assert.deepEqual(overlaps(ch.vlog, 10), []);
});

test('a playing clip holds the channel even past its estimated length', () => {
  const ch = new VoiceChannel();
  ch.claim(0, 1, 1); ch.started(0.1, 'long.mp3');
  assert.equal(ch.tryVocal('exhale', 2, 3, true), null);       // still speaking at 2 s
  ch.ended(3.5);
  assert.ok(ch.tryVocal('exhale', 3.7, 4.5));
  assert.deepEqual(overlaps(ch.vlog, 10), []);
});

test('random traffic: the log never shows two sounds at once', () => {
  let s = 7; const r = () => { s = (s * 16807) % 2147483647; return s / 2147483647; };
  const ch = new VoiceChannel(); let speakingUntil = -1;
  for (let t = 0; t < 600; t += 0.25 + r()) {
    if (r() < 0.25) { const dur = 1 + r() * 5; ch.claim(t, dur, 1.15); ch.started(t + 0.05, `l${Math.round(t)}`); speakingUntil = t + dur / 1.15; }
    else if (r() < 0.5) ch.tryVocal(r() < 0.5 ? 'exhale' : 'throat_clear', t, t + 0.5 + r() * 2, t < speakingUntil);
    if (speakingUntil > 0 && t >= speakingUntil) { ch.ended(speakingUntil); speakingUntil = -1; }
  }
  assert.ok(ch.skipped > 0);
  assert.deepEqual(overlaps(ch.vlog, 1e9), []);
});

test('the dip under speech follows the voice channel: on when a clip is heard, off when it ends, is cut or stops', () => {
  const ch = new VoiceChannel(), seen: boolean[] = [];
  ch.onSpeech = (on) => seen.push(on);
  ch.claim(0, 2); assert.deepEqual(seen, []);                 // claimed, still loading: nothing heard yet
  ch.started(0.1, 'a.mp3'); ch.started(0.5, 'a.mp3');         // heard once, however often the element says so
  ch.ended(2); ch.ended(2.1);
  assert.deepEqual(seen, [true, false]);
  ch.claim(3, 2); ch.started(3, 'b.mp3'); ch.claim(4, 2);     // a line cut by the next one
  assert.deepEqual(seen, [true, false, true, false]);
  ch.ended(5);                                                // nothing playing: no change
  assert.deepEqual(seen, [true, false, true, false]);
});

test('speech dips the room and the music only when the voice is heard', () => {
  assert.equal(speechDucks(true, 'voice'), true);
  assert.equal(speechDucks(true, 'effects'), false);          // "+ Effects": no voice, no dip
  assert.equal(speechDucks(true, 'ambience'), false);
  assert.equal(speechDucks(false, 'voice'), false);           // the sound off
});

test('the music dips with the voice channel, not with the voice element (speech plays as decoded clips)', () => {
  const audio = readFileSync(new URL('../src/audio.ts', import.meta.url), 'utf8'), music = readFileSync(new URL('../src/music.ts', import.meta.url), 'utf8');
  assert.match(audio, /voiceCh\.onSpeech = /);
  assert.match(audio, /this\.music\.duck\(/);
  assert.doesNotMatch(music, /voiceEl\.addEventListener/);
});
