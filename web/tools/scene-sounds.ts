// Writes src/scene-sounds.json: each room's own sounds (src/scene-sound-map.ts), from the sources as they are.
// Run after adding a sound or a room gag: `node tools/scene-sounds.ts` (web/tests/scene-sounds-map.test.ts fails until then).
import { writeFileSync } from 'node:fs';
import { scanSources } from './scene-sounds-scan.ts';
const map = scanSources();
writeFileSync(new URL('../src/scene-sounds.json', import.meta.url), JSON.stringify(map, null, 1) + '\n');
console.log(Object.entries(map).map(([id, l]) => `${id}: ${l.length}`).join(', '));
