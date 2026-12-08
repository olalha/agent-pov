// Which scene a visit uses. Mode 'one': the chosen scene. 'some' and 'shuffle': a
// scene drawn when the visit starts (a fresh page load) from the chosen few or from all, never the one
// the last visit had when there is another; it holds for the whole visit. Nothing changes on a timer:
// mid-visit the scene changes only when the viewer picks one.
import type { SceneMode } from '../settings.ts';

/** The scene a first visit always opens in (no scene saved in this browser yet). */
export const FIRST_SCENE = 'nightshift';

/** held: a scene the viewer picked by hand in this tab (heldScene): it stays for the tab, a reload or a link opened in it
 *  included; a fresh tab draws again. */
export function visitScene(ids: string[], mode: SceneMode, chosen: string, few: string[], rand: () => number = Math.random, first = false, held: string | null = null): string {
  if (!ids.length) throw new Error('no scenes');
  if (held && ids.includes(held)) return held;
  if (first) return ids.includes(FIRST_SCENE) ? FIRST_SCENE : ids[0]!;
  if (mode === 'one') return ids.includes(chosen) ? chosen : ids[0]!;
  const pool = mode === 'some' ? few.filter(id => ids.includes(id)) : ids;
  const from = pool.length ? pool : ids;
  const fresh = from.length > 1 ? from.filter(id => id !== chosen) : from;
  return fresh[Math.min(fresh.length - 1, Math.floor(rand() * fresh.length))]!;
}

export const MODE_LABEL: Record<SceneMode, string> = { one: 'One', some: 'A few', shuffle: 'Shuffle' };
/** What each mode does, and what a tap on a scene does in it (Menu → Scenes). */
export const MODE_HINT: Record<SceneMode, string> = {
  one: 'The same scene every visit. Tap a scene to switch to it, now and from then on.',
  some: 'One of the ticked scenes each visit; it never changes by itself while you watch. Tick the ones to pick from, or tap a scene to switch to it now.',
  shuffle: 'Any scene, a new one each visit; it never changes by itself while you watch. Tap a scene to switch to it now.',
};

/** The tab's hand-picked scene (sessionStorage: this tab only; unavailable storage holds nothing). */
const HELD_KEY = 'agent-pov.scene-picked';
export function heldScene(store: Pick<Storage, 'getItem'> | null = typeof sessionStorage === 'undefined' ? null : sessionStorage): string | null {
  try { return store?.getItem(HELD_KEY) ?? null; } catch { return null; }
}
export function holdScene(id: string, store: Pick<Storage, 'setItem'> | null = typeof sessionStorage === 'undefined' ? null : sessionStorage): void {
  try { store?.setItem(HELD_KEY, id); } catch { /* private window: the pick holds for this page only */ }
}
