// One sound per cause: an idle gag's sound plays once. The player plays the gag's `sfx` AND runs the scene's
// event, so an event that plays the same sound itself must leave the gag's `sfx` empty (or it plays twice,
// two takes stacked). And a room whose lights drop out together clunks its relay once, not once per section.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync } from 'node:fs';
import { registerHooks } from 'node:module';

// the scenes import their textures and maps as files (Vite gives them URLs): here, a placeholder string
registerHooks({ load(url, context, next) { return /\.(png|jpe?g|webp|mp3)$/.test(url) ? { format: 'module', source: `export default ${JSON.stringify(url)};`, shortCircuit: true } : next(url, context); } });

const dir = new URL('../src/scenes/', import.meta.url);
const IDS = readdirSync(dir, { withFileTypes: true }).filter(d => d.isDirectory()).map(d => d.name);
interface Gag { name: string; sfx?: string | null }
interface SceneMod { events?: Record<string, (R: unknown, stage: unknown) => void>; idle?: Gag[]; update: (R: unknown, t: number, dt: number, info: unknown) => void }
async function load(id: string): Promise<SceneMod> {
  for (const f of ['index.js', 'index.ts']) { try { return (await import(new URL(`${id}/${f}`, dir).href)).default as SceneMod; } catch (e) { if ((e as { code?: string }).code !== 'ERR_MODULE_NOT_FOUND') throw e; } }
  throw new Error(`no scene module for ${id}`);
}

/** A stand-in for a built room: any property is another stand-in, calls return one, numbers read as 0. */
function stub(): any {
  const own = new Map<PropertyKey, unknown>();
  const p: any = new Proxy(function () {}, {
    get(_t, k) {
      if (k === Symbol.toPrimitive) return () => 0;
      if (k === Symbol.iterator) return function* () {};
      if (k === 'then') return undefined; // not a promise
      if (!own.has(k)) own.set(k, stub());
      return own.get(k);
    },
    set(_t, k, v) { own.set(k, v); return true; },
    has() { return true; },
    apply() { return stub(); },
    construct() { return stub(); },
  });
  return p;
}

test('no idle gag plays its sound twice (the gag names a sound its own event already plays)', async () => {
  assert.ok(IDS.length >= 7, `scenes: ${IDS.join(', ')}`);
  const doubles: string[] = [];
  let gags = 0;
  for (const id of IDS) {
    const s = await load(id);
    for (const g of s.idle ?? []) {
      const ev = s.events?.[g.name];
      if (!g.sfx || !ev) continue;
      gags++;
      // what the event plays at once (a sound it starts later in its own animation is a separate moment)
      const heard: string[] = [];
      const audio = { play: (n: string, o?: { when?: number }) => { if (!o?.when) heard.push(n); return null; }, sfx: (n: string) => { heard.push(n); return null; } };
      const stage = Object.assign(stub(), { audio, sfx: (n: string) => heard.push(n), _audio: audio });
      const R = stub(); R.stage = stage; R.sfx = (n: string) => heard.push(n);
      try { ev(R, stage); } catch { /* a stand-in room can't run every event to the end: the source check below covers it */ }
      const inSource = new RegExp(`(?:playSfx\\((?:R, )?(?:stage, )?|\\.play\\??\\.?\\(|sfx\\??\\.?\\()'${g.sfx}'`).test(String(ev)); // the event's own code plays it
      if (heard.includes(g.sfx) || inSource) doubles.push(`${id}/${g.name}: ${g.sfx}`);
    }
  }
  assert.ok(gags >= 15, `gags with a sound and an event: ${gags}`);
  assert.deepEqual(doubles, []);
});

test('the space station: the gags whose events play their own sound name none', async () => {
  const s = await load('orbital');
  for (const n of ['sunrise', 'lasagne', 'incident', 'photo']) assert.equal(s.idle?.find(g => g.name === n)?.sfx ?? null, null, n);
});

test('the empty office: sections dropping out in one frame clunk the relay once', async () => {
  const s = await load('afterhours');
  const relays: string[] = [];
  const zone = (offAt: number) => ({ panels: [{ userData: { onMat: 'on', offMat: 'off', glow: {} } }], on: true, offAt, light: {} });
  const R = stub();
  R.zones = [16, 11.5, 7.5, 6, 4].map(zone); R.idle = 20; R.forceOn = 0; R.steady = false; R.t = 0;
  s.update(R, 1, 1 / 60, { workload: 0, sfx: (n: string) => relays.push(n), camera: stub(), clock: new Date(0) });
  assert.ok((R.zones as Array<{ on: boolean }>).every(z => !z.on), 'every section went off');
  assert.deepEqual(relays.filter(n => n === 'afterhours_relay'), ['afterhours_relay']);
  // one at a time, each its own clunk
  R.zones = [16, 4].map(zone); R.idle = 5; relays.length = 0;
  s.update(R, 2, 1 / 60, { workload: 0, sfx: (n: string) => relays.push(n), camera: stub(), clock: new Date(0) });
  R.idle = 17;
  s.update(R, 3, 1 / 60, { workload: 0, sfx: (n: string) => relays.push(n), camera: stub(), clock: new Date(0) });
  assert.equal(relays.filter(n => n === 'afterhours_relay').length, 2);
});

test('the room clock\'s gags: what may come while the agent works is a small sound (no person, no reaction needed); people come late in a wait', async () => {
  const { SHARED_GAGS } = await import('../src/gags.ts');
  type G = Gag & { work?: boolean; after?: number; react?: string; every?: number; then?: { sfx: string; s: number }; lead?: unknown };
  let work = 0;
  for (const id of IDS) {
    const s = await load(id);
    for (const g of [...(s.idle ?? []), ...SHARED_GAGS] as G[]) {
      if (g.work) { work++; assert.ok(!g.react && !g.lead, `${id}/${g.name}: a work-time sound needs no answer`); assert.ok(g.sfx || s.events?.[g.name], `${id}/${g.name}: it makes a sound`); }
      if (g.after != null) assert.ok(g.after >= 60 && g.every, `${id}/${g.name}: a late arrival is rare too`);
      if (g.then) assert.ok(g.then.s > 0 && g.then.s < 3 && !g.lead, `${id}/${g.name}: one move`);
    }
  }
  assert.ok(work >= 10, `${work} work-time sounds across the rooms`);
  const coffee = SHARED_GAGS.find(g => g.name === 'coffee')!;
  assert.deepEqual([coffee.sfx, coffee.shot, coffee.then?.sfx, coffee.lead], ['sip', 'desk', 'mug_down', undefined], 'the sip and the mug down: one move, eyes on the mug');
});

test('lighting up is one action: the lighter only with the smoke, the first exhale after it, no exhale with nothing lit', async () => {
  const { roomAllows, lightsUp, LIGHT_UP } = await import('../src/gags.ts');
  assert.equal(roomAllows('lighter', false), false, 'a lighter cue on its own plays nothing');
  assert.equal(roomAllows('lighter', true), false);
  assert.equal(roomAllows('exhale', false), false, 'no exhale before anything is lit');
  assert.ok(roomAllows('exhale', true) && roomAllows('knock', false));
  assert.ok(lightsUp(false, { smoking: true }) && !lightsUp(true, { smoking: true }) && !lightsUp(false, { cans: 1 }));
  assert.deepEqual([LIGHT_UP.sfx, LIGHT_UP.then.sfx], ['lighter', 'exhale']);
  assert.ok(LIGHT_UP.then.s >= 0.8 && LIGHT_UP.then.s <= 2, 'the exhale a moment after the lighter');
});
