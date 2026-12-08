// Player shell, shared by the watch views: the stage's size (Fill / Fit / Original), full screen, the
// keys (Esc = back or close, F = full screen, Space = play) and the Settings panel. Every per-browser choice goes
// through settings.ts; styles are in shell.css.
import { uiSound } from './ui-sound.ts';
import { searchWords, rowMatches } from './set-search.ts';
import { getSettings, setSetting, setting, onSettings } from './settings.ts';
import type { SettingName } from './settings.ts';

// every icon carries its own line style (the text colour), so it reads the same in any button: the menu's
// chips, the watch bar, a pop-up; without it a shape falls back to a solid black fill
const SVG = (d: string) => `<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`;
export const ICONS = {
  back: SVG('<path d="M15 5l-7 7 7 7"/>'),
  gear: SVG('<path d="M10.19 5.24 L10.33 2.55 L13.67 2.55 L13.81 5.24 L15.50 5.94 L17.51 4.14 L19.86 6.49 L18.06 8.50 L18.76 10.19 L21.45 10.33 L21.45 13.67 L18.76 13.81 L18.06 15.50 L19.86 17.51 L17.51 19.86 L15.50 18.06 L13.81 18.76 L13.67 21.45 L10.33 21.45 L10.19 18.76 L8.50 18.06 L6.49 19.86 L4.14 17.51 L5.94 15.50 L5.24 13.81 L2.55 13.67 L2.55 10.33 L5.24 10.19 L5.94 8.50 L4.14 6.49 L6.49 4.14 L8.50 5.94Z" stroke-linejoin="round"/><circle cx="12" cy="12" r="3"/>'), // a cog: eight square teeth round a hub (rays read as a sun)
  full: SVG('<path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5"/>'),
  exitFull: SVG('<path d="M9 4v5H4M15 4v5h5M9 20v-5H4M15 20v-5h5"/>'),
  close: SVG('<path d="M6 6l12 12M18 6L6 18"/>'),
  scenes: SVG('<rect x="3.5" y="4.5" width="17" height="13"/><path d="M12 4.5v13M3.5 11h17M8 21h8"/>'),
  // a speaker as big as its neighbours (the clock, ♪, the cog), with two clear half-round waves; off: a cross instead
  soundOn: SVG('<path d="M2.5 9h4L12 4.5v15L6.5 15h-4z"/><path d="M15 9a3 3 0 010 6M16.5 6a6 6 0 010 12"/>'),
  soundOff: SVG('<path d="M2.5 9h4L12 4.5v15L6.5 15h-4z"/><path d="M15.5 9l6 6M21.5 9l-6 6"/>'),
};

export const isPhoneLayout = (): boolean => matchMedia('(max-width: 640px), (max-aspect-ratio: 4/5)').matches;


// ---------------------------------------------------------------- stage size
// Fill: the whole area, its shape kept between 3:4 and 2.1:1 so every shot stays framed (a wider
// window gets slim side bars). Fit: the biggest 16:9 box. Original: 16:9, 1280 × 720 at most.
// Pixel skins: the stage snaps to whole art pixels (snap() = css px per art pixel, 0 = none).
// Phones size the stage in CSS (body[data-fit]); returns apply() for when the snap changes.
/** A held stage shape (a video export records at its own aspect): width ÷ height, or null. */
let heldAspect: number | null = null;
let relayout: (() => void) | null = null;
export function holdStageAspect(aspect: number | null): void { heldAspect = aspect; relayout?.(); }
export function layoutStage({ area, frame, snap = () => 0 }: { area: HTMLElement; frame: HTMLElement; snap?: () => number }): () => void {
  const apply = () => {
    if (heldAspect) { // the largest box of that shape the area holds
      const W = area.clientWidth || innerWidth, H = area.clientHeight || innerHeight;
      const w = Math.min(W, H * heldAspect), h = w / heldAspect;
      frame.style.width = `${Math.floor(w)}px`; frame.style.height = `${Math.floor(h)}px`;
      return;
    }
    const mode = setting('fit') || 'fill';
    document.body.dataset.fit = mode;
    frame.classList.toggle('boxed', mode !== 'fill');
    const W = area.clientWidth, H = area.clientHeight;
    if (!W || !H) return;
    let w: number, h: number;
    if (mode === 'fill') {
      // the whole window, always: past 2.1:1 or 3:4 the shape the shots are framed for is kept and the
      // frame is cropped (top and bottom, or the sides), never boxed with bars
      w = W; h = H;
      if (w / h > 2.1) h = w / 2.1;
      if (w / h < 0.75 && !isPhoneLayout()) w = h * 0.75; // a phone keeps its own tall shape: the rig frames the laptop for it (no side crop)
    } else {
      w = Math.min(W - 16, (H - 12) * 16 / 9, mode === 'original' ? 1280 : Infinity); h = w * 9 / 16;
    }
    const s = isPhoneLayout() ? 0 : snap(); // a phone's dense screen needs no whole-pixel snap (and a snap that follows the size would nudge it at a hand-off)
    // whole art pixels: Fill rounds up (a pixel cropped, never a bare one), a box rounds down
    if (s >= 1) { const r = mode === 'fill' ? Math.ceil : Math.floor; w = r(w / s) * s; h = r(h / s) * s; }
    frame.style.width = `${Math.floor(w)}px`; frame.style.height = `${Math.floor(h)}px`;
  };
  relayout = apply;
  new ResizeObserver(apply).observe(area);
  matchMedia('(max-width: 640px), (max-aspect-ratio: 4/5)').addEventListener?.('change', apply);
  onSettings((name) => { if (name === 'fit') apply(); });
  apply();
  return apply;
}

// ---------------------------------------------------------------- full screen
type WebkitDoc = Document & { webkitFullscreenEnabled?: boolean; webkitFullscreenElement?: Element; webkitExitFullscreen?: () => Promise<void> };
export interface FullScreen { toggle(): void; isFull(): boolean }
export function fullscreen(el: HTMLElement, btn: HTMLElement): FullScreen {
  const doc = document as WebkitDoc;
  const can = doc.fullscreenEnabled || doc.webkitFullscreenEnabled;
  const isFull = () => !!(doc.fullscreenElement || doc.webkitFullscreenElement);
  if (!can) { document.body.classList.add('no-fullscreen'); return { toggle() {}, isFull }; }
  const sync = () => {
    const on = isFull();
    btn.innerHTML = on ? ICONS.exitFull : ICONS.full;
    btn.setAttribute('aria-label', on ? 'Exit full screen' : 'Full screen');
    btn.title = on ? 'Exit full screen (F)' : 'Full screen (F)';
  };
  const toggle = () => {
    const e = el as HTMLElement & { webkitRequestFullscreen?: () => Promise<void> };
    const p = isFull() ? (doc.exitFullscreen || doc.webkitExitFullscreen)!.call(doc) : (e.requestFullscreen || e.webkitRequestFullscreen)!.call(e);
    p?.catch?.(() => {});
  };
  btn.onclick = toggle;
  document.addEventListener('fullscreenchange', sync); document.addEventListener('webkitfullscreenchange', sync);
  sync();
  return { toggle, isFull };
}

// ---------------------------------------------------------------- keys
// Esc closes Settings, else (outside full screen, which Esc leaves by itself) goes back.
export function keys({ back, panel, full, onSpace }: { back?: { href: string } | (() => void) | null; panel?: Panel | null; full?: FullScreen | null; onSpace?: () => void }): void {
  document.addEventListener('keydown', (e) => {
    if (e.defaultPrevented || e.metaKey || e.ctrlKey || e.altKey) return;
    const typing = (e.target as Element | null)?.closest?.('input[type=text], input[type=search], input[type=password], textarea, select, [contenteditable]');
    if (e.key === 'Escape' || (e.key === 'Backspace' && !typing)) {
      if (panel?.isOpen()) { e.preventDefault(); panel.close(); return; }
      // in full screen the browser keeps Esc (it leaves full screen); in Zen a short Esc that reaches the page (Safari asks
      // to press and hold it to leave full screen) leaves Zen, and with it the full screen Zen took
      if (full?.isFull() && !document.body.classList.contains('mode-zen')) return;
      if (back && !typing && !document.body.classList.contains('in-menu')) { e.preventDefault(); if (typeof back === 'function') back(); else location.href = back.href; }
      return;
    }
    if (typing) return;
    if ((e.key === 'f' || e.key === 'F') && full) { e.preventDefault(); full.toggle(); return; }
    if (e.code === 'Space' && onSpace && e.target === document.body) { e.preventDefault(); onSpace(); }
  });
}

// ---------------------------------------------------------------- the Settings panel
// groups: [{ id, title, open, plain, note, items: [row | block] }], each a collapsible section (open or shut is
// remembered per browser; a search opens every group with a match); a plain group has no heading and is always
// shown (a status line at the top; hidden while searching). row: { type: select|seg|thumbs|toggle|range|button,
// key, label, options, (thumbs: options are [value, name, image] and show as a grid of pictures, one radio group;
// button: `action` names the button, onClick(button) does it, such as opening a pop-up), hint, disabled, keywords,
// applies, value(), onChange(v) }. options and hint may be functions (re-read on refresh).
// A row whose applies() is false is left out (what doesn't apply here: a replay-only choice while live).
// Without onChange a row just stores its value (setSetting(key, v)); pages react via onSettings.
// The header (Back, the title, close, the search) stays put; only the body scrolls, and nothing in it can be
// wider than the panel (every row shrinks, long words break), so no part ever leaves the screen.
type Opts = Array<[string, string, (string | boolean)?]>;
export interface Row {
  type: 'select' | 'seg' | 'thumbs' | 'toggle' | 'range' | 'button'; key: SettingName | string; label: string;
  /** A button row: the button's own words, and what it does. */
  action?: string; onClick?: (button: HTMLElement) => void;
  options?: Opts | (() => Opts); hint?: string | null | (() => string | null); disabled?: boolean | (() => boolean);
  /** More words the search finds it by. */
  keywords?: string;
  /** False: not shown here and now. */
  applies?: () => boolean;
  value?: () => unknown; onChange?: (v: any) => void;
}
export interface Panel { open(): void; close(): void; isOpen(): boolean; refresh(): void; sync(): void; /** Open the panel at a group, expanded (at one of its blocks, by title, if given). */ reveal(group: string, block?: string): void }
/** A block drawn by its owner (typed fields, server calls): the panel gives it an element to fill. */
export interface PanelExtra { title: string; mount(el: HTMLElement): void; keywords?: string; /** No sub-heading of its own. */ bare?: boolean; /** Settings just opened (a block that shows another's state reads it again). */ onOpen?: () => void }
export interface Group { id: string; title: string; open?: boolean; /** No heading, always shown (hidden while searching). */ plain?: boolean; /** One line under the title (a pointer elsewhere). */ note?: string; items: Array<Row | PanelExtra | null | undefined> }
const OPEN_KEY = 'agent-pov-settings-groups';
const CHEVRON = SVG('<path d="M9 6l6 6-6 6"/>');
const isExtra = (x: Row | PanelExtra): x is PanelExtra => 'mount' in x;
export function settingsPanel({ gear, groups }: { gear: HTMLElement; groups: Group[] }): Panel {
  const scrim = document.createElement('div'); scrim.id = 'scrim';
  const el = document.createElement('aside');
  el.id = 'settings'; el.setAttribute('role', 'dialog'); el.setAttribute('aria-labelledby', 'settings-title'); el.inert = true;
  document.body.append(scrim, el);
  gear.innerHTML = ICONS.gear; gear.setAttribute('aria-controls', 'settings'); gear.setAttribute('aria-expanded', 'false');
  const val = (r: Row) => (r.value ? r.value() : (getSettings() as unknown as Record<string, unknown>)[r.key]);
  const fn = <T,>(x: T | (() => T)): T => (typeof x === 'function' ? (x as () => T)() : x);
  const esc = (s: unknown) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/"/g, '&quot;');
  // open or shut per group, as the viewer left it (the groups' own defaults until then)
  const saved = (): Record<string, boolean> => { try { return JSON.parse(localStorage.getItem(OPEN_KEY) || '{}') || {}; } catch { return {}; } };
  const isOpenGroup = (g: Group) => saved()[g.id] ?? !!g.open;
  const remember = (id: string, on: boolean) => { try { localStorage.setItem(OPEN_KEY, JSON.stringify({ ...saved(), [id]: on })); } catch { /* private mode: for this visit only */ } };
  const rows: Row[] = [];
  function rowHTML(r: Row, i: number): string {
    const id = `set-${r.key}`, hint = fn(r.hint), dis = fn(r.disabled) ? ' disabled' : '';
    const has = r.hint != null;   // a dynamic hint may start empty and fill in later
    const h = has ? `<div class="hint" id="${id}-hint">${esc(hint || '')}</div>` : '';
    const desc = has ? ` aria-describedby="${id}-hint"` : '';
    if (r.type === 'select') return `<label for="${id}">${esc(r.label)}</label><select id="${id}" data-i="${i}"${desc}${dis}>${fn(r.options || []).map(([v, t, off]) => `<option value="${esc(v)}"${off ? ' disabled' : ''}>${esc(t)}</option>`).join('')}</select>${h}`;
    if (r.type === 'seg') return `<span class="label" id="${id}-label">${esc(r.label)}</span><div class="seg" role="radiogroup" aria-labelledby="${id}-label"${desc} data-i="${i}">${fn(r.options || []).map(([v, t]) => `<button type="button" role="radio" data-v="${esc(v)}"${dis}>${esc(t)}</button>`).join('')}</div>${h}`;
    if (r.type === 'thumbs') return `<span class="label" id="${id}-label">${esc(r.label)}</span><div class="seg thumbs" role="radiogroup" aria-labelledby="${id}-label"${desc} data-i="${i}">${fn(r.options || []).map(([v, t, img]) => `<button type="button" role="radio" data-v="${esc(v)}"${dis}><img src="${esc(img)}" alt="" loading="lazy" width="120" height="90"><span>${esc(t)}</span></button>`).join('')}</div>${h}`;
    if (r.type === 'toggle') return `<label class="toggle"><span>${esc(r.label)}</span><input type="checkbox" role="switch" id="${id}" data-i="${i}"${desc}${dis}></label>${h}`;
    if (r.type === 'range') return `<label class="vol"><span>${esc(r.label)}</span><input type="range" min="0" max="1" step="0.05" id="${id}" data-i="${i}"${desc}${dis}><output></output></label>${h}`;
    if (r.type === 'button') return `<div class="act-row"><span class="label" id="${id}-label">${esc(r.label)}</span><button type="button" class="btn" id="${id}" data-i="${i}" aria-labelledby="${id}-label ${id}"${desc}${dis}>${esc(r.action || r.label)}</button></div>${h}`;
    return '';
  }
  // what the search matches a row by: its label, its choices, its hint and its keywords
  const rowWords = (r: Row) => [r.label, r.action || '', ...fn(r.options || []).map(o => o[1]), fn(r.hint) || '', r.keywords || ''].join(' ');
  const blocks: PanelExtra[] = [];
  function render() {
    rows.length = 0; blocks.length = 0;
    const body = groups.map((g) => {
      const items = g.items.filter((x): x is Row | PanelExtra => !!x);
      if (!items.length) return '';
      const on = g.plain || isOpenGroup(g);
      const inner = items.map((x) => {
        if (isExtra(x)) { blocks.push(x); const sub = x.bare || x.title === g.title ? '' : `<h4>${esc(x.title)}</h4>`; return `<div class="set-item block">${sub}<div data-extra="${blocks.length - 1}"></div></div>`; }
        rows.push(x); return `<div class="set-item set-row" data-row="${rows.length - 1}">${rowHTML(x, rows.length - 1)}</div>`;
      }).join('');
      if (g.plain) return `<section class="group plain" data-group="${esc(g.id)}"><div class="grp" id="grp-${esc(g.id)}">${inner}</div></section>`;
      return `<section class="group" data-group="${esc(g.id)}"><h3><button type="button" class="sec" id="sec-${esc(g.id)}" aria-expanded="${on}" aria-controls="grp-${esc(g.id)}"><span>${esc(g.title)}</span>${CHEVRON}</button></h3>
        <div class="grp" id="grp-${esc(g.id)}" role="region" aria-labelledby="sec-${esc(g.id)}"${on ? '' : ' hidden'}>${g.note ? `<p class="hint note">${esc(g.note)}</p>` : ''}${inner}</div></section>`;
    }).join('');
    el.innerHTML = `<header class="set-head">
        <button type="button" class="icon" id="settings-back" aria-label="Back" title="Back (Esc)">${ICONS.back}</button>
        <h2 id="settings-title">Settings</h2>
        <button type="button" class="icon" id="settings-close" aria-label="Close settings" title="Close (Esc)">${ICONS.close}</button>
        <input type="search" id="set-search" placeholder="Search settings" aria-label="Search settings" autocomplete="off" spellcheck="false" enterkeyhint="go">
      </header>
      <div class="set-body">${body}<p class="hint no-match" id="set-none" aria-live="polite" hidden></p></div>`;
    el.querySelectorAll<HTMLElement>('[data-extra]').forEach((x) => blocks[+x.dataset.extra!]!.mount(x));
    el.querySelector<HTMLElement>('#settings-close')!.onclick = close;
    el.querySelector<HTMLElement>('#settings-back')!.onclick = close;
    el.querySelectorAll<HTMLButtonElement>('.sec').forEach((b) => { b.onclick = () => toggleGroup(b, b.getAttribute('aria-expanded') !== 'true'); });
    const search = el.querySelector<HTMLInputElement>('#set-search')!;
    search.oninput = () => filter(search.value);
    search.addEventListener('search', () => filter(search.value)); // the field's own clear (its ×, or Esc while a pop-up took the key)
    search.onkeydown = (e) => {
      // Esc empties the search first (a second Esc closes); Enter goes to the first match
      if (e.key === 'Escape' && search.value) { e.preventDefault(); e.stopPropagation(); search.value = ''; filter(''); }
      if (e.key === 'Enter') { e.preventDefault(); firstMatch()?.focus(); }
    };
    el.querySelectorAll<HTMLInputElement>('[data-i]').forEach((c) => {
      const r = rows[+c.dataset.i!]!;
      const commit = (v: unknown) => (r.onChange ? r.onChange(v) : setSetting(r.key as SettingName, v as never));
      if (r.type === 'select') c.onchange = () => commit(c.value);
      if (r.type === 'toggle') c.onchange = () => commit(c.checked);
      if (r.type === 'range') c.oninput = () => { (c.nextElementSibling as HTMLOutputElement).value = `${Math.round(Number(c.value) * 100)}%`; commit(Number(c.value)); };
      if (r.type === 'button') c.onclick = () => r.onClick?.(c);
      if (r.type === 'seg' || r.type === 'thumbs') {
        c.querySelectorAll('button').forEach((b) => { b.onclick = () => commit(b.dataset.v); });
        c.onkeydown = (e) => {   // ←/→ move along a radio group (↑/↓ go to the next row: the panel's own keys)
          const bs = [...c.querySelectorAll('button')], i = bs.indexOf(document.activeElement as HTMLButtonElement);
          const d = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0;
          if (d && i >= 0) { e.preventDefault(); const n = bs[(i + d + bs.length) % bs.length]!; n.focus(); n.click(); }
        };
      }
    });
    sync();
  }
  function toggleGroup(b: HTMLButtonElement, on: boolean, keep = true) {
    b.setAttribute('aria-expanded', String(on));
    el.querySelector<HTMLElement>(`#${b.getAttribute('aria-controls')}`)!.hidden = !on;
    if (keep && !searching()) remember(b.id.slice(4), on);
  }
  const searching = () => !!el.querySelector<HTMLInputElement>('#set-search')?.value.trim();
  // the search: every word typed must appear in a row's words or its group's title and note (set-search.ts);
  // groups with a match open (not remembered), the rest hide; an empty search puts every group back as it was
  function filter(q: string) {
    const words = searchWords(q);
    let hits = 0;
    el.querySelectorAll<HTMLElement>('section.group[data-group]').forEach((sec) => {
      let any = false;
      const g = groups.find(x => x.id === sec.dataset.group)!;
      if (g.plain) { sec.hidden = !!words.length; return; } // the status line: not a setting, out of the way of a search
      sec.querySelectorAll<HTMLElement>('.set-item').forEach((it) => {
        const b = it.dataset.row != null ? null : blocks[+(it.querySelector<HTMLElement>('[data-extra]')!.dataset.extra!)]!;
        const text = b ? `${b.title} ${b.keywords || ''} ${it.textContent || ''}` : rowWords(rows[+it.dataset.row!]!);
        const ok = rowMatches(words, text, g);
        it.classList.toggle('miss', !ok); if (ok) any = true;
      });
      sec.hidden = !any;
      if (any && words.length) hits++;
      const b = sec.querySelector<HTMLButtonElement>('.sec')!;
      toggleGroup(b, words.length ? any : isOpenGroup(g), false);
    });
    const none = el.querySelector<HTMLElement>('#set-none')!;
    none.hidden = !words.length || hits > 0;
    none.textContent = none.hidden ? '' : `Nothing matches “${q.trim()}”.`;
    applies();
  }
  const firstMatch = () => [...el.querySelectorAll<HTMLElement>('.grp:not([hidden]) .set-item:not(.miss):not([hidden]) :is(input, select, textarea, button, a[href])')]
    .find(x => x.offsetParent !== null && !(x as HTMLButtonElement).disabled && (x.tabIndex >= 0));
  // rows that don't apply here and now are left out (checked on every sync)
  function applies() {
    el.querySelectorAll<HTMLElement>('.set-item[data-row]').forEach((it) => { const r = rows[+it.dataset.row!]!; it.hidden = !!r.applies && !r.applies(); });
  }
  // show the current values (and re-read dynamic hints) without rebuilding
  function sync() {
    el.querySelectorAll<HTMLInputElement>('[data-i]').forEach((c) => {
      const r = rows[+c.dataset.i!]!, v = r.type === 'button' ? null : val(r);
      if (r.type === 'select') c.value = String(v);
      if (r.type === 'toggle') c.checked = !!v;
      if (r.type === 'range') { const n = typeof v === 'number' ? v : 1; c.value = String(n); (c.nextElementSibling as HTMLOutputElement).value = `${Math.round(n * 100)}%`; }
      if (r.type === 'seg' || r.type === 'thumbs') c.querySelectorAll('button').forEach((b) => { const on = b.dataset.v === String(v); b.setAttribute('aria-checked', String(on)); b.tabIndex = on ? 0 : -1; });
      const hint = fn(r.hint), h = el.querySelector(`#set-${r.key}-hint`);
      if (h && hint != null) h.textContent = hint;
    });
    applies();
  }
  // the keyboard, everywhere in the panel: ↑/↓ the previous or next control (a radio group is one stop),
  // ←/→ change a value (a radio group, a slider, a list) or open and shut a group, Enter or Space toggles
  // a switch, Backspace closes
  el.addEventListener('keydown', (e) => {
    const t = e.target as HTMLElement, typing = t.matches('textarea, input:not([type=checkbox]):not([type=range]):not([type=radio])');
    if (e.key === 'Backspace' && !typing) { e.preventDefault(); close(); return; }
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      const stops = [...el.querySelectorAll<HTMLElement>('button, input, select, a[href], textarea, [tabindex="0"]')].filter(x => x.tabIndex >= 0 && !(x as HTMLButtonElement).disabled && x.offsetParent !== null);
      const at = stops.indexOf(t); if (!stops.length) return;
      e.preventDefault();
      const n = stops[at < 0 ? 0 : (at + (e.key === 'ArrowDown' ? 1 : stops.length - 1)) % stops.length]!;
      n.focus(); n.scrollIntoView({ block: 'nearest', inline: 'nearest' });
      return;
    }
    if ((e.key === 'ArrowLeft' || e.key === 'ArrowRight') && t.matches('.sec')) { e.preventDefault(); toggleGroup(t as HTMLButtonElement, e.key === 'ArrowRight'); return; }
    if ((e.key === 'ArrowLeft' || e.key === 'ArrowRight') && t instanceof HTMLSelectElement) {
      e.preventDefault();
      const n = Math.max(0, Math.min(t.options.length - 1, t.selectedIndex + (e.key === 'ArrowRight' ? 1 : -1)));
      if (n !== t.selectedIndex) { t.selectedIndex = n; t.dispatchEvent(new Event('change', { bubbles: true })); }
    }
    if (e.key === 'Enter' && t instanceof HTMLInputElement && t.type === 'checkbox') { e.preventDefault(); t.click(); }
  });
  const isOpen = () => document.body.classList.contains('settings-open');
  let opener: HTMLElement | null = null;
  function open() {
    opener = document.activeElement instanceof HTMLElement && !el.contains(document.activeElement) ? document.activeElement : null;
    sync(); document.body.classList.add('settings-open'); el.inert = false; gear.setAttribute('aria-expanded', 'true'); uiSound('open');
    for (const b of blocks) b.onOpen?.();
    document.dispatchEvent(new CustomEvent('pov-settings', { detail: true })); // a history entry of its own: Back closes it
    el.querySelector<HTMLElement>('#settings-close')!.focus({ preventScroll: true });
  }
  function close() {
    if (!isOpen()) return;
    document.body.classList.remove('settings-open'); el.inert = true; gear.setAttribute('aria-expanded', 'false'); uiSound('close');
    document.dispatchEvent(new CustomEvent('pov-settings', { detail: false }));
    // focus goes back to what opened it (the menu's chip, or the bar's gear), never stays in the closed panel
    (opener?.isConnected && opener.offsetParent !== null ? opener : gear).focus();
    if (el.contains(document.activeElement)) (document.activeElement as HTMLElement).blur();
  }
  // a jump to a group (and one of its blocks): opened for now, not remembered (the viewer's own choice is)
  function reveal(id: string, block?: string) {
    if (!isOpen()) open();
    const s = el.querySelector<HTMLInputElement>('#set-search')!; if (s.value) { s.value = ''; filter(''); }
    const b = el.querySelector<HTMLButtonElement>(`#sec-${id}`); if (!b) return;
    toggleGroup(b, true, false);
    const i = block ? blocks.findIndex(x => x.title.startsWith(block)) : -1;
    const at = i >= 0 ? el.querySelector<HTMLElement>(`#grp-${id} [data-extra="${i}"]`)?.closest<HTMLElement>('.set-item') : null;
    const first = at && [...at.querySelectorAll<HTMLElement>('button, input, select, a[href], textarea')].find(x => x.tabIndex >= 0 && !(x as HTMLButtonElement).disabled && x.offsetParent !== null);
    (at ?? b).scrollIntoView({ block: 'start' }); (first || b).focus({ preventScroll: true });
  }
  // a jump inside the panel (a Setup item's next step): <button data-reveal="group" data-block="title">
  el.addEventListener('click', (e) => { const j = (e.target as HTMLElement).closest<HTMLElement>('[data-reveal]'); if (j && el.contains(j)) { e.preventDefault(); reveal(j.dataset.reveal!, j.dataset.block); } });
  gear.onclick = () => (isOpen() ? close() : open());
  scrim.onclick = close;
  onSettings(() => queueMicrotask(sync)); // after every other listener: a row may show a value they set (the player's)
  render();
  return { open, close, isOpen, refresh: render, sync, reveal };
}
