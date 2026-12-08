// Zen and full screen: Zen takes the full screen as it starts; leaving it gives back only one it took, through either
// API (older Safari has only the webkit one).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { enterFull, exitFull, isFull, type FullDoc } from '../src/full-screen.ts';

function fake(prefixedOnly: boolean, on = false) {
  const el = {} as Element, d: FullDoc & { calls: string[] } = { calls: [] };
  const set = (v: Element | null) => { if (prefixedOnly) d.webkitFullscreenElement = v; else d.fullscreenElement = v; };
  set(on ? el : null);
  const root = prefixedOnly ? { webkitRequestFullscreen: () => { d.calls.push('enter'); set(el); } } : { requestFullscreen: async () => { d.calls.push('enter'); set(el); } };
  if (prefixedOnly) d.webkitExitFullscreen = () => { d.calls.push('exit'); set(null); }; else d.exitFullscreen = async () => { d.calls.push('exit'); set(null); };
  return { d, root };
}

for (const prefixedOnly of [false, true]) {
  const api = prefixedOnly ? 'the webkit API' : 'the standard API';
  test(`Zen takes the full screen and leaving gives it back (${api})`, () => {
    const { d, root } = fake(prefixedOnly);
    const took = enterFull(root, d);
    assert.equal(took, true); assert.ok(isFull(d));
    if (took) exitFull(d);
    assert.ok(!isFull(d)); assert.deepEqual(d.calls, ['enter', 'exit']);
  });
  test(`a full screen chosen before Zen stays on after it (${api})`, () => {
    const { d, root } = fake(prefixedOnly, true);
    const took = enterFull(root, d);
    assert.equal(took, false);
    if (took) exitFull(d);
    assert.ok(isFull(d)); assert.deepEqual(d.calls, []);
  });
}
