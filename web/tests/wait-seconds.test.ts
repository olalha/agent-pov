// A running tool's seconds: real ones live and at real pace; none while the demo or a replay squeezes a long wait
// into a moment (17 s counted in under 2 s raced).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { waitSeconds } from '../src/laptop.ts';

test('live: the real seconds so far', () => {
  assert.equal(waitSeconds({ headT: 10, payT: 10.6 }, 13.4, true), 3);
});
test('a squeezed wait (17 s shown in 1.8 s): no seconds, never a racing count', () => {
  const s = { headT: 10, payT: 11.8, wait: 1.2, waitReal: 17 };
  for (let t = 10; t < 11.8; t += 0.1) assert.equal(waitSeconds(s, t, false), null);
});
test('a wait at real pace counts one a second', () => {
  const s = { headT: 10, payT: 27, wait: 17, waitReal: 17 };
  assert.equal(waitSeconds(s, 15.5, false), 5);
  assert.equal(waitSeconds(s, 27, false), 17);
});
test('no wait: no count', () => {
  assert.equal(waitSeconds({ headT: 10, payT: 10.6 }, 10.3, false), null);
});
