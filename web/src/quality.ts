// Quality: which level a stage renders at, the auto governor, the ?debug=1 overlay and the toast.
//
// Levels: 'high' is each skin's full look; 'low' is the skin's own cheaper variant (contract in
// scenes/types.ts: setQuality). A page's *choice* is 'auto' | 'low' | 'high': ?quality= wins, then
// the Settings panel's choice (settings.ts, key `quality`), else auto. Auto starts high (low on a phone that says it is small: Save-Data
// or ≤ 4 GB of device memory), samples frame times after a 3 s warm-up and drops to low once if
// the smoothed rate stays under 28 fps for 3 s. It never climbs back by itself.
//
// ?debug=1 shows fps, frame time, level, render resolution, draw calls and triangles over the
// stage; ?debug=1&debugSlow=<ms> adds a busy-wait to every frame (to test the governor). The debug addresses are listed
// in docs/develop.md.
import * as THREE from 'three';
import { setting, setSetting } from './settings.ts';
import type { QualityChoice } from './settings.ts';
import type { QualityLevel } from './scenes/types.ts';
import type { Stage } from './stage.ts';

export const CHOICES: QualityChoice[] = ['auto', 'low', 'high'];
const isChoice = (v: unknown): v is QualityChoice => CHOICES.includes(v as QualityChoice);
const TOAST = 'Switched to low quality for smoother playback';

export function readChoice(params = new URLSearchParams(location.search)): QualityChoice {
  const p = params.get('quality');
  if (isChoice(p)) return p;
  const s = setting('quality');
  return isChoice(s) ? s : 'auto';
}

// remember the choice; a ?quality= in the address follows it (so a reload or a skin switch keeps it)
export function saveChoice(choice: QualityChoice): void {
  setSetting('quality', choice);
  const u = new URL(location.href);
  if (u.searchParams.has('quality')) { u.searchParams.set('quality', choice); history.replaceState(history.state, '', u); }
}

export function isPhone(): boolean {
  const s = Math.min(screen.width || 0, screen.height || 0);
  return s > 0 && s < 600;
}

export function autoStartLevel(): QualityLevel {
  if (!isPhone()) return 'high';
  const n = navigator as Navigator & { connection?: { saveData?: boolean }; deviceMemory?: number };
  if (n.connection?.saveData) return 'low';
  if (n.deviceMemory && n.deviceMemory <= 4) return 'low';   // Chrome/Android only; iPhones start high
  return 'high';
}

export const levelFor = (choice: string): QualityLevel => (choice === 'low' || choice === 'high' ? choice : autoStartLevel());

// Auto governor: feed it the start time of every frame; it calls onDrop once when the smoothed
// frame rate has stayed under minFps for holdMs (after warmupMs). Pure timing, no DOM: testable.
export class Governor {
  warmupMs: number; holdMs: number; minFps: number; tauMs: number; onDrop: (() => void) | undefined;
  last: number | null = null; start: number | null = null; avg: number | null = null; slowSince: number | null = null; done = false;
  constructor({ warmupMs = 3000, holdMs = 3000, minFps = 28, tauMs = 500, onDrop }: { warmupMs?: number; holdMs?: number; minFps?: number; tauMs?: number; onDrop?: () => void } = {}) {
    this.warmupMs = warmupMs; this.holdMs = holdMs; this.minFps = minFps; this.tauMs = tauMs; this.onDrop = onDrop;
  }
  get fps() { return this.avg ? 1000 / this.avg : 0; }
  /** rest: a frame drawn under the stage's rest cap (rest.ts REST_FPS): slow on purpose, so not counted. */
  sample(now: number, rest = false): void {
    if (this.done) return;
    if (this.last == null) { this.last = this.start = now; return; }
    if (rest) { this.last = now; this.slowSince = null; return; }
    const dt = now - this.last; this.last = now;
    // a hidden tab or a long hitch is not a slow device: forget the streak
    if (dt > 1000) { this.slowSince = null; return; }
    this.avg = this.avg == null ? dt : this.avg + (dt - this.avg) * (1 - Math.exp(-dt / this.tauMs));
    if (now - this.start! < this.warmupMs) return;
    if (this.fps < this.minFps) {
      if (this.slowSince == null) this.slowSince = now;
      if (now - this.slowSince >= this.holdMs) { this.done = true; this.onDrop?.(); }
    } else this.slowSince = null;
  }
}

// Wire a stage to a page: the chosen level, the governor (auto only), the debug overlay.
// Returns { choice, level, setChoice(choice), dropped() }.
export interface QualityControl { readonly choice: QualityChoice; readonly level: QualityLevel; setChoice(c: string): void; dropped(): boolean }
export function attachQuality(stage: Stage, { choice = 'auto' as QualityChoice, debug = false, slowMs = 0, toastHost = stage.host, overlayHost = stage.host, onLevel = null as ((level: QualityLevel) => void) | null } = {}): QualityControl {
  let gov: Governor | null = null, dropAt: number | null = null;
  const ctl: QualityControl = {
    get choice() { return choice; },
    get level() { return stage.quality; },
    dropped: () => dropAt != null,
    setChoice(c) {
      choice = isChoice(c) ? c : 'auto';
      dropAt = null;
      stage.setQuality(levelFor(choice));
      arm(); onLevel?.(stage.quality);
    },
  };
  const dbg = debug ? new DebugOverlay(stage, overlayHost, () => (choice === 'auto' ? (dropAt != null ? `auto ↓ at ${dropAt.toFixed(1)} s` : 'auto') : 'fixed')) : null;
  const sampler = (now: number, cpuMs: number, rest: boolean) => {
    if (gov) gov.sample(now, rest);
    if (dbg) {
      dbg.sample(now, cpuMs);
      if (slowMs > 0) { const end = performance.now() + slowMs; while (performance.now() < end) { /* debugSlow: fake a slow device */ } }
    }
  };
  function arm() {
    gov = choice === 'auto' && stage.quality === 'high' ? new Governor({
      onDrop: () => {
        gov = null; dropAt = performance.now() / 1000;   // seconds since the page loaded
        if (stage.setQuality('low')) showToast(toastHost, TOAST);
        sync(); onLevel?.(stage.quality);
      },
    }) : null;
    sync();
  }
  // the sampler runs only while it has work: zero cost once auto has settled and debug is off
  function sync() {
    if (gov || dbg) stage.samplers.add(sampler); else stage.samplers.delete(sampler);
  }
  arm();
  return ctl;
}

// ---------------------------------------------------------------- the toast
export function showToast(host: HTMLElement | null, text: string, ms = 4500): void {
  if (!host) return;
  if (getComputedStyle(host).position === 'static') host.style.position = 'relative';
  let el = host.querySelector<HTMLElement & { _t?: ReturnType<typeof setTimeout> }>(':scope > .q-toast');
  if (!el) {
    el = document.createElement('div');
    el.className = 'q-toast'; el.setAttribute('role', 'status');
    el.style.cssText = 'position:absolute;left:50%;bottom:10px;transform:translateX(-50%);z-index:4;pointer-events:none;'
      + 'max-width:calc(100% - 20px);padding:4px 9px;border-radius:5px;background:rgba(7,6,11,.72);border:1px solid #2e2a3e;'
      + 'color:#bdb7c9;font:11px/1.35 ui-monospace,"SF Mono",Menlo,Consolas,monospace;width:max-content;white-space:normal;overflow-wrap:anywhere;text-align:center;' // a long note wraps, never cut off
      + 'opacity:0;transition:opacity .4s';
    host.appendChild(el);
  }
  el.textContent = text;
  const t = el;
  requestAnimationFrame(() => { t.style.opacity = '1'; });
  clearTimeout(t._t); t._t = setTimeout(() => { t.style.opacity = '0'; }, ms);
}
/** Take a toast away now (it belonged to what the viewer just left: Zen's hint must not linger over the menu). */
export function hideToast(host: HTMLElement | null): void {
  const el = host?.querySelector<HTMLElement & { _t?: ReturnType<typeof setTimeout> }>(':scope > .q-toast');
  if (el) { clearTimeout(el._t); el.style.opacity = '0'; }
}

// ---------------------------------------------------------------- the ?debug=1 overlay
class DebugOverlay {
  stage: Stage; mode: () => string; el: HTMLDivElement;
  last: number | null = null; avg: number | null = null; cpu = 0; next = 0; v = new THREE.Vector2();
  constructor(stage: Stage, host: HTMLElement, mode: () => string) {
    this.stage = stage; this.mode = mode;
    stage.renderer.info.autoReset = false;   // count every pass of a frame, not just the last one
    if (getComputedStyle(host).position === 'static') host.style.position = 'relative';
    this.el = document.createElement('div');
    this.el.style.cssText = 'position:absolute;left:6px;top:60px;z-index:5;pointer-events:none;white-space:pre;'
      + 'padding:4px 7px;border-radius:4px;background:rgba(0,0,0,.6);color:#cfe9c8;font:11px/1.4 ui-monospace,"SF Mono",Menlo,Consolas,monospace';
    host.appendChild(this.el);
  }
  sample(now: number, cpuMs: number): void {
    const r = this.stage.renderer, info = r.info.render;
    const calls = info.calls, tris = info.triangles;
    r.info.reset();
    if (this.last != null) {
      const dt = now - this.last;
      if (dt < 1000) { this.avg = this.avg == null ? dt : this.avg + (dt - this.avg) * 0.08; }
    }
    this.last = now;
    this.cpu += (cpuMs - this.cpu) * 0.08;
    if (now < this.next) return;
    this.next = now + 250;
    const s = this.stage, pipe = s.pipe;
    const rs = pipe.renderSize?.();
    const buf = r.getDrawingBufferSize(this.v);
    const k = (n: number) => (n >= 1e6 ? `${(n / 1e6).toFixed(2)}M` : n >= 1e3 ? `${(n / 1e3).toFixed(1)}k` : `${n}`);
    this.el.textContent = [
      `${this.avg ? (1000 / this.avg).toFixed(1) : '–'} fps  ${this.avg ? this.avg.toFixed(1) : '–'} ms  cpu ${this.cpu.toFixed(1)}`,
      `quality ${s.quality} (${this.mode()})`,
      `render ${rs ? `${rs[0]}×${rs[1]}` : '?'}  out ${buf.x}×${buf.y} @${r.getPixelRatio()}`,
      `calls ${calls}  tris ${k(tris)}`,
      `skin ${s.skin.id || '?'}`,
    ].join('\n');
  }
}
