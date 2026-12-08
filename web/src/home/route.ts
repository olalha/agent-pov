// Where an address goes (pure, tested). The home menu is the default; deep links skip it:
//   /live/<id> and /?follow=<id>  follow a live session     /?replay=<id>[&view=n]  replay a saved view (the newest without view)
//   /?pair=<code>                 wait for a pairing code   /?demo         play the bundled demo
// Anything malformed falls back to the menu with a note, never to an error page.
import { PAIR_RE, normalisePairCode } from './pair.ts';

export const SESSION_ID = /^[\w:./-]{1,600}$/;

export type Route =
  | { kind: 'menu'; note?: string }
  | { kind: 'demo'; at: number }
  | { kind: 'follow'; id: string; persona: string | null; voice: string | null; autostart: boolean }
  /** full: in real time (the long waits kept); until: stop there (a kept clip's end). */
  | { kind: 'replay'; id: string; at: number; full?: boolean; until?: number; /** Which view of the session (each watch is its own replay); left out: the newest. */ view?: number }
  | { kind: 'pair'; code: string }
  /** Zen: entered from the menu's top bar only (never by an address). */
  | { kind: 'zen' };

const bad = (what: string): Route => ({ kind: 'menu', note: `That link's ${what} doesn't look right, so here is the menu.` });

export function routeFor(pathname: string, search: string): Route {
  const q = new URLSearchParams(search);
  const at = Math.max(0, Number(q.get('t')) || 0);
  const live = pathname.match(/^\/live\/(.+)$/);
  let follow = q.get('follow');
  if (live) { try { follow = decodeURIComponent(live[1]!); } catch { return bad('session ID'); } }
  if (follow != null) {
    if (!SESSION_ID.test(follow)) return bad('session ID');
    return { kind: 'follow', id: follow, persona: q.get('persona'), voice: q.get('voice'), autostart: q.get('autostart') === '1' };
  }
  const replay = q.get('replay');
  const until = Number(q.get('until')) || 0;
  const view = Number(q.get('view'));
  if (replay != null) return SESSION_ID.test(replay) ? { kind: 'replay', id: replay, at, ...(Number.isInteger(view) && view > 0 ? { view } : {}), ...(q.get('full') === '1' ? { full: true } : {}), ...(until > at ? { until } : {}) } : bad('session ID');
  const pair = q.get('pair');
  if (pair != null) { const code = normalisePairCode(pair); return code && PAIR_RE.test(code) ? { kind: 'pair', code } : bad('pairing code'); }
  if (q.has('demo')) return { kind: 'demo', at };
  return { kind: 'menu' };
}

/** The address a route lives at (for history and the "Continue" choice). */
export function hrefFor(r: Route): string {
  switch (r.kind) {
    case 'follow': return `/live/${encodeURIComponent(r.id)}`;
    case 'replay': return `/?replay=${encodeURIComponent(r.id)}${r.view ? `&view=${r.view}` : ''}${r.full ? '&full=1' : ''}${r.until ? `&t=${r.at}&until=${r.until}` : ''}`;
    case 'pair': return `/?pair=${encodeURIComponent(r.code)}`;
    case 'demo': return '/?demo';
    case 'zen': return '/';
    default: return '/';
  }
}
