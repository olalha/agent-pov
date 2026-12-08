// Access token: made once, 0600; the printed link becomes an HttpOnly cookie; every /api
// route but /api/health needs the cookie or the X-POV-Token header; another bind needs a flag.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { statSync, readFileSync, writeFileSync, mkdirSync, chmodSync } from 'node:fs';
import { join } from 'node:path';
import { openToken, parseCookies, tokenGuard } from '../src/server/token.ts';
import { bindFrom, accessUrl, configFromEnv } from '../src/server/config.ts';
import { tmp, startServer, until } from './helpers.ts';

test('token: 32 random bytes, stored 0600 in a 0700 folder, the same on the next start; a broken file is replaced', () => {
  const dir = join(tmp(), 'cfg');
  const a = openToken(dir);
  assert.match(a.value, /^[A-Za-z0-9_-]{43}$/);
  assert.equal(statSync(a.path).mode & 0o777, 0o600);
  assert.equal(statSync(dir).mode & 0o777, 0o700);
  assert.equal(openToken(dir).value, a.value, 'kept across starts');
  assert.equal(openToken(dir).cookie, a.cookie);
  assert.ok(a.check(a.value));
  for (const bad of [a.value.slice(0, -1) + (a.value.endsWith('A') ? 'B' : 'A'), '', 'x', null, undefined, 42, a.value + 'x', 'y'.repeat(300)]) assert.equal(a.check(bad), false);
  chmodSync(a.path, 0o644);
  const logs: string[] = [];
  assert.equal(openToken(dir, { log: (m) => logs.push(m) }).value, a.value);
  assert.equal(statSync(a.path).mode & 0o777, 0o600, 'a token file others could read is fixed');
  writeFileSync(a.path, 'not a token\n');
  const b = openToken(dir, { log: (m) => logs.push(m) });
  assert.notEqual(b.value, a.value);
  assert.equal(readFileSync(a.path, 'utf8').trim(), b.value);
  assert.equal(logs.length, 2);
});

test('cookies parse; the guard takes the header, or the cookie from the page itself only', () => {
  assert.deepEqual(parseCookies('a=1; b=two%20words; a=3'), { a: '1', b: 'two words' });
  assert.deepEqual(parseCookies(undefined), {});
  const t = openToken(join(tmp(), 'cfg'));
  const g = tokenGuard(t);
  const req = (headers: Record<string, string>) => ({ headers } as never);
  const url = (p: string) => new URL(p, 'http://x');
  assert.equal(g(req({}), url('/api/health')), null, 'health is open');
  assert.equal(g(req({}), url('/api/sessions'))?.status, 401);
  assert.equal(g(req({ 'x-pov-token': t.value }), url('/api/sessions')), null);
  assert.equal(g(req({ 'x-pov-token': 'nope' }), url('/api/sessions'))?.status, 401);
  const cookie = `${t.cookie}=${t.value}`;
  assert.equal(g(req({ cookie }), url('/api/sessions')), null);
  assert.equal(g(req({ cookie, 'sec-fetch-site': 'same-origin' }), url('/api/sessions')), null);
  assert.equal(g(req({ cookie, 'sec-fetch-site': 'same-site' }), url('/api/sessions'))?.status, 403, 'a page on another local port');
  assert.equal(g(req({ cookie, 'sec-fetch-site': 'cross-site' }), url('/api/follow'))?.status, 403);
  assert.equal(g(req({ cookie: `pov_other=${t.value}` }), url('/api/sessions'))?.status, 401, 'only this server\'s cookie');
});

test('bind: 127.0.0.1 by default; another address needs --host and prints a warning; the printed link', () => {
  assert.deepEqual(bindFrom('127.0.0.1', []), { host: '127.0.0.1' });
  assert.equal(configFromEnv({}).host, '127.0.0.1');
  assert.match(bindFrom('0.0.0.0', []).error!, /needs --host 0\.0\.0\.0/);
  const b = bindFrom('127.0.0.1', ['--host', '0.0.0.0']);
  assert.equal(b.host, '0.0.0.0'); assert.match(b.warning!, /^WARNING: listening on 0\.0\.0\.0/);
  assert.match(bindFrom('127.0.0.1', ['--host']).error!, /needs an address/);
  assert.deepEqual(bindFrom('127.0.0.1', ['--host', '::1']), { host: '::1' });
  assert.equal(accessUrl('127.0.0.1', 4310, 'TOK'), 'http://127.0.0.1:4310/?token=TOK');
  assert.equal(accessUrl('0.0.0.0', 4310, 'TOK'), 'http://127.0.0.1:4310/?token=TOK');
  assert.equal(accessUrl('::1', 4310, 'TOK'), 'http://[::1]:4310/?token=TOK');
});

test('server: every /api route but health needs the token; the link sets an HttpOnly SameSite=Strict cookie and drops the token', async (t) => {
  const s = await startServer(tmp());
  t.after(() => s.close());
  const tok = s.pov.token;
  assert.equal((await fetch(`${s.base}/api/health`)).status, 200);
  for (const [path, method] of [['/api/sessions', 'GET'], ['/api/follow?id=x', 'GET'], ['/api/beat?fid=x&state=visible', 'POST'], ['/api/replay?id=x', 'GET'], ['/api/voice?id=0123456789abcdef0123456789abcdef', 'GET'], ['/api/nothing', 'GET']] as const) {
    assert.equal((await fetch(s.base + path, { method })).status, 401, `${path} without a token`);
    assert.equal((await fetch(s.base + path, { method, headers: { 'X-POV-Token': 'wrong-token' } })).status, 401, `${path} with a wrong token`);
  }
  assert.equal((await s.api('/api/sessions')).status, 200, 'the header');

  // the printed link: cookie + redirect without the token (other query parameters kept)
  const land = await fetch(`${s.base}/?token=${tok.value}&scene=closet`, { redirect: 'manual' });
  assert.equal(land.status, 302);
  assert.equal(land.headers.get('location'), '/?scene=closet');
  const set = land.headers.get('set-cookie')!;
  assert.match(set, new RegExp(`^${tok.cookie}=${tok.value.replace(/[-]/g, '\\-')};`));
  for (const attr of ['HttpOnly', 'SameSite=Strict', 'Path=/']) assert.ok(set.includes(attr), attr);
  assert.ok(!set.includes('Secure'), 'plain http on this machine');
  const cookie = set.split(';')[0]!;
  assert.equal((await fetch(`${s.base}/api/sessions`, { headers: { cookie } })).status, 200, 'the cookie');
  assert.equal((await fetch(`${s.base}/api/sessions`, { headers: { cookie, 'Sec-Fetch-Site': 'cross-site' } })).status, 403);
  // behind an HTTPS proxy or tunnel the cookie is Secure
  assert.match((await fetch(`${s.base}/?token=${tok.value}`, { redirect: 'manual', headers: { 'X-Forwarded-Proto': 'https' } })).headers.get('set-cookie')!, /; Secure$/);
  // a wrong token (an old link): the page, no cookie, marked so it says what happened (the demo still plays)
  const bad = await fetch(`${s.base}/live/x?token=nope&scene=closet`, { redirect: 'manual' });
  assert.equal(bad.status, 302); assert.equal(bad.headers.get('set-cookie'), null);
  assert.equal(bad.headers.get('location'), '/live/x?scene=closet&signin=refused');
  assert.equal((await fetch(`${s.base}//elsewhere.example/?token=${tok.value}`, { redirect: 'manual' })).headers.get('location')!.startsWith('//'), false, 'never a redirect off this server');

  // a page served by a dev server that proxies /api: the token in a header or body → the cookie
  const a1 = await fetch(`${s.base}/api/auth`, { method: 'POST', headers: { 'X-POV-Token': tok.value } });
  assert.equal(a1.status, 204); assert.match(a1.headers.get('set-cookie')!, /HttpOnly; SameSite=Strict; Path=\//);
  assert.equal((await fetch(`${s.base}/api/auth`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ token: tok.value }) })).status, 204);
  assert.equal((await fetch(`${s.base}/api/auth`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ token: 'nope' }) })).status, 401);
  assert.equal((await fetch(`${s.base}/api/auth`, { method: 'POST', body: JSON.stringify({ token: tok.value }) })).status, 415, 'JSON only');
  assert.equal((await fetch(`${s.base}/api/auth`)).status, 405);
  // no client built: a short note at /, nothing else
  assert.match(await (await fetch(`${s.base}/`)).text(), /server is running/);
  assert.equal((await fetch(`${s.base}/app.js`)).status, 404);
});

test('static: the built client needs no token; its routes fall back to the page; nothing outside it, no dotfiles', async (t) => {
  const root = tmp(), web = join(root, 'web');
  mkdirSync(join(web, 'assets'), { recursive: true });
  writeFileSync(join(web, 'index.html'), '<!doctype html><title>pov</title>');
  writeFileSync(join(web, 'assets', 'app-1234.js'), 'console.log(1)');
  writeFileSync(join(web, '.env'), 'SECRET=1');
  writeFileSync(join(root, 'outside.txt'), 'no');
  const s = await startServer(root, { POV_WEB: web });
  t.after(() => s.close());
  const page = await fetch(`${s.base}/`);
  assert.equal(page.status, 200); assert.match(page.headers.get('content-type')!, /text\/html/); assert.match(await page.text(), /<title>pov/);
  const js = await fetch(`${s.base}/assets/app-1234.js`);
  assert.match(js.headers.get('content-type')!, /javascript/); assert.match(js.headers.get('cache-control')!, /immutable/);
  assert.match(await (await fetch(`${s.base}/watch/live`)).text(), /<title>pov/, 'a client route');
  assert.equal((await fetch(`${s.base}/missing.js`)).status, 404);
  assert.equal((await fetch(`${s.base}/.env`)).status, 404);
  assert.equal((await fetch(`${s.base}/%2e%2e/outside.txt`)).status, 404);
  assert.equal((await fetch(`${s.base}/assets/%2e%2e/%2e%2e/outside.txt`)).status, 404);
  assert.equal((await fetch(`${s.base}/`, { method: 'POST' })).status, 405);
});

test('a new token: the file changes, the old token and cookie stop working, this browser gets the new cookie, open follows end', async (t) => {
  const s = await startServer(tmp());
  t.after(() => s.close());
  const tok = s.pov.token, old = tok.value, oldCookie = `${tok.cookie}=${old}`;
  assert.equal((await fetch(`${s.base}/api/sessions`, { headers: { cookie: oldCookie } })).status, 200);
  assert.equal((await fetch(`${s.base}/api/token/new`, { headers: { cookie: oldCookie } })).status, 405, 'POST only');
  assert.equal((await fetch(`${s.base}/api/token/new`, { method: 'POST' })).status, 401, 'needs the token');
  const r = await fetch(`${s.base}/api/token/new`, { method: 'POST', headers: { cookie: oldCookie, 'Sec-Fetch-Site': 'same-origin' } });
  assert.equal(r.status, 204);
  assert.notEqual(tok.value, old);
  assert.equal(readFileSync(tok.path, 'utf8').trim(), tok.value, 'stored');
  assert.equal(statSync(tok.path).mode & 0o777, 0o600);
  const set = r.headers.get('set-cookie')!;
  assert.ok(set.startsWith(`${tok.cookie}=${tok.value};`), 'the new cookie for this browser');
  assert.equal((await fetch(`${s.base}/api/sessions`, { headers: { cookie: oldCookie } })).status, 401, 'another browser is signed out');
  assert.equal((await fetch(`${s.base}/api/sessions`, { headers: { 'X-POV-Token': old } })).status, 401);
  assert.equal((await fetch(`${s.base}/api/sessions`, { headers: { cookie: set.split(';')[0]! } })).status, 200);
  { const r = await fetch(`${s.base}/?token=${old}`, { redirect: 'manual' }); assert.deepEqual([r.status, r.headers.get('location'), r.headers.get('set-cookie')], [302, '/?signin=refused', null], 'the old link'); }
  assert.equal(openToken(join(s.cfg.configDir)).value, tok.value, 'the next start keeps the new one');
});

test('a new token ends every open follow stream with "signed-out"', async (t) => {
  const { createApp } = await import('../src/server/app.ts');
  const tok = openToken(join(tmp(), 'cfg'));
  const left: string[] = [];
  // the real hub says hello at once (that first write sends the stream's headers)
  const hub = { join: (_e: unknown, v: { send: (e: string, d: unknown) => void }) => { v.send('hello', {}); return { fid: 'f1' }; }, leave: (_f: string, r: string) => left.push(r) } as never;
  const discovery = { resolve: () => ({ id: 'x' }) } as never;
  let renewed = 0;
  const server = createApp({ hub, discovery, store: null, narrator: () => null, token: tok, onNewToken: () => renewed++ });
  await new Promise<void>((ok) => server.listen(0, '127.0.0.1', ok));
  t.after(() => { server.closeAllConnections(); server.close(); });
  const base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  const stream = await fetch(`${base}/api/follow?id=0123456789abcdef`, { headers: { 'X-POV-Token': tok.value } });
  assert.equal(stream.status, 200);
  const body = stream.text();
  assert.equal((await fetch(`${base}/api/token/new`, { method: 'POST', headers: { 'X-POV-Token': tok.value } })).status, 204);
  assert.match(await body, /event: stopped\ndata: \{"reason":"signed-out"\}/);
  assert.equal(renewed, 1);
  await until(() => left.length > 0, 2000);
  assert.deepEqual(left, ['closed']);
});
