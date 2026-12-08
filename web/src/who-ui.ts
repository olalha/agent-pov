// Who is at the desk: the personality, the voice and the swearing, one tap from the watch bar (the demo and a live
// follow; a saved replay plays as recorded, so it has no such button). The button's face shows the personality now.
// The same choices as Pick the dev before an episode (remembered per browser; Settings has the swearing too, not the
// other two); a change takes effect from the next line.
import { setting, setSetting, onSettings, type Swear } from './settings.ts';
import { skinChrome } from './home/skins.ts';
import { voices, voiceNow } from './voices.ts';
import { uiSound } from './ui-sound.ts';
import { placePop } from './pop.ts';
import { personaLabel } from './words.ts';
import { esc } from './home/api.ts';

const face = (mouth: string, brows: string) => `<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="square" aria-hidden="true"><circle cx="12" cy="12" r="9"/>${brows}<path d="M9 10h0.01M15 10h0.01" stroke-width="2.6"/>${mouth}</svg>`;
/** The button's icon: a frown with slanted brows (the grumpy one) or a smile (the happy one). */
export const whoIcon = (persona: string): string => (persona === 'happy'
  ? face('<path d="M8.5 14.5q3.5 3 7 0"/>', '')
  : face('<path d="M8.5 16.5q3.5-2.6 7 0"/>', '<path d="M7.5 7.5l3 1.3M16.5 7.5l-3 1.3"/>'));
const PERSONAS: Array<[string, string]> = ['happy', 'grumpy'].map(p => [p, personaLabel(p)]);
// voices by name only (voices.ts: the server's list): the voice is the dev's, and the dev is never gendered
const voiceOpts = (): Array<[string, string]> => voices().library.map(v => [v.id, v.label]);
/** Swearing, as Settings and Pick the dev name it. */
const SWEARING: Array<[Swear, string]> = [['on', 'On'], ['bleep', 'Bleeped'], ['off', 'Off']];
type Key = 'persona' | 'voice' | 'swear';

/** The pop-up, built once; returns open(button) that toggles it next to that button. Keeps the button's face and name current. */
export function whoPanel(button: HTMLElement): (button: HTMLElement) => void {
  const pop = document.createElement('div');
  pop.id = 'who-pop'; pop.hidden = true; pop.setAttribute('role', 'dialog'); pop.setAttribute('aria-label', 'Personality, voice and swearing');
  document.body.appendChild(pop);
  let opener: HTMLElement | null = null;
  const sync = () => { const p = String(setting('persona')); button.innerHTML = `${whoIcon(p)}<span class="who-name">${personaLabel(p)}</span>`; button.setAttribute('aria-label', `Personality: ${personaLabel(p).toLowerCase()} (change)`); button.title = `${personaLabel(p)} · change`; };
  const now = (key: Key) => (key === 'voice' ? voiceNow(String(setting('persona')), String(setting('voice'))) : String(setting(key)));
  const group = (name: string, key: Key, opts: Array<[string, string]>) => `<p class="np">${name}</p><div class="row" role="radiogroup" aria-label="${name}">${opts.map(([v, t]) => `<button type="button" role="radio" data-key="${key}" data-v="${v}" aria-checked="${now(key) === v}" aria-label="${esc(t)}">${esc(t)}</button>`).join('')}</div>`;
  const render = () => {
    pop.innerHTML = `${group('Personality', 'persona', PERSONAS)}${group('Voice', 'voice', voiceOpts())}${group('Swearing', 'swear', SWEARING)}<p class="np dim">Changes from the next line.</p>`;
    pop.querySelectorAll<HTMLButtonElement>('[data-key]').forEach((b) => { b.onclick = () => { setSetting(b.dataset.key as Key, b.dataset.v as never); render(); pop.querySelector<HTMLElement>(`[data-key=${b.dataset.key}][data-v=${b.dataset.v}]`)?.focus(); }; });
  };
  onSettings((name) => { if (name === 'persona') sync(); if ((name === 'persona' || name === 'voice' || name === 'swear') && !pop.hidden) render(); });
  sync();
  // arrows move between its buttons
  pop.addEventListener('keydown', (e) => {
    if (!e.key.startsWith('Arrow')) return;
    const bs = [...pop.querySelectorAll<HTMLElement>('button')], at = bs.indexOf(document.activeElement as HTMLElement);
    e.preventDefault(); bs[at < 0 ? 0 : (at + (e.key === 'ArrowDown' || e.key === 'ArrowRight' ? 1 : bs.length - 1)) % bs.length]!.focus();
  });
  const close = () => { pop.hidden = true; opener?.setAttribute('aria-expanded', 'false'); uiSound('close'); };
  document.addEventListener('pointerdown', (e) => { if (!pop.hidden && !pop.contains(e.target as Node) && !opener?.contains(e.target as Node)) close(); }, true);
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !pop.hidden) { e.stopPropagation(); close(); opener?.focus(); } }, true);
  return (btn) => {
    if (!pop.hidden && opener === btn) { close(); return; }
    opener = btn; skinChrome(pop); render();
    placePop(pop, btn);
    btn.setAttribute('aria-expanded', 'true'); uiSound('open');
    pop.querySelector<HTMLElement>('[aria-checked=true]')?.focus();
  };
}
