// The page tools' Chromium (tools/browser.ts): CHROMIUM first, else the newest build in Playwright's folder by its
// version number, else none (Playwright picks).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium, browsersDir } from '../tools/browser.ts';

test("the newest build by its number, on any platform's layout; CHROMIUM wins; none found: undefined", () => {
  const dir = mkdtempSync(join(tmpdir(), 'pov-browsers-'));
  try {
    const put = (...p: string[]) => { mkdirSync(join(dir, ...p.slice(0, -1)), { recursive: true }); writeFileSync(join(dir, ...p), ''); return join(dir, ...p); };
    assert.equal(chromium({}, dir), undefined, 'an empty folder');
    put('chromium-999', 'chrome-linux64', 'chrome');
    const mac = put('chromium-1200', 'chrome-mac', 'Chromium.app', 'Contents', 'MacOS', 'Chromium');
    mkdirSync(join(dir, 'chromium-1300')); // a build without its executable is passed over
    assert.equal(chromium({}, dir), mac, '1200 is newer than 999 (not by the letters)');
    assert.equal(chromium({ CHROMIUM: '/opt/chrome' }, dir), '/opt/chrome');
    assert.equal(chromium({}, join(dir, 'missing')), undefined);
    assert.equal(chromium({}, null), undefined);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test("Playwright's folder: its variable, else its default per platform", () => {
  assert.equal(browsersDir({ PLAYWRIGHT_BROWSERS_PATH: '/b' }, 'linux', '/h'), '/b');
  assert.equal(browsersDir({ PLAYWRIGHT_BROWSERS_PATH: '0' }, 'linux', '/h'), null);
  assert.equal(browsersDir({}, 'linux', '/h'), join('/h', '.cache', 'ms-playwright'));
  assert.equal(browsersDir({ XDG_CACHE_HOME: '/c' }, 'linux', '/h'), join('/c', 'ms-playwright'));
  assert.equal(browsersDir({}, 'darwin', '/h'), join('/h', 'Library', 'Caches', 'ms-playwright'));
});
