// Changing the scene is a blink, the same in the menu and mid-episode, by one controller
// (cover.ts): 1. the lids close over the WHOLE viewport, every UI layer included; 2. the scene, the
// menu's skin and its text swap while it is fully covered; 3. the new scene draws its first frames
// (built and prewarmed first if it wasn't warm: the eyes stay shut, rubbed); 4. the lids open. Nothing
// changes while any part of the screen shows. Mid-episode the laptop, the narration and the sound carry
// on: only the room changes. Desktop keeps the next 2 scenes warm, phones 1.
import { uiSound } from './ui-sound.ts';
import { SCENES } from './scenes/index.ts';
import { isPhoneLayout } from './shell.ts';
import { screenCover, frames } from './cover.ts';
import type { Cover } from './cover.ts';
import { setSetting } from './settings.ts';
import { holdScene } from './home/scene-pick.ts';
import type { WatchView } from './watch.ts';
import type { SceneSet } from './stage.ts';

const wait = (ms: number) => new Promise<void>(r => setTimeout(r, ms));

export class SceneSwitcher {
  view: WatchView; cover: Cover;
  private warm = new Map<string, SceneSet>();
  private busy: Promise<void> | null = null;
  /** Called after each swap, before the eyes open (the menu re-skins, frames its still shot). */
  onSwap: (id: string) => void = () => {};

  constructor(view: WatchView) {
    this.view = view;
    this.cover = screenCover();
  }
  get current(): string { return this.view.stage.skin.id; }
  get switching(): boolean { return !!this.busy; }

  /** The blink to scene `id`; the choice is remembered (the scene now, and the one mode 'one' keeps). */
  async to(id: string): Promise<void> {
    if (this.busy || id === this.current || !SCENES[id]) return;
    const st = this.view.stage;
    this.busy = (async () => {
      uiSound('switch');
      await this.cover.close(200);                       // 1. the whole viewport covered
      let set = this.warm.get(id);
      if (!set) {
        this.cover.rub(true);                            // not ready: the eyes stay shut, rubbed, while it builds
        st.veiled = true;                                // the room behind the shut eyes isn't drawn meanwhile
        try { set = await st.buildSet(id); await st.prewarm(set, 2); } finally { st.veiled = false; }
      }
      const old = st.set;                                // 2. everything swaps while covered
      st.useSet(set);
      // the stage's size follows the new scene now, behind the cover (a pixel scene's whole-pixel snap, or none), never
      // later at an unrelated moment such as the start of an episode
      this.view.relayout();
      this.warm.delete(id);
      this.keep(old);
      this.view.player.sceneChanged();
      setSetting('scene', id); holdScene(id); // a hand pick holds for this tab
      this.onSwap(id);
      await frames(3);                                   // 3. the new scene's first frames are drawn
      await wait(80);
      await this.cover.open(320);                        // 4. open
    })();
    try { await this.busy; } finally { this.busy = null; }
  }
  /** The blink around a change to the scene as it is (the room's time): covered, changed, opened. */
  async blink(change: () => void): Promise<void> {
    if (this.busy) return;
    this.busy = (async () => { uiSound('switch'); await this.cover.close(200); change(); await frames(3); await wait(80); await this.cover.open(320); })();
    try { await this.busy; } finally { this.busy = null; }
  }
  private keep(set: SceneSet): void {
    this.warm.set(set.skin.id, set);
    const max = isPhoneLayout() ? 1 : 2;
    for (const [k, s] of this.warm) { if (this.warm.size <= max) break; this.warm.delete(k); this.view.stage.disposeSet(s); }
  }
  /** Build and warm the next scenes in `order` (desktop 2, phones 1); stops when `stop()` says so. */
  async prewarm(order: string[] = Object.keys(SCENES), stop: () => boolean = () => false): Promise<void> {
    const cur = order.indexOf(this.current), max = isPhoneLayout() ? 1 : 2;
    for (let k = 1; k < order.length && this.warm.size < max; k++) {
      const id = order[(Math.max(0, cur) + k) % order.length]!;
      if (id === this.current || this.warm.has(id) || stop() || this.busy) continue;
      const set = await this.view.stage.buildSet(id);
      if (stop() || this.warm.has(id) || id === this.current) { this.view.stage.disposeSet(set); return; }
      await this.view.stage.prewarm(set, 2);
      if (stop() || this.warm.has(id) || id === this.current) { this.view.stage.disposeSet(set); return; }
      this.warm.set(id, set);
    }
  }
}
