// The music control: one small panel, opened from the watch bar (♪) or the menu's Music chip. What plays and its
// credit; music on or off (one switch: off is silence, on plays) and the next track; the volume; the mood, one at a
// time (Auto follows the room and the time of day, Any mood plays them all). Choices are settings, so they stay.
import { uiSound } from './ui-sound.ts';
import { placePop } from './pop.ts';
import { MOODS, type Mood, type Music } from './music.ts';
export { autoMoods } from './music-pick.ts';
import { setting, setSetting, onSettings } from './settings.ts';
import { skinChrome } from './home/skins.ts';
import { esc } from './home/api.ts';

const MOOD_LABEL: Record<Mood, string> = { auto: 'Auto: fits the room and the time', day: 'Day', night: 'Night', space: 'Space', cosy: 'Cosy', focus: 'Focus', cafe: 'Café', synthwave: 'Synthwave', electro: 'Electro', dub: 'Dub', all: 'Any mood' };
export const MUSIC_ICON = '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="square" aria-hidden="true"><path d="M9 18V5l11-2v13"/><circle cx="6" cy="18" r="3"/><circle cx="17" cy="16" r="3"/></svg>';

/** The panel, built once; returns open(button) that toggles it next to that button. */
export function musicPanel(music: Music): (button: HTMLElement) => void {
  const pop = document.createElement('div');
  pop.id = 'music-pop'; pop.hidden = true; pop.setAttribute('role', 'dialog'); pop.setAttribute('aria-label', 'Music');
  document.body.appendChild(pop);
  let opener: HTMLElement | null = null;
  const render = () => {
    const keep = (document.activeElement as HTMLElement | null)?.dataset;
    const focusKey = pop.contains(document.activeElement) ? (keep?.act ? `[data-act=${keep.act}]` : keep?.mood ? `[data-mood=${keep.mood}]` : null) : null;
    const t = music.now();
    const mood = (m: Mood) => `<button type="button" role="radio" data-mood="${m}" aria-checked="${music.mood === m}">${MOOD_LABEL[m]}</button>`;
    pop.innerHTML = `<p class="np" aria-live="polite">${t ? `<b>${esc(t.title)}</b> · ${esc(t.artist)}` : music.on ? 'Starts with the sound' : 'Music is off'}</p>
      <div class="row">
        <button type="button" data-act="onoff" role="switch" aria-checked="${music.on}">${music.on ? 'Music: on' : 'Music: off'}</button>
        <button type="button" data-act="next" ${t ? '' : 'disabled'}>Next track</button>
      </div>
      <label class="vol">Volume <input type="range" min="0" max="1" step="0.05" value="${setting('volMusic')}" aria-label="Music volume"></label>
      <p class="np mood-h" id="mood-h">Mood <span class="dim">· one at a time</span></p>
      <div role="radiogroup" aria-labelledby="mood-h">
        <div class="moods methods">${mood('auto')}${mood('all')}</div>
        <div class="moods genres">${MOODS.filter(m => m !== 'auto' && m !== 'all').map(mood).join('')}</div>
      </div>
      ${t ? `<p class="credit">“${esc(t.title)}” by ${esc(t.artist)}, from the <a href="${esc(t.page)}" target="_blank" rel="noopener">${esc(t.source)}</a> · ${esc(t.licence)}</p>` : ''}`;
    pop.querySelector<HTMLElement>('[data-act=next]')!.onclick = () => music.next();
    pop.querySelector<HTMLElement>('[data-act=onoff]')!.onclick = () => setSetting('music', !music.on);
    pop.querySelectorAll<HTMLElement>('[data-mood]').forEach(b => { b.onclick = () => setSetting('musicMood', b.dataset.mood as Mood); });
    // the music's own volume (the same as Settings → Sound → Music), heard as it moves
    pop.querySelector<HTMLInputElement>('.vol input')!.oninput = (e) => setSetting('volMusic', Number((e.target as HTMLInputElement).value));
    if (focusKey) pop.querySelector<HTMLElement>(focusKey)?.focus();
  };
  music.onChange(() => { if (!pop.hidden) render(); });
  // one music volume, two places: a change in Settings (or from the server) shows here at once, and the
  // other way round (Settings re-reads its rows on every change)
  onSettings((name, v) => {
    const i = pop.querySelector<HTMLInputElement>('.vol input');
    if (name === 'volMusic' && i && document.activeElement !== i) i.value = String(v);
  });
  // arrows move between its buttons; focus stays on the same button after a re-render
  pop.addEventListener('keydown', (e) => {
    if (!e.key.startsWith('Arrow')) return;
    const bs = [...pop.querySelectorAll<HTMLElement>('button:not(:disabled), a[href]')], at = bs.indexOf(document.activeElement as HTMLElement);
    if (!bs.length) return;
    e.preventDefault();
    const d = e.key === 'ArrowDown' || e.key === 'ArrowRight' ? 1 : -1;
    bs[at < 0 ? 0 : (at + d + bs.length) % bs.length]!.focus();
  });
  const close = () => { if (!pop.hidden) uiSound('close'); pop.hidden = true; opener?.setAttribute('aria-expanded', 'false'); };
  document.addEventListener('pointerdown', (e) => { if (!pop.hidden && !pop.contains(e.target as Node) && !opener?.contains(e.target as Node)) close(); }, true);
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !pop.hidden) { e.stopPropagation(); close(); opener?.focus(); } }, true);
  return (button) => {
    if (!pop.hidden && opener === button) { close(); return; }
    opener = button; skinChrome(pop); render();
    placePop(pop, button);
    button.setAttribute('aria-expanded', 'true'); uiSound('open');
    pop.querySelector<HTMLElement>('button:not(:disabled)')?.focus();
  };
}

