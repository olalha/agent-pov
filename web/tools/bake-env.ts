// Bakes the skyscraper's environment maps (one per time of day) into assets/env/ as the PMREM's
// CubeUV layout, so the scene loads images instead of running a PMREM pass on every cold build.
// The source is src/scenes/skyscraper/bake-env.js; run this again after changing it.
//
//   node tools/bake-env.ts
//   BASE        a running dev server (default http://127.0.0.1:4311)
//   PLAYWRIGHT_CORE / CHROMIUM   as in tools/smoke.ts
import { writeFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { chromium } from './browser.ts';

type Page = { goto(u: string): Promise<unknown>; evaluate<T>(fn: string): Promise<T> };
const pw = await import(process.env.PLAYWRIGHT_CORE || 'playwright-core') as { chromium: { launch(o: object): Promise<{ newPage(): Promise<Page>; close(): Promise<void> }> } };
const BASE = process.env.BASE || 'http://127.0.0.1:4311';
const out = join(import.meta.dirname, '..', 'assets', 'env');
mkdirSync(out, { recursive: true });
const browser = await pw.chromium.launch({ executablePath: chromium(), args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
const page = await browser.newPage();
// any page of the dev server's origin, so the module import resolves through Vite
await page.goto(`${BASE}/src/scenes/types.ts`);
for (const tod of ['night', 'dawn', 'day', 'evening']) {
  const url = await page.evaluate<string>(`import('/src/scenes/skyscraper/bake-env.js').then(m => m.bakeEnv('${tod}'))`);
  const file = join(out, `skyscraper-${tod}.png`);
  writeFileSync(file, Buffer.from(url.replace(/^data:image\/png;base64,/, ''), 'base64'));
  console.log(file);
}
await browser.close();
