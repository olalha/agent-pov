// The Chromium the page tools launch: CHROMIUM when it is set, else the newest Chromium in Playwright's own browser
// folder (by version number), else undefined, and Playwright picks the one it was installed with.
import { existsSync, readdirSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

/** Playwright's browser folder: PLAYWRIGHT_BROWSERS_PATH, else its default on this platform (null: inside its package). */
export function browsersDir(env: NodeJS.ProcessEnv = process.env, platform: string = process.platform, home: string = homedir()): string | null {
  const set = env.PLAYWRIGHT_BROWSERS_PATH;
  if (set) return set === '0' ? null : set;
  if (platform === 'darwin') return join(home, 'Library', 'Caches', 'ms-playwright');
  if (platform === 'win32') return join(env.LOCALAPPDATA || join(home, 'AppData', 'Local'), 'ms-playwright');
  return join(env.XDG_CACHE_HOME || join(home, '.cache'), 'ms-playwright');
}

/** Where a Chromium build keeps its executable, on each platform and in older and newer builds. */
const EXECUTABLES = [
  ['chrome-linux64', 'chrome'], ['chrome-linux', 'chrome'],
  ['chrome-mac-arm64', 'Google Chrome for Testing.app', 'Contents', 'MacOS', 'Google Chrome for Testing'],
  ['chrome-mac-x64', 'Google Chrome for Testing.app', 'Contents', 'MacOS', 'Google Chrome for Testing'],
  ['chrome-mac', 'Chromium.app', 'Contents', 'MacOS', 'Chromium'],
  ['chrome-win64', 'chrome.exe'], ['chrome-win', 'chrome.exe'],
];

/** The Chromium to launch (executablePath), or undefined to let Playwright choose. */
export function chromium(env: NodeJS.ProcessEnv = process.env, dir: string | null = browsersDir(env)): string | undefined {
  if (env.CHROMIUM) return env.CHROMIUM;
  if (!dir || !existsSync(dir)) return undefined;
  const builds = readdirSync(dir).filter(d => /^chromium-\d+$/.test(d)).sort((a, b) => Number(b.slice(9)) - Number(a.slice(9)));
  for (const b of builds) for (const exe of EXECUTABLES) { const p = join(dir, b, ...exe); if (existsSync(p)) return p; }
  return undefined;
}
