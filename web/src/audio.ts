// Audio: ambience loops, foley, superhuman typing, voice clips, ducking under speech.
// One master bus with a limiter. Nothing plays until unlock() runs from a tap.
import { pastimeGain } from './pastimes/runs.ts';
import { layerGain, type Layers } from './sound-ui.ts';
import { uiSoundName, type UiMoment } from './ui-sound.ts';
import { Music } from './music.ts';
import { SoundHold } from './hidden.ts';
import manifest from './audio-manifest.json';
import roomSounds from './scene-sounds.json';
import { soundsFor } from './scene-sound-map.ts';
import { audioUrl } from './assets.ts';
import { VoiceChannel, isVocal, CUT_FADE, speechDucks } from './voice.ts';
import type { VoiceRec } from './voice.ts';
import { seamlessLoop } from './loop.ts';
import { sfxGain, PULSE, PULSE_EDGE } from './sfx-gain.ts';
import { BLEEP_HZ, DEFAULT_TONE, envelope, onClock, toneLevel, type Span } from './bleep.ts';
import { trimGain } from './trims.ts';
import { VARIANTS, variantOf, SoundVariety } from './sound-pick.ts';
import { musicBusGain, liftGain } from './mix.ts';

export { VOCAL } from './voice.ts';
interface Sound { file: string; duration: number; loop?: boolean; /** A bed's crossfade at the wrap (seconds), when it needs a longer one than the usual. */ fade?: number }
const SOUNDS = manifest as Record<string, Sound>;
/** Each room's own sounds (scene-sound-map.ts; tools/scene-sounds.ts writes the file). */
const ROOMS = roomSounds as Record<string, string[]>;
let SCENE = '';
const variant = (name: string): string => variantOf(name, SCENE);
/** Does the app have this sound (any recording of it)? */
export const hasSound = (name: string): boolean => !!VARIANTS[name];
type Bus = 'voice' | 'sfx' | 'amb' | 'music' | 'ui';
interface Loop { src: AudioBufferSourceNode; g: GainNode; base: number; base0: number }

// ONE voice channel (voice.ts): the dev's speech and every voice-like sound (a sigh, a throat clear, a murmur
// through the glass) never sound at once. Speech wins: a vocal sound that would overlap is skipped; one
// already playing fades out when a line starts. vlog keeps the last 400 voice/vocal intervals (ctx
// seconds) so a check can prove there is no overlap.
/** Sounds that swell in and fade out instead of starting at full level (a gust of rain at the window). */
const SWELL: Record<string, { peak: number; attack: number; release: number }> = { rain_gust: { peak: 0.5, attack: 1.2, release: 1.5 } };
/** The sounds that play on their own frame (a result, the boss's ping, a send, typing, the interface): loaded first. */
const PRIORITY = new Set(['ping', 'success', 'error', 'msg_send', 'click', 'typing_run', 'ui_enter', 'ui_select', 'knock', 'lock']); // in this order

export class Audio {
  ctx: AudioContext | null = null;
  buffers: Record<string, AudioBuffer> = {};
  enabled = true; ready = false;
  typingOn = false; nextTick = 0;
  /** Background music (music.ts): on/off, pause, next, mood. */
  readonly music = new Music();
  /** The typing run playing while the screen types (a loop from a random point), or null. */
  private run: { src: AudioBufferSourceNode; g: GainNode } | null = null;
  voiceCh = new VoiceChannel();
  // bus levels 0..1 (the Settings panel's volumes): voice, effects, ambience, music
  vol: Record<Bus, number> = { voice: 1, sfx: 0.9, amb: 1, music: 0.5, ui: 0.6 };
  ambLevels: Record<string, number> | null = null;
  ambOverride: Record<string, number> | null = null;
  amb: Record<string, Loop> | null = null;
  limiter!: DynamicsCompressorNode; master!: GainNode;
  ambBus!: GainNode; sfxBus!: GainNode; voiceBus!: GainNode; musicBus!: GainNode; uiBus!: GainNode;
  /** The room's lift (mix.ts ROOM_LIFT_DB): the ambience, the effects and the music pass through it; the voice and the
   *  interface don't. Up in the menu and Zen (nobody talks there), level in an episode. */
  lift!: GainNode;
  private quietMode = true; private voiceHeard = false;
  voiceEl: HTMLAudioElement | null = null; voiceSrc: MediaElementAudioSourceNode | null = null; voiceGain: GainNode | null = null;
  /** The element's clip's own level correction (trims.ts), before the voice gain. */
  private voiceTrim: GainNode | null = null;
  voicePending: string | null = null;

  /** The voice log and the skip count (the overlap check reads them). */
  get vlog(): VoiceRec[] { return this.voiceCh.vlog; }
  get vskipped(): number { return this.voiceCh.skipped; }
  set vskipped(n: number) { this.voiceCh.skipped = n; }

  // levels from settings.ts names (volVoice, volSfx, volAmb, volMusic) or bus names
  /** Sound as layers (sound-ui.ts): the room only, + its effects, + the dev's voice. */
  layers: Layers = 'voice';
  setLayers(l: Layers): void { this.layers = l; this.setVolumes(); }
  setVolumes(v: object = {}): void {
    const map: Record<string, Bus> = { volVoice: 'voice', volSfx: 'sfx', volAmb: 'amb', volMusic: 'music', volUi: 'ui' };
    for (const [k, x] of Object.entries(v)) { const bus = (map[k] || k) as Bus; if (bus in this.vol && typeof x === 'number' && Number.isFinite(x)) this.vol[bus] = Math.max(0, Math.min(1, x)); }
    if (!this.ctx) return;
    const t = this.ctx.currentTime, lg = layerGain(this.layers);
    this.voiceBus.gain.setTargetAtTime(this.vol.voice * lg.voice, t, 0.05); this.sfxBus.gain.setTargetAtTime(this.vol.sfx * lg.effects, t, 0.05);
    this.ambBus.gain.setTargetAtTime(this.vol.amb, t, 0.05); this.musicBus.gain.setTargetAtTime(musicBusGain(this.vol.music), t, 0.05); this.uiBus.gain.setTargetAtTime(this.vol.ui, t, 0.05);
  }
  async unlock(ambience?: Record<string, number>): Promise<void> {
    if (ambience) this.ambLevels = ambience;
    if (this.ctx) { if (this.ctx.state === 'suspended') await this.ctx.resume(); return; }
    const AC = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    this.ctx = new AC();
    const c = this.ctx;
    this.ctxSet?.(c);
    this.limiter = c.createDynamicsCompressor();
    this.limiter.threshold.value = -6; this.limiter.ratio.value = 12; this.limiter.attack.value = 0.003; this.limiter.release.value = 0.15;
    this.master = c.createGain(); this.master.gain.value = this.enabled ? 0.9 : 0;
    this.master.connect(this.limiter).connect(c.destination);
    this.lift = c.createGain(); this.lift.gain.value = liftGain(this.quietMode, false); this.lift.connect(this.master);
    this.ambBus = c.createGain(); this.ambBus.gain.value = this.vol.amb; this.ambBus.connect(this.lift);
    this.sfxBus = c.createGain(); this.sfxBus.gain.value = this.vol.sfx; this.sfxBus.connect(this.lift);
    this.voiceBus = c.createGain(); this.voiceBus.gain.value = this.vol.voice; this.voiceBus.connect(this.master);
    this.musicBus = c.createGain(); this.musicBus.gain.value = musicBusGain(this.vol.music); this.musicBus.connect(this.lift);
    this.uiBus = c.createGain(); this.uiBus.gain.value = this.vol.ui; this.uiBus.connect(this.master);
    document.addEventListener('pov-ui', (e) => { const m = uiSoundName((e as CustomEvent<UiMoment>).detail, hasSound); if (m && this.ready) this.play(m.sound, { gain: m.gain, rate: 0.97 + Math.random() * 0.06, bus: this.uiBus }); });
    this.primeVoice(); // synchronously, inside the tap, before any await (iOS)
    this.music.prime(c, this.musicBus); // the same, for the two music elements
    this.voiceCh.onSpeech = (on) => this.speechDip(on);
    // a bed with several recordings: this page picks one and loads only that (a decoded 20 s bed is ~7 MB)
    for (const [base, keys] of Object.entries(VARIANTS)) if (keys.length > 1 && SOUNDS[keys[0]!]?.loop) this.bedPick[base] ??= variant(base);
    const skip = new Set(Object.entries(VARIANTS).filter(([base, keys]) => this.bedPick[base] && keys.length > 1).flatMap(([base, keys]) => keys.filter(k => k !== this.bedPick[base])));
    // first what plays on its frame (results, the boss's ping, sending, typing, the interface), then this scene's
    // beds, then the rest; a few at a time, so the first ones never wait behind the big beds on a phone's
    // connection. Another scene's beds load when that scene shows (changeAmbience).
    const all = Object.keys(SOUNDS).filter(name => !skip.has(name));
    const bed = (k: string) => !!SOUNDS[k]?.loop;
    // one recording of each (this scene's own for the steady ones), the most needed first; the other takes later
    // …and the scene's own sounds (its chime for the boss's message, its lights) with them: one take of each
    const own = Object.keys(VARIANTS).filter(b => SCENE && b.startsWith(`${SCENE}_`) && !bed(VARIANTS[b]![0]!)).map(b => variant(b));
    const first = [...PRIORITY].filter(b => VARIANTS[b]).map(b => variant(b)).concat(all.filter(k => /^type_tick_[1-3]$/.test(k)), own);
    const beds = Object.keys(this.ambLevels || {}).map(n => (this.bedPick[n] ??= variant(n))).filter(k => SOUNDS[k]);
    // the rest: the shared sounds and this room's own; another room's own load when it shows (setScene)
    const rest = soundsFor(SCENE, ROOMS, all).filter(k => !first.includes(k) && !beds.includes(k) && !bed(k));
    this.allKeys = all;
    await this.loadAll(first, 3);
    this.ready = true;
    await this.loadAll(beds, 3);
    this.startAmbience();
    void this.loadAll(rest);
  }
  private allKeys: string[] = [];
  private loading = new Map<string, Promise<AudioBuffer | null>>();
  /** One recording, fetched and decoded once (null: missing, it stays silent). */
  private load(key: string): Promise<AudioBuffer | null> {
    const c = this.ctx, m = SOUNDS[key];
    if (!c || !m) return Promise.resolve(null);
    let p = this.loading.get(key);
    if (!p) { p = fetch(audioUrl(m.file)!).then(r => r.arrayBuffer()).then(b => c.decodeAudioData(b)).then(b => (this.buffers[key] = b)).catch(() => null); this.loading.set(key, p); }
    return p;
  }
  private async loadAll(keys: string[], at = 6): Promise<void> {
    let i = 0;
    await Promise.all(Array.from({ length: at }, async () => { while (i < keys.length) await this.load(keys[i++]!); }));
  }
  setEnabled(on: boolean): void { this.enabled = on; if (this.master && this.ctx) this.master.gain.setTargetAtTime(on ? 0.9 : 0, this.ctx.currentTime, 0.05); }
  /** Fade the whole mix in from silence (a dozing start: the first click wakes the dev). */
  fadeIn(seconds = 2): void {
    if (!this.ctx || !this.master) return;
    const t = this.ctx.currentTime, g = this.master.gain;
    g.cancelScheduledValues(t); g.setValueAtTime(0, t); g.linearRampToValueAtTime(this.enabled ? 0.9 : 0, t + seconds);
  }
  /** A bed baked into a seamless loop once (loop.ts: the padding trimmed, the wrap crossfaded). */
  private loops: Record<string, AudioBuffer> = {};
  /** Which recording of each bed this page plays. */
  private bedPick: Record<string, string> = {};
  private loopOf(name: string, b: AudioBuffer): AudioBuffer {
    if (this.loops[name]) return this.loops[name]!;
    const fade = SOUNDS[name]?.fade;
    const chans = Array.from({ length: b.numberOfChannels }, (_, i) => seamlessLoop(b.getChannelData(i), b.sampleRate, fade ? { fade } : {}));
    const out = this.ctx!.createBuffer(b.numberOfChannels, chans[0]!.length, b.sampleRate);
    chans.forEach((d, i) => out.copyToChannel(d as Float32Array<ArrayBuffer>, i));
    return (this.loops[name] = out);
  }
  startAmbience(): void {
    const c = this.ctx!; this.amb = {};
    const levels = this.ambLevels || { amb_room: 0.8, amb_rain: 0.9, amb_traffic: 0.45, amb_fan: 0.25 };
    for (const [name, lvl] of Object.entries(levels)) {
      const key = (this.bedPick[name] ??= variant(name)); // one recording of each bed per page (a bed's recordings are its variants)
      const b = this.buffers[key]; if (!b) continue;
      const loop = this.loopOf(key, b);
      const src = c.createBufferSource(); src.buffer = loop; src.loop = true;
      const now = this.ambOverride?.[name] ?? lvl;   // a time-of-day level from the scene, if it set one
      const g = c.createGain(); g.gain.value = now;
      src.connect(g).connect(this.ambBus); src.start(c.currentTime + Math.random() * 0.1, Math.random() * loop.duration * 0.5);
      this.amb[name] = { src, g, base: now, base0: lvl };
    }
  }
  /** The scene now showing (a steady sound keeps one recording per scene). */
  setScene(id: string): void { SCENE = id; this.loadRoom(id); }
  /**
   * A room's own sounds (its gags and events) and the recordings of its loops, fetched and decoded as the room is
   * built (a warm room shows with its sound from its first frame, even over a slow link) and, if not done by then,
   * as it shows; never on a first visit to another room. Before the first tap (no audio yet) nothing: the tap loads
   * what the room showing then needs.
   */
  loadRoom(id: string, ambience: Record<string, number> = {}): void {
    if (!this.ctx || !this.allKeys.length) return;
    const own = (ROOMS[id] ?? []).flatMap(b => this.allKeys.filter(k => k.split('~')[0] === b));
    const beds = Object.keys(ambience).map(n => (this.bedPick[n] ??= variantOf(n, id))).filter(k => SOUNDS[k]);
    void this.loadAll([...own, ...beds], 2);
  }
  /** A new scene's loops (a scene swap): the old ones fade out, the new ones fade in. */
  changeAmbience(levels: Record<string, number>, fade = 1.2): void {
    // a scene whose beds haven't loaded yet: they load first, then it changes
    const missing = Object.keys(levels).map(n => (this.bedPick[n] ??= variant(n))).filter(k => !this.buffers[k] && SOUNDS[k]);
    if (this.ctx && missing.length) { void Promise.all(missing.map(k => this.load(k))).then(() => { if (this.ambLevels === levels || !this.ambLevels) this.changeAmbience(levels, fade); }); this.ambLevels = levels; return; }
    this.ambLevels = levels; this.ambOverride = null;
    if (!this.ctx || !this.amb) return;
    const c = this.ctx, t = c.currentTime;
    for (const a of Object.values(this.amb)) { a.g.gain.setTargetAtTime(0, t, fade / 3); try { a.src.stop(t + fade * 2); } catch { /* stopped */ } }
    this.startAmbience();
    for (const a of Object.values(this.amb!)) { const v = a.g.gain.value; a.g.gain.setValueAtTime(0, t); a.g.gain.setTargetAtTime(v, t, fade / 3); }
  }
  // a scene's levels for its time of day (Stage → scene.ambienceFor): each loop it names fades to
  // that level, the others go back to their `ambience` level; before the loops start it's remembered
  setAmbience(levels: Record<string, number>): void {
    this.ambOverride = { ...levels };
    if (!this.amb || !this.ctx) return;
    const t = this.ctx.currentTime;
    for (const [name, a] of Object.entries(this.amb)) { a.base = this.ambOverride[name] ?? a.base0; a.g.gain.setTargetAtTime(a.base, t, 1.5); }
  }
  // the laptop fan spins up during heavy work
  // a fan has inertia: it spins up over a few seconds and winds down slower still (louder and higher as it goes)
  setWorkload(k: number): void {
    const f = this.amb?.amb_fan; if (!f || !this.ctx) return;
    // quiet at rest, a clear rise with the work and a slower fall
    const target = f.base * (0.45 + k * 1.4), up = target > f.g.gain.value, tau = up ? 2.5 : 4.5;
    f.g.gain.setTargetAtTime(target, this.ctx.currentTime, tau); f.src.playbackRate.setTargetAtTime(0.92 + k * 0.3, this.ctx.currentTime, tau);
  }
  /** Which take each play of a varied sound uses, and its small spread in level and pitch (sound-pick.ts). */
  private variety = new SoundVariety();
  play(name: string, { gain = 1, rate = 1, when = 0, bus = null as GainNode | null, take = null as string | null } = {}): { src: AudioBufferSourceNode; g: GainNode } | null {
    // its recording (the next of its takes); another take of the same sound if that one hasn't loaded yet
    let key = take ?? this.variety.take(name, SCENE);
    if (!this.buffers[key]) key = (VARIANTS[name] ?? []).find(k => this.buffers[k]) ?? key;
    const buf = this.buffers[key];
    if (!this.ctx || !this.sfxBus) return null;
    if (!buf) {
      // still loading (a phone's slow start): on time within 0.3 s, or not at all
      const asked = this.ctx.currentTime;
      void this.load(key).then(b => { if (b && this.ctx && this.ctx.currentTime - asked <= 0.3) this.play(name, { gain, rate, when, bus, take: key }); });
      return null;
    }
    const c = this.ctx, start = c.currentTime + when, len = buf.duration / rate;
    // a vocal sound books the channel first; it is skipped when speech is playing or due, or another vocal sound is
    let node: { src: AudioBufferSourceNode; g: GainNode } | null = null;
    const stop = (at: number) => { if (!node) return; try { node.g.gain.setTargetAtTime(0, at, CUT_FADE / 5); node.src.stop(at + CUT_FADE); } catch { /* ended */ } };
    if (isVocal(name) && !this.voiceCh.tryVocal(name, start, start + len, this.speaking(), stop)) return null;
    const src = c.createBufferSource(); src.buffer = buf; src.playbackRate.value = rate;
    const g = c.createGain(); g.gain.value = gain * trimGain(SOUNDS[key]?.file); src.connect(g).connect(bus || this.sfxBus); src.start(start); // trims.ts: a recording's own correction
    node = { src, g };
    return node;
  }
  speaking(): boolean { return (!!this.ctx && this.ctx.currentTime < this.bufVoiceEnd) || !!(this.voiceEl && !this.voiceEl.paused && !this.voiceEl.ended); }
  // is the voice channel free from start to end? (speech playing or about to, or another vocal sound)
  voiceFree(start: number, end: number): boolean { return this.voiceCh.free(start, end, this.speaking()); }
  /** A laptop pastime's sound (a game's blip, a key, a text): quiet, under the room, on the Effects layer. */
  pastime(name: string): void { this.play(name, { gain: pastimeGain(name), rate: 0.96 + Math.random() * 0.08 }); }
  sfx(name: string) {
    const sw = SWELL[name];
    if (sw && this.ctx) {
      // a sound that should rise and fall, never jump: it swells in and fades out over its own length
      const node = this.play(name, { gain: 0, rate: 1 });
      if (node) {
        const t = this.ctx.currentTime, len = node.src.buffer!.duration, g = node.g.gain;
        g.setValueAtTime(0, t); g.linearRampToValueAtTime(sw.peak, t + Math.min(sw.attack, len * 0.45));
        g.setValueAtTime(sw.peak, t + Math.max(len * 0.45, len - sw.release)); g.linearRampToValueAtTime(0, t + len);
      }
      return node;
    }
    const pulse = PULSE[name];
    if (pulse && this.ctx) {
      // a steady take heard in pulses (a phone buzzing on a desk), the pair twice
      let first: { src: AudioBufferSourceNode; g: GainNode } | null = null;
      const take = this.variety.take(name, SCENE); // one phone: both pairs from the same recording
      for (const when of [0, pulse.again]) {
        const node = this.play(name, { gain: 0, rate: 1, when, take });
        if (!node) continue;
        first ??= node;
        const t0 = this.ctx.currentTime + when, g = node.g.gain, peak = sfxGain(name);
        g.setValueAtTime(0, t0);
        for (const [a, len] of pulse.gates) { g.setValueAtTime(0, t0 + a); g.linearRampToValueAtTime(peak, t0 + a + PULSE_EDGE); g.setValueAtTime(peak, t0 + a + len - PULSE_EDGE); g.linearRampToValueAtTime(0, t0 + a + len); }
      }
      return first;
    }
    const v = this.variety.spread(name); // never twice quite the same (a steady signal keeps its level)
    return this.play(name, { gain: sfxGain(name) * v.gain, rate: v.rate }); // sfx-gain.ts: under the voice
  }
  // typing: a recorded typing run while the screen types (it loops from a random point, fades in and
  // out with the typing); single ticks only if the run isn't there
  tick(dt: number, typing: boolean): void {
    if (!this.ready || !this.ctx) return;
    if (this.buffers.typing_run) {
      const c = this.ctx, t = c.currentTime;
      if (typing && !this.run) {
        const runBuf = this.buffers[variant('typing_run')] ?? this.buffers.typing_run; // a recording picked as the typing starts
        const src = c.createBufferSource(); src.buffer = runBuf; src.loop = true; src.playbackRate.value = 0.97 + Math.random() * 0.06;
        const g = c.createGain(); g.gain.setValueAtTime(0, t); g.gain.setTargetAtTime(0.7, t, 0.03);
        src.connect(g).connect(this.sfxBus); src.start(t, Math.random() * Math.max(0, runBuf.duration - 1));
        this.run = { src, g };
      } else if (!typing && this.run) {
        const r = this.run; this.run = null;
        r.g.gain.setTargetAtTime(0, t, 0.05); try { r.src.stop(t + 0.4); } catch { /* ended */ }
      }
      return;
    }
    this.nextTick -= dt;
    if (!typing) return;
    while (this.nextTick <= 0) {
      const n = 1 + Math.floor(Math.random() * 8);
      this.play(`type_tick_${n}`, { gain: 0.5 + Math.random() * 0.3, rate: 0.9 + Math.random() * 0.35 });
      this.nextTick += 0.022 + Math.random() * 0.03; // ~25 keys/s: no human types like this
    }
  }
  /** The room and the music dip while the dev's voice is actually heard (the voice channel says when it starts
   *  and stops); a line with no clip, the voice layer off or the sound off leaves them where they are. */
  private speechDip(on: boolean): void {
    if (!this.ctx || !this.ambBus) return;
    const dip = on && speechDucks(this.enabled, this.layers);
    const t = this.ctx.currentTime, g = this.ambBus.gain, v = this.vol.amb;
    g.cancelScheduledValues(t); g.setTargetAtTime(dip ? 0.45 * v : v, t, dip ? 0.08 : 0.4);
    this.music.duck(dip);
    this.voiceHeard = dip; this.liftTo(dip ? 0.08 : 0.4); // a voice in the menu (a preview) has the room as an episode would
  }
  /**
   * Nobody talks here (the menu, Zen: on) or the dev does (an episode: off): the room and the music come up by
   * ROOM_LIFT_DB where nobody talks, over `seconds` (the camera's tilt between the two).
   */
  setQuietMode(on: boolean, seconds = 1.6): void { this.quietMode = on; this.liftTo(seconds / 4); }
  private liftTo(tau: number): void {
    if (!this.ctx || !this.lift) return;
    const t = this.ctx.currentTime, g = this.lift.gain;
    g.cancelScheduledValues(t); g.setValueAtTime(g.value, t); g.setTargetAtTime(liftGain(this.quietMode, this.voiceHeard), t, Math.max(0.01, tau));
  }
  // Voice: one reusable <audio> element (pitch-preserving playbackRate), unlocked on the
  // first tap so iOS lets later lines play, routed through the voice bus for the limiter.
  primeVoice(): void {
    if (this.voiceEl) return;
    const el = new window.Audio() as HTMLAudioElement & { webkitPreservesPitch?: boolean; mozPreservesPitch?: boolean };
    el.preload = 'auto'; el.crossOrigin = 'anonymous';
    el.preservesPitch = true; el.webkitPreservesPitch = true; el.mozPreservesPitch = true;
    el.src = audioUrl('silence.mp3')!;
    el.play().catch(() => {}); el.pause();
    this.voiceEl = el;
    if (this.ctx) { this.voiceSrc = this.ctx.createMediaElementSource(el); this.voiceTrim = this.ctx.createGain(); this.voiceGain = this.ctx.createGain(); this.voiceSrc.connect(this.voiceTrim).connect(this.voiceGain).connect(this.voiceBus); }
    // the real speech intervals, for the overlap check (silence.mp3 priming doesn't count)
    el.addEventListener('playing', () => { if (!this.ctx || !this.voicePending) return; this.voiceCh.started(this.ctx.currentTime, String(this.voicePending).slice(-40)); this.onVoiceStart?.(String(this.voicePending)); });
    const done = () => { if (this.ctx) this.voiceCh.ended(this.ctx.currentTime); };
    el.addEventListener('ended', done); el.addEventListener('pause', done); el.addEventListener('error', done);
  }
  /** Once the voice is actually heard (the element plays): the caption shows then, not at the cue. */
  private whenPlaying(el: HTMLMediaElement, fn?: () => void): void {
    if (!fn) return;
    const run = this.voiceRun;
    const go = () => { el.removeEventListener('playing', go); if (run === this.voiceRun) fn(); };
    el.addEventListener('playing', go);
  }
  // ---- the voice from decoded clips: fetched and decoded ahead of their lines (prefetchVoice), a line starts
  // on its cue and its caption with it, however slow the connection. A clip not ready yet starts the moment it
  // is; a changed speech rate (pitch kept) or a clip that won't decode plays through the <audio> element.
  /** Called when a voice clip is actually heard (its url): the caption shows then; checks log it. */
  onVoiceStart: ((url: string) => void) | null = null;
  private voiceBufs = new Map<string, Promise<AudioBuffer | null>>();
  private voiceNodes: AudioBufferSourceNode[] = [];
  private bufVoiceEnd = 0;
  /** A voice fading out (stopVoice with a fade) until then: the next line starts after it, never over it. */
  private fadeUntil = 0;
  /** Fetch and decode a voice clip ahead of its line (once per clip). */
  prefetchVoice(file: string | null | undefined): void {
    const url = file ? audioUrl(file) : null;
    if (!url || this.voiceBufs.has(url)) return;
    // the file now; its decoding once the sound is on (before the first tap there is no audio context yet)
    this.voiceBufs.set(url, fetch(url).then(r => (r.ok ? r.arrayBuffer() : Promise.reject(new Error(String(r.status))))).then(async b => (this.ctx ?? await this.ctxReady).decodeAudioData(b)).catch(() => null)
      .then((buf) => { this.voiceSettled.add(url); return buf; }));
  }
  /** Clips fetched and decoded, or failed for good: nothing more to wait for. */
  private voiceSettled = new Set<string>();
  /** Are these clips here (or is there nothing to wait for: the sound off, no audio context yet)? A line the page
   *  picks itself (a mutter, a reaction) starts only then, so it is never heard late on a slow connection. */
  voiceReady(parts: ReadonlyArray<{ audio: string }> | undefined): boolean {
    if (!this.enabled || !this.ctx) return true;
    return (parts ?? []).every((p) => { const u = audioUrl(p.audio); return !u || this.voiceSettled.has(u); });
  }
  private ctxSet: ((c: AudioContext) => void) | null = null;
  private ctxReady = new Promise<AudioContext>((ok) => { this.ctxSet = ok; });
  private bufFor(file: string): Promise<AudioBuffer | null> { this.prefetchVoice(file); return this.voiceBufs.get(audioUrl(file) || '') ?? Promise.resolve(null); }
  private stopBufVoice(): void { const t = this.ctx?.currentTime ?? 0; for (const n of this.voiceNodes) { try { n.stop(); } catch { /* not started */ } } this.voiceNodes = []; this.bufVoiceEnd = Math.min(this.bufVoiceEnd, t); this.stopBleeps(); }
  // ---- the bleep (bleep.ts): over each swear span of a clip the voice dips out and a 1 kHz tone at the word's level
  // fills it, both with short fades; a new line, or the voice stopped, ends any still to come
  private bleepNodes: Array<{ osc: OscillatorNode; g: GainNode }> = [];
  /** End every bleep still sounding or to come, with a short fade (no click). */
  private stopBleeps(): void {
    const t = this.ctx?.currentTime ?? 0;
    for (const { osc, g } of this.bleepNodes) { try { g.gain.cancelScheduledValues(t); g.gain.setValueAtTime(g.gain.value, t); g.gain.linearRampToValueAtTime(0, t + 0.01); osc.stop(t + 0.02); } catch { /* ended */ } }
    this.bleepNodes = [];
  }
  /** The voice at full level from t0 on (no dip left over from a line before). */
  private voiceFull(t0: number): void { const g = this.voiceGain?.gain; if (g) { g.cancelScheduledValues(t0); g.setValueAtTime(1, t0); } }
  /** Bleep these spans (on the audio clock), each tone at its level (the voice's own trim applied, like the clip's). */
  private bleepAt(spans: Span[], levels: number[], trim = 1): void {
    const c = this.ctx, g = this.voiceGain?.gain;
    if (!c || !g) return;
    spans.forEach((span, i) => {
      const env = envelope(span), osc = c.createOscillator(), tg = c.createGain();
      osc.type = 'sine'; osc.frequency.value = BLEEP_HZ;
      const peak = (levels[i] ?? DEFAULT_TONE) * trim;
      tg.gain.setValueAtTime(0, Math.max(c.currentTime, span[0] - 0.01));
      for (const [t, v] of env.tone) tg.gain.linearRampToValueAtTime(v * peak, t);
      for (const [t, v] of env.voice) g.linearRampToValueAtTime(v, t);
      osc.connect(tg).connect(this.voiceBus);
      osc.start(Math.max(c.currentTime, span[0] - 0.01)); osc.stop(span[1] + 0.02);
      this.bleepNodes.push({ osc, g: tg });
    });
  }
  /** Clips in order with their silences, from now: the caption's cue (onStart) fires as the first is heard. */
  private playBufs(run: number, bufs: AudioBuffer[], gaps: number[], urls: string[], trims: number[], bleeps: Array<Span[] | undefined>, onStart?: () => void, onEnd?: () => void): void {
    const c = this.ctx!;
    if (run !== this.voiceRun) return;
    if (!this.voiceGain) { this.voiceGain = c.createGain(); this.voiceGain.connect(this.voiceBus); }
    try { this.voiceEl?.pause(); } catch { /* idle */ }
    this.stopBufVoice();
    let at = Math.max(c.currentTime + 0.02, this.fadeUntil + 0.01); const t0 = at;
    this.voiceFull(t0);
    bufs.forEach((b, i) => {
      const src = c.createBufferSource(); src.buffer = b;
      if (trims[i] !== 1) { const tg = c.createGain(); tg.gain.value = trims[i]!; src.connect(tg).connect(this.voiceGain!); } else src.connect(this.voiceGain!);
      src.start(at);
      // the clip's bleeps where it plays, each tone at the level of the word it covers
      const spans = bleeps[i] ?? [];
      if (spans.length) this.bleepAt(onClock(spans, at), spans.map(sp => toneLevel(b.getChannelData(0), b.sampleRate, sp)), trims[i]);
      this.voiceNodes.push(src); at += b.duration + Math.max(0, gaps[i] ?? 0);
    });
    this.bufVoiceEnd = at;
    this.voiceCh.started(t0, String(urls[0]).slice(-40));
    const last = this.voiceNodes.at(-1); if (last) last.onended = () => { if (run === this.voiceRun) { this.voiceCh.ended(c.currentTime); onEnd?.(); } };
    this.onVoiceStart?.(urls[0]!); onStart?.();
  }
  voice(file: string, { rate = 1, dur = 3, gain = 1, onStart, onEnd }: { rate?: number; dur?: number; /** The line's own level (a gain). */ gain?: number; onStart?: () => void; onEnd?: () => void } = {}): void {
    this.voiceParts([{ audio: file, dur, gap: 0 }], { rate, dur, gain, onStart, onEnd });
  }
  /**
   * A line, whole or in parts (split delivery): each clip, then its silence, then the next, on the one voice
   * channel (claimed for the whole line). A new line or stopVoice() ends it.
   */
  voiceParts(parts: Array<{ audio: string; dur: number; gap: number; /** Spans of this clip to bleep (bleep.ts). */ bleep?: Span[] }>, { rate = 1, dur = 3, gain = 1, onStart, onEnd }: { rate?: number; dur?: number; /** The line's own level (a gain: phrase-levels.json, via its gainDb), on each clip's trim: a bleep's tone follows it. */ gain?: number; onStart?: () => void; /** The whole line has played (not when cut). */ onEnd?: () => void } = {}): void {
    // the voice needs only the audio context, not every effect and bed loaded (a slow connection takes seconds for those)
    if (!this.ctx || !parts.length) { onStart?.(); return; }
    const run = ++this.voiceRun;
    this.voiceCh.claim(this.ctx.currentTime, dur, rate);
    this.voicePending = audioUrl(parts[0]!.audio);
    const urls = parts.map(p => audioUrl(p.audio) || '');
    if (rate === 1) {
      void Promise.all(parts.map(p => this.bufFor(p.audio))).then((bufs) => {
        if (run !== this.voiceRun) return;
        if (bufs.every((b): b is AudioBuffer => !!b)) return this.playBufs(run, bufs, parts.map(p => p.gap), urls, parts.map(p => trimGain(p.audio) * gain), parts.map(p => p.bleep), onStart, onEnd);
        this.elementParts(run, parts, { rate, gain, onStart, onEnd }); // a clip that won't decode: the element plays it
      });
      return;
    }
    this.elementParts(run, parts, { rate, gain, onStart, onEnd });
  }
  /** The <audio> element's way (a changed speech rate keeps its pitch there). */
  private elementParts(run: number, parts: Array<{ audio: string; dur: number; gap: number; bleep?: Span[] }>, { rate, gain, onStart, onEnd }: { rate: number; gain: number; onStart?: () => void; onEnd?: () => void }): void {
    const el = this.voiceEl;
    if (!el || !this.ctx) { onStart?.(); return; }
    this.stopBufVoice();
    this.voiceFull(this.ctx.currentTime);
    const playPart = (i: number) => {
      if (run !== this.voiceRun) return;
      if (i >= parts.length) { onEnd?.(); return; }
      const p = parts[i]!, url = audioUrl(p.audio);
      if (!url) return;
      this.voicePending = url;
      el.src = url; el.playbackRate = rate; el.defaultPlaybackRate = rate;
      if (this.voiceTrim) this.voiceTrim.gain.value = trimGain(p.audio) * gain;
      if (i === 0) this.whenPlaying(el, onStart);
      // this clip's bleeps from the moment it is heard, at its speed (the element gives no samples: a spoken word's level)
      const spans = p.bleep ?? [];
      if (spans.length) this.whenPlaying(el, () => { if (this.ctx && run === this.voiceRun) this.bleepAt(onClock(spans, this.ctx.currentTime, rate), [], trimGain(p.audio) * gain); });
      el.play().catch(() => {});
      const next = () => { el.removeEventListener('ended', next); if (run === this.voiceRun) setTimeout(() => playPart(i + 1), Math.max(0, p.gap) * 1000); };
      el.addEventListener('ended', next);
    };
    playPart(0);
  }
  private voiceRun = 0;
  /**
   * Hold every sound where it is (a hidden tab during a replay), or let it go on from there (hidden.ts SoundHold).
   */
  hold(on: boolean): void { this.held.set(this, on); }
  private held = new SoundHold();
  /** Stop the voice; with a fade (seconds) it dips out instead of cutting (a preview stopped by hand). */
  stopVoice(fade = 0): void {
    this.voiceRun++;
    this.stopBleeps();
    const c = this.ctx, g = this.voiceGain?.gain;
    if (c) this.voiceCh.ended(c.currentTime + Math.max(0, fade)); // a stopped line is over: the channel and the dip let go
    if (fade > 0 && c && g) {
      const t = c.currentTime, nodes = this.voiceNodes, el = this.voiceEl;
      g.cancelScheduledValues(t); g.setValueAtTime(g.value, t); g.linearRampToValueAtTime(0, t + fade);
      this.fadeUntil = t + fade;
      for (const n of nodes) { try { n.stop(t + fade + 0.01); } catch { /* ended */ } }
      this.voiceNodes = []; this.bufVoiceEnd = Math.min(this.bufVoiceEnd, t + fade);
      setTimeout(() => { try { el?.pause(); } catch { /* idle */ } }, fade * 1000 + 20);
      return; // the next line sets the gain back to full as it starts (voiceFull)
    }
    this.stopBufVoice(); try { this.voiceEl?.pause(); } catch { /* not started */ }
  }
}
