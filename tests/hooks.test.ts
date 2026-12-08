// Hooks: fake hook events posted with the token make a session's state exact; the snippet
// is checked as text only (and for shell syntax, without running it). Nothing is installed anywhere.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync, utimesSync } from 'node:fs';
import { join } from 'node:path';
import { execFileSync } from 'node:child_process';
import { parseHook, hookState, HookStates, hookCommand, hookSnippet, shq, HOOK_RUNNING_MS } from '../src/server/hooks.ts';
import { configFromEnv } from '../src/server/config.ts';
import type { HookSnippet } from '../src/types/api.ts';
import type { PublicSession } from '../src/types/protocol.ts';
import { tmp, startServer, fixtureText } from './helpers.ts';

const UUID = '5e5e5e5e-aaaa-4bbb-8ccc-dddddddddddd';

test('parseHook: Claude Code\'s own input or {event, …}; anything else is refused', () => {
  assert.deepEqual(parseHook({ hook_event_name: 'Stop', session_id: UUID, cwd: '/home/dev/x', transcript_path: '/home/dev/.claude/projects/-x/a.jsonl', stop_hook_active: false }), { harness: 'claude', sessionId: UUID, event: 'Stop', cwd: '/home/dev/x', path: '/home/dev/.claude/projects/-x/a.jsonl' });
  assert.deepEqual(parseHook({ event: 'SessionStart', session_id: UUID, harness: 'codex' }), { harness: 'codex', sessionId: UUID, event: 'SessionStart' });
  assert.ok('error' in parseHook({ event: 'PreToolUse', session_id: UUID }));
  assert.ok('error' in parseHook({ event: 'Stop', session_id: '../../etc' }));
  assert.ok('error' in parseHook({ event: 'Stop', session_id: UUID, harness: 'vim' }));
  assert.ok('error' in parseHook({ event: 'Stop', session_id: UUID, cwd: 42 }));
  assert.ok('error' in parseHook([]));
  const h = new HookStates({ max: 2 });
  h.record({ harness: 'claude', sessionId: 'a', event: 'UserPromptSubmit' });
  h.record({ harness: 'claude', sessionId: 'b', event: 'Stop' });
  h.record({ harness: 'claude', sessionId: 'c', event: 'SessionEnd' });
  assert.equal(h.size, 2); assert.equal(h.get('claude', 'a'), null, 'bounded: the oldest goes');
  assert.equal(h.get('claude', 'c')!.state, 'ended');
});

test('hookState: exact until the file shows a later turn or a long silence', () => {
  const t = 10_000_000;
  const rec = (state: 'running' | 'waiting' | 'ended', at = t) => ({ state, event: 'Stop' as const, at });
  assert.equal(hookState(null, { mtime: t, raw: 'working' }, t), null);
  assert.equal(hookState(rec('running'), { mtime: t - 1000, raw: 'working' }, t + 30 * 60e3), 'running', 'a long, silent tool call stays running');
  assert.equal(hookState(rec('running'), { mtime: t + 60e3, raw: 'waiting' }, t + 61e3), null, 'a missed Stop: the file says the turn is over');
  assert.equal(hookState(rec('running'), { mtime: t + 60e3, raw: 'working' }, t + 61e3), 'running');
  assert.equal(hookState(rec('running'), { mtime: t, raw: 'working' }, t + HOOK_RUNNING_MS + 1), null, 'silent for hours: likely died');
  assert.equal(hookState(rec('waiting'), { mtime: t, raw: 'waiting' }, t + 5 * 3600e3), 'waiting', 'waiting past 45 min until SessionEnd');
  assert.equal(hookState(rec('waiting'), { mtime: t + 60e3, raw: 'working' }, t + 61e3), null, 'a missed UserPromptSubmit');
  assert.equal(hookState(rec('ended'), { mtime: t + 1000, raw: 'waiting' }, t + 2000), 'ended', 'the last rows land just after SessionEnd');
  assert.equal(hookState(rec('ended'), { mtime: t + 60e3, raw: 'working' }, t + 61e3), null, 'resumed without hooks');
});

test('API: posted hook events make the state exact: running, waiting past 45 min, ended; the file wins after a missed hook', async (t) => {
  const root = tmp();
  const dir = join(root, 'claude', '-home-dev-scratch-h');
  mkdirSync(dir, { recursive: true });
  const file = join(dir, `${UUID}.jsonl`);
  writeFileSync(file, fixtureText('claude-midturn.jsonl'));
  const old = new Date(Date.now() - 2 * 3600e3); utimesSync(file, old, old);
  const s = await startServer(root, { CLAUDE_PROJECTS: join(root, 'claude') });
  t.after(() => s.close());
  const one = async () => ((await (await s.api('/api/sessions')).json()) as { sessions: PublicSession[] }).sessions.find(x => x.id.endsWith(UUID))!;
  const post = (body: unknown, headers?: Record<string, string>) => s.api('/api/hook', { method: 'POST', body, headers });
  assert.deepEqual([(await one()).state, (await one()).exact], ['ended', false], 'two hours quiet, no hooks: ended');

  assert.equal((await fetch(`${s.base}/api/hook`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ hook_event_name: 'Stop', session_id: UUID }) })).status, 401, 'the token is needed');
  assert.equal((await post({ hook_event_name: 'UserPromptSubmit', session_id: UUID, cwd: '/home/dev/scratch/h', prompt: 'x'.repeat(500_000) })).status, 204, 'a long prompt in the input is fine (and dropped)');
  let x = await one();
  assert.deepEqual([x.state, x.reason, x.exact], ['running', 'working', true]);
  assert.equal((await post({ hook_event_name: 'Stop', session_id: UUID })).status, 204);
  x = await one();
  assert.deepEqual([x.state, x.reason, x.exact], ['waiting', 'waiting for you', true], 'waiting, though the file is two hours old');
  assert.equal((await post({ event: 'SessionEnd', session_id: UUID })).status, 204);
  assert.deepEqual([(await one()).state, (await one()).exact], ['ended', true]);
  // the server missed the Stop: the file shows the turn is over (rows written well after the prompt)
  await post({ hook_event_name: 'UserPromptSubmit', session_id: UUID });
  const later = new Date(Date.now() + 30e3); utimesSync(file, later, later);
  x = await one();
  assert.deepEqual([x.state, x.exact], ['waiting', false], 'file guessing again');
  assert.equal((await post({ hook_event_name: 'PreToolUse', session_id: UUID })).status, 400);
  assert.equal((await post({ hook_event_name: 'Stop' })).status, 400);
  assert.equal((await s.api('/api/hook')).status, 405);
  assert.equal(s.pov.hooks.size, 1);
});

test('snippet: the four Claude Code hooks for that project, a quiet curl that never blocks, the token read from its file', async (t) => {
  const s = await startServer(tmp(), { POV_HIDE: '/srv/other' });
  t.after(() => s.close());
  const get = async (q: string) => { const r = await s.api(`/api/hooks/snippet?${q}`); return { status: r.status, body: await r.json() as HookSnippet } };
  const { status, body } = await get(`cwd=${encodeURIComponent('/home/dev/scratch/app/')}`);
  assert.equal(status, 200);
  assert.equal(body.file, '/home/dev/scratch/app/.claude/settings.local.json');
  assert.equal(body.allowed, true);
  assert.deepEqual(Object.keys(body.settings!.hooks), ['SessionStart', 'UserPromptSubmit', 'Stop', 'SessionEnd', 'Notification']);
  const cmd = body.settings!.hooks.Stop![0]!.hooks[0]!;
  assert.equal(cmd.type, 'command'); assert.equal(cmd.timeout, 5);
  const c = cmd.command;
  assert.ok(c.startsWith('curl -s -o /dev/null -m 2 -X POST '), 'silent: hook output would reach the agent');
  assert.ok(c.endsWith(`'http://127.0.0.1:${s.port}/api/hook?harness=claude' || true`), 'this server, and never a failing exit');
  assert.ok(c.includes(`"X-POV-Token: $(cat ${shq(s.pov.token.path)})"`), 'the token read from its file');
  assert.ok(c.includes('--data-binary @-'), 'the hook input as it is');
  assert.ok(!JSON.stringify(body).includes(s.pov.token.value), 'no token in the snippet');
  assert.deepEqual(JSON.parse(body.text), body.settings);
  assert.match(body.note, /never writes this file/);
  // shell syntax only: `sh -n` reads the command and runs nothing
  execFileSync('sh', ['-n', '-c', c]);
  const inline = await get(`cwd=${encodeURIComponent('/srv/other')}&inline=1`);
  assert.ok(inline.body.settings!.hooks.SessionStart![0]!.hooks[0]!.command.includes(`-H 'X-POV-Token: ${s.pov.token.value}'`));
  assert.equal(inline.body.allowed, false); assert.match(inline.body.note, /hidden/);
  assert.equal((await get('cwd=relative/dir')).status, 400);
  assert.equal((await get('cwd=')).status, 400);
  assert.equal((await fetch(`${s.base}/api/hooks/snippet?cwd=/x`)).status, 401);
  // quoting holds for a config folder with a quote in its name
  const odd = hookCommand({ port: 1, tokenPath: "/home/o'brien/.config/agent-pov/token" });
  assert.ok(odd.includes(`$(cat '/home/o'\\''brien/.config/agent-pov/token')`));
  execFileSync('sh', ['-n', '-c', odd]);
});

test('hooks: Codex and OpenCode — their snippets, their events, and the state survives a restart', async (t) => {
  // Codex: the same command hooks, in .codex/hooks.json, with its permission prompt as "waiting"
  const cx = hookSnippet({ cwd: '/home/dev/app', port: 4310, tokenPath: '/c/token', allowed: true, harness: 'codex' });
  assert.equal(cx.file, '/home/dev/app/.codex/hooks.json');
  assert.deepEqual(Object.keys(cx.settings!.hooks), ['SessionStart', 'UserPromptSubmit', 'Stop', 'SessionEnd', 'PermissionRequest']);
  assert.match(cx.settings!.hooks.Stop![0]!.hooks[0]!.command, /api\/hook\?harness=codex' \|\| true$/);
  assert.match(cx.note, /\/hooks/);
  execFileSync('sh', ['-n', '-c', cx.settings!.hooks.Stop![0]!.hooks[0]!.command]);
  // OpenCode: a plugin file, no settings to merge; it parses as a module
  const oc = hookSnippet({ cwd: '/home/dev/app', port: 4310, tokenPath: '/c/token', allowed: true, harness: 'opencode' });
  assert.equal(oc.file, '/home/dev/app/.opencode/plugins/agent-pov.js'); assert.equal(oc.settings, null);
  assert.match(oc.text, /ctx\.event\.subscribe/); assert.match(oc.text, /harness=opencode/); assert.doesNotMatch(oc.text, /X-POV-Token: [A-Za-z0-9]/);
  const dir = tmp('pov-plugin-'); writeFileSync(join(dir, 'p.mjs'), oc.text);
  execFileSync(process.execPath, ['--check', join(dir, 'p.mjs')]);
  // the events: Codex by its hook input, OpenCode by the plugin's body
  const st = (b: object, h?: string) => { const r = parseHook(b, h); assert.ok(!('error' in r), JSON.stringify(r)); return r as Exclude<typeof r, { error: string }>; };
  assert.equal(st({ hook_event_name: 'PermissionRequest', session_id: 'thr_1', transcript_path: '/home/dev/.codex/sessions/r.jsonl' }, 'codex').path, '/home/dev/.codex/sessions/r.jsonl');
  assert.equal(st({ event: 'session.status', session_id: 'ses_1', status: 'busy' }, 'opencode').event, 'session.status:busy');
  assert.ok('error' in parseHook({ event: 'session.status', session_id: 'ses_1', status: 'weird' }, 'opencode'), 'an unknown status is refused');
  // saved to a file and read back by a new server run
  const file = join(dir, 'hooks.json');
  const a = new HookStates({ file });
  a.record(st({ event: 'session.status', session_id: 'ses_1', status: 'busy' }, 'opencode'));
  a.record(st({ hook_event_name: 'Stop', session_id: 'thr_9', transcript_path: '/x/rollout-9.jsonl', cwd: '/home/dev/app' }, 'codex'));
  a.flush();
  const b = new HookStates({ file });
  assert.equal(b.get('opencode', 'ses_1')!.state, 'running');
  assert.equal(b.get('codex', 'not-the-file-id', '/x/rollout-9.jsonl')!.state, 'waiting', 'Codex found by its session file');
  assert.deepEqual(b.projects().map(p => p.cwd), ['/home/dev/app']);
});

test('in a container (POV_HOST_CONFIG_DIR): the snippet and Setup name the token file on the agents\' machine, never the container\'s; a relative path is ignored', async (t) => {
  const s = await startServer(tmp(), { POV_HOST_CONFIG_DIR: '/srv/pov/data/config' });
  t.after(() => s.close());
  const snip = await (await s.api('/api/hooks/snippet?cwd=/home/dev/app')).json() as HookSnippet;
  assert.match(snip.text, /cat '\/srv\/pov\/data\/config\/token'/);
  assert.ok(!snip.text.includes(s.cfg.configDir), 'not the container\'s own path');
  const setup = await (await s.api('/api/setup')).json() as { items: Array<{ id: string; detail: string; data?: { path?: string } }> };
  const tok = setup.items.find(i => i.id === 'token')!;
  assert.equal(tok.data!.path, '/srv/pov/data/config/token'); assert.match(tok.detail, /\/srv\/pov\/data\/config\/token/);
  assert.equal(configFromEnv({ POV_HOST_CONFIG_DIR: './data/config' }).hostConfigDir, null, 'a hook runs in the project folder: only an absolute path works');
  assert.equal(configFromEnv({}).hostConfigDir, null);
});
