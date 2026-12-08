// A recorded episode (WebM from the browser) converted to MP4 with H.264 and AAC, the video most phones
// and players take, by the ffmpeg on this machine. Without ffmpeg the page keeps the WebM. The upload
// and the result are streamed through a work folder in the data folder (not memory) and removed after;
// one conversion at a time.
import { spawn, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, statSync, createWriteStream } from 'node:fs';
import { join } from 'node:path';
import { pipeline } from 'node:stream/promises';
import { Transform, type Readable } from 'node:stream';

export interface Converted { path: string; size: number; done(): void }
export interface Converter {
  /** Is there an ffmpeg to convert with? (asked once) */
  available(): boolean;
  /** A WebM upload → an MP4 file; `done()` removes both. Throws with a short reason and a status. */
  toMp4(input: Readable): Promise<Converted>;
}

const fail = (status: number, message: string) => Object.assign(new Error(message), { status });

export function converter(workRoot: string, { bin = 'ffmpeg', maxBytes = 1024 ** 3, timeoutMs = 20 * 60e3 } = {}): Converter {
  let found: boolean | null = null, busy = false;
  return {
    available() {
      if (found == null) { try { found = spawnSync(bin, ['-version'], { stdio: 'ignore', timeout: 5000 }).status === 0; } catch { found = false; } }
      return found;
    },
    async toMp4(input) {
      if (!this.available()) throw fail(501, 'no ffmpeg on this machine: the video stays WebM');
      if (busy) throw fail(429, 'a conversion is running: try again when it is done');
      busy = true;
      mkdirSync(workRoot, { recursive: true });
      const dir = mkdtempSync(join(workRoot, 'convert-'));
      const done = () => rmSync(dir, { recursive: true, force: true });
      try {
        let size = 0;
        const cap = new Transform({ transform(c: Buffer, _e, next) { size += c.length; next(size > maxBytes ? fail(413, 'the recording is over 1 GB') : null, c); } });
        await pipeline(input, cap, createWriteStream(join(dir, 'in.webm')));
        await new Promise<void>((ok, no) => {
          const p = spawn(bin, ['-v', 'error', '-y', '-i', join(dir, 'in.webm'),
            '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '22', '-pix_fmt', 'yuv420p', '-r', '30',
            '-c:a', 'aac', '-b:a', '160k', '-movflags', '+faststart', join(dir, 'out.mp4')], { stdio: ['ignore', 'ignore', 'pipe'] });
          let err = '';
          p.stderr.on('data', (b: Buffer) => { err = (err + b.toString()).slice(-400); });
          const t = setTimeout(() => p.kill('SIGKILL'), timeoutMs); // our own child: it never outlives the request
          p.on('close', (code) => { clearTimeout(t); code === 0 ? ok() : no(fail(500, `ffmpeg failed: ${err.trim().split('\n').pop() || code}`)); });
          p.on('error', (e) => { clearTimeout(t); no(e); });
        });
        const path = join(dir, 'out.mp4');
        return { path, size: statSync(path).size, done };
      } catch (e) { done(); throw e; } finally { busy = false; }
    },
  };
}
