// agent-pov's server: node src/server/main.ts (Node 24 runs the TypeScript directly).
// Binds 127.0.0.1 by default (--host for another address); --new-token makes a new access token. Options come from the environment
// (src/server/config.ts), the user's settings from <config>/settings.json (src/server/settings.ts).
import { spawn } from 'node:child_process';
import { mkdirSync, accessSync, constants } from 'node:fs';
import { configFromEnv, bindFrom, accessUrl, isLoopback } from './config.ts';
import { createPovServer } from './server.ts';
import { ALLOW_NOTE } from './settings.ts';

// the time as the clock on the wall shows it (this machine's time zone)
const log = (...a: unknown[]) => console.error(new Date().toLocaleTimeString('en-GB', { hour12: false }), ...a);
if (process.argv.includes('--help') || process.argv.includes('-h')) {
  console.log(`agent-pov: watch a coding agent work, from the chair.

  npm start -- [options]      (from a checkout; agent-pov [options] once linked)

  --no-open        don't open the browser (the link is printed either way)
  --host <addr>    listen on another address (default 127.0.0.1: this machine only)
  --new-token      make a new access token (every browser signs in again)
  --behind-proxy   you put your own login in front (a wide --host is then expected)

  PORT, POV_DATA, POV_CONFIG_DIR, CLAUDE_PROJECTS, CODEX_SESSIONS, OPENCODE_DATA and the keys
  (the *_API_KEY variables, docs/keys.md) can be set in the environment; docs/configuration.md lists
  every option. Everything else is in the app's Settings.`);
  process.exit(0);
}
/** Open the link in this machine's browser (the agent-pov launcher, bin/agent-pov.js): only on a loopback address, only where there is a desktop. */
function openBrowser(url: string, host: string): void {
  const local = isLoopback(host);
  const desktop = process.platform !== 'linux' || !!(process.env.DISPLAY || process.env.WAYLAND_DISPLAY);
  if (!local || !desktop) return;
  const [cmd, args] = process.platform === 'darwin' ? ['open', [url]] : process.platform === 'win32' ? ['cmd', ['/c', 'start', '""', url]] : ['xdg-open', [url]];
  try { const p = spawn(cmd, args as string[], { detached: true, stdio: 'ignore' }); p.on('error', () => log('Could not open a browser: open the link below.')); p.unref(); } catch { /* the printed link is enough */ }
}
const cfg = configFromEnv();
const bind = bindFrom(cfg.host, process.argv.slice(2));
if (bind.error) { log(bind.error); process.exit(2); }
cfg.host = bind.host;
if (process.argv.includes('--behind-proxy')) cfg.behindProxy = true;
// a wide bind inside a container or behind a proxy that has its own login is expected: say so calmly
if (bind.warning) log(cfg.behindProxy ? `Listening on ${cfg.host}, behind your proxy (POV_BEHIND_PROXY): the way in is the proxy in front, with its own login.`
  : cfg.inContainer ? `Listening on ${cfg.host} inside the container; compose.yml publishes the port on 127.0.0.1 only (this machine). Publish it wider only behind your own login.`
  : bind.warning);
for (const e of cfg.envErrors) log(`${e} (ignored)`);
// the two folders it writes (the access token and keys; saved sessions): say what to do instead of crashing
for (const [what, dir] of [['config (the access token, keys, settings)', cfg.configDir], ['data (saved sessions)', cfg.dataDir]] as const) {
  try { mkdirSync(dir, { recursive: true }); accessSync(dir, constants.W_OK); }
  catch {
    log(`agent-pov can't write to its ${what} folder: ${dir}`);
    log(process.env.POV_CONFIG_DIR === '/config' ? 'With Docker: create the folders first and run as yourself: mkdir -p data/config data/data, then POV_UID=$(id -u) POV_GID=$(id -g) docker compose up' : 'Make it writable for this user, or point POV_CONFIG_DIR / POV_DATA somewhere that is.');
    process.exit(1);
  }
}

// the link carries the access token: it goes to this terminal only (stdout), never to a log file of ours
const where = { host: cfg.host, port: 0 };
const printLink = () => console.log(`Open ${accessUrl(where.host, where.port, pov.token.value)}`);
const pov = createPovServer(cfg, { log, onNewToken: () => printLink() });
// --new-token: a new access token before anyone connects; every browser signs in again with the new link
if (process.argv.includes('--new-token')) { pov.token.renew(); log('a new access token was made: every browser signs in again with the link below'); }
const inForce = pov.settings.get();
if (inForce.allow.length) log(ALLOW_NOTE);
const harnesses = Object.entries(pov.discovery.harnesses()).filter(([, h]) => h.available).map(([k]) => k);
if (!harnesses.length) log('No session folders found: start Claude Code, Codex or OpenCode once, or point CLAUDE_PROJECTS / CODEX_SESSIONS / OPENCODE_DATA at their folders.');
// one broken follow must never take the server (and every other viewer) down
process.on('uncaughtException', (e) => log('uncaught:', e.stack || e.message));
process.on('unhandledRejection', (e) => log('unhandled:', (e as Error)?.message || e));
for (const sig of ['SIGINT', 'SIGTERM'] as const) process.on(sig, () => { log('stopping'); void pov.close().then(() => process.exit(0)); });

const { host, port } = await pov.listen();
Object.assign(where, { host, port });
const n = pov.keys.list().filter(k => k.set).map(k => k.name.replace(/_API_KEY$/, '').toLowerCase());
log(`agent-pov on ${host}:${port} · keys: ${n.length ? n.join(', ') : 'none (prepared lines only, no narrator)'} · sessions from ${harnesses.length ? harnesses.join(', ') : 'no harness yet'}${inForce.hiddenFolders.length ? ` · ${inForce.hiddenFolders.length} hidden folder(s)` : ''}`);
printLink();
if (process.env.POV_OPEN === '1') openBrowser(accessUrl(host, port, pov.token.value), host);
