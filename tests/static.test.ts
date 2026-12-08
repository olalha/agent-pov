// The built page as static files: its code, text and TrueType fonts go out compressed when the browser takes it
// (brotli, else gzip; a copy run at home has no CDN in front), packed once and kept while the file is unchanged;
// small files, sounds and pictures go as they are. Raw bytes are read with node:http (fetch would undo the compression).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { brotliDecompressSync, gunzipSync } from 'node:zlib';
import { serveStatic, pickEncoding } from '../src/server/static.ts';
import { tmp } from './helpers.ts';

type Raw = { status: number; headers: http.IncomingHttpHeaders; body: Buffer };
const get = (base: string, path: string, headers: Record<string, string> = {}, method = 'GET') => new Promise<Raw>((ok, no) => {
  const r = http.request(base + path, { method, headers }, (res) => { const parts: Buffer[] = []; res.on('data', (c: Buffer) => parts.push(c)); res.on('end', () => ok({ status: res.statusCode!, headers: res.headers, body: Buffer.concat(parts) })); });
  r.on('error', no); r.end();
});

test('pickEncoding: brotli first, then gzip; q=0 refuses one; nothing asked, nothing packed', () => {
  assert.equal(pickEncoding('gzip, deflate, br'), 'br');
  assert.equal(pickEncoding('gzip, deflate'), 'gzip');
  assert.equal(pickEncoding('br;q=0, gzip'), 'gzip');
  assert.equal(pickEncoding('*'), 'br');
  assert.equal(pickEncoding('identity'), null);
  assert.equal(pickEncoding(undefined), null);
});

test('static files: the code, text and fonts compressed by what the browser takes (Vary says so), the same bytes once unpacked; small files, sounds and pictures as they are', async (t) => {
  const web = join(tmp(), 'web'), assets = join(web, 'assets');
  mkdirSync(assets, { recursive: true });
  const js = `export const lines = ${JSON.stringify(Array.from({ length: 400 }, (_, i) => `line ${i}: the dev looks at the screen`))};\n`;
  writeFileSync(join(web, 'index.html'), `<!doctype html><title>agent-pov</title>${'<!-- room -->'.repeat(200)}`);
  writeFileSync(join(assets, 'app-1a2b.js'), js);
  writeFileSync(join(assets, 'tiny.css'), 'body{margin:0}');
  writeFileSync(join(assets, 'knock.mp3'), Buffer.alloc(4000, 7));
  const font = Buffer.alloc(30000, 7);
  writeFileSync(join(assets, 'f.ttf'), font);
  writeFileSync(join(assets, 'p.png'), Buffer.alloc(4000, 9));
  const server = http.createServer((req, res) => serveStatic(web, req, res, new URL(req.url!, 'http://x'), null));
  await new Promise<void>(r => server.listen(0, '127.0.0.1', r)); t.after(() => server.close());
  const base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;

  const br = await get(base, '/assets/app-1a2b.js', { 'Accept-Encoding': 'gzip, deflate, br' });
  assert.equal(br.status, 200); assert.equal(br.headers['content-encoding'], 'br'); assert.equal(br.headers.vary, 'Accept-Encoding');
  assert.equal(Number(br.headers['content-length']), br.body.length);
  assert.ok(br.body.length < js.length / 4, `packed small: ${br.body.length} of ${js.length}`);
  assert.equal(brotliDecompressSync(br.body).toString(), js);
  assert.match(String(br.headers['cache-control']), /immutable/);
  const again = await get(base, '/assets/app-1a2b.js', { 'Accept-Encoding': 'br' });
  assert.deepEqual(again.body, br.body, 'packed once, served again');

  const gz = await get(base, '/assets/app-1a2b.js', { 'Accept-Encoding': 'gzip' });
  assert.equal(gz.headers['content-encoding'], 'gzip'); assert.equal(gunzipSync(gz.body).toString(), js);
  const plain = await get(base, '/assets/app-1a2b.js');
  assert.equal(plain.headers['content-encoding'], undefined); assert.equal(plain.body.toString(), js); assert.equal(plain.headers.vary, 'Accept-Encoding');
  const head = await get(base, '/assets/app-1a2b.js', { 'Accept-Encoding': 'br' }, 'HEAD');
  assert.equal(head.headers['content-encoding'], 'br'); assert.equal(Number(head.headers['content-length']), br.body.length); assert.equal(head.body.length, 0);

  const page = await get(base, '/live/some-session', { 'Accept-Encoding': 'br' });
  assert.equal(page.headers['content-encoding'], 'br', 'the page itself, by a client route'); assert.match(brotliDecompressSync(page.body).toString(), /^<!doctype html>/);
  assert.equal(page.headers['cache-control'], 'no-cache');
  const tiny = await get(base, '/assets/tiny.css', { 'Accept-Encoding': 'br' });
  assert.equal(tiny.headers['content-encoding'], undefined, 'too small to gain'); assert.equal(tiny.body.toString(), 'body{margin:0}');
  const mp3 = await get(base, '/assets/knock.mp3', { 'Accept-Encoding': 'br' });
  assert.equal(mp3.headers['content-encoding'], undefined, 'a sound is compressed already'); assert.equal(mp3.body.length, 4000); assert.equal(mp3.headers.vary, undefined);
  const ttf = await get(base, '/assets/f.ttf', { 'Accept-Encoding': 'gzip' });
  assert.equal(ttf.headers['content-encoding'], 'gzip', 'a TrueType font packs well'); assert.deepEqual(gunzipSync(ttf.body), font);
  const png = await get(base, '/assets/p.png', { 'Accept-Encoding': 'br' });
  assert.equal(png.headers['content-encoding'], undefined, 'a picture is compressed already'); assert.equal(png.body.length, 4000);
});
