// The sources the room-sound map is read from: each room's folder, and every other page source (shared).
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { baseNames, roomSounds } from '../src/scene-sound-map.ts';
const SRC = fileURLToPath(new URL('../src/', import.meta.url));
const read = (dir: string, skip = ''): string => readdirSync(dir).map((f) => {
  const p = join(dir, f);
  if (p === skip) return '';
  if (statSync(p).isDirectory()) return read(p, skip);
  return /\.(ts|js)$/.test(f) ? readFileSync(p, 'utf8') : '';
}).join('\n');
export function scanSources(): Record<string, string[]> {
  const manifest = JSON.parse(readFileSync(join(SRC, 'audio-manifest.json'), 'utf8')) as Record<string, { loop?: boolean }>;
  const names = baseNames(Object.keys(manifest));
  const loops = new Set(Object.entries(manifest).filter(([, v]) => v.loop).map(([k]) => k.split('~')[0]!));
  const scenes = join(SRC, 'scenes');
  const ids = readdirSync(scenes).filter(d => statSync(join(scenes, d)).isDirectory()).sort();
  const rooms = Object.fromEntries(ids.map(id => [id, read(join(scenes, id))]));
  return roomSounds(rooms, read(SRC, scenes), names, loops);
}
