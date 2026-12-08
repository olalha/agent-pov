// Shared test helpers (node:test, no deps). Fixtures are short recorded sessions of made-up tasks, scrubbed.
import { readFileSync, mkdtempSync, appendFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { tmpdir } from 'node:os';
import http from 'node:http';
import type { ServerEvents } from '../src/types/protocol.ts';
import { parseRows, type Row } from '../src/readers/text.ts';
import type { Event } from '../src/types/events.ts';
import type { Narrator, LlmRequest } from '../src/types/providers.ts';

export const FIX = fileURLToPath(new URL('./fixtures/', import.meta.url));
export const fixtureText = (name: string): string => readFileSync(join(FIX, name), 'utf8');
export const fixtureRows = (name: string): Row[] => parseRows(fixtureText(name));
export const fixtureJSON = (name: string): Row => JSON.parse(fixtureText(name));
export const tmp = (prefix = 'pov-test-'): string => mkdtempSync(join(tmpdir(), prefix));
export const id = (s: string): string => s; // the identity redactor
export const kinds = (events: Event[]): string[] => events.map(e => e.kind);

/** A narrator that answers from a function and records every request (no network). */
export function fakeNarrator(answer: (req: LlmRequest) => string | Promise<string>, { delayMs = 0, cost = 0.0001 } = {}): Narrator & { calls: Array<LlmRequest & { at: number }> } {
  const calls: Array<LlmRequest & { at: number }> = [];
  return {
    provider: 'openrouter', model: 'test/model', calls,
    async call(req) {
      if (req.allowed && !req.allowed()) throw Object.assign(new Error('not allowed'), { status: 0, stopped: true });
      calls.push({ ...req, at: Date.now() });
      if (delayMs) await new Promise(r => setTimeout(r, delayMs));
      return { text: await answer(req), ms: delayMs, model: req.model || 'test/model', usage: { cost, costSource: 'provider' } };
    },
  };
}

/** A plain pause: a stub's delay, or rows written at a pace as a live session writes them. Never a wait for a result. */
export const sleep = (ms: number) => new Promise<void>(ok => setTimeout(ok, ms));
/** Wait until `ok()` holds (it may be async), checking every 30 ms, for at most `ms`; true if it came, false at the deadline. */
export async function until(ok: () => boolean | Promise<boolean>, ms: number): Promise<boolean> {
  const end = Date.now() + ms;
  while (!(await ok())) { if (Date.now() >= end) return false; await sleep(30); }
  return true;
}
/** A fixed window for a check that something does NOT happen. What must happen is waited for with until(). */
export const quiet = (ms: number): Promise<void> => sleep(ms);

/**
 * A recorded Claude Code session written into a session file as if it were happening now: each line
 * gets the current time and ids made unique per cycle, so the same recording can play several times.
 */
export function feeder(file: string, lines = fixtureText('claude-midturn.jsonl').split('\n').filter(Boolean)) {
  let i = 0, cycle = 0;
  const next = (): string => {
    const raw = lines[i]!;
    i++; if (i >= lines.length) { i = 0; cycle++; }
    const c = `c${cycle}`;
    return raw
      .replace(/("(?:uuid|parentUuid)":")([^"]+)/g, (_m, a: string, b: string) => `${a}${b}-${c}`)
      .replace(/(toolu_[A-Za-z0-9]+)/g, (m) => `${m}${c}`)
      .replace(/"timestamp":"[^"]+"/g, `"timestamp":"${new Date().toISOString()}"`);
  };
  return {
    /** Append n lines now. */
    push(n = 1) { for (let k = 0; k < n; k++) appendFileSync(file, next() + '\n'); },
    get position() { return { i, cycle }; },
  };
}

/** A server for API tests: temp config and data dirs, no harness folders unless given, port 0. */
export async function startServer(root: string, extraEnv: Record<string, string> = {}, opts: { env?: NodeJS.ProcessEnv; hub?: Record<string, unknown>; backoffMs?: number; keyTestGapMs?: number } = {}) {
  const { createPovServer } = await import('../src/server/server.ts');
  const { configFromEnv } = await import('../src/server/config.ts');
  const cfg = configFromEnv({ PORT: '0', POV_CONFIG_DIR: join(root, 'cfg'), POV_DATA: join(root, 'data'), CLAUDE_PROJECTS: 'off', CODEX_SESSIONS: 'off', OPENCODE_DATA: 'off', POV_WEB: 'off', ...extraEnv });
  const pov = createPovServer(cfg, { env: { POV_MIN_VIEWING_S: '0', ...(opts.env ?? {}) }, hub: opts.hub, backoffMs: opts.backoffMs ?? 5, keyTestGapMs: opts.keyTestGapMs });
  const { port } = await pov.listen();
  const base = `http://127.0.0.1:${port}`;
  const headers = { 'X-POV-Token': pov.token.value };
  /** fetch with the token header (JSON bodies get their content type). */
  const api = (path: string, init: { method?: string; body?: unknown; headers?: Record<string, string> } = {}) =>
    fetch(base + path, { method: init.method, headers: { ...headers, ...(init.body !== undefined ? { 'Content-Type': 'application/json' } : {}), ...init.headers }, body: init.body !== undefined ? JSON.stringify(init.body) : undefined });
  return { pov, cfg, port, base, headers, api, close: () => pov.close() };
}

/**
 * A page's heartbeat for a follow: one beat at a time, every `ms`. `stop()` ends it and waits for a beat in
 * flight, so nothing of it runs once the test is over; a beat that meets a server already closing is ignored
 * (a fire-and-forget beat there rejects after the test ended: an unhandled rejection that fails the file).
 */
export function heartbeat(api: (path: string, init?: { method?: string }) => Promise<Response>, fid: string, ms = 200) {
  let stopped = false, last: Promise<unknown> = Promise.resolve();
  const beat = () => api(`/api/beat?fid=${fid}&state=visible`, { method: 'POST' }).then(r => r.arrayBuffer()).catch(() => {});
  const timer = setInterval(() => { if (!stopped) last = last.then(() => (stopped ? null : beat())); }, ms);
  return { async stop(): Promise<void> { stopped = true; clearInterval(timer); await last; } };
}

/** A Server-Sent Events viewer over plain node:http. */
export function sseViewer(url: string, headers: Record<string, string> = {}) {
  const events: Array<{ event: string; data: any; at: number }> = [];
  let req: http.ClientRequest;
  let ended = false;
  const hello = new Promise<ServerEvents['hello']>((ok, no) => {
    req = http.get(url, { headers }, (res) => {
      if (res.statusCode !== 200) { no(new Error(`follow: ${res.statusCode}`)); return; }
      res.setEncoding('utf8');
      let buf = '';
      res.on('data', (d: string) => {
        buf += d;
        let i;
        while ((i = buf.indexOf('\n\n')) >= 0) {
          const block = buf.slice(0, i); buf = buf.slice(i + 2);
          const ev = block.match(/^event: (.+)$/m)?.[1], data = block.match(/^data: (.*)$/m)?.[1];
          if (!ev || data == null) continue;
          const parsed = JSON.parse(data);
          events.push({ event: ev, data: parsed, at: Date.now() });
          if (ev === 'hello') ok(parsed);
        }
      });
      res.on('end', () => { ended = true; });
    });
    req.on('error', () => { /* closed by us */ });
  });
  return {
    events, hello,
    of: (e: string) => events.filter(x => x.event === e).map(x => x.data),
    get ended() { return ended; },
    close() { req.destroy(); },
  };
}

