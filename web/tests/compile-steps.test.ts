// A room's programs compile a step at a time, each new one finished by the driver before the next (src/compile-steps.ts).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { compileInSteps, until } from '../src/compile-steps.ts';

test('a step that makes a new program is waited for (without blocking) before the next step is issued', async () => {
  let programs = 0, queued = 0; const log: string[] = [];
  const steps = [true, false, true, true, false].map((makes, i) => () => { log.push(`step ${i} (driver behind by ${queued})`); if (makes) { programs++; queued++; } });
  const r = await compileInSteps(steps, { programs: () => programs, settled: async () => { log.push('settled'); queued = 0; }, pause: async () => {} });
  assert.deepEqual(r, { steps: 5, waits: 3 });
  assert.ok(log.filter(l => l.startsWith('step')).every(l => l.endsWith('(driver behind by 0)')), 'the driver never had more than the one program of the step in hand');
});

test('steps that make no program run on, with a pause every so often', async () => {
  let pauses = 0;
  await compileInSteps(Array.from({ length: 40 }, () => () => {}), { programs: () => 0, settled: async () => assert.fail('nothing to wait for'), pause: async () => { pauses++; } }, 16);
  assert.equal(pauses, 2);
});

test('until() asks between ticks and gives up after its limit', async () => {
  let n = 0;
  assert.equal(await until(() => ++n >= 3, async () => {}), true); assert.equal(n, 3);
  assert.equal(await until(() => false, async () => {}, 5), false);
});
