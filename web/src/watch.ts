// The watch view: the stage full window, subtitles, the bar (play and scrub for a replay, a status line
// live), the sound toggle, the Settings gear, full screen and the keys. It plays a timeline (the demo or
// a saved session) or follows a live one. It renders into a host element and knows nothing about menus,
// so the home screen can sit around it (an overlay, or the laptop's own screen) without changes here.
import { mulberry32 } from './rng.ts';
import { soundPanel, type Layers } from './sound-ui.ts';
import { timePanel, TIME_ICON, timeLabel } from './time-ui.ts';
import { GROUPS } from './settings-groups.ts';
import { whoPanel } from './who-ui.ts';
import { clipPanel } from './clip-ui.ts';
import { inVoice } from './reactions.ts';
import { voiceNow } from './voices.ts';
import { personaId } from '../../src/shared/persona-id.ts';
import { musicPanel, autoMoods, MUSIC_ICON } from './music-ui.ts';
import type { Mood } from './music.ts';
import { exportVideo, videoTitle, type ExportOptions, type ExportRun } from './export.ts';
import { episodeMenu } from './episode-menu.ts';
import { Stage } from './stage.ts';
import type { Pipeline } from './scenes/types.ts';
import { REST_FPS } from './rest.ts';
import { HiddenHold, type Hold } from './hidden.ts';
import { Audio } from './audio.ts';
import { Player, whoIs } from './player.ts';
import type { PlayTimeline } from './player.ts';
import type { PastimeRun } from './pastimes/runs.ts';
import { zenCues, ZEN_LENGTH } from './zen-timeline.ts';
import { LiveFollow } from './live.ts';
import type { HaltReason, LiveStage } from './live.ts';
import { getSettings, setting, onSettings } from './settings.ts';
import type { Swear } from './settings.ts';
import { readChoice, saveChoice, levelFor, attachQuality, showToast, hideToast } from './quality.ts';
import type { QualityControl } from './quality.ts';
import { layoutStage, fullscreen, keys, settingsPanel, ICONS } from './shell.ts';
import { isFull, exitFull, FULL_EVENTS } from './full-screen.ts';
import { askConsent, needsConsent } from './consent.ts';
import { cantFollow, CANT_FOLLOW, HARNESS } from './home/sessions.ts';
import { esc } from './home/api.ts';
import type { CantFollow } from './home/sessions.ts';
import { recapCard } from './recap.ts';
import type { RecapMsg, HelloMsg } from '../../src/types/protocol.ts';
import type { ConsentInfo } from '../../src/types/api.ts';
import type { Panel, PanelExtra } from './shell.ts';

/** The varied looks (attention.ts: quick looks while working, looks around while waiting) play everywhere; ?glances=0
 *  turns them off everywhere (the plain looks, a developer's comparison). */
const PLAIN_LOOKS = new URLSearchParams(location.search).get('glances') === '0';
/** For the page tools only (stills, timing runs): `?seed=N` makes the dev's pastimes in a wait the same on every play. */
const SEED = Number(new URLSearchParams(location.search).get('seed')) || 0;

/** The live chip's states: the follow's stages, and two the page sees itself (nothing new on screen for a while: the
 *  agent quiet, or thinking when the laptop shows it thinking). */
type ChipStage = LiveStage | 'quiet' | 'thinking';
/** A live follow's stages in words (n: how many earlier events). A stage before "live" stays up at least
 *  STAGE_MIN_MS, so each can be read; the chip keeps the room of its longest wording (nothing jumps). */
const STAGE_TEXT: Record<ChipStage, (n: number) => string> = {
  connecting: () => 'Connecting…',
  reading: (n) => `Reading ${n.toLocaleString('en')} events…`,
  // one short summary of the recent history, not a read of every event: the count would say otherwise
  'catching-up': () => 'Catching up…',
  resuming: () => 'Away: paused · catching up…',
  paused: () => "Paused while you're away",
  live: () => 'Live',
  waiting: () => 'Live · waiting for you',
  quiet: () => 'Live · the agent is quiet',
  thinking: () => 'Live · the agent is thinking',
  failed: () => "Can't follow this session",
};
/** The two groups each keep their longest wording's room: getting ready (one step to the next never jumps), and live. */
const READY_STAGES: Array<ChipStage> = ['connecting', 'reading', 'catching-up', 'resuming', 'paused', 'failed'];
const ghosts = (live: boolean) => (Object.keys(STAGE_TEXT) as Array<ChipStage>).filter(k => READY_STAGES.includes(k) !== live).map(k => `<span class="ghost" aria-hidden="true">${STAGE_TEXT[k](8888)}</span>`).join('');
const STAGE_MIN_MS = 1100;
/** The bar's line while live: the state and where ("Live · waiting for you · my-app"). */
export const liveLine = (s: ChipStage, where: string): string => `${READY_STAGES.includes(s) ? 'Live' : STAGE_TEXT[s](0)} · ${where}`;
/** Live with nothing new on screen this long: "the agent is quiet" (or thinking). */
const QUIET_MS = 45000;

const fmt = (t: number) => `${Math.floor(t / 60)}:${String(Math.floor(t % 60)).padStart(2, '0')}`;

const TEMPLATE = `
  <div id="area">
    <div id="frame">
      <div id="stage-wrap">
        <div id="stage"></div>
      </div>
    </div>
    <!-- over the visible area, not the frame: a frame cropped to fit (a phone) never crops these -->
    <div id="recap" role="status"></div>
    <div id="replay-how" role="group" aria-label="How this replay plays" hidden><button type="button" data-full="0">Skip the waits</button><button type="button" data-full="1">Full, uninterrupted</button></div>
    <div id="live-stage" role="status" hidden><i aria-hidden="true"></i><span class="reserve"><span class="live"></span></span></div>
    <div id="still" hidden role="alertdialog" aria-labelledby="still-q" aria-describedby="still-note">
      <p id="still-q">Still watching?</p>
      <small id="still-note">The narrator is paused until you answer. Following stops in <span id="still-left">2:00</span>.</small>
      <button type="button" id="still-yes">Keep watching</button>
    </div>
    <button id="start" aria-label="Start"><span><b>▶ Watch</b><small>sound on</small></span></button>
    <div id="sub" class="empty" aria-live="polite"><span class="band"><span class="tag"></span><span class="line">&nbsp;</span></span></div>
    <a id="back" class="icon" hidden aria-label="Back" title="Back (Esc)"></a>
  </div>
  <div id="bar">
    <button id="play" class="icon" aria-label="Play" title="Play (Space)">▶</button>
    <input id="scrub" type="range" min="0" max="1000" value="0" aria-label="Scrub">
    <span id="time">0:00 / 0:00</span>
    <span id="status" role="status"></span>
    <button id="scenes-btn" class="icon" hidden aria-label="Scenes" title="Scenes" aria-haspopup="true" aria-expanded="false"></button>
    <button id="episode-btn" class="icon" hidden aria-label="This replay" title="This replay" aria-haspopup="menu" aria-expanded="false">⋯</button>
    <button id="who-btn" class="icon" hidden aria-haspopup="dialog" aria-expanded="false"></button>
    <button id="time-btn" class="icon" aria-label="Time of day" title="Time of day" aria-haspopup="dialog" aria-expanded="false"></button>
    <button id="music-btn" class="icon" aria-label="Music" title="Music" aria-haspopup="dialog" aria-expanded="false"></button>
    <button id="sound" class="icon" aria-pressed="true" aria-label="Sound on" title="Sound on"></button>
    <button id="gear" class="icon" aria-label="Settings" title="Settings"></button>
    <button id="full" class="icon" aria-label="Full screen" title="Full screen (F)"></button>
  </div>`;

export interface WatchOptions {
  scene?: string;
  /** Where Esc and the back control go; none: no back control. */
  back?: string | null;
  /** Instead of following `back`: the way back in this page (the tilt up to the menu, no reload); 'picker': to
   *  Watch my agent's list (a session that can't be followed). */
  onBack?: ((to?: 'picker') => void) | null;
  /** The Scenes control in the bar (the scene list; a pick is the blink); none: no control. */
  onScenes?: ((button: HTMLElement) => void) | null;
  /** Sections drawn by their owners (the server's settings: keys, narrator, caps, folders). */
  extras?: PanelExtra[];
}

export class WatchView {
  host: HTMLElement; stage!: Stage; audio!: Audio; player!: Player; quality!: QualityControl; panel!: Panel;
  mode: 'replay' | 'live' = 'replay';
  live: LiveFollow | null = null;
  private timeline: PlayTimeline | null = null;
  private scrubbing = false;
  /** Back to the menu (the tilt up), when the view was opened from it. */
  private backFn: ((to?: 'picker') => void) | null = null;
  /** Zen took the full screen as it started (it wasn't on before): leaving Zen gives it back. */
  zenTookFull = false;
  private layout!: () => void;
  /** Size the stage again for the scene now showing (a pixel scene snaps it to whole art pixels; others don't). */
  relayout(): void { this.layout?.(); }
  private $ = <T extends HTMLElement = HTMLElement>(id: string): T => this.host.querySelector(`#${id}`) as T;

  static async mount(host: HTMLElement, opts: WatchOptions = {}): Promise<WatchView> {
    const v = new WatchView(host);
    await v.init(opts);
    return v;
  }
  private constructor(host: HTMLElement) { this.host = host; }

  private async init({ scene, back = null, onBack = null, onScenes = null, extras = [] }: WatchOptions): Promise<void> {
    const $ = this.$, q = new URLSearchParams(location.search);
    this.host.innerHTML = TEMPLATE;
    const backEl = $<HTMLAnchorElement>('back');
    backEl.innerHTML = ICONS.back; if (back) { backEl.href = back; backEl.hidden = false; }
    this.backFn = onBack;
    if (onBack) backEl.addEventListener('click', (e) => { e.preventDefault(); onBack(); });
    const scenesBtn = $('scenes-btn');
    scenesBtn.innerHTML = ICONS.scenes;
    if (onScenes) { scenesBtn.hidden = false; scenesBtn.onclick = () => onScenes(scenesBtn); }
    // a replay's "…" menu: save it as a video (the demo too); keep a clip of a saved view
    const epBtn = $('episode-btn'), epMenu = episodeMenu({
      record: (o) => this.recordVideo(o),
      title: () => videoTitle(this.timeline?.meta),
      duration: () => this.player.duration,
      clip: { on: () => !!this.saved, open: (b) => openClip(b) },
    });
    epBtn.onclick = () => epMenu(epBtn);
    // the stage's size first (it measures itself when it's made); pixel scenes snap once it exists
    let stage: Stage | null = null;
    let firstPipe: Pipeline | null = null; // the first room's, before the stage exists
    this.layout = layoutStage({ area: $('area'), frame: $('frame'), snap: () => (stage?.pipe ?? firstPipe)?.pixelSnap?.() || 0 });
    // the address wins for this visit, then the saved settings
    // quality: ?quality= or the saved choice (auto|low|high); ?debug=1 shows the frame-rate overlay
    const choice = readChoice(q);
    stage = this.stage = await Stage.create($('stage'), { scene: q.get('scene') || scene || setting('scene'), tod: null, quality: levelFor(choice), beforeShow: (pipe) => { firstPipe = pipe; this.layout(); } });
    this.layout();
    this.quality = attachQuality(stage, {
      choice, debug: q.get('debug') === '1', slowMs: Number(q.get('debugSlow')) || 0,
      toastHost: $('stage-wrap'), overlayHost: $('stage-wrap'), onLevel: () => { this.layout(); this.panel?.sync(); },
    });
    this.audio = new Audio();
    this.audio.setVolumes(getSettings());
    stage.audio = this.audio; // scene events may play their own sounds
    stage.panelOpen = () => document.body.classList.contains('settings-open') || !!document.querySelector('dialog[open], #scene-pop:not([hidden]), #music-pop:not([hidden]), #episode-pop:not([hidden])');
    // music: the viewer's choices; Auto's mood follows the room and the light (checked every few seconds)
    const music = this.audio.music;
    music.setMood(setting('musicMood')); music.setOn(setting('music'));
    const moods = () => music.setAuto(autoMoods(this.stage.skin.id, this.stage.tod));
    moods(); setInterval(moods, 5000);
    this.openMusic = musicPanel(music);
    $('music-btn').innerHTML = MUSIC_ICON;
    $('music-btn').onclick = () => this.openMusic($('music-btn'));
    // keep a clip of a saved replay (the Library): from the episode's "…" menu
    const openClip = clipPanel({ session: () => this.saved, view: () => this.savedView, now: () => this.player.t, duration: () => this.player.duration, toast: (t) => this.toast(t) });
    // who is at the desk: one tap from the bar (live, and the demo: a replay shipped in both personalities and every
    // voice); a saved view plays as recorded
    const openWho = whoPanel($('who-btn'));
    $('who-btn').onclick = () => openWho($('who-btn'));
    this.openTime = timePanel();
    $('time-btn').innerHTML = TIME_ICON;
    $('time-btn').onclick = () => this.openTime($('time-btn'));
    this.player = new Player(stage, this.audio, {
      subtitle: (text, tag = '', o = {}) => { const s = $('sub'); s.classList.toggle('thought', !!o.unspoken); s.classList.toggle('empty', !text); s.querySelector('.line')!.textContent = text || ' '; s.querySelector('.tag')!.textContent = tag ? `[${tag}]` : ''; },
      time: (t, d) => { if (this.mode !== 'replay') return; $('time').textContent = `${fmt(t)} / ${fmt(d)}`; if (!this.scrubbing) $<HTMLInputElement>('scrub').value = String(d ? Math.round((t / d) * 1000) : 0); },
      toast: (t) => this.toast(t),
      ended: () => { if (this.recording) return; /* the recording's end, not the viewer's (recordVideo) */ $('play').textContent = '↺'; $('play').setAttribute('aria-label', 'Replay'); $('play').title = 'Replay (Space)'; if (this.mode === 'replay' && !this.scrubbing && this.backFn) this.backFn(); }, // back to the menu: the same tilt up and lock as by hand
    });
    this.player.swear = setting('swear'); this.player.gross = setting('gross');
    this.player.variedGlances = !PLAIN_LOOKS;
    if (SEED) this.player.seedLife(mulberry32(SEED));
    // a pastime's non-word sound plays only where the voice is heard (the sound on, at the voice layer)
    this.player.voiceHeard = () => this.audio.enabled && setting('layers') === 'voice';
    // what happens in the room (an idle gag) is a room event for a live follow's narrator
    this.player.onRoomEvent = (name, t) => {
      const fid = this.mode === 'live' ? this.live?.fid : null;
      if (fid) void fetch('/api/room-event', { method: 'POST', headers: { 'Content-Type': 'application/json' }, credentials: 'same-origin', body: JSON.stringify({ fid, name, t }) }).catch(() => {});
    };
    // the page-level handle for checks (the smoke test and the other page tools)
    (window as unknown as { player: Player }).player = this.player;
    // a hidden tab holds a replay (the demo, a saved view) where it is, sound and clock; Zen its picture and clock (its
    // sound goes on, like a radio); live goes on (hidden.ts)
    const hide = new HiddenHold(() => (document.body.classList.contains('in-menu') ? null : this.player.zen ? 'zen' : this.mode === 'live' ? 'live' : this.mode === 'replay' && this.player.demo ? 'replay' : null), (what, on) => this.holdHidden(what, on));
    document.addEventListener('visibilitychange', () => hide.change(document.hidden));

    // ------------------------------------------------------------ Settings
    const reduced = setting('reducedMotion');
    // the server's blocks by name (none on a page without the server's part)
    const ex = (t: string, more: Partial<PanelExtra> = {}): PanelExtra | null => { const x = extras.find(e => e.title.startsWith(t)); return x ? { ...x, ...more } : null; };
    // viewer rows first (what a viewer changes while watching), then the machine's setup; the status at the top says
    // only what needs doing, the full checklist is last (titles: settings-groups.ts, the docs name them)
    const inMenu = () => document.body.classList.contains('in-menu');
    this.panel = settingsPanel({
      gear: $('gear'),
      groups: [
        { id: 'status', title: GROUPS.status, plain: true, items: [ex('Status', { bare: true })] },
        { id: 'sound', title: GROUPS.sound, open: true, items: [
          { type: 'seg', key: 'layers', label: 'What plays', options: [['ambience', 'Ambience'], ['effects', '+ Effects'], ['voice', '+ Voice']], keywords: 'sound layers mute' },
          { type: 'range', key: 'volVoice', label: 'Voice', keywords: 'volume loud' },
          { type: 'range', key: 'volSfx', label: 'Effects', keywords: 'volume loud sfx' },
          { type: 'range', key: 'volAmb', label: 'Ambience', keywords: 'volume loud room' },
          { type: 'range', key: 'volMusic', label: 'Music', keywords: 'volume loud', hint: 'The same as in the ♪ panel, where the music is turned on or off and picked.' },
          { type: 'range', key: 'volUi', label: 'Interface', hint: 'Menu, panels and switching scenes: quiet clicks.', keywords: 'volume clicks' },
        ] },
        // no personality or voice here: they are chosen per watch, in Pick the dev and the face button while watching
        { id: 'dev', title: GROUPS.dev, open: true, items: [
          { type: 'toggle', key: 'subtitles', label: 'Subtitles', hint: "The dev's lines as text under the picture.", keywords: 'captions text' },
          { type: 'seg', key: 'swear', label: 'Swearing', options: [['on', 'On'], ['bleep', 'Bleeped'], ['off', 'Off']], value: () => this.player.swear, keywords: 'language bleep curse' },
          { type: 'toggle', key: 'gross', label: 'Burps and farts', value: () => this.player.gross, keywords: 'gross noises' },
          ex('The boss', { bare: true, keywords: 'boss pronoun he she they' }),
        ] },
        { id: 'room', title: GROUPS.room, items: [
          { type: 'button', key: 'open-scenes', label: 'Scenes', action: 'Choose the room…', keywords: 'room scene shuffle',
            hint: 'Which room you watch from: one, a few, or shuffle.',
            onClick: () => { this.panel.close(); if (inMenu()) document.dispatchEvent(new CustomEvent('pov-scenes')); else if (!$('scenes-btn').hidden) $('scenes-btn').click(); } },
          { type: 'button', key: 'open-time', label: 'Time of day', action: 'Set the time…', keywords: 'clock light night day dawn evening',
            hint: () => (setting('clock') === 'real' ? "The room's light and clocks follow your own time." : `The room's light and clocks are set to ${timeLabel()}.`),
            onClick: () => { this.panel.close(); const b = document.querySelector<HTMLElement>(inMenu() ? '#home-time' : '#time-btn'); if (b) this.openTime(b); } },
          { type: 'seg', key: 'camera', label: 'Camera', options: [['calm', 'Calm'], ['normal', 'Normal'], ['lively', 'Lively']], keywords: 'look around motion head',
            hint: 'How much the dev looks around the room.' },
          { type: 'toggle', key: 'blinking', label: 'Blinking and flicker', disabled: reduced, keywords: 'flicker motion lights blink',
            hint: reduced ? 'Off: your device asks for reduced motion.' : "Cursors, LEDs, signs, a flickering light and the dev's eye blinks. Off holds them steady." },
          { type: 'seg', key: 'fit', label: 'Picture', options: [['fill', 'Fill'], ['fit', 'Fit'], ['original', 'Original']], keywords: 'screen window fit fill size',
            hint: 'Fill uses the whole window. Fit shows the whole 16:9 frame. Original is 1280 × 720 at most.' },
          { type: 'seg', key: 'quality', label: 'Quality', options: [['auto', 'Auto'], ['low', 'Low'], ['high', 'High']], value: () => this.quality.choice, keywords: 'performance smooth graphics',
            hint: () => `Running at ${this.stage.quality}${this.quality.dropped() ? ' (auto switched to keep it smooth)' : ''}.` },
        ] },
        { id: 'watching', title: GROUPS.watching, items: [
          { type: 'select', key: 'stillWatching', label: 'Still watching?', options: [['5', 'After 5 min'], ['10', 'After 10 min'], ['15', 'After 15 min'], ['30', 'After 30 min'], ['off', 'Never ask']],
            applies: () => this.mode === 'live' || inMenu(), keywords: 'idle pause stop away',
            hint: 'Live only. After this long without a tap or key the narrator pauses and asks; no answer in 2 min stops it.' },
          ex('Hidden folders', { keywords: 'sessions list private hide' }),
          ex('Exact states (hooks)', { keywords: 'hooks snippet running waiting exact claude code codex opencode' }),
        ] },
        { id: 'narrator', title: GROUPS.narrator, items: [
          ex('Narrator', { keywords: 'model provider llm key api openrouter anthropic openai tensorix scaleway custom' }),
          ex('Voice', { keywords: 'elevenlabs key speak aloud speech repertoire improv model flash v3 v4 multilingual' }),
          ex('Your voices', { keywords: 'elevenlabs own custom voice clone id improv live' }),
        ] },
        { id: 'access', title: GROUPS.access, items: [ex('Access', { bare: true, keywords: 'token sign out link listening proxy vpn tunnel' })] },
        { id: 'advanced', title: GROUPS.advanced, items: [ex('Spending limits', { keywords: 'cost budget money limit cap credits dollars' })] },
        { id: 'setup', title: GROUPS.setup, items: [ex('Setup checklist', { bare: true, keywords: 'checklist found harness claude code codex opencode node ready' })] },
      ],
    });
    onSettings((name, v) => {
      if (name === 'quality') { saveChoice(v as never); this.quality.setChoice(String(v)); }
      else if (name === 'layers') { this.audio.setLayers(v as Layers); this.live?.beat(); }
      else if ((name === 'persona' || name === 'voice') && this.demoSource && this.mode === 'replay') void this.switchDemo();
      else if ((name === 'persona' || name === 'voice') && this.mode === 'live' && this.live?.fid) {
        // live: the narrator speaks as the new choice from its next line (the server keeps what happened so far)
        void fetch(`/api/switch?fid=${encodeURIComponent(this.live.fid)}&${name}=${encodeURIComponent(String(v))}`, { method: 'POST', credentials: 'same-origin' }).catch(() => {});
      }
      else if (name === 'swear') this.player.swear = v as Swear;
      else if (name === 'gross') this.player.gross = !!v;
      else if (name === 'music') this.audio.music.setOn(!!v);
      else if (name === 'musicMood') this.audio.music.setMood(v as Mood);
      else if (name === 'subtitles') document.body.classList.toggle('no-subs', !v);
      else if (name.startsWith('vol')) this.audio.setVolumes({ [name]: v });
    });
    document.body.classList.toggle('no-subs', !setting('subtitles'));

    // ------------------------------------------------------------ the bar and the keys
    $('play').onclick = () => {
      if (!$('start').hidden) return this.start();
      if (this.player.playing) { this.player.pause(); $('play').textContent = '▶'; $('play').setAttribute('aria-label', 'Play'); $('play').title = 'Play (Space)'; if (this.replayHow) this.showReplayHow(); }
      else this.start();
    };
    const scrub = $<HTMLInputElement>('scrub');
    scrub.addEventListener('input', () => { this.scrubbing = true; $('time').textContent = `${fmt(this.player.duration * Number(scrub.value) / 1000)} / ${fmt(this.player.duration)}`; });
    scrub.addEventListener('change', () => { this.player.seek(this.player.duration * Number(scrub.value) / 1000); this.scrubbing = false; });
    const soundIcon = (on: boolean) => { const b = $('sound'); b.innerHTML = on ? ICONS.soundOn : ICONS.soundOff; b.setAttribute('aria-label', on ? 'Sound on' : 'Sound off'); b.title = on ? 'Sound on' : 'Sound off'; };
    soundIcon(true);
    const toggle = () => { const b = $('sound'), on = b.getAttribute('aria-pressed') !== 'true'; b.setAttribute('aria-pressed', String(on)); soundIcon(on); this.audio.setEnabled(on); document.dispatchEvent(new CustomEvent('pov-sound')); this.live?.beat(); return on; };
    this.openSound = soundPanel(toggle, () => $('sound').getAttribute('aria-pressed') !== 'false');
    $('sound').onclick = () => this.openSound($('sound'));
    this.audio.setLayers(setting('layers'));
    // the whole page in full screen (as Zen does): Settings, the pop-ups and the dialogs live outside the player and come along
    const full = fullscreen(document.documentElement, $('full'));
    // full screen on or off (either API): the stage and the menu lay themselves out for the new size at once, and again
    // once the browser's own animation has ended (Safari's leaves the old size, a band at the top, until then)
    const relayout = () => { this.layout?.(); dispatchEvent(new Event('resize')); };
    for (const ev of FULL_EVENTS) document.addEventListener(ev, () => { requestAnimationFrame(relayout); setTimeout(relayout, 450); });
    keys({ back: onBack ?? (back ? backEl : null), panel: this.panel, full, onSpace: () => { if (this.mode === 'replay') $('play').click(); } });
    $('still-yes').onclick = () => this.live?.touched();
  }

  /**
   * The recap card: a heading, two or three short lines and Watch. It goes by itself once it has had time to be read
   * (the line along its foot runs out; paused while the pointer or the focus is on it); Watch, Enter, Esc or a tap
   * anywhere closes it at once. A second recap for the same follow (the summary's lines) updates the card while it
   * shows, and never brings it back once closed.
   */
  private recapFor: string | null = null; private recapClosed = false; private recapOff: (() => void) | null = null;
  showRecap(r: RecapMsg): void {
    const el = this.$('recap'), key = this.live?.fid ?? '';
    if (key !== this.recapFor) { this.recapFor = key; this.recapClosed = false; }
    if (this.recapClosed) return;
    const c = recapCard(r), touch = matchMedia('(pointer: coarse)').matches;
    el.style.setProperty('--rc-ms', `${c.readMs}ms`);
    el.innerHTML = `<b class="rc-h" id="recap-h">${esc(c.heading)}</b><ul>${c.lines.map(l => `<li>${esc(l)}</li>`).join('')}</ul>${c.meta ? `<small>${esc(c.meta)}</small>` : ''}
      <div class="rc-acts"><button type="button" class="rc-go">Watch</button><span class="rc-hint">${touch ? 'or tap anywhere' : 'or press Enter'}</span></div>${c.pending ? '' : '<i class="rc-time" aria-hidden="true"></i>'}`;
    el.setAttribute('aria-labelledby', 'recap-h');
    el.classList.remove('on'); void el.offsetWidth; el.classList.add('on'); // a fresh countdown for new words
    this.recapOff?.();
    const close = () => { el.classList.remove('on'); this.recapClosed = true; this.recapOff?.(); this.recapOff = null; };
    // Enter or Esc closes the card first (Esc doesn't also leave the episode); not while Settings or a dialog has the keys
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Enter' && e.key !== 'Escape') return;
      if (document.body.classList.contains('settings-open') || document.querySelector('dialog[open]') || (e.target as Element | null)?.closest?.('input, textarea, select, #settings')) return;
      e.preventDefault(); e.stopPropagation(); close();
    };
    const onTap = (e: PointerEvent) => { if (!(e.target as Element | null)?.closest?.('#settings, dialog')) close(); };
    window.addEventListener('keydown', onKey, true); document.addEventListener('pointerdown', onTap, true);
    el.querySelector<HTMLElement>('.rc-go')!.onclick = close;
    el.querySelector('.rc-time')?.addEventListener('animationend', close); // none while catching up: it waits for the summary
    this.recapOff = () => { window.removeEventListener('keydown', onKey, true); document.removeEventListener('pointerdown', onTap, true); };
  }
  private consentAsk: { close(given: boolean): void } | null = null;
  private declined = new Set<string>();
  /**
   * hello.consent === false with a narrator set: ask (consent.ts). Watch records it and the server's
   * `consent` event starts the narrator; Cancel leaves the screen playing locally (nothing is sent).
   */
  private async askNarration(d: HelloMsg): Promise<void> {
    // the session's listed id (hello names it so); the follow may have been opened by another form of it (a
    // deep link with the bare id), so "still this follow" is the follow itself, never a comparison of ids
    const id = d.session.id, live = this.live;
    if (d.consent || !d.narrator || this.consentAsk || this.declined.has(id)) return;
    const r = await fetch(`/api/consent?id=${encodeURIComponent(id)}`, { cache: 'no-store' }).then(x => (x.ok ? x.json() as Promise<ConsentInfo> : null)).catch(() => null);
    if (!r || !needsConsent(r) || !live || this.live !== live) return;
    const ask = this.consentAsk = askConsent(r, {
      title: d.session.title || undefined, project: d.session.project || undefined,
      post: async () => {
        const p = await fetch('/api/consent', { method: 'POST', cache: 'no-store', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id }) }).catch(() => null);
        return p?.ok ? null : p ? `The server said no (${p.status}).` : "The server isn't answering.";
      },
    });
    const given = await ask.done;
    this.consentAsk = null;
    if (!given) this.declined.add(id);
    if (!given) this.status('Screen only: the narrator stays off for this session, and nothing is sent.');
  }

  status(text: string, warn = false): void { const s = this.$('status'); s.textContent = text; s.classList.toggle('warn', !!warn); }
  toast(text: string): void { showToast(this.$('stage-wrap'), text, 5000); }
  // ------------------------------------------------------------ how a saved replay plays (the Library's choice)
  private replayHow: { id: string; full: boolean; until: number; view?: number } | null = null;
  private replayHowTimer: ReturnType<typeof setTimeout> | undefined;
  /** At a replay's start: the long waits shorter, or in full. Shown a few seconds (and while paused), switchable at once. */
  private showReplayHow(): void {
    const h = this.replayHow, el = this.$('replay-how'); if (!h) return;
    el.hidden = false; el.classList.remove('gone');
    el.querySelectorAll<HTMLButtonElement>('[data-full]').forEach((b) => {
      b.setAttribute('aria-pressed', String((b.dataset.full === '1') === h.full));
      b.onclick = () => { if ((b.dataset.full === '1') !== h.full) void this.switchReplayHow(); };
    });
    clearTimeout(this.replayHowTimer);
    this.replayHowTimer = setTimeout(() => { if (this.player.playing) el.classList.add('gone'); }, 9000);
  }
  /** Full ↔ shorter waits, from the same moment of the other telling (the last screen shown, by its event). */
  private async switchReplayHow(): Promise<void> {
    const h = this.replayHow; if (!h) return;
    const t = this.player.t, playing = this.player.playing, old = this.player.demo;
    type EvCue = { t: number; type: string; ev?: number };
    const prev = (old?.cues as EvCue[] | undefined)?.filter(c => c.ev != null && c.t <= t).at(-1);
    await this.replaySaved(h.id, 0, { full: !h.full, until: 0, view: h.view });
    { const u = new URL(location.href); if (!h.full) u.searchParams.set('full', '1'); else u.searchParams.delete('full'); history.replaceState(history.state, '', u); } // the address says how it plays (the entry keeps its place in the back stack)
    const twin = prev && (this.player.demo?.cues as EvCue[] | undefined)?.find(c => c.ev === prev.ev && c.type === prev.type);
    if (twin) this.player.seek(Math.max(0, twin.t + Math.min(t - prev.t, 3)));
    if (playing) this.start();
  }

  // ------------------------------------------------------------ the live stage chip
  private stageShown: { s: ChipStage; at: number } | null = null;
  /** The live session's folder (or harness), for the bar's line. */
  private liveWhere = '';
  private stageNext: ReturnType<typeof setTimeout> | undefined;
  private quietTimer: ReturnType<typeof setInterval> | undefined;
  private lastScreenAt = 0;
  /** The laptop shows the agent thinking (a 'think' cue, until the next screen). */
  private thinking = false;
  private stageQueue: Array<[ChipStage, number]> = [];
  private showStage(s: ChipStage, n = 0): void {
    if (READY_STAGES.includes(s)) { clearTimeout(this.stageDue); this.stageDue = undefined; } // a live or waiting still to come is overtaken
    const cur = this.stageShown;
    // back from a pause: "catching up" stands for the whole re-read, until it is live again
    if ((cur?.s === 'resuming' || this.stageQueue.some(([q]) => q === 'resuming')) && (s === 'reading' || s === 'catching-up' || s === 'connecting')) return;
    // each step on the way to live stays up long enough to be read: later ones queue behind it (a newer
    // live state replaces a queued one; a new connect starts over)
    if (s === 'connecting' || s === 'resuming' || s === 'paused') this.stageQueue = [];
    else if (!READY_STAGES.includes(s)) this.stageQueue = this.stageQueue.filter(([q]) => READY_STAGES.includes(q));
    this.stageQueue.push([s, n]);
    if (s === 'connecting' || s === 'resuming' || s === 'paused') { clearTimeout(this.stageNext); this.stageNext = undefined; }
    if (!this.stageNext) this.pumpStage();
  }
  private pumpStage(): void {
    this.stageNext = undefined;
    const next = this.stageQueue.shift(); if (!next) return;
    const [s, n] = next;
    const el = this.$('live-stage'); el.hidden = false; el.dataset.stage = s;
    const live = !READY_STAGES.includes(s), box = el.querySelector<HTMLElement>('.reserve')!;
    if (box.dataset.live !== String(live)) { box.dataset.live = String(live); box.innerHTML = `<span class="live"></span>${ghosts(live)}`; }
    box.querySelector('.live')!.textContent = STAGE_TEXT[s](n);
    this.stageShown = { s, at: Date.now() };
    if (s === 'live') this.lastScreenAt = Date.now();
    // the bar's line carries the live state too: a phone held sideways hides the chip (it would sit on the laptop)
    if (live && this.liveWhere) this.status(liveLine(s, this.liveWhere));
    // a getting-ready step holds the chip a moment; a live state gives way at once
    if (this.stageQueue.length || !live) this.stageNext = setTimeout(() => this.pumpStage(), live ? 0 : STAGE_MIN_MS);
  }
  /** Live or waiting that rides the timeline: held until the follow's clock gets to `at` (the laptop shows the reply
   *  sent, or the first new screen), then shown. Anything newer (another stage, the page's own) replaces it. */
  private stageDue: ReturnType<typeof setTimeout> | undefined;
  private stageAt(s: LiveStage | 'quiet', n = 0, at?: number): void {
    clearTimeout(this.stageDue); this.stageDue = undefined;
    const ahead = at != null && this.player.live ? at - this.player.t : 0;
    // checked again when due: the page's clock may have been brought level with the server's meanwhile
    if (ahead > 0.05) { this.stageDue = setTimeout(() => this.stageAt(s, n, at), Math.min(ahead, 5) * 1000); return; }
    this.showStage(s, n);
  }
  private hideStage(): void { clearTimeout(this.stageDue); this.stageDue = undefined; clearTimeout(this.stageNext); this.stageNext = undefined; this.stageQueue = []; clearInterval(this.quietTimer); this.stageShown = null; this.$('live-stage').hidden = true; }
  private setMode(mode: 'replay' | 'live'): void {
    this.mode = mode;
    this.$('replay-how').hidden = true; this.replayHow = null;
    this.$('who-btn').hidden = mode === 'replay' && !this.demoSource;
    if (mode === 'replay') this.hideStage();
    document.body.classList.toggle('mode-replay', mode === 'replay');
    document.body.classList.toggle('mode-live', mode === 'live');
    this.layout(); this.panel.sync();
  }
  private startButton(label: string, onGo: () => void): void {
    const b = this.$('start'); b.hidden = false;
    b.querySelector('b')!.textContent = label;
    b.onclick = () => { b.hidden = true; onGo(); };
  }

  // ------------------------------------------------------------ replay
  /** Play a replay: a saved view, or the demo (a replay shipped with the app). One path and one engine for both; the
   *  timeline's own data says what differs (a voice-independent one is voiced here). One click to start, so sound may play. */
  replay(timeline: PlayTimeline, { at = 0, label = '▶ Watch', note = '' } = {}): void {
    this.setMode('replay');
    // a voice-independent replay (the demo's) speaks in the voice the viewer chose (Pick the dev, the face button), else the personality's own
    if (timeline.meta.voice === 'any') {
      const persona = personaId(String(timeline.meta.persona || '')), v = setting('voice');
      timeline = inVoice(timeline as never, persona, voiceNow(persona, String(v))) as unknown as PlayTimeline;
    }
    this.saved = null; this.savedView = null; this.$('episode-btn').hidden = false; // every replay: Save as a video (a saved view adds its clips: replaySaved)
    this.player.voiceKey = timeline.meta.voice && timeline.meta.voice !== 'none' ? String(timeline.meta.voice) : null;
    this.timeline = timeline;
    this.player.load(timeline, Math.min(at, Math.max(0, timeline.meta.duration - 1)));
    this.status(note);
    this.startButton(label, () => this.start());
    this.$('start').querySelector('small')!.textContent = `sound on · ~${Math.max(1, Math.round(timeline.meta.duration / 60))} min`;
  }
  /** The saved session on screen (its "…" menu), or null (the bundled demo, a live follow). */
  private saved: string | null = null;
  /** The saved view playing (its number in the session): clips and the "…" menu are this view's. */
  private savedView: number | null = null;
  /** Opens the music panel next to a button (the bar's, or the menu's Music chip). */
  openMusic: (button: HTMLElement) => void = () => {};
  /** The room's time pop-up (time-ui.ts), next to the button that opens it. */
  openTime: (button: HTMLElement) => void = () => {};
  /** The sound pop-up (sound-ui.ts): on or off, the layers. */
  openSound: (button: HTMLElement) => void = () => {};
  /** Where the demo's replay comes from: it ships one telling per personality, each voice-independent, and this gives the
   *  one for the personality now chosen (set while the demo plays; null otherwise). It plays as any replay does. */
  demoSource: (() => Promise<PlayTimeline>) | null = null;
  /** Personality or voice changed mid-demo: the other track (or this one in the other voice) from the same moment on. */
  private async switchDemo(): Promise<void> {
    const t = this.player.t, playing = this.player.playing, old = this.player.demo, tl = await this.demoSource!();
    // the two tellings run to different lengths: carry on from the same moment (the last screen shown, by
    // its event), not the same second
    type EvCue = { t: number; type: string; ev?: number };
    const prev = (old?.cues as EvCue[] | undefined)?.filter(c => c.ev != null && c.t <= t).at(-1);
    const twin = prev && (tl.cues as EvCue[]).find(c => c.ev === prev.ev && c.type === prev.type);
    const at = twin ? Math.max(0, twin.t + Math.min(t - prev.t, 3)) : t;
    this.replay(tl, { at });
    // the switch is said as the first line in the new personality or voice plays (the demo's own files stay as they are)
    this.player.pendingSwitch = { persona: String(setting('persona')), voice: String(setting('voice')) };
    if (playing) this.start();
  }
  /** A saved session from the server's store (no model calls). */
  async replaySaved(id: string, at = 0, { full = false, until = 0, view }: { full?: boolean; until?: number; view?: number } = {}): Promise<void> {
    this.demoSource = null;
    this.setMode('replay');
    this.audio.setQuietMode(false); // the dev talks: the room as it sits under the voice
    this.status('Loading the saved view…');
    const q = new URLSearchParams({ id }); // a replay plays as recorded
    if (view) q.set('view', String(view)); // one view of the session (each watch is its own); the newest without
    if (full) q.set('full', '1'); // in real time: the long waits kept
    const r = await fetch(`/api/replay?${q}`, { cache: 'no-store' }).catch(() => null);
    if (!r || !r.ok) { this.status(r?.status === 404 ? 'Nothing saved for this session yet. Follow it live first.' : "The server isn't answering.", true); return; }
    const tl = await r.json() as PlayTimeline;
    document.title = `agent-pov — ${tl.meta.label || 'replay'}`;
    this.replay(tl, { at, label: '▶ Watch the replay', note: `Replay${full ? ' · full, uninterrupted' : ' · waits shortened'}` });
    this.player.until = until > at ? until : 0; // a kept clip stops at its end
    this.replayHow = { id, full, until, view: tl.meta.view };
    this.showReplayHow();
    // a clip (or a replay from a later point) that starts after a switch opens with who speaks
    if (at > 0 && this.player.lastSwitch) this.toast(whoIs(this.player.lastSwitch).replace(/^./, c => c.toUpperCase()));
    this.saved = id; this.savedView = tl.meta.view ?? null; this.$('episode-btn').hidden = false;
  }
  /** Saving the replay as a video (export.ts) plays it from the start for the recording; its end there doesn't leave the
   *  replay, and afterwards (saved, cancelled or failed) the replay is back where the viewer was, paused. */
  private recording = false;
  private recordVideo(o: ExportOptions): ExportRun {
    const was = this.player.t, run = exportVideo(this, o);
    this.recording = true;
    const back = () => {
      this.recording = false;
      this.player.seek(Math.min(was, Math.max(0, this.player.duration - 0.5))); this.player.pause();
      const b = this.$('play'); b.textContent = '▶'; b.setAttribute('aria-label', 'Play'); b.title = 'Play (Space)';
    };
    run.done.then(back, back);
    return run;
  }
  start(): void {
    const $ = this.$;
    $('start').hidden = true;
    this.audio.unlock(this.stage.skin.ambience).catch(() => {}); // sounds load in the background; the episode starts now
    if (this.player.t >= this.player.duration) this.player.seek(0);
    this.player.play(); $('play').textContent = '❚❚'; $('play').setAttribute('aria-label', 'Pause'); $('play').title = 'Pause (Space)';
  }

  // ------------------------------------------------------------ Zen
  /** No session, no talking: the room, its sounds and music, and the dev passing the time (idle modes) on the timeline
   *  of zen-timeline.ts, opening on a pastime already on screen; the controls show on a move or a tap, then go. */
  zen(): void {
    this.demoSource = null;
    // the calm pastime already up on the laptop since the tilt began (zenPrelude), and how far it has got
    const L = this.stage.laptop, pre = this.zenPre; this.zenPre = null;
    const adopt = pre && L.pastime?.run === pre ? { run: pre, elapsed: Math.max(0, L.t - L.pastime.t0) } : null;
    // the dev the viewer last picked: Zen has no lines, but now and then a pastime gets a non-word sound in this voice
    const persona = personaId(String(setting('persona')));
    this.replay({ meta: { duration: ZEN_LENGTH, label: 'Zen', persona, voice: voiceNow(persona, String(setting('voice'))), voiced: true }, lines: [], cues: zenCues() as PlayTimeline['cues'] }, { label: '' });
    this.$('episode-btn').hidden = true; // Zen is no replay to save
    this.player.zen = true;
    this.audio.setQuietMode(true); // nobody talks in Zen: the room and the music up (mix.ts ROOM_LIFT_DB)
    this.stage.restFps = REST_FPS; // Zen runs for hours: a still head draws at most 30 frames a second
    document.body.classList.add('mode-zen');
    this.$('start').hidden = true; this.status('');
    this.start(); // on the wall clock, as every replay: a slow device shows fewer frames, never a slow-motion game
    this.player.attn.bossWait = true;
    this.player.openZen(adopt);
    // the controls: shown on a move, a tap or a key, then gone after a few still seconds
    let calm: ReturnType<typeof setTimeout> | undefined;
    // never while one of the bar's pop-ups is open: the viewer is using it, and a pop-up must not float over the room alone
    const popOpen = () => !!document.querySelector(':is(#sound-pop, #time-pop, #music-pop, #scene-pop, #who-pop, #episode-pop):not([hidden])');
    const calmLater = () => { clearTimeout(calm); calm = setTimeout(() => { if (popOpen()) calmLater(); else document.body.classList.add('zen-calm'); }, 2500); };
    const wake = () => { document.body.classList.remove('zen-calm'); calmLater(); };
    this.zenOff?.();
    for (const ev of ['pointermove', 'pointerdown', 'keydown'] as const) document.addEventListener(ev, wake, { passive: true });
    // leaving full screen (Esc, which the browser keeps for itself there) leaves Zen too: one Esc, back to the menu
    const fs = () => { const on = isFull(document); if (!on && this.player.zen && wasFull) this.backFn?.(); wasFull = on; };
    let wasFull = isFull(document);
    for (const ev of FULL_EVENTS) document.addEventListener(ev, fs);
    this.zenOff = () => { hideToast(this.$('stage-wrap')); for (const ev of ['pointermove', 'pointerdown', 'keydown'] as const) document.removeEventListener(ev, wake); for (const ev of FULL_EVENTS) document.removeEventListener(ev, fs); clearTimeout(calm); document.body.classList.remove('mode-zen', 'zen-calm'); };
    wake();
    this.toast(matchMedia('(pointer: coarse)').matches ? 'Zen · tap for the controls · ‹ to leave' : 'Zen · move the mouse for the controls · Esc or ‹ to leave');
  }
  private zenOff: (() => void) | null = null;
  private heldStage = false;
  /** Hold the replay where it is while the tab is hidden (its frames, and with them its clock and fetches; with 'all'
   *  its sound too: Zen's goes on), or go on from there. */
  private holdHidden(what: Hold, on: boolean): void {
    if (on) { this.heldStage = !this.stage.suspended; if (this.heldStage) this.stage.suspend(); if (what === 'all') this.audio.hold(true); return; }
    if (what === 'all') this.audio.hold(false);
    if (this.heldStage) this.stage.resume();
    this.heldStage = false; this.player.resumeClock();
  }
  /** Zen's opening, as the menu tilts down: a calm pastime goes up on the laptop behind the lock. */
  zenPrelude(): void { this.zenPre = this.player.zenPrelude(); }
  private zenPre: PastimeRun | null = null;

  // ------------------------------------------------------------ live
  /** Follow a live session. The first click starts it (and unlocks sound). */
  follow(id: string, { persona = null as string | null, voice = null as string | null, autostart = false } = {}): void {
    this.demoSource = null;
    this.setMode('live');
    this.audio.setQuietMode(false); // the dev talks: the room as it sits under the voice
    this.status('Ready to follow.');
    const go = () => { this.audio.unlock(this.stage.skin.ambience).catch(() => {}); this.connect(id, persona, voice); };
    // without a click on this page yet, the browser keeps it silent: one tap starts it, with sound
    if (autostart) { this.$('start').hidden = true; go(); } else this.startButton('▶ Tap to start', go);
    this.$('start').querySelector('small')!.textContent = 'live · sound on';
    // a link to a session this server can't follow says so before "Tap to start" (the menu checked its own picks)
    if (!autostart) void this.whyNot(id).then((why) => { if (why && this.mode === 'live' && !this.live && !this.$('start').hidden) this.followFailed(why); });
  }
  /** Can this server follow the session? null: yes (or it can't tell: the follow itself will say). */
  private async whyNot(id: string): Promise<CantFollow | null> {
    const r = await fetch(`/api/consent?id=${encodeURIComponent(id)}`, { cache: 'no-store' }).catch(() => null);
    return r ? cantFollow(r.status) : 'away';
  }
  /** The session can't be followed here: the chip and the status say why, and the one way on is back to the list. */
  private followFailed(why: CantFollow): void {
    this.live?.dispose(); this.live = null;
    this.showStage('failed');
    this.status(CANT_FOLLOW[why], true);
    const back = this.backFn;
    this.startButton(back ? '‹ Back to the list' : '‹ To the menu', () => (back ? back('picker') : location.assign('/')));
    this.$('start').querySelector('small')!.textContent = why === 'missing' ? 'session not found' : why === 'away' ? 'the server is away' : 'signed out';
  }
  private connect(id: string, persona: string | null, voice: string | null): void {
    const $ = this.$, P = this.player;
    this.live?.dispose();
    let askTick: ReturnType<typeof setInterval> | undefined;
    this.live = new LiveFollow(id, {
      hello: (d, kind) => {
        if (kind === 'same') { /* the same follow: the screen and the clock carry on */ }
        else if (kind === 'new' && P.live) P.restartLive(d.at);
        else P.startLive(d.at);
        P.demo!.meta.speechRate = d.speechRate || 1; P.demo!.meta.voiced = !!d.voiced;
        P.voiceKey = d.voiced ? d.voiceKey : null;
        const s = d.session;
        this.liveWhere = s.project || HARNESS[s.harness] || s.harness;
        this.status(liveLine(this.stageShown && !READY_STAGES.includes(this.stageShown.s) ? this.stageShown.s : 'live', this.liveWhere));
        document.title = `agent-pov — ${s.title}`;
        if (!d.consent && d.narrator) this.askNarration(d);
      },
      clock: (now) => P.syncLive(now),
      consent: () => { this.consentAsk?.close(true); this.consentAsk = null; this.toast('Narrator on.'); },
      cues: (c) => {
        P.addLive(c);
        // something new on screen: live again after a quiet spell
        const screen = (x: { type: string }) => x.type === 'shot' || x.type.startsWith('chat.') || x.type.startsWith('colleague.');
        if (c.cues.some(screen)) { this.lastScreenAt = Date.now(); if (this.stageShown?.s === 'quiet' || this.stageShown?.s === 'thinking') this.showStage('live'); }
        // the laptop shows the agent thinking from a 'think' cue until the next screen
        const last = c.cues.filter(x => screen(x) || x.type === 'think').pop();
        if (last) this.thinking = last.type === 'think';
      },
      stage: (st, n, at) => this.stageAt(st, n, at),
      recap: (r) => this.showRecap(r),
      status: (t, warn) => this.status(t, warn),
      toast: (t) => this.toast(t),
      ask: (stopsAt) => {
        clearInterval(askTick);
        $('still').hidden = stopsAt == null;
        if (stopsAt == null) return;
        const tick = () => { $('still-left').textContent = fmt(Math.max(0, Math.ceil((stopsAt - Date.now()) / 1000))); };
        askTick = setInterval(tick, 1000); tick();
      },
      failed: () => { void this.whyNot(id).then(why => this.followFailed(why ?? 'missing')); },
      halted: (reason: HaltReason) => {
        clearInterval(askTick); $('still').hidden = true;
        if (reason === 'hidden' || reason === 'signed-out') return; // resumes by itself / needs the new link
        this.startButton('▶ Resume watching', () => { this.audio.unlock(this.stage.skin.ambience).catch(() => {}); this.live?.resume(); });
      },
    }, {
      persona, voice,
      // the server voices lines only while a viewer hears them: sound on, and the level at "+ Voice"
      voiceOn: () => this.audio.enabled && setting('layers') === 'voice',
      // the room and its light as this page shows them: live lines may mention them (Improv; never saved as fact)
      room: () => (this.stage?.skin?.id ? { scene: this.stage.skin.id, tod: this.stage.tod } : null),
    });
    // live, and nothing new on screen for a while: the agent is quiet (thinking, or a long run)
    clearInterval(this.quietTimer);
    this.quietTimer = setInterval(() => { if (this.stageShown?.s === 'live' && Date.now() - this.lastScreenAt > QUIET_MS) this.showStage(this.thinking ? 'thinking' : 'quiet'); }, 5000);
    this.live.start();
  }
  /**
   * Leave the episode in this page (back to the menu): a live follow stops (the server hears "gone", so
   * nothing more is spent), a replay pauses; the room, its sound and the camera stay for the menu.
   */
  leaveEpisode(): void {
    if (this.player.zen) {
      this.player.zen = false; this.zenOff?.(); this.zenOff = null; this.stage.restFps = 0;
      // by any route (‹, Esc, the end): the full screen Zen took goes with it (either API); one chosen before stays
      if (this.zenTookFull) exitFull(document);
      this.zenTookFull = false;
    }
    this.consentAsk?.close(false); this.consentAsk = null;
    this.live?.dispose(); this.live = null;
    this.player.pause();
    this.$('start').hidden = true; this.$('still').hidden = true;
    this.player.ui.subtitle('');
    this.status('');
    this.recapOff?.(); this.recapOff = null; this.recapFor = null;
    this.$('recap').innerHTML = ''; this.$('recap').classList.remove('on');
    this.hideStage();
  }
  dispose(): void { this.consentAsk?.close(false); this.live?.dispose(); this.live = null; this.stage.dispose(); }
}
