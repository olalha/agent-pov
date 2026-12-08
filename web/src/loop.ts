// Seamless ambience loops. A bed file looped as it is cuts at the wrap: MP3 padding leaves a gap, and
// the end rarely matches the start (a click, or a level jump the ear catches every 20 s). So each bed is
// baked once, when it loads: the encoder padding is trimmed, then the last `fade` seconds are folded into
// the first with equal-power gains (sin/cos), so the loop runs on into its own beginning. Pure: tested on
// synthetic signals, and every bundled bed is checked at its wrap (web/tests/loop.test.ts).

export const LOOP_TRIM = 0.05; // seconds cut from each end (MP3 encoder delay and padding)
export const LOOP_FADE = 1.5;  // seconds of crossfade folded across the wrap

/** One channel as a seamless loop (shorter by 2·trim + fade). */
export function seamlessLoop(ch: Float32Array, rate: number, { trim = LOOP_TRIM, fade = LOOP_FADE } = {}): Float32Array {
  const t = Math.round(trim * rate);
  const a = ch.subarray(Math.min(t, ch.length), Math.max(t, ch.length - t));
  const F = Math.min(Math.round(fade * rate), Math.floor(a.length / 3));
  const n = a.length - F;
  if (F < 1 || n < 1) return a.slice();
  const out = a.slice(0, n);
  // the start fades in while the tail (which would have played next) fades out: the wrap B[n-1] → B[0] is A[n-1] → A[n]
  for (let j = 0; j < F; j++) {
    const x = (j + 0.5) / F;
    out[j] = a[j]! * Math.sin(x * Math.PI / 2) + a[n + j]! * Math.cos(x * Math.PI / 2);
  }
  return out;
}

const rms = (s: Float32Array) => { let v = 0; for (const x of s) v += x * x; return Math.sqrt(v / Math.max(1, s.length)); };
const db = (x: number) => 20 * Math.log10(Math.max(x, 1e-6));
/**
 * How audible the wrap is, against the bed's own variation (rain is never level from one moment to the
 * next): the level change across the wrap between two `win`-second windows, beside the 95th percentile of
 * the same change between neighbouring windows inside the loop; and the sample step at the wrap beside
 * the 99th percentile of steps inside it.
 */
export function seamAt(loop: Float32Array, rate: number, win = 0.3): { wrapDb: number; usualDb: number; step: number; usualStep: number } {
  const w = Math.max(1, Math.min(Math.round(win * rate), Math.floor(loop.length / 4)));
  const wrapDb = Math.abs(db(rms(loop.subarray(loop.length - w))) - db(rms(loop.subarray(0, w))));
  const diffs: number[] = [];
  for (let i = w; i + w <= loop.length; i += w) diffs.push(Math.abs(db(rms(loop.subarray(i - w, i))) - db(rms(loop.subarray(i, i + w)))));
  const steps: number[] = [];
  for (let i = 1; i < loop.length; i += 7) steps.push(Math.abs(loop[i]! - loop[i - 1]!));
  const pct = (xs: number[], p: number) => { const v = xs.slice().sort((x, y) => x - y); return v[Math.min(v.length - 1, Math.floor(p * v.length))] ?? 0; };
  return { wrapDb, usualDb: pct(diffs, 0.95), step: Math.abs(loop[0]! - loop[loop.length - 1]!), usualStep: pct(steps, 0.99) };
}
/** The wrap is inaudible: no bigger a level change than the bed makes by itself, and no click. */
export const seamless = (s: ReturnType<typeof seamAt>): boolean => s.wrapDb <= Math.max(1, s.usualDb + 0.5) && s.step <= s.usualStep * 1.5 + 1e-4;
