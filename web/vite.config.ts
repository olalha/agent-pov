// The page's dev server and build. Vite serves web/ and proxies /api to the agent-pov server.
// Ports come from the environment or a git-ignored .env.local next to this file:
//   WEB_PORT  this dev server (default 4311)     API_PORT  the agent-pov server (default 4310)
import { defineConfig, loadEnv, type Plugin } from 'vite';
import { fileURLToPath } from 'node:url';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { dirname, relative, resolve, sep } from 'node:path';

/**
 * The sounds stay out of the build: an audio import becomes /media/<path under assets/audio>?v=<content hash>,
 * served by the agent-pov server from web/assets/audio (src/server/static.ts). A build copies none of them (a
 * code change never rewrites ~100 MB of audio), and a changed file still gets a new address.
 */
function mediaOutside(audioDir: string): Plugin {
  return {
    name: 'agent-pov-media', apply: 'build', enforce: 'pre',
    resolveId(id, importer) {
      if (!/\.(mp3|ogg|wav|m4a)\?url$/.test(id) || !importer) return null;
      const file = resolve(dirname(importer), id.replace(/\?url$/, ''));
      return file.startsWith(audioDir + sep) ? `\0media:${file}` : null;
    },
    load(id) {
      if (!id.startsWith('\0media:')) return null;
      const file = id.slice('\0media:'.length), v = createHash('sha256').update(readFileSync(file)).digest('hex').slice(0, 10);
      return `export default ${JSON.stringify(`/media/${relative(audioDir, file).split(sep).join('/')}?v=${v}`)};`;
    },
  };
}

export default defineConfig(({ mode }) => {
  const here = fileURLToPath(new URL('.', import.meta.url));
  const env = { ...loadEnv(mode, here, ''), ...process.env };
  const port = Number(env.WEB_PORT || 4311), api = `http://127.0.0.1:${Number(env.API_PORT || 4310)}`;
  const server = { host: '127.0.0.1', port, strictPort: true, proxy: { '/api': api } };
  return {
    plugins: [mediaOutside(resolve(here, 'assets', 'audio'))],
    server,
    preview: server,
    build: { target: 'es2022' },
  };
});
