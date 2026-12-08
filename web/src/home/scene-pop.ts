// The Scenes control while watching: a list over its button in the bar (pop.ts), in the current scene's
// menu skin; a pick is the blink, and the laptop and the narration carry on. Esc or a click outside closes it.
import { SCENES } from '../scenes/index.ts';
import type { SceneSwitcher } from '../scene-switch.ts';
import { skinFor, applySkin } from './skins.ts';
import { esc } from './api.ts';
import { placePop } from '../pop.ts';

export function sceneMenu(switcher: SceneSwitcher): (button: HTMLElement) => void {
  const pop = document.createElement('div');
  pop.id = 'scene-pop'; pop.hidden = true; pop.setAttribute('role', 'dialog'); pop.setAttribute('aria-label', 'Scenes');
  document.body.appendChild(pop);
  let opener: HTMLElement | null = null;
  const close = () => { if (pop.hidden) return; pop.hidden = true; opener?.setAttribute('aria-expanded', 'false'); opener?.focus(); };
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !pop.hidden) { e.preventDefault(); e.stopPropagation(); close(); } }, true);
  document.addEventListener('pointerdown', (e) => { if (!pop.hidden && !pop.contains(e.target as Node) && e.target !== opener && !opener?.contains(e.target as Node)) close(); }, true);
  const draw = () => {
    applySkin(pop, skinFor(switcher.current));
    pop.innerHTML = `<h2>Scenes</h2>${Object.entries(SCENES).map(([id, s]) => `<button type="button" data-scene="${esc(id)}" aria-current="${id === switcher.current}"><img src="${esc(s.thumb)}" alt="" width="56" height="42">${esc(s.name)}</button>`).join('')}
      <p>The laptop and the voice carry on; only the room changes. One, a few or shuffle: Scenes in the menu.</p>`;
    pop.querySelectorAll<HTMLElement>('[data-scene]').forEach((b) => { b.onclick = async () => { close(); await switcher.to(b.dataset.scene!); }; });
  };
  return (button) => {
    if (!pop.hidden) { close(); return; }
    opener = button; draw(); placePop(pop, button); button.setAttribute('aria-expanded', 'true');
    pop.querySelector<HTMLElement>('[aria-current=true]')?.focus();
  };
}
