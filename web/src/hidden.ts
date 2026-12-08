// A hidden tab (another tab in front, the window minimised, the phone locked) holds the demo or a replay where it
// is: its sound (the line being spoken, the room, the music), its frames and with them its clock, the voice
// clips it fetches ahead and the screen's timers all wait, and come back exactly there when the tab shows again.
// (A browser stops drawing a hidden tab by itself, but its sound would go on and its clock would jump on return.)
// Zen plays on like a radio: its sound (the room's ambience, the music) goes on, while its picture and clock wait, so
// back in front nothing races ahead (no game played unseen, no room events fired in a burst).
// A live follow has its own rule (live.ts: the server hears "hidden" and stops after a minute). The menu keeps its
// sound in the background. Pure: tested in web/tests/hidden.test.ts.

/** What is open: a replay (the demo, a saved view), a live follow, Zen, or nothing (the menu). */
export type Showing = 'replay' | 'live' | 'zen' | null;
/** What a hidden tab holds: everything (a replay), the picture and its clock only (Zen: the sound goes on), or nothing. */
export type Hold = 'all' | 'picture';
export const holdFor = (s: Showing): Hold | null => (s === 'replay' ? 'all' : s === 'zen' ? 'picture' : null);

export class HiddenHold {
  /** What is held now (the tab went hidden during a replay or Zen), or null. */
  held: Hold | null = null;
  private showing: () => Showing; private hold: (what: Hold, on: boolean) => void;
  constructor(showing: () => Showing, hold: (what: Hold, on: boolean) => void) { this.showing = showing; this.hold = hold; }
  /** The tab's visibility changed. */
  change(hidden: boolean): void {
    if (hidden) { const what = this.held ? null : holdFor(this.showing()); if (what) { this.held = what; this.hold(what, true); } }
    else if (this.held) { const what = this.held; this.held = null; this.hold(what, false); }
  }
}

/** What a held sound needs from the audio engine (audio.ts): the mix's clock, the voice element, the music. */
export interface Sounding {
  ctx: { suspend(): Promise<void>; resume(): Promise<void> } | null;
  voiceEl: { paused: boolean; ended: boolean; pause(): void; play(): Promise<void> } | null;
  music: { on: boolean; paused: boolean; now(): unknown; pause(): void; resume(): void };
}
/**
 * Every sound held where it is, then let go from there: the mix's clock stops (the line being spoken, the room,
 * the effects all wait mid-sound), the voice element and the music pause. Only what was playing is restarted
 * (a viewer's own music pause stays).
 */
export class SoundHold {
  private on = false; private voice = false; private music = false;
  set(a: Sounding, on: boolean): void {
    if (!a.ctx || on === this.on) return;
    this.on = on;
    if (on) {
      void a.ctx.suspend().catch(() => {});
      const el = a.voiceEl; this.voice = !!el && !el.paused && !el.ended; if (this.voice) el!.pause();
      this.music = a.music.on && !a.music.paused && !!a.music.now(); if (this.music) a.music.pause();
    } else {
      void a.ctx.resume().catch(() => {});
      if (this.voice) a.voiceEl?.play().catch(() => {});
      if (this.music) a.music.resume();
      this.voice = this.music = false;
    }
  }
}
