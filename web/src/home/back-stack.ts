// The browser's history as the app's own back (a phone's back gesture, the browser's Back): each layer the viewer
// opens gets a history entry, so Back closes the top one and the next Back the one under it, and from the menu
// Back leaves the app (the menu is the base entry: nothing is ever pushed under it, so there is no trap).
//   screen    a menu screen other than the main one (Watch my agent, Pick the dev, the Library, Scenes)
//   episode   watching (the demo, a session, a replay, Zen); one started from a menu screen takes that screen's entry
//   settings  the Settings panel, over either
// A layer closed inside the app (its Back, Esc, a replay's end) takes its entry with it (history.back()); until the
// browser has gone back, a new layer waits, so its entry is never the one taken. Pure (a history object is passed
// in): tested in web/tests/back-stack.test.ts.
export type Layer = 'screen' | 'episode' | 'settings';
export interface HistoryLike { readonly state: unknown; pushState(s: unknown, t: string, u?: string | null): void; replaceState(s: unknown, t: string, u?: string | null): void; back(): void; go(n: number): void }

export class BackStack {
  /** The layers open above the base entry, bottom first. */
  layers: Layer[] = [];
  /** The browser's Back brought the viewer out of a layer: the app closes it (its Settings panel, the menu screen, the episode). */
  onBack: (l: Layer) => void = () => {};
  private going = 0; // backs this stack started that the browser hasn't done yet
  private queue: Array<() => void> = [];
  private timer: ReturnType<typeof setTimeout> | undefined;
  /** The address the first layer opens at (a deep link's own), when the base entry was made the menu. */
  private first: string | null = null;
  private h: HistoryLike;
  constructor(h: HistoryLike) { this.h = h; }

  /** The page loaded: its entry is the base. `deep`: the address of a deep link, which is given to the layer it opens
   *  (its entry above a base that is the menu, '/'), so Back from it lands on the menu. */
  start(deep: string | null = null): void {
    this.layers = [];
    if (deep) { this.h.replaceState({ pov: 0 }, '', '/'); this.first = deep; } else this.h.replaceState({ pov: 0 }, '');
  }
  private st() { return { pov: this.layers.length, layer: this.layers.at(-1) ?? null }; }
  /** A layer opens (`url`: its address; else the current one). The same layer again only updates the address. */
  open(l: Layer, url?: string): void {
    if (this.going) { this.queue.push(() => this.open(l, url)); return; }
    const u = url ?? this.first ?? undefined; this.first = null;
    const top = this.layers.at(-1);
    if (top === l) { if (u) this.h.replaceState(this.st(), '', u); return; }
    if (l === 'episode' && top === 'screen') { this.layers[this.layers.length - 1] = 'episode'; this.h.replaceState(this.st(), '', u); return; }
    this.layers.push(l); this.h.pushState(this.st(), '', u);
  }
  /** A layer closed inside the app: its entry goes too. False: it wasn't the top one (the browser already went back). */
  closed(l: Layer): boolean {
    if (this.going) { this.queue.push(() => this.closed(l)); return true; }
    if (this.layers.at(-1) !== l) return false;
    this.layers.pop(); this.going++;
    clearTimeout(this.timer); this.timer = setTimeout(() => this.settle(), 1500); // never wait for ever on a browser that didn't go back
    this.h.back();
    return true;
  }
  private settle(): void {
    this.going = 0; clearTimeout(this.timer);
    const q = this.queue; this.queue = [];
    for (const f of q) f();
  }
  /** The browser went back (or forward): `state` is the entry it landed on. */
  popped(state: unknown): void {
    const d = typeof (state as { pov?: unknown } | null)?.pov === 'number' ? (state as { pov: number }).pov : 0;
    if (this.going && d === this.layers.length) { this.going--; if (!this.going) this.settle(); return; } // the back this stack asked for
    if (d > this.layers.length) { this.going++; this.h.go(this.layers.length - d); return; } // Forward: no layer to bring back, so back to where the app is
    while (this.layers.length > d) this.onBack(this.layers.pop()!);
  }
}

/** The page's one stack, on the real history. */
export const nav = new BackStack(typeof history === 'undefined' ? { state: null, pushState() {}, replaceState() {}, back() {}, go() {} } : history);
