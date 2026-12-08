// The HTTP server: node:http, no framework.
//
//   GET  /?token=…                            the printed link: sets the access cookie, redirects without the token
//   GET  /…                                   the built web client, if there is one (static files need no token)
//   GET  /api/health                          ok (no token)
//   POST /api/auth                            the token (X-POV-Token header or {token}) → the access cookie
//   POST /api/token/new                       a new access token: this browser gets its cookie, every other one is signed out
//   DELETE /api/sessions?id=…[&view=n]        forget a saved session (its views and the clips only it used), or one view of it (the agent's file stays)
//   GET  /api/sessions                        the picker: { sessions (running, waiting, ended; saved, episodes, consented), harnesses, narrator }
//   GET  /api/follow?id=…&persona=…&voice=…&w=…  Server-Sent Events: hello, recap, cues, status, stopped (and ping); w: the page's id for this watch
//   POST /api/beat?fid=…&state=…              the page's heartbeat: visible | hidden | asking | gone
//   POST /api/switch?fid=…&persona=…&voice=…  another personality and/or voice for that viewer's follow, from the next line
//   GET  /api/replay?id=…[&view=n][&full=1]   one view's timeline ({ meta, lines, cues }; the newest without view), as recorded; long waits shorter unless full=1
//   GET  /api/episodes?id=…                   a session's views: { id, episodes: [{n, started, ended, length, persona, voice, model, usd, credits}] }
//   GET  /api/library                         the Library: saved sessions with their views (newest first, each starred or not), and the kept clips
//   POST /api/star {id, view, on}             star or unstar a view
//   POST /api/clips {id, view, name, start, end}  keep a part of a view (seconds on its replay) · PUT ?cid= {name} · DELETE ?cid=
//   GET  /api/voice?id=…[&meta=1]             a clip by its content id (in the data folder's clips/, so replays keep their voice); meta: what it says
//   POST /api/room-event {fid, name, t?}      a room event from the scene (a knock …): the narrator sees it
//   GET  /api/settings                        settings, keys masked ({set, hint: "…a1b2", source}), the choices
//   PUT  /api/settings                        a change (JSON; nested objects merge) → the same as GET
//   PUT  /api/keys/<id> {value}               store a key (0600, atomic) · DELETE removes it
//   POST /api/keys/<id>/test                  a live check of that key → {ok, ms, model, note} | {ok: false, error} (ElevenLabs: lists a voice, no speech)
//   GET  /api/voices[?search=…]               your own voices ({custom}) and the ElevenLabs account's, searched ({account} or {error}); no speech
//   POST /api/voices {id}                     add a voice by its id, once ElevenLabs knows it (named from there) → {custom} | {error}
//   DELETE /api/voices?id=…                   remove one of your voices → {custom}
//   GET  /api/voice-models                    the models offered for Improv: the account's text-to-speech ones, else the catalogue's → {models, source, default}; no speech
//   POST /api/hook[?harness=…]                a hook event (Claude Code, Codex: their hook input; OpenCode: the plugin's {event, session_id, status}) → 204
//   GET  /api/hooks/snippet?cwd=…[&harness=claude|codex|opencode][&inline=1]  what to add to that project (hooks, or OpenCode's plugin file)
//   POST /api/pair                            a pairing code {code: "pov-7K3F", expires, message} (10 min, single use)
//   GET  /api/pair/<code>                     {status: waiting | paired | expired, expires, session?}
//   GET  /api/convert                         {ffmpeg}: can this machine turn a recording into MP4? · POST (a WebM body): the MP4
//   GET  /api/setup                           the first-run checklist: harnesses, Node, token, keys and mode, hooks, bind (each with a next step)
//   GET  /api/consent?id=…                    {consented, provider, model, policy, note, given}: may this session go to the narrator?
//   POST /api/consent {id}                    record consent for that session and the narrator in force
//
// Every /api route passes through guard() first: the one place the access token is checked (the
// X-POV-Token header, or the cookie on the page's own requests; src/server/token.ts).
import http from 'node:http';
import type { Hub } from './follower.ts';
import { savedTitle, type Discovery } from './discovery.ts';
import type { Store } from './store.ts';
import type { Narrator } from '../types/providers.ts';
import type { Send, StopReason } from '../types/protocol.ts';
import { personaOk } from '../director/prompt.ts';
import { tokenGuard, tokenCookie, TOKEN_HEADER, type AccessToken, type Refusal } from './token.ts';
import type { Converter } from './convert.ts';
import { createReadStream } from 'node:fs';
import { serveStatic } from './static.ts';
import { SettingsError, keyId } from './settings.ts';
import type { KeyId, KeyHint, KeyTestResult, SettingsResponse, CustomVoice, LiveModelsResponse } from '../types/settings.ts';
import type { AccountVoice } from './providers/voice.ts';
import type { HookSnippet, PairCode, PairStatus, ConsentInfo, SetupResponse } from '../types/api.ts';

/** What the Settings routes do (built by server.ts; the app only speaks HTTP). */
export interface Control {
  settings(): SettingsResponse;
  /** Throws SettingsError (400 bad value, 409 set by the environment). */
  updateSettings(patch: unknown): SettingsResponse;
  /** Throws on a value that isn't a key. */
  setKey(id: KeyId, value: string): KeyHint;
  removeKey(id: KeyId): KeyHint;
  /** null: a test of that key is running or just ran. */
  testKey(id: KeyId): Promise<KeyTestResult | null>;
  /** Your own voices, and the account's (searched); an error in words when they can't be listed. */
  voices(search: string): Promise<{ custom: CustomVoice[]; account?: AccountVoice[]; error?: string }>;
  /** Add a voice by id once ElevenLabs knows it; a refusal carries its status. */
  addVoice(id: string): Promise<{ custom: CustomVoice[] } | { status: number; error: string }>;
  removeVoice(id: string): { custom: CustomVoice[] };
  /** The models offered for Improv (voice-models.ts). */
  voiceModels(): Promise<LiveModelsResponse>;
  /** A hook event; a string is why it was refused. */
  hook(body: unknown, harness?: string | null): string | null;
  /** null: not an absolute folder. */
  hookSnippet(cwd: string, port: number, inline: boolean, harness?: string | null): HookSnippet | null;
  /** null: too many codes waiting. */
  pair(): PairCode | null;
  /** null: no such code. */
  pairStatus(code: string): PairStatus | null;
  /** A refusal carries its status (404: no such session). */
  consent(id: string): ConsentInfo | { status: number; error: string };
  /** Records consent for the narrator in force (409: no narrator, nothing would be sent). */
  giveConsent(id: string): ConsentInfo | { status: number; error: string };
  /** Is consent recorded for this session and the narrator in force? (the picker's badge) */
  consented?(id: string): boolean;
  /** Forget a saved session (its viewings and the clips only it used); a refusal carries its status. */
  forget?(id: string): { removed: boolean; clips: number } | { status: number; error: string };
  /** Forget one view of a saved session (its replay, star and clips); the session's other views stay. */
  forgetView?(id: string, view: number): { removed: boolean; clips: number } | { status: number; error: string };
  /** A recorded episode (WebM) → MP4, when this machine has ffmpeg. */
  convert?: Converter;
  /** The first-run checklist; `port` is the one this request came in on. */
  setup?(port: number | null): SetupResponse;
}

export interface AppDeps {
  hub: Hub;
  discovery: Discovery;
  store: Store | null;
  narrator: () => Narrator | null;
  log?: (...a: unknown[]) => void;
  /** The access token: the landing link, /api/auth and (unless authorize replaces it) the guard. */
  token?: AccessToken | null;
  /** After POST /api/token/new made a new token (the server prints the new link). */
  onNewToken?: () => void;
  /**
   * The access check every /api request passes: null allows it, a status and message refuse it.
   * Defaults to the token check; tests may replace it.
   */
  authorize?: (req: http.IncomingMessage, url: URL) => Refusal;
  /** The built web client (index.html and its files), or null. */
  webDir?: string | null;
  /** Settings and keys (without it, those routes are 404). */
  control?: Control;
  /** SSE keep-alive interval. */
  pingMs?: number;
}

const json = (res: http.ServerResponse, code: number, obj: unknown, headers: Record<string, string> = {}) => { res.writeHead(code, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', ...headers }); res.end(JSON.stringify(obj)); };
const SAFE = /^[\w:./-]{1,600}$/;

/** A refusal with an HTTP status, thrown by body parsing and handlers. */
export class HttpError extends Error { status: number; constructor(status: number, message: string) { super(message); this.status = status; } }

/** A JSON request body, at most `limit` bytes; an empty body is {}. Only application/json is read. */
export function readJson(req: http.IncomingMessage, limit = 64 * 1024): Promise<unknown> {
  return new Promise((ok, no) => {
    const chunks: Buffer[] = []; let size = 0, done = false;
    const fail = (e: HttpError) => { if (done) return; done = true; no(e); req.resume(); };
    const len = Number(req.headers['content-length'] || 0);
    if (len > limit) { fail(new HttpError(413, 'body too large')); return; }
    req.on('data', (c: Buffer) => { size += c.length; if (size > limit) fail(new HttpError(413, 'body too large')); else if (!done) chunks.push(c); });
    req.on('error', () => fail(new HttpError(400, 'body unreadable')));
    req.on('end', () => {
      if (done) return; done = true;
      const raw = Buffer.concat(chunks).toString('utf8');
      if (!raw.trim()) { ok({}); return; }
      // a plain form post from another page can't send this type without asking first (CORS)
      if (!/^application\/json\b/i.test(String(req.headers['content-type'] || ''))) { no(new HttpError(415, 'send JSON (Content-Type: application/json)')); return; }
      try { ok(JSON.parse(raw)); } catch { no(new HttpError(400, 'not JSON')); }
    });
  });
}

/** A voice a page may ask for: a catalogue name ('auto', 'none', 'oliver' …) or one of the viewer's own ('custom:<id>'). */
const VOICE_PARAM = /^(?:[\w-]{1,40}|custom:[A-Za-z0-9]{8,40})$/;

export function createApp({ hub, discovery, store, narrator, log = () => {}, token = null, onNewToken, authorize, webDir = null, control, pingMs = 15000 }: AppDeps): http.Server {
  /** Open follow streams: a new token ends them all (their browsers were signed in with the old one). */
  const streams = new Set<() => void>();
  const check = authorize ?? (token ? tokenGuard(token) : () => null);
  /** The one gate in front of every /api route. */
  function guard(req: http.IncomingMessage, res: http.ServerResponse, url: URL): boolean {
    const refused = check(req, url);
    if (refused) { json(res, refused.status, { error: refused.error }); return false; }
    return true;
  }
  const only = (req: http.IncomingMessage, res: http.ServerResponse, method: string) => { if (req.method === method) return true; res.writeHead(405, { Allow: method }); res.end(); return false; };

  /** The printed link: a good token becomes the cookie, and the address loses it. A wrong one (an old link) goes to
   *  the page without a cookie, marked signin=refused, so the page says what happened and still plays the demo. */
  function landing(req: http.IncomingMessage, res: http.ServerResponse, url: URL) {
    const plain = { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer' };
    const good = !!token && token.check(url.searchParams.get('token'));
    url.searchParams.delete('token');
    if (!good) url.searchParams.set('signin', 'refused');
    const q = url.searchParams.toString();
    // a relative path on this server only (never "//elsewhere")
    res.writeHead(302, { ...plain, Location: '/' + url.pathname.replace(/^[/\\]+/, '') + (q ? `?${q}` : ''), ...(good ? { 'Set-Cookie': tokenCookie(token!, req) } : {}) });
    res.end();
  }
  /** The token from a header or a JSON body → the cookie (for a page served by a dev server that proxies /api). */
  async function auth(req: http.IncomingMessage, res: http.ServerResponse) {
    const header = req.headers[TOKEN_HEADER];
    const given = typeof header === 'string' && header ? header : ((await readJson(req, 4096)) as { token?: unknown })?.token;
    if (!token || !token.check(given)) return json(res, 401, { error: 'wrong token' });
    res.writeHead(204, { 'Set-Cookie': tokenCookie(token, req), 'Cache-Control': 'no-store' }); res.end();
  }

  function sessions() {
    const { sessions, harnesses } = discovery.list();
    const saved = new Map((store?.list(200) || []).filter(s => s.cues > 0).map(s => [s.id, s]));
    const watched = new Map((store?.list(500) || []).map(s => [s.id, s.takes]));
    const out = sessions.map(s => ({ ...s, saved: saved.has(s.id), episodes: watched.get(s.id) || 0, ...(control?.consented ? { consented: control.consented(s.id) } : {}) }));
    // saved sessions whose files are gone (or fell off the listing) still replay
    const known = discovery.ids();
    for (const st of saved.values()) if (!known.has(st.id)) out.push({ id: st.id, harness: st.harness as never, project: '', title: savedTitle(st.title), mtime: st.last_seen, size: 0, state: 'ended', reason: null, saved: true, episodes: st.takes });
    const n = narrator();
    return { sessions: out, harnesses, store: !!store, narrator: n ? { provider: n.provider, model: n.model } : null };
  }

  function follow(req: http.IncomingMessage, res: http.ServerResponse, url: URL) {
    const id = url.searchParams.get('id') || '';
    const entry = SAFE.test(id) ? discovery.resolve(id) : null;
    if (!entry) return json(res, 404, { error: 'no such session (or its folder is hidden)' });
    res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-store', Connection: 'keep-alive', 'X-Accel-Buffering': 'no' });
    const send: Send = (event, data) => { if (!res.writableEnded) res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`); };
    const persona = personaOk(url.searchParams.get('persona')) ? url.searchParams.get('persona')! : undefined;
    const voice = VOICE_PARAM.test(url.searchParams.get('voice') || '') ? url.searchParams.get('voice')! : undefined;
    let ka: NodeJS.Timeout | undefined;
    // one way out per viewer, whichever comes first: the stream dropped, the page said "gone", or no heartbeat
    const close = (reason: StopReason) => {
      clearInterval(ka);
      if (reason !== 'closed' && !res.writableEnded) { send('stopped', { reason }); res.end(); }
    };
    let viewer;
    // the page's id for this watch: its reconnects (a dropped connection, a hidden tab back) go on with the same view
    const w = url.searchParams.get('w') || '', watch = /^[A-Za-z0-9_-]{6,40}$/.test(w) ? w : undefined;
    try { viewer = hub.join(entry, { persona, voice, watch, send, close }); }
    catch (e) { log('follow start failed:', (e as Error).message); send('status', { text: "This session can't be followed right now.", kind: 'error' }); res.end(); return; }
    // also tells the page the line is alive, and where the follow's timeline is now (its clock keeps level with it)
    ka = setInterval(() => send('ping', { t: Date.now(), now: viewer.follower.stamp() }), pingMs);
    const fid = viewer.fid;
    const signOut = () => { clearInterval(ka); send('stopped', { reason: 'signed-out' }); res.end(); };
    streams.add(signOut);
    req.on('close', () => { streams.delete(signOut); hub.leave(fid, 'closed'); });
  }

  async function settingsRoute(req: http.IncomingMessage, res: http.ServerResponse, ctl: Control) {
    if (req.method === 'GET') return json(res, 200, ctl.settings());
    if (req.method !== 'PUT') { res.writeHead(405, { Allow: 'GET, PUT' }); res.end(); return; }
    const body = await readJson(req);
    try { return json(res, 200, ctl.updateSettings(body)); }
    catch (e) { if (e instanceof SettingsError) return json(res, e.status, { error: e.message, errors: e.errors }); throw e; }
  }
  async function keyRoute(req: http.IncomingMessage, res: http.ServerResponse, ctl: Control, id: KeyId, action: string | undefined) {
    if (action === 'test') {
      if (!only(req, res, 'POST')) return;
      const r = await ctl.testKey(id);
      return r ? json(res, 200, r) : json(res, 429, { error: 'a test of this key is running or just ran' });
    }
    if (req.method === 'DELETE') return json(res, 200, ctl.removeKey(id));
    if (req.method !== 'PUT') { res.writeHead(405, { Allow: 'PUT, DELETE' }); res.end(); return; }
    const { value } = (await readJson(req, 4096)) as { value?: unknown };
    try { return json(res, 200, ctl.setKey(id, typeof value === 'string' ? value.trim() : '')); }
    catch (e) { return json(res, 400, { error: (e as Error).message }); }
  }

  async function route(req: http.IncomingMessage, res: http.ServerResponse, url: URL): Promise<unknown> {
    if (!url.pathname.startsWith('/api/')) {
      if (url.searchParams.has('token')) return landing(req, res, url);
      return serveStatic(webDir, req, res, url);
    }
    if (!guard(req, res, url)) return;
    let m: RegExpMatchArray | null;
    if (url.pathname === '/api/token/new') {
      if (!only(req, res, 'POST')) return;
      if (!token) return json(res, 404, { error: 'this server has no access token' });
      token.renew();
      for (const end of [...streams]) end();
      onNewToken?.();
      res.writeHead(204, { 'Set-Cookie': tokenCookie(token, req), 'Cache-Control': 'no-store' }); res.end(); return;
    }
    if (control && url.pathname === '/api/settings') return settingsRoute(req, res, control);
    if (control && (m = url.pathname.match(/^\/api\/keys\/([\w-]{1,40})(?:\/(test))?$/))) {
      const id = keyId(m[1]!);
      return id ? keyRoute(req, res, control, id, m[2]) : json(res, 404, { error: 'no such key' });
    }
    if (control && url.pathname === '/api/voices') {
      if (req.method === 'GET') return json(res, 200, await control.voices(url.searchParams.get('search') || ''));
      if (req.method === 'DELETE') return json(res, 200, control.removeVoice(url.searchParams.get('id') || ''));
      if (!only(req, res, 'POST')) return;
      const { id } = (await readJson(req, 1024)) as { id?: unknown };
      const r = await control.addVoice(typeof id === 'string' ? id.trim() : '');
      return 'status' in r ? json(res, r.status, { error: r.error }) : json(res, 200, r);
    }
    if (control && url.pathname === '/api/voice-models') { if (!only(req, res, 'GET')) return; return json(res, 200, await control.voiceModels()); }
    if (control && url.pathname === '/api/hook') {
      if (!only(req, res, 'POST')) return;
      // a hook's input can hold a long prompt: read it, keep a few fields; ?harness= says whose it is
      const err = control.hook(await readJson(req, 1024 * 1024), url.searchParams.get('harness'));
      if (err) return json(res, 400, { error: err });
      res.writeHead(204); res.end(); return;
    }
    if (control && url.pathname === '/api/pair') {
      if (!only(req, res, 'POST')) return;
      const c = control.pair();
      return c ? json(res, 201, c) : json(res, 429, { error: 'too many codes waiting: use one of them, or wait until they expire' });
    }
    if (control && (m = url.pathname.match(/^\/api\/pair\/([\w-]{1,20})$/))) {
      if (!only(req, res, 'GET')) return;
      const st = control.pairStatus(m[1]!);
      return st ? json(res, 200, st) : json(res, 404, { error: 'no such code' });
    }
    if (control?.convert && url.pathname === '/api/convert') {
      if (req.method === 'GET') return json(res, 200, { ffmpeg: control.convert.available() });
      if (!only(req, res, 'POST')) return;
      try {
        const out = await control.convert.toMp4(req);
        res.writeHead(200, { 'Content-Type': 'video/mp4', 'Content-Length': out.size, 'Cache-Control': 'no-store' });
        const f = createReadStream(out.path);
        f.pipe(res); res.on('close', () => { f.destroy(); out.done(); });
        return;
      } catch (e) { req.resume(); return json(res, (e as { status?: number }).status || 500, { error: (e as Error).message }); }
    }
    if (control?.setup && url.pathname === '/api/setup') {
      if (!only(req, res, 'GET')) return;
      return json(res, 200, control.setup(req.socket.localPort || null));
    }
    if (control && url.pathname === '/api/consent') {
      if (req.method !== 'GET' && req.method !== 'POST') { res.writeHead(405, { Allow: 'GET, POST' }); res.end(); return; }
      const id = req.method === 'GET' ? url.searchParams.get('id') || '' : String(((await readJson(req, 4096)) as { id?: unknown })?.id ?? '');
      const r = !SAFE.test(id) ? { status: 404, error: 'no such session' } : req.method === 'GET' ? control.consent(id) : control.giveConsent(id);
      return 'error' in r ? json(res, r.status, { error: r.error }) : json(res, req.method === 'POST' ? 201 : 200, r);
    }
    if (control && url.pathname === '/api/hooks/snippet') {
      if (!only(req, res, 'GET')) return;
      const harness = url.searchParams.get('harness') || 'claude';
      if (!['claude', 'codex', 'opencode'].includes(harness)) return json(res, 400, { error: 'harness: claude, codex or opencode' });
      const snip = control.hookSnippet(url.searchParams.get('cwd') || '', req.socket.localPort || 0, url.searchParams.get('inline') === '1', harness);
      return snip ? json(res, 200, snip) : json(res, 400, { error: "Type the project's full path, e.g. /home/you/code/my-app." });
    }
    switch (url.pathname) {
      case '/api/health': return json(res, 200, { ok: true });
      case '/api/auth': return only(req, res, 'POST') && auth(req, res);
      case '/api/sessions': {
        // DELETE ?id=…[&view=n]: forget what agent-pov saved of a session, or one view of it (never the agent's own session file)
        if (req.method === 'DELETE' && control?.forget) {
          const id = url.searchParams.get('id') || '', vq = url.searchParams.get('view');
          if (!SAFE.test(id)) return json(res, 404, { error: 'no such session' });
          if (vq != null) {
            if (!/^\d{1,6}$/.test(vq) || !control.forgetView) return json(res, 404, { error: 'no such view' });
            const r = control.forgetView(id, Number(vq));
            return 'error' in r ? json(res, r.status, { error: r.error }) : json(res, 200, r);
          }
          const r = control.forget(id);
          return 'error' in r ? json(res, r.status, { error: r.error }) : json(res, 200, r);
        }
        return only(req, res, 'GET') && json(res, 200, sessions());
      }
      case '/api/follow': return only(req, res, 'GET') && follow(req, res, url);
      case '/api/switch': {
        // a viewer's own follow, by its fid: another personality and/or voice from the next line
        if (!only(req, res, 'POST')) return;
        const fid = url.searchParams.get('fid') || '', p = url.searchParams.get('persona'), vo = url.searchParams.get('voice');
        if ((p && !personaOk(p)) || (vo && !VOICE_PARAM.test(vo))) return json(res, 400, { error: 'persona or voice: not one of the choices' });
        const ok = hub.retarget(fid, { persona: p || undefined, voice: vo || undefined });
        res.writeHead(ok ? 204 : 404); res.end(); return;
      }
      case '/api/beat': {
        if (!only(req, res, 'POST')) return;
        const vq = url.searchParams.get('voice'), sc = url.searchParams.get('scene'), td = url.searchParams.get('tod');
        // the room the page shows (its scene and light): live lines may mention it; checked by the follow
        const room = sc && td && /^[a-z]{2,20}$/.test(sc) ? { scene: sc, tod: td } : sc === null ? undefined : null;
        const ok = hub.beat(url.searchParams.get('fid') || '', url.searchParams.get('state') || '', vq === '1' ? true : vq === '0' ? false : undefined, room);
        res.writeHead(ok ? 204 : 404); res.end(); return; // unknown or already gone: the page reconnects or stays stopped
      }
      case '/api/room-event': {
        if (!only(req, res, 'POST')) return;
        const b = (await readJson(req, 2048)) as { fid?: unknown; name?: unknown; t?: unknown };
        const r = hub.room(String(b?.fid ?? ''), b?.name, b?.t);
        if (r === 'ok' || r === 'same') { res.writeHead(204); res.end(); return; } // the same knock from two viewers counts once
        return r === 'unknown' ? json(res, 404, { error: 'no such viewer' }) : r === 'limited' ? json(res, 429, { error: 'too many room events' }) : json(res, 400, { error: 'name: a few lower-case words; t: seconds' });
      }
      case '/api/replay': {
        if (!only(req, res, 'GET')) return;
        if (!store) return json(res, 503, { error: 'no session store' });
        // the session as watched (replays play as recorded), by its listed id whatever form the caller named it in
        const id0 = url.searchParams.get('id') || '', id = (SAFE.test(id0) && discovery.resolve(id0)?.id) || id0;
        // full=1: real time, the long quiet stretches kept (default: they play shorter, "skip the waits")
        // view=n: that view (each watch is its own replay); left out: the newest
        const vq = url.searchParams.get('view'), view = vq && /^\d{1,6}$/.test(vq) ? Number(vq) : undefined;
        const tl = store.replay(id, { squeeze: url.searchParams.get('full') !== '1', view });
        return tl ? json(res, 200, tl) : json(res, 404, { error: 'not saved' });
      }
      case '/api/library': {
        // the Library: every saved session with its views (newest first, each its own replay), and the kept clips
        if (!only(req, res, 'GET')) return;
        if (!store) return json(res, 503, { error: 'no session store' });
        const stars = store.starred();
        const sessions = store.list(200).map(x => ({ id: x.id, harness: x.harness, title: savedTitle(x.title),
          views: store.episodes(x.id).reverse().map(e => ({ n: e.n, started: e.started, ended: e.ended, length: e.length, persona: e.persona, voice: e.voice, starred: stars.has(`${x.id}#${e.n}`), switches: store.switches(x.id, e.n) })) })).filter(x => x.views.length);
        return json(res, 200, { sessions, clips: store.savedClips() });
      }
      case '/api/star': {
        if (!only(req, res, 'POST')) return;
        if (!store) return json(res, 503, { error: 'no session store' });
        // a star belongs to one view
        const b = (await readJson(req, 2048)) as { id?: unknown; view?: unknown; on?: unknown };
        const id = String(b?.id ?? ''), view = Number(b?.view);
        if (!SAFE.test(id) || !Number.isInteger(view) || !store.episodes(id).some(e => e.n === view)) return json(res, 404, { error: 'no such saved view' });
        store.star(id, view, b?.on !== false);
        return json(res, 200, { id, view, starred: b?.on !== false });
      }
      case '/api/clips': {
        // POST {id, view, name, start, end}: keep a part of a saved view · PUT ?cid= {name}: rename · DELETE ?cid=: forget
        if (!store) return json(res, 503, { error: 'no session store' });
        const nameOk = (n: unknown): n is string => typeof n === 'string' && n.trim().length > 0 && n.length <= 80 && !/[\u0000-\u001f]/.test(n);
        if (req.method === 'POST') {
          const b = (await readJson(req, 4096)) as { id?: unknown; view?: unknown; name?: unknown; start?: unknown; end?: unknown };
          const id = String(b?.id ?? ''), view = Number(b?.view), start = Number(b?.start), end = Number(b?.end);
          if (!SAFE.test(id) || !Number.isInteger(view) || !store.episodes(id).some(e => e.n === view)) return json(res, 404, { error: 'no such saved view' });
          if (!nameOk(b?.name)) return json(res, 400, { error: 'name: 1–80 characters' });
          if (!Number.isFinite(start) || !Number.isFinite(end) || start < 0 || end <= start || end - start > 600) return json(res, 400, { error: 'start and end: seconds, end after start, at most 10 minutes long' });
          return json(res, 200, store.addClip({ session: id, view, name: String(b.name).trim(), start: +start.toFixed(2), end: +end.toFixed(2) }));
        }
        const cid = url.searchParams.get('cid') || '';
        if (!/^[0-9a-f]{16}$/.test(cid)) return json(res, 404, { error: 'no such clip' });
        if (req.method === 'PUT') {
          const b = (await readJson(req, 2048)) as { name?: unknown };
          if (!nameOk(b?.name)) return json(res, 400, { error: 'name: 1–80 characters' });
          return store.renameClip(cid, String(b.name).trim()) ? json(res, 200, { id: cid, name: String(b.name).trim() }) : json(res, 404, { error: 'no such clip' });
        }
        if (req.method === 'DELETE') { if (!store.removeClip(cid)) return json(res, 404, { error: 'no such clip' }); res.writeHead(204); res.end(); return; }
        return json(res, 405, { error: 'POST, PUT or DELETE' });
      }
      case '/api/episodes': {
        if (!only(req, res, 'GET')) return;
        if (!store) return json(res, 503, { error: 'no session store' });
        const id0 = url.searchParams.get('id') || '', id = (SAFE.test(id0) && discovery.resolve(id0)?.id) || id0;
        if (!SAFE.test(id)) return json(res, 404, { error: 'no such session' });
        return json(res, 200, { id, episodes: store.episodes(id).map(e => ({ ...e })) });
      }
      case '/api/voice': {
        if (!only(req, res, 'GET')) return;
        const id = url.searchParams.get('id') || '';
        const c = /^[0-9a-f]{32}$/.test(id) ? hub.clip(id) : null;
        if (!c) { res.writeHead(404); res.end(); return; }
        if (url.searchParams.get('meta') === '1') return json(res, 200, { id, text: c.text, voice: c.voice, model: c.model, settings: c.settings });
        // the id is the content: it never changes under this address
        res.writeHead(200, { 'Content-Type': 'audio/mpeg', 'Content-Length': c.buf.length, 'Cache-Control': 'private, max-age=31536000, immutable' });
        res.end(c.buf); return;
      }
      default: return json(res, 404, { error: 'not found' });
    }
  }

  return http.createServer((req, res) => {
    let url: URL;
    try { url = new URL(req.url || '/', 'http://localhost'); } catch { res.writeHead(400); res.end(); return; }
    route(req, res, url).catch((e: unknown) => {
      if (e instanceof HttpError) { if (!res.headersSent) json(res, e.status, { error: e.message }); else res.end(); return; }
      log('request failed:', url.pathname, (e as Error).message);
      if (!res.headersSent) json(res, 500, { error: 'server error' }); else res.end();
    });
  });
}
