// Captions: what the dev says; delivery cues stay with the voice, never on screen; swears by the setting.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { captionLabel, isUnspoken, roomFits } from '../src/caption.ts';
import { renderLine } from '../src/swearing.ts';

test('a caption never shows a delivery cue, at the start or mid-line; the label says only "thinking" for an unsaid line', () => {
  const r = renderLine('[mutters] Half a cent. [sighs] Again.', 'on');
  assert.equal(r?.text, 'Half a cent. Again.');
  assert.equal(captionLabel(false), '', 'a said line: no label');
  assert.equal(captionLabel(true), 'thinking', 'a line the dev does not say aloud');
});

test('swears: shown, masked when bleeped (the bleep itself is exact, from the take: swearing.ts), or the line not said', () => {
  assert.equal(renderLine('Oh, *fuck* it.', 'on')?.text, 'Oh, fuck it.');
  assert.deepEqual(renderLine('[groans] Oh, *fuck* it.', 'bleep'), { text: 'Oh, ✱✱✱✱ it.' }, 'no cue, no label');
  assert.equal(renderLine('Oh, *fuck* it.', 'off'), null);
});

test('a written thought is never presented as speech; a clip-less line reads as a thought only in a voiced session', () => {
  assert.equal(isUnspoken({ thought: true, audio: null }, false), true, 'a thought, even with the voice off');
  assert.equal(isUnspoken({ audio: null }, true), true);
  assert.equal(isUnspoken({ audio: null }, false), false, 'subtitles-only session: a caption is what the dev says');
  assert.equal(isUnspoken({ audio: 'x.mp3' }, true), false);
});

test('a live line about the room plays only in that room and light; any other line plays anywhere', () => {
  assert.equal(roomFits({}, 'orbital', 'day'), true);
  assert.equal(roomFits({ scene: 'closet', tod: 'night' }, 'closet', 'night'), true);
  assert.equal(roomFits({ scene: 'closet', tod: 'night' }, 'orbital', 'night'), false, 'another room');
  assert.equal(roomFits({ scene: 'closet', tod: 'night' }, 'closet', 'day'), false, 'another light');
});
