// Which sounds belong to which room. Fetching and decoding every room's sounds on a first visit would cost some
// 120 clips (~100 MB of decoded audio) while only one room shows. A sound that only rooms' own code names (a room's gag,
// its event) belongs to those rooms and loads with them; one that the page's shared code names (results,
// typing, the knock, the pastimes, the interface) or no code names at all (a take the page picks among) loads
// for every room. Pure: the scan runs on source text (tools/scene-sounds.ts writes src/scene-sounds.json from
// it, and web/tests/scene-sounds-map.test.ts checks that file is current).

/** The manifest's sound names (a take "x~y" is the sound "x"). */
export const baseNames = (manifestKeys: string[]): Set<string> => new Set(manifestKeys.map(k => k.split('~')[0]!));

/** Every sound name written as a string literal in a source text. */
export function namesIn(source: string, names: Set<string>): Set<string> {
  const out = new Set<string>();
  for (const m of source.matchAll(/(['"`])([a-z][a-z0-9_]*)\1/g)) if (names.has(m[2]!)) out.add(m[2]!);
  return out;
}

/**
 * The rooms' own sounds: { room: [sound…] } for the sounds named in that room's sources (or carrying its id
 * as a prefix, "closet_drip"), less any the shared sources name. Loops are left out: a room's beds load with
 * its ambience already.
 */
export function roomSounds(rooms: Record<string, string>, shared: string, names: Set<string>, loops: Set<string>): Record<string, string[]> {
  const common = namesIn(shared, names), out: Record<string, string[]> = {};
  for (const [id, src] of Object.entries(rooms)) {
    const own = namesIn(src, names);
    for (const n of names) if (n.startsWith(`${id}_`)) own.add(n);
    out[id] = [...own].filter(n => !common.has(n) && !loops.has(n)).sort();
  }
  return out;
}

/** The sounds to load for a room: every sound but the other rooms' own. */
export function soundsFor(room: string, map: Record<string, string[]>, all: string[]): string[] {
  const others = new Set(Object.entries(map).filter(([id]) => id !== room).flatMap(([, l]) => l));
  const mine = new Set(map[room] ?? []);
  return all.filter(k => { const b = k.split('~')[0]!; return mine.has(b) || !others.has(b); });
}
