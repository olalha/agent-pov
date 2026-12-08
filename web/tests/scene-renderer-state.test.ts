// A room never changes the renderer's state for every room: the renderer is shared by all the rooms (the one showing
// and those kept warm), so a room's own kind of shadow map is its `shadowType`, which the stage sets while it draws
// that room (stage.ts asRoom/useSet). The high-rise once set the soft kind on the renderer, for every room after it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';

const dir = new URL('../src/scenes/', import.meta.url).pathname;
const files = (d: string): string[] => readdirSync(d).flatMap(f => { const p = join(d, f); return statSync(p).isDirectory() ? files(p) : /\.(ts|js)$/.test(f) ? [p] : []; });

test("no room sets the shared renderer's shadow map kind, tone mapping or colour space", () => {
  const bad = files(dir).flatMap(p => readFileSync(p, 'utf8').split('\n').map((l, i) => [p, i + 1, l] as const)
    .filter(([, , l]) => /(renderer|\br)\.(shadowMap\.type|toneMapping|outputColorSpace)\s*=(?!=)/.test(l) && !/new THREE\.WebGLRenderer/.test(l)));
  assert.deepEqual(bad.map(([p, n]) => `${p.split('/scenes/')[1]}:${n}`), []);
});
