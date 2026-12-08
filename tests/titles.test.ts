// Session titles are the first thing a person typed: text blocks count, a compaction summary, an
// interruption marker or a command echo doesn't.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { claudeFirstPrompt } from '../src/readers/claude.ts';
import { readableTitle, savedTitle } from '../src/server/discovery.ts';
import { id } from './helpers.ts';

const user = (content: unknown, extra: Record<string, unknown> = {}) => ({ type: 'user', message: { content }, ...extra }) as never;

test('the first prompt: a plain string, or text blocks; never the harness\'s own words', () => {
  assert.equal(claudeFirstPrompt([user('Fix the build')]), 'Fix the build');
  assert.equal(claudeFirstPrompt([user([{ type: 'text', text: 'Rename the export command' }])]), 'Rename the export command');
  assert.equal(claudeFirstPrompt([
    user('This session is being continued from a previous conversation that ran out of context.', { isCompactSummary: true }),
    user('[Request interrupted by user]'),
    user('<command-name>/compact</command-name>'),
    user([{ type: 'tool_result', content: 'ok' }]),
    user('a note', { isMeta: true }),
    user([{ type: 'text', text: 'Add a dark mode toggle' }]),
  ]), 'Add a dark mode toggle');
  assert.equal(claudeFirstPrompt([user('This session is being continued from a previous conversation …')]), null, 'a summary is not a prompt, flagged or not');
  assert.equal(claudeFirstPrompt([]), null);
  assert.equal(claudeFirstPrompt([user('The auto-continue plugin sent a message:\nResume.')]), null, 'a plugin\'s notice is not a prompt');
});

test('nothing typed: the first message another session sent, without its envelope or sender', () => {
  const relayed = (body: string) => user(`Another Claude session sent a message:\n<cross-session-message from="bridge:x" from-name="lead">\n${body}\n</cross-session-message>`, { isMeta: true });
  assert.equal(claudeFirstPrompt([relayed('From the lead (ops): Build the export page.'), relayed('Later note')]), 'Build the export page.');
  assert.equal(claudeFirstPrompt([relayed('Build it'), user('Typed later')]), 'Typed later', 'typed text wins');
});

test('the boss\'s words in a session: typed text and relayed messages; never a summary, a plugin\'s notice or a command', async () => {
  const { normaliseClaude } = await import('../src/readers/claude.ts');
  const ts = (n: number) => `2026-11-27T00:0${n}:00Z`;
  const rows = [
    { type: 'user', timestamp: ts(0), isCompactSummary: true, message: { content: 'This session is being continued from a previous conversation that ran out of context.' } },
    { type: 'user', timestamp: ts(1), message: { content: 'The auto-continue plugin sent a message:\nResume directly.' } },
    { type: 'user', timestamp: ts(2), isMeta: true, message: { content: 'Another Claude session sent a message:\n<cross-session-message from="bridge:x" from-name="lead">\nFrom the lead: Ship the export page tonight.\n</cross-session-message>' } },
    { type: 'user', timestamp: ts(3), message: { content: '<command-name>/compact</command-name>' } },
    { type: 'user', timestamp: ts(4), message: { content: 'Also fix the footer' } },
  ];
  const said = normaliseClaude(rows as never, { redact: id }).events.filter(e => e.kind === 'user_msg').map(e => (e as { text?: string }).text);
  assert.deepEqual(said, ['Ship the export page tonight.', 'Also fix the footer']);
});

test('a title reads as words: no markdown marks', () => {
  assert.equal(readableTitle('# Plan: `tally` — a **budget** app'), 'Plan: tally — a budget app');
  assert.equal(readableTitle('> quoted\n  ask'), 'quoted ask');
  assert.equal(readableTitle('- fix the list'), 'fix the list');
});

test('titles drop emphasis and links too; a saved placeholder or nothing reads "Untitled session"', () => {
  assert.equal(readableTitle('Make the *footer* sticky and _quiet_ (see [the spec](https://example.com/spec))'), 'Make the footer sticky and quiet (see the spec)');
  assert.equal(readableTitle('__Ship__ it'), 'Ship it');
  assert.equal(readableTitle('a * b * c and snake_case_name stay'), 'a * b * c and snake_case_name stay');
  assert.equal(savedTitle('(no prompt yet)'), 'Untitled session');
  assert.equal(savedTitle(''), 'Untitled session');
  assert.equal(savedTitle(null), 'Untitled session');
  assert.equal(savedTitle('## Fix the `build`'), 'Fix the build');
});
