// Private files in the config dir (keys, the access token, settings): the folder 0700, each file
// 0600, written atomically (a temp file beside it, fsync, rename), so a crash never leaves half a file.
import { mkdirSync, writeFileSync, renameSync, openSync, fsyncSync, closeSync, chmodSync, unlinkSync, statSync, readFileSync, existsSync } from 'node:fs';
import { join, dirname, basename } from 'node:path';
import { randomBytes } from 'node:crypto';

export function privateDir(dir: string): void { mkdirSync(dir, { recursive: true, mode: 0o700 }); }

export function writePrivate(path: string, text: string): void {
  const dir = dirname(path);
  privateDir(dir);
  const tmp = join(dir, `.${basename(path)}.${process.pid}.${randomBytes(4).toString('hex')}.tmp`);
  try {
    writeFileSync(tmp, text, { mode: 0o600, flag: 'wx' });
    const fd = openSync(tmp, 'r'); try { fsyncSync(fd); } finally { closeSync(fd); }
    renameSync(tmp, path);
    chmodSync(path, 0o600);
  } catch (e) { try { unlinkSync(tmp); } catch { /* gone */ } throw e; }
}

/** The file's text, or null when it doesn't exist. A file others can read is set to 0600 first. */
export function readPrivate(path: string, log: (m: string) => void = () => {}): string | null {
  if (!existsSync(path)) return null;
  if ((statSync(path).mode & 0o077) !== 0) { chmodSync(path, 0o600); log(`${basename(path)} was readable by others: set to 0600`); }
  return readFileSync(path, 'utf8');
}
