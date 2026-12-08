// Keep a clip (the Library's Clips): while a saved view replays, its "…" menu opens a small panel with
// the start and the end (sliders on the replay's time, the last half-minute up to now at first) and a name.
// Saved on the server as a time range on that view's replay; the Library plays, renames and forgets it.
import { skinChrome } from './home/skins.ts';
import { uiSound } from './ui-sound.ts';
import { placePop } from './pop.ts';

const fmt = (t: number) => `${Math.floor(t / 60)}:${String(Math.floor(t % 60)).padStart(2, '0')}`;

export interface ClipHost { session(): string | null; view(): number | null; now(): number; duration(): number; toast(text: string): void }
/** The panel, built once; returns open(button). */
export function clipPanel(host: ClipHost): (button: HTMLElement) => void {
  const pop = document.createElement('div');
  pop.id = 'clip-pop'; pop.hidden = true; pop.setAttribute('role', 'dialog'); pop.setAttribute('aria-label', 'Keep a clip');
  document.body.appendChild(pop);
  let opener: HTMLElement | null = null;
  const render = () => {
    const d = Math.max(1, host.duration()), now = Math.min(d, host.now()), start = Math.max(0, now - 30);
    pop.innerHTML = `<p class="np">Keep a clip of this replay, in the Library.</p>
      <label class="rng">From <input type="range" data-k="from" min="0" max="${d.toFixed(1)}" step="0.5" value="${start.toFixed(1)}"><output>${fmt(start)}</output></label>
      <label class="rng">To <input type="range" data-k="to" min="0" max="${d.toFixed(1)}" step="0.5" value="${now.toFixed(1)}"><output>${fmt(now)}</output></label>
      <label class="nm">Name <input type="text" maxlength="80" value="Clip at ${fmt(start)}" spellcheck="false"></label>
      <p class="np msg" aria-live="polite"></p>
      <div class="row"><button type="button" data-act="save">Keep it</button><button type="button" data-act="cancel">Cancel</button></div>`;
    const from = pop.querySelector<HTMLInputElement>('[data-k=from]')!, to = pop.querySelector<HTMLInputElement>('[data-k=to]')!, msg = pop.querySelector<HTMLElement>('.msg')!;
    const out = () => { (from.nextElementSibling as HTMLOutputElement).value = fmt(Number(from.value)); (to.nextElementSibling as HTMLOutputElement).value = fmt(Number(to.value)); };
    from.oninput = () => { if (Number(from.value) >= Number(to.value)) to.value = String(Math.min(d, Number(from.value) + 1)); out(); };
    to.oninput = () => { if (Number(to.value) <= Number(from.value)) from.value = String(Math.max(0, Number(to.value) - 1)); out(); };
    pop.querySelector<HTMLElement>('[data-act=cancel]')!.onclick = () => close();
    pop.querySelector<HTMLElement>('[data-act=save]')!.onclick = async () => {
      const id = host.session(), view = host.view(), name = pop.querySelector<HTMLInputElement>('.nm input')!.value.trim();
      if (!id || !view) { msg.textContent = 'Only a saved view can keep clips.'; return; }
      if (!name) { msg.textContent = 'Give it a name.'; return; }
      if (Number(to.value) - Number(from.value) > 600) { msg.textContent = 'At most ten minutes.'; return; }
      const r = await fetch('/api/clips', { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id, view, name, start: Number(from.value), end: Number(to.value) }) }).catch(() => null);
      if (!r || !r.ok) { msg.textContent = r ? ((await r.json().catch(() => ({}))) as { error?: string }).error || 'Not kept.' : "The server isn't answering."; return; }
      close(); host.toast('Kept: Library → Clips.');
    };
  };
  const close = () => { pop.hidden = true; opener?.setAttribute('aria-expanded', 'false'); uiSound('close'); };
  document.addEventListener('pointerdown', (e) => { if (!pop.hidden && !pop.contains(e.target as Node) && !opener?.contains(e.target as Node)) close(); }, true);
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !pop.hidden) { e.stopPropagation(); close(); opener?.focus(); } }, true);
  return (btn) => {
    if (!pop.hidden && opener === btn) { close(); return; }
    opener = btn; skinChrome(pop); render();
    placePop(pop, btn);
    btn.setAttribute('aria-expanded', 'true'); uiSound('open');
    pop.querySelector<HTMLElement>('[data-k=from]')?.focus();
  };
}
