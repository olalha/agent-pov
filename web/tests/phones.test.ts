// Phones: the layouts and rules a phone depends on (the smoke walk's `phones` part measures them in a browser).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = (f: string) => readFileSync(new URL(f, import.meta.url), 'utf8');

test('a short phone upright and a phone sideways have their own menu layout (smaller title, tighter rows, no tagline or hints)', () => {
  const css = read('../src/home/home.css');
  const upright = css.slice(css.indexOf('@media (max-width: 640px) and (max-height: 720px) {'));
  assert.ok(upright.length > 100, 'the short-upright block');
  assert.match(upright.slice(0, 600), /#home \.col\.main \.tag, #home \.col\.main \.foot \{ display: none; \}/);
  assert.match(upright.slice(0, 600), /--rowh: 44px/, 'rows stay 44 px tall: a thumb still hits them');
  const side = css.slice(css.indexOf('@media (max-height: 500px) and (min-aspect-ratio: 4/3) {'));
  assert.ok(side.length > 100, 'the sideways block');
  assert.match(side.slice(0, 1200), /--col: min\(46vw, 400px\)/);
  assert.match(side.slice(0, 1200), /#home \.col\.wide \{ min-width: 0;/, 'Pick the dev and the Library narrower too');
  assert.match(side.slice(0, 1200), /env\(safe-area-inset-left\)/, 'out of the notch');
});

test('Settings on a touch screen: every control at least 44 px tall', () => {
  const css = read('../src/home/home.css');
  const touch = css.slice(css.indexOf('@media (pointer: coarse) {\n  #settings'));
  assert.match(touch, /#settings \.seg button, #settings \.btn, #settings \.copy-chip, #settings select \{ min-height: 44px; \}/);
  assert.match(touch, /#settings \.vol input \{ height: 44px; \}/);
  const shell = read('../src/shell.css');
  assert.match(shell, /\.toggle \{ display: flex;[^}]*min-height: 44px;/, "a switch's row (its label) is 44 px tall");
  const srv = read('../src/home/server-settings.ts');
  assert.match(srv, /<a class="btn" href="\$\{esc\(info\.getAt\)\}" target="_blank" rel="noopener noreferrer">Get a key ↗<\/a>/, 'Get a key is a button, not a small link in a hint');
});

test('following live with the phone sideways: the chip gives way to the bar line once live', () => {
  const shell = read('../src/shell.css');
  assert.match(shell, /@media \(max-height: 500px\) and \(min-aspect-ratio: 4\/3\) \{ #live-stage:is\(\[data-stage=live\], \[data-stage=waiting\], \[data-stage=quiet\]\) \{ display: none; \} \}/);
  const watch = read('../src/watch.ts');
  assert.match(watch, /if \(live && this\.liveWhere\) this\.status\(liveLine\(s, this\.liveWhere\)\);/, 'the bar says the live state');
  assert.match(watch, /export const liveLine = \(s: ChipStage, where: string\): string => `\$\{READY_STAGES\.includes\(s\) \? 'Live' : STAGE_TEXT\[s\]\(0\)\} · \$\{where\}`;/);
});

test('a slow first load: a calm loading line from the first byte (dark, no white page), gone once the room is up; no other scenes fetched on a slow connection', () => {
  const html = read('../index.html');
  assert.match(html, /<p id="boot" role="status"><b>agent-pov · waking the dev…<\/b><small>Still loading: a slow connection, or the server has stopped\.<\/small><\/p>/);
  assert.match(html, /#boot small \{[^}]*animation: boot-late \.4s 20s forwards;/, 'the late line only after a while');
  assert.ok(html.indexOf('id="boot"') < html.indexOf('id="app"'), 'outside the app: there before any code runs');
  const main = read('../src/main.ts');
  assert.equal((main.match(/booted\(\);/g) || []).length, 3, 'taken away on every way in: the menu, the demo, a deep link');
  const home = read('../src/home/home.ts');
  assert.match(home, /if \(c\?\.saveData \|\| \/\^\(slow-2g\|2g\|3g\)\$\/\.test\(c\?\.effectiveType \?\? ''\)\) return;/);
});
