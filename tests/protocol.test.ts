// The episode protocol (its reference is the header of src/shared/timeline-check.ts): the frozen demos, a compiled
// timeline and the checker itself.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { checkTimeline, SESSION_RESIDUE, TIMELINE_PROTOCOL } from '../src/shared/timeline-check.ts';
import { compile } from '../src/director/compile.ts';
import { chunk } from '../src/director/chunk.ts';

const dir = new URL('../web/assets/demo/', import.meta.url);

test('the demos are replays in the episode protocol: versioned, one per personality, voice-independent, nothing of the session', () => {
  const files = readdirSync(dir).filter(f => f.endsWith('.json'));
  assert.ok(files.length >= 2, `demos: ${files.join(', ')}`);
  for (const f of files) {
    const tl = JSON.parse(readFileSync(new URL(f, dir), 'utf8'));
    assert.deepEqual(checkTimeline(tl, { frozen: true }), [], f);
    assert.equal(tl.meta.voice, 'any', `${f}: voice-independent`);
    assert.equal(tl.meta.replay, true, `${f}: a replay, as a saved view is`);
  }
});

test('a compiled timeline follows the protocol; what it shows is cleaned of harness markup, ids and temp paths', () => {
  let n = 0; const ev = (t: number, o: object) => ({ t, n: n++, key: `k${n}`, ...o }) as never;
  const events = [
    ev(0, { kind: 'user_msg', text: 'fix the layout' }),
    ev(2, { kind: 'subagent_start', id: 'c1', title: 'check phones', excerpt: 'check phones' }),
    ev(30, { kind: 'subagent_end', id: 'c1', status: 'completed', excerpt: '<task id="ses_de5c45411ffeeLkaX9qzEHoteD" state="completed"> <task_result> Ran /tmp/opencode/check.mjs: all 8 phones pass' }),
  ];
  const script = { chunks: [{ i: 0, beats: [{ at: 0, screen: [{ tool: 'chat.boss', ev: 0 }] }] }, { i: 1, beats: [] }, { i: 2, beats: [] }] };
  const tl = compile({ events }, script as never, {});
  Object.assign(tl.meta, { protocol: TIMELINE_PROTOCOL });
  assert.deepEqual(checkTimeline(tl, { frozen: true }), []);
  const report = tl.cues.find(c => c.type === 'colleague.report') as { text?: string } | undefined;
  assert.ok(report && /all 8 phones pass/.test(String(report.text)) && !SESSION_RESIDUE.test(String(report.text)), String(report?.text));
});

test('what the laptop shows loses ids by their shape only: names in code stay, a project under /srv is a project', () => {
  let n = 0; const ev = (t: number, o: object) => ({ t, n: n++, key: `k${n}`, ...o }) as never;
  const events = [
    ev(0, { kind: 'user_msg', text: 'start the server' }),
    ev(1, { kind: 'subagent_start', id: 'c1', title: 'check', summary: 'Check def run_server(): task_runner and msg_buffer (toolu_01AbCdEf234567)' }),
    ev(5, { kind: 'tool_call', id: 't1', toolKind: 'execute', title: 'python3 /srv/app/server.py', command: 'python3 /srv/app/server.py --log /tmp/scratch/run.log' }),
    ev(6, { kind: 'tool_result', id: 't1', ok: true, excerpt: 'serving' }),
  ];
  const script = { chunks: chunk(events).map(c => ({ i: c.i, beats: [{ at: 0, screen: c.events.filter(e => e.kind !== 'tool_result').map(e => ({ tool: e.kind === 'user_msg' ? 'chat.boss' : e.kind === 'subagent_start' ? 'colleague.task' : 'show', ev: e.n })) }] })) };
  const tl = compile({ events }, script as never, {});
  const task = String((tl.cues.find(c => c.type === 'colleague.task') as { text?: string } | undefined)?.text);
  assert.equal(task, 'Check def run_server(): task_runner and msg_buffer ()', 'names in code stay, the tool-use id goes');
  const shot = JSON.stringify(tl.cues.find(c => c.type === 'shot'));
  assert.ok(shot.includes('/srv/app/server.py') && !shot.includes('/tmp/scratch') && shot.includes('…'), `a project under /srv stays, a temp path goes: ${shot}`);
  assert.ok(!SESSION_RESIDUE.test('/srv/app/server.py def run_server(): task_runner msg_buffer'));
  assert.ok(SESSION_RESIDUE.test('toolu_01AbCdEf234567'));
});

test('each subagent is a colleague of its own, named in the order they join; a report without an id goes to the latest one still out', () => {
  let n = 0; const ev = (t: number, o: object) => ({ t, n: n++, key: `k${n}`, ...o }) as never;
  const events = [
    ev(0, { kind: 'user_msg', text: 'fix the layout' }),
    ev(2, { kind: 'subagent_start', id: 'a', title: 'check phones', excerpt: 'check phones' }),
    ev(4, { kind: 'subagent_start', id: 'b', title: 'read the docs', excerpt: 'read the docs' }),
    ev(30, { kind: 'subagent_end', id: 'a', status: 'completed', excerpt: 'all 8 phones pass' }),
    ev(40, { kind: 'subagent_end', id: null, status: 'completed', excerpt: 'the docs say flexbox' }),
  ];
  const script = { chunks: events.map((_, i) => ({ i, beats: i ? [] : [{ at: 0, screen: [{ tool: 'chat.boss', ev: 0 }] }] })) };
  const tl = compile({ events }, script as never, {});
  const who = tl.cues.filter(c => /^colleague\./.test(c.type)).map(c => `${c.type.split('.')[1]}:${(c as { to?: string; from?: string }).to || (c as { from?: string }).from}`);
  assert.deepEqual(who, ['task:Sam', 'task:Robin', 'report:Sam', 'report:Robin']);
});

test('the checker catches a broken timeline and harness residue', () => {
  const ok = { meta: { protocol: 1, duration: 5, voice: 'any' }, lines: [{ id: 'l0', text: 'Hm…', dur: 1, phrase: 'a1-01' }], cues: [{ t: 1, type: 'say', line: 'l0' }, { t: 5, type: 'end' }] };
  assert.deepEqual(checkTimeline(ok, { frozen: true }), []);
  assert.ok(checkTimeline({ ...ok, cues: [{ t: 1, type: 'say', line: 'nope' }, { t: 5, type: 'end' }] }).some(e => /names no line/.test(e)));
  assert.ok(checkTimeline({ ...ok, lines: [{ id: 'l0', text: 'Hm…', dur: 1, phrase: 'a1-01', audio: 'x.mp3' }] }).some(e => /no recordings/.test(e)));
  assert.ok(checkTimeline({ ...ok, cues: [{ t: 1, type: 'colleague.report', text: 'call_a32019777421xyz done' }, { t: 1, type: 'say', line: 'l0' }, { t: 5, type: 'end' }] }, { frozen: true }).some(e => /residue/.test(e)));
});
