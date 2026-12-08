// The page's calls to the server. Every /api route but health needs the access token's cookie (set by
// the link the server printed); a 401 means this browser hasn't opened that link yet.
import { serverError, SERVER_AWAY } from './forms.ts';

export type Answer<T> = { ok: true; data: T } | { ok: false; status: number; error: string };

export async function api<T>(path: string, init: { method?: string; body?: unknown } = {}): Promise<Answer<T>> {
  let r: Response;
  try {
    r = await fetch(path, {
      method: init.method || 'GET', cache: 'no-store', credentials: 'same-origin',
      ...(init.body !== undefined ? { body: JSON.stringify(init.body), headers: { 'Content-Type': 'application/json' } } : {}),
    });
  } catch { return { ok: false, status: 0, error: SERVER_AWAY }; }
  const body = r.status === 204 ? null : await r.json().catch(() => null);
  return r.ok ? { ok: true, data: body as T } : { ok: false, status: r.status, error: serverError(r.status, body) };
}

/** This page was opened with a link whose token the server refused (an old link, most likely): the sign-in note says so. */
export let refusedLink = false;
/**
 * The printed link when the page is served by a dev server that proxies /api: the server itself turns
 * `?token=` into the cookie on its own pages, but here the page sees it, trades it (POST /api/auth) and
 * drops it from the address. A refused token, here or by the server's own landing (?signin=refused), is
 * remembered for the sign-in note.
 */
export async function tradeToken(): Promise<void> {
  const u = new URL(location.href), token = u.searchParams.get('token'), refused = u.searchParams.get('signin') === 'refused';
  if (!token && !refused) return;
  u.searchParams.delete('token'); u.searchParams.delete('signin');
  history.replaceState(null, '', u.pathname + (u.search || '') + u.hash);
  if (refused) refusedLink = true;
  if (!token) return;
  const r = await fetch('/api/auth', { method: 'POST', headers: { 'X-POV-Token': token }, credentials: 'same-origin' }).catch(() => null);
  if (r?.status === 401) refusedLink = true;
}

let renewedAt = 0;
/** A new access token: this browser keeps its sign-in (the answer's cookie), every other one is signed out. */
export async function newToken(): Promise<Answer<null>> {
  renewedAt = Date.now();
  const r = await api<null>('/api/token/new', { method: 'POST' });
  if (!r.ok) renewedAt = 0;
  return r;
}
/** This page made the new token just now (its own follow ended with "signed-out": reconnect, don't stop). */
export const renewedHere = (): boolean => Date.now() - renewedAt < 30000;

const esc = (s: unknown) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/"/g, '&quot;');
/** A command or path to copy: a chip that copies itself (one handler for the page, below). */
export const copyChip = (text: string): string => `<button type="button" class="copy-chip" data-copy="${esc(text)}" title="Copy"><code>${esc(text)}</code><span class="copied" aria-live="polite"></span></button>`;
if (typeof document !== 'undefined') document.addEventListener('click', async (e) => {
  const b = (e.target as Element | null)?.closest?.<HTMLElement>('[data-copy]');
  if (!b) return;
  const said = b.querySelector<HTMLElement>('.copied');
  try { await navigator.clipboard.writeText(b.dataset.copy!); if (said) said.textContent = 'Copied'; }
  catch { const r = document.createRange(); r.selectNodeContents(b.querySelector('code')!); getSelection()?.removeAllRanges(); getSelection()?.addRange(r); if (said) said.textContent = 'Selected'; }
  setTimeout(() => { if (said) said.textContent = ''; }, 1600);
});

/** The friendly 401, once: what happened to a refused link, two numbered steps with copyable parts, one line on what
 *  the token is for. Signed out, a new token is made where the server runs (Settings → Access needs signing in). */
export function tokenHTML(compact = false, refused = refusedLink): string {
  const here = typeof location !== 'undefined' ? `${location.origin}/?token=` : '/?token=';
  const body = `${refused ? `<p class="small refused"><b>That link's token was refused.</b> It may be an old one: a new token was made since. Use the newest link the server printed.</p>` : ''}<ol class="steps">
      <li><b>Find your access link.</b> agent-pov printed it when it started. No link? The token is in a file: ${copyChip('~/.config/agent-pov/token')}, or with Docker ${copyChip('./data/config/token')}</li>
      <li><b>Open it once in this browser:</b> ${copyChip(`${here}…`)}</li>
    </ol>
    <p class="small">The token keeps your sessions private. A new one: start the server with ${copyChip('--new-token')} (it prints the new link).</p>
    <p class="small">The demo plays without signing in.</p>`;
  return compact ? `<div class="token-note" role="note"><b class="note-h">Sign in to see your sessions</b>${body}</div>` : `<h2>Sign in to see your sessions</h2>${body}`;
}
/** Is this answer "not signed in"? */
export const signedOut = (status: number): boolean => status === 401 || status === 403;
export { esc };
