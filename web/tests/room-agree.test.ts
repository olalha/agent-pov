// The room agrees with what the dev says: the page's own room events never contradict a line still to come in the wait
// (no sip just before "I should drink some water…") nor play an event the wait plays later; a mutter the page picks
// itself agrees with what the room just did; every room event reaches the narrator in plain words.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { registerHooks } from 'node:module';
import { waitAhead, gagAgrees } from '../src/room-agree.ts';
import { idleLine, needsOf, lineAgreesWithRoom } from '../src/reactions.ts';
import { mulberry32 } from '../src/rng.ts';
import { SHARED_GAGS } from '../src/gags.ts';
import { roomSays } from '../../src/shared/room-facts.ts';
import { ROOM_NAME } from '../../src/director/room.ts';

registerHooks({ load(url, context, next) { return /\.(png|jpe?g|webp|mp3)$/.test(url) ? { format: 'module', source: `export default ${JSON.stringify(url)};`, shortCircuit: true } : next(url, context); } });

test('the rest of a wait: its room events and what its lines presuppose, up to the agent\'s next screen', () => {
  const cues = [{ t: 10, type: 'idle' }, { t: 16, type: 'event', name: 'coffee' }, { t: 18, type: 'say', line: 'l1' }, { t: 30, type: 'chat.boss' }, { t: 40, type: 'event', name: 'knock' }];
  const a = waitAhead(cues, 1, 11, (id) => (id === 'l1' ? ['no-drink'] : undefined));
  assert.deepEqual([...a.events], ['coffee']);
  assert.deepEqual(a.needs, ['no-drink']);
  assert.equal(gagAgrees('coffee', a), false, 'the narrator\'s coffee comes later: not twice');
  assert.equal(gagAgrees('sneeze', a), true);
  assert.equal(gagAgrees('coffee', { events: new Set(), needs: ['no-drink'] }), false, 'a sip just before "I should drink some water…"');
});

test('the happy demo: in the wait with the scripted coffee and the water line, the page\'s own clock picks no sip', (t) => {
  const tl = JSON.parse(readFileSync(new URL('../assets/demo/tinyshop-happy.json', import.meta.url), 'utf8')) as { lines: Array<{ id: string; phrase?: string }>; cues: Array<{ t: number; type: string; name?: string; line?: string }> };
  const lines = new Map(tl.lines.map(l => [l.id, l]));
  const i = tl.cues.findIndex(c => c.type === 'event' && c.name === 'coffee');
  if (i < 0) { t.skip('the demo has no scripted coffee'); return; }
  const idle = tl.cues.slice(0, i).map((c, k) => [c, k] as const).filter(([c]) => c.type === 'idle').pop()!;
  const a = waitAhead(tl.cues, idle[1] + 1, idle[0].t, (id) => needsOf(lines.get(id)?.phrase));
  assert.equal(gagAgrees('coffee', a), false);
});

test('a mutter the page picks agrees with the room: no wish for water or coffee within five minutes of a drink', () => {
  const o = { persona: 'happy', voice: 'oliver', swear: 'off' as const, rand: mulberry32(7) };
  const drinky = (l: { phrase?: string } | null) => !!l?.phrase && (needsOf(l.phrase) ?? []).includes('no-drink');
  const after = { events: [{ name: 'coffee', t: 100 }], now: 190 }, later = { events: [{ name: 'coffee', t: 100 }], now: 500 };
  for (let k = 0; k < 300; k++) assert.equal(drinky(idleLine({ ...o, room: after })), false);
  assert.ok(Array.from({ length: 300 }, () => idleLine({ ...o, room: later })).some(drinky), 'later on, they may come back');
  assert.equal(lineAgreesWithRoom({ phrase: 'a16-08' }, after), false);
  assert.equal(lineAgreesWithRoom({ phrase: 'a16-08' }, later), true);
  assert.equal(lineAgreesWithRoom({}, after), true, 'a written line: the narrator\'s to judge');
});

test('every room event reaches the narrator in plain words the server takes (the shared ones and each room\'s)', async () => {
  const dir = new URL('../src/scenes/', import.meta.url), bad: string[] = [];
  for (const g of SHARED_GAGS) if (!ROOM_NAME.test(roomSays(g.name, g.says)) || roomSays(g.name, g.says) === g.name) bad.push(`shared ${g.name}`);
  for (const id of readdirSync(dir, { withFileTypes: true }).filter(d => d.isDirectory()).map(d => d.name)) {
    let mod: { idle?: Array<{ name: string; says?: string }> } | null = null;
    for (const f of ['index.js', 'index.ts']) { try { mod = (await import(new URL(`${id}/${f}`, dir).href)).default; break; } catch (e) { if ((e as { code?: string }).code !== 'ERR_MODULE_NOT_FOUND') throw e; } }
    for (const g of mod?.idle ?? []) { const w = roomSays(g.name, g.says); if (!ROOM_NAME.test(w) || w === g.name) bad.push(`${id} ${g.name}: ${w}`); }
  }
  assert.deepEqual(bad, []);
  const player = readFileSync(new URL('../src/player.ts', import.meta.url), 'utf8');
  assert.match(player, /this\.onRoomEvent\?\.\(roomSays\(pg\.gag\.name, pg\.gag\.says\), this\.t\)/);
});

test('any room event counts for the page\'s spacing, the narrator\'s too: its kind isn\'t repeated soon after', () => {
  const player = readFileSync(new URL('../src/player.ts', import.meta.url), 'utf8');
  assert.match(player, /this\.pendingGag = null; this\.room\.heard\(this\.t\);\s*\n[^\n]*\n\s*this\.lastGag = pg\.gag\.name; this\.gagAt\[pg\.gag\.name\] = this\.t; this\.roomDid\(pg\.gag\.name\);/);
  assert.match(player, /gagAgrees\(g\.name, ahead\)/);
});
