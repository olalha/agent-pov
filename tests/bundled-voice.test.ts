// Each bundled demo variant keeps one voice per episode (src/shared/voice-mix.ts), from each clip's record.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { voiceMix, type VoicedLine } from '../src/shared/voice-mix.ts';

const dir = new URL('../web/assets/demo/', import.meta.url);
const demos = readdirSync(dir).filter(f => f.endsWith('.json')).map(f => [f, JSON.parse(readFileSync(new URL(f, dir), 'utf8')) as { lines: VoicedLine[] }] as const);

test('the bundled demos: every clip names the voice that rendered it, and one voice per character', () => {
  assert.ok(demos.length >= 2, `demos: ${demos.length}`);
  for (const [f, d] of demos) {
    if ((d as { meta?: { voice?: string } }).meta?.voice === 'any') continue; // voice-independent: the viewer's one voice is applied at play time
    assert.deepEqual(voiceMix(d.lines).unknown, [], f);
    assert.deepEqual(voiceMix(d.lines).mixed, [], f);
  }
});
