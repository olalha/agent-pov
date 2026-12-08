// Settings form checks (pure, tested): what the typed fields accept, with errors in plain words. The
// server checks everything again (src/server/settings.ts); these spare a round trip and say why.
export type Checked<T> = { ok: true; value: T } | { ok: false; error: string };

/** The server can't be reached: what to do, in the words of how it is started. */
export const SERVER_AWAY = "The server isn't answering. Start it again (npm start, or docker compose up), then try again.";

/** Hidden folders (left out of the picker): one per line, absolute (or ~/…), never the whole disk; duplicates dropped. */
export function parseFolders(text: string): Checked<string[]> {
  const out: string[] = [];
  for (const raw of text.split(/\r?\n/)) {
    let f = raw.trim();
    while (f.length > 1 && f.endsWith('/')) f = f.slice(0, -1);
    if (!f) continue;
    if (f === '/' || f === '~') return { ok: false, error: `“${f}” would hide every session on the machine. Pick the folders to leave out.` };
    if (!(f.startsWith('/') || f.startsWith('~/') || /^[A-Za-z]:[\\/]/.test(f))) return { ok: false, error: `“${f.slice(0, 60)}” isn't a full path. Start it with / (or ~/ for your home folder).` };
    if (f.length > 500) return { ok: false, error: 'One of the folders is too long.' };
    if (!out.includes(f)) out.push(f);
  }
  if (out.length > 50) return { ok: false, error: 'At most 50 folders.' };
  return { ok: true, value: out };
}

/** The narrator's spending cap per session, in dollars (0–50). */
export function parseUsd(text: string): Checked<number> {
  const s = String(text).trim().replace(/^\$/, '');
  const n = Number(s);
  if (!s || !Number.isFinite(n)) return { ok: false, error: 'Enter an amount in dollars, like 0.25.' };
  if (n < 0 || n > 50) return { ok: false, error: 'Between $0 and $50.' };
  return { ok: true, value: Math.round(n * 100) / 100 };
}

/** Voice credits per session (a whole number, 0–200,000). */
export function parseCredits(text: string): Checked<number> {
  const s = String(text).trim().replace(/[,_\s]/g, '');
  const n = Number(s);
  if (!s || !Number.isInteger(n)) return { ok: false, error: 'Enter a whole number of credits, like 1000.' };
  if (n < 0 || n > 200000) return { ok: false, error: 'Between 0 and 200,000 credits.' };
  return { ok: true, value: n };
}

/** A model name, or empty for the provider's default. */
export function parseModel(text: string): Checked<string | null> {
  const s = String(text).trim();
  if (!s) return { ok: true, value: null };
  return /^[\w.:/@+-]{1,120}$/.test(s) ? { ok: true, value: s } : { ok: false, error: 'A model name has no spaces: letters, digits and . : / @ + - _ only.' };
}

/** An API key as pasted: one line, 8–512 printable characters, no spaces. */
export function checkKey(text: string): Checked<string> {
  const s = String(text).trim();
  if (!s) return { ok: false, error: 'Paste the key first.' };
  if (/\s/.test(s)) return { ok: false, error: 'A key has no spaces or line breaks. Check what was copied.' };
  if (s.length < 8) return { ok: false, error: 'That is too short to be a key.' };
  if (s.length > 512 || !/^[\x21-\x7e]+$/.test(s)) return { ok: false, error: "That doesn't look like a key (odd characters, or too long)." };
  return { ok: true, value: s };
}

/** A server error body ({error, errors}) in plain words. */
export function serverError(status: number, body: unknown): string {
  const b = (body && typeof body === 'object' ? body : {}) as { error?: string; errors?: string[] };
  if (status === 401) return 'The server needs its access link: open the link it printed when it started.';
  if (status === 403) return 'The server refused this page. Open the link it printed.';
  if (b.errors?.length) return b.errors.join(' · ');
  return b.error ? b.error.charAt(0).toUpperCase() + b.error.slice(1) + (/[.!?:]$/.test(b.error) ? '' : '.') : `The server answered ${status}.`;
}
