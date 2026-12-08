// Background music: a shuffled playlist (music.json) streamed through two <audio> elements on the
// music bus, 4 s equal-power crossfades, and a dip while speech plays. Streamed, not decoded, so a
// three-minute track never sits in memory. The viewer turns it on or off, pauses it, skips a track and
// picks a mood (Auto: by the room and the time of day); the page shows what plays and its credit.
import data from './music.json';
import { audioUrl } from './assets.ts';

import { playlistFor as pick, type Track, type Mood } from './music-pick.ts';
export { MOODS, type Mood, type Track } from './music-pick.ts';
export const TRACKS: Track[] = (data as { tracks: Track[] }).tracks;

const XFADE = 4;                 // seconds of crossfade between tracks
const DUCK = 10 ** (-8 / 20);    // -8 dB while speech plays

const playlistFor = (mood: Mood, auto: string[]) => pick(mood, auto, TRACKS);

interface Slot { i: number; el: HTMLAudioElement; g: GainNode }

export class Music {
  private ctx: AudioContext | null = null;
  private slots: Slot[] = [];
  private duckG: GainNode | null = null;
  private cur: { track: Track; slot: Slot; leaving?: boolean } | null = null;
  private bag: Track[] = [];
  private errs = 0;
  on = false;            // the viewer wants music
  paused = false;
  mood: Mood = 'auto';
  auto: string[] = [];   // Auto's moods for the room and the hour (set by the page)
  private subs = new Set<() => void>();

  /** Inside the unlocking tap (iOS): the two elements, wired to the bus. The dip under speech is duck(), driven
   *  by the voice channel (audio.ts), whichever way the voice plays (decoded clips or the element). */
  prime(ctx: AudioContext, bus: GainNode): void {
    if (this.slots.length) return;
    this.ctx = ctx;
    this.duckG = ctx.createGain(); this.duckG.connect(bus);
    const silence = audioUrl('silence.mp3');
    for (let i = 0; i < 2; i++) {
      const el = new Audio(); el.preload = 'auto'; el.crossOrigin = 'anonymous';
      if (silence) { el.src = silence; el.play().catch(() => {}); el.pause(); }
      const g = ctx.createGain(); g.gain.value = 0;
      ctx.createMediaElementSource(el).connect(g).connect(this.duckG);
      const slot = { i, el, g };
      el.addEventListener('timeupdate', () => { const c = this.cur; if (c?.slot === slot && !c.leaving && !this.paused && el.duration - el.currentTime <= XFADE) this.next(); });
      el.addEventListener('ended', () => { if (this.cur?.slot === slot && !this.cur.leaving) this.next(); });
      el.addEventListener('playing', () => { if (this.cur?.slot === slot) this.errs = 0; });
      el.addEventListener('error', () => { if (this.cur?.slot === slot && !this.cur.leaving && el.src !== silence && ++this.errs <= 3) setTimeout(() => this.next(), 1000); });
      this.slots.push(slot);
    }
    if (this.on) this.next();
  }
  /** Dip the music while the dev speaks (on), back up after (off). */
  duck(on: boolean): void { if (this.duckG && this.ctx) this.duckG.gain.setTargetAtTime(on ? DUCK : 1, this.ctx.currentTime, on ? 0.05 : 0.2); }

  /** What plays now (null: nothing). */
  now(): Track | null { return this.on && this.cur ? this.cur.track : null; }
  onChange(fn: () => void): () => void { this.subs.add(fn); return () => this.subs.delete(fn); }
  private changed(): void { for (const f of this.subs) f(); }

  setOn(on: boolean): void {
    if (on === this.on) return;
    this.on = on; this.paused = false;
    if (on) { if (this.slots.length) this.next(); }
    else this.fadeOutAll();
    this.changed();
  }
  pause(): void { if (!this.cur || this.paused) return; this.paused = true; this.cur.slot.el.pause(); this.changed(); }
  resume(): void { if (!this.cur || !this.paused) return; this.paused = false; this.cur.slot.el.play().catch(() => {}); this.changed(); }
  setMood(mood: Mood): void {
    if (mood === this.mood) return;
    this.mood = mood; this.bag = []; this.changed();
    if (this.cur && !playlistFor(this.mood, this.auto).some(t => t.id === this.cur!.track.id)) this.next();
  }
  /** The room or the hour changed: Auto's moods (the track playing finishes unless it no longer fits). */
  setAuto(moods: string[]): void {
    if (moods.join() === this.auto.join()) return;
    this.auto = moods; if (this.mood === 'auto') this.bag = [];
  }

  /** Shuffle without repeats: a fresh pass when the bag runs out, never starting with the track just played. */
  private pick(): Track | null {
    if (!this.bag.length) {
      const bag = playlistFor(this.mood, this.auto).slice();
      for (let i = bag.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [bag[i], bag[j]] = [bag[j]!, bag[i]!]; }
      if (bag.length > 1 && bag[bag.length - 1]?.id === this.cur?.track.id) [bag[0], bag[bag.length - 1]] = [bag[bag.length - 1]!, bag[0]!];
      this.bag = bag;
    }
    return this.bag.pop() ?? null;
  }
  /** Crossfade to the next track (also the first one, from silence). */
  next(): void {
    if (!this.on || !this.ctx || !this.slots.length) return;
    const track = this.pick(), url = track ? audioUrl(track.file) : null; if (!track || !url) return;
    const prev = this.cur, slot = this.slots[prev ? 1 - prev.slot.i : 0]!, t = this.ctx.currentTime;
    if (prev) prev.leaving = true;
    this.cur = { track, slot }; this.paused = false;
    slot.el.src = url; slot.el.play().catch(() => {});
    this.fade(slot.g.gain, 1, t, prev ? XFADE : 2);
    if (prev) { this.fade(prev.slot.g.gain, 0, t, XFADE); setTimeout(() => { if (this.cur?.slot !== prev.slot) prev.slot.el.pause(); }, XFADE * 1000 + 200); }
    this.changed();
  }
  private fadeOutAll(): void {
    if (!this.ctx) return;
    const t = this.ctx.currentTime;
    for (const s of this.slots) { this.fade(s.g.gain, 0, t, 1.5); setTimeout(() => { if (!this.on) s.el.pause(); }, 1700); }
    this.cur = null; this.bag = [];
  }
  /** A fade from wherever it is now (safe to start in the middle of another): ~98 % there after `secs`. */
  private fade(p: AudioParam, to: 0 | 1, t: number, secs: number): void {
    p.cancelScheduledValues(t); p.setValueAtTime(p.value, t); p.setTargetAtTime(to, t, secs / 4);
  }
}
