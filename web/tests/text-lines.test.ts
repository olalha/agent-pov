import { test } from 'node:test';
import assert from 'node:assert/strict';
import { linesAtWords } from '../src/text-lines.ts';

const m = (s: string) => s.length * 10; // ten pixels a character

test('a preview wraps at words to at most two lines, with no ellipsis and nothing wider than the line', () => {
  const lines = linesAtWords(m, 'Yes: place-items: center on the grid parent centres both ways. Two lines, no margins.', 200, 2);
  assert.deepEqual(lines, ['Yes: place-items:', 'center on the grid']);
  for (const l of lines) { assert.ok(m(l) <= 200, l); assert.ok(!l.includes('…'), l); }
});

test('short text stays whole; a word wider than a line is broken at the edge', () => {
  assert.deepEqual(linesAtWords(m, 'All good', 200, 2), ['All good']);
  assert.deepEqual(linesAtWords(m, 'see /a/very/long/path/to/a/file.ts now', 100, 2), ['see', '/a/very/lo']);
  assert.deepEqual(linesAtWords(m, '', 100, 2), []);
});
