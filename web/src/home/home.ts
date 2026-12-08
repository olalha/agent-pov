// The home menu, a title screen over the room: one skeleton with a skin per
// scene (home/skins.ts). Text sits only on a solid band made of the room's material; one selection
// marker moves with the keys, the pointer and the focus.
//   wake    once per page load: the dev dozing; one click or key wakes them and fades the sound in
//           (that gesture also unlocks audio). Never on the way back from an episode.
//   main    Watch the demo · Watch my agent · Continue · Library · Scenes, over the establishing shot
//           (paths.ts menuPath: a slow sway, a small glance now and then; no speech: the room's own life and quiet
//           ambience)
//   picker  running · waiting for you · ended, pairing, a session ID → consent (first narration) → Pick the dev
//   setup   Pick the dev: personality, swearing and voice (the scene is its own control), a sample line, what
//           watching uses → Start
//   scenes  one scene, a few or shuffle (picked once per visit, never on a timer); a pick is the blink
// Start: the band fades, the head tilts down to the laptop, the watch view takes over. Back from an
// episode reverses it in the same page: the head tilts up to the establishing shot, the band fades in, and the
// room's sound carries on without a gap.
import { layerPicks, wireLayerPicks, SOUND_NOTE, LAYERS } from '../sound-ui.ts';
import { TIME_ICON, timeLabel } from '../time-ui.ts';
import { previewLine, previewTexts, lineGainDb } from '../reactions.ts';
import { dbGain } from '../mix.ts';
import { uiSound } from '../ui-sound.ts';
import { MUSIC_ICON } from '../music-ui.ts';
import { SCENES } from '../scenes/index.ts';
import { isPhoneLayout, ICONS } from '../shell.ts';
import { setting, setSetting, onSettings } from '../settings.ts';
import type { SceneMode } from '../settings.ts';
import { audioUrl } from '../assets.ts';
import type { WatchView } from '../watch.ts';
import type { PlayTimeline } from '../player.ts';
import type { SceneSwitcher } from '../scene-switch.ts';
import type { PublicSession } from '../../../src/types/protocol.ts';
import type { PairCode, ConsentInfo } from '../../../src/types/api.ts';
import { askConsent, needsConsent } from '../consent.ts';
import { skinFor, applySkin, skinChrome } from './skins.ts';
import { MODE_LABEL, MODE_HINT } from './scene-pick.ts';
import { setupSeen, markSetupSeen } from './setup-section.ts';
import { api, esc, tokenHTML, signedOut } from './api.ts';
import { dozePath, menuPath, tiltDownPath, type MenuPath } from './paths.ts';
import { REST_FPS } from '../rest.ts';
import type { MenuClear } from './paths.ts';
import type { MenuShotControl } from './paths.ts';
import { groupSessions, metaLine, actionsFor, lookUpSession, cantFollow, CANT_FOLLOW, ID_WHERE } from './sessions.ts';
import { pollPair, timeLeft } from './pair.ts';
import { SESSION_ID, hrefFor } from './route.ts';
import type { Route } from './route.ts';
import { personaBlurb, allBlurbs, signaturesOf, standalone, PREVIEWS } from './previews.ts';
import { heardAs, renderLine, partsOf } from '../swearing.ts';
import type { Swear } from '../settings.ts';
import { personaLabel, whoLabel } from '../words.ts';
import { voiceChips, chosenVoice, pickVoice } from './voice-picks.ts';
import { voices, voiceNow } from '../voices.ts';
import type { ServerSettings } from './server-settings.ts';
import { eatWakeClick } from './wake-tap.ts';
import { nav } from './back-stack.ts';
import { enterFull } from '../full-screen.ts';

const LAST = 'agent-pov-last-v1';
/** A session's title as the picker shows it: its first sentence, or about 120 characters at a word (text is never cut by the layout). */
const shortTitle = (t: string): string => { const one = t.replace(/\s+/g, ' ').trim(), s = /^(.{20,160}?[.!?])(\s|$)/.exec(one)?.[1] ?? one; if (s.length <= 120) return s; const cut = s.slice(0, 120); return `${cut.slice(0, Math.max(60, cut.lastIndexOf(' ')))}…`; };
/** Zen: a calm wave over a line (just the room, no session). */
const ZEN_ICON = '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" aria-hidden="true"><path d="M3 10c3-3 6-3 9 0s6 3 9 0M3 16c3-3 6-3 9 0s6 3 9 0"/></svg>';
const GEAR_ICON = '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true"><path d="M10.19 5.24 L10.33 2.55 L13.67 2.55 L13.81 5.24 L15.50 5.94 L17.51 4.14 L19.86 6.49 L18.06 8.50 L18.76 10.19 L21.45 10.33 L21.45 13.67 L18.76 13.81 L18.06 15.50 L19.86 17.51 L17.51 19.86 L15.50 18.06 L13.81 18.76 L13.67 21.45 L10.33 21.45 L10.19 18.76 L8.50 18.06 L6.49 19.86 L4.14 17.51 L5.94 15.50 L5.24 13.81 L2.55 13.67 L2.55 10.33 L5.24 10.19 L5.94 8.50 L4.14 6.49 L6.49 4.14 L8.50 5.94Z" stroke-linejoin="round"/><circle cx="12" cy="12" r="3"/></svg>'; // the same cog as the watch bar's (shell.ts)
const NO_PREVIEW = 'No recorded line for this pair yet: subtitles only.';
/** Pick the dev's sample line when one of the viewer's own voices is chosen: it has no prepared lines to play. */
const OWN_PREVIEW = 'Your own voice says every line new, live: no sample here.';
/** The swearing choices, as Settings names them. */
const SWEARING: Array<[Swear, string]> = [['on', 'On'], ['bleep', 'Bleeped'], ['off', 'Off']];
/** Text that changes with a selection: every variant sits invisibly in the same grid cell under the live one,
 *  so the box always has the room of the longest and nothing around it moves (home.css .reserve). */
const reserve = (cls: string, id: string, variants: string[], current = '') =>
  `<p class="${cls} reserve" id="${id}"><span class="live">${esc(current)}</span>${[...new Set(variants)].map(v => `<span class="ghost" aria-hidden="true">${esc(v)}</span>`).join('')}</p>`;
const setReserved = (el: HTMLElement | null, text: string): boolean => {
  const live = el?.querySelector<HTMLElement>('.live') ?? el; if (!live || live.textContent === text) return false;
  live.textContent = text; return true;
};
interface Last { route: Route; title: string }
const read = <T,>(k: string): T | null => { try { return JSON.parse(localStorage.getItem(k) || 'null') as T; } catch { return null; } };
const write = (k: string, v: unknown) => { try { if (v == null) localStorage.removeItem(k); else localStorage.setItem(k, JSON.stringify(v)); } catch { /* private mode */ } };
const wait = (ms: number) => new Promise<void>(r => setTimeout(r, ms));
/** The dither strips that draw a band's edge (home.css places them; the skin draws them). */
const EDGE = '<i class="fr f75" aria-hidden="true"></i><i class="fr f50" aria-hidden="true"></i><i class="fr f25" aria-hidden="true"></i>';
const CUR = '<span class="cur" aria-hidden="true"></span>';
/** Desktop: the room the menu shot leaves between the column's drawn edge and the laptop (CSS px). */
const MENU_MARGIN = 20;
/** One view of a saved session (each watch is its own replay): when, how long, who spoke, starred or not. */
interface LibView { n: number; started: number; ended: number; length: number; persona: string | null; voice: string | null; starred: boolean; switches?: Array<{ t: number; persona: string; voice: string }> }
interface LibraryData {
  sessions: Array<{ id: string; harness: string; title: string; views: LibView[] }>;
  clips: Array<{ id: string; session: string; view: number; name: string; start: number; end: number; created: number }>;
}
const MODES: SceneMode[] = ['one', 'some', 'shuffle'];

export interface HomeDeps { view: WatchView; server: ServerSettings; switcher: SceneSwitcher; /** The demo for the viewer's current personality. */ demoUrl: () => string; note?: string; awake?: boolean }
type View = 'doze' | 'main' | 'picker' | 'setup' | 'scenes' | 'library' | 'leaving' | 'away';

export class Home {
  el: HTMLElement; card: HTMLElement; view: WatchView; server: ServerSettings; switcher: SceneSwitcher; demoUrl: () => string;
  state: View = 'doze';
  /** What Pick the dev is for, and where it was opened from (Back and Esc return there). */
  private target: { route: Route; title: string; from: 'main' | 'picker' } | null = null;
  private timers: Array<ReturnType<typeof setInterval>> = [];
  private pairStop = false;
  /** The live menu shot settles while the viewer interacts, and holds still with reduced motion. */
  private shot: MenuShotControl = { hold: 0, reduced: typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches };
  private holdTimer: ReturnType<typeof setTimeout> | undefined;

  constructor({ view, server, switcher, demoUrl, note, awake = false }: HomeDeps) {
    this.view = view; this.server = server; this.switcher = switcher; this.demoUrl = demoUrl;
    document.body.classList.add('in-menu');
    view.stage.restFps = REST_FPS; // the menu may stay open for hours: a still head draws at most 30 frames a second
    // phones: the menu's band covers the foot of the scene; the shot is framed above it (Stage.setViewInset)
    setInterval(() => this.syncInset(), 250);
    this.el = document.createElement('div');
    this.el.id = 'home'; this.el.className = awake ? 'away' : 'dozing';
    const phone = isPhoneLayout();
    this.el.innerHTML = `<div class="veil"></div>
      <div class="corner"><button type="button" class="chip px" id="home-sound"></button><button type="button" class="chip px" id="home-time" aria-haspopup="dialog" aria-expanded="false" aria-label="Time of day" title="Time of day">${TIME_ICON}<span class="tl">${timeLabel()}</span></button><button type="button" class="chip px" id="home-music" aria-haspopup="dialog" aria-expanded="false" aria-label="Music" title="Music">${MUSIC_ICON}<span>Music</span></button><button type="button" class="chip px" id="home-zen" aria-label="Zen: just the room, full screen" title="Zen: just the room, full screen">${ZEN_ICON}<span>Zen</span></button><button type="button" class="chip px" id="home-gear" aria-label="Settings" title="Settings">${GEAR_ICON}<span>Settings</span></button></div>
      ${phone ? `<div class="band wakeband" id="wake-band">${EDGE}
        <div class="wk-left"><div class="px disp title">agent-pov</div><p class="tag">${esc(clock())}. The dev dozed off at the desk.</p></div>
        <div class="wakebtn"><button type="button" class="item sel" id="wake">${CUR}<span class="px">Tap to wake</span></button><p class="meta">Sound fades in as they wake.</p></div>
      </div>` : ''}
      <section class="band col" id="home-card" aria-live="polite">${EDGE}<div class="inner" id="home-inner"></div></section><i class="colgauge" aria-hidden="true"></i>
      ${note ? `<p class="home-note" role="status">${esc(note)}</p>` : ''}`;
    document.body.appendChild(this.el);
    this.card = this.el.querySelector('#home-inner')!;
    this.skin();
    // the laptop: locked in the menu (the screen saver while the dev dozes), the viewer's own clock
    const L = view.stage.laptop;
    if (!awake) L.lock.lock(L.now(), { animate: false, saver: true });
    switcher.onSwap = () => {
      this.skin();
      if (this.inMenu && this.state !== 'doze') this.menuShot(0.01);
      if (this.state === 'scenes') this.showScenes(true);
    };
    this.el.querySelector<HTMLElement>('#home-gear')!.onclick = () => view.panel.open();
    const tb = this.el.querySelector<HTMLElement>('#home-time')!;
    tb.onclick = () => { if (this.state !== 'doze') view.openTime(tb); };
    onSettings((name) => { if (name === 'clock') tb.querySelector('.tl')!.textContent = timeLabel(); });
    // Zen: full screen at once (inside the tap, as browsers require), then the tilt down to just the room
    this.el.querySelector<HTMLElement>('#home-zen')!.onclick = () => {
      view.zenTookFull = enterFull(document.documentElement, document); // leaving Zen gives back only a full screen it took
      void this.start({ kind: 'zen' }, 'Zen');
    };
    const mb = this.el.querySelector<HTMLElement>('#home-music')!;
    mb.onclick = () => { if (this.state !== 'doze') view.openMusic(mb); };
    const sb = this.el.querySelector<HTMLElement>('#home-sound')!;
    sb.onclick = () => { if (this.state !== 'doze') view.openSound(sb); };
    onSettings((name) => { if (name === 'layers') this.soundLabel(); });
    // Swearing changed (on Pick the dev, or in Settings while it is open): its choice, the blurb and the sample line follow
    onSettings((name) => { if (name === 'swear' && this.state === 'setup') this.swearChanged?.(); });
    document.addEventListener('pov-sound', () => this.soundLabel());
    server.onChange(() => this.syncStartHere());
    // Settings → Room & picture → Scenes, from the menu: the menu's own Scenes screen
    document.addEventListener('pov-scenes', () => { if (this.inMenu && this.state !== 'doze') this.showScenes(); });
    this.soundLabel();
    this.card.addEventListener('scroll', () => this.moreCue(), { passive: true });
    addEventListener('resize', () => { this.moreCue(); if (this.inMenu && this.state !== 'doze') this.reframeMenuShot(); });
    // a viewer at work: the menu shot settles, the laptop's screen saver gives way to its lock screen
    for (const ev of ['pointermove', 'pointerdown', 'keydown', 'wheel'] as const) document.addEventListener(ev, () => this.touched(), { passive: true, capture: true });
    // the keys: ↑ ↓ move the marker, ← → step a value row, Esc steps back (before the watch view's own Esc)
    document.addEventListener('keydown', (e) => this.key(e), true);
    // the marker follows the pointer and the focus: one marker, whichever moved it
    // hover takes the selection only when the mouse really moves: never a re-render or a scroll under a
    // still cursor (that would undo the arrow keys); arrow use hides the hover state until it moves again
    let px = -1e4, py = -1e4;
    this.el.addEventListener('pointermove', (e) => {
      if (e.pointerType !== 'mouse' || Math.abs(e.clientX - px) + Math.abs(e.clientY - py) < 3) return;
      px = e.clientX; py = e.clientY; this.el.classList.remove('kbd');
      const it = (e.target as Element).closest?.<HTMLElement>('.item');
      if (it && this.el.contains(it) && !it.classList.contains('sel')) it.focus({ preventScroll: true });
    });
    this.el.addEventListener('focusin', (e) => this.mark((e.target as Element).closest?.<HTMLElement>('.item') ?? null));
    this.el.addEventListener('click', (e) => { if ((e.target as Element).closest?.('.item, .chip, .btn')) uiSound('select'); });
    if (!awake) this.doze(); else this.state = 'away';
  }

  private get stage() { return this.view.stage; }
  /** On a phone, the band (the menu's column, or the wake band) covers the foot of the stage: the picture moves up
   *  until the laptop's screen ends a little above the band, never so far that the screen's top leaves the stage. */
  private syncInset(): void {
    const st = this.stage; if (!st) return;
    if (!isPhoneLayout() || this.state === 'leaving' || this.state === 'away' || !document.body.classList.contains('in-menu')) { st.setViewInset(0); return; }
    const band = [...this.el.querySelectorAll<HTMLElement>('.col, .wakeband')].map(e => e.getBoundingClientRect()).filter(r => r.height > 0 && r.width > 0).sort((a, b) => a.top - b.top)[0];
    const scr = st.rig.screen, host = st.host.getBoundingClientRect();
    if (!band || !scr) { st.setViewInset(0); return; }
    // where the screen would be without the shift (CSS px from the stage's top)
    const y = (v: { clone(): { project(c: unknown): { y: number } } }) => (1 - v.clone().project(st.camera).y) / 2 * host.height + st.viewShift;
    const bottom = y(scr.bottom), top = y(scr.top), bandTop = band.top - host.top;
    st.setViewInset(Math.max(0, Math.min(bottom - (bandTop - 16), top - 8)));
  }
  /** The live establishing shot (paths.ts menuPath), blended in from wherever the camera is. */
  private menuShot(blend = 2.2): void {
    // the host's size now (a window resize reaches the stage's own observer only after this runs)
    const st = this.stage, path = menuPath(st.skin.shots, st.portrait, this.hostAspect(), this.shot, blend, this.menuClear());
    this.shotNow = path;
    st.rig.playPath(path);
  }
  private shotNow: MenuPath | null = null;
  /** The window changed (a resize, a rotation, the full screen on or off): the establishing shot playing now is framed
   *  again in place, so a move under way (the tilt up from the laptop, leaving Zen's full screen) carries on as one
   *  move; with none of ours playing, it starts. */
  private reframeMenuShot(): void {
    const cur = this.shotNow;
    if (cur && this.stage.rig.path?.p === cur) cur.reframe(this.hostAspect(), this.menuClear());
    else this.menuShot(0.6);
  }
  private hostAspect(): number { const st = this.stage, w = st.host.clientWidth, h = st.host.clientHeight; return w && h ? w / h : st.aspect || 16 / 9; }
  /** Desktop: where the menu's main column ends as drawn (its width at this window and zoom, plus the scene's
   *  dither or rule), in the stage's NDC, with a margin: the menu shot keeps the laptop right of it. The main
   *  column's width comes from a gauge, so a wider screen (Library, Scenes) open during a resize frames the same. */
  private menuClear(): MenuClear | null {
    const st = this.stage, scr = st.rig.screen, col = this.el.querySelector<HTMLElement>('.col'), gauge = this.el.querySelector<HTMLElement>('.colgauge');
    if (isPhoneLayout() || !scr || !col || !gauge) return null;
    const c = col.getBoundingClientRect(), g = gauge.getBoundingClientRect(), cv = st.host.getBoundingClientRect();
    if (!c.width || !g.width || !cv.width) return null;
    let deco = 0;
    for (const f of col.querySelectorAll<HTMLElement>(':scope > .fr')) if (getComputedStyle(f).backgroundImage !== 'none') deco = Math.max(deco, f.getBoundingClientRect().right - c.right);
    const after = getComputedStyle(col, '::after');
    if (after.content && after.content !== 'none' && after.content !== 'normal') deco = Math.max(deco, (parseFloat(after.width) || 0) * (parseFloat(getComputedStyle(this.el).zoom) || 1));
    return { edge: 2 * (g.right + deco + MENU_MARGIN - cv.left) / cv.width - 1, left: scr.left, right: scr.right, top: scr.top, bottom: scr.bottom };
  }
  private touched(): void {
    if (!this.inMenu || this.state === 'doze') return;
    this.shot.hold = 1;
    clearTimeout(this.holdTimer); this.holdTimer = setTimeout(() => { this.shot.hold = 0; }, 3500);
    this.stage.laptop.lock.nudge(this.stage.laptop.now());
  }
  private get inMenu(): boolean { return ['doze', 'main', 'picker', 'setup', 'scenes', 'library'].includes(this.state); }
  private skin(): void {
    const id = this.stage.skin.id;
    applySkin(this.el, skinFor(id));
    // the plainer screens follow the scene too: Settings and any open pop-up
    skinChrome(document.getElementById('settings'), id);
    for (const d of document.querySelectorAll<HTMLElement>('dialog.pov')) skinChrome(d, id);
  }
  /** The sound chip shows the state, with its icon: "Sound: on" / "Sound: off" (off until the wake). */
  private soundLabel(): void {
    const on = this.state !== 'doze' && (this.view.host.querySelector('#sound')?.getAttribute('aria-pressed') ?? 'true') === 'true';
    const b = this.el.querySelector<HTMLElement>('#home-sound')!;
    b.innerHTML = `${on ? ICONS.soundOn : ICONS.soundOff}<span>Sound: ${on ? (LAYERS.find(([id]) => id === setting('layers'))?.[1] ?? 'on').replace(/^\+ /, '') : 'off'}</span>`;
    b.setAttribute('aria-pressed', String(on)); b.setAttribute('aria-label', 'Sound'); b.title = `Sound: ${on ? 'on' : 'off'}`;
  }
  /** A panel with more below says so at its foot (the list scrolls). */
  private moreCue(): void {
    const c = this.card;
    c.classList.toggle('more', c.scrollTop + c.clientHeight < c.scrollHeight - 8);
  }

  // ------------------------------------------------------------ the marker and the keys
  /** What the arrow keys visit, in order: the panel's rows and its own controls (a scene's tick), then the corner's chips. */
  private items(): HTMLElement[] {
    if (this.state === 'doze') return [...this.el.querySelector('#wake')!.closest('.band')!.querySelectorAll<HTMLElement>('.item')];
    const ok = (i: HTMLElement) => i.offsetParent !== null && !(i as HTMLButtonElement).disabled;
    return [...this.card.querySelectorAll<HTMLElement>('.item, .modes .pick[aria-checked=true], .chip.tick, .copy-chip, .btn, .sh-act'), ...this.el.querySelectorAll<HTMLElement>('.corner .chip')].filter(ok);
  }
  private mark(it: HTMLElement | null): void {
    if (!it || !this.el.contains(it) || it.classList.contains('sel')) return;
    uiSound('move');
    // the bar slides from the row it was on (same panel) to this one
    const prev = [...this.el.querySelectorAll<HTMLElement>('.item.sel')].find(o => o !== it && o.closest('.inner') === it.closest('.inner'));
    for (const o of this.el.querySelectorAll('.item.sel')) if (o !== it) o.classList.remove('sel', 'slid');
    it.classList.add('sel');
    if (prev && !this.shot.reduced) {
      const from = (prev.getBoundingClientRect().top - it.getBoundingClientRect().top) / (parseFloat(getComputedStyle(this.el).zoom) || 1); // in the menu's own (zoomed) units
      if (Math.abs(from) < 480) { it.style.setProperty('--from', `${Math.round(from)}px`); it.classList.remove('slid'); void it.offsetWidth; it.classList.add('slid'); }
    }
    const hint = it.dataset.hint, h = this.card.querySelector<HTMLElement>('#menu-hint');
    if (hint && h && setReserved(h, hint)) this.fade(h.querySelector<HTMLElement>('.live') ?? h);
  }
  /** Restart a cross-fade on an element whose text just changed. */
  private fade(el: HTMLElement): void { el.classList.remove('xfade'); void el.offsetWidth; el.classList.add('xfade'); }
  private key(e: KeyboardEvent): void {
    // a panel or pop-up over the menu handles its own keys
    const t = e.target as Element | null;
    if (t?.closest?.('#music-pop:not([hidden]), #scene-pop:not([hidden]), #episode-pop:not([hidden]), dialog[open]') || (t?.closest?.('#settings') && document.body.classList.contains('settings-open'))) return;
    // Space would start the watch view's (still empty) player behind the menu
    if (e.code === 'Space' && this.inMenu && e.target === document.body) { e.preventDefault(); return; }
    if (!this.inMenu || this.state === 'doze' || this.view.panel.isOpen() || document.querySelector('dialog[open]')) return;
    const typing = !!(e.target as Element | null)?.closest?.('input, textarea, select');
    // Esc (and Backspace, as in a browser) steps back
    if (e.key === 'Escape' || e.key === 'Backspace') {
      if (typing) return;
      e.preventDefault();
      if (this.state === 'setup') this.backFromSetup(); else if (this.state === 'picker' || this.state === 'scenes' || this.state === 'library') this.showMain();
      return;
    }
    if (typing) return;
    const list = this.items(), at = list.findIndex(i => i === document.activeElement || i.contains(document.activeElement));
    if (e.key.startsWith('Arrow')) this.el.classList.add('kbd');
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      if (!list.length) return;
      e.preventDefault();
      const next = list[at < 0 ? 0 : (at + (e.key === 'ArrowDown' ? 1 : list.length - 1)) % list.length]!;
      next.focus(); next.scrollIntoView({ block: 'nearest' });
    } else if ((e.key === 'ArrowLeft' || e.key === 'ArrowRight') && at >= 0 && list[at]!.matches('.modes .pick')) {
      // the scenes' mode: ←/→ choose the one beside it (a radio group)
      e.preventDefault();
      const bs = [...list[at]!.parentElement!.querySelectorAll<HTMLElement>('.pick')], i = bs.indexOf(list[at]!);
      bs[(i + (e.key === 'ArrowLeft' ? -1 : 1) + bs.length) % bs.length]!.click();
    }
  }
  private focusFirst(): void {
    const sel = this.items()[0];
    if (sel) { sel.focus({ preventScroll: true }); this.mark(sel); }
  }

  // ------------------------------------------------------------ dozing and waking (once per page load)
  /**
   * Desktop: the wake screen is the menu's own column (the title where the menu's title is, the button
   * where the list appears), so waking swaps the button for the list in place. Phones keep their band.
   */
  private showWake(): void {
    this.screen('main', `<h1 class="px disp title">agent-pov</h1>
      <p class="tag">${esc(clock())}. The dev dozed off at the desk.</p>
      <nav class="menu" aria-label="Wake up"><button type="button" class="item sel" id="wake">${CUR}<span class="px">Click to wake</span></button></nav>
      <div class="foot"><p class="body" id="menu-hint">Sound fades in as they wake.</p><p class="hint desk-only">or press any key</p></div>`);
  }
  // the waking tap is only a wake: its click (on a phone it lands on whatever the menu now shows under the finger,
  // such as Scenes) opens nothing
  private doze(): void {
    const st = this.stage;
    if (!isPhoneLayout()) this.showWake();
    st.setEyes(0.4, 0.01);
    st.rig.playPath(dozePath(st.skin.shots, st.portrait));
    const wake = (e: Event) => {
      if ((e as KeyboardEvent).key && ['Tab', 'Shift', 'Control', 'Alt', 'Meta'].includes((e as KeyboardEvent).key)) return;
      if ((e.target as Element | null)?.closest?.('#settings, #home-gear')) return;
      document.removeEventListener('pointerdown', wake, true); document.removeEventListener('keydown', wake, true);
      e.preventDefault();
      // a press on a control already on screen (Start on the demo's choice step, a corner chip) is the viewer's choice:
      // its click goes through; on the wake button or the bare scene the click is eaten
      const ctl = (e.target as Element | null)?.closest?.('button, a, input, select, textarea, [role=button]');
      if (!ctl || ctl.id === 'wake') eatWakeClick(e);
      this.wake(); // Settings never opens by itself: a first visit gets the menu's Start here (showMain)
    };
    document.addEventListener('pointerdown', wake, true); document.addEventListener('keydown', wake, true);
  }
  /** The first gesture: audio unlocks inside it, the eyes open, the sound fades in, the menu appears over the still shot. */
  wake(then: () => void = () => this.showMain({ fromWake: true })): void {
    if (this.state !== 'doze') return;
    const st = this.stage, a = this.view.audio;
    setTimeout(() => uiSound('wake'), 300); // once the sound is unlocked by this very gesture
    a.unlock(st.skin.ambience).catch(() => {});
    a.fadeIn(3);
    st.setEyes(0, 1.1);
    this.el.classList.remove('dozing');
    this.state = 'main';
    this.soundLabel();
    st.laptop.lock.nudge(this.stage.laptop.now()); // the screen saver gives way to the lock screen
    this.menuShot();
    then();
    setTimeout(() => this.prewarm(), 2500);
  }
  private prewarm(): void {
    // a data-saving or slow connection loads only the scene on screen: another builds when it is picked
    const c = (navigator as Navigator & { connection?: { saveData?: boolean; effectiveType?: string } }).connection;
    if (c?.saveData || /^(slow-2g|2g|3g)$/.test(c?.effectiveType ?? '')) return;
    void this.switcher.prewarm(this.sceneOrder(), () => !this.inMenu);
  }
  /** The scenes a switch is likely to go to: the chosen few in mode 'some', else all. */
  private sceneOrder(): string[] {
    const ids = Object.keys(SCENES), few = setting('sceneSet').filter(id => ids.includes(id));
    return setting('sceneMode') === 'some' && few.length ? few : ids;
  }

  // ------------------------------------------------------------ the main menu
  /**
   * A new panel. The old one leaves as a quick dissolve over it (a copy that takes no input) while the new
   * one comes in in the skin's own motion (home.css): nothing waits, so input is never blocked.
   */
  private screen(cls: string, html: string, { anim = true } = {}): void {
    const moving = anim && !this.shot.reduced && this.state !== 'doze';
    if (moving && this.card.childElementCount && this.el.offsetParent !== null) {
      const ghost = this.card.cloneNode(true) as HTMLElement;
      ghost.removeAttribute('id'); ghost.classList.remove('enter', 'more'); ghost.classList.add('leave');
      ghost.querySelectorAll('[id]').forEach(e => e.removeAttribute('id'));
      ghost.style.cssText = `top:${this.card.offsetTop}px;left:${this.card.offsetLeft}px;width:${this.card.offsetWidth}px;height:${this.card.offsetHeight}px;margin:0`;
      ghost.setAttribute('aria-hidden', 'true'); ghost.inert = true;
      this.card.parentElement!.appendChild(ghost); ghost.scrollTop = this.card.scrollTop;
      setTimeout(() => ghost.remove(), 260);
    }
    this.card.parentElement!.className = `band col ${cls}`;
    this.card.className = `inner${cls === 'main' ? '' : ' frame'}`;
    this.card.innerHTML = html;
    this.card.scrollTop = 0;
    if (moving) { [...this.card.children].forEach((c, i) => (c as HTMLElement).style.setProperty('--i', String(i))); void this.card.offsetWidth; this.card.classList.add('enter'); }
    requestAnimationFrame(() => this.moreCue());
  }
  private head(title: string): string {
    return `<div class="head"><h2 class="px disp frame-title">${esc(title)}</h2><button type="button" class="chip ghost px" data-act="back" aria-label="Back (Esc)">&lt; Back</button></div><div class="rule"></div>`;
  }
  /** The main menu; `fromWake`: the list grows in place where the wake button was (the title stays put). */
  showMain({ fromWake = false } = {}): void {
    this.state = 'main'; this.pairStop = true; this.clearTimers(); this.stopPreview();
    nav.closed('screen'); // back on the main menu: a menu screen's history entry goes
    const last = read<Last>(LAST);
    const MENU_HINTS: string[] = [];
    const item = (go: string, label: string, hint: string) => (MENU_HINTS.push(hint), '') + `<button type="button" class="item" data-go="${go}" data-hint="${esc(hint)}">${CUR}<span class="px">${esc(label)}</span></button>`;
    this.screen('main', `<h1 class="px disp title">agent-pov</h1>
      <p class="tag">Watch a coding agent work, from the chair.</p>
      <nav class="menu" aria-label="Menu">
        ${item('demo', 'Watch the demo', 'A recorded coding session, about four minutes, with sound.')}
        ${item('agent', 'Watch my agent', 'Claude Code, Codex or OpenCode on this machine.')}
        ${last ? item('last', 'Continue', `${last.title}: ${last.route.kind === 'replay' ? 'replay this view' : 'live, a new view'}.`) : ''}
        ${item('library', 'Library', 'Past views, the ones you starred, and your clips.')}
        ${item('scenes', 'Scenes', 'The room you watch from: one, a few, or shuffle.')}
      </nav>
      ${!setupSeen() ? `<div class="start-here" id="start-here" role="note" aria-labelledby="sh-h">${this.startHereHTML()}</div>` : ''}
      <div class="foot"${setupSeen() ? '' : ' hidden'}>${reserve('body', 'menu-hint', MENU_HINTS)}<p class="hint desk-only"><b>↑ ↓</b> choose · <b>Enter</b> select</p></div>`, { anim: !fromWake });
    this.wireStartHere();
    this.el.classList.remove('dozing');
    if (fromWake && !this.shot.reduced) {
      const menu = this.card.querySelector<HTMLElement>('.menu')!;
      [...menu.children].forEach((c, i) => (c as HTMLElement).style.setProperty('--i', String(i)));
      menu.classList.add('grow');
      this.fade(this.card.querySelector<HTMLElement>('.tag')!);
    }
    const on = (go: string, f: () => void) => { const b = this.card.querySelector<HTMLElement>(`[data-go=${go}]`); if (b) b.onclick = f; };
    on('demo', () => { void this.choose({ kind: 'demo', at: 0 }, 'the demo'); });
    on('agent', () => this.showPicker());
    on('library', () => { void this.showLibrary(); });
    on('last', () => this.choose(last!.route, last!.title));
    on('scenes', () => this.showScenes());
    this.focusFirst();
  }

  // ------------------------------------------------------------ Start here (a first visit)
  /**
   * A first visit: three short lines under the menu instead of its hints, saying where to begin (the demo), what
   * Watch my agent will find, and, only with no narrator, that a key is optional. Its one button goes where
   * something needs doing (Setup when no session was found; else the narrator's key). It goes for good with
   * Got it, or once anything starts; Settings never opens by itself.
   */
  private startHereHTML(): string {
    const s = this.server, set = s.setup, out = signedOut(s.status), n = set?.sessions;
    const agent = out ? 'Watch my agent needs the link the server printed (it ends in ?token=…).'
      : n == null ? 'Watch my agent: your Claude Code, Codex or OpenCode sessions on this machine.'
      : n ? `Watch my agent: ${n} session${n === 1 ? '' : 's'} found on this machine.` : 'Watch my agent: no sessions found yet. Setup says why.';
    const needSetup = !out && !!set && (!set.ready || n === 0), addKey = !out && !!s.data && !s.data.narrator;
    return `<p class="px label" id="sh-h">Start here</p>
      <ol class="sh-list">
        <li class="body">Watch the demo: about four minutes, nothing to set up.</li>
        <li class="body">${esc(agent)}</li>
        ${addKey ? "<li class=\"body\">Optional: a key in Settings adds a narrator that picks the dev's lines.</li>" : ''}
      </ol>
      <div class="sh-acts">${needSetup ? '<button type="button" class="chip small sh-act" data-sh="setup">Setup</button>' : addKey ? '<button type="button" class="chip small sh-act" data-sh="key">Add a key</button>' : ''}<button type="button" class="chip small ghost sh-act" data-sh="done">Got it</button></div>`;
  }
  private wireStartHere(): void {
    const box = this.card.querySelector<HTMLElement>('#start-here'); if (!box) return;
    box.querySelector<HTMLElement>('[data-sh=setup]')?.addEventListener('click', () => this.view.panel.open());
    box.querySelector<HTMLElement>('[data-sh=key]')?.addEventListener('click', () => this.view.panel.reveal('narrator', 'Narrator'));
    box.querySelector<HTMLElement>('[data-sh=done]')!.onclick = () => {
      markSetupSeen(); box.remove();
      const foot = this.card.querySelector<HTMLElement>('.foot'); if (foot) foot.hidden = false;
      this.focusFirst();
    };
  }
  /** The server answered (or changed): Start here says what is true now. */
  private syncStartHere(): void {
    const box = this.card.querySelector<HTMLElement>('#start-here');
    if (!box || this.state !== 'main') return;
    const had = box.contains(document.activeElement) ? (document.activeElement as HTMLElement).dataset.sh : null;
    box.innerHTML = this.startHereHTML(); this.wireStartHere();
    if (had) box.querySelector<HTMLElement>(`[data-sh=${had}]`)?.focus();
  }

  // ------------------------------------------------------------ the Library
  /** Past views (each saved session, newest first; it opens to its views, each its own replay), the starred views,
   *  and the kept clips. `open`: the session whose views show (after a star, the list stays as it was). */
  async showLibrary(tab: 'past' | 'starred' | 'clips' = 'past', open: string | null = null): Promise<void> {
    this.state = 'library'; this.pairStop = true; this.clearTimers(); this.stopPreview(); nav.open('screen');
    if (signedOut(this.server.status)) return this.showSignIn('Library');
    const tabs: Array<[typeof tab, string]> = [['past', 'Past views'], ['starred', 'Starred'], ['clips', 'Clips']];
    this.screen('wide library', `${this.head('Library')}
      <div class="picks lib-tabs" role="radiogroup" aria-label="Show">${tabs.map(([k, t]) => `<button type="button" class="chip px pick" role="radio" data-tab="${k}" aria-checked="${k === tab}" aria-label="${t}"><span class="long">${t}</span><span class="short" aria-hidden="true">${t.split(' ')[0]}</span></button>`).join('')}</div>
      <div id="lib-list" class="lists"><p class="meta">Loading…</p></div>`);
    this.card.querySelector<HTMLElement>('[data-act=back]')!.onclick = () => this.showMain();
    this.card.querySelectorAll<HTMLElement>('[data-tab]').forEach((b) => { b.onclick = () => { void this.showLibrary(b.dataset.tab as typeof tab); }; });
    const r = await api<LibraryData>('/api/library');
    const box = this.card.querySelector<HTMLElement>('#lib-list');
    if (this.state !== 'library' || !box) return;
    if (!r.ok) { box.innerHTML = `<p class="meta">${esc(r.error)}</p>`; return; }
    const day = (ms: number) => new Date(ms).toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short' });
    const time = (ms: number) => new Date(ms).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });
    const len = (sec: number) => `${Math.floor(sec / 60)}:${String(Math.round(sec % 60)).padStart(2, '0')}`;
    const whoOf = (v: LibView) => (v.switches?.length ? [v.persona, ...v.switches.map(w => w.persona)].map(p => (p ? personaLabel(p) : '?')).filter((p, i, a) => i === 0 || p !== a[i - 1]).join(' → ') : v.persona ? whoLabel({ persona: v.persona, voice: v.voice || 'none' }) : '');
    const sessionOf = (id: string) => r.data.sessions.find(x => x.id === id);
    const title = (id: string) => sessionOf(id)?.title || id;
    const when = (v: LibView) => `${day(v.started)} · ${time(v.started)}`;
    // a view: when it began, how long, who spoke; its own star (with the session's title where views of several sessions mix)
    const viewRow = (id: string, v: LibView, withTitle: boolean) => `<div class="srow-wrap lib-row lib-view">
        <button type="button" class="item srow" data-view="${esc(id)}" data-n="${v.n}">${CUR}<span class="body">${withTitle ? esc(shortTitle(title(id))) : esc(when(v))}</span><span class="meta">${withTitle ? `${esc(when(v))} · ` : ''}${len(v.length)}${whoOf(v) ? ` · ${esc(whoOf(v))}` : ''}</span></button>
        <button type="button" class="chip px small star" data-star="${esc(id)}" data-n="${v.n}" aria-pressed="${v.starred}" aria-label="${v.starred ? 'Unstar this view' : 'Star this view'}">${v.starred ? '★' : '☆'}</button></div>`;
    if (tab === 'clips') {
      const clipWhen = (c: LibraryData['clips'][number]) => { const v = sessionOf(c.session)?.views.find(x => x.n === c.view); return v ? ` · ${when(v)}` : ''; };
      box.innerHTML = r.data.clips.map(c => `<div class="srow-wrap lib-row">
          <button type="button" class="item srow" data-clip="${esc(c.id)}">${CUR}<span class="body">${esc(c.name)}</span><span class="meta">${esc(shortTitle(title(c.session)))}${esc(clipWhen(c))} · ${len(c.start)}–${len(c.end)}</span></button>
          <button type="button" class="chip px small" data-rename="${esc(c.id)}">Rename</button><button type="button" class="chip px small" data-drop="${esc(c.id)}">Forget</button></div>`).join('')
        || '<p class="meta">No clips yet. While a view replays, Keep a clip… in its ⋯ menu saves the part you want.</p>';
      box.querySelectorAll<HTMLElement>('[data-clip]').forEach((b) => { const c = r.data.clips.find(x => x.id === b.dataset.clip)!; b.onclick = () => void this.start({ kind: 'replay', id: c.session, view: c.view, at: c.start, until: c.end }, c.name); });
      // rename in place: the name becomes a field (Enter or Save keeps it, Esc or Cancel puts it back)
      box.querySelectorAll<HTMLElement>('[data-rename]').forEach((b) => { b.onclick = () => {
        const c = r.data.clips.find(x => x.id === b.dataset.rename)!, wrap = b.closest<HTMLElement>('.srow-wrap')!;
        wrap.innerHTML = `<form class="field lib-rename" autocomplete="off"><input type="text" maxlength="80" value="${esc(c.name)}" aria-label="The clip's name" spellcheck="false"><button type="submit" class="chip px">Save</button><button type="button" class="chip px" data-act="cancel">Cancel</button></form>`;
        const f = wrap.querySelector<HTMLFormElement>('form')!, input = f.querySelector<HTMLInputElement>('input')!;
        input.focus(); input.select();
        input.onkeydown = (e) => { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); void this.showLibrary('clips'); } };
        f.querySelector<HTMLElement>('[data-act=cancel]')!.onclick = () => void this.showLibrary('clips');
        f.onsubmit = async (e) => { e.preventDefault(); const name = input.value.trim(); if (name) await api(`/api/clips?cid=${c.id}`, { method: 'PUT', body: { name } }); void this.showLibrary('clips'); };
      }; });
      box.querySelectorAll<HTMLElement>('[data-drop]').forEach((b) => { b.onclick = async () => { await api(`/api/clips?cid=${b.dataset.drop}`, { method: 'DELETE' }); void this.showLibrary('clips'); }; });
    } else if (tab === 'starred') {
      const starred = r.data.sessions.flatMap(x => x.views.filter(v => v.starred).map(v => ({ id: x.id, v }))).sort((a, b) => b.v.started - a.v.started);
      box.innerHTML = starred.map(({ id, v }) => viewRow(id, v, true)).join('') || '<p class="meta">Nothing starred yet: the ☆ beside a view keeps it here.</p>';
    } else {
      // a session opens to its views (one open at a time), newest first
      box.innerHTML = r.data.sessions.map(x => { const isOpen = x.id === open, newest = x.views[0]!;
        return `<div class="lib-session">
          <div class="srow-wrap lib-row"><button type="button" class="item srow lib-open" data-session="${esc(x.id)}" aria-expanded="${isOpen}">${CUR}<span class="body">${esc(shortTitle(x.title || x.id))}<span class="chev" aria-hidden="true"></span></span><span class="meta">Last watched ${esc(when(newest))}</span></button></div>
          <div class="lib-views" ${isOpen ? '' : 'hidden'}>${x.views.map(v => viewRow(x.id, v, false)).join('')}</div></div>`; }).join('')
        || '<p class="meta">Nothing watched yet. Each time you watch a session for more than 15 seconds, that view is kept here.</p>';
      box.querySelectorAll<HTMLElement>('[data-session]').forEach((b) => { b.onclick = () => {
        const opening = b.getAttribute('aria-expanded') !== 'true';
        box.querySelectorAll<HTMLElement>('[data-session]').forEach((o) => { o.setAttribute('aria-expanded', String(opening && o === b)); o.closest('.lib-session')!.querySelector<HTMLElement>('.lib-views')!.hidden = !(opening && o === b); });
        box.querySelectorAll('.replay-how').forEach(h => h.remove());
      }; });
    }
    if (tab !== 'clips') {
      box.querySelectorAll<HTMLElement>('[data-star]').forEach((b) => { b.onclick = async () => {
        const on = b.getAttribute('aria-pressed') !== 'true', n = Number(b.dataset.n);
        const res = await api('/api/star', { method: 'POST', body: { id: b.dataset.star, view: n, on } });
        if (!res.ok) return;
        if (tab === 'starred') { void this.showLibrary('starred'); return; }
        b.setAttribute('aria-pressed', String(on)); b.setAttribute('aria-label', on ? 'Unstar this view' : 'Star this view'); b.textContent = on ? '★' : '☆';
      }; });
      box.querySelectorAll<HTMLElement>('[data-view]').forEach((b) => { b.onclick = () => this.replayChoice(b, { id: b.dataset.view!, title: title(b.dataset.view!), view: Number(b.dataset.n) }); });
    }
    this.moreCue();
    if (open) box.querySelector<HTMLElement>(`[data-session="${CSS.escape(open)}"]`)?.focus(); else this.focusFirst();
  }
  /** How to replay a view: the long waits shorter (the default), or in real time, uninterrupted. */
  private replayChoice(row: HTMLElement, x: { id: string; title: string; view: number }): void {
    const wrap = row.closest('.srow-wrap')!;
    this.card.querySelectorAll('.replay-how').forEach(h => h.remove());
    const how = document.createElement('div'); how.className = 'replay-how';
    how.innerHTML = '<button type="button" class="chip px small" data-full="0">Skip the waits</button><button type="button" class="chip px small" data-full="1">Full, uninterrupted</button>';
    wrap.append(how);
    how.querySelectorAll<HTMLElement>('[data-full]').forEach((b) => { b.onclick = () => void this.start({ kind: 'replay', id: x.id, view: x.view, at: 0, ...(b.dataset.full === '1' ? { full: true } : {}) }, x.title || x.id); });
    how.querySelector<HTMLElement>('[data-full="0"]')!.focus();
  }

  // ------------------------------------------------------------ scenes
  /** One scene, a few, or shuffle; a pick is the blink now. Shuffle and a few draw one per visit (main.ts). */
  showScenes(keepFocus = false): void {
    const act = document.activeElement as HTMLElement | null;
    const focused = keepFocus ? act?.dataset?.scene ?? (act?.dataset?.mode ? 'mode' : null) : null;
    this.state = 'scenes'; this.pairStop = true; this.clearTimers(); this.stopPreview(); nav.open('screen');
    const mode = setting('sceneMode'), cur = this.stage.skin.id, few = new Set(setting('sceneSet'));
    this.screen('wide scenes', `${this.head('Scenes')}
      <p class="px label pick-label" id="mode-label">Each visit</p>
      <div class="picks modes" role="radiogroup" aria-labelledby="mode-label">${MODES.map(m => `<button type="button" class="chip px pick" role="radio" data-mode="${m}" aria-checked="${m === mode}" tabindex="${m === mode ? 0 : -1}">${esc(MODE_LABEL[m])}</button>`).join('')}</div>
      ${reserve('meta mode-hint', 'mode-hint', Object.values(MODE_HINT), MODE_HINT[mode])}
      <div class="scene-list" role="list">${Object.entries(SCENES).map(([id, s]) => `<div class="srow-wrap" role="listitem">
        <button type="button" class="item scene" data-scene="${esc(id)}" aria-current="${id === cur}">${CUR}<img src="${esc(s.thumb)}" alt="" width="64" height="48"><span class="px">${esc(s.name)}</span>${id === cur ? '<span class="meta now">now</span>' : ''}</button>
        ${mode === 'some' ? `<button type="button" class="chip px tick" data-tick="${esc(id)}" aria-pressed="${few.has(id)}" aria-label="Include ${esc(s.name)}">${few.has(id) ? '[x]' : '[ ]'}</button>` : ''}
      </div>`).join('')}</div>
      <p class="meta">Switching is a blink. While you watch, the Scenes button in the bar switches too.</p>`);
    this.card.querySelector<HTMLElement>('[data-act=back]')!.onclick = () => this.showMain();
    this.card.querySelectorAll<HTMLElement>('[data-mode]').forEach((b) => { b.onclick = () => { if (setting('sceneMode') !== b.dataset.mode) { setSetting('sceneMode', b.dataset.mode as SceneMode); this.showScenes(true); } }; });
    this.card.querySelectorAll<HTMLElement>('[data-scene]').forEach((b) => { b.onclick = () => { void this.switcher.to(b.dataset.scene!); }; });
    this.card.querySelectorAll<HTMLElement>('[data-tick]').forEach((b) => {
      b.onclick = () => {
        const id = b.dataset.tick!, s = new Set(setting('sceneSet'));
        if (s.has(id)) s.delete(id); else s.add(id);
        setSetting('sceneSet', Object.keys(SCENES).filter(k => s.has(k)));
        this.showScenes(true);
        this.card.querySelector<HTMLElement>(`[data-tick="${CSS.escape(id)}"]`)?.focus();
      };
    });
    const back = focused === 'mode' ? this.card.querySelector<HTMLElement>('.modes [aria-checked=true]') : focused ? this.card.querySelector<HTMLElement>(`[data-scene="${CSS.escape(focused)}"]`) : null;
    if (back) { back.focus({ preventScroll: true }); this.mark(back); } else this.focusFirst();
  }

  // ------------------------------------------------------------ the session picker
  /** Signed out: one sign-in card and Back; no list, no pairing code, no ID box (none of them can work). */
  private showSignIn(title: string): void {
    nav.open('screen');
    this.screen('wide signin', `${this.head(title)}${tokenHTML(true)}`);
    this.card.querySelector<HTMLElement>('[data-act=back]')!.onclick = () => this.showMain();
    this.focusFirst();
    this.card.querySelector<HTMLElement>('[data-act=back]')!.focus();
  }
  async showPicker(): Promise<void> {
    this.state = 'picker'; this.pairStop = true; this.clearTimers(); this.stopPreview(); nav.open('screen');
    if (signedOut(this.server.status)) return this.showSignIn('Watch my agent');
    this.screen('wide picker', `${this.head('Watch my agent')}
      <div id="lists" class="lists"><p class="meta">Looking for sessions…</p></div>
      <div class="rule"></div>
      <div id="pair-box"><button type="button" class="item" id="pair-go" data-hint="">${CUR}<span class="px">Pair with a code</span></button>
        <p class="meta">A code to paste into your agent's chat. The session shows up here.</p></div>
      <form id="byid" autocomplete="off" novalidate><label class="px label" for="sid">Enter a session ID</label>
        <div class="field"><input id="sid" type="text" spellcheck="false" placeholder="session ID" aria-describedby="sid-where sid-hint"><button type="submit" class="chip px">Go</button></div>
        <p class="meta" id="sid-where">${esc(ID_WHERE)}</p>
        <p class="hint" id="sid-hint" aria-live="polite"></p></form>`);
    this.card.querySelector<HTMLElement>('[data-act=back]')!.onclick = () => this.showMain();
    this.card.querySelector<HTMLElement>('#pair-go')!.onclick = () => this.pair();
    this.card.querySelector<HTMLFormElement>('#byid')!.onsubmit = (e) => {
      e.preventDefault();
      const v = this.card.querySelector<HTMLInputElement>('#sid')!.value.trim(), hint = this.card.querySelector<HTMLElement>('#sid-hint')!;
      if (!SESSION_ID.test(v)) { hint.textContent = v ? 'A session ID has no spaces: letters, digits and - _ . : / only.' : 'Paste a session ID first.'; hint.className = 'hint err'; return; }
      this.choose({ kind: 'follow', id: v, persona: null, voice: null, autostart: true }, v.slice(0, 40));
    };
    this.focusFirst();
    await this.loadSessions();
    if (this.state === 'picker' && !this.card.contains(document.activeElement)) this.focusFirst();
    // the list redraws every few seconds while nothing in it has the focus; with the server away, always (nothing to lose)
    this.timers.push(setInterval(() => { if (!document.hidden && this.state === 'picker' && (this.serverAway || !this.card.contains(document.activeElement))) this.loadSessions(); }, 5000));
  }
  /** The last list answer was "the server isn't answering". */
  private serverAway = false;
  private async loadSessions(): Promise<void> {
    const box = this.card.querySelector<HTMLElement>('#lists');
    if (!box) return;
    const r = await api<{ sessions: PublicSession[]; narrator: { provider: string; model: string } | null }>('/api/sessions');
    if (this.state !== 'picker' || !box.isConnected) return;
    // with the server away, pairing and the ID box can't work: they wait (the list asks again every few seconds)
    const away = this.serverAway = !r.ok && r.status === 0;
    for (const q of ['#pair-box', '#byid']) { const e = this.card.querySelector<HTMLElement>(q); if (e) e.hidden = away; }
    if (!r.ok) {
      if (signedOut(r.status)) { this.server.status = r.status; this.showSignIn('Watch my agent'); return; }
      box.innerHTML = `<p class="meta">${esc(r.error)}</p>${away ? '<button type="button" class="chip px small" data-act="retry">Retry</button>' : ''}`;
      const again = box.querySelector<HTMLElement>('[data-act=retry]');
      if (again) again.onclick = () => { again.textContent = 'Asking…'; void this.loadSessions(); };
      return;
    }
    const now = Date.now(), groups = groupSessions(r.data.sessions).filter(g => g.sessions.length);
    const cls = { running: 'st-run', waiting: 'st-wait', ended: 'st-end' } as const;
    box.innerHTML = groups.map(g => `<div class="group"><div class="label px ${cls[g.key]}"><span class="dot"></span><span class="stt">${esc(g.title)}</span> <span class="n">${g.sessions.length}</span></div>
        ${g.sessions.slice(0, 30).map(s => this.rowHTML(s, now)).join('')}</div>`).join('')
      || `<p class="meta">No sessions on this machine yet. Start one in Claude Code, Codex or OpenCode, or pair one with a code.</p>`;
    this.moreCue();
    box.querySelectorAll<HTMLElement>('[data-forget]').forEach((b) => { b.onclick = () => void this.forget(b.dataset.forget!, b.dataset.title || ''); });
    box.querySelectorAll<HTMLElement>('[data-route]').forEach((b) => {
      b.onclick = () => { const s = r.data.sessions.find(x => x.id === b.dataset.id)!; this.choose(JSON.parse(b.dataset.route!) as Route, s.title || s.id, s); };
    });
  }
  /** A session: its title and one line of where it stands; the row itself does the main action, which it names
   *  (▸ Watch live, ▸ Replay, ▸ Catch up); a second action (Replay a saved one) and Forget are small buttons under it. */
  private rowHTML(s: PublicSession, now: number): string {
    const acts = actionsFor(s), first = acts.find(a => a.primary) ?? acts[0];
    const rest = acts.filter(a => a !== first), meta = metaLine(s, now).join(' · ');
    const forget = s.saved && s.state === 'ended';
    const more = rest.length || forget ? `<div class="acts">${rest.map(a => `<button type="button" class="chip small" data-id="${esc(s.id)}" data-route="${esc(JSON.stringify(a.route))}" aria-label="${esc(`${a.label}: ${shortTitle(s.title || s.id)}`)}">${esc(a.label)}</button>`).join('')}${forget ? `<button type="button" class="chip small ghost" data-forget="${esc(s.id)}" data-title="${esc(s.title || s.id)}" aria-label="${esc(`Forget the saved views of: ${shortTitle(s.title || s.id)}`)}">Forget…</button>` : ''}</div>` : '';
    return `<div class="srow-wrap sess">
      ${first ? `<button type="button" class="item srow" data-id="${esc(s.id)}" data-route="${esc(JSON.stringify(first.route))}">${CUR}<span class="body">${esc(shortTitle(s.title || s.id))}</span><span class="meta"><span class="where">${esc(meta)}</span><span class="go">▸ ${esc(first.label)}</span></span></button>` : ''}
      ${more}
    </div>`;
  }

  /** Forget what agent-pov saved of a session, after a plain confirm (the agent's own session stays). */
  private async forget(id: string, title: string): Promise<void> {
    const d = document.createElement('dialog');
    d.className = 'pov'; d.setAttribute('aria-labelledby', 'fg-h');
    skinChrome(d, this.stage.skin.id);
    d.innerHTML = `<div class="dlg-body"><h2 id="fg-h">Forget “${esc(title.slice(0, 60))}”?</h2>
      <ul class="ways"><li>Its saved views (their replays and voice clips) go.</li><li>The agent's own session is not touched.</li></ul>
      <p class="small" id="fg-msg" aria-live="polite"></p></div>
      <div class="dlg-acts"><button type="button" class="btn" data-act="no">Cancel</button><button type="button" class="btn go" data-act="yes">Forget</button></div>`;
    document.body.appendChild(d);
    const close = () => { if (d.open) d.close(); d.remove(); };
    d.querySelector<HTMLElement>('[data-act=no]')!.onclick = close;
    d.addEventListener('close', () => d.remove());
    d.querySelector<HTMLElement>('[data-act=yes]')!.onclick = async () => {
      const r = await api<{ removed: boolean; clips: number }>(`/api/sessions?id=${encodeURIComponent(id)}`, { method: 'DELETE' });
      if (!r.ok) { d.querySelector('#fg-msg')!.textContent = r.error; return; }
      close(); void this.loadSessions();
    };
    d.showModal();
  }

  // ------------------------------------------------------------ pairing
  private async pair(): Promise<void> {
    const box = this.card.querySelector<HTMLElement>('#pair-box')!;
    box.innerHTML = '<p class="meta">Making a code…</p>';
    const r = await api<PairCode>('/api/pair', { method: 'POST' });
    if (!r.ok) { box.innerHTML = r.status === 401 || r.status === 403 ? tokenHTML(true) : `<p class="hint err">${esc(r.error)}</p>`; return; }
    this.showCode(r.data.code, r.data.expires, r.data.message);
  }
  /** The code, its copy button and the line to paste; polls until the agent's chat holds it. */
  async showCode(code: string, expires: number, message: string): Promise<void> {
    const box = this.card.querySelector<HTMLElement>('#pair-box');
    if (!box) return;
    box.innerHTML = `<div class="label px">Pair with a code</div>
      <div class="pair"><code class="px code" id="pair-code">${esc(code)}</code><button type="button" class="chip px" id="pair-copy">Copy</button></div>
      <p class="meta">Paste this line into your agent's chat (Claude Code, Codex or OpenCode):</p>
      <p class="body line"><code id="pair-line">${esc(message)}</code></p>
      <p class="meta" id="pair-state" aria-live="polite">Waiting for it… <span id="pair-left">${timeLeft(expires, Date.now())}</span> left</p>`;
    box.querySelector<HTMLElement>('#pair-copy')!.onclick = async (e) => {
      const b = e.currentTarget as HTMLElement;
      try { await navigator.clipboard.writeText(message); b.textContent = 'Copied'; }
      catch { const sel = getSelection(); const rg = document.createRange(); rg.selectNodeContents(box.querySelector('#pair-line')!); sel?.removeAllRanges(); sel?.addRange(rg); b.textContent = 'Selected'; }
    };
    this.pairStop = false;
    const left = setInterval(() => { const el = box.querySelector('#pair-left'); if (el) el.textContent = timeLeft(expires, Date.now()); }, 1000);
    this.timers.push(left);
    const out = await pollPair(code, expires, { fetch: (u) => fetch(u, { cache: 'no-store' }), sleep: wait, now: Date.now, stopped: () => this.pairStop || !box.isConnected });
    clearInterval(left);
    const st = box.querySelector<HTMLElement>('#pair-state');
    if (out.status === 'paired') { this.choose({ kind: 'follow', id: out.session.id, persona: null, voice: null, autostart: true }, out.session.title || 'the paired session'); return; }
    if (!st) return;
    if (out.status === 'expired') { st.innerHTML = 'That code expired. <button type="button" class="chip px" id="pair-again">New code</button>'; st.querySelector<HTMLElement>('#pair-again')!.onclick = () => this.pair(); }
    if (out.status === 'error') st.innerHTML = out.message === 'token' ? tokenHTML(true) : esc(out.message);
  }
  /** A /?demo address (a reload, a shared link): the demo's choice step first, never straight into playing. */
  openDemo(at = 0): void {
    if (this.state === 'doze') this.wake(() => {}); // no gesture yet: Start is the click that unlocks the sound
    void this.choose({ kind: 'demo', at }, 'the demo');
  }
  /** A ?pair=<code> link: the picker, with that code's status shown and polled. */
  async openPair(code: string): Promise<void> {
    if (this.state === 'doze') this.wake(() => {}); // no gesture yet: the sound waits for the first click
    await this.showPicker();
    const r = await api<{ status: string; expires: number }>(`/api/pair/${encodeURIComponent(code)}`);
    const box = this.card.querySelector<HTMLElement>('#pair-box');
    if (!box) return;
    if (!r.ok) { box.innerHTML = r.status === 401 || r.status === 403 ? tokenHTML(true) : `<p class="hint err">That code is unknown or has expired. Make a new one.</p>`; return; }
    this.showCode(code, r.data.expires, code);
  }

  // ------------------------------------------------------------ setup
  /** A session was picked: consent if it is needed, then Pick the dev. */
  async choose(route: Route, title: string, s?: PublicSession): Promise<void> {
    const from = this.state === 'picker' ? 'picker' : 'main'; // the demo and Continue come from the menu
    if (route.kind === 'follow' && !(await this.consentFor(route.id, title, s))) return;
    this.target = { route, title, from };
    this.showSetup(); // always shown, the last choice pre-selected: who speaks is chosen before every episode
  }
  /** Back from Pick the dev (its Back, Esc, Backspace): to where it was opened from. */
  private backFromSetup(): void { if (this.target?.from === 'picker') void this.showPicker(); else this.showMain(); }
  /**
   * The consent pop-up (consent.ts) before the first narration of a session: only when a narrator is set
   * and no consent is on record. Cancel keeps the picker. The session must be found first: an ID the server
   * doesn't know (yet) is looked for again a few times, then the picker says so and keeps the ID; never on
   * to Pick the dev without an answer.
   */
  private async consentFor(id: string, title: string, s?: PublicSession): Promise<boolean> {
    if (s?.consented) return true;
    const run = ++this.lookRun;
    const r = await lookUpSession<ConsentInfo>({
      get: () => api<ConsentInfo>(`/api/consent?id=${encodeURIComponent(id)}`),
      sleep: wait, stopped: () => run !== this.lookRun,
      // a session picked here may be brand new (its file appears once its agent writes); one remembered elsewhere (Continue) isn't
      tries: this.state === 'picker' ? 4 : 1,
      onRetry: () => this.idHint('Looking for that session…'),
    });
    if (!r) return false;
    if (!r.ok) { this.cantFollowHere(id, r); return false; }
    this.idHint('');
    if (!needsConsent(r.data)) return true;
    return askConsent(r.data, {
      // named by its title and folder when it is listed (an ID typed in has neither: the question alone)
      title: s?.title || undefined, project: s?.project || undefined,
      post: async () => { const p = await api<ConsentInfo>('/api/consent', { method: 'POST', body: { id } }); return p.ok ? null : p.error; },
    }).done;
  }
  /** A session lookup in flight: a newer pick or another screen stops it. */
  private lookRun = 0;
  /** The session can't be followed from here: the picker says why and keeps the ID in its field, or the sign-in card shows. */
  private cantFollowHere(id: string, r: { status: number; error: string }): void {
    const why = cantFollow(r.status);
    if (why === 'signed-out') { this.server.status = r.status; void this.showPicker(); return; }
    if (this.state !== 'picker') void this.showPicker();
    const input = this.card.querySelector<HTMLInputElement>('#sid');
    if (input && !input.value.trim()) input.value = id;
    this.idHint(why ? CANT_FOLLOW[why] : r.error, true);
  }
  /** The line under the session ID field (the picker's). */
  private idHint(text: string, err = false): void {
    const h = this.card.querySelector<HTMLElement>('#sid-hint');
    if (h) { h.textContent = text; h.className = err ? 'hint err' : 'hint'; }
  }
  showSetup(): void {
    if (!this.target) return this.showMain();
    this.state = 'setup'; this.pairStop = true; this.clearTimers(); nav.open('screen');
    const d = this.server.data;
    // the happy one first (on the left), then the grumpy one (the voices come in voices.ts' order)
    const personas = (d?.options.personas.map(p => p.id) ?? Object.keys(PREVIEWS.personas)).sort((a, b) => Number(b === 'happy') - Number(a === 'happy'));
    if (!personas.includes(setting('persona'))) setSetting('persona', personas[0] || 'grumpy');
    // the voice: the voices the prepared lines were recorded in (voices.ts), the last choice pre-selected, else the
    // personality's own
    const known = voices();
    if (!known.library.some(v => v.id === setting('voice'))) setSetting('voice', voiceNow(setting('persona'), setting('voice'), known));
    const demo = this.target.route.kind === 'demo';
    // voices by name only (with ▶ Hear it): the voice is the dev's, and the dev is never gendered
    // before a live follow at Improv only, the viewer's own ElevenLabs voices (Settings → Your voices) join the row
    const chips = voiceChips(known.library, { live: this.target.route.kind === 'follow', speech: d?.settings.speech, custom: d?.settings.customVoices });
    const voiceOf = () => chosenVoice(chips, String(setting('voice')), String(setting('liveVoice') || ''));
    // a chip's label stays on one line: where the long one won't fit, the short one shows (a container query)
    const pick = (attr: string, id: string, label: string, on: boolean, short = label) => `<button type="button" class="chip px pick" ${attr}="${esc(id)}" role="radio" aria-checked="${on}" aria-label="${esc(label)}"><span class="long">${esc(label)}</span><span class="short" aria-hidden="true">${esc(short)}</span></button>`;
    const COSTS = ["The server isn't answering.", 'Sign in to see what your keys allow.', 'No working model key: the dev says prepared lines now and then, for free. Nothing is sent anywhere.',
      'The prepared lines are free; the narrator that picks them uses your model key, which costs a little while you watch. Each session stops at its limit (Settings).',
      'The narrator uses your model key and Improv your ElevenLabs key: both cost a little while you watch. Each session stops at its limit (Settings).'];
    this.screen('wide setup', `${this.head('Pick the dev')}
      <p class="meta for">Who reacts to “${esc(shortTitle(this.target.title))}”, and in which voice</p>
      <p class="px label pick-label">Personality</p>
      <div class="picks" role="radiogroup" aria-label="Personality">${personas.map(p => pick('data-persona', p, personaLabel(p), setting('persona') === p)).join('')}</div>
      ${reserve('body blurb', 'persona-blurb', allBlurbs(personas))}
      <p class="px label pick-label">Swearing</p>
      <div class="picks" role="radiogroup" aria-label="Swearing">${SWEARING.map(([v, t]) => pick('data-swear', v, t, setting('swear') === v)).join('')}</div>
      <p class="px label pick-label">Voice</p>
      <div class="picks" role="radiogroup" aria-label="Voice">${chips.map(c => pick('data-voice', c.id, c.label, voiceOf() === c.id)).join('')}</div>
      <div class="preview" id="preview"><button type="button" class="chip px" id="preview-play" aria-pressed="false" aria-label="Hear a line"><span class="reserve" id="preview-label"><span class="live">▶ Hear it</span><span class="ghost" aria-hidden="true">▶ Hear it</span><span class="ghost" aria-hidden="true">■ Stop</span></span></button><button type="button" class="chip px ghost" id="preview-next" aria-label="Another line">&#8635; Another</button>${reserve('body', 'preview-text', [...previewTexts(personas.flatMap(p => signaturesOf(p)), standalone()).map(t => `“${t}”`), NO_PREVIEW, OWN_PREVIEW])}</div>
      <p class="px label pick-label">Sound</p>
      ${layerPicks()}
      <p class="meta sound-note">${esc(SOUND_NOTE)}</p>
      ${demo ? '' : `<div class="cost"><span class="px label">What it uses</span>${reserve('meta', 'cost', COSTS)}</div>`}
      <div class="start"><button type="button" class="item" id="start-go">${CUR}<span class="px disp">Start</span><span class="px">&gt;&gt;</span></button></div>`);
    const $ = <T extends HTMLElement>(q: string) => this.card.querySelector<T>(q)!;
    $('[data-act=back]').onclick = () => this.backFromSetup();
    // the sample line, as this viewer will hear it (swearing.ts: a swear bleeped, said, or its clean twin); each
    // personality's signature lines first, then others (previews.json); the samples given so far, per personality
    let line: ReturnType<typeof previewLine> = null; const heard: Record<string, string[]> = {};
    // the preview plays through the episode's own voice path: the same level and limiter, decoded ahead (the
    // line's clips are fetched as it is picked), one line at a time; ▶ Hear it turns into ■ Stop while it plays
    const A = this.view.audio, swear = () => setting('swear') as Swear;
    const clips = () => (line ? partsOf(line) : []);
    /** A new sample (`again`: the same one, in the voice or the swearing just chosen). */
    const newLine = (again?: string) => {
      const own = chips.some(c => c.own && c.id === voiceOf()), p = setting('persona'), seen = (heard[p] ??= []);
      const next = own ? null : previewLine(p, setting('voice'), { heard: seen, swear: swear(), signatures: signaturesOf(p), standalone: standalone(), again });
      line = next ? heardAs(next, swear()) : null;
      if (line?.phrase && !seen.includes(line.phrase)) seen.push(line.phrase);
      setReserved($('#preview-text'), line ? `“${renderLine(line.text, swear())?.text ?? ''}”` : own ? OWN_PREVIEW : NO_PREVIEW);
      $('#preview-play').hidden = $('#preview-next').hidden = !line;
      for (const c of clips()) A.prefetchVoice(c.audio);
    };
    const playing = (on: boolean) => { const b = this.card.querySelector<HTMLElement>('#preview-play'); if (!b) return; b.setAttribute('aria-pressed', String(on)); setReserved(b.querySelector<HTMLElement>('.reserve')!, on ? '■ Stop' : '▶ Hear it'); b.setAttribute('aria-label', on ? 'Stop the line' : 'Hear a line'); };
    this.previewDone = () => playing(false);
    const play = () => {
      const ps = clips(); if (!ps.length) return;
      A.unlock(this.stage.skin.ambience).catch(() => {});
      const run = ++this.previewRun; playing(true);
      A.voiceParts(ps, { dur: ps.reduce((n, p) => n + p.dur + p.gap, 0), gain: dbGain(line ? lineGainDb(line) : 0), onEnd: () => { if (run === this.previewRun) playing(false); } });
    };
    const draw = (fresh: boolean | { again?: string } = true) => {
      const p = setting('persona'), v = voiceOf();
      this.card.querySelectorAll<HTMLElement>('[data-persona]').forEach(b => b.setAttribute('aria-checked', String(b.dataset.persona === p)));
      this.card.querySelectorAll<HTMLElement>('[data-voice]').forEach(b => b.setAttribute('aria-checked', String(b.dataset.voice === v)));
      setReserved($('#persona-blurb'), personaBlurb(p, String(setting('swear'))));
      this.card.querySelectorAll<HTMLElement>('[data-swear]').forEach(b => b.setAttribute('aria-checked', String(b.dataset.swear === setting('swear'))));
      if (fresh) newLine(fresh === true ? undefined : fresh.again);
      if (demo) return;
      // no figures: prices depend on each person's keys, plans and models
      const n = d?.narrator ?? null, voiceOn = !!(d?.keys.elevenlabs?.set && d.settings.voice.on && d.settings.speech !== 'repertoire');
      setReserved($('#cost'), !d ? (this.server.status === 401 ? COSTS[1]! : COSTS[0]!) : !n ? COSTS[2]! : voiceOn ? COSTS[4]! : COSTS[3]!);
    };
    this.card.querySelectorAll<HTMLElement>('[data-persona]').forEach(b => { b.onclick = () => { setSetting('persona', b.dataset.persona!); this.stopPreview(); draw(); }; });
    this.card.querySelectorAll<HTMLElement>('[data-voice]').forEach(b => { b.onclick = () => {
      const save = pickVoice(chips, b.dataset.voice!);
      if (save.voice !== undefined) setSetting('voice', save.voice);
      if (save.liveVoice !== undefined) setSetting('liveVoice', save.liveVoice);
      this.stopPreview(); draw({ again: line?.phrase }); // the same line in the voice just chosen, to compare
    }; });
    // swearing: the choice is remembered (Settings has it too); the sample line stays and is heard the new way
    this.card.querySelectorAll<HTMLElement>('[data-swear]').forEach(b => { b.onclick = () => { if (b.dataset.swear !== setting('swear')) setSetting('swear', b.dataset.swear as Swear); }; });
    this.swearChanged = () => { this.stopPreview(); draw({ again: line?.phrase }); };
    $('#preview-play').onclick = () => { if ($('#preview-play').getAttribute('aria-pressed') === 'true') this.stopPreview(); else play(); };
    $('#preview-next').onclick = () => { this.stopPreview(); newLine(); play(); };
    wireLayerPicks(this.card);
    $('#start-go').onclick = () => this.start(this.target!.route, this.target!.title);
    draw();
    this.focusFirst();
  }
  /** Stop a preview line: a short fade, not a cut (a new pick, Another, leaving the step). */
  private stopPreview(): void { const was = this.previewRun; this.previewRun++; if (was) this.view.audio.stopVoice(0.1); this.previewDone?.(); }
  private previewRun = 0;
  private previewDone: (() => void) | null = null;
  /** Pick the dev is open: the swearing setting changed (its chooser, the blurb and the sample line follow). */
  private swearChanged: (() => void) | null = null;

  // ------------------------------------------------------------ into an episode, and back
  /** The band fades, the head tilts down to the laptop, the watch view takes over. */
  async start(route: Route, title: string): Promise<void> {
    if (this.state === 'leaving' || this.state === 'away') return;
    const st = this.stage;
    uiSound('enter');
    if (this.state === 'doze') this.wake(() => {});
    // a session needs the server: say so here rather than in an empty watch view
    if (route.kind !== 'demo' && route.kind !== 'zen' && signedOut(this.server.status)) { this.state = 'picker'; this.showSignIn('Watch my agent'); return; }
    this.state = 'leaving'; this.pairStop = true; this.clearTimers(); this.stopPreview();
    markSetupSeen(); // the first visit is over once anything starts: no Start here next time
    if (route.kind === 'follow' || (route.kind === 'replay' && !route.until)) write(LAST, { route: route.kind === 'follow' ? { ...route, autostart: true } : route, title } satisfies Last);
    this.el.classList.add('leaving');
    if (route.kind === 'zen') this.view.zenPrelude(); // Zen opens on a pastime already up as the lock slides off
    st.laptop.lock.unlock(this.stage.laptop.now()); // four dots, then the lock slides up, while the head tilts down
    this.view.audio.setQuietMode(route.kind === 'zen', 1.8); // into an episode the room settles under the dev's voice with the tilt (Zen keeps it up)
    let demo: PlayTimeline | null = null;
    // the episode loads during the tilt, never after it: the timeline, then its first clips into the cache
    const loading = route.kind === 'demo' ? fetch(this.demoUrl()).then(r => r.json()).then((d) => {
      demo = d as PlayTimeline;
      for (const l of demo.lines.slice(0, 4)) { const u = l.audio ? audioUrl(l.audio) : null; if (u) void fetch(u).catch(() => {}); }
    }) : Promise.resolve();
    await st.rig.playPath(tiltDownPath(st.camera, st.aspect, st.skin.shots, st.portrait));
    await loading;
    this.el.classList.remove('leaving'); this.el.classList.add('away');
    this.state = 'away';
    document.body.classList.remove('in-menu');
    st.restFps = 0; // an episode draws every frame (Zen sets its own cap)
    nav.open('episode', hrefFor(route)); // its own history entry (one started from a menu screen takes that screen's): Back comes back to the menu
    const v = this.view, persona = setting('persona'), voice = setting('voice');
    v.player.continuous = true; // the head is on the laptop already: the episode starts there, no jump
    if (route.kind === 'demo') { document.title = 'agent-pov — the demo'; v.demoSource = async () => (await fetch(this.demoUrl())).json() as Promise<PlayTimeline>; v.replay(demo!, { at: route.at }); v.start(); }
    else if (route.kind === 'replay') { await v.replaySaved(route.id, route.at, { full: route.full, until: route.until, view: route.view }); if (v.player.demo) v.start(); }
    else if (route.kind === 'follow') v.follow(route.id, { persona: route.persona ?? persona, voice: route.voice ?? this.ownLiveVoice() ?? (voice === 'default' ? null : voice), autostart: true });
    else if (route.kind === 'zen') v.zen();
  }
  /** One of the viewer's own voices, when it can speak now: the server writes every line (Improv only) and still lists it. */
  private ownLiveVoice(): string | null {
    const own = String(setting('liveVoice') || ''), s = this.server.data?.settings;
    return own && s?.speech === 'improv' && (s.customVoices || []).some(v => `custom:${v.id}` === own) ? own : null;
  }
  /**
   * Back from an episode, in this page: it stops (a live follow tells the server it is gone), the head
   * tilts up from the laptop to the still shot, the band fades in. No wake screen, and the room's sound
   * never stops. `to`: 'picker' lands on Watch my agent's list (a session that couldn't be followed).
   */
  back(to: 'main' | 'picker' = 'main'): void {
    if (this.state !== 'away') return;
    const st = this.stage;
    uiSound('leave');
    this.view.leaveEpisode();
    document.body.classList.add('in-menu');
    st.restFps = REST_FPS;
    if (!nav.closed('episode') && location.pathname + location.search !== '/') history.replaceState(history.state, '', '/'); // its entry goes (unless Back already took it)
    document.title = 'agent-pov';
    this.el.classList.remove('away', 'dozing'); this.el.classList.add('returning');
    if (to === 'picker') void this.showPicker(); else this.showMain();
    st.setEyes(0, 0.3);
    st.laptop.lock.lock(this.stage.laptop.now()); // the laptop locks as the head tilts up
    // behind the lock the desktop is cleared once it has slid down: the next unlock shows a clean desktop
    // (or the next episode's first screen), never the last episode's screen for a moment
    setTimeout(() => { if (this.state !== 'away' && st.laptop.lock.mode === 'locked') st.laptop.reset(); }, 1200);
    this.view.audio.sfx('lock');
    this.view.audio.setQuietMode(true, 1.8); // nobody talks in the menu: the room and the music come up with the tilt
    this.menuShot(1.8); // the tilt up: from the laptop to the establishing shot
    setTimeout(() => this.el.classList.remove('returning'), 1100); // the band fades in as the camera settles
    setTimeout(() => this.prewarm(), 2500);
  }
  private clearTimers(): void { for (const t of this.timers) clearInterval(t); this.timers = []; this.lookRun++; }
}

/** The viewer's own time, as the wake line says it, in the viewer's own format ("2:31 AM", "2:31", "14:31"). */
function clock(d = new Date()): string {
  return d.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
}
