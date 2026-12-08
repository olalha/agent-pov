// Per-browser settings: a setting this version no longer has (saved by an older one) is left out and dropped at
// the next save, so a removed row can't linger in storage or leak into a choice.
import { test } from 'node:test';
import assert from 'node:assert/strict';

const store = new Map<string, string>([['agent-pov-settings-v1', JSON.stringify({ talk: 'more', swear: 'on', volMusic: 0.3 })]]);
(globalThis as unknown as { localStorage: Pick<Storage, 'getItem' | 'setItem'> }).localStorage = { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => void store.set(k, v) };
const { getSettings, setSetting, DEFAULTS } = await import('../src/settings.ts'); // after the stand-in storage

test('a setting saved by an older version is left out; the next save drops it; known ones are kept', () => {
  const s = getSettings() as unknown as Record<string, unknown>;
  assert.equal('talk' in s, false);
  assert.equal(s.swear, 'on'); assert.equal(s.volMusic, 0.3);
  setSetting('subtitles', false);
  const saved = JSON.parse(store.get('agent-pov-settings-v1')!);
  assert.equal('talk' in saved, false); assert.equal(saved.swear, 'on'); assert.equal(saved.subtitles, false);
});

test('swearing is off on a first visit (until the server says otherwise or the viewer chooses)', () => {
  assert.equal(DEFAULTS.swear, 'off');
});
