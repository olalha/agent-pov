// The room's time: the viewer's real time (the default), or a time they fix (HH:MM, kept until changed, the
// menu included): a preset for each light the scenes draw, or any minute on the scrubber. The room's light,
// the sky and every clock follow it; a change shows through the blink. The
// words the dev says never name a time either way (time-neutral content). A small chip beside ♪ opens it.
import { setting, setSetting } from './settings.ts';
import { skinChrome } from './home/skins.ts';
import { uiSound } from './ui-sound.ts';
import { placePop } from './pop.ts';
import type { Tod } from './scenes/types.ts';

/** The time the room shows now: the real time, or today at the fixed hour (it doesn't move). */
export function roomNow(): Date {
  const c = setting('clock'), m = /^(\d{1,2}):(\d{2})$/.exec(String(c));
  if (!m) return new Date();
  const d = new Date(); d.setHours(Number(m[1]), Number(m[2]), 0, 0); return d;
}
/** The chip's label: "Now" (real time) or the fixed time. */
export const timeLabel = (): string => (/^\d{1,2}:\d{2}$/.test(String(setting('clock'))) ? String(setting('clock')) : 'Now');
export const TIME_ICON = '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="square" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/></svg>';

/** The light the scenes draw at an hour: dawn 5–7, day 7–17, evening 17–20, night otherwise. */
export function todFor(hour: number): Tod {
  return hour >= 5 && hour < 7 ? 'dawn' : hour >= 7 && hour < 17 ? 'day' : hour >= 17 && hour < 20 ? 'evening' : 'night';
}
/** The presets: the lights the scenes draw (todFor above), each at an hour well inside its band. */
export const TIME_PRESETS: Array<{ id: Tod; label: string; at: string }> = [
  { id: 'dawn', label: 'Dawn', at: '06:00' }, { id: 'day', label: 'Day', at: '13:00' },
  { id: 'evening', label: 'Evening', at: '18:30' }, { id: 'night', label: 'Night', at: '23:30' },
];
const LIGHT_WORD: Record<Tod, string> = { dawn: 'dawn light', day: 'daylight', evening: 'evening light', night: 'night' };
const hhmm = (min: number) => `${String(Math.floor(min / 60) % 24).padStart(2, '0')}:${String(min % 60).padStart(2, '0')}`;
const minutesOf = (at: string) => { const m = /^(\d{1,2}):(\d{2})$/.exec(at); return m ? Number(m[1]) * 60 + Number(m[2]) : 0; };

/** The pop-up, built once; returns open(button) that toggles it next to that button. */
export function timePanel(): (button: HTMLElement) => void {
  const pop = document.createElement('div');
  pop.id = 'time-pop'; pop.hidden = true; pop.setAttribute('role', 'dialog'); pop.setAttribute('aria-label', 'Time of day');
  document.body.appendChild(pop);
  let opener: HTMLElement | null = null, settle = 0;
  const render = () => {
    const fixed = /^\d{1,2}:\d{2}$/.test(String(setting('clock')));
    const now = new Date(), at = fixed ? String(setting('clock')).padStart(5, '0') : hhmm(now.getHours() * 60 + now.getMinutes());
    const min = minutesOf(at), preset = fixed ? TIME_PRESETS.find(p => p.at === at)?.id : undefined;
    pop.innerHTML = `<p class="np">The room's time: its light, the sky, the clocks.</p>
      <div class="presets" role="radiogroup" aria-label="Time">
        <button type="button" data-at="real" role="radio" aria-checked="${!fixed}">Now</button>
        ${TIME_PRESETS.map(p => `<button type="button" data-at="${p.at}" role="radio" aria-checked="${preset === p.id}">${p.label}</button>`).join('')}
      </div>
      <label class="scrub"><span class="read" aria-hidden="true"><b>${at}</b> · ${fixed ? LIGHT_WORD[todFor(Math.floor(min / 60))] : 'real time'}</span>
        <input type="range" min="0" max="1435" step="5" value="${min - (min % 5)}" aria-label="Time of day" aria-valuetext="${at}"></label>`;
    for (const b of pop.querySelectorAll<HTMLElement>('[data-at]')) b.onclick = () => { setSetting('clock', b.dataset.at!); render(); pop.querySelector<HTMLElement>(`[data-at="${b.dataset.at}"]`)?.focus(); };
    // the scrubber: the readout follows while it moves; the room changes once it rests (one blink, not one per step)
    const range = pop.querySelector<HTMLInputElement>('input')!, read = pop.querySelector<HTMLElement>('.read')!;
    const show = () => { const m = Number(range.value), t = hhmm(m); read.innerHTML = `<b>${t}</b> · ${LIGHT_WORD[todFor(Math.floor(m / 60))]}`; range.setAttribute('aria-valuetext', t); return t; };
    range.oninput = () => { show(); clearTimeout(settle); };
    range.onchange = () => { const t = show(); clearTimeout(settle); settle = window.setTimeout(() => { if (String(setting('clock')) !== t) { setSetting('clock', t); render(); pop.querySelector<HTMLElement>('input')?.focus(); } }, 450); };
  };
  const close = () => { pop.hidden = true; opener?.setAttribute('aria-expanded', 'false'); uiSound('close'); };
  document.addEventListener('pointerdown', (e) => { if (!pop.hidden && !pop.contains(e.target as Node) && !opener?.contains(e.target as Node)) close(); }, true);
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !pop.hidden) { e.stopPropagation(); close(); opener?.focus(); } }, true);
  return (button) => {
    if (!pop.hidden && opener === button) { close(); return; }
    opener = button; skinChrome(pop); render();
    placePop(pop, button);
    button.setAttribute('aria-expanded', 'true'); uiSound('open');
    pop.querySelector<HTMLElement>('button')?.focus();
  };
}
