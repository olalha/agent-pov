// The dev's eyes: a seated head that turns toward things. No hands, no body.
//
// The eye sits on a neck pivot and ROTATES (yaw/pitch) toward a look point; its position moves
// only by leaning (lean 0 = the scene's `locked` pos, 1 = its `back` pos) and a small torso shift.
// Every axis is a spring-damper with a little overshoot; a fast eye layer leads the head, so a
// glance starts quick and settles soft. Breathing, sway and micro-saccades run on top, also
// while the player is paused. Where to look is decided elsewhere (attention.ts).
import * as THREE from 'three';
import { mulberry32 } from './rng.ts';
import type { Anchors } from './scenes/types.ts';

const D2R = Math.PI / 180;
const EYE = new THREE.Vector3(0, 0.07, -0.09); // eye relative to the neck pivot, head facing -z
const MAX_SHIFT = 0.2;   // torso shift toward an anchor's own pos, metres
const MAX_REACH = 0.4;   // …when the dev leans over on purpose to see a gag (set opts.reach)
const EYE_LEAD = 3 * D2R; // how far the eye leads the head on a turn (more reads as a jump cut on a phone)
// turn speeds, deg/s and deg/s² (set opts.vmax/amax): ≥ 0.5 s for a 90° turn, longer for bigger ones
const TURN = { vmax: 150, amax: 600 };
// the screen's place in the phone frame when leaned in: its bottom edge this far above the frame's
// bottom (less palm rest, more room above), and never closer than TOP_MIN to the top
const PHONE_SCREEN_BOTTOM = 0.13, PHONE_SCREEN_TOP_MIN = 0.12;
// leaned in, the laptop is home but the room stays in frame: on phones the scenes' locked fov
// puts the screen at ~96 % of the width, so widen it a touch (→ ~90 %, a sliver of room each side).
// On desktop 8 % wider, so it isn't claustrophobic (night shift at 1280×860: the screen 69.5 → 64 % of
// the frame's width), tilted up DESK_TILT degrees so the new room goes above the laptop, not to the
// palm rest (the screen's bottom edge stays ~19 % above the frame's bottom).
const FOCUS_MARGIN = [1.08, 1.05];
const DESK_TILT = 1;
const clamp = (x: number, a: number, b: number) => Math.max(a, Math.min(b, x));
const wrapPi = (a: number) => Math.atan2(Math.sin(a), Math.cos(a));
const smooth = (x: number) => { x = clamp(x, 0, 1); return x * x * (3 - 2 * x); };
const bump = (u: number, a: number, b: number) => smooth((u - a) / Math.max(1e-3, (b - a) / 2)) * smooth((b - u) / Math.max(1e-3, (b - a) / 2)); // 0→1→0 over [a,b]

// x'' = w²(to − x) − 2ζw x' (ζ < 1: a little overshoot, then settle)
// vmax/amax cap speed and acceleration: a big turn eases in, cruises, then settles (no whips)
class Spring {
  x: number; v = 0; to: number; w: number; z: number; vmax = Infinity; amax = Infinity;
  constructor(x = 0, w = 4, z = 0.78) { this.x = x; this.to = x; this.w = w; this.z = z; }
  reset(x: number) { this.x = this.to = x; this.v = 0; }
  step(dt: number) {
    const { w, z } = this;
    const a = clamp(w * w * (this.to - this.x) - 2 * z * w * this.v, -this.amax, this.amax);
    this.v = clamp(this.v + a * dt, -this.vmax, this.vmax); this.x += this.v * dt;
  }
}

// head pose → the eye's offset from the neck (YXZ: yaw about y, then pitch about x)
const _e = new THREE.Euler(0, 0, 0, 'YXZ');
function eyeOffset(yaw: number, pitch: number, out: THREE.Vector3) { _e.set(pitch, -yaw, 0); return out.copy(EYE).applyEuler(_e); }
function anglesTo(from: THREE.Vector3, to: THREE.Vector3): [number, number] { const d = to.clone().sub(from); return [Math.atan2(d.x, -d.z), Math.atan2(d.y, Math.hypot(d.x, d.z))]; }

interface Offsets { lean: number; pitch: number; roll: number; yaw: number }
interface Gesture { dur: number; f: (u: number) => Offsets; blinks: Array<[number, number]> }
export type GestureName = 'stretch' | 'rubEyes' | 'neck' | 'flinch' | 'relief';
// gestures: offsets added to the spring targets over time (u = 0..1 of the gesture)
const GESTURES: Record<GestureName, Gesture> = {
  // lean right back, look up, roll the neck one way then the other, a long blink at the top
  stretch: { dur: 3.4, f: (u) => ({ lean: 0.22 * bump(u, 0, 1), pitch: 24 * bump(u, 0.05, 0.9), roll: 7 * bump(u, 0.15, 0.5) - 6 * bump(u, 0.45, 0.85), yaw: 4 * bump(u, 0.2, 0.8) }), blinks: [[0.42, 0.75]] },
  // head down, eyes shut twice (rubbing them), a slow wobble
  rubEyes: { dur: 2.8, f: (u) => ({ lean: -0.04 * bump(u, 0, 1), pitch: -13 * bump(u, 0, 0.95), roll: 2.5 * Math.sin(u * 9) * bump(u, 0.15, 0.85), yaw: 0 }), blinks: [[0.18, 0.7], [0.5, 0.8]] },
  // a neck roll: tilt, turn a little, tilt the other way
  neck: { dur: 2.6, f: (u) => ({ lean: 0.05 * bump(u, 0, 1), pitch: -4 * bump(u, 0, 1), roll: 9 * bump(u, 0, 0.5) - 9 * bump(u, 0.45, 1), yaw: 6 * bump(u, 0, 0.5) - 6 * bump(u, 0.45, 1) }), blinks: [] },
  // a failure lands: a small recoil, then lean in
  flinch: { dur: 1.2, f: (u) => ({ lean: 0.06 * bump(u, 0, 0.35) - 0.05 * bump(u, 0.3, 1), pitch: 1.8 * bump(u, 0, 0.4), roll: 0, yaw: 0 }), blinks: [] },
  // relief: settle back an inch, tip the head
  relief: { dur: 1.8, f: (u) => ({ lean: 0.1 * bump(u, 0, 1), pitch: 1.5 * bump(u, 0.1, 0.9), roll: -3 * bump(u, 0.1, 0.9), yaw: 0 }), blinks: [] },
};

/**
 * A scripted camera move (dozing, the menu's establishing shot, the tilt down to the laptop on Start: home/paths.ts).
 * pose(t) writes where the eye is, what it looks at and the horizontal fov at t seconds into the path.
 * While a path plays it owns the camera: the springs (and attention) keep running underneath, so when it
 * ends it hands back to them over blendOut seconds. A path with an `end` anchor jumps the springs there
 * when it starts, so a path whose last pose is that anchor lands seamlessly in the seat.
 */
export interface CameraPath { duration: number; pose(t: number, out: { pos: THREE.Vector3; look: THREE.Vector3; hfov: [number, number] }): void; end?: string; blendIn?: number; blendOut?: number }
export interface PathKey { t: number; pos: [number, number, number]; look: [number, number, number]; hfov: [number, number] }
/**
 * A camera move through keyframes as ONE continuous motion: a single ease over the whole path (it starts
 * and stops once), and a smooth curve through the keys whose speed carries through every key (cubic
 * Hermite, tangents scaled by time), so it never pauses at a key on the way.
 */
export function keyframePath(keys: PathKey[], opts: { end?: string; blendIn?: number; blendOut?: number } = {}): CameraPath {
  const ks = [...keys].sort((a, b) => a.t - b.t);
  const T = ks[ks.length - 1]?.t ?? 0, t0 = ks[0]?.t ?? 0;
  // the velocity at each key (per second of path time): the slope across its neighbours
  const slope = (get: (k: PathKey) => number[], i: number): number[] => {
    const p = ks[Math.max(0, i - 1)]!, n = ks[Math.min(ks.length - 1, i + 1)]!, dt = n.t - p.t;
    return get(p).map((v, j) => dt > 0 ? (get(n)[j]! - v) / dt : 0);
  };
  const hermite = (get: (k: PathKey) => number[], i: number, u: number): number[] => {
    const a = ks[i]!, b = ks[Math.min(i + 1, ks.length - 1)]!, h = b.t - a.t;
    const ma = slope(get, i), mb = slope(get, Math.min(i + 1, ks.length - 1));
    const u2 = u * u, u3 = u2 * u, h00 = 2 * u3 - 3 * u2 + 1, h10 = u3 - 2 * u2 + u, h01 = -2 * u3 + 3 * u2, h11 = u3 - u2;
    return get(a).map((v, j) => h00 * v + h10 * h * ma[j]! + h01 * get(b)[j]! + h11 * h * mb[j]!);
  };
  return {
    duration: T, ...opts,
    pose(t, out) {
      const s = T > t0 ? t0 + smooth(Math.min(1, Math.max(0, (t - t0) / (T - t0)))) * (T - t0) : T;
      let i = 0; while (i < ks.length - 2 && s > ks[i + 1]!.t) i++;
      const a = ks[i]!, b = ks[Math.min(i + 1, ks.length - 1)]!, u = b.t > a.t ? (s - a.t) / (b.t - a.t) : 1;
      { const p = hermite(k => k.pos, i, u), l = hermite(k => k.look, i, u); out.pos.set(p[0]!, p[1]!, p[2]!); out.look.set(l[0]!, l[1]!, l[2]!); }
      const f = hermite(k => k.hfov, i, u); out.hfov = [f[0]!, f[1]!];
    },
  };
}

/** An anchor as the head sees it: its look point, the lean its pos implies, a torso shift, its fov. */
export interface HeadAnchor { name: string; look: THREE.Vector3; lean: number; shift: THREE.Vector3; reach: THREE.Vector3; hfov: number }
interface Geo { L0: THREE.Vector3; d: THREE.Vector3; dd: number; i: number; lookL: THREE.Vector3; lookB: THREE.Vector3; fovL: number; fovB: number; anchors: Map<string, HeadAnchor> }
/**
 * set() options. speed (~1.6 slow … 9 snap; w = speed × 2.4), or w (head ω, rad/s), lean (override), leanW,
 * fovK (0 keep the lean's fov … 1 the anchor's), shiftK (torso shift share), drift (0..1), z (damping),
 * vmax/amax (deg/s, deg/s²), reach, by ('attn' = the attention module; anything else counts as outside).
 */
export interface LookOpts { speed?: number; w?: number; lean?: number; leanW?: number; fovK?: number; shiftK?: number; drift?: number; z?: number; vmax?: number; amax?: number; reach?: boolean; by?: string; /** Degrees right and up of the anchor (a look just beside the screen, or past a thing). */ off?: [number, number] }

export class CameraRig {
  camera: THREE.PerspectiveCamera;
  shots: Anchors;
  alias: Record<string, string>;
  target = 'back'; portrait = false;
  /** The attention state (attention.ts), mirrored for traces. */
  state: string | null = null;
  t = 0; blink = 0; nextBlink = 3; blinkLen = 0.12; blinkT = -1;
  // a deliberate long blink (a gesture) still shows with Settings 'blinking' off (stage.ts)
  blinkDeliberate = false; deliberateBlink = 0;
  shake = 0; tired = 0;
  calm = 1;            // micro-motion scale: ~0.35 locked in, 1 idling (set by the attention module)
  micro = 1;           // the Settings 'camera' level scales all of it
  external: { shot: string; t: number } | null = null; // a set() from outside the attention module (a scene's gag)
  geoCache: { p?: Geo; l?: Geo } = {};
  yaw = new Spring(0, 4); pitch = new Spring(0, 4);
  eyeY = new Spring(0, 16, 0.9); eyeP = new Spring(0, 16, 0.9);
  lean = new Spring(1, 2.2, 0.82); fov = new Spring(60, 2.4, 1);
  roll = new Spring(0, 3, 0.8);
  sx = new Spring(0, 2.2, 0.85); sy = new Spring(0, 2.2, 0.85); sz = new Spring(0, 2.2, 0.85);
  read = { u: 0, v: 0 };   // eye's reading point on the screen, -0.5..0.5 (locked only)
  sacc = { y: 0, p: 0, next: 0.5 };
  drift = 0;               // wander drift around the look point (0..1)
  gest: { name: string; g: Gesture; t0: number; fired: number } | null = null;
  goal = { shot: 'back', leanTo: 1, fovK: 1, shiftK: 1, w: 4, wp: 4, reach: false, offR: 0, offU: 0 };
  rnd = mulberry32(7);
  screen: { bottom: THREE.Vector3; top: THREE.Vector3; left: THREE.Vector3; right: THREE.Vector3 } | null = null;
  aspect = 0;
  /** The scripted move playing now (playPath), with where the camera was when it started. */
  path: { p: CameraPath; t0: number; from: { pos: THREE.Vector3; quat: THREE.Quaternion; fov: number }; resolve: () => void } | null = null;
  private _v = new THREE.Vector3(); private _n = new THREE.Vector3();

  constructor(camera: THREE.PerspectiveCamera, shots: Anchors, alias: Record<string, string> = {}) {
    this.camera = camera; this.shots = shots; this.alias = alias;
    this.jump('back', false);
  }

  /** A new scene's anchors (a scene swap): the head lands on the same anchor name in the new room. */
  setShots(shots: Anchors, alias: Record<string, string> = {}): void {
    this.shots = shots; this.alias = alias; this.geoCache = {}; this.screen = null;
    this.jump(this.target, this.portrait);
  }
  /** Play a scripted move; resolves when it has handed back to the springs. */
  playPath(p: CameraPath): Promise<void> {
    this.path?.resolve();
    const from = { pos: this.camera.position.clone(), quat: this.camera.quaternion.clone(), fov: this.camera.fov };
    if (p.end) this.jump(p.end);
    return new Promise((resolve) => { this.path = { p, t0: this.t, from, resolve }; });
  }
  stopPath(): void { const p = this.path; this.path = null; p?.resolve(); }
  private _pp = { pos: new THREE.Vector3(), look: new THREE.Vector3(), hfov: [60, 60] as [number, number] };
  private _pc = new THREE.PerspectiveCamera();
  // the path's pose over the springs' pose: blended in from where the camera was, out to the springs
  private applyPath(aspect: number): void {
    const P = this.path!, t = this.t - P.t0, p = P.p, inK = smooth(t / Math.max(1e-3, p.blendIn ?? 0.8));
    const outK = Number.isFinite(p.duration) ? smooth((p.duration + (p.blendOut ?? 0.8) - t) / Math.max(1e-3, p.blendOut ?? 0.8)) : 1;
    if (outK <= 0) { this.stopPath(); return; }
    p.pose(Math.min(t, p.duration), this._pp);
    const c = this._pc; c.position.copy(this._pp.pos); c.lookAt(this._pp.look);
    const hf = this._pp.hfov[aspect < 1 ? 1 : 0], vf = THREE.MathUtils.radToDeg(2 * Math.atan(Math.tan(THREE.MathUtils.degToRad(hf) / 2) / aspect));
    // blend in: from the captured pose to the path; blend out: from the path to the springs (this.camera now)
    const base = inK < 1 ? P.from : { pos: this.camera.position.clone(), quat: this.camera.quaternion.clone(), fov: this.camera.fov };
    const k = inK < 1 ? inK : outK;
    this.camera.position.copy(base.pos).lerp(c.position, k);
    this.camera.quaternion.copy(base.quat).slerp(c.quaternion, k);
    this.camera.fov = base.fov + (vf - base.fov) * k; this.camera.updateProjectionMatrix();
  }

  // the laptop screen's mesh (stage.ts): on phones the leaned-in look is reframed from it
  setScreen(mesh: THREE.Mesh | null): void {
    if (!mesh?.geometry) return;
    mesh.updateWorldMatrix(true, false); mesh.geometry.computeBoundingBox();
    const b = mesh.geometry.boundingBox!, cx = (b.min.x + b.max.x) / 2, cy = (b.min.y + b.max.y) / 2, w = (v: THREE.Vector3) => v.applyMatrix4(mesh.matrixWorld);
    this.screen = { bottom: w(new THREE.Vector3(cx, b.min.y, 0)), top: w(new THREE.Vector3(cx, b.max.y, 0)), left: w(new THREE.Vector3(b.min.x, cy, 0)), right: w(new THREE.Vector3(b.max.x, cy, 0)) };
    this.geoCache = {};
  }
  // phone, leaned in: raise the look point until the screen's bottom edge sits PHONE_SCREEN_BOTTOM above
  // the frame's bottom (less palm rest, more room above), keeping the top edge in frame
  phoneLook(eye: THREE.Vector3, look: THREE.Vector3, hfov: number): THREE.Vector3 {
    const S = this.screen; if (!S) return look;
    const aspect = this.aspect && this.aspect < 1 ? this.aspect : 5 / 6;
    const cam = new THREE.PerspectiveCamera(2 * Math.atan(Math.tan(hfov * D2R / 2) / aspect) / D2R, aspect, 0.01, 10);
    cam.position.copy(eye);
    const ndc = (y: number, p: THREE.Vector3) => { cam.lookAt(look.x, y, look.z); cam.updateMatrixWorld(); return p.clone().project(cam).y; };
    let lo = look.y - 0.3, hi = look.y + 0.5;
    for (let k = 0; k < 30; k++) { const mid = (lo + hi) / 2; if (ndc(mid, S.bottom) > -1 + 2 * PHONE_SCREEN_BOTTOM) lo = mid; else hi = mid; }
    let y = (lo + hi) / 2;
    // the top edge must stay in frame: back off if it would be clipped
    if (ndc(y, S.top) > 1 - 2 * PHONE_SCREEN_TOP_MIN) {
      lo = look.y - 0.3; hi = y;
      for (let k = 0; k < 30; k++) { const mid = (lo + hi) / 2; if (ndc(mid, S.top) > 1 - 2 * PHONE_SCREEN_TOP_MIN) hi = mid; else lo = mid; }
      y = (lo + hi) / 2;
    }
    return new THREE.Vector3(look.x, y, look.z);
  }

  // ---- geometry: the seated pivot and lean line come from the scene's locked/back anchors ----
  geo(): Geo {
    const key = this.portrait ? 'p' : 'l';
    const cached = this.geoCache[key]; if (cached) return cached;
    const S = this.shots, P = this.portrait, i = P ? 1 : 0;
    const L0 = new THREE.Vector3(...(P && S.locked.posP || S.locked.pos)), B0 = new THREE.Vector3(...(P && S.back.posP || S.back.pos));
    const d = B0.clone().sub(L0);
    const fovL = S.locked.hfov[i]! * FOCUS_MARGIN[i]!;
    let lookL = new THREE.Vector3(...(P && S.locked.lookP || S.locked.look));
    if (P) lookL = this.phoneLook(L0, lookL, fovL);
    else lookL.y += Math.hypot(lookL.x - L0.x, lookL.z - L0.z) * Math.tan(DESK_TILT * D2R);
    const g: Geo = { L0, d, dd: Math.max(1e-6, d.lengthSq()), i,
      lookL, lookB: new THREE.Vector3(...(P && S.back.lookP || S.back.look)),
      fovL, fovB: S.back.hfov[i]!, anchors: new Map() };
    return (this.geoCache[key] = g);
  }
  anchor(name: string): HeadAnchor {
    const g = this.geo(); name = this.resolve(name);
    const known = g.anchors.get(name); if (known) return known;
    const s = this.shots[name]!, P = this.portrait;
    const pos = new THREE.Vector3(...(P && s.posP || s.pos));
    const lean = name === 'locked' ? 0 : name === 'back' ? 1 : clamp(pos.clone().sub(g.L0).dot(g.d) / g.dd, -0.2, 1.05);
    const shift = name === 'locked' || name === 'back' ? new THREE.Vector3() : pos.clone().sub(g.L0.clone().addScaledVector(g.d, lean));
    const reach = shift.clone(); if (reach.length() > MAX_REACH) reach.setLength(MAX_REACH);
    if (shift.length() > MAX_SHIFT) shift.setLength(MAX_SHIFT);
    const look = name === 'locked' ? g.lookL.clone() : new THREE.Vector3(...(P && s.lookP || s.look));
    const a: HeadAnchor = { name, look, lean, shift, reach, hfov: name === 'locked' ? g.fovL : s.hfov[g.i]! };
    g.anchors.set(name, a);
    return a;
  }
  // the neck pivot for a lean: where the eye rests at that lean, minus the eye's offset when it
  // looks the way the scene framed it (so lean 0 on `locked` and lean 1 on `back` match them exactly)
  neck(lean: number, out: THREE.Vector3): THREE.Vector3 {
    const g = this.geo(), k = clamp(lean, 0, 1);
    const rest = g.L0.clone().addScaledVector(g.d, lean);
    const [y, p] = anglesTo(rest, g.lookL.clone().lerp(g.lookB, k));
    return out.copy(rest).sub(eyeOffset(y, p, this._v));
  }
  // yaw/pitch that put the look point in the middle of the view from this lean + shift
  aim(look: THREE.Vector3, lean: number, shift: THREE.Vector3): [number, number] {
    const n = this.neck(lean, this._n.clone()).add(shift);
    let [y, p] = anglesTo(n.clone().add(EYE), look);
    for (let k = 0; k < 2; k++) [y, p] = anglesTo(n.clone().add(eyeOffset(y, p, this._v)), look);
    return [y, p];
  }

  // ---- public API (player, attention, scenes, capture) ----
  // unknown shot names fall back: a scene without a 'poster' looks at its 'shelf', etc.
  resolve(shot: string): string { if (this.shots[shot]) return shot; const alias = this.alias[shot]; return alias && this.shots[alias] ? alias : 'back'; }
  set(shot: string, opts: LookOpts = {}): void {
    shot = this.resolve(shot);
    if (!this.shots[shot]) return;
    if (opts.by !== 'attn') this.external = { shot, t: this.t };
    const a = this.anchor(shot), r = this.rnd;
    const w = opts.w ?? clamp((opts.speed ?? 1.6) * 2.4, 1.5, 14);
    const G = this.goal;
    G.shot = shot; G.leanTo = opts.lean ?? a.lean; G.fovK = opts.fovK ?? 1; G.shiftK = opts.shiftK ?? 1; G.reach = !!opts.reach;
    G.offR = (opts.off?.[0] ?? 0) * D2R; G.offU = (opts.off?.[1] ?? 0) * D2R;
    // a head never turns along a ruler: pitch runs at a slightly different rate from yaw
    G.w = w * (0.92 + r() * 0.16); G.wp = w * (0.8 + r() * 0.3);
    this.lean.w = opts.leanW ?? Math.min(w * 0.6, 3.2); this.lean.z = 0.82;
    for (const s of [this.sx, this.sy, this.sz]) s.w = Math.min(w * 0.55, 3);
    this.fov.w = Math.min(w * 0.6, 2.8);
    this.yaw.w = G.w; this.pitch.w = G.wp; this.yaw.z = opts.z ?? 0.74; this.pitch.z = opts.z ?? 0.78;
    // speed caps: opts.vmax (deg/s) / amax (deg/s²); lean, torso and fov follow at matching rates
    const vmax = (opts.vmax ?? TURN.vmax) * D2R, amax = (opts.amax ?? TURN.amax) * D2R;
    this.yaw.vmax = vmax; this.yaw.amax = amax; this.pitch.vmax = vmax * 0.8; this.pitch.amax = amax * 0.8;
    // leaning back takes ~0.7–1 s at the least (lean units: 0 = leaned in, 1 = back)
    this.lean.vmax = 1.3 * vmax / (TURN.vmax * D2R); this.lean.amax = 3.2 * amax / (TURN.amax * D2R);
    for (const s of [this.sx, this.sy, this.sz]) { s.vmax = 0.35; s.amax = 1.2; }
    this.fov.vmax = 25; this.fov.amax = 60;
    this.drift = opts.drift ?? (shot === 'locked' ? 0 : 0.6);
    this.target = shot;
  }
  snap(shot: string, opts: LookOpts = {}): void { this.set(shot, { ...opts, speed: 9 }); }
  // instant: every axis at rest on the anchor (seek, stills, the first frame)
  jump(shot: string, portrait: boolean = this.portrait, opts: LookOpts = {}): void {
    shot = this.resolve(shot); this.portrait = portrait;
    this.set(shot, { by: 'attn', drift: 0, ...opts });
    const a = this.anchor(shot), G = this.goal;
    const shift = (G.reach ? a.reach : a.shift).clone().multiplyScalar(G.shiftK);
    this.lean.reset(G.leanTo); this.sx.reset(shift.x); this.sy.reset(shift.y); this.sz.reset(shift.z);
    const [y, p] = this.aim(a.look, G.leanTo, shift);
    this.yaw.reset(y + G.offR); this.pitch.reset(p + G.offU); this.eyeY.reset(0); this.eyeP.reset(0); this.roll.reset(0);
    this.fov.reset(this.fovFor(a, G));
    this.gest = null; this.read.u = this.read.v = 0; this.sacc.y = this.sacc.p = 0;
  }
  // eyes on the screen: where on it (-0.5..0.5, x right, y up); the eye moves, the head barely
  readAt(u: number, v: number): void { this.read.u = clamp(u, -0.5, 0.5); this.read.v = clamp(v, -0.5, 0.5); }
  gesture(name: string): number { const g = GESTURES[name as GestureName]; if (!g || this.held) return 0; this.gest = { name, g, t0: this.t, fired: 0 }; return g.dur; }
  // a capture holding one shot (set/snap/jump replaced by no-ops) gets no gestures either
  get held(): boolean { return this.set !== CameraRig.prototype.set; }
  get gesturing(): boolean { return !!this.gest; }
  longBlink(len = 0.6): void { this.blinkT = 0; this.blinkLen = len; this.blinkDeliberate = true; }
  // degrees between where the head points now and an anchor
  dirTo(shot: string): [number, number] {
    const a = this.anchor(shot), [y, p] = this.aim(a.look, this.lean.x, new THREE.Vector3(this.sx.x, this.sy.x, this.sz.x));
    return [wrapPi(y - this.yaw.x) / D2R, (p - this.pitch.x) / D2R];
  }
  angleTo(shot: string): number {
    const a = this.anchor(shot), [y, p] = this.aim(a.look, this.lean.x, new THREE.Vector3(this.sx.x, this.sy.x, this.sz.x));
    return Math.hypot(wrapPi(y - this.yaw.x), p - this.pitch.x) / D2R;
  }

  fovFor(a: HeadAnchor, G: { leanTo: number; fovK: number }): number {
    const g = this.geo(), base = g.fovL + (g.fovB - g.fovL) * clamp(G.leanTo, 0, 1);
    return base + (a.hfov - base) * G.fovK;
  }

  update(dt: number, aspect: number): number {
    this.t += dt;
    const portrait = aspect < 1;
    // a new phone aspect moves the reframed screen: recompute (rare: a resize)
    if (portrait && Math.abs(aspect - (this.aspect || 0)) > 0.02) { this.aspect = aspect; delete this.geoCache.p; if (this.portrait) { this.jump(this.target, true, { lean: this.goal.leanTo, fovK: this.goal.fovK, shiftK: this.goal.shiftK }); } }
    this.aspect = aspect;
    if (portrait !== this.portrait) this.jump(this.target, portrait, { lean: this.goal.leanTo, fovK: this.goal.fovK, shiftK: this.goal.shiftK });
    const G = this.goal, a = this.anchor(G.shot), t = this.t, r = this.rnd;
    // gesture offsets on the targets
    let gl = 0, gy = 0, gp = 0, gr = 0;
    if (this.gest) {
      const { g } = this.gest, u = (t - this.gest.t0) / g.dur;
      if (u >= 1) this.gest = null;
      else {
        const o = g.f(u); gl = o.lean; gy = o.yaw * D2R; gp = o.pitch * D2R; gr = o.roll * D2R;
        const b = g.blinks[this.gest.fired]; if (b && u >= b[0]) { this.longBlink(b[1]); this.gest.fired++; }
      }
    }
    this.lean.to = G.leanTo + gl;
    const sh = G.reach ? a.reach : a.shift; this.sx.to = sh.x * G.shiftK; this.sy.to = sh.y * G.shiftK; this.sz.to = sh.z * G.shiftK;
    this.fov.to = this.fovFor(a, G);
    // wander drift: the look point strolls a few centimetres (scaled by distance) around the anchor
    const look = a.look.clone();
    if (this.drift > 0) {
      const dist = look.distanceTo(this.camera.position) || 1, k = this.drift * 0.035 * dist;
      look.x += k * (Math.sin(t * 0.21 + 1.3) + 0.5 * Math.sin(t * 0.53)); look.y += k * 0.6 * (Math.sin(t * 0.17 + 0.4) + 0.5 * Math.sin(t * 0.41 + 2));
    }
    const shift = new THREE.Vector3(this.sx.x, this.sy.x, this.sz.x);
    let [ty, tp] = this.aim(look, this.lean.x, shift);
    ty = this.yaw.x + wrapPi(ty + G.offR - this.yaw.x) + gy; tp += gp + G.offU;
    this.yaw.to = ty; this.pitch.to = tp; this.roll.to = gr;
    // the eye leads the head (and half-cancels its overshoot); saccades and reading on top
    this.sacc.next -= dt;
    if (this.sacc.next <= 0) {
      // on the screen the view stays steady (text to read, pixel art that mustn't crawl)
      const amp = (G.shot === 'locked' ? 0.08 : 0.6) * D2R * this.micro;
      this.sacc.y = (r() - 0.5) * 2 * amp; this.sacc.p = (r() - 0.5) * 1.4 * amp; this.sacc.next = 0.35 + r() * 1.3;
    }
    const readK = G.shot === 'locked' ? 1 : 0;
    this.eyeY.to = clamp((ty - this.yaw.x) * 0.6, -EYE_LEAD, EYE_LEAD) + this.sacc.y + readK * this.read.u * 0.6 * D2R;
    this.eyeP.to = clamp((tp - this.pitch.x) * 0.6, -EYE_LEAD, EYE_LEAD) + this.sacc.p + readK * this.read.v * 0.4 * D2R;
    // integrate (fixed small substeps: stable for any frame time)
    const n = Math.max(1, Math.ceil(dt / (1 / 120))), h = dt / n;
    for (let k = 0; k < n; k++) for (const s of [this.yaw, this.pitch, this.eyeY, this.eyeP, this.lean, this.fov, this.roll, this.sx, this.sy, this.sz]) s.step(h);
    // ---- pose ----
    const calm = this.calm * this.micro;
    const breath = Math.sin(t * (2 * Math.PI / 4.4));
    const sway = (f: number, ph: number) => Math.sin(t * f + ph) + 0.6 * Math.sin(t * f * 2.31 + ph * 1.7) + 0.35 * Math.sin(t * f * 4.07 + ph * 0.3);
    const yaw = this.yaw.x + this.eyeY.x + calm * 0.35 * D2R * sway(0.23, 0.4);
    const pitch = this.pitch.x + this.eyeP.x + calm * 0.25 * D2R * sway(0.19, 2.1) + breath * 0.12 * D2R * (0.5 + calm * 0.5);
    // the head tilts a touch into a turn
    const roll = this.roll.x - clamp(this.yaw.v, -3, 3) * 0.015 + calm * 0.3 * D2R * sway(0.13, 1.1);
    const eye = this.neck(this.lean.x, new THREE.Vector3()).add(shift).add(eyeOffset(this.yaw.x, this.pitch.x, this._v));
    eye.y += breath * (0.0018 + 0.0022 * calm); eye.x += calm * 0.0025 * sway(0.11, 0.9);
    let sy = 0, sp = 0;
    if (this.shake > 0) { this.shake = Math.max(0, this.shake - dt); sy = (r() - 0.5) * 0.012 * this.shake; sp = (r() - 0.5) * 0.012 * this.shake; }
    this.camera.position.copy(eye);
    this.camera.rotation.set(pitch + sp, -(yaw + sy), roll, 'YXZ');
    const vfov = 2 * Math.atan(Math.tan(THREE.MathUtils.degToRad(this.fov.x) / 2) / aspect);
    this.camera.fov = THREE.MathUtils.radToDeg(vfov); this.camera.aspect = aspect; this.camera.updateProjectionMatrix();
    if (this.path) this.applyPath(aspect);
    // blinks: rare, a long one when tired
    this.nextBlink -= dt;
    if (this.nextBlink <= 0) { if (this.blinkT < 0) { this.blinkT = 0; this.blinkLen = this.tired > 0.6 && r() < 0.3 ? 0.5 : 0.13; this.blinkDeliberate = false; } this.nextBlink = 3 + r() * 6; }
    if (this.blinkT >= 0) { this.blinkT += dt; const q = this.blinkT / this.blinkLen; this.blink = q < 0.5 ? q * 2 : Math.max(0, 2 - q * 2); if (q >= 1) { this.blinkT = -1; this.blink = 0; } }
    this.deliberateBlink = this.blinkDeliberate ? this.blink : 0;
    return this.blink;
  }
}
