// The built web client, served as static files when there is one (web/dist, or POV_WEB). Static files
// need no token: the page asks for the data, and every /api call does. A path without an
// extension that isn't a file is the page itself (index.html), so the client's own routes work.
import type http from 'node:http';
import { statSync, createReadStream, readFile } from 'node:fs';
import { join, resolve, sep, extname } from 'node:path';
import { brotliCompress, gzip, constants } from 'node:zlib';
import { promisify } from 'node:util';

const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png',
  '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.ico': 'image/x-icon', '.gif': 'image/gif',
  '.mp3': 'audio/mpeg', '.ogg': 'audio/ogg', '.wav': 'audio/wav', '.mp4': 'video/mp4', '.webm': 'video/webm',
  '.woff2': 'font/woff2', '.woff': 'font/woff', '.ttf': 'font/ttf', '.txt': 'text/plain; charset=utf-8', '.glb': 'model/gltf-binary',
  '.wasm': 'application/wasm',
};

const NO_CLIENT = `agent-pov's server is running. The web client isn't built here yet: run it with Vite (see docs/develop.md), or build it and point POV_WEB at the folder.\n`;

const isFile = (p: string) => { try { return statSync(p).isFile(); } catch { return false; } };

// ---------------------------------------------------------------- compression
// The page's code and text go out compressed when the browser takes it (brotli, else gzip): a copy run at home
// over a LAN or a tunnel has no CDN in front to do it. Each file is packed once (off the main thread) and kept
// while it is unchanged; sounds and pictures are compressed already and go as they are.
const PACKABLE = /^(?:text\/|application\/(?:json|javascript|wasm)|image\/svg\+xml|font\/ttf)/; // text, and the bundled TrueType fonts
const MIN_PACK = 1024;
export type Encoding = 'br' | 'gzip';
/** The best encoding the request's Accept-Encoding allows (q=0 refuses one), or null. */
export function pickEncoding(accept: string | string[] | undefined): Encoding | null {
  const q = new Map<string, number>();
  for (const part of String(accept || '').toLowerCase().split(',')) {
    const [name, ...params] = part.trim().split(';').map(x => x.trim());
    if (!name) continue;
    const qp = params.find(p => p.startsWith('q='));
    q.set(name, qp ? Number(qp.slice(2)) || 0 : 1);
  }
  const ok = (e: string) => (q.get(e) ?? q.get('*') ?? 0) > 0;
  return ok('br') ? 'br' : ok('gzip') ? 'gzip' : null;
}
const brotli = promisify(brotliCompress), gz = promisify(gzip), read = promisify(readFile);
const packed = new Map<string, { mtime: number; size: number; body: Buffer }>();
async function pack(path: string, enc: Encoding, st: { mtimeMs: number; size: number }): Promise<Buffer> {
  const k = `${enc}:${path}`, hit = packed.get(k);
  if (hit && hit.mtime === st.mtimeMs && hit.size === st.size) return hit.body;
  const raw = await read(path);
  const body = enc === 'br' ? await brotli(raw, { params: { [constants.BROTLI_PARAM_QUALITY]: 6, [constants.BROTLI_PARAM_SIZE_HINT]: raw.length } }) : await gz(raw, { level: 6 });
  if (packed.size >= 400) packed.clear(); // a build's worth; an old build's files drop out
  packed.set(k, { mtime: st.mtimeMs, size: st.size, body });
  return body;
}

/**
 * The sounds, served apart from the built page (/media/<path>?v=<content hash>): a build no longer copies them,
 * so a code change leaves them alone (and a container's layer of them stays cached). They live in
 * web/assets/audio next to the built page (web/dist), or where POV_MEDIA says.
 */
export function mediaRoot(webRoot: string | null, env: NodeJS.ProcessEnv = process.env): string | null {
  const r = env.POV_MEDIA || (webRoot ? join(resolve(webRoot), '..', 'assets', 'audio') : null);
  try { return r && statSync(r).isDirectory() ? r : null; } catch { return null; }
}
function serveMedia(media: string | null, req: http.IncomingMessage, res: http.ServerResponse, url: URL): void {
  let rel: string;
  try { rel = decodeURIComponent(url.pathname.slice('/media'.length)); } catch { res.writeHead(400); res.end(); return; }
  const base = media ? resolve(media) : null, file = base ? resolve(base, '.' + rel) : null;
  if (!base || !file || !file.startsWith(base + sep) || rel.split('/').some(x => x.startsWith('.')) || !isFile(file)) { res.writeHead(404); res.end(); return; }
  const type = TYPES[extname(file).toLowerCase()] || 'application/octet-stream';
  // a versioned address (?v=, the file's content hash) never changes under it
  res.writeHead(200, { 'Content-Type': type, 'Content-Length': statSync(file).size, 'X-Content-Type-Options': 'nosniff', 'Cache-Control': url.searchParams.has('v') ? 'public, max-age=31536000, immutable' : 'public, max-age=300', 'Accept-Ranges': 'none' });
  if (req.method === 'HEAD') { res.end(); return; }
  createReadStream(file).pipe(res);
}

/** Serves GET/HEAD for a non-/api path from root (or a short note when there is no client). */
export function serveStatic(root: string | null, req: http.IncomingMessage, res: http.ServerResponse, url: URL, media: string | null = mediaRoot(root)): void {
  if (req.method !== 'GET' && req.method !== 'HEAD') { res.writeHead(405, { Allow: 'GET, HEAD' }); res.end(); return; }
  if (url.pathname.startsWith('/media/')) return serveMedia(media, req, res, url);
  if (!root || !isFile(join(root, 'index.html'))) {
    if (url.pathname !== '/') { res.writeHead(404); res.end(); return; }
    res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' }); res.end(req.method === 'HEAD' ? undefined : NO_CLIENT); return;
  }
  let rel: string;
  try { rel = decodeURIComponent(url.pathname); } catch { res.writeHead(400); res.end(); return; }
  const base = resolve(root);
  const file = resolve(base, '.' + rel);
  // inside the client folder only, and never a dotfile
  if ((file !== base && !file.startsWith(base + sep)) || rel.split('/').some(s => s.startsWith('.') && s !== '')) { res.writeHead(404); res.end(); return; }
  let path = isFile(file) ? file : null;
  if (!path && !extname(rel)) path = join(base, 'index.html');
  if (!path) { res.writeHead(404); res.end(); return; }
  const type = TYPES[extname(path).toLowerCase()] || 'application/octet-stream';
  const html = type.startsWith('text/html'), st = statSync(path), packable = PACKABLE.test(type) && st.size >= MIN_PACK;
  const head = {
    'Content-Type': type, 'X-Content-Type-Options': 'nosniff',
    // the page is small and changes with every build; hashed assets can stay cached
    'Cache-Control': html ? 'no-cache' : /\/assets\//.test(rel) ? 'public, max-age=31536000, immutable' : 'public, max-age=300',
    ...(html ? { 'Referrer-Policy': 'no-referrer' } : {}),
    ...(packable ? { Vary: 'Accept-Encoding' } : {}),
  };
  const enc = packable ? pickEncoding(req.headers['accept-encoding']) : null;
  if (enc) {
    void pack(path, enc, st).then((body) => {
      res.writeHead(200, { ...head, 'Content-Encoding': enc, 'Content-Length': body.length });
      res.end(req.method === 'HEAD' ? undefined : body);
    }, () => { if (!res.headersSent) { res.writeHead(500); res.end(); } });
    return;
  }
  res.writeHead(200, { ...head, 'Content-Length': st.size });
  if (req.method === 'HEAD') { res.end(); return; }
  createReadStream(path).pipe(res);
}
