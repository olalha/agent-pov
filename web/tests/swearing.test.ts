// Swearing as the viewer set it: a caption shows a swear, masks it or the line isn't said; a recorded swear is
// bleeped exactly where its take's spans say (never by guesswork), else its clean twin plays; the bleep's shape.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { renderLine, heardAs, hasSwear } from '../src/swearing.ts';
import { onClock, envelope, toneLevel, DEFAULT_TONE } from '../src/bleep.ts';
import { takeBleeps, currentLine, canReact, previewLine, previewTexts } from '../src/reactions.ts';
import lib from '../../src/config/phrases.json' with { type: 'json' };
import type { Line } from '../../src/types/timeline.ts';
import type { PhraseLibrary } from '../../src/types/phrases.ts';
import { pickPhrase, phraseLineWithTwin } from '../../src/shared/phrases.ts';

const LIB = lib as unknown as PhraseLibrary;
const prepared = (id: string, voice = 'oliver', persona = 'grumpy'): Line => phraseLineWithTwin(LIB, pickPhrase(LIB, { ids: [id], persona, voice })!, `L-${id}`, persona, voice);

test('a caption: the swear as said (on), masked (bleeped), or the line not said (off); a delivery cue never shows', () => {
  assert.deepEqual(renderLine('[incredulous] What fresh *fuckery* is this???', 'on'), { text: 'What fresh fuckery is this???' });
  assert.deepEqual(renderLine('What fresh *fuckery* is this???', 'bleep'), { text: 'What fresh ✱✱✱✱✱✱✱ is this???' });
  assert.equal(renderLine('What fresh *fuckery* is this???', 'off'), null);
  assert.deepEqual(renderLine('Fine. [sighs] Fine.', 'off'), { text: 'Fine. Fine.' });
  assert.equal(hasSwear('a *grep* away'), true, 'marks are what the line says they are (the narrator keeps them for swears only)');
});

test('every recorded swear the app ships can be bleeped: each take knows where its swear words are', () => {
  for (const p of LIB.phrases.filter(x => x.swear)) for (const t of p.takes) {
    const spans = takeBleeps(t.file);
    assert.ok(spans, `${t.file}: no bleep spans`);
    const words = (p.caption.match(/\*[^*]+\*/g) ?? []).length;
    assert.ok(spans!.length >= (words ? 1 : 0) && spans!.length <= words, `${t.file}: ${spans!.length} span(s) for ${words} marked word(s)`);
    let last = 0;
    for (const [s, e] of spans!) { assert.ok(s >= last && e > s && e <= t.dur + 0.05, `${t.file}: span ${s}–${e} in order, inside the take (${t.dur} s)`); last = e; }
  }
});

test('a prepared swear as heard: on as it is; bleeped with its take\'s spans on its clip; off its clean twin', () => {
  const l = prepared('a8-19');
  assert.match(l.text, /\*fuckery\*/);
  assert.equal(heardAs(l, 'on'), l);
  const b = heardAs(l, 'bleep')!;
  assert.equal(b.audio, l.audio, 'the swear take plays');
  assert.deepEqual(b.parts![0]!.bleep, takeBleeps(l.audio), 'with the bleep where the word is');
  const o = heardAs(l, 'off')!;
  assert.equal(o.text, 'What fresh nonsense is this???');
  assert.equal(o.audio, l.clean!.audio);
  // a take with no spans on record (an older one): never bleeped by guesswork, its clean twin plays
  const unknown = { ...l, audio: 'phrases/oliver/old.mp3', parts: [{ audio: 'phrases/oliver/old.mp3', dur: 2, gap: 0 }] };
  assert.equal(heardAs(unknown, 'bleep')!.text, 'What fresh nonsense is this???');
});

test('a written (live) line that swears: off, not said; bleeped, only where the voice service timed each swear', () => {
  const said = { text: 'Oh, for *fuck*\'s sake.', dur: 2, audio: '/api/voice?id=a', parts: [{ audio: '/api/voice?id=a', dur: 2, gap: 0, bleep: [[0.4, 0.62]] as Array<[number, number]> }] };
  assert.equal(heardAs(said, 'off'), null);
  assert.deepEqual(heardAs(said, 'bleep')!.parts![0]!.bleep, [[0.4, 0.62]]);
  const untimed = { ...said, parts: [{ audio: '/api/voice?id=a', dur: 2, gap: 0 }] };
  assert.equal(heardAs(untimed, 'bleep'), null, 'no timing: not said, rather than a bleep in the wrong place');
  assert.ok(heardAs({ text: 'Oh, for *fuck*\'s sake.', dur: 2, audio: null }, 'bleep'), 'a caption only (no voice): shown, masked');
  assert.ok(heardAs({ text: 'Fine.', dur: 1, audio: '/api/voice?id=b' }, 'off'), 'no swear: as it is');
});

test('the bleep: each span on the audio clock at the clip\'s speed; the voice dips out as the tone comes in, with short fades', () => {
  assert.deepEqual(onClock([[0.5, 1]], 10, 2), [[10.25, 10.5]]);
  const env = envelope([1, 1.4]);
  assert.deepEqual(env.voice.map(p => p[1]), [1, 0, 0, 1]);
  assert.deepEqual(env.tone.map(p => p[1]), [0, 1, 1, 0]);
  assert.ok(env.voice.every(([t], i, a) => i === 0 || t >= a[i - 1]![0]), 'in time order');
  assert.ok(env.voice[1]![0] - 1 <= 0.01, 'a fade of a few ms');
  assert.ok(envelope([1, 1.009]).voice.every(([t], i, a) => i === 0 || t >= a[i - 1]![0]), 'a very short span still in order');
  // the tone at the word's level: a sine as loud as the word (a little under), never silent
  const sr = 8000, loud = new Float32Array(sr).map((_, i) => 0.5 * Math.sin(i / 3));
  const lvl = toneLevel(loud, sr, [0, 1]);
  assert.ok(lvl > 0.3 && lvl < 0.4, `level ${lvl}: a little under the word's own`);
  const edges = new Float32Array(sr).map((v, i) => (i > sr * 0.3 && i < sr * 0.7 ? loud[i]! : 0.001));
  assert.ok(Math.abs(toneLevel(edges, sr, [0, 1]) - lvl) < 0.02, 'the quiet edges of a span don\'t make the tone quieter');
  assert.equal(toneLevel(new Float32Array(sr), sr, [0, 1]), DEFAULT_TONE);
});

test('a saved view\'s prepared line as the app ships it now: today\'s caption; a line that left the app plays its clean twin', () => {
  const l = prepared('a8-19');
  const old = { ...l, text: 'What fresh fuckery is this???' }; // saved before captions marked swears
  assert.equal(currentLine(old, 'grumpy', () => true).text, l.text);
  const gone = { ...l, phrase: 'a8-99', clean: { text: 'Son of a gun!', audio: 'phrases/oliver/x.mp3', dur: 1 } };
  assert.equal(currentLine(gone, 'grumpy', () => true).text, 'Son of a gun!');
  const own = { ...l, audio: '/api/voice?id=c', parts: [{ audio: '/api/voice?id=c', dur: 2, gap: 0 }], text: 'What fresh nonsense is this???' };
  assert.equal(currentLine(own, 'grumpy', () => true), own, 'voiced live in the viewer\'s own voice: as it was said');
});

test('a room event whose only answer is a swear has none with swearing off', () => {
  const only = LIB.phrases.filter(p => p.reacts && p.swear);
  for (const p of only) for (const t of p.takes) {
    const persona = t.fit === 'both' ? 'grumpy' : t.fit;
    const others = LIB.phrases.filter(x => x.reacts === p.reacts && !x.swear && x.id !== p.clean && x.takes.some(y => y.voice === t.voice && (y.fit === 'both' || y.fit === persona)));
    const twin = LIB.phrases.find(x => x.id === p.clean)?.takes.some(y => y.voice === t.voice && (y.fit === 'both' || y.fit === persona));
    assert.equal(canReact(p.reacts!, { persona, voice: t.voice, swear: 'off' }), others.length > 0 || !!twin, `${p.id} ${t.voice} ${persona}`);
    assert.equal(canReact(p.reacts!, { persona, voice: t.voice, swear: 'bleep' }), true);
  }
});

test('Pick the dev: the signature lines first and in order, then others that stand on their own; swears by the setting', async () => {
  const { signaturesOf, standalone } = await import('../src/home/previews.ts');
  for (const persona of ['grumpy', 'happy']) for (const voice of ['oliver', 'juniper']) {
    const sig = signaturesOf(persona), heard: string[] = [];
    assert.ok(sig.length >= 3, `${persona}: signature lines`);
    for (const id of sig) {
      const l = previewLine(persona, voice, { heard, swear: 'bleep', signatures: sig, standalone: standalone() })!;
      assert.equal(l.phrase, id, `${persona} ${voice}: ${id} next`);
      heard.push(l.phrase!);
    }
    const cats = new Set(standalone());
    for (let i = 0; i < 20; i++) {
      const l = previewLine(persona, voice, { heard, swear: 'on', signatures: sig, standalone: standalone() })!;
      const p = LIB.phrases.find(x => x.id === l.phrase)!;
      assert.ok(cats.has(p.category) && !p.reacts, `${l.phrase}: a line that stands on its own`);
      assert.ok(p.takes.filter(t => t.voice === voice).every(t => t.fit === persona), `${l.phrase}: said by this personality alone`);
    }
  }
  // a swear signature: with swearing off its clean twin, and the next press moves on (the twin counts as heard)
  const sig = signaturesOf('grumpy'), first = LIB.phrases.find(p => p.id === sig[0])!;
  assert.ok(first.swear && first.clean, 'the grumpy one\'s first signature line swears, and has a clean twin');
  const l = previewLine('grumpy', 'oliver', { swear: 'off', signatures: sig, standalone: standalone() })!;
  assert.equal(l.phrase, first.clean);
  assert.equal(previewLine('grumpy', 'oliver', { heard: [l.phrase!], swear: 'off', signatures: sig, standalone: standalone() })!.phrase, sig[1]);
  assert.equal(previewLine('grumpy', 'oliver', { heard: [l.phrase!], swear: 'bleep', signatures: sig, standalone: standalone(), again: l.phrase })!.phrase, first.id, 'the same line again, now bleeped');
  const texts = previewTexts(sig, standalone());
  assert.ok(texts.some(t => t.includes('✱')) && texts.every(t => !t.includes('*')), 'room kept for the masked and the said version, no marks');
});
