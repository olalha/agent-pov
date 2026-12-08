// The co-working space: a converted warehouse. Units are metres; the dev sits at z ≈ 0.5
// facing -z, at the middle of a long shared table of scaffold boards. Ahead, the coffee bar
// under a pink neon HUSTLE, steel windows either side, the gong by the right window. Left:
// the plant wall, beanbags, the slogan whiteboard. Right: the phone booth and the entrance.
// Steel beams and Edison bulbs overhead. Biscuit the office dog sleeps under the next seat.
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { SCREEN_LAYER } from '../../pixel.ts';
import { FX_LAYER } from './riso.js';
import * as T from './tex.js';
import { shadowOn } from '../../shadow-light.ts';

// a build without a yield point (tools, tests)
const noYield = () => Promise.resolve();

export const TOP = 0.74;                              // table top (every skin: the locked shot depends on it)
export const X0 = -4.6, X1 = 4.6, Z0 = -6.4, Z1 = 2.4, H = 4.2;
export const OCCLUDER_LAYER = 8;                      // the laptop: the only thing that can cover its screen
const WIN = [[-4.2, -1.7], [1.7, 4.2]], WY0 = 0.95, WY1 = 3.65;
const BAR = { x0: -1.6, x1: 2.0, z0: Z0, z1: Z0 + 0.66, top: 1.05 };
const GONG = new THREE.Vector3(2.62, 1.32, -5.45);
const HOME_RY = 3.6;                                   // asleep on the bed, nose toward the table
const DOG_PATH = [new THREE.Vector3(1.85, 0.02, 0.22), new THREE.Vector3(0.78, 0.02, -1.8), new THREE.Vector3(2.02, 0.02, -4.95)];
const DOG_LEN = DOG_PATH[0].distanceTo(DOG_PATH[1]) + DOG_PATH[1].distanceTo(DOG_PATH[2]);
const BOOTH = { x0: 2.85, x1: 3.95, z0: -3.75, z1: -2.65, h: 2.25 };
const DOOR = { z0: -1.5, z1: -0.1, h: 2.5 };
const rnd = T.mulberry(4711);

// plain colours share one material each (so the static merge can batch them)
const LAM = new Map();
const lam = (color, extra = null) => {
  if (extra) return new THREE.MeshLambertMaterial({ color, ...extra });
  if (!LAM.has(color)) LAM.set(color, new THREE.MeshLambertMaterial({ color }));
  return LAM.get(color);
};
const basic = (color, extra = {}) => new THREE.MeshBasicMaterial({ color, ...extra });
const hdr = (r, g, b) => new THREE.Color().setRGB(r, g, b);
function mesh(geo, mat, parent, x = 0, y = 0, z = 0, { cast = true } = {}) {
  const m = new THREE.Mesh(geo, mat); m.position.set(x, y, z); m.castShadow = cast; m.receiveShadow = true; if (parent) parent.add(m); return m;
}
const box = (w, h, d, mat, x, y, z, parent, o) => mesh(new THREE.BoxGeometry(w, h, d), mat, parent, x, y, z, o);
const cyl = (rt, rb, h, mat, x, y, z, parent, seg = 14, o) => mesh(new THREE.CylinderGeometry(rt, rb, h, seg), mat, parent, x, y, z, o);
// a wall rectangle with UVs in metres (one tiling texture runs on across segments)
function wall(mat, s0, s1, y0, y1, place, parent, us = 1.8, vs = 1.6) {
  const w = s1 - s0, h = y1 - y0, g = new THREE.PlaneGeometry(w, h), uv = g.attributes.uv;
  for (let i = 0; i < uv.count; i++) uv.setXY(i, (s0 + uv.getX(i) * w) / us, (y0 + uv.getY(i) * h) / vs);
  const m = new THREE.Mesh(g, mat); m.receiveShadow = true; m.castShadow = true;
  place(m, (s0 + s1) / 2, (y0 + y1) / 2); parent.add(m); return m;
}
const onBack = (m, s, y) => { m.position.set(s, y, Z0); };
const onLeft = (m, s, y) => { m.position.set(X0, y, -s); m.rotation.y = Math.PI / 2; };     // s = -z
const onRight = (m, s, y) => { m.position.set(X1, y, s); m.rotation.y = -Math.PI / 2; };   // s = z
function fx(o) { o.layers.set(FX_LAYER); o.traverse?.(c => c.layers.set(FX_LAYER)); return o; }
function sprite(tex, w, h, parent, { opacity = 1, color = 0xffffff, add = false } = {}) {
  const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, color, transparent: true, opacity, depthWrite: false, blending: add ? THREE.AdditiveBlending : THREE.NormalBlending }));
  s.scale.set(w, h, 1); fx(s); parent.add(s); return s;
}

// merge static meshes into one per material (a few dozen draw calls instead of hundreds)
function mergeStatic(root, keep) {
  root.updateMatrixWorld(true);
  const buckets = new Map(), victims = [];
  const kept = (o) => { for (let p = o; p && p !== root; p = p.parent) if (keep.has(p)) return true; return false; };
  root.traverse((o) => {
    if (!o.isMesh || o.isInstancedMesh || kept(o) || o.layers.mask !== 1 || Array.isArray(o.material)) return;
    const g = o.geometry.index ? o.geometry.toNonIndexed() : o.geometry.clone();
    g.applyMatrix4(o.matrixWorld);
    for (const n of Object.keys(g.attributes)) if (!['position', 'normal', 'uv'].includes(n)) g.deleteAttribute(n);
    if (!g.attributes.uv) g.setAttribute('uv', new THREE.Float32BufferAttribute(new Float32Array(g.attributes.position.count * 2), 2));
    g.clearGroups();
    const k = o.material.uuid + '|' + o.castShadow;
    if (!buckets.has(k)) buckets.set(k, { mat: o.material, cast: o.castShadow, geos: [] });
    buckets.get(k).geos.push(g); victims.push(o);
  });
  for (const o of victims) o.parent.remove(o);
  for (const { mat, cast, geos } of buckets.values()) {
    const m = new THREE.Mesh(mergeGeometries(geos), mat); m.castShadow = cast; m.receiveShadow = true; root.add(m);
  }
}

// ---------------------------------------------------------------- people
// One flat figure system for everyone, Biscuit included (below): smooth lathed silhouettes with
// no joints showing. A neck carries the head (no gap), the torso tapers from round shoulders to
// the waist, arms hang from inside the shoulder, trousers, shoes. Faceless on purpose: people are
// seen at mid distance or from behind, never in close-up, and told apart by colour, hair and one
// accessory. Facing +z; the right side is local -x.
const SHAPES = new Map();
function shape(key, make) { if (!SHAPES.has(key)) SHAPES.set(key, make()); return SHAPES.get(key); }
const lathe = (pts, seg = 16) => new THREE.LatheGeometry(pts.map(([r, y]) => new THREE.Vector2(r, y)), seg);
const TORSO = [[0, 0], [0.118, 0], [0.128, 0.08], [0.142, 0.22], [0.157, 0.35], [0.163, 0.43], [0.15, 0.49], [0.112, 0.532], [0.055, 0.552], [0, 0.556]];
const PELVIS = [[0, -0.14], [0.09, -0.135], [0.132, -0.09], [0.138, -0.02], [0.125, 0.05], [0, 0.06]];
export function person({ shirt = 0xd9a12a, pants = 0x2b3550, skin = 0xe2a27c, hair = 0x2a1d18, vest = null, phones = false, hairStyle = 'short' } = {}) {
  const root = new THREE.Group();
  const M = { shirt: lam(shirt), pants: lam(pants), skin: lam(skin), hair: lam(hair), shoe: lam(0x22202a), vest: lam(vest ?? shirt) };
  const hips = new THREE.Group(); hips.position.y = 0.92; root.add(hips);
  mesh(shape('torso', () => lathe(TORSO)), M.vest, hips, 0, 0.02, 0).scale.set(1, 1, 0.64);
  mesh(shape('pelvis', () => lathe(PELVIS)), M.pants, hips).scale.set(1, 1, 0.74);
  const neck = new THREE.Group(); neck.position.y = 0.56; hips.add(neck);
  mesh(shape('neck', () => new THREE.CylinderGeometry(0.043, 0.052, 0.11, 10)), M.skin, neck, 0, 0.035, 0);
  const head = mesh(shape('head', () => new THREE.SphereGeometry(0.1, 16, 12)), M.skin, neck, 0, 0.15, 0.006); head.scale.set(0.92, 1.08, 0.98);
  // hair: a cap that covers more of the back than the front, then the style
  const capGeo = shape('cap', () => new THREE.SphereGeometry(0.106, 16, 10, 0, Math.PI * 2, 0, Math.PI * 0.6));
  const cap = mesh(capGeo, M.hair, neck, 0, 0.158, -0.004); cap.scale.set(0.95, 1.06, 1.0); cap.rotation.x = -0.42;
  if (hairStyle === 'bun') mesh(shape('bun', () => new THREE.SphereGeometry(0.048, 10, 8)), M.hair, neck, 0, 0.27, -0.06);
  if (hairStyle === 'long') { const l = mesh(shape('long', () => new THREE.CapsuleGeometry(0.085, 0.16, 4, 10)), M.hair, neck, 0, 0.09, -0.055); l.scale.set(1, 1, 0.5); }
  if (hairStyle === 'beanie') { cap.material = lam(0xe0306a); cap.scale.set(1.0, 1.2, 1.04); cap.rotation.x = -0.15; }
  if (phones) {
    mesh(shape('band', () => new THREE.TorusGeometry(0.113, 0.013, 6, 18, Math.PI)), lam(0x1d2a5a), neck, 0, 0.155, 0);
    for (const s of [-1, 1]) mesh(shape('cup', () => new THREE.CylinderGeometry(0.044, 0.044, 0.035, 12)), lam(0xff4f9a), neck, s * 0.1, 0.145, 0).rotation.z = Math.PI / 2;
  }
  const arms = {}, legs = {};
  for (const [side, s] of [['R', -1], ['L', 1]]) {
    // the arm's round top sits inside the shoulder, so it reads as one piece with the torso
    const sh = new THREE.Group(); sh.position.set(s * 0.176, 0.47, 0); hips.add(sh);
    mesh(shape('upper', () => new THREE.CapsuleGeometry(0.046, 0.2, 4, 10)), M.shirt, sh, 0, -0.12, 0);
    const el = new THREE.Group(); el.position.y = -0.265; sh.add(el);
    mesh(shape('fore', () => new THREE.CapsuleGeometry(0.041, 0.19, 4, 10)), M.shirt, el, 0, -0.115, 0);
    const hand = mesh(shape('hand', () => new THREE.SphereGeometry(0.044, 10, 8)), M.skin, el, 0, -0.25, 0);
    arms[side] = { sh, el, hand, s };
    const hp = new THREE.Group(); hp.position.set(s * 0.074, -0.03, 0); hips.add(hp);
    mesh(shape('thigh', () => new THREE.CapsuleGeometry(0.064, 0.3, 4, 10)), M.pants, hp, 0, -0.19, 0);
    const kn = new THREE.Group(); kn.position.y = -0.4; hp.add(kn);
    mesh(shape('shin', () => new THREE.CapsuleGeometry(0.055, 0.3, 4, 10)), M.pants, kn, 0, -0.18, 0);
    const shoe = mesh(shape('shoe', () => new THREE.CapsuleGeometry(0.045, 0.1, 4, 8)), M.shoe, kn, 0, -0.43, 0.035); shoe.rotation.x = Math.PI / 2; shoe.scale.set(1.05, 1, 0.75);
    legs[side] = { hp, kn };
  }
  bakeJoints(root);
  return { root, hips, neck, head, arms, legs, M };
}
const jointMat = new THREE.MeshLambertMaterial({ vertexColors: true });
function bakeJoints(root) {
  const groups = [];
  root.traverse(o => { if (o.isGroup || o === root) groups.push(o); });
  for (const g of groups) {
    const parts = g.children.filter(c => c.isMesh && !Array.isArray(c.material));
    if (parts.length < 2) continue;
    const geos = parts.map(m => {
      m.updateMatrix();
      const geo = (m.geometry.index ? m.geometry.toNonIndexed() : m.geometry.clone()).applyMatrix4(m.matrix);
      for (const n of Object.keys(geo.attributes)) if (!['position', 'normal'].includes(n)) geo.deleteAttribute(n);
      const c = m.material.color, n = geo.attributes.position.count, col = new Float32Array(n * 3);
      for (let i = 0; i < n; i++) col.set([c.r, c.g, c.b], i * 3);
      geo.setAttribute('color', new THREE.BufferAttribute(col, 3)); geo.clearGroups();
      return geo;
    });
    parts.forEach(m => g.remove(m));
    const merged = new THREE.Mesh(mergeGeometries(geos), jointMat); merged.castShadow = merged.receiveShadow = true;
    g.add(merged);
  }
}
function poseStand(P) { P.hips.position.y = 0.92; P.hips.rotation.set(0, 0, 0); for (const s of ['L', 'R']) { P.legs[s].hp.rotation.set(0, 0, 0); P.legs[s].kn.rotation.set(0, 0, 0); P.arms[s].sh.rotation.set(0, 0, P.arms[s].s * 0.07); P.arms[s].el.rotation.set(-0.08, 0, 0); } P.neck.rotation.set(0, 0, 0); }
function poseSit(P, seat = 0.47) {
  poseStand(P);
  P.hips.position.y = seat + 0.06;
  const knee = seat > 0.6 ? 1.15 : Math.PI / 2;
  for (const s of ['L', 'R']) { P.legs[s].hp.rotation.x = -Math.PI / 2 + 0.05; P.legs[s].kn.rotation.x = knee; }
}
function poseWalk(P, ph, amp = 1) {
  P.hips.position.y = 0.92 + Math.abs(Math.sin(ph)) * 0.025 * amp;
  const a = Math.sin(ph) * 0.42 * amp;
  P.legs.L.hp.rotation.x = a; P.legs.R.hp.rotation.x = -a;
  P.legs.L.kn.rotation.x = Math.max(0, -Math.sin(ph + 0.6)) * 0.7 * amp; P.legs.R.kn.rotation.x = Math.max(0, Math.sin(ph + 0.6)) * 0.7 * amp;
  P.arms.L.sh.rotation.x = -a * 0.8; P.arms.R.sh.rotation.x = a * 0.8;
  P.arms.L.el.rotation.x = -0.25; P.arms.R.el.rotation.x = -0.25;
}
// typing at a counter or table: forearms forward
function poseType(P, t, k = 1) {
  for (const [s, ph] of [['L', 0], ['R', 1.7]]) {
    P.arms[s].sh.rotation.x = -0.55; P.arms[s].sh.rotation.z = (s === 'L' ? -1 : 1) * 0.12;
    P.arms[s].el.rotation.x = -1.0 + Math.sin(t * 11 + ph) * 0.05 * k;
  }
}

// ---------------------------------------------------------------- the dog
// Biscuit, in the same flat system: one lathed body (deep chest, tucked waist), a neck that
// runs into the head, floppy ears, white chest and socks. Faces local +x.
const DOGBODY = [[0, -0.3], [0.066, -0.29], [0.098, -0.24], [0.108, -0.12], [0.112, 0.0], [0.126, 0.12], [0.12, 0.2], [0.088, 0.27], [0, 0.295]];
function makeDog() {
  const D = { root: new THREE.Group() };
  // a little self-light: ginger has to survive the night's blue drum
  const fur = lam(0xf0a050, { emissive: 0x6a3410 }), white = lam(0xfff6e8, { emissive: 0x3a3630 }), dark = lam(0x2a1a16);
  const ear = lam(0xb85a20, { emissive: 0x4a2008 });
  const body = new THREE.Group(); D.root.add(body); D.body = body;
  const torso = mesh(lathe(DOGBODY, 18), fur, body); torso.rotation.z = -Math.PI / 2; D.torso = torso; D.torsoBase = [1, 1, 0.84];
  torso.scale.set(...D.torsoBase);
  mesh(new THREE.SphereGeometry(0.085, 12, 10), white, body, 0.17, -0.035, 0).scale.set(1, 0.95, 0.86);   // the white chest
  // neck: a tapered sleeve from the chest up into the head
  const neck = new THREE.Group(); neck.position.set(0.2, 0.05, 0); body.add(neck); D.neck = neck;
  const nk = mesh(new THREE.CylinderGeometry(0.058, 0.08, 0.16, 12), fur, neck, 0.035, 0.05, 0); nk.rotation.z = -0.55; nk.scale.set(1, 1, 0.84);
  const head = new THREE.Group(); head.position.set(0.08, 0.1, 0); neck.add(head); D.head = head;
  mesh(new THREE.SphereGeometry(0.086, 14, 12), fur, head).scale.set(1.08, 0.94, 0.9);
  const muzzle = mesh(new THREE.CapsuleGeometry(0.042, 0.07, 4, 10), white, head, 0.095, -0.028, 0); muzzle.rotation.z = Math.PI / 2; muzzle.scale.set(0.95, 1, 0.9);
  D.nose = mesh(new THREE.SphereGeometry(0.022, 8, 6), dark, head, 0.16, -0.016, 0);
  for (const s of [-1, 1]) {
    const e = mesh(new THREE.CapsuleGeometry(0.032, 0.06, 4, 8), ear, head, -0.012, 0.035, s * 0.07); e.scale.set(1, 1, 0.42); e.rotation.set(s * 0.5, 0, 0.3);
    D['ear' + (s > 0 ? 'L' : 'R')] = e;
    mesh(new THREE.SphereGeometry(0.012, 6, 5), dark, head, 0.062, 0.022, s * 0.04);
  }
  const tail = new THREE.Group(); tail.position.set(-0.27, 0.05, 0); body.add(tail); D.tail = tail;
  mesh(new THREE.CapsuleGeometry(0.024, 0.15, 4, 8), fur, tail, -0.03, 0.08, 0).rotation.z = 0.4;
  D.legs = [];
  for (const [x, z] of [[0.15, 0.062], [0.15, -0.062], [-0.17, 0.062], [-0.17, -0.062]]) {
    const hp = new THREE.Group(); hp.position.set(x, -0.05, z); body.add(hp);
    mesh(new THREE.CapsuleGeometry(0.034, 0.15, 4, 8), fur, hp, 0, -0.1, 0);
    mesh(new THREE.SphereGeometry(0.036, 8, 6), white, hp, 0.012, -0.19, 0).scale.set(1.3, 0.7, 1);
    D.legs.push(hp);
  }
  D.root.traverse(o => { if (o.isMesh) { o.castShadow = true; o.receiveShadow = true; } });
  return D;
}
// 0 = lying (sphinx, chin on paws), 1 = standing
function dogPose(D, stand, t = 0, walk = 0) {
  const s = stand;
  D.body.position.y = 0.12 + s * 0.17 + walk * Math.abs(Math.sin(t * 12)) * 0.012;
  D.body.rotation.z = 0;
  D.legs.forEach((l, i) => {
    const front = i < 2, sw = walk * Math.sin(t * 12 + (i === 0 || i === 3 ? 0 : Math.PI)) * 0.55;
    l.rotation.z = (1 - s) * (front ? Math.PI / 2 : 1.25) + sw;
  });
  D.neck.rotation.z = (1 - s) * -0.6;
  D.head.rotation.z = 0;
  D.head.position.y = 0.1 - (1 - s) * 0.03;
}
// sitting up (k 0..1 from standing): rump down, chest up, front legs straight, looking up
function dogSit(D, k, look = 0) {
  dogPose(D, 1);
  const th = 0.62 * k;
  D.body.rotation.z = th;
  D.body.position.y = 0.29 - 0.07 * k;
  D.legs[0].rotation.z = D.legs[1].rotation.z = -th;                // front legs plumb
  D.legs[2].rotation.z = D.legs[3].rotation.z = 1.5 * k;             // hind legs folded under
  D.neck.rotation.z = -0.15 * k + look * 0.25;
  D.head.rotation.z = look * 0.35;
}
function breathe(D, b) { const [x, y, z] = D.torsoBase; D.torso.scale.set(x * (1 + b), y, z * (1 + b)); }

// ---------------------------------------------------------------- the set
export async function buildCoworking(scene, screenTexture, { portrait = false } = {}, y = noYield) {
  const room = new THREE.Group(); scene.add(room);
  const R = { room, t: 0, portrait, scene };
  R.fxg = new THREE.Group(); scene.add(R.fxg);
  const keep = new Set();

  await y();
  // ---------- shell ----------
  const brick = lam(0xffffff, { map: T.brickTex(3) });
  const painted = lam(0xffffff, { map: T.brickTex(9, 0.82) });
  const concrete = T.concreteTex(); concrete.repeat.set(1, 1);
  const floorG = new THREE.PlaneGeometry(X1 - X0, Z1 - Z0), fuv = floorG.attributes.uv;
  for (let i = 0; i < fuv.count; i++) fuv.setXY(i, fuv.getX(i) * (X1 - X0) / 1.6, fuv.getY(i) * (Z1 - Z0) / 1.6);
  const floor = mesh(floorG, lam(0xffffff, { map: concrete }), room, 0, 0, (Z0 + Z1) / 2, { cast: false }); floor.rotation.x = -Math.PI / 2;
  const ceil = mesh(new THREE.PlaneGeometry(X1 - X0, Z1 - Z0), lam(0x2a3670), room, 0, H, (Z0 + Z1) / 2); ceil.rotation.x = Math.PI / 2;
  // back wall around the two windows
  const backSeg = [[X0, WIN[0][0], 0, H], [WIN[0][0], WIN[0][1], 0, WY0], [WIN[0][0], WIN[0][1], WY1, H], [WIN[0][1], WIN[1][0], 0, H], [WIN[1][0], WIN[1][1], 0, WY0], [WIN[1][0], WIN[1][1], WY1, H], [WIN[1][1], X1, 0, H]];
  for (const [a, b, y0, y1] of backSeg) wall(brick, a, b, y0, y1, onBack, room);
  wall(brick, -Z1, -Z0, 0, H, onLeft, room);
  // right wall: painted brick, the entrance cut into it
  for (const [a, b, y0, y1] of [[Z0, DOOR.z0, 0, H], [DOOR.z1, Z1, 0, H], [DOOR.z0, DOOR.z1, DOOR.h, H]]) wall(painted, a, b, y0, y1, onRight, room);
  wall(lam(0x3a3d52), -X1, -X0, 0, H, (m, s, y) => { m.position.set(-s, y, Z1); m.rotation.y = Math.PI; }, room); // behind the dev: never seen
  // skirting: a dark band where the brick meets the concrete
  box(X1 - X0, 0.12, 0.02, lam(0x2a2632), 0, 0.06, Z0 + 0.01, room);

  await y();
  // ---------- steel windows ----------
  const steel = lam(0x22243a);
  R.views = [];
  for (const [a, b] of WIN) {
    const w = b - a, h = WY1 - WY0, cx = (a + b) / 2, cy = (WY0 + WY1) / 2;
    // deep reveals and a concrete sill
    for (const [x, ww] of [[a + 0.02, 0.04], [b - 0.02, 0.04]]) box(ww, h, 0.36, lam(0xc9b9a2), x, cy, Z0 - 0.18, room);
    box(w, 0.04, 0.36, lam(0xc9b9a2), cx, WY1 - 0.02, Z0 - 0.18, room);
    box(w + 0.1, 0.06, 0.46, lam(0xa8a296), cx, WY0 - 0.03, Z0 - 0.12, room);
    // the grid: 5 columns, 6 rows, a fat transom
    const fz = Z0 - 0.3;
    for (let i = 0; i <= 5; i++) box(i % 5 ? 0.035 : 0.07, h, 0.05, steel, a + (i / 5) * w, cy, fz, room);
    for (let j = 0; j <= 6; j++) box(w, j === 4 ? 0.08 : j % 6 ? 0.035 : 0.07, 0.05, steel, cx, WY0 + (j / 6) * h, fz, room);
    // a pivot pane left ajar (night air for the plants)
    const view = mesh(new THREE.PlaneGeometry(w + 2.6, h + 1.6), basic(0xffffff, { map: T.viewTex('night'), toneMapped: false }), room, cx, cy + 0.3, Z0 - 1.6, { cast: false });
    view.receiveShadow = false; R.views.push(view); keep.add(view);
  }

  await y();
  // ---------- beams, duct, bulbs ----------
  const beamMat = lam(0x2c3a72);
  for (const z of [-5.1, -2.6, -0.1]) {
    box(X1 - X0, 0.025, 0.2, beamMat, 0, H - 0.02, z, room);
    box(X1 - X0, 0.3, 0.025, beamMat, 0, H - 0.18, z, room);
    box(X1 - X0, 0.025, 0.2, beamMat, 0, H - 0.34, z, room);
    // bolted plates where they meet the brick
    for (const x of [X0 + 0.05, X1 - 0.05]) box(0.04, 0.42, 0.3, lam(0x23305e), x, H - 0.18, z, room);
  }
  for (const x of [-2.8, 0, 2.8]) box(0.12, 0.16, Z1 - Z0, lam(0x34407a), x, H - 0.42, (Z0 + Z1) / 2, room);
  const duct = cyl(0.27, 0.27, Z1 - Z0, lam(0xbfc2c8), 1.6, 3.55, (Z0 + Z1) / 2, room, 18); duct.rotation.x = Math.PI / 2;
  for (let z = Z0 + 0.6; z < Z1; z += 1.2) { const r = cyl(0.285, 0.285, 0.05, lam(0x9a9ea8), 1.6, 3.55, z, room, 18); r.rotation.x = Math.PI / 2; }
  // Edison bulbs on long cords over the table and the bar
  R.bulbs = [];
  const cordMat = lam(0x1a1820), brass = lam(0xb8862e);
  const bulbGeo = new THREE.SphereGeometry(0.045, 12, 10);
  const addBulb = (x, y, z, group) => {
    const pivot = new THREE.Group(); pivot.position.set(x, H - 0.42, z); room.add(pivot); keep.add(pivot);
    const len = H - 0.42 - y;
    cyl(0.005, 0.005, len, cordMat, 0, -len / 2, 0, pivot, 5, { cast: false });
    cyl(0.018, 0.022, 0.06, brass, 0, -len - 0.01, 0, pivot, 10, { cast: false });
    const mat = basic(0xffffff, { toneMapped: false });
    const b = mesh(bulbGeo, mat, pivot, 0, -len - 0.08, 0, { cast: false }); b.scale.set(1, 1.35, 1);
    const halo = sprite(R.haloT || (R.haloT = T.puffTex()), 0.2, 0.2, R.fxg, { opacity: 0.0, color: 0xffd9a0, add: true });
    R.bulbs.push({ pivot, mat, halo, group, len, on: 1, ph: rnd() * 6, level: 1 });
  };
  for (const x of [-1.65, -0.55, 0.55, 1.65]) addBulb(x, 2.05, -0.62, Math.abs(x) < 1 ? 'desk' : 'table');
  for (const x of [-0.9, 0.3, 1.5]) addBulb(x, 2.4, -5.95, 'bar');

  await y();
  // ---------- the long table ----------
  const wood = T.woodTex(); wood.repeat.set(2.4, 1);
  const tx0 = -2.9, tx1 = 2.3, tz0 = -1.0, tz1 = 0.08;
  box(tx1 - tx0, 0.05, tz1 - tz0, [lam(0x9a6a40), lam(0x9a6a40), lam(0xffffff, { map: wood }), lam(0x7a5030), lam(0x9a6a40), lam(0x9a6a40)], (tx0 + tx1) / 2, TOP - 0.025, (tz0 + tz1) / 2, room);
  const legMat = lam(0x1e1d2a);
  for (const x of [-2.6, -0.95, 2.0]) {
    for (const s of [-1, 1]) { const l = box(0.04, TOP - 0.05, 0.04, legMat, x, (TOP - 0.05) / 2, -0.46 + s * 0.38, room); l.rotation.x = s * 0.12; }
    box(0.04, 0.04, 0.9, legMat, x, 0.12, -0.46, room);
  }
  // Tolix chairs on the far side, in the three inks
  const chair = (x, z, ry, color) => {
    const c = new THREE.Group(); c.position.set(x, 0, z); c.rotation.y = ry; room.add(c);
    const m = lam(color);
    box(0.42, 0.03, 0.4, m, 0, 0.46, 0, c);
    const back = box(0.38, 0.34, 0.025, m, 0, 0.66, -0.2, c); back.rotation.x = -0.12;
    for (const [lx, lz] of [[-0.18, -0.17], [0.18, -0.17], [-0.18, 0.17], [0.18, 0.17]]) { const l = box(0.025, 0.46, 0.025, m, lx * 1.08, 0.23, lz * 1.08, c); l.rotation.z = -lx * 0.3; l.rotation.x = lz * 0.3; }
    return c;
  };
  chair(-2.15, -1.38, 0, 0xff5aa0); chair(-0.95, -1.4, 0.15, 0xf2c200); chair(1.35, -1.36, -0.1, 0x3a63c0);

  await y();
  // ---------- laptop (same footprint as every skin) ----------
  const lap = new THREE.Group(); lap.position.set(0, TOP, -0.12); room.add(lap); R.lap = lap; keep.add(lap);
  const shell = lam(0xb9bcc6);
  box(0.34, 0.018, 0.23, shell, 0, 0.009, 0, lap);
  box(0.3, 0.002, 0.11, lam(0x2a2c36), 0, 0.019, -0.03, lap);
  box(0.1, 0.001, 0.06, lam(0xa4a8b4), 0, 0.019, 0.07, lap);
  const lid = new THREE.Group(); lid.position.set(0, 0.018, -0.115); lid.rotation.x = -0.24; lap.add(lid);
  box(0.34, 0.225, 0.008, shell, 0, 0.1125, -0.004, lid);
  box(0.32, 0.21, 0.001, lam(0x15161c), 0, 0.1125, 0.0002, lid, { cast: false });
  const sw = 0.31, sh = sw / 1.6;
  const screen = new THREE.Mesh(new THREE.PlaneGeometry(sw, sh), basic(0xffffff, { map: screenTexture, toneMapped: false }));
  screen.position.set(0, 0.112, 0.0008); screen.layers.enable(SCREEN_LAYER); lid.add(screen);
  R.screen = screen; R.lid = lid;
  // stickers on the lid's back (the night owl can see them) and a note on the bezel
  const note = mesh(new THREE.PlaneGeometry(0.05, 0.05), lam(0xffffff, { map: T.canvasTex(128, 128, (g, w, h) => { g.fillStyle = '#ffe14a'; g.fillRect(0, 0, w, h); T.letter(g, 'BOOK', 12, 52, 34, { color: '#1d2f7a' }); T.letter(g, 'BOOTH', 12, 96, 30, { color: '#1d2f7a' }); }) }), lid, -0.178, 0.165, 0.002, { cast: false });
  note.rotation.z = 0.22;
  lap.traverse(o => o.layers.enable(OCCLUDER_LAYER));

  await y();
  // ---------- on the table ----------
  // pop-up power module in a grommet (the stranger's socket)
  R.power = new THREE.Group(); R.power.position.set(-0.42, TOP, -0.52); room.add(R.power);
  box(0.17, 0.035, 0.08, lam(0xc8ccd4), 0, 0.017, 0, R.power);
  for (const x of [-0.045, 0.035]) box(0.04, 0.003, 0.04, lam(0x24242c), x, 0.036, 0, R.power, { cast: false });
  box(0.014, 0.003, 0.006, lam(0x3a63c0), 0.074, 0.036, 0, R.power, { cast: false });
  // the stranger's plug, cable and phone (hidden until they ask)
  R.plug = new THREE.Group(); room.add(R.plug); keep.add(R.plug);
  box(0.03, 0.03, 0.03, lam(0xf0f0f0), -0.4 - 0.045, TOP + 0.05, -0.52, R.plug);
  const cable = new THREE.Mesh(new THREE.TubeGeometry(new THREE.CatmullRomCurve3([new THREE.Vector3(-0.445, TOP + 0.06, -0.52), new THREE.Vector3(-0.5, TOP + 0.04, -0.66), new THREE.Vector3(-0.62, TOP + 0.006, -0.76), new THREE.Vector3(-0.68, TOP + 0.006, -0.84)]), 16, 0.004, 5), lam(0xf4f4f4));
  R.plug.add(cable);
  box(0.075, 0.008, 0.15, lam(0x1d1e26), -0.72, TOP + 0.004, -0.9, R.plug).rotation.y = 0.35;
  R.plug.visible = false;
  // house rules, a tent card
  const tent = new THREE.Group(); tent.position.set(0.62, TOP, -0.68); tent.rotation.y = -0.45; room.add(tent);
  const rulesT = T.rulesTex();
  const face = mesh(new THREE.PlaneGeometry(0.16, 0.125), lam(0xffffff, { map: rulesT, emissive: 0xffffff, emissiveMap: rulesT, emissiveIntensity: 0.12 }), tent, 0, 0.058, 0.02, { cast: false }); face.rotation.x = -0.28;
  const backC = box(0.16, 0.125, 0.002, lam(0xfbf6ea), 0, 0.058, -0.02, tent); backC.rotation.x = 0.28;
  // the desk plant (a pothos, also drooping with the night)
  R.deskPlant = new THREE.Group(); R.deskPlant.position.set(-0.78, TOP, -0.72); room.add(R.deskPlant);
  cyl(0.07, 0.055, 0.11, lam(0xf3ede0), 0, 0.055, 0, R.deskPlant, 14);
  cyl(0.064, 0.064, 0.01, lam(0x3a2a20), 0, 0.105, 0, R.deskPlant, 14);
  // drinks: flat whites on saucers and kombucha bottles (cans); crumpled napkins (butts)
  const cupMat = lam(0xf6f2ea), latte = lam(0xffffff, { map: T.latteTex() });
  const glass = [lam(0xc0702a), lam(0x8a3a5a), lam(0xd49a2a)];
  const labels = [['GINGER', '#ffe14a', '#1d2f7a'], ['YUZU', '#ff5aa0', '#ffffff'], ['SERIES A', '#3a63c0', '#ffe14a']].map(([w, b, f]) => lam(0xffffff, { map: T.labelTex(w, b, f) }));
  const slots = [[0.36, -0.2], [-0.37, -0.24], [0.5, -0.4], [-0.56, -0.38], [0.29, -0.6], [-0.22, -0.66], [0.7, -0.2], [-0.72, -0.18], [0.78, -0.48], [-0.6, -0.84], [0.05, -0.78], [0.92, -0.72]];
  R.drinks = slots.map(([x, z], i) => {
    const g = new THREE.Group(); g.position.set(x, TOP, z); g.rotation.y = rnd() * 6; room.add(g); keep.add(g);
    if (i % 3 !== 2) { // flat white
      cyl(0.075, 0.075, 0.008, cupMat, 0, 0.004, 0, g, 18);
      const c = new THREE.Mesh(new THREE.CylinderGeometry(0.045, 0.034, 0.06, 16, 1, true), lam(0xf6f2ea, { side: THREE.DoubleSide })); c.position.y = 0.038; c.castShadow = c.receiveShadow = true; g.add(c);
      const top = mesh(new THREE.CircleGeometry(0.042, 16), i < 3 ? latte : lam(0x8a5a36), g, 0, 0.058, 0, { cast: false }); top.rotation.x = -Math.PI / 2;
      const hnd = mesh(new THREE.TorusGeometry(0.016, 0.005, 5, 10), cupMat, g, 0.05, 0.04, 0); hnd.rotation.y = Math.PI / 2;
      g.userData.cup = true;
    } else { // kombucha
      const k = i % 9 === 2 ? 0 : i % 9 === 5 ? 1 : 2;
      cyl(0.032, 0.032, 0.15, glass[k], 0, 0.075, 0, g, 12);
      cyl(0.012, 0.03, 0.05, glass[k], 0, 0.175, 0, g, 10);
      cyl(0.0125, 0.0125, 0.012, lam(0x2a2a30), 0, 0.205, 0, g, 8);
      const lb = new THREE.Mesh(new THREE.CylinderGeometry(0.0335, 0.0335, 0.06, 12, 1, true), labels[k]); lb.position.y = 0.08; g.add(lb);
      if (i === 11) { g.rotation.z = Math.PI / 2; g.position.y = TOP + 0.032; }
    }
    g.visible = false;
    return g;
  });
  R.napkins = [];
  const napMat = lam(0xfdfbf6);
  const napSlots = [[0.2, -0.05], [-0.25, -0.02], [0.45, -0.1], [-0.5, -0.1], [0.62, -0.32], [-0.62, -0.55], [0.4, -0.78], [-0.36, -0.86], [0.85, -0.3], [-0.9, -0.42]];
  napSlots.forEach(([x, z]) => {
    const geo = new THREE.IcosahedronGeometry(0.032, 1), p = geo.attributes.position;
    for (let i = 0; i < p.count; i++) { const k = 0.65 + rnd() * 0.6; p.setXYZ(i, p.getX(i) * k, p.getY(i) * k * 0.75, p.getZ(i) * k); }
    geo.computeVertexNormals();
    const m = mesh(geo, napMat, room, x, TOP + 0.022, z); m.rotation.set(rnd() * 3, rnd() * 3, rnd() * 3); m.visible = false; keep.add(m);
    R.napkins.push(m);
  });
  // steam off the newest flat white (smoking)
  R.steam = [];
  const puff = R.haloT || (R.haloT = T.puffTex());
  for (let i = 0; i < 10; i++) { const s = sprite(puff, 0.03, 0.03, R.fxg, { opacity: 0 }); R.steam.push({ s, age: (i / 10) * 2.6, life: 2.6 }); }

  await y();
  // ---------- Biscuit's bed, under the next seat ----------
  const bedX = 1.85, bedZ = 0.22;
  const bed = new THREE.Mesh(new THREE.TorusGeometry(0.3, 0.09, 8, 20), lam(0xff5aa0)); bed.rotation.x = Math.PI / 2; bed.scale.set(1.15, 1, 0.8); bed.position.set(bedX, 0.07, bedZ); bed.castShadow = bed.receiveShadow = true; room.add(bed);
  cyl(0.3, 0.3, 0.05, lam(0xffd0e0), bedX, 0.03, bedZ, room, 20).scale.set(1.15, 1, 0.82);
  const card = mesh(new THREE.PlaneGeometry(0.16, 0.08), lam(0xffffff, { map: T.dogCardTex(), emissive: 0xffffff, emissiveMap: T.dogCardTex(), emissiveIntensity: 0.1 }), room, bedX - 0.05, TOP - 0.1, tz1 + 0.003, { cast: false });
  card.rotation.z = 0.06;
  box(0.06, 0.012, 0.002, lam(0xe8e2d0), bedX - 0.05, TOP - 0.055, tz1 + 0.004, room, { cast: false });
  // a water bowl and a chewed tennis ball
  cyl(0.08, 0.065, 0.05, lam(0xff5aa0), bedX + 0.45, 0.025, bedZ + 0.25, room, 16);
  mesh(new THREE.SphereGeometry(0.032, 10, 8), lam(0xd8e84a), room, bedX - 0.38, 0.032, bedZ + 0.3);
  R.dog = makeDog();
  R.dog.root.position.set(bedX, 0.02, bedZ); R.dog.root.rotation.y = HOME_RY; R.dog.root.scale.setScalar(1.1); room.add(R.dog.root); keep.add(R.dog.root);
  R.dogHome = new THREE.Vector3(bedX, 0.02, bedZ);
  dogPose(R.dog, 0);

  await y();
  // ---------- the coffee bar ----------
  const bx = (BAR.x0 + BAR.x1) / 2, bz = (BAR.z0 + BAR.z1) / 2;
  const tile = lam(0xffffff, { map: T.tileTex() });
  box(BAR.x1 - BAR.x0, BAR.top - 0.06, BAR.z1 - BAR.z0 - 0.06, [tile, tile, lam(0x2a2632), lam(0x2a2632), tile, tile], bx, (BAR.top - 0.06) / 2, bz - 0.03, room);
  box(BAR.x1 - BAR.x0 + 0.06, 0.06, BAR.z1 - BAR.z0 + 0.04, lam(0x9a6a40), bx, BAR.top - 0.03, bz, room);
  // espresso machine (pink, loud)
  const em = new THREE.Group(); em.position.set(-0.75, BAR.top, -6.08); room.add(em);
  box(0.74, 0.4, 0.46, lam(0xff4f8a), 0, 0.24, 0, em);
  box(0.76, 0.03, 0.48, lam(0xd8dbe2), 0, 0.455, 0, em);
  box(0.74, 0.04, 0.44, lam(0xd8dbe2), 0, 0.02, 0, em);
  for (const x of [-0.17, 0.17]) { cyl(0.04, 0.05, 0.07, lam(0xd8dbe2), x, 0.1, 0.24, em, 12); const h = box(0.03, 0.03, 0.18, lam(0x1a1820), x, 0.07, 0.36, em); h.rotation.x = -0.15; }
  for (let i = 0; i < 6; i++) cyl(0.035, 0.03, 0.06, lam(0xf6f2ea), -0.28 + i * 0.11, 0.5, -0.05, em, 10);
  const wand = cyl(0.008, 0.008, 0.26, lam(0xd8dbe2), -0.38, 0.16, 0.2, em, 6); wand.rotation.z = 0.35;
  R.wandTip = new THREE.Vector3(-0.75 - 0.43, BAR.top + 0.05, -6.08 + 0.22);
  // the kombucha font and its chalk board
  const font = new THREE.Group(); font.position.set(0.55, BAR.top, -6.0); room.add(font);
  cyl(0.04, 0.05, 0.42, lam(0xd8dbe2), 0, 0.21, 0, font, 12);
  box(0.42, 0.06, 0.06, lam(0xd8dbe2), 0, 0.42, 0, font);
  [0xff4f8a, 0xf2c200, 0x3a63c0].forEach((c, i) => { cyl(0.012, 0.012, 0.06, lam(0xd8dbe2), -0.13 + i * 0.13, 0.4, 0.05, font, 6).rotation.x = Math.PI / 2; cyl(0.016, 0.012, 0.16, lam(c), -0.13 + i * 0.13, 0.52, 0.08, font, 8); });
  box(0.46, 0.02, 0.16, lam(0x1a1820), 0, 0.01, 0.1, font);
  const board = T.tapBoardTex();
  mesh(new THREE.PlaneGeometry(0.62, 0.46), lam(0xffffff, { map: board, emissive: 0xffffff, emissiveMap: board, emissiveIntensity: 0.25 }), room, 0.55, 1.78, Z0 + 0.02, { cast: false });
  // shelf of cups and jars
  box(2.2, 0.04, 0.24, lam(0x9a6a40), -0.55, 1.62, Z0 + 0.12, room);
  for (let i = 0; i < 14; i++) { const x = -1.55 + i * 0.15; if (x > -0.5 && x < 0.0) continue; (i % 3 ? cyl(0.035, 0.03, 0.08, lam(i % 2 ? 0xf6f2ea : 0x3a63c0), x, 1.68, Z0 + 0.12, room, 10) : cyl(0.045, 0.045, 0.18, lam(0xe8c070), x, 1.73, Z0 + 0.12, room, 10)); }
  // drinks fridge, glowing
  const fr = new THREE.Group(); fr.position.set(-2.05, 0, Z0 + 0.34); room.add(fr);
  box(0.66, 1.9, 0.62, lam(0x2a2632), 0, 0.95, 0, fr);
  R.fridgeIn = basic(0xffffff, { toneMapped: false });
  mesh(new THREE.PlaneGeometry(0.56, 1.66), R.fridgeIn, fr, 0, 1.0, 0.312, { cast: false });
  const bottleCols = [0xff4f8a, 0xf2c200, 0x3a63c0, 0xc0702a];
  for (let r = 0; r < 4; r++) { box(0.56, 0.012, 0.2, lam(0xdfe6f0), 0, 0.3 + r * 0.4, 0.22, fr, { cast: false }); for (let c = 0; c < 7; c++) cyl(0.026, 0.026, 0.16, lam(bottleCols[(r + c) % 4]), -0.24 + c * 0.08, 0.39 + r * 0.4, 0.24, fr, 8, { cast: false }); }
  box(0.035, 1.7, 0.03, lam(0xd8dbe2), 0.3, 1.0, 0.33, fr);
  // stools
  for (const x of [-0.25, 0.75]) { cyl(0.17, 0.17, 0.05, lam(0x9a6a40), x, 0.76, -5.45, room, 16); cyl(0.02, 0.02, 0.74, legMat, x, 0.37, -5.45, room, 6); const ring = new THREE.Mesh(new THREE.TorusGeometry(0.15, 0.012, 5, 16), legMat); ring.rotation.x = Math.PI / 2; ring.position.set(x, 0.3, -5.45); room.add(ring); }
  // the night owl: a stool at the end of the bar, headphones, a laptop of their own
  cyl(0.17, 0.17, 0.05, lam(0x9a6a40), 1.62, 0.76, -5.42, room, 16); cyl(0.02, 0.02, 0.74, legMat, 1.62, 0.37, -5.42, room, 6);
  R.owl = person({ shirt: 0xf2b21a, pants: 0x2b3550, skin: 0xc8875e, hair: 0x1d1418, phones: true });
  R.owl.root.position.set(1.62, 0, -5.42); R.owl.root.rotation.y = Math.PI; room.add(R.owl.root); keep.add(R.owl.root);
  poseSit(R.owl, 0.78);
  const owlLap = new THREE.Group(); owlLap.position.set(1.62, BAR.top, -5.95); room.add(owlLap);
  box(0.3, 0.014, 0.2, lam(0xb9bcc6), 0, 0.007, 0, owlLap);
  const ol = box(0.3, 0.2, 0.008, lam(0xb9bcc6), 0, 0.1, -0.1, owlLap); ol.rotation.x = 0.25;
  // stickers on the back of the lid (facing the room)
  for (const [x, y, c] of [[-0.07, 0.12, 0xff4f8a], [0.06, 0.07, 0xf2c200], [0.08, 0.15, 0x3a63c0]]) mesh(new THREE.CircleGeometry(0.03, 12), lam(c), owlLap, x, y, -0.082, { cast: false }).rotation.set(0.25, Math.PI, 0);
  R.owlScreen = basic(0xffffff, { toneMapped: false });
  const os = mesh(new THREE.PlaneGeometry(0.27, 0.17), R.owlScreen, owlLap, 0, 0.1, -0.095, { cast: false }); os.rotation.x = 0.25;
  // a mallet in the owl's hand when it's gong time
  R.mallet = new THREE.Group(); R.mallet.position.y = -0.25; R.owl.arms.R.el.add(R.mallet); R.mallet.visible = false;   // in the hand (the hand mesh is baked into the forearm)
  cyl(0.012, 0.012, 0.42, lam(0x6a4a2a), 0, -0.2, 0, R.mallet, 6);
  mesh(new THREE.SphereGeometry(0.055, 10, 8), lam(0xff4f8a), R.mallet, 0, -0.42, 0);

  await y();
  // ---------- the neon ----------
  R.neonMat = new THREE.MeshBasicMaterial({ map: T.neonTex('HUSTLE'), transparent: true, depthWrite: false, toneMapped: false, color: 0xffffff });
  const neon = mesh(new THREE.PlaneGeometry(2.3, 0.62), R.neonMat, room, 0.15, 2.72, Z0 + 0.05, { cast: false }); keep.add(neon);
  fx(neon);
  R.neonGlow = new THREE.Mesh(new THREE.PlaneGeometry(3.6, 1.3), new THREE.MeshBasicMaterial({ map: T.haloTex(), transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, toneMapped: false, color: 0xff4f9a }));
  R.neonGlow.position.set(0.15, 2.72, Z0 + 0.03); fx(R.neonGlow); room.add(R.neonGlow); keep.add(R.neonGlow);
  // the small print under it, in yellow: a later addition by someone in HR
  R.neon2Mat = new THREE.MeshBasicMaterial({ map: T.neonTex('(responsibly)', { size: 110, font: 'italic 700' }), transparent: true, depthWrite: false, toneMapped: false });
  const neon2 = mesh(new THREE.PlaneGeometry(1.0, 0.25), R.neon2Mat, room, 0.95, 2.3, Z0 + 0.05, { cast: false }); fx(neon2); keep.add(neon2);

  await y();
  // ---------- the gong ----------
  const gs = new THREE.Group(); gs.position.set(GONG.x, 0, GONG.z); room.add(gs);
  const darkWood = lam(0x4a2e22);
  for (const s of [-1, 1]) { box(0.07, 1.95, 0.07, darkWood, s * 0.56, 0.975, 0, gs); box(0.08, 0.05, 0.5, darkWood, s * 0.56, 0.03, 0, gs); }
  box(1.3, 0.08, 0.08, darkWood, 0, 1.95, 0, gs);
  for (const s of [-1, 1]) cyl(0.005, 0.005, 0.26, lam(0x1a1820), s * 0.2, 1.8, 0, gs, 4);
  R.gong = new THREE.Group(); R.gong.position.set(0, GONG.y + 0.34, 0); gs.add(R.gong); keep.add(R.gong);
  const disc = mesh(new THREE.CylinderGeometry(0.43, 0.43, 0.03, 32), [lam(0xb07a2a), lam(0xffffff, { map: T.gongTex() }), lam(0xffffff, { map: T.gongTex() })], R.gong, 0, -0.34, 0);
  disc.rotation.x = Math.PI / 2;
  const signT = T.gongSignTex();
  mesh(new THREE.PlaneGeometry(0.62, 0.31), lam(0xffffff, { map: signT, emissive: 0xffffff, emissiveMap: signT, emissiveIntensity: 0.2 }), gs, 0, 2.17, 0.03, { cast: false });
  box(0.66, 0.35, 0.02, darkWood, 0, 2.17, 0.01, gs);
  // the mallet's hook (empty while it's in use)
  R.hookMallet = new THREE.Group(); R.hookMallet.position.set(0.6, 1.4, 0.05); gs.add(R.hookMallet); keep.add(R.hookMallet);
  cyl(0.012, 0.012, 0.42, lam(0x6a4a2a), 0, -0.2, 0, R.hookMallet, 6);
  mesh(new THREE.SphereGeometry(0.055, 10, 8), lam(0xff4f8a), R.hookMallet, 0, -0.42, 0);
  // sound rings
  R.rings = [];
  for (let i = 0; i < 3; i++) {
    const r = new THREE.Mesh(new THREE.RingGeometry(0.92, 1, 40), new THREE.MeshBasicMaterial({ color: 0xff4f9a, transparent: true, opacity: 0, depthWrite: false, side: THREE.DoubleSide, toneMapped: false }));
    r.position.set(GONG.x, GONG.y, GONG.z + 0.05); fx(r); room.add(r); keep.add(r); R.rings.push(r);
  }

  await y();
  // ---------- plant wall (left) and potted plants ----------
  const pwz0 = -5.9, pwz1 = -1.8, pwy0 = 0.55, pwy1 = 3.35;
  box(0.08, pwy1 - pwy0 + 0.12, pwz1 - pwz0 + 0.12, lam(0x3a2a22), X0 + 0.04, (pwy0 + pwy1) / 2, (pwz0 + pwz1) / 2, room);
  box(0.02, pwy1 - pwy0, pwz1 - pwz0, lam(0x16301f), X0 + 0.09, (pwy0 + pwy1) / 2, (pwz0 + pwz1) / 2, room);
  const leafShape = new THREE.Shape(); leafShape.moveTo(0, 0); leafShape.quadraticCurveTo(0.07, 0.08, 0, 0.22); leafShape.quadraticCurveTo(-0.07, 0.08, 0, 0);
  const leafGeo = new THREE.ShapeGeometry(leafShape, 4);
  const leaves = [];
  const greens = [0x2f8a3a, 0x3d9e48, 0x1f6e3a, 0x5ab04a, 0x2a7a5a, 0x7cc45a];
  // the wall: a dense grid
  for (let z = pwz0 + 0.08; z < pwz1; z += 0.12) for (let y = pwy0 + 0.06; y < pwy1; y += 0.12) {
    leaves.push({ p: new THREE.Vector3(X0 + 0.1, y + (rnd() - 0.5) * 0.06, z + (rnd() - 0.5) * 0.06), yaw: (rnd() - 0.5) * 1.6, up: 0.2 + rnd() * 0.9, roll: (rnd() - 0.5) * 2.4, s: 0.7 + rnd() * 0.7, col: greens[(rnd() * greens.length) | 0], dk: 0.6 + rnd() * 0.8, base: 0 });
  }
  // potted: a fiddle-leaf fig by the window and a monstera by the beanbags
  const potted = (x, z, h, n, spread, scale, potCol) => {
    cyl(0.2, 0.16, 0.36, lam(potCol), x, 0.18, z, room, 16);
    cyl(0.012, 0.014, h, lam(0x5a3a22), x, 0.36 + h / 2, z, room, 6);
    for (let i = 0; i < n; i++) {
      const a = rnd() * Math.PI * 2, y = 0.5 + (i / n) * h + rnd() * 0.1, r = spread * (0.3 + rnd() * 0.7) * (1 - (i / n) * 0.4);
      leaves.push({ p: new THREE.Vector3(x + Math.cos(a) * r * 0.3, y, z + Math.sin(a) * r * 0.3), yaw: -a + Math.PI / 2, up: 0.1 + rnd() * 1.0, roll: (rnd() - 0.5) * 1.5, s: scale * (0.8 + rnd() * 0.5), col: greens[(rnd() * greens.length) | 0], dk: 0.7 + rnd() * 0.6, pot: true });
    }
  };
  potted(-4.05, -6.0, 1.7, 46, 0.5, 1.6, 0xf3ede0);
  potted(-1.25, -5.95, 1.2, 30, 0.6, 1.9, 0xff5aa0);
  potted(4.15, -4.4, 1.5, 36, 0.5, 1.7, 0x3a63c0);
  // hanging pothos off the middle beam
  for (const [x, z] of [[-3.3, -2.6], [-1.6, -5.1], [3.4, -0.1]]) {
    cyl(0.12, 0.09, 0.14, lam(0xf3ede0), x, H - 0.75, z, room, 12);
    cyl(0.004, 0.004, 0.36, cordMat, x, H - 0.52, z, room, 4, { cast: false });
    for (let i = 0; i < 24; i++) { const a = rnd() * 6.28, l = rnd(); leaves.push({ p: new THREE.Vector3(x + Math.cos(a) * 0.12, H - 0.8 - l * 0.9, z + Math.sin(a) * 0.12), yaw: -a + Math.PI / 2, up: -0.6 - rnd() * 0.6, roll: (rnd() - 0.5) * 2, s: 0.55 + rnd() * 0.3, col: greens[(rnd() * greens.length) | 0], dk: 0.4 + rnd() * 0.4, pot: true }); }
  }
  // the desk pothos
  for (let i = 0; i < 14; i++) { const a = rnd() * 6.28; leaves.push({ p: new THREE.Vector3(-0.78 + Math.cos(a) * 0.05, TOP + 0.12 + rnd() * 0.05, -0.72 + Math.sin(a) * 0.05), yaw: -a + Math.PI / 2, up: 0.2 + rnd() * 0.6, roll: (rnd() - 0.5) * 1.5, s: 0.45 + rnd() * 0.25, col: greens[(rnd() * greens.length) | 0], dk: 1.2, pot: true }); }
  R.leaves = leaves;
  R.leafMesh = new THREE.InstancedMesh(leafGeo, lam(0xffffff, { side: THREE.DoubleSide }), leaves.length);
  R.leafMesh.castShadow = true; R.leafMesh.receiveShadow = true; room.add(R.leafMesh);

  await y();
  // ---------- lounge: beanbags, a rug, a pallet table ----------
  const rug = mesh(new THREE.PlaneGeometry(2.6, 1.9), lam(0xffffff, { map: T.rugTex() }), room, -2.9, 0.005, -4.2, { cast: false }); rug.rotation.x = -Math.PI / 2; rug.rotation.z = 0.08;
  const bag = (x, z, col, ry) => {
    const g = new THREE.SphereGeometry(0.42, 18, 12), p = g.attributes.position;
    for (let i = 0; i < p.count; i++) { const y = p.getY(i); p.setY(i, y < 0 ? y * 0.55 : y * 0.62 - Math.max(0, 0.2 - Math.hypot(p.getX(i) - 0.05, p.getZ(i) - 0.08)) * 0.9); }
    g.computeVertexNormals();
    const m = mesh(g, lam(col), room, x, 0.23, z); m.rotation.y = ry; return m;
  };
  bag(-3.3, -3.7, 0xff5aa0, 0.4); bag(-2.3, -4.6, 0xf2c200, 1.2); bag(-3.75, -4.9, 0x3a63c0, 2.2);
  box(0.8, 0.12, 0.6, lam(0xc89a62), -2.8, 0.06, -4.3, room).rotation.y = 0.15;
  box(0.8, 0.02, 0.6, lam(0xb68a52), -2.8, 0.13, -4.3, room).rotation.y = 0.15;

  await y();
  // ---------- the slogan whiteboard (on wheels, turned to the table) ----------
  const wb = new THREE.Group(); wb.position.set(-2.2, 0, -2.45); wb.rotation.y = 0.62; room.add(wb);
  const wbT = T.whiteboardTex();
  mesh(new THREE.PlaneGeometry(1.6, 1.0), lam(0xffffff, { map: wbT, emissive: 0xffffff, emissiveMap: wbT, emissiveIntensity: 0.6 }), wb, 0, 1.5, 0.012, { cast: false });
  box(1.66, 1.06, 0.02, lam(0xa8acb8), 0, 1.5, 0, wb);
  for (const s of [-1, 1]) { box(0.035, 1.95, 0.035, lam(0x8a8e9a), s * 0.82, 0.98, 0, wb); box(0.035, 0.035, 0.55, lam(0x8a8e9a), s * 0.82, 0.08, 0, wb); for (const z of [-0.25, 0.25]) mesh(new THREE.SphereGeometry(0.035, 8, 6), lam(0x1a1820), wb, s * 0.82, 0.035, z); }
  box(1.4, 0.03, 0.08, lam(0xa8acb8), 0, 0.98, 0.04, wb);
  [0x1d3f9a, 0xe0247a, 0x262338].forEach((c, i) => cyl(0.01, 0.01, 0.12, lam(c), -0.3 + i * 0.1, 1.0, 0.05, wb, 6).rotation.z = Math.PI / 2);

  await y();
  // ---------- phone booth ----------
  const bth = new THREE.Group(); bth.position.set((BOOTH.x0 + BOOTH.x1) / 2, 0, (BOOTH.z0 + BOOTH.z1) / 2); room.add(bth);
  const bw = BOOTH.x1 - BOOTH.x0, bd = BOOTH.z1 - BOOTH.z0;
  const felt = lam(0xff5a9a), frame = lam(0x1d1e2a);
  box(0.06, BOOTH.h, bd, felt, bw / 2 - 0.03, BOOTH.h / 2, 0, bth);
  box(bw, BOOTH.h, 0.06, felt, 0, BOOTH.h / 2, -(bd / 2 - 0.03), bth);
  // the side facing the room is glazed (frame only): you can watch the founder from the table
  box(0.04, BOOTH.h, 0.04, frame, bw / 2, BOOTH.h / 2, bd / 2, bth);
  box(bw, 0.04, 0.04, frame, 0, BOOTH.h - 0.1, bd / 2, bth); box(bw, 0.04, 0.04, frame, 0, 0.08, bd / 2, bth); box(bw, 0.03, 0.03, frame, 0, 1.1, bd / 2, bth);
  const sideDecal = mesh(new THREE.PlaneGeometry(0.42, 0.21), basic(0xffffff, { map: T.boothTex(), transparent: true, depthWrite: false }), bth, 0, 1.85, bd / 2 + 0.02, { cast: false }); void sideDecal;
  box(bw, 0.08, bd, felt, 0, BOOTH.h - 0.04, 0, bth);
  box(bw + 0.04, 0.06, bd + 0.04, frame, 0, 0.03, 0, bth);
  box(0.04, BOOTH.h, 0.04, frame, -bw / 2, BOOTH.h / 2, -bd / 2, bth); box(0.04, BOOTH.h, 0.04, frame, -bw / 2, BOOTH.h / 2, bd / 2, bth);
  box(0.04, 0.04, bd, frame, -bw / 2, BOOTH.h - 0.1, 0, bth); box(0.04, 0.04, bd, frame, -bw / 2, 0.08, 0, bth);
  box(0.03, 0.4, 0.03, lam(0xd8dbe2), -bw / 2 - 0.03, 1.05, bd / 2 - 0.12, bth);
  const decal = mesh(new THREE.PlaneGeometry(0.5, 0.25), basic(0xffffff, { map: T.boothTex(), transparent: true, depthWrite: false }), bth, -bw / 2 - 0.02, 1.85, 0, { cast: false }); decal.rotation.y = -Math.PI / 2;
  R.boothPanel = basic(0xffffff, { toneMapped: false });
  const panel = mesh(new THREE.PlaneGeometry(bw - 0.2, bd - 0.2), R.boothPanel, bth, 0, BOOTH.h - 0.09, 0, { cast: false }); panel.rotation.x = Math.PI / 2;
  box(0.3, 0.03, 0.5, lam(0x9a6a40), bw / 2 - 0.2, 1.0, 0, bth);
  // the founder, rehearsing
  R.founder = person({ shirt: 0xf6f2ea, vest: 0x2c3a72, pants: 0x2b3550, skin: 0xe9b08a, hair: 0xc8873a, hairStyle: 'short' });   // a fleece gilet: the uniform
  R.founder.root.position.set(BOOTH.x0 + bw / 2 + 0.08, 0, (BOOTH.z0 + BOOTH.z1) / 2 - 0.05); R.founder.root.rotation.y = -0.95; room.add(R.founder.root); keep.add(R.founder.root);
  poseStand(R.founder);

  await y();
  // ---------- entrance ----------
  const ez = (DOOR.z0 + DOOR.z1) / 2, ew = DOOR.z1 - DOOR.z0;
  const corridor = mesh(new THREE.PlaneGeometry(ew + 0.6, DOOR.h + 0.3), basic(0xffffff, { map: T.corridorTex(), toneMapped: false }), room, X1 + 0.9, DOOR.h / 2, ez, { cast: false });
  corridor.rotation.y = -Math.PI / 2; R.corridor = corridor; keep.add(corridor);
  for (const s of [-1, 1]) box(0.12, DOOR.h, 0.06, frame, X1 - 0.04, DOOR.h / 2, ez + s * ew / 2, room);
  box(0.12, 0.06, ew, frame, X1 - 0.04, DOOR.h, ez, room);
  box(0.05, DOOR.h, 0.04, frame, X1 - 0.04, DOOR.h / 2, ez, room);
  for (const s of [-1, 1]) { box(0.05, 0.05, ew / 2, frame, X1 - 0.04, 0.1, ez + s * ew / 4, room); box(0.05, 0.03, ew / 2, frame, X1 - 0.04, 1.2, ez + s * ew / 4, room); box(0.06, 0.03, 0.03, lam(0xd8dbe2), X1 - 0.1, 1.1, ez + s * 0.08, room); }
  const hello = mesh(new THREE.PlaneGeometry(0.95, 0.26), basic(0xffffff, { map: T.helloTex(), transparent: true, depthWrite: false }), room, X1 - 0.14, 1.55, ez, { cast: false }); hello.rotation.y = -Math.PI / 2;
  R.exitMat = basic(0xffffff, { map: T.exitTex(), toneMapped: false });
  const exit = mesh(new THREE.PlaneGeometry(0.4, 0.16), R.exitMat, room, X1 - 0.05, DOOR.h + 0.22, ez, { cast: false }); exit.rotation.y = -Math.PI / 2;
  // a bike against the wall, a coat rack
  bike(room, X1 - 0.25, 0, 1.0);

  await y();
  // ---------- the clock, double-sided, off the middle beam ----------
  R.clockTex = T.canvasTex(256, 256, (g, w, h) => T.drawClock(g, w, h, null), { mip: true });
  const ck = new THREE.Group(); ck.position.set(0.85, 3.18, -2.6); room.add(ck);
  const ring = cyl(0.3, 0.3, 0.12, lam(0x1d1e2a), 0, 0, 0, ck, 28); ring.rotation.x = Math.PI / 2;
  for (const s of [-1, 1]) { const f = mesh(new THREE.CircleGeometry(0.27, 28), lam(0xffffff, { map: R.clockTex, emissive: 0xffffff, emissiveMap: R.clockTex, emissiveIntensity: 0.85 }), ck, 0, 0, s * 0.061, { cast: false }); f.rotation.y = s > 0 ? 0 : Math.PI; }
  cyl(0.015, 0.015, H - 0.34 - 3.48, lam(0x1d1e2a), 0, (H - 0.34 - 3.18) / 2 + 0.3, 0, ck, 6);

  await y();
  // ---------- day people (hidden at night) ----------
  R.crowd = new THREE.Group(); room.add(R.crowd); keep.add(R.crowd);
  const p1 = person({ shirt: 0x3a63c0, pants: 0x2a2632, skin: 0xa8704c, hair: 0x1a1418, phones: true }); p1.root.position.set(-2.15, 0, -1.38); R.crowd.add(p1.root); poseSit(p1, 0.47); poseType(p1, 0); R.p1 = p1;
  const p1lap = new THREE.Group(); p1lap.position.set(-2.15, TOP, -0.95); R.crowd.add(p1lap); box(0.3, 0.014, 0.2, lam(0x2a2c36), 0, 0.007, 0, p1lap); const p1l = box(0.3, 0.2, 0.008, lam(0x2a2c36), 0, 0.1, -0.1, p1lap); p1l.rotation.x = -0.25; p1lap.rotation.y = Math.PI;
  const p2 = person({ shirt: 0xff5aa0, pants: 0x3a63c0, skin: 0xe2a27c, hair: 0x6a3a1a, hairStyle: 'bun' }); p2.root.position.set(-3.25, 0.05, -3.55); p2.root.rotation.y = 0.6; R.crowd.add(p2.root); poseSit(p2, 0.3); p2.hips.rotation.x = -0.45; R.p2 = p2;
  const p3 = person({ shirt: 0x2f8a5a, pants: 0x2a2632, skin: 0xd09a74, hair: 0x2a1d18, hairStyle: 'beanie' }); p3.root.position.set(0.75, 0, -5.45); p3.root.rotation.y = Math.PI; R.crowd.add(p3.root); poseSit(p3, 0.78); poseType(p3, 0); R.p3 = p3;
  R.crowd.visible = false;

  await y();
  // ---------- gag actors: a stranger with a charger, the community manager with pizza ----------
  R.stranger = person({ shirt: 0xe8508e, pants: 0x2a2632, skin: 0xd8a07a, hair: 0x3a2418, hairStyle: 'bun' });
  room.add(R.stranger.root); R.stranger.root.visible = false; keep.add(R.stranger.root);
  R.cm = person({ shirt: 0xf2c200, pants: 0x3a63c0, skin: 0x9a6444, hair: 0x1a1418, hairStyle: 'short' });
  room.add(R.cm.root); R.cm.root.visible = false; keep.add(R.cm.root);
  R.pizza = new THREE.Group(); R.cm.hips.add(R.pizza); R.pizza.position.set(0, 1.0, 0.12);
  box(0.4, 0.05, 0.4, [lam(0xe0caa0), lam(0xe0caa0), lam(0xffffff, { map: T.pizzaTex() }), lam(0xe0caa0), lam(0xe0caa0), lam(0xe0caa0)], 0, 0, 0, R.pizza);
  box(0.4, 0.05, 0.4, lam(0xe0caa0), 0, -0.055, 0.02, R.pizza);
  // speech bubbles
  R.bubbles = {};
  const mkBubble = (key, lines, w, h, opts) => { const tex = T.bubbleTex(lines, opts); const s = sprite(tex, w, h, R.fxg); s.material.depthTest = false; s.renderOrder = 20; s.visible = false; s.material.opacity = 0; R.bubbles[key] = s; return s; };
  mkBubble('socket', ['mind if I', 'share your socket?'], 0.52, 0.26, { tail: 'left', size: 58 });
  mkBubble('socket2', ['legend.'], 0.36, 0.18, { tail: 'left', size: 64 });
  mkBubble('pizza', ['FREE PIZZA!', "(it's from the 6pm mixer)"], 0.95, 0.47, { tail: 'right', size: 66 });
  mkBubble('pitch', ["it's Uber,", 'but for kombucha'], 0.9, 0.45, { tail: 'right', size: 62 });
  mkBubble('pitch2', ['TAM: four', 'TRILLION dollars'], 0.9, 0.45, { tail: 'right', size: 62 });
  mkBubble('skree', ['SKREEEEE'], 0.9, 0.45, { tail: 'mid', size: 80 });
  mkBubble('deal', ['DEAL CLOSED!', '(a free trial)'], 0.9, 0.45, { tail: 'left', size: 66 });
  // the espresso's steam
  R.burst = [];
  for (let i = 0; i < 16; i++) { const s = sprite(puff, 0.1, 0.1, R.fxg, { opacity: 0 }); R.burst.push({ s, vx: 0, vy: 0, vz: 0, age: 9 }); }

  await y();
  // ---------- lights ----------
  R.hemi = new THREE.HemisphereLight(0x5a64b8, 0x2a1830, 0.6); scene.add(R.hemi);
  R.sun = new THREE.DirectionalLight(0xffffff, 0);
  R.sun.position.set(2.6, 9.5, -16); R.sun.target.position.set(0, 0, -2);
  R.sun.castShadow = true; R.sun.shadow.mapSize.set(2048, 2048); R.sun.shadow.bias = -0.0008; R.sun.shadow.normalBias = 0.02;
  Object.assign(R.sun.shadow.camera, { left: -8, right: 8, top: 8, bottom: -8, near: 4, far: 34 });
  scene.add(R.sun, R.sun.target);
  // the desk bulb: a shadowed downlight on the table
  R.key = new THREE.SpotLight(0xffc27a, 4, 0, 1.2, 0.85, 2);
  R.key.position.set(0.55, 2.0, -0.62); R.key.target.position.set(0.1, 0, -0.25);
  R.key.castShadow = true; R.key.shadow.mapSize.set(1024, 1024); R.key.shadow.bias = -0.001; R.key.shadow.camera.near = 0.1; R.key.shadow.camera.far = 4;
  scene.add(R.key, R.key.target);
  R.fill = new THREE.PointLight(0xffb870, 2.2, 3.4, 2); R.fill.position.set(-0.55, 1.98, -0.62); scene.add(R.fill);
  R.neonLight = new THREE.PointLight(0xff3d9a, 2.0, 4.2, 2); R.neonLight.position.set(0.15, 2.6, Z0 + 0.7); scene.add(R.neonLight);
  R.barLight = new THREE.PointLight(0xffb060, 2.5, 3.6, 2); R.barLight.position.set(0.3, 2.1, -5.7); scene.add(R.barLight);
  R.boothLight = new THREE.PointLight(0xffc890, 0, 2.6, 2); R.boothLight.position.set((BOOTH.x0 + BOOTH.x1) / 2 - 0.1, 2.0, (BOOTH.z0 + BOOTH.z1) / 2); scene.add(R.boothLight);
  R.screenLight = new THREE.PointLight(0xbcd0ff, 0.5, 0, 2); R.screenLight.position.set(0, TOP + 0.2, 0.05); scene.add(R.screenLight);

  R.state = { cans: 3, butts: 2, droop: 0, smoking: true, tod: 'night' };
  R.neonLevel = 1; R.mood = 0; R.boothOn = 0; R.gags = {};
  mergeStatic(room, keep);
  applyState(R);
  setTimeOfDay(R, scene, 'night');
  return R;
}

function bike(room, x, y, z) {
  const g = new THREE.Group(); g.position.set(x, y, z); g.rotation.y = Math.PI / 2; room.add(g);
  const tyre = lam(0x1a1820), fr = lam(0x2f8a5a);
  for (const s of [-1, 1]) { const w = new THREE.Mesh(new THREE.TorusGeometry(0.3, 0.02, 6, 24), tyre); w.position.set(s * 0.5, 0.32, 0); w.castShadow = true; g.add(w); }
  const bar = (a, b) => { const v = new THREE.Vector3().subVectors(b, a), m = new THREE.Mesh(new THREE.CylinderGeometry(0.014, 0.014, v.length(), 6), fr); m.position.copy(a).add(b).multiplyScalar(0.5); m.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), v.normalize()); m.castShadow = true; g.add(m); };
  const P = (a, b, c) => new THREE.Vector3(a, b, c);
  bar(P(-0.5, 0.32, 0), P(-0.05, 0.34, 0)); bar(P(-0.05, 0.34, 0), P(-0.12, 0.8, 0)); bar(P(-0.12, 0.8, 0), P(0.38, 0.78, 0)); bar(P(-0.05, 0.34, 0), P(0.38, 0.78, 0)); bar(P(0.38, 0.78, 0), P(0.5, 0.32, 0)); bar(P(-0.5, 0.32, 0), P(-0.12, 0.8, 0));
  bar(P(0.38, 0.78, 0), P(0.36, 0.95, 0));
  box(0.04, 0.02, 0.44, lam(0x1a1820), 0.36, 0.96, 0, g); box(0.2, 0.04, 0.08, lam(0x1a1820), -0.14, 0.86, 0, g);
}

// ---------------------------------------------------------------- state
const _q = new THREE.Quaternion(), _q2 = new THREE.Quaternion(), _e = new THREE.Euler(), _m = new THREE.Matrix4(), _s = new THREE.Vector3(), _c = new THREE.Color(), _c2 = new THREE.Color();
const Y = new THREE.Vector3(0, 1, 0), Z = new THREE.Vector3(0, 0, 1);
function layoutLeaves(R) {
  const d = R.state.droop || 0, brown = _c2.set(0xb89a3a);
  R.leaves.forEach((l, i) => {
    const droop = d * l.dk;
    const up = l.up - droop * 1.5;
    // leaf points +y; tip it toward +x (out of the wall) then up by `up`, yaw about y, roll about its axis
    _q.setFromAxisAngle(Y, l.yaw);
    _q2.setFromAxisAngle(Z, -(Math.PI / 2 - up)); _q.multiply(_q2);
    _q2.setFromAxisAngle(Y, l.roll); _q.multiply(_q2);
    _s.setScalar(l.s * (1 - droop * 0.15));
    _m.compose(l.p, _q, _s); R.leafMesh.setMatrixAt(i, _m);
    _c.set(l.col).lerp(brown, Math.min(1, droop * 0.8 * (0.5 + (i % 7) / 7)));
    R.leafMesh.setColorAt(i, _c);
  });
  R.leafMesh.instanceMatrix.needsUpdate = true; if (R.leafMesh.instanceColor) R.leafMesh.instanceColor.needsUpdate = true;
}
export function applyState(R, patch = {}) {
  const prevDroop = R.state.droop;
  Object.assign(R.state, patch);
  const s = R.state;
  R.drinks.forEach((g, i) => { g.visible = i < s.cans; });
  R.napkins.forEach((n, i) => { n.visible = i < s.butts; });
  if (prevDroop !== s.droop || !R.leavesDone) { R.leavesDone = true; layoutLeaves(R); }
}

const TOD = {
  night:   { hemi: [0x4a78e0, 0x1a2a66, 1.0], sun: [0x8fa8ff, 0.9], view: 'night', viewK: 0.45, desk: 1, table: 0, bar: 0.7, crowd: false, booth: 0, exposure: 1.0 },
  dawn:    { hemi: [0xb0a0d0, 0x3a2830, 1.3], sun: [0xffb08a, 3.0], view: 'dawn', viewK: 1.2, desk: 1, table: 0.6, bar: 0.8, crowd: false, booth: 0, exposure: 1.0 },
  day:     { hemi: [0xfff0dc, 0x8a7060, 2.3], sun: [0xfff0d0, 7.0], view: 'day', viewK: 1.5, desk: 0.9, table: 0.9, bar: 0.9, crowd: true, booth: 1, exposure: 0.95 },
  evening: { hemi: [0xd09aa0, 0x3a2030, 1.4], sun: [0xff9a60, 3.5], view: 'evening', viewK: 1.2, desk: 1, table: 0.9, bar: 1, crowd: true, booth: 1, exposure: 1.0 },
};
export function setTimeOfDay(R, scene, tod) {
  const p = TOD[tod] || TOD.night; R.state.tod = TOD[tod] ? tod : 'night'; R.tod = p;
  R.hemi.color.set(p.hemi[0]); R.hemi.groundColor.set(p.hemi[1]); R.hemi.intensity = p.hemi[2];
  R.sun.color.set(p.sun[0]); R.sun.intensity = p.sun[1];
  // no shadow pass for the moon: the window grid on the floor isn't worth a 2k map at night
  // the moon's shadow is kept with no effect and no map drawn (shadow-light.ts): switching it off would change every lit program
  R.sun.castShadow = R.sunShadow !== false; shadowOn(R.sun, R.state.tod !== 'night');
  for (const v of R.views) { v.material.map.dispose?.(); v.material.map = T.viewTex(p.view); v.material.color.setScalar(p.viewK); v.material.needsUpdate = true; }
  R.crowd.visible = p.crowd;
  R.exposure = p.exposure;
  scene.background = new THREE.Color(0x000000);
}

// ---------------------------------------------------------------- per frame
const ease = (x) => (x <= 0 ? 0 : x >= 1 ? 1 : x * x * (3 - 2 * x));
const seg = (k, a, b) => ease((k - a) / (b - a));
function showBubble(R, key, pos, on, dt) {
  const b = R.bubbles[key]; if (!b) return;
  if (pos) b.position.copy(pos);
  const target = on ? 1 : 0;
  b.material.opacity += (target - b.material.opacity) * Math.min(1, dt * 10);
  b.visible = b.material.opacity > 0.02;
}

export function updateCoworking(R, t, dt, { clock, glow, workload = 0 }) {
  R.t = t;
  const p = R.tod || TOD.night, steady = R.steady;
  // ---- bulbs: slow sway (draught off the high windows), a warm swell on a pass ----
  const swell = R.passT != null && t - R.passT < 3.5 ? Math.sin(Math.min(1, (t - R.passT) / 3.5) * Math.PI) * 0.35 : 0;
  for (const b of R.bulbs) {
    const lv = (b.group === 'desk' ? p.desk : b.group === 'table' ? p.table : p.bar);
    b.level += (lv - b.level) * Math.min(1, dt * 3);
    const k = b.level * (1 + swell);
    b.mat.color.copy(_c.setRGB(4.2, 2.3, 0.9).multiplyScalar(Math.max(0.06, k))).add(_c2.setRGB(0.22, 0.17, 0.12));
    b.halo.material.opacity = Math.min(0.7, 0.35 * k); b.halo.visible = b.halo.material.opacity > 0.01;
    b.pivot.rotation.z = Math.sin(t * 0.45 + b.ph) * 0.012 + (b.group === 'bar' && R.gongT != null ? Math.exp(-(t - R.gongT) * 1.2) * Math.sin((t - R.gongT) * 3.1) * 0.06 : 0);
    b.pivot.rotation.x = Math.sin(t * 0.37 + b.ph * 1.3) * 0.01;
    b.pivot.updateMatrixWorld(true);
    b.halo.position.set(0, -b.len - 0.08, 0).applyMatrix4(b.pivot.matrixWorld);
  }
  R.key.intensity = 4.2 * p.desk * (1 + swell); R.fill.intensity = 2.0 * p.desk * (1 + swell);
  R.barLight.intensity = 2.6 * p.bar;
  // ---- neon: steady; a failure browns it out (one smooth dip) ----
  let neon = 1;
  if (R.failT != null && t - R.failT < 2.2) { const k = (t - R.failT) / 2.2; neon = 1 - 0.75 * Math.sin(Math.min(1, k * 1.6) * Math.PI / 2) * (1 - ease((k - 0.5) / 0.5)); }
  R.neonLevel += (neon - R.neonLevel) * Math.min(1, dt * 12);
  R.neonMat.color.setRGB(3.6, 0.75, 2.0).multiplyScalar(R.neonLevel);
  R.neonGlow.material.opacity = 0.75 * R.neonLevel;
  R.neon2Mat.color.setRGB(2.6, 2.1, 0.5).multiplyScalar(0.4 + 0.6 * R.neonLevel);
  R.neonLight.intensity = 2.0 * R.neonLevel;
  // ---- glows: fridge, exit sign, the owl's laptop, the corridor ----
  R.fridgeIn.color.setRGB(0.32, 0.45, 0.6);
  R.exitMat.color.setRGB(1.4, 1.4, 1.4);
  R.owlScreen.color.setRGB(1.2, 1.35, 1.8);
  R.corridor.material.color.setScalar(1.1);
  // ---- the screen is the key light on the near table ----
  _c.set(glow || '#bcd0ff');
  R.screenLight.color.lerp(_c, 0.15);
  R.screenLight.intensity = 0.35 + 0.25 * (_c.r + _c.g + _c.b) / 3 + workload * 0.1;
  // ---- the booth: lit in the day; at night only when the founder rehearses ----
  const boothTarget = Math.max(p.booth, R.pitchT != null && t - R.pitchT < 9 ? 1 : 0);
  R.boothOn += (boothTarget - R.boothOn) * Math.min(1, dt * 2.5);
  R.boothPanel.color.setRGB(2.2, 1.9, 1.4).multiplyScalar(0.08 + R.boothOn);
  R.boothLight.intensity = 2.2 * R.boothOn;
  R.founder.root.visible = R.boothOn > 0.05;
  // ---- the night owl: types, nods to whatever's in the headphones ----
  updateOwl(R, t, dt);
  // ---- the crowd (day) ----
  if (R.crowd.visible) { poseType(R.p1, t); poseType(R.p3, t + 3); R.p1.neck.rotation.x = Math.sin(t * 0.7) * 0.05; R.p2.neck.rotation.y = Math.sin(t * 0.3) * 0.3; }
  // ---- the dog ----
  updateDog(R, t, dt);
  // ---- gags ----
  updateGong(R, t, dt);
  updatePitch(R, t, dt);
  updateEspresso(R, t, dt);
  updateStranger(R, t, dt);
  updatePizza(R, t, dt);
  // ---- steam off the flat white ----
  const cup = R.drinks.find(g => g.visible && g.userData.cup);
  for (const s of R.steam) {
    s.age += dt; if (s.age > s.life) s.age -= s.life;
    const k = s.age / s.life;
    if (cup) s.s.position.set(cup.position.x + Math.sin(t * 0.9 + k * 6 + s.life) * 0.012 * k * 2, TOP + 0.08 + k * 0.28, cup.position.z + Math.cos(t * 0.6 + k * 4) * 0.01 * k);
    s.s.scale.setScalar(0.025 + k * 0.07);
    s.s.material.opacity = R.state.smoking && cup ? Math.sin(k * Math.PI) * 0.45 : 0; s.s.visible = s.s.material.opacity > 0.01;
  }
  // ---- the clock, from the scene clock ----
  if (clock) {
    const key = clock.getHours() * 60 + clock.getMinutes();
    if (key !== R.clockShown) { R.clockShown = key; T.redraw(R.clockTex, (g, w, h) => T.drawClock(g, w, h, clock)); }
  }
}

function updateOwl(R, t, dt) {
  const O = R.owl;
  if (R.gongT != null && t - R.gongT < 4.2) return;   // the gong animates them
  const startle = R.skreeT != null && t - R.skreeT < 1.6 ? Math.sin(Math.min(1, (t - R.skreeT) / 0.25) * Math.PI / 2) * (1 - seg(t - R.skreeT, 0.6, 1.6)) : 0;
  poseSit(O, 0.78);
  poseType(O, t, 1 - startle);
  O.neck.rotation.x = 0.18 + Math.sin(t * 4.4) * 0.05 * (1 - startle) - startle * 0.3;   // nodding along at ~126 bpm
  O.neck.rotation.y = startle * -0.6;
  O.hips.rotation.y = startle * -0.25;
  O.root.rotation.y = Math.PI;
  for (const s of ['L', 'R']) O.arms[s].sh.rotation.z += startle * (s === 'L' ? -0.6 : 0.6);
  // Biscuit sits by the stool: a look down, the right hand reaches down and pats
  const g = R.gags.dog, dk = g ? t - g.t0 : 99;
  if (dk > 4.4 && dk < 7.6) {
    const reach = seg(dk, 4.4, 5.0) * (1 - seg(dk, 7.0, 7.6));
    O.neck.rotation.set(0.18 + reach * 0.3, -reach * 0.55, 0);
    O.hips.rotation.z = -reach * 0.12;
    O.arms.R.sh.rotation.set(-0.55 * (1 - reach) - 0.25 * reach, 0, -0.55 * reach);
    O.arms.R.el.rotation.x = -1.0 * (1 - reach) - 0.25 * reach - (dk > 5 && dk < 7 ? Math.max(0, Math.sin((dk - 5.0) * 9)) * 0.35 : 0);
  }
}

// ---- Biscuit ----
function updateDog(R, t, dt) {
  const D = R.dog, g = R.gags.dog;
  const home = R.dogHome;
  if (!g) {
    dogPose(D, 0);
    D.root.position.copy(home); D.root.rotation.y = HOME_RY;
    // breathing, a dreaming paw, ears that track the room
    breathe(D, Math.sin(t * 1.6) * 0.025);
    const perk = R.perkT != null && t - R.perkT < 3 ? Math.sin(Math.min(1, (t - R.perkT) / 0.3) * Math.PI / 2) * (1 - seg(t - R.perkT, 1.8, 3)) : 0;
    const sad = R.failT != null && t - R.failT < 3 ? 1 - seg(t - R.failT, 2, 3) : 0;
    D.neck.rotation.z = -0.55 + perk * 0.75 + sad * 0.25;
    D.neck.rotation.y = perk * 0.35;
    D.earL.rotation.z = 0.35 - perk * 0.5 + sad * 0.5; D.earR.rotation.z = D.earL.rotation.z;
    const wag = R.passT != null && t - R.passT < 3 ? Math.sin((t - R.passT) * 16) * 0.6 : Math.sin(t * 0.8) * 0.05;
    D.tail.rotation.y = wag; D.tail.rotation.z = -0.9;
    D.legs[0].rotation.z += Math.max(0, Math.sin(t * 0.21) - 0.96) * 6 * Math.sin(t * 9) * 0.1;
    return;
  }
  const k = t - g.t0;
  // out from under the table, across the room to the night owl's stool, sits, gets a pat
  breathe(D, 0);
  D.tail.rotation.z = -0.5; D.tail.rotation.y = Math.sin(t * 14) * 0.5;
  D.neck.rotation.y = 0; D.nose.scale.setScalar(1);
  const P = DOG_PATH, L = DOG_LEN;
  const along = (d) => { // position and heading at distance d along the path
    let a = 0;
    for (let i = 0; i < P.length - 1; i++) {
      const sl = P[i].distanceTo(P[i + 1]);
      if (d <= a + sl || i === P.length - 2) { const q = Math.min(1, Math.max(0, (d - a) / sl)); return [P[i].clone().lerp(P[i + 1], q), Math.atan2(-(P[i + 1].z - P[i].z), P[i + 1].x - P[i].x)]; }
      a += sl;
    }
  };
  const SIT_RY = Math.PI / 2 + 0.35;   // facing the bar, turned toward the owl
  if (k < 0.7) { // wakes, stands, turns to go
    D.root.position.copy(home); const h = along(0)[1]; D.root.rotation.y = HOME_RY + (h - HOME_RY) * seg(k, 0.3, 0.7);
    dogPose(D, seg(k, 0.05, 0.6)); D.neck.rotation.z += seg(k, 0, 0.3) * 0.4;
  } else if (k < 4.0) { // trots over
    const [p, h] = along(L * seg(k, 0.7, 4.0)); D.root.position.copy(p); D.root.rotation.y = h;
    dogPose(D, 1, t, 1); D.neck.rotation.z = -0.1;
    if (!g.looked && k > 2.6) { g.looked = true; try { R.stage?.rig?.set('owl', { speed: 1.2 }); } catch { /* no rig */ } }
  } else if (k < 8.0) { // sits by the stool, looks up; the owl reaches down and pats him (updateOwl)
    const [p, h] = along(L); D.root.position.copy(p); D.root.rotation.y = h + (SIT_RY - h) * seg(k, 4.0, 4.4);
    const sit = seg(k, 4.2, 4.7) * (1 - seg(k, 7.6, 8.0));
    dogSit(D, sit, seg(k, 4.6, 5.0));
    const pat = k > 5.0 && k < 7.0 ? Math.max(0, Math.sin((k - 5.0) * 9)) : 0;
    D.neck.rotation.z -= pat * 0.12;                                 // the head dips under each pat
    D.tail.rotation.y = Math.sin(t * (k > 5 ? 22 : 10)) * (k > 5 ? 0.8 : 0.4);
  } else if (k < 11.4) { // trots home
    const [p, h] = along(L * (1 - seg(k, 8.0, 11.4))); D.root.position.copy(p); D.root.rotation.y = h + Math.PI;
    dogPose(D, 1, t, 1); D.neck.rotation.z = -0.1;
  } else if (k < 12.6) { // a turn on the bed, and down
    D.root.position.copy(home); const h = along(0)[1] + Math.PI;
    D.root.rotation.y = h + (HOME_RY - h) * seg(k, 11.4, 12.0);
    dogPose(D, 1 - seg(k, 11.8, 12.6));
  } else { R.gags.dog = null; D.root.rotation.y = HOME_RY; }
}

// ---- the gong: the night owl closes a deal ----
function updateGong(R, t, dt) {
  const k = R.gongT == null ? 99 : t - R.gongT;
  const O = R.owl;
  if (k < 4.2) {
    poseSit(O, 0.78);
    // turn toward the gong, mallet up, swing, both arms up
    O.root.rotation.y = Math.PI - seg(k, 0, 0.25) * 1.25 * (1 - seg(k, 3.4, 4.2));
    O.hips.position.y = 0.84 + seg(k, 0, 0.2) * 0.12 * (1 - seg(k, 3.3, 4.0));
    R.mallet.visible = k < 2.0; R.hookMallet.visible = !R.mallet.visible;
    const swing = k < 0.18 ? -2.6 * seg(k, 0, 0.18) : k < 0.34 ? -2.6 + 1.2 * seg(k, 0.18, 0.34) : -1.4 + 0.3 * seg(k, 0.34, 0.8);
    O.arms.R.sh.rotation.set(k < 2 ? swing : -2.9 * seg(k, 2, 2.3) * (1 - seg(k, 3.3, 4.0)), 0, k < 2 ? 0.5 : 0.35);
    O.arms.R.el.rotation.x = -0.2;
    O.arms.L.sh.rotation.set(-2.9 * seg(k, 2, 2.3) * (1 - seg(k, 3.3, 4.0)), 0, -0.35 * seg(k, 2, 2.3));
    O.neck.rotation.set(-0.15, 0, 0);
    showBubble(R, 'deal', new THREE.Vector3(GONG.x - 0.75, 2.45, GONG.z + 0.3), k > 1.2 && k < 3.8, dt);
  } else if (R.bubbles.deal.visible) showBubble(R, 'deal', null, false, dt);
  // the disc: struck at 0.3 s, it swings and shivers; three rings go out
  const hit = k - 0.3;
  if (hit > 0 && hit < 8) {
    R.gong.rotation.x = -Math.exp(-hit * 0.7) * Math.sin(hit * 3.4) * 0.22;
    const sh = Math.exp(-hit * 2.2) * 0.012;
    R.gong.position.x = Math.sin(hit * 70) * sh;
    R.rings.forEach((r, i) => {
      const q = (hit - i * 0.28) / 1.3;
      r.visible = q > 0 && q < 1;
      if (r.visible) { r.scale.setScalar(0.5 + q * 0.9); r.material.opacity = (1 - q) * 0.85; }
    });
  } else { R.gong.rotation.x = 0; R.gong.position.x = 0; R.rings.forEach(r => { r.visible = false; }); }
}

// ---- the founder rehearses ----
function updatePitch(R, t, dt) {
  const F = R.founder, k = R.pitchT == null ? 99 : t - R.pitchT;
  poseStand(F);
  if (k < 9) {
    const big = seg(k, 0.4, 0.9) * (1 - seg(k, 7.6, 8.6));
    const beat = Math.sin(k * 5.2);
    F.arms.R.sh.rotation.set(-1.2 * big - 0.5 * big * Math.max(0, beat), 0, 0.3 * big);
    F.arms.R.el.rotation.x = -0.9 * big + 0.4 * big * beat;
    F.arms.L.sh.rotation.set(-0.6 * big + (k > 4 && k < 5.2 ? -1.6 * seg(k, 4, 4.3) * (1 - seg(k, 4.9, 5.2)) : 0), 0, -0.25 * big);
    F.arms.L.el.rotation.x = -0.6 * big;
    F.neck.rotation.x = Math.sin(k * 2.6) * 0.12 * big;
    F.hips.rotation.y = Math.sin(k * 1.3) * 0.25 * big;
    const at = new THREE.Vector3(BOOTH.x0 - 0.05, 2.55, BOOTH.z1 + 0.25);
    showBubble(R, 'pitch', at, k > 0.8 && k < 4.3, dt);
    showBubble(R, 'pitch2', at, k > 4.5 && k < 8.2, dt);
  } else {
    // in the day: on a call, pacing a little
    F.arms.L.sh.rotation.set(-2.4, 0, -0.5); F.arms.L.el.rotation.x = -1.9; // phone to the ear
    F.hips.rotation.y = Math.sin(t * 0.4) * 0.3;
    if (R.bubbles.pitch.visible) showBubble(R, 'pitch', null, false, dt);
    if (R.bubbles.pitch2.visible) showBubble(R, 'pitch2', null, false, dt);
  }
}

// ---- the espresso machine screams ----
function updateEspresso(R, t, dt) {
  const k = R.skreeT == null ? 99 : t - R.skreeT;
  for (const b of R.burst) {
    if (k < 2.0 && b.age > 1.6) { // emit
      b.age = 0; b.s.position.copy(R.wandTip);
      b.vx = -0.15 + (Math.random() - 0.5) * 0.3; b.vy = 0.6 + Math.random() * 0.6; b.vz = 0.25 + Math.random() * 0.4;
      break;
    }
  }
  for (const b of R.burst) {
    b.age += dt;
    if (b.age > 1.6) { b.s.material.opacity = 0; b.s.visible = false; continue; }
    b.s.visible = true;
    const q = b.age / 1.6;
    b.s.position.x += b.vx * dt; b.s.position.y += b.vy * dt * (1 - q * 0.6); b.s.position.z += b.vz * dt;
    b.s.scale.setScalar(0.08 + q * 0.4);
    b.s.material.opacity = Math.sin(q * Math.PI) * 0.8;
  }
  showBubble(R, 'skree', new THREE.Vector3(-1.05, 2.05, -5.6), k > 0.1 && k < 2.2, dt);
  if (R.bubbles.skree.visible && !R.steady) R.bubbles.skree.material.rotation = Math.sin(k * 40) * 0.03;
  else R.bubbles.skree.material.rotation = 0;
}

// ---- a stranger asks to share the socket ----
function updateStranger(R, t, dt) {
  const S = R.stranger, k = R.socketT == null ? 99 : t - R.socketT;
  const from = new THREE.Vector3(-3.4, 0, -1.5), at = new THREE.Vector3(-0.58, 0, -1.42);
  if (k < 10.5) {
    S.root.visible = true;
    poseStand(S);
    if (k < 2.4) { S.root.position.lerpVectors(from, at, seg(k, 0, 2.4)); S.root.rotation.y = Math.PI / 2; poseWalk(S, k * 9); }
    else if (k < 8.0) {
      S.root.position.copy(at); S.root.rotation.y = seg(k, 2.4, 2.8) * 0 + (1 - seg(k, 2.4, 2.8)) * Math.PI / 2;
      const reach = seg(k, 4.4, 5.0) * (1 - seg(k, 6.0, 6.5));
      S.hips.rotation.x = reach * 0.45;
      S.arms.R.sh.rotation.set(-1.1 * reach - 0.2, 0, -0.1 * reach); S.arms.R.el.rotation.x = -0.3 * reach;
      S.arms.L.sh.rotation.set(-0.3, 0, 0); S.arms.L.el.rotation.x = -0.9; // charger in hand
      S.neck.rotation.x = 0.15 * (1 - reach);
      if (k > 5.2) R.plug.visible = true;
    } else { const q = seg(k, 8.0, 10.5); S.root.position.lerpVectors(at, from, q); S.root.rotation.y = -Math.PI / 2; poseWalk(S, k * 9); }
    showBubble(R, 'socket', new THREE.Vector3(-0.95, 1.33, -1.05), k > 2.6 && k < 4.6, dt);
    showBubble(R, 'socket2', new THREE.Vector3(-0.95, 1.3, -1.05), k > 5.6 && k < 7.6, dt);
  } else {
    S.root.visible = false;
    if (R.bubbles.socket.visible || R.bubbles.socket2.visible) { showBubble(R, 'socket', null, false, dt); showBubble(R, 'socket2', null, false, dt); }
  }
}

// ---- the community manager: free pizza ----
function updatePizza(R, t, dt) {
  const C = R.cm, k = R.pizzaT == null ? 99 : t - R.pizzaT;
  const ez = (DOOR.z0 + DOOR.z1) / 2;
  const from = new THREE.Vector3(X1 + 0.6, 0, ez), at = new THREE.Vector3(2.55, 0, -1.25);
  if (k < 10) {
    C.root.visible = true; poseStand(C);
    if (k < 2.2) { C.root.position.lerpVectors(from, at, seg(k, 0, 2.2)); C.root.rotation.y = -1.74 + 0.77 * seg(k, 1.6, 2.2); poseWalk(C, k * 9, 0.8 * (1 - seg(k, 1.8, 2.2))); }
    else if (k < 7.6) { C.root.position.copy(at); C.root.rotation.y = -0.97 + Math.sin(k * 1.4) * 0.2; C.hips.position.y = 0.92 + Math.abs(Math.sin(k * 6)) * 0.03 * (k < 4 ? 1 : 0); }
    else { C.root.position.lerpVectors(at, from, seg(k, 7.6, 10)); C.root.rotation.y = 1.4; poseWalk(C, k * 9, 0.8); }
    // the box held high
    const up = k < 7.6 ? seg(k, 1.8, 2.4) : 1 - seg(k, 7.6, 8.0);
    for (const s of ['L', 'R']) { C.arms[s].sh.rotation.set(-2.9 * up - (1 - up) * 1.2, 0, (s === 'L' ? -1 : 1) * 0.25 * up); C.arms[s].el.rotation.x = -0.25 * up - (1 - up) * 0.8; }
    R.pizza.position.set(0, 0.62 + up * 0.62, 0.12 + (1 - up) * 0.22); R.pizza.rotation.x = 0.25 + up * 0.85;
    showBubble(R, 'pizza', new THREE.Vector3(at.x - 0.55, 2.3, at.z + 0.15), k > 2.4 && k < 7.4, dt);
  } else {
    C.root.visible = false;
    if (R.bubbles.pizza.visible) showBubble(R, 'pizza', null, false, dt);
  }
}

// ---------------------------------------------------------------- events
export function gong(R) { R.gongT = R.t; }
export function dogSniff(R) { if (!R.gags.dog) R.gags.dog = { t0: R.t }; }
export function pitch(R) { R.pitchT = R.t; }
export function espresso(R) { R.skreeT = R.t; }
export function socket(R) { R.socketT = R.t; R.plug.visible = false; }
export function pizza(R) { R.pizzaT = R.t; }
export function bossMessage(R) { R.perkT = R.t; }
export function failure(R) { R.failT = R.t; }
export function success(R) { R.passT = R.t; }
