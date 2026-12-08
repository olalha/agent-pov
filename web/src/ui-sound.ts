// Interface sounds: subtle, on their own volume (Settings → Sound → Interface). A part of the page says
// what happened ("move", "select", "open"…) and the audio engine plays that moment's sound, if it has one.
// Kept simple: a typing tick to move, a click to choose (or the moment's own recording, ui_<moment>, where there is
// one: choosing and entering have theirs); the rest is silent.
export type UiMoment = 'move' | 'select' | 'open' | 'close' | 'switch' | 'wake' | 'enter' | 'leave';

/** Each moment's sound (names from the sound manifest) and how loud, before the Interface volume. */
export const UI_SOUNDS: Record<UiMoment, { sound: string; gain: number } | null> = {
  move: { sound: 'type_tick_3', gain: 0.35 },
  select: { sound: 'click', gain: 0.5 },
  // kept simple on purpose: these moments stay silent
  open: null,
  close: null,
  switch: null,
  wake: null,
  enter: { sound: 'ui_enter', gain: 0.6 },
  leave: null,
};

/** A moment's own interface recording (ui_<moment>) wins over the reused sound; null: silent. */
export const uiSoundName = (moment: UiMoment, has: (n: string) => boolean): { sound: string; gain: number } | null => (has(`ui_${moment}`) ? { sound: `ui_${moment}`, gain: 0.6 } : UI_SOUNDS[moment]);

/** Say that an interface moment happened (the audio engine, once unlocked, plays it). */
export function uiSound(moment: UiMoment): void {
  document.dispatchEvent(new CustomEvent<UiMoment>('pov-ui', { detail: moment }));
}
