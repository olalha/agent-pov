// The scene registry. Each scene is a folder whose index (TypeScript, or JavaScript behind the typed
// contract in ./types.ts) default-exports a SceneModule. Loaded on demand, so a page only pays for one.
import type { Anchor, Anchors, Scene, SceneEntry, SceneModule } from './types.ts';
import nightThumb from '../../assets/thumbs/nightshift.jpg?url';
import afterThumb from '../../assets/thumbs/afterhours.jpg?url';
import closetThumb from '../../assets/thumbs/closet.jpg?url';
import orbitalThumb from '../../assets/thumbs/orbital.jpg?url';
import openplanThumb from '../../assets/thumbs/openplan.jpg?url';
import skyscraperThumb from '../../assets/thumbs/skyscraper.jpg?url';
import coworkingThumb from '../../assets/thumbs/coworking.jpg?url';

export const SCENES: Record<string, SceneEntry> = {
  nightshift: { name: 'Rented room', blurb: 'pixel-3D rented room, rain, neon, cans', thumb: nightThumb, load: () => import('./nightshift/index.ts') },
  afterhours: { name: 'Empty office', blurb: 'empty open-plan office, graphic-novel ink', thumb: afterThumb, load: () => import('./afterhours/index.js') },
  closet: { name: 'Server closet', blurb: 'basement racks, amber 1-bit dither', thumb: closetThumb, load: () => import('./closet/index.js') },
  orbital: { name: 'Space station', blurb: 'a lone desk on a space station', thumb: orbitalThumb, load: () => import('./orbital/index.js') },
  openplan: { name: 'Open-plan office', blurb: 'daylit startup office, flat vector with grain', thumb: openplanThumb, load: () => import('./openplan/index.js') },
  skyscraper: { name: 'High-rise office', blurb: 'a corner desk on the 54th floor, glass and city lights', thumb: skyscraperThumb, load: () => import('./skyscraper/index.js') },
  coworking: { name: 'Co-working space', blurb: 'warehouse co-working space, three-ink risograph', thumb: coworkingThumb, load: () => import('./coworking/index.js') },
};
export const DEFAULT_SCENE = 'nightshift';

/** A scene by id (unknown ids fall back to the default), with its id and alias map filled in. */
export async function loadScene(id: string): Promise<Scene<unknown>> {
  const key = SCENES[id] ? id : DEFAULT_SCENE;
  const mod = (await SCENES[key]!.load()).default as SceneModule<unknown>;
  // a JavaScript scene may keep its aliases inside `shots._alias`
  const { _alias, ...rest } = mod.shots as Anchors & { _alias?: Record<string, string> };
  const shots = rest as Record<string, Anchor> as Anchors;
  return { ...mod, shots, id: key, alias: { ...(_alias || {}), ...(mod.alias || {}) } };
}
