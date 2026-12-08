// The laptop's lock screen and screen saver. In the menu the laptop is locked: the
// viewer's own time in large type, the date and the scene's wallpaper, quiet so it never competes with
// the menu. After a while it drifts into a screen saver of our own: pixel stars drifting slowly, faint
// lines between near neighbours, and a small clock that moves now and then (no burn-in). Starting an
// episode unlocks it (four password dots, then the lock slides up off the desktop); leaving locks it again.
// Timing runs on real seconds (performance.now), apart from the episode's own clock.

type G = CanvasRenderingContext2D;
export interface LockLook { bg0: string; bg1: string; hill?: string; text: string; dim: string; accent: string }

export const UNLOCK_S = 0.9;     // dots 0–0.45 s, then the slide
export const LOCK_S = 0.45;
export const SAVER_AFTER_S = 45; // locked this long → the screen saver
const SAVER_FADE_S = 1.2;

export type LockMode = 'open' | 'locked';
const smooth = (x: number) => { x = Math.max(0, Math.min(1, x)); return x * x * (3 - 2 * x); };

/** The lock's state machine; `view(now)` says how much of the screen the lock covers and what it shows. */
export class LaptopLock {
  mode: LockMode = 'open';
  private at = -1e9;           // when the mode last changed (seconds)
  private anim: 'unlock' | 'lock' | null = null;
  private saverFrom = Infinity; // when the screen saver starts (seconds), or never
  private out: { at: number; from: number } | null = null; // the saver fading out (someone is back)
  /** Lock now: animated (the lock slides down over the desktop) or at once. */
  lock(now: number, { animate = true, saver = false } = {}): void {
    if (this.mode === 'locked' && !this.anim) return;
    this.mode = 'locked'; this.at = now; this.anim = animate ? 'lock' : null; this.out = null;
    this.saverFrom = saver ? now : now + SAVER_AFTER_S;
  }
  /** Unlock: four dots, then the lock slides up; returns the seconds until the desktop is open. */
  unlock(now: number): number {
    if (this.mode === 'open') return 0;
    this.mode = 'open'; this.at = now; this.anim = 'unlock'; this.saverFrom = Infinity; this.out = null;
    return UNLOCK_S;
  }
  /** Back from the screen saver to the lock screen (someone is there). */
  nudge(now: number): void {
    if (this.mode !== 'locked') return;
    const showing = this.view(now).saver;
    if (showing > 0 && !this.out) this.out = { at: now, from: showing };
    this.saverFrom = Math.max(this.saverFrom, now + SAVER_AFTER_S);
  }
  /** cover: 0 open … 1 covered (the lock layer's slide); dots: 0–4 typed; saver: 0–1 its fade in. */
  view(now: number): { cover: number; dots: number; saver: number } {
    const e = now - this.at;
    if (this.mode === 'open') {
      if (this.anim !== 'unlock' || e >= UNLOCK_S) { this.anim = null; return { cover: 0, dots: 0, saver: 0 }; }
      if (e < 0.45) return { cover: 1, dots: Math.min(4, Math.floor(e / 0.09)), saver: 0 };
      return { cover: 1 - smooth((e - 0.45) / (UNLOCK_S - 0.45)), dots: 4, saver: 0 };
    }
    const cover = this.anim === 'lock' && e < LOCK_S ? smooth(e / LOCK_S) : 1;
    if (cover >= 1) this.anim = null;
    let saver = smooth((now - this.saverFrom) / SAVER_FADE_S);
    if (this.out) { const f = this.out.from * (1 - smooth((now - this.out.at) / 0.6)); if (f <= 0) this.out = null; else saver = Math.max(saver, f); }
    return { cover, dots: 0, saver };
  }
}

const WEEKDAY = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const MONTH = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
export const hhmm = (d: Date): string => `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
export const dateLine = (d: Date): string => `${WEEKDAY[d.getDay()]}, ${d.getDate()} ${MONTH[d.getMonth()]}`;

function wallpaper(g: G, W: number, H: number, c: LockLook): void {
  const gr = g.createLinearGradient(0, 0, 0, H); gr.addColorStop(0, c.bg1); gr.addColorStop(1, c.bg0);
  g.fillStyle = gr; g.fillRect(0, 0, W, H);
  const sx = W / 480, sy = H / 300;
  g.fillStyle = c.hill || '#232a40'; g.beginPath(); g.moveTo(0, 250 * sy); g.lineTo(140 * sx, 170 * sy); g.lineTo(230 * sx, 230 * sy); g.lineTo(330 * sx, 150 * sy); g.lineTo(W, 240 * sy); g.lineTo(W, H); g.lineTo(0, H); g.fill();
  g.fillStyle = 'rgba(0, 0, 0, .28)'; g.fillRect(0, 0, W, H); // quieter than the desktop
}

/** The lock screen: the time, the date, a padlock and the password field (dots while unlocking). */
export function drawLockScreen(g: G, W: number, H: number, c: LockLook, ui: string, now: Date, dots: number): void {
  wallpaper(g, W, H, c);
  const cx = W / 2, big = Math.round(H * 0.24);
  g.textAlign = 'center'; g.textBaseline = 'alphabetic';
  g.globalAlpha = 0.88; g.fillStyle = c.text; g.font = `300 ${big}px ${ui}`;
  g.fillText(hhmm(now), cx, H * 0.42);
  g.globalAlpha = 0.7; g.fillStyle = c.text; g.font = `${Math.round(H * 0.05)}px ${ui}`;
  g.fillText(dateLine(now), cx, H * 0.42 + H * 0.085);
  // the padlock
  const py = H * 0.68, s = H * 0.03;
  g.globalAlpha = 0.6; g.strokeStyle = c.text; g.lineWidth = Math.max(1, s * 0.35);
  g.beginPath(); g.arc(cx, py - s * 0.6, s * 0.75, Math.PI, 0); g.stroke();
  g.fillStyle = c.text; g.fillRect(cx - s * 1.1, py - s * 0.6, s * 2.2, s * 1.7);
  // the password field: empty while locked, four dots while unlocking
  const fw = W * 0.26, fh = H * 0.07, fy = py + s * 2.2;
  g.globalAlpha = 0.35; g.fillStyle = c.text;
  g.beginPath(); g.roundRect(cx - fw / 2, fy, fw, fh, fh / 2); g.fill();
  g.globalAlpha = 0.95; g.fillStyle = c.bg0;
  for (let i = 0; i < dots; i++) { g.beginPath(); g.arc(cx - fw * 0.24 + i * fw * 0.16, fy + fh / 2, fh * 0.16, 0, Math.PI * 2); g.fill(); }
  g.globalAlpha = 1; g.textAlign = 'left';
}

/** The screen saver: slow pixel stars with faint lines between near neighbours, and a small clock that hops. */
export function drawSaver(g: G, W: number, H: number, c: LockLook, ui: string, now: Date, t: number, alpha: number): void {
  if (alpha <= 0) return;
  g.globalAlpha = alpha; g.fillStyle = '#05060a'; g.fillRect(0, 0, W, H);
  const N = 36, pts: Array<[number, number]> = [];
  for (let i = 0; i < N; i++) {
    // each star drifts on its own slow heading, wrapping round the screen
    const a = (i * 2.39996) % (Math.PI * 2), v = 3 + (i % 5);
    const x = ((i * 97.3 + Math.cos(a) * v * t) % W + W) % W, y = ((i * 53.1 + Math.sin(a) * v * t) % H + H) % H;
    pts.push([x, y]);
  }
  g.lineWidth = 1;
  for (let i = 0; i < N; i++) for (let j = i + 1; j < N; j++) {
    const dx = pts[i]![0] - pts[j]![0], dy = pts[i]![1] - pts[j]![1], d = Math.hypot(dx, dy);
    if (d < 60) { g.globalAlpha = alpha * 0.35 * (1 - d / 60); g.strokeStyle = c.accent; g.beginPath(); g.moveTo(pts[i]![0], pts[i]![1]); g.lineTo(pts[j]![0], pts[j]![1]); g.stroke(); }
  }
  for (let i = 0; i < N; i++) {
    const tw = 0.5 + 0.5 * Math.sin(t * 0.7 + i); // a slow shimmer (no blinking)
    g.globalAlpha = alpha * (0.45 + 0.4 * tw); g.fillStyle = i % 7 === 0 ? c.accent : c.text;
    const s = i % 7 === 0 ? 3 : 2; g.fillRect(Math.round(pts[i]![0]), Math.round(pts[i]![1]), s, s);
  }
  // the small clock moves to a new spot every 20 s, fading across
  const slot = Math.floor(t / 20), f = Math.min(1, (t % 20) / 1.5, (20 - (t % 20)) / 1.5);
  const sx = 0.15 + ((slot * 0.37) % 0.7), sy = 0.2 + ((slot * 0.53) % 0.6);
  g.globalAlpha = alpha * 0.55 * f; g.fillStyle = c.text; g.font = `${Math.round(H * 0.07)}px ${ui}`; g.textAlign = 'center';
  g.fillText(hhmm(now), W * sx, H * sy);
  g.globalAlpha = 1; g.textAlign = 'left';
}
