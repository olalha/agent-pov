// The bleep over a swear word (pure, tested): where it goes and how it sounds. A recording's swear words come with
// their spans (seconds in the clip: a recorded take's from its alignment, a live clip's from the voice service's
// timing); the voice dips out over exactly that span while a 1 kHz tone (the broadcast bleep) fills it, both with
// short fades so nothing clicks, the tone at the word's own level so it neither shouts nor whispers.

/** [start, end] in seconds. */
export type Span = [number, number];

export const BLEEP_HZ = 1000;
/** The fade at each edge of a bleep (the voice out and the tone in, then back). */
export const BLEEP_FADE = 0.006;
/** The tone's level against the word it covers: a steady tone sounds louder than speech at the same level, so a little under. */
const TONE_UNDER_WORD = 0.7;
/** The tone's peak where the word's level can't be read (a clip played through the media element): a typical swear
 *  word's in the bundled takes (their median by toneLevel). */
export const DEFAULT_TONE = 0.13;

/** A clip's spans on the audio clock: the clip starts at `at` and plays at `rate`. */
export function onClock(spans: readonly Span[], at: number, rate = 1): Span[] {
  return spans.map(([s, e]): Span => [at + s / rate, at + e / rate]);
}

/** The tone's peak for one span: the word's level in the clip (the RMS of its voiced part: the 10 ms frames within
 *  20 dB of its loudest, so the quiet edges of the span don't pull it down) as a sine's peak (√2·rms), a little under. */
export function toneLevel(samples: Float32Array, sampleRate: number, [s, e]: Span): number {
  const a = Math.max(0, Math.floor(s * sampleRate)), b = Math.min(samples.length, Math.ceil(e * sampleRate));
  const n = Math.max(1, Math.round(sampleRate * 0.01)), frames: number[] = [];
  for (let i = a; i + n <= b; i += n) { let sum = 0; for (let j = i; j < i + n; j++) sum += samples[j]! * samples[j]!; frames.push(sum / n); }
  const loudest = Math.max(0, ...frames);
  if (loudest < 1e-8) return DEFAULT_TONE;
  const voiced = frames.filter(f => f >= loudest / 100);
  const rms = Math.sqrt(voiced.reduce((x, f) => x + f, 0) / voiced.length);
  return Math.min(0.9, rms * Math.SQRT2 * TONE_UNDER_WORD);
}

/** Gain points (time, value) for one span on the audio clock: the voice dips out over it, the tone fills it. */
export function envelope([s, e]: Span, fade = BLEEP_FADE): { voice: Array<[number, number]>; tone: Array<[number, number]> } {
  const f = Math.max(0.001, Math.min(fade, (e - s) / 3));
  return {
    voice: [[s, 1], [s + f, 0], [e - f, 0], [e, 1]],
    tone: [[s, 0], [s + f, 1], [e - f, 1], [e, 0]],
  };
}
