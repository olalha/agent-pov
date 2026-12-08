// Full screen, the standard API and WebKit's own (older Safari has only the prefixed one), in one place (pure: any
// document-like object; tests use a fake). Zen asks for full screen as it starts; leaving Zen gives back only the full
// screen Zen took (one the viewer chose before stays on).
export interface FullDoc {
  fullscreenElement?: Element | null; webkitFullscreenElement?: Element | null;
  exitFullscreen?: () => Promise<void>; webkitExitFullscreen?: () => Promise<void> | void;
}
export interface FullEl { requestFullscreen?: () => Promise<void>; webkitRequestFullscreen?: () => Promise<void> | void }
/** Both events: a change in either API lays the page out again and lets Zen hear an Esc the browser kept. */
export const FULL_EVENTS = ['fullscreenchange', 'webkitfullscreenchange'] as const;
export const isFull = (d: FullDoc): boolean => !!(d.fullscreenElement || d.webkitFullscreenElement);
/** Full screen now (inside the tap, as browsers require). True: this call took it (it wasn't on before). */
export function enterFull(el: FullEl, d: FullDoc): boolean {
  if (isFull(d)) return false;
  const p = (el.requestFullscreen || el.webkitRequestFullscreen)?.call(el);
  (p as Promise<void> | undefined)?.catch?.(() => {});
  return true;
}
/** Leave full screen if it is on (either API). */
export function exitFull(d: FullDoc): void {
  if (!isFull(d)) return;
  const p = (d.exitFullscreen || d.webkitExitFullscreen)?.call(d);
  (p as Promise<void> | undefined)?.catch?.(() => {});
}
