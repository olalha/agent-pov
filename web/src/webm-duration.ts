// A browser's WebM recording (MediaRecorder) carries no length: it is written as it streams, so its Segment Info has
// no Duration, and players show none and seek poorly. This writes the length in, once the recording is done: an EBML
// Duration (a float in the file's timecode units) added to the Segment Info, the sizes it lives in updated. Pure and
// dependency-free. A file that already has a length is left as it is; one it can't read is passed through unchanged,
// never broken.

const EBML = 0x1a45dfa3, SEGMENT = 0x18538067, INFO = 0x1549a966, DURATION = 0x4489, TIMECODE_SCALE = 0x2ad7b1, CLUSTER = 0x1f43b675;

/** An element ID at i (1–4 bytes, its marker bits kept, as IDs are written), or null. */
function readId(b: Uint8Array, i: number): { id: number; len: number } | null {
  const first = b[i];
  if (first === undefined || first === 0) return null;
  const len = Math.clz32(first) - 23; // 0x80 → 1, 0x40 → 2, 0x20 → 3, 0x10 → 4
  if (len < 1 || len > 4 || i + len > b.length) return null;
  let id = 0; for (let k = 0; k < len; k++) id = id * 256 + b[i + k]!;
  return { id, len };
}
/** An element's size at i (a 1–8 byte variable-length integer), or null; size null: unknown (all value bits set). */
function readSize(b: Uint8Array, i: number): { size: number | null; len: number } | null {
  const first = b[i];
  if (first === undefined || first === 0) return null;
  const len = Math.clz32(first) - 23;
  if (len < 1 || len > 8 || i + len > b.length) return null;
  let v = first & (0xff >> len), ones = v === (0xff >> len);
  for (let k = 1; k < len; k++) { const x = b[i + k]!; v = v * 256 + x; ones &&= x === 0xff; }
  return { size: ones ? null : v, len };
}
/** A size written in exactly `len` bytes, or null when it doesn't fit (all ones is kept for "unknown"). */
function sizeBytes(n: number, len: number): Uint8Array | null {
  if (n >= 2 ** (7 * len) - 1) return null;
  const out = new Uint8Array(len);
  let v = n; for (let k = len - 1; k >= 0; k--) { out[k] = v % 256; v = Math.floor(v / 256); }
  out[0] = out[0]! | (0x80 >> (len - 1));
  return out;
}

/** The recording with its length (ms) written into its Segment Info; the same bytes when it has one or can't be read. */
export function withDuration(file: Uint8Array<ArrayBuffer>, ms: number): Uint8Array<ArrayBuffer> {
  if (!(ms > 0) || !Number.isFinite(ms)) return file;
  try {
    const h = readId(file, 0), hs = h && readSize(file, h.len);
    if (!h || h.id !== EBML || !hs || hs.size == null) return file;
    const segAt = h.len + hs.len + hs.size, seg = readId(file, segAt), ss = seg && readSize(file, segAt + seg.len);
    if (!seg || seg.id !== SEGMENT || !ss) return file;
    const segData = segAt + seg.len + ss.len, segEnd = ss.size == null ? file.length : Math.min(file.length, segData + ss.size);
    // the Segment's children up to the first Cluster: the Info is among them
    for (let j = segData; j < segEnd;) {
      const e = readId(file, j), es = e && readSize(file, j + e.len);
      if (!e || !es || e.id === CLUSTER || es.size == null) return file;
      const data = j + e.len + es.len, end = data + es.size;
      if (end > file.length) return file;
      if (e.id !== INFO) { j = end; continue; }
      let scale = 1_000_000; // nanoseconds a timecode unit (the default)
      for (let k = data; k < end;) {
        const c = readId(file, k), cs = c && readSize(file, k + c.len);
        if (!c || !cs || cs.size == null) return file;
        const cd = k + c.len + cs.len;
        if (c.id === DURATION) return file; // it has a length already
        if (c.id === TIMECODE_SCALE && cs.size >= 1 && cs.size <= 8) { scale = 0; for (let x = 0; x < cs.size; x++) scale = scale * 256 + file[cd + x]!; }
        k = cd + cs.size;
      }
      if (!(scale > 0)) return file;
      // Duration: ID 0x4489, size 8, a big-endian float64 of the length in timecode units
      const dur = new Uint8Array(11); dur.set([0x44, 0x89, 0x88]);
      new DataView(dur.buffer).setFloat64(3, (ms * 1e6) / scale);
      const infoSize = sizeBytes(es.size + dur.length, es.len), segSize = ss.size == null ? null : sizeBytes(ss.size + dur.length, ss.len);
      if (!infoSize || (ss.size != null && !segSize)) return file;
      const out = new Uint8Array(file.length + dur.length);
      out.set(file.subarray(0, end)); out.set(dur, end); out.set(file.subarray(end), end + dur.length);
      out.set(infoSize, j + e.len);
      if (segSize) out.set(segSize, segAt + seg.len);
      return out;
    }
    return file;
  } catch { return file; }
}
