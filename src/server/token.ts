// Access token (local by default). One random 32-byte token per config dir, stored 0600
// beside the keys and made on first start. The browser gets it once, through the link the server
// prints (`/?token=…`): that visit sets an HttpOnly, SameSite=Strict cookie and redirects to drop the
// token from the address. Hooks and the command line send it in the X-POV-Token header.
//
// Every /api route needs it except /api/health (and /api/auth, which checks a token itself). Static
// files and the demo don't. Tokens are compared in constant time (sha-256 digests, timingSafeEqual).
//
// A new token (Settings → Access, or --new-token on start) replaces the file: every browser holding the
// old cookie is signed out (the cookie's name follows the token, so the old one is simply never read).
//
// A cookie alone is not enough for a request another site's page makes: ports share cookies, so a page
// on another local port is "same-site" and SameSite doesn't stop it. The browser's Sec-Fetch-Site says
// where a request comes from; a cookie counts only on same-origin requests and on direct visits.
import type http from 'node:http';
import { join } from 'node:path';
import { randomBytes, createHash, timingSafeEqual } from 'node:crypto';
import { readPrivate, writePrivate } from './fsutil.ts';

export const TOKEN_HEADER = 'x-pov-token';
/** 32 random bytes, base64url. */
const FORMAT = /^[A-Za-z0-9_-]{43}$/;
/** Browsers keep a cookie at most 400 days. */
const COOKIE_MAX_AGE = 400 * 24 * 3600;

const digest = (s: string) => createHash('sha256').update(s).digest();

export interface AccessToken {
  /** Where it is stored (0600). */
  path: string;
  value: string;
  /** The cookie's name: one per token, so two servers on one machine (ports share cookies) never overwrite each other's. */
  cookie: string;
  /** Constant time. */
  check(candidate: unknown): boolean;
  /** A new random token, stored at once: every cookie and header holding the old one stops working. */
  renew(): void;
}

export function openToken(dir: string, { log = () => {} }: { log?: (m: string) => void } = {}): AccessToken {
  const path = join(dir, 'token');
  let value: string | null = null;
  try {
    const text = readPrivate(path, log)?.trim() ?? null;
    if (text != null && FORMAT.test(text)) value = text;
    else if (text != null) log('the token file was not a token: a new one was made');
  } catch (e) { log(`token file unreadable (${(e as NodeJS.ErrnoException).code || (e as Error).message}): a new one was made`); }
  const fresh = () => { const v = randomBytes(32).toString('base64url'); writePrivate(path, v + '\n'); return v; };
  if (!value) value = fresh();
  let want = digest(value);
  const t: AccessToken = {
    path, value,
    cookie: `pov_${want.toString('hex').slice(0, 8)}`,
    check: (c) => typeof c === 'string' && c.length > 0 && c.length <= 256 && timingSafeEqual(digest(c), want),
    renew() { t.value = fresh(); want = digest(t.value); t.cookie = `pov_${want.toString('hex').slice(0, 8)}`; },
  };
  return t;
}

export function parseCookies(header: string | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  for (const part of String(header || '').split(';')) {
    const i = part.indexOf('=');
    if (i < 1) continue;
    const k = part.slice(0, i).trim(), v = part.slice(i + 1).trim();
    if (k && !(k in out)) { try { out[k] = decodeURIComponent(v); } catch { out[k] = v; } }
  }
  return out;
}

/** The Set-Cookie header for a good token; Secure when the visit came over HTTPS (a proxy or tunnel). */
export function tokenCookie(token: AccessToken, req: http.IncomingMessage): string {
  const https = String(req.headers['x-forwarded-proto'] || '').split(',')[0]!.trim() === 'https' || !!(req.socket as { encrypted?: boolean }).encrypted;
  return `${token.cookie}=${token.value}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${COOKIE_MAX_AGE}${https ? '; Secure' : ''}`;
}

/** Paths under /api/ that need no token. */
export const OPEN_PATHS = new Set(['/api/health', '/api/auth']);

export type Refusal = { status: number; error: string } | null;

/** The token check for the app's guard: the header, or the cookie on a request from the page itself. */
export function tokenGuard(token: AccessToken): (req: http.IncomingMessage, url: URL) => Refusal {
  return (req, url) => {
    if (OPEN_PATHS.has(url.pathname)) return null;
    const header = req.headers[TOKEN_HEADER];
    if (typeof header === 'string' && header) return token.check(header) ? null : { status: 401, error: 'wrong token' };
    const cookie = parseCookies(req.headers.cookie)[token.cookie];
    if (cookie && token.check(cookie)) {
      const site = req.headers['sec-fetch-site'];
      if (site && site !== 'same-origin' && site !== 'none') return { status: 403, error: 'requests from other sites are refused' };
      return null;
    }
    return { status: 401, error: 'token needed: open the link the server printed, or send the X-POV-Token header' };
  };
}
