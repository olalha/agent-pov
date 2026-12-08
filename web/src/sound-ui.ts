// Sound as layers: the room's ambience, its effects, and the dev's voice, on top of one another (music is its own
// control, the ♪ button). A three-step choice, Ambience · + Effects · + Voice, so the dev is easy to mute at the
// start and anytime; the balance of each layer is in Settings. Sound on or off is its own switch, at the top of the same pop-up.
import { setting, setSetting } from './settings.ts';
import { skinChrome } from './home/skins.ts';
import { uiSound } from './ui-sound.ts';
import { placePop } from './pop.ts';

export type Layers = 'ambience' | 'effects' | 'voice';
export const LAYERS: Array<[Layers, string]> = [['ambience', 'Ambience'], ['effects', '+ Effects'], ['voice', '+ Voice']];
/** The one line that says where the rest is. */
export const SOUND_NOTE = 'Music has its own ♪ button; the levels are in Settings → Sound.';
/** How loud each layer plays at a choice (multiplies its volume). */
export const layerGain = (l: Layers): { effects: number; voice: number } => ({ effects: l === 'ambience' ? 0 : 1, voice: l === 'voice' ? 1 : 0 });

/** The level in plain words (one line under the steps). */
export const LEVEL_TEXT: Record<Layers, string> = { ambience: 'Ambience only, no effects or voice', effects: 'Ambience and effects, no voice', voice: 'Ambience, effects and the voice' };
/** The sound level: three steps that stack, like a signal meter (choosing one fills every step up to it), with a
 *  plain line saying the level. The same control everywhere (the pop-up, the choice step, Zen); ←/→ moves the level. */
export const layerPicks = (cls = ''): string => {
  const cur = setting('layers'), k = LAYERS.findIndex(([id]) => id === cur);
  return `<div class="ladder ${cls}" role="radiogroup" aria-label="Sound level">
    <div class="steps">${LAYERS.map(([id, label], i) => `<button type="button" class="step" data-layers="${id}" role="radio" aria-checked="${i === k}" data-on="${i <= k}" style="--h:${(i + 1) / 3}" tabindex="${i === k ? 0 : -1}"><span class="bar" aria-hidden="true"></span><span class="lbl">${label}</span></button>`).join('')}</div>
    <p class="level reserve"><span class="live">${LEVEL_TEXT[cur]}</span>${Object.values(LEVEL_TEXT).map(t => `<span class="ghost" aria-hidden="true">${t}</span>`).join('')}</p>
  </div>`;
};
function paint(l: Element): void {
  const cur = setting('layers'), k = LAYERS.findIndex(([id]) => id === cur);
  l.querySelectorAll<HTMLElement>('.step').forEach((b, i) => { b.setAttribute('aria-checked', String(i === k)); b.dataset.on = String(i <= k); b.tabIndex = i === k ? 0 : -1; });
  const live = l.querySelector<HTMLElement>('.level .live'); if (live) live.textContent = LEVEL_TEXT[cur];
}
export function wireLayerPicks(root: ParentNode): void {
  root.querySelectorAll<HTMLElement>('.ladder').forEach(l => {
    const steps = [...l.querySelectorAll<HTMLElement>('.step')];
    const set = (id: Layers) => { setSetting('layers', id); paint(l); };
    steps.forEach(b => { b.onclick = () => set(b.dataset.layers as Layers); });
    l.onkeydown = (e) => {
      const d = e.key === 'ArrowRight' || e.key === 'ArrowUp' ? 1 : e.key === 'ArrowLeft' || e.key === 'ArrowDown' ? -1 : 0;
      if (!d) return;
      e.preventDefault();
      const k = Math.max(0, Math.min(LAYERS.length - 1, LAYERS.findIndex(([id]) => id === setting('layers')) + d));
      set(LAYERS[k]![0]); steps[k]!.focus();
    };
  });
}

/** The pop-up beside the sound button: on or off, the layers, and the note. Returns open(button). */
export function soundPanel(toggle: () => boolean, isOn: () => boolean): (button: HTMLElement) => void {
  const pop = document.createElement('div');
  pop.id = 'sound-pop'; pop.hidden = true; pop.setAttribute('role', 'dialog'); pop.setAttribute('aria-label', 'Sound');
  document.body.appendChild(pop);
  let opener: HTMLElement | null = null;
  const render = () => {
    pop.innerHTML = `<div class="row"><button type="button" data-act="onoff" aria-pressed="${isOn()}">${isOn() ? 'Sound: on' : 'Sound: off'}</button></div>
      ${layerPicks()}<p class="np">${SOUND_NOTE}</p>`;
    pop.querySelector<HTMLElement>('[data-act=onoff]')!.onclick = () => { toggle(); render(); };
    wireLayerPicks(pop);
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
