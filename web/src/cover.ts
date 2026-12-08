// The scene change's cover: ONE controller for the whole viewport, above every UI
// layer (the menu, its panels, the watch bar, pop-ups, Settings). It closes like eyelids (two lids that
// overlap at the middle, so they meet with no gap at any aspect ratio), then a solid fill makes the cover
// total; only then may anything change; it opens once the new scene has drawn its first frames.
// The lids move by transform only (the compositor), so they keep moving while a cold build blocks the page.
export interface Cover {
  /** Close; resolves when the whole viewport is covered (the lids met, the fill is on). */
  close(ms?: number): Promise<void>;
  /** Open; resolves when the lids are out of sight. */
  open(ms?: number): Promise<void>;
  /** The eyes stay shut a while longer (a cold build): a slow rub of the lids, still fully covering. */
  rub(on: boolean): void;
  readonly covered: boolean;
}

const frames = (n: number) => new Promise<void>((done) => { const step = () => (n-- <= 0 ? done() : requestAnimationFrame(step)); requestAnimationFrame(step); });
/** Waits for the lids' transition (or the time it should take, if no event comes: reduced motion, a hidden tab). */
function moved(el: HTMLElement, ms: number): Promise<void> {
  return new Promise((done) => {
    let left = 2; const t = setTimeout(done, ms + 80);
    const end = (e: TransitionEvent) => { if (e.propertyName !== 'transform') return; if (--left === 0) { clearTimeout(t); el.removeEventListener('transitionend', end); done(); } };
    el.addEventListener('transitionend', end);
  });
}

export function screenCover(): Cover {
  const el = document.createElement('div');
  el.id = 'cover'; el.setAttribute('aria-hidden', 'true');
  el.innerHTML = '<i class="lid top"></i><i class="lid bot"></i><i class="fill"></i>';
  document.body.appendChild(el);
  let covered = false;
  return {
    get covered() { return covered; },
    async close(ms = 200) {
      el.style.setProperty('--lid-ms', `${ms}ms`);
      const done = moved(el, ms);
      el.classList.add('shut');
      await done;
      el.classList.add('covered'); // the fill: nothing of the page shows, whatever the lids' edges do
      await frames(1);
      covered = true;
    },
    async open(ms = 320) {
      covered = false;
      el.classList.remove('covered', 'rub');
      el.style.setProperty('--lid-ms', `${ms}ms`);
      const done = moved(el, ms);
      el.classList.remove('shut');
      await done;
    },
    rub(on) { el.classList.toggle('rub', on); },
  };
}
export { frames };
