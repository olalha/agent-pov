// A browser's WebM recording gets its length written in (web/src/webm-duration.ts); one that has a length, or that
// can't be read, is passed through unchanged.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { withDuration } from '../src/webm-duration.ts';

// a WebM as MediaRecorder writes one: the EBML header, a Segment of unknown size, Info (timecode scale, muxing and
// writing app, no Duration), Tracks, a Cluster of unknown size
const el = (id: number[], data: number[], size?: number[]) => [...id, ...(size ?? [0x80 | data.length]), ...data];
const ascii = (s: string) => [...s].map(c => c.charCodeAt(0));
const header = el([0x1a, 0x45, 0xdf, 0xa3], [...el([0x42, 0x82], ascii('webm'))]);
const info = (extra: number[] = [], scale = [0x0f, 0x42, 0x40]) => el([0x15, 0x49, 0xa9, 0x66], [...el([0x2a, 0xd7, 0xb1], scale), ...el([0x4d, 0x80], ascii('Chrome')), ...el([0x57, 0x41], ascii('Chrome')), ...extra]);
const tracks = el([0x16, 0x54, 0xae, 0x6b], el([0xae], el([0xd7], [1])));
const cluster = [0x1f, 0x43, 0xb6, 0x75, 0x01, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, ...el([0xe7], [0x00]), ...el([0xa3], [0x81, 0x00, 0x00, 0x80, 1, 2, 3])];
const UNKNOWN = [0x01, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff];
const webm = (inf: number[], segSize: number[] = UNKNOWN) => new Uint8Array([...header, 0x18, 0x53, 0x80, 0x67, ...segSize, ...inf, ...tracks, ...cluster]);

/** The Duration in a file's Info (its float), the Info's declared size, and the bytes after the Info. */
function read(b: Uint8Array) {
  const at = (pat: number[], from = 0) => { for (let i = from; i + pat.length <= b.length; i++) if (pat.every((x, k) => b[i + k] === x)) return i; return -1; };
  const i = at([0x15, 0x49, 0xa9, 0x66]), size = b[i + 4]! & 0x7f, end = i + 5 + size;
  const d = at([0x44, 0x89, 0x88], i);
  return { duration: d >= 0 && d < end ? new DataView(b.buffer, b.byteOffset).getFloat64(d + 3) : null, size, after: [...b.subarray(end)] };
}

test('a recording with no length gets it: a Duration in its Info, in the file\'s timecode units, the Info\'s size grown to hold it, the rest untouched', () => {
  const file = webm(info()), fixed = withDuration(file, 20_684);
  const was = read(file), now = read(fixed);
  assert.equal(was.duration, null);
  assert.equal(now.duration, 20_684, 'milliseconds at the default scale (1 ms a unit)');
  assert.equal(now.size, was.size + 11, 'the Info holds the 11 bytes more');
  assert.deepEqual(now.after, was.after, 'the tracks and the clusters are as they were');
  assert.equal(fixed.length, file.length + 11);
  // another timecode scale: 0.1 ms a unit
  assert.equal(read(withDuration(webm(info([], [0x01, 0x86, 0xa0])), 1500)).duration, 15_000);
});

test('a Segment of known size grows with its Info', () => {
  const inner = [...info(), ...tracks, ...cluster.slice(0, 4), 0x80 + 12, ...cluster.slice(12)];
  const file = new Uint8Array([...header, 0x18, 0x53, 0x80, 0x67, 0x40 | (inner.length >> 8), inner.length & 0xff, ...inner]);
  const fixed = withDuration(file, 5000), seg = header.length + 4;
  assert.equal(((fixed[seg]! & 0x3f) << 8) | fixed[seg + 1]!, inner.length + 11);
  assert.equal(read(fixed).duration, 5000);
});

test('a file with a length already, one that is no WebM, a cut-off one or no length to write: passed through unchanged', () => {
  const has = webm(info([0x44, 0x89, 0x88, 0x40, 0xd3, 0x88, 0x00, 0x00, 0x00, 0x00, 0x00]));
  assert.equal(withDuration(has, 9000), has, 'its own length stays');
  const junk = new Uint8Array([0x00, 0x01, 0x02, 0xff, 0x13]);
  assert.equal(withDuration(junk, 9000), junk);
  const mp4ish = new Uint8Array([0, 0, 0, 0x18, ...ascii('ftypmp42')]);
  assert.equal(withDuration(mp4ish, 9000), mp4ish);
  const whole = webm(info()), cut = whole.subarray(0, header.length + 14);
  assert.equal(withDuration(cut, 9000), cut, 'cut off inside the Info');
  assert.equal(withDuration(whole, 0), whole);
  assert.equal(withDuration(whole, Number.NaN), whole);
  // an Info whose size field can't hold 11 bytes more (1 byte holds at most 126)
  const big = webm(el([0x15, 0x49, 0xa9, 0x66], [...el([0x2a, 0xd7, 0xb1], [0x0f, 0x42, 0x40]), ...el([0x4d, 0x80], new Array(110).fill(0x41))]));
  assert.equal(withDuration(big, 9000), big);
});
