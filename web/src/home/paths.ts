// The home screen's scripted camera moves, built from a scene's own anchors (so every scene gets them):
//   doze      slumped at the desk, breathing slowly (the first screen)
//   menu      the establishing shot: framed clear of the menu, a slow sway and rare small glances near the desk.
//             A scene may name it (`menu`); else its `back` view.
//   tiltDown  from wherever the head is to the laptop (`locked`), on Start
// doze and menu never end (duration Infinity); a new playPath takes over from wherever they are.
import * as THREE from 'three';
import { keyframePath } from '../camera.ts';
import type { CameraPath } from '../camera.ts';
import type { Anchor, Anchors, Vec3 } from '../scenes/types.ts';

const smooth = (x: number) => { x = Math.max(0, Math.min(1, x)); return x * x * (3 - 2 * x); };
const posOf = (a: Anchor, portrait: boolean): Vec3 => (portrait && a.posP) || a.pos;
const lookOf = (a: Anchor, portrait: boolean): Vec3 => (portrait && a.lookP) || a.look;

/** Slumped over the desk: the head low and forward, looking down past the laptop, a slow breath. */
export function dozePath(shots: Anchors, portrait: boolean): CameraPath {
  const seat = new THREE.Vector3(...posOf(shots.back, portrait)).lerp(new THREE.Vector3(...posOf(shots.locked, portrait)), 0.45);
  seat.y -= 0.1;
  // eyes on the near edge of the laptop and the desk in its glow (the lit part of the room at night)
  const desk = shots.desk ?? shots.locked;
  const look = new THREE.Vector3(...lookOf(shots.locked, portrait)).lerp(new THREE.Vector3(...lookOf(desk, portrait)), 0.4); look.y -= 0.06;
  const hf = shots.back.hfov;
  return {
    // the first screen: no blend (the camera may not have drawn a frame yet, so there is nothing to blend from)
    duration: Infinity, blendIn: 0.01,
    pose(t, out) {
      const breath = Math.sin(t * 0.9) * 0.006, sway = Math.sin(t * 0.23) * 0.03;
      out.pos.copy(seat); out.pos.y += breath;
      out.look.copy(look); out.look.x += sway; out.look.y += breath * 2;
      out.hfov = [hf[0], hf[1]];
    },
  };
}

/** From the camera's pose now down to the laptop; lands in the seat (`locked`), then the springs take over. */
export function tiltDownPath(camera: THREE.PerspectiveCamera, aspect: number, shots: Anchors, portrait: boolean, seconds = 1.8): CameraPath {
  const pos = camera.position.clone();
  const look = pos.clone().add(new THREE.Vector3(0, 0, -1).applyQuaternion(camera.quaternion));
  const hf = THREE.MathUtils.radToDeg(2 * Math.atan(Math.tan(THREE.MathUtils.degToRad(camera.fov) / 2) * aspect));
  const L = shots.locked, mid = pos.clone().lerp(new THREE.Vector3(...posOf(L, portrait)), 0.35);
  const midLook = look.clone().lerp(new THREE.Vector3(...lookOf(L, portrait)), 0.6);
  return keyframePath([
    { t: 0, pos: pos.toArray() as Vec3, look: look.toArray() as Vec3, hfov: [hf, hf] },
    { t: seconds * 0.45, pos: mid.toArray() as Vec3, look: midLook.toArray() as Vec3, hfov: [(hf + L.hfov[0]) / 2, (hf + L.hfov[1]) / 2] },
    { t: seconds, pos: posOf(L, portrait), look: lookOf(L, portrait), hfov: L.hfov },
  ], { end: 'locked', blendIn: 0.05, blendOut: 0.5 });
}

/** What the menu's live shot listens to: `hold` 0…1 (the viewer is interacting: the drift settles). */
export interface MenuShotControl { hold: number; reduced: boolean }

/**
 * The menu's establishing shot, alive: framed so the laptop sits clear of the menu
 * panel (desktop: right of it; phones: above it), with a slow breathing sway and, now and then, a slight
 * look toward a nearby detail (the desk, the laptop's surroundings), then back. Small, slow and eased:
 * never the idle wander, never away from the desk. While the viewer interacts it settles (`ctl.hold`);
 * with reduced motion it holds still. A new window size (a resize, a rotation, the full screen on or off) reframes
 * it in place (`reframe`): the look glides to the new framing and a move under way (the tilt up from the laptop)
 * carries on, never started again.
 */
export interface MenuPath extends CameraPath { reframe(aspect: number, clear: MenuClear | null): void }
export function menuPath(shots: Anchors, portrait: boolean, aspect: number, ctl: MenuShotControl, blendIn = 2.2, clear: MenuClear | null = null): MenuPath {
  const a = shots.menu ?? shots.back;
  const pos = new THREE.Vector3(...posOf(a, portrait)), look0 = new THREE.Vector3(...lookOf(a, portrait));
  const hf = a.hfov[portrait ? 1 : 0] ?? a.hfov[0];
  const hero = new THREE.Vector3(...lookOf(shots.locked, portrait));
  // the framed look and the nearby details a glance may go to: the desk anchor, the laptop, a little left and right of the hero
  const framing = (aspect: number, clear: MenuClear | null) => {
    const look = frameHero(pos, look0, hero, hf, aspect, portrait, clear);
    const fwd = look.clone().sub(pos), dist = fwd.length(), right = new THREE.Vector3().crossVectors(fwd, new THREE.Vector3(0, 1, 0)).normalize();
    const near = [
      shots.desk ? new THREE.Vector3(...lookOf(shots.desk, portrait)) : null,
      hero.clone(),
      look.clone().addScaledVector(right, -dist * 0.06),
      look.clone().addScaledVector(right, dist * 0.06).add(new THREE.Vector3(0, -dist * 0.03, 0)),
    ].filter((p): p is THREE.Vector3 => !!p)
      // only a slight turn: a third of the way toward each detail, at most ~3.4° off the framed look
      .map(p => { const d = p.clone().sub(pos).normalize().multiplyScalar(dist).add(pos); const g = look.clone().lerp(d, 0.35); const off = g.clone().sub(pos).angleTo(fwd); return off > 0.06 ? look.clone().lerp(g, 0.06 / off) : g; });
    return { look, near };
  };
  let frame = framing(aspect, clear);
  // where the framing is now: a reframe glides there (about 0.8 s), no jump
  const look = frame.look.clone(), nearNow = frame.near.map(p => p.clone());
  let calm = ctl.reduced ? 1 : 0, last = 0;
  const target = new THREE.Vector3();
  return {
    duration: Infinity, blendIn,
    reframe(aspect, clear) { frame = framing(aspect, clear); },
    pose(t, out) {
      const dt = Math.min(0.1, Math.max(0, t - last)); last = t;
      const k = 1 - Math.exp(-dt * 4);
      look.lerp(frame.look, k); nearNow.forEach((p, i) => p.lerp(frame.near[i]!, k));
      calm += ((ctl.reduced ? 1 : ctl.hold) - calm) * Math.min(1, dt * 1.5); // settles in ~1 s, wakes as gently
      const amp = 1 - calm;
      // a glance every 11 s: 4 s to turn and hold, then back; the sequence never repeats a detail twice in a row
      // no glance while the camera is still arriving (the tilt up from the laptop is one move): the first
      // starts a few seconds after the blend in
      const tg = Math.max(0, t - blendIn - 3), n = Math.floor(tg / 11), local = tg > 0 ? tg - n * 11 : 8, pick = nearNow[(n * 3 + 1) % nearNow.length]!;
      const g = local < 2.5 ? smooth(local / 2.5) : local < 5 ? 1 : local < 7.5 ? 1 - smooth((local - 5) / 2.5) : 0;
      target.copy(look).lerp(pick, g * (n % 3 === 2 ? 0 : 1)); // every third beat just breathes
      const breath = Math.sin(t * 0.8) * 0.004, sway = Math.sin(t * 0.21) * 0.012 + Math.sin(t * 0.13 + 1) * 0.006;
      out.pos.copy(pos); out.pos.y += breath * amp;
      out.look.copy(look).lerp(target, amp); out.look.x += sway * amp; out.look.y += breath * 1.5 * amp;
      out.hfov = [a.hfov[0], a.hfov[1]];
    },
  };
}

/** Desktop: the menu column as the page draws it, and the laptop. `edge` is the stage's NDC x the laptop must stay
 *  right of (the column's visible edge, its dither or rule included, plus a margin); the rest are the laptop
 *  screen's edges (world). */
export interface MenuClear { edge: number; left: THREE.Vector3; right: THREE.Vector3; top: THREE.Vector3; bottom: THREE.Vector3 }
/** How far the lid reaches past the screen on each side, as a share of the screen's width. The base is a slab
 *  in front of the lid, about as deep as the lid is tall: its front corners are where the laptop ends below. */
const BEZEL = 0.12;
/** The band (NDC y) the laptop stays within: under the top bar's chips, above the frame's dark foot. */
const LOW = -0.82, HIGH = 0.7;

/**
 * Desktop, with the column measured: turn the look so the whole laptop shows. Sideways (at most 18°): its left
 * edge right of the column, its centre then mid-way across the free room. Up and down (at most 12°): its top
 * under the top bar, its base above the frame's foot. Each only when needed: a shot that frames the laptop
 * whole and clear stays as its author made it.
 */
function frameLaptop(pos: THREE.Vector3, look: THREE.Vector3, hero: THREE.Vector3, hfovDeg: number, aspect: number, c: MenuClear): THREE.Vector3 {
  const D = THREE.MathUtils.degToRad, cam = new THREE.PerspectiveCamera(1, aspect, 0.01, 100);
  const Th = Math.tan(D(hfovDeg) / 2), Tv = Th / aspect;
  cam.fov = THREE.MathUtils.radToDeg(2 * Math.atan(Tv)); cam.updateProjectionMatrix();
  const out = look.clone(), up = new THREE.Vector3(0, 1, 0);
  // the laptop in the world: the lid's outer edges (the screen widened by its bezel) and the base's front corners
  const mid = c.left.clone().add(c.right).multiplyScalar(0.5), half = c.right.clone().sub(mid).multiplyScalar(1 + BEZEL), tall = c.top.distanceTo(c.bottom);
  const toward = new THREE.Vector3().crossVectors(c.right.clone().sub(c.left), c.top.clone().sub(c.bottom)).setY(0).normalize();
  if (toward.dot(pos.clone().sub(mid)) < 0) toward.negate(); // the base is on the viewer's side of the lid
  const front = c.bottom.clone().addScaledVector(toward, tall);
  const lidL = mid.clone().sub(half), lidR = mid.clone().add(half), baseL = front.clone().sub(half), baseR = front.clone().add(half);
  const measure = () => {
    cam.position.copy(pos); cam.lookAt(out); cam.updateMatrixWorld();
    const P = (v: THREE.Vector3) => v.clone().project(cam), pts = [lidL, lidR, baseL, baseR, front].map(P), t = P(c.top), h = P(hero);
    return { x: h.x, left: Math.min(...pts.map(p => p.x)), top: Math.max(t.y, ...pts.map(p => p.y)), bottom: Math.min(...pts.map(p => p.y)), behind: h.z > 1 };
  };
  const m0 = measure();
  if (m0.behind) return out;
  const needX = m0.left < c.edge, wantX = (c.edge + 1) / 2;
  let needY = m0.bottom < LOW || m0.top > HIGH, yaw = 0, pitch = 0;
  for (let i = 0; i < 8 && (needX || needY); i++) {
    const m = measure(), cy = (m.top + m.bottom) / 2;
    needY ||= m.bottom < LOW - 0.005 || m.top > HIGH + 0.005; // the side turn can drop the laptop lower: then it comes up too
    // up and down: the laptop's box inside the band (centred in it when it is taller than the band)
    const dy = !needY ? 0 : m.top - m.bottom > HIGH - LOW ? (LOW + HIGH) / 2 - cy : m.bottom < LOW ? LOW - m.bottom : m.top > HIGH ? HIGH - m.top : 0;
    const dx = needX ? wantX - m.x : 0;
    if (Math.abs(dx) < 0.01 && Math.abs(dy) < 0.01) break;
    // NDC is tan(angle off the axis) / tan(half the view): turn by the difference of the two angles
    const sYaw = THREE.MathUtils.clamp(Math.atan(wantX * Th) - Math.atan(m.x * Th), -D(18) - yaw, D(18) - yaw);
    const sPitch = dy ? THREE.MathUtils.clamp(Math.atan((cy + dy) * Tv) - Math.atan(cy * Tv), -D(12) - pitch, D(12) - pitch) : 0;
    yaw += needX ? sYaw : 0; pitch += sPitch;
    const v = out.clone().sub(pos);
    if (needX) v.applyAxisAngle(up, sYaw);
    if (sPitch) v.applyAxisAngle(new THREE.Vector3().crossVectors(v, up).normalize(), -sPitch);
    out.copy(pos).add(v);
  }
  return out;
}

/**
 * Turn the look (yaw on desktop, pitch on phones, at most 18°) so the hero lands clear of the menu panel.
 * Desktop with the column measured (`clear`): frameLaptop. Without a measurement the panel is taken as the
 * left ~42 % (NDC x ≥ 0.15, aiming at 0.3). Phones: above the band (NDC y ≥ 0.4, aiming at 0.5; the stage's
 * view inset does the rest). A shot that already frames the laptop clear stays as its author made it.
 */
export function frameHero(pos: THREE.Vector3, look: THREE.Vector3, hero: THREE.Vector3, hfovDeg: number, aspect: number, portrait: boolean, clear: MenuClear | null = null): THREE.Vector3 {
  const cam = new THREE.PerspectiveCamera(1, aspect, 0.01, 100);
  cam.fov = THREE.MathUtils.radToDeg(2 * Math.atan(Math.tan(THREE.MathUtils.degToRad(hfovDeg) / 2) / aspect));
  if (!portrait && clear && clear.edge > -1 && clear.edge < 0.8) return frameLaptop(pos, look, hero, hfovDeg, aspect, clear);
  const want = portrait ? 0.5 : 0.3, enough = portrait ? 0.4 : 0.15, out = look.clone();
  let turned = 0;
  for (let i = 0; i < 5; i++) {
    cam.position.copy(pos); cam.lookAt(out); cam.updateMatrixWorld(); cam.updateProjectionMatrix();
    const p = hero.clone().project(cam), have = portrait ? p.y : p.x;
    if ((i === 0 ? have >= enough : Math.abs(want - have) < 0.02) || p.z > 1) break;
    // NDC is tan(angle off the axis) / tan(half the view): turn by the difference of the two angles
    const T = Math.tan((portrait ? THREE.MathUtils.degToRad(cam.fov) : THREE.MathUtils.degToRad(hfovDeg)) / 2);
    let step = Math.atan(have * T) - Math.atan(want * T);
    const max = THREE.MathUtils.degToRad(18);
    step = Math.max(-max - turned, Math.min(max - turned, step));
    turned += step;
    const v = out.clone().sub(pos);
    if (portrait) { const axis = new THREE.Vector3().crossVectors(v, new THREE.Vector3(0, 1, 0)).normalize(); v.applyAxisAngle(axis, step); }
    else v.applyAxisAngle(new THREE.Vector3(0, 1, 0), -step);
    out.copy(pos).add(v);
  }
  return out;
}
