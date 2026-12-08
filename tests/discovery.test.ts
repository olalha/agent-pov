// Session discovery (the picker): every local session but hidden folders, three states, resolving ids and paths.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync, symlinkSync, utimesSync } from 'node:fs';
import { join } from 'node:path';
import { createDiscovery, makeFolders, claudeState, codexState, harnessProcesses, dirName } from '../src/server/discovery.ts';
import { fixtureText, fixtureRows, tmp } from './helpers.ts';

const UUID_A = '0983c51a-b9ee-4cb0-838f-91e484dc21de', UUID_B = '01a21567-59c4-7fb3-b682-cf38feb1ef45';
const SCRATCH = '/home/dev/scratch';

function tree({ procCwd = null as string | null, fresh = false } = {}) {
  const root = tmp();
  const claude = join(root, 'claude'), codex = join(root, 'codex/2026/11/26'), proc = join(root, 'proc');
  mkdirSync(join(claude, '-home-dev-scratch-a'), { recursive: true });
  mkdirSync(join(claude, '-home-dev-projects-secret'), { recursive: true });
  mkdirSync(join(claude, '-home-dev-scratchpad'), { recursive: true });
  mkdirSync(codex, { recursive: true }); mkdirSync(proc, { recursive: true });
  writeFileSync(join(claude, '-home-dev-scratch-a', `${UUID_A}.jsonl`), fixtureText('claude-midturn.jsonl'));
  writeFileSync(join(claude, '-home-dev-projects-secret', `${UUID_A.replace('0983', '1111')}.jsonl`), fixtureText('claude-midturn.jsonl'));
  writeFileSync(join(claude, '-home-dev-scratchpad', `${UUID_A.replace('0983', '2222')}.jsonl`), fixtureText('claude-midturn.jsonl'));
  // codex: the fixture's cwd is redacted (~/…); give it a real-looking one
  const rollout = fixtureText('codex-two-turns.jsonl').replace(/"cwd":"~\/projects\/weather"/, `"cwd":"${SCRATCH}/weather"`);
  writeFileSync(join(codex, `rollout-2026-11-26T01-10-24-${UUID_B}.jsonl`), rollout);
  // a colleague's own rollout (parent_thread_id): never listed on its own
  writeFileSync(join(codex, 'rollout-2026-11-26T01-10-30-01a21566-460a-7883-b9a4-48856c933573.jsonl'), JSON.stringify({ timestamp: '2026-11-26T01:10:30Z', type: 'session_meta', payload: { id: '01a21566-460a-7883-b9a4-48856c933573', parent_thread_id: UUID_B, cwd: `${SCRATCH}/weather` } }) + '\n');
  // an ask nobody answered (no agent turn): hidden from the picker; and two more runs of the same codex ask: folded
  writeFileSync(join(claude, '-home-dev-scratch-a', `${UUID_A.replace('0983', '3333')}.jsonl`), fixtureText('claude-midturn.jsonl').split('\n').slice(0, 2).join('\n') + '\n');
  for (const n of ['1', '2']) {
    const f = join(codex, `rollout-2026-11-26T01-0${n}-00-${UUID_B.replace('59c4', '59c' + n)}.jsonl`), older = new Date(Date.now() - 7200e3);
    writeFileSync(f, rollout.replaceAll(UUID_B, UUID_B.replace('59c4', '59c' + n))); utimesSync(f, older, older);
  }
  if (procCwd) { const p = join(proc, '4242'); mkdirSync(p); writeFileSync(join(p, 'cmdline'), 'node\0/usr/lib/node_modules/@openai/codex/bin/codex.js\0'); symlinkSync(procCwd, join(p, 'cwd')); }
  const age = new Date(Date.now() - (fresh ? 600e3 : 3600e3));
  for (const f of [join(claude, '-home-dev-scratch-a', `${UUID_A}.jsonl`), join(claude, '-home-dev-scratch-a', `${UUID_A.replace('0983', '3333')}.jsonl`), join(codex, `rollout-2026-11-26T01-10-24-${UUID_B}.jsonl`)]) utimesSync(f, age, age);
  return { claude: join(root, 'claude'), codex: join(root, 'codex'), proc, root };
}

test('folders (absolute or ~/…); Claude dirs on a "-" boundary; other harnesses by cwd', () => {
  const A = makeFolders([SCRATCH], '/home/dev');
  assert.ok(A.dir('-home-dev-scratch-x') && A.dir('-home-dev-scratch'));
  assert.ok(!A.dir('-home-dev-scratchpad') && !A.dir('-home-dev-projects-x'));
  assert.ok(A.cwd(`${SCRATCH}/weather`) && A.cwd(SCRATCH));
  assert.ok(!A.cwd('/home/dev/scratchpad') && !A.cwd('/home/dev/projects/x'));
  assert.equal(dirName('/home/dev/scratch/a.b'), '-home-dev-scratch-a-b');
  assert.deepEqual(makeFolders('~/scratch, relative/no, /srv/x/', '/home/dev').paths(), [SCRATCH, '/srv/x']);
  assert.deepEqual(makeFolders([]).paths(), []);
});

const ALL = [`claude:-home-dev-scratch-a/${UUID_A}`, `claude:-home-dev-projects-secret/${UUID_A.replace('0983', '1111')}`, `claude:-home-dev-scratchpad/${UUID_A.replace('0983', '2222')}`, `codex:${UUID_B}`];

test('picker: every local session (no folder to allow), hidden folders left out, an older settings file\'s allow-list still narrows', () => {
  const t = tree();
  const ids = (o: object) => createDiscovery({ claudeRoot: t.claude, codexRoot: t.codex, procRoot: t.proc, ...o }).list().sessions.map(s => s.id).sort();
  assert.deepEqual(ids({}), [...ALL].sort(), 'everything, with nothing set');
  assert.deepEqual(ids({ hide: ['/home/dev/projects'] }), ALL.filter(x => !x.includes('projects')).sort(), 'a hidden folder and everything under it');
  assert.deepEqual(ids({ hide: [SCRATCH] }), ALL.filter(x => x.includes('projects') || x.includes('scratchpad')).sort(), 'a sibling with a longer name stays');
  assert.deepEqual(ids({ only: [SCRATCH] }), [`claude:-home-dev-scratch-a/${UUID_A}`, `codex:${UUID_B}`].sort(), 'an older allow-list: only those folders');
  assert.equal(createDiscovery({ claudeRoot: t.claude, codexRoot: t.codex, procRoot: t.proc, maxScan: 1 }).list().sessions.filter(s => s.harness === 'claude').length, 1, 'only the newest files are read');
});

test('picker: colleagues hidden, titles from the first ask, redacted, made locally; old ones ended', () => {
  const t = tree();
  const d = createDiscovery({ claudeRoot: t.claude, codexRoot: t.codex, opencodeData: join(t.root, 'none'), hide: ['/home/dev/projects', '/home/dev/scratchpad'], redact: (s) => String(s).replace(/temps/g, 'T'), procRoot: t.proc });
  const { sessions, harnesses } = d.list();
  assert.deepEqual(sessions.map(s => s.id).sort(), [`claude:-home-dev-scratch-a/${UUID_A}`, `codex:${UUID_B}`].sort());
  assert.equal(sessions.find(s => s.harness === 'codex')!.repeats, 3, 'three runs of one ask: one row, ×3, the newest');
  assert.ok(d.ids().has(`claude:-home-dev-scratch-a/${UUID_A.replace('0983', '3333')}`), 'hidden, still known');
  assert.equal(harnesses.opencode.available, false);
  const c = sessions.find(s => s.harness === 'codex')!;
  assert.equal(c.project, '~/scratch/weather');
  assert.match(c.title, /^temp\.py converts/);
  for (const s of sessions) { assert.ok(!('source' in s) && !('cwd' in s), 'no private paths in the picker'); assert.equal(s.state, 'ended'); assert.equal(s.reason, null); }
  assert.ok(!JSON.stringify(sessions).includes('temps'), 'titles pass through the redactor');
});

test('waiting for you: an answered session stays listed as waiting for 45 min after its last event', () => {
  const t = tree({ fresh: true });
  const d = createDiscovery({ claudeRoot: t.claude, codexRoot: t.codex, hide: ['/home/dev/projects', '/home/dev/scratchpad'], procRoot: t.proc });
  const s = d.list().sessions.find(x => x.harness === 'claude')!;
  assert.deepEqual([s.state, s.reason], ['waiting', 'waiting for you']);
  assert.equal(d.list().sessions[0]!.state, 'waiting', 'waiting before ended');
  const later = createDiscovery({ claudeRoot: t.claude, codexRoot: t.codex, hide: ['/home/dev/projects', '/home/dev/scratchpad'], procRoot: t.proc, now: () => Date.now() + 46 * 60e3 });
  assert.equal(later.list().sessions.find(x => x.harness === 'claude')!.state, 'ended');
});

test('running: a harness process of this user in that folder marks its newest session; mid-turn rows read as running', () => {
  const t = tree({ procCwd: `${SCRATCH}/weather` });
  const procs = harnessProcesses(t.proc);
  assert.ok(procs.get(`${SCRATCH}/weather`)?.has('codex'));
  const d = createDiscovery({ claudeRoot: t.claude, codexRoot: t.codex, hide: ['/home/dev/projects', '/home/dev/scratchpad'], procRoot: t.proc });
  const { sessions } = d.list();
  assert.equal(sessions[0]!.id, `codex:${UUID_B}`, 'open sessions first');
  assert.deepEqual([sessions[0]!.state, sessions[0]!.reason], ['waiting', 'waiting for you'], 'the agent is open and its turn is over');
});

test('resolve: ids, bare UUIDs and pasted paths; never in a hidden folder', () => {
  const t = tree();
  const d = createDiscovery({ claudeRoot: t.claude, codexRoot: t.codex, hide: ['/home/dev/projects'], procRoot: t.proc, maxScan: 1 });
  assert.equal(d.resolve(UUID_A)?.id, `claude:-home-dev-scratch-a/${UUID_A}`);
  assert.equal(d.resolve(`-home-dev-scratch-a/${UUID_A}`)?.id, `claude:-home-dev-scratch-a/${UUID_A}`, 'the short id form');
  assert.equal(d.resolve(`/home/dev/.claude/projects/-home-dev-scratch-a/${UUID_A}.jsonl`)?.harness, 'claude');
  assert.equal(d.resolve(UUID_B)?.id, `codex:${UUID_B}`);
  assert.equal(d.resolve(`~/.codex/sessions/2026/11/26/rollout-2026-11-26T01-10-24-${UUID_B}.jsonl`)?.id, `codex:${UUID_B}`);
  assert.equal(d.resolve(`claude:-home-dev-projects-secret/${UUID_A.replace('0983', '1111')}`), null);
  assert.equal(d.resolve(UUID_A.replace('0983', '1111')), null, 'a bare UUID from a hidden folder is not found');
  assert.equal(d.resolve(`claude:-home-dev-scratchpad/${UUID_A.replace('0983', '2222')}`)?.harness, 'claude', 'a sibling folder is not hidden');
  assert.equal(d.resolve(UUID_A.replace('0983', '2222'))?.harness, 'claude', 'older than the scan: found by its file name');
  assert.equal(d.resolve('claude:-home-dev-scratch-a/../../x'), null);
  assert.equal(d.resolve('codex:01a21566-460a-7883-b9a4-48856c933573'), null, 'a colleague rollout');
  assert.equal(d.resolve(''), null);
  const r = d.reader(d.resolve(UUID_B)!);
  assert.ok(r.read().events.length > 5);
});

test('state from the last rows', () => {
  const rows = fixtureRows('claude-midturn.jsonl');
  assert.equal(claudeState(rows), 'waiting');
  const lastCall = rows.findLastIndex(r => r.type === 'assistant' && r.message.content.some((b: { type: string }) => b.type === 'tool_use'));
  assert.equal(claudeState(rows.slice(0, lastCall + 1)), 'working');
  const cx = fixtureRows('codex-two-turns.jsonl');
  assert.equal(codexState(cx), 'waiting');
  assert.equal(codexState(cx.slice(0, 12)), 'working');
});
