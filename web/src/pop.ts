// Where a pop-up opens (the Scenes list, the sound, time, music, voice, clip and "This view" panels): every one
// hangs from the button that opened it, in the bar while watching (the demo, a replay, a live follow, Zen) and in the
// menu's top bar alike.
/**
 * A pop-up beside the button that opened it: below it near the top of the screen, else above it (and above the
 * whole bar it sits in). Sideways it hangs from the button: from the button's left edge for a button in the left half
 * of the screen, from its right edge otherwise, never past either edge nor into a notch's safe area. Taller than the
 * room it has there (a phone held sideways), it scrolls within that room, never off the screen. Placed again
 * while it is open whenever the window changes (a rotation, the full screen on or off). The interface is drawn at a
 * zoom (shell.css --ui-zoom): a length set on the pop-up is in its own zoomed units, so the screen's are divided by it.
 */
export function placePop(pop: HTMLElement, button: HTMLElement): void {
  const z = parseFloat(getComputedStyle(pop).zoom) || 1, px = (v: number) => `${Math.round(v / z)}px`;
  const r = button.getBoundingClientRect(), below = r.top < innerHeight / 2, top = (button.closest('#bar') ?? button).getBoundingClientRect().top;
  pop.style.top = below ? px(r.bottom + 8) : ''; pop.style.bottom = below ? '' : px(innerHeight - top + 8);
  pop.style.setProperty('--pop-room', px(Math.max(120, below ? innerHeight - r.bottom - 16 : top - 16))); // its max-height (home.css)
  pop.hidden = false;
  const css = getComputedStyle(document.documentElement), inset = (v: string) => parseFloat(css.getPropertyValue(v)) || 0; // a notch (shell.css --sal, --sar)
  pop.style.right = '';
  pop.style.left = px(popLeft(innerWidth, { left: r.left, right: r.right }, pop.getBoundingClientRect().width, { left: inset('--sal'), right: inset('--sar') }));
  placed.set(pop, button);
}
/**
 * The pop-up's left edge (screen px): lined up with its button's left edge (a button in the left half of the screen)
 * or with its right edge (the right half), so it opens over the button; kept 8 px inside the screen and clear of the
 * safe-area insets. Wider than the room: the left edge wins.
 */
export function popLeft(screenW: number, button: { left: number; right: number }, popW: number, inset: { left?: number; right?: number } = {}): number {
  const lo = 8 + (inset.left ?? 0), hi = screenW - 8 - (inset.right ?? 0) - popW;
  const want = (button.left + button.right) / 2 < screenW / 2 ? button.left : button.right - popW;
  return Math.max(lo, Math.min(hi, want));
}
/** The pop-ups placed so far, by the button that opened them: an open one is placed again when the window changes. */
const placed = new Map<HTMLElement, HTMLElement>();
if (typeof addEventListener === 'function') {
  addEventListener('resize', () => { for (const [pop, button] of placed) if (!pop.hidden && button.isConnected && button.getClientRects().length) placePop(pop, button); });
}
