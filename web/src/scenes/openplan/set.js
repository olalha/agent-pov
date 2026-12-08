// Open plan: the set. A modern open-plan office on floor 6, Friday afternoon.
// Units are metres. The dev's desk is at the origin (the laptop where the other scenes have it,
// screen centre ~(0, 0.867, -0.262)). The floor runs ahead (-z) to a floor-to-ceiling glass wall
// (glass on the left, -x, too: the sun comes in from there). The right wall (+x) has the lift
// (just behind the dev), the bike on the wall, the world clocks and the kitchen; the kitchen island
// is at the far right with the MOVE FAST neon hung over it. The ping-pong table nobody uses and
// the beanbags are on the left by the glass.
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { SCREEN_LAYER } from '../../pixel.ts';
import { flat } from './pipeline.js';
import * as T from './tex.js';
// a build without a yield point (tools, tests)
const noYield = () => Promise.resolve();

const { K, rnd } = T;
export const DESK_Y = 0.74;
export const CEIL = 3.0;
export const X_LEFT = -4.8, X_RIGHT = 3.4, Z_FAR = -7.4, Z_BACK = 2.8;
export const SCREEN_CENTRE = new THREE.Vector3(0, 0.867, -0.262);
export const LIFT = { x: X_RIGHT, z: 1.25, w: 1.1 };

const basic = (color, extra = {}) => new THREE.MeshBasicMaterial({ color, ...extra });
const E = new THREE.Euler(), Q = new THREE.Quaternion(), V = new THREE.Vector3(), S = new THREE.Vector3(1, 1, 1);
const mat4 = (x, y, z, { rx = 0, ry = 0, rz = 0, sx = 1, sy = 1, sz = 1 } = {}) => new THREE.Matrix4().compose(V.set(x, y, z), Q.setFromEuler(E.set(rx, ry, rz, 'YXZ')), S.set(sx, sy, sz));

// static geometry is merged per material: a whole office in a few dozen draw calls
class Batch {
  constructor(parent) { this.parent = parent; this.groups = new Map(); }
  add(geo, mat, x, y, z, o = {}) {
    const g = geo; g.applyMatrix4(mat4(x, y, z, o));
    if (o.base) g.applyMatrix4(o.base);
    const key = mat.uuid + (o.cast === false ? ':n' : ':c');
    let e = this.groups.get(key); if (!e) { e = { mat, cast: o.cast !== false, geos: [] }; this.groups.set(key, e); }
    e.geos.push(g); return g;
  }
  box(w, h, d, mat, x, y, z, o) { return this.add(new THREE.BoxGeometry(w, h, d), mat, x, y, z, o); }
  cyl(rt, rb, h, mat, x, y, z, seg = 16, o) { return this.add(new THREE.CylinderGeometry(rt, rb, h, seg), mat, x, y, z, o); }
  sphere(r, mat, x, y, z, o, ws = 14, hs = 10) { return this.add(new THREE.SphereGeometry(r, ws, hs), mat, x, y, z, o); }
  flush() {
    for (const e of this.groups.values()) {
      const geo = mergeGeometries(e.geos.map(g => { if (!g.attributes.uv) g.setAttribute('uv', new THREE.Float32BufferAttribute(new Float32Array(g.attributes.position.count * 2), 2)); return g; }));
      const m = new THREE.Mesh(geo, e.mat); m.castShadow = e.cast; m.receiveShadow = true; this.parent.add(m);
      e.geos.forEach(g => g.dispose());
    }
    this.groups.clear();
  }
}
function mesh(geo, mat, x, y, z, parent, { rx = 0, ry = 0, rz = 0, cast = true, receive = true } = {}) {
  const m = new THREE.Mesh(geo, mat); m.position.set(x, y, z); m.rotation.set(rx, ry, rz, 'YXZ');
  m.castShadow = cast; m.receiveShadow = receive; parent.add(m); return m;
}

// bake a static group's meshes into one mesh per material (world space); `keep` stay as they are
function freeze(group, root, keep = []) {
  group.updateWorldMatrix(true, true);
  const by = new Map();
  group.traverse((o) => {
    if (!o.isMesh || keep.includes(o) || Array.isArray(o.material) || o.layers.mask !== 1) return;
    const key = o.material.uuid + (o.castShadow ? 'c' : 'n') + (o.geometry.index ? 'i' : 'n');
    let e = by.get(key); if (!e) by.set(key, e = { mat: o.material, cast: o.castShadow, src: [] });
    e.src.push(o);
  });
  for (const e of by.values()) {
    if (e.src.length < 2) continue;
    const geos = e.src.map((o) => {
      const g = o.geometry.clone();
      if (!g.attributes.uv) g.setAttribute('uv', new THREE.Float32BufferAttribute(new Float32Array(g.attributes.position.count * 2), 2));
      return g.applyMatrix4(o.matrixWorld);
    });
    const m = new THREE.Mesh(mergeGeometries(geos), e.mat); m.castShadow = e.cast; m.receiveShadow = true; root.add(m);
    geos.forEach(g => g.dispose());
    e.src.forEach(o => o.parent.remove(o));
  }
}

// ---------------------------------------------------------------- people (careers-page people:
// small faceless heads, long limbs, flat colours, skin in whatever colour the brand book said)
const SKIN = ['#b7a6ff', '#e89a78', '#7a5444', '#f2c7a5', '#8f7cf0'];
// One silhouette for everyone: a lathe-turned torso (shoulders that taper to a waist, then hips),
// the neck sunk into it and the head sunk onto the neck (no gaps), arms hung from inside the
// shoulder line, sleeves to the wrist, a hair cap, a lanyard as the only detail. Flat, faceless,
// meant for mid distance and from behind.
const TORSO_PROFILE = [[0, -0.05], [0.13, -0.05], [0.148, 0.02], [0.142, 0.13], [0.125, 0.25], [0.142, 0.37], [0.166, 0.48], [0.176, 0.54], [0.16, 0.6], [0.115, 0.64], [0.05, 0.665], [0, 0.67]].map(([x, y]) => new THREE.Vector2(x, y));
const G = {
  torso: (() => { const g = new THREE.LatheGeometry(TORSO_PROFILE, 18); g.scale(1, 1, 0.68); g.computeVertexNormals(); return g; })(),
  neck: new THREE.CylinderGeometry(0.04, 0.046, 0.13, 10),
  head: (() => { const g = new THREE.SphereGeometry(0.1, 18, 12); g.scale(0.92, 1.1, 0.96); return g; })(),
  cap: new THREE.SphereGeometry(0.106, 18, 10, 0, Math.PI * 2, 0, Math.PI * 0.55),
  bun: new THREE.SphereGeometry(0.052, 12, 8),
  long: (() => { const g = new THREE.CapsuleGeometry(0.085, 0.14, 4, 12); g.scale(1.15, 1, 0.55); return g; })(),
  upper: new THREE.CapsuleGeometry(0.046, 0.24, 4, 10),
  fore: new THREE.CapsuleGeometry(0.042, 0.2, 4, 10),
  hand: new THREE.SphereGeometry(0.044, 10, 8),
  leg: new THREE.CylinderGeometry(0.068, 0.052, 0.86, 12),
  thigh: new THREE.CylinderGeometry(0.07, 0.064, 0.44, 12),
  shin: new THREE.CylinderGeometry(0.058, 0.05, 0.44, 12),
  shoe: (() => { const g = new THREE.CapsuleGeometry(0.045, 0.1, 4, 8); g.rotateX(Math.PI / 2); g.scale(1.05, 0.7, 1); return g; })(),
  strap: new THREE.TorusGeometry(0.085, 0.007, 4, 20, Math.PI * 1.25),
  badge: new THREE.PlaneGeometry(0.05, 0.068),
};
export function makePerson({ skin = SKIN[0], top = K.coral, bottom = K.ink, hair = K.ink, shoes = '#ffffff', pose = 'stand', hairStyle = 'short', lanyard = K.coral } = {}) {
  const P = new THREE.Group();
  const M = { skin: flat(skin), top: flat(top), bottom: flat(bottom), hair: flat(hair), shoes: flat(shoes) };
  const add = (geo, m, x, y, z, parent = P, o) => mesh(geo, m, x, y, z, parent, o);
  const seated = pose === 'sit' || pose === 'beanbag';
  const hip = pose === 'beanbag' ? 0.32 : seated ? 0.48 : 0.88;
  if (!seated) {
    for (const s of [-1, 1]) { add(G.leg, M.bottom, s * 0.075, 0.47, 0); add(G.shoe, M.shoes, s * 0.078, 0.032, 0.035); }
  } else {
    const kneeZ = pose === 'beanbag' ? 0.36 : 0.4, kneeY = pose === 'beanbag' ? 0.42 : hip;
    for (const s of [-1, 1]) {
      const th = add(G.thigh, M.bottom, s * 0.08, (hip + kneeY) / 2 + 0.02, kneeZ / 2, P, { rx: Math.atan2(kneeZ, kneeY - hip) });
      th.scale.y = (Math.hypot(kneeZ, kneeY - hip) + 0.1) / 0.44;
      const sh = add(G.shin, M.bottom, s * 0.08, kneeY / 2, kneeZ); sh.scale.y = kneeY / 0.44;
      add(G.shoe, M.shoes, s * 0.082, 0.032, kneeZ + 0.06);
    }
  }
  const torso = new THREE.Group(); torso.position.set(0, hip, 0); P.add(torso);
  add(G.torso, M.top, 0, 0, 0, torso);
  // the lanyard and its badge (the only detail)
  if (lanyard) {
    const st = add(G.strap, flat(lanyard), 0, 0.6, 0.02, torso, { rx: 1.25, rz: -Math.PI * 0.125 }); st.scale.set(1, 0.72, 1); st.castShadow = false;
    add(G.badge, flat(0xffffff), 0, 0.44, 0.116, torso, { rx: -0.12, cast: false });
  }
  const arms = [];
  for (const s of [-1, 1]) {
    const sh = new THREE.Group(); sh.position.set(s * 0.15, 0.545, 0); torso.add(sh);
    const upper = add(G.upper, M.top, 0, -0.14, 0, sh);
    const elbow = new THREE.Group(); elbow.position.set(0, -0.29, 0); sh.add(elbow);
    add(G.fore, M.top, 0, -0.12, 0, elbow);
    add(G.hand, M.skin, 0, -0.27, 0, elbow);
    sh.rotation.z = s * 0.1; arms.push({ sh, elbow, upper });
  }
  const neck = new THREE.Group(); neck.position.set(0, 0.6, 0); torso.add(neck);
  add(G.neck, M.skin, 0, 0.06, 0, neck);
  add(G.head, M.skin, 0, 0.2, 0, neck);
  add(G.cap, M.hair, 0, 0.215, -0.012, neck, { rx: -0.3 });
  if (hairStyle === 'bun') add(G.bun, M.hair, 0, 0.3, -0.07, neck);
  if (hairStyle === 'long') add(G.long, M.hair, 0, 0.13, -0.06, neck);
  P.userData = { torso, arms, neck, hip, M };
  return P;
}
// arm poses: angles at the shoulder (x forward/back, z out) and the elbow
export function poseArms(P, pose, t = 0) {
  const { arms } = P.userData;
  const set = (i, sx, sz, ex) => { arms[i].sh.rotation.x = sx; arms[i].sh.rotation.z = (i ? 1 : -1) * sz; arms[i].elbow.rotation.x = ex; };
  if (pose === 'type') { const k = Math.sin(t * 11) * 0.06, k2 = Math.sin(t * 13 + 1) * 0.06; set(0, -0.7 + k, 0.12, -0.9); set(1, -0.7 + k2, 0.12, -0.9); }
  else if (pose === 'laptop') { set(0, -0.55, 0.2, -1.2); set(1, -0.55, 0.2, -1.2); }
  else if (pose === 'cup') { const s = Math.max(0, Math.sin(t * 0.7)) ** 6; set(0, -0.2, 0.1, -0.4); set(1, -0.5 - s * 0.6, 0.1, -1.5 - s * 0.6); }
  else if (pose === 'wave') { set(0, -0.2, 0.1, -0.4); set(1, -0.3, 1.9 + Math.sin(t * 9) * 0.25, -0.5); }
  else if (pose === 'fan') { set(0, -0.2, 0.1, -0.4); set(1, -1.2, 0.3 + Math.sin(t * 14) * 0.4, -0.9); }
  else if (pose === 'talk') { const s = Math.sin(t * 3); set(0, -0.3 + s * 0.15, 0.2, -1.0 - s * 0.3); set(1, -0.25, 0.12, -0.5); }
  else if (pose === 'chicken') { set(0, -0.2, 0.1, -0.4); set(1, -0.9, 0.15, -1.2); }
  else { set(0, 0.05, 0.12, -0.1); set(1, 0.05, 0.12, -0.1); }
}

// ---------------------------------------------------------------- the set
export async function buildSet(scene, screenTexture, y = noYield) {
  const R = { t: 0 };
  const room = new THREE.Group(); scene.add(room); R.room = room;
  const B = new Batch(room);
  scene.background = new THREE.Color('#f3ece0');

  const mat = {
    floor: flat(0xffffff, { map: T.floorTex() }),
    wall: flat(0xffffff, { map: T.wallTex(K.white) }),
    ceil: flat(0xf5f2ec),
    deskTop: flat(0xf7f5f0), birch: flat(K.birch), black: flat(0x2b2d3a), steel: flat(K.steel), white: flat(0xf3efe8),
    mullion: flat(0x2a2b3a), duct: flat(0xd9dbe2), led: basic(0xfffaf0),
    sage: flat(K.sage), coral: flat(K.coral), butter: flat(K.butter), mustard: flat(K.mustard), peri: flat(K.peri), lilac: flat(K.lilac), teal: flat(0x3fb6a8),
    leaf: flat(K.leaf), leaf2: flat(0x5cae84), moss: flat(K.moss), pot: flat(0xd9774f), potW: flat(0xf3efe8), soil: flat(0x5a4636),
    card: flat(0xd2a877), card2: flat(0xc49a66), tape: flat(0xe8d6a8), green: flat(0x2e8a5a), char: flat(K.char), ink: flat(K.ink),
    monitor: flat(0x23233a), monBack: flat(0xdedfe6), glassish: flat(0xdfe8f2),
  };

  await y();
  // ---------------------------------------------------------------- shell
  const W = X_RIGHT - X_LEFT, D = Z_BACK - Z_FAR, cx = (X_LEFT + X_RIGHT) / 2, cz = (Z_FAR + Z_BACK) / 2;
  mat.floor.map.repeat.set(W / 1.5, D / 1.5);
  const floor = mesh(new THREE.PlaneGeometry(W, D), mat.floor, cx, 0, cz, room, { rx: -Math.PI / 2, cast: false });
  const ceil = mesh(new THREE.PlaneGeometry(W, D), mat.ceil, cx, CEIL, cz, room, { rx: Math.PI / 2, cast: false });
  mat.wall.map.repeat.set(4, 2);
  // the right wall, in three pieces round the lift opening (the car shows through when it opens)
  const wallPiece = (z0, z1, y0, y1, m, inset = 0) => mesh(new THREE.PlaneGeometry(z1 - z0, y1 - y0), m, X_RIGHT - inset, (y0 + y1) / 2, (z0 + z1) / 2, room, { ry: -Math.PI / 2, cast: false });
  const LO0 = LIFT.z - LIFT.w / 2, LO1 = LIFT.z + LIFT.w / 2, LOH = 2.18;
  wallPiece(Z_FAR, LO0, 0, CEIL, mat.wall); wallPiece(LO1, Z_BACK, 0, CEIL, mat.wall); wallPiece(LO0, LO1, LOH, CEIL, mat.wall);
  const back = mesh(new THREE.PlaneGeometry(W, CEIL), mat.wall, cx, CEIL / 2, Z_BACK, room, { ry: Math.PI, cast: false });
  // the left wall is solid just behind the dev (the glass stops at z = 0.6)
  const lw = mesh(new THREE.PlaneGeometry(Z_BACK - 0.6, CEIL), mat.wall, X_LEFT, CEIL / 2, (Z_BACK + 0.6) / 2, room, { ry: Math.PI / 2, cast: false });
  B.box(0.02, 0.08, D, mat.black, X_RIGHT - 0.01, 0.04, cz, { cast: false });
  // the head beam above the glass and the sill (the sun has to come in under the beam)
  B.box(W, 0.18, 0.2, mat.white, cx, CEIL - 0.09, Z_FAR);
  B.box(0.2, 0.18, 0.6 - Z_FAR, mat.white, X_LEFT, CEIL - 0.09, (0.6 + Z_FAR) / 2);
  B.box(W, 0.06, 0.12, mat.mullion, cx, 0.03, Z_FAR + 0.02);
  B.box(0.12, 0.06, 0.6 - Z_FAR, mat.mullion, X_LEFT + 0.02, 0.03, (0.6 + Z_FAR) / 2);
  for (let x = X_LEFT; x <= X_RIGHT + 0.01; x += W / 6) B.box(0.06, CEIL, 0.1, mat.mullion, x, CEIL / 2, Z_FAR);
  for (let z = Z_FAR; z <= 0.61; z += (0.6 - Z_FAR) / 5) B.box(0.1, CEIL, 0.06, mat.mullion, X_LEFT, CEIL / 2, z);
  // a structural column at the corner of the glass, in white
  B.box(0.36, CEIL, 0.36, mat.white, X_LEFT + 0.18, CEIL / 2, 0.6 + 0.18);

  // the view (sky, the buildings across the street, park trees), redrawn per time of day
  R.skyTex = T.skyTex('day');
  const skyR = 22, skyH = 16;
  R.skyMat = basic(0xffffff, { map: R.skyTex, side: THREE.BackSide, fog: false });
  const sky = new THREE.Mesh(new THREE.CylinderGeometry(skyR, skyR, skyH, 72, 1, true, Math.PI - 0.82, Math.PI / 2 + 1.2), R.skyMat);
  sky.position.set(-1, 1.2 + 0.62 * skyH - skyH / 2, -1); room.add(sky); R.sky = sky;
  // glass: a whisper of blue and a few shine strokes (no shadows, no lines)
  const glassMat = basic(0xcfe0ff, { transparent: true, opacity: 0.06, depthWrite: false });
  mesh(new THREE.PlaneGeometry(W, CEIL), glassMat, cx, CEIL / 2, Z_FAR + 0.01, room, { cast: false, receive: false });
  mesh(new THREE.PlaneGeometry(0.6 - Z_FAR, CEIL), glassMat, X_LEFT + 0.01, CEIL / 2, (0.6 + Z_FAR) / 2, room, { ry: Math.PI / 2, cast: false, receive: false });
  const shine = T.canvasTex(128, 256, (g) => { g.strokeStyle = '#ffffff'; g.lineCap = 'round'; g.lineWidth = 7; g.beginPath(); g.moveTo(24, 180); g.lineTo(90, 50); g.stroke(); g.lineWidth = 3; g.beginPath(); g.moveTo(48, 196); g.lineTo(108, 76); g.stroke(); });
  const shineMat = basic(0xffffff, { map: shine, transparent: true, opacity: 0.35, depthWrite: false, fog: false });
  R.shines = [];
  [[-2.4, 1.5], [0.9, 1.6], [2.6, 1.3]].forEach(([x, y]) => R.shines.push(mesh(new THREE.PlaneGeometry(1.0, 2.0), shineMat, x, y, Z_FAR + 0.03, room, { cast: false, receive: false })));
  [[-5.6], [-2.2]].forEach(([z]) => R.shines.push(mesh(new THREE.PlaneGeometry(1.0, 2.0), shineMat, X_LEFT + 0.03, 1.5, z, room, { ry: Math.PI / 2, cast: false, receive: false })));

  await y();
  // ---------------------------------------------------------------- ceiling: ducts, linear lights, felt pendants
  for (const x of [-2.6, 1.1]) {
    B.cyl(0.22, 0.22, D - 0.2, mat.duct, x, CEIL - 0.34, cz, 18, { rx: Math.PI / 2, cast: false });
    for (let z = Z_FAR + 1; z < Z_BACK; z += 2.2) B.cyl(0.235, 0.235, 0.05, mat.steel, x, CEIL - 0.34, z, 18, { rx: Math.PI / 2, cast: false });
    for (let z = Z_FAR + 1.6; z < Z_BACK; z += 2.2) B.box(0.01, 0.3, 0.01, mat.black, x, CEIL - 0.06, z, { cast: false });
  }
  // linear LED bars (their glow: a basic material the lights switch)
  R.strips = [];
  const stripGeo = new THREE.BoxGeometry(0.06, 0.04, 2.6);
  [[-1.4, -1.2], [-1.4, -4.6], [0.0, -1.2], [0.0, -4.6], [-3.6, -3.2], [2.4, -2.2]].forEach(([x, z], i) => {
    const s = mesh(stripGeo, mat.led.clone(), x, CEIL - 0.45, z, room, { cast: false, receive: false });
    B.box(0.003, 0.43, 0.003, mat.black, x, CEIL - 0.22, z - 1.1, { cast: false }); B.box(0.003, 0.43, 0.003, mat.black, x, CEIL - 0.22, z + 1.1, { cast: false });
    s.userData.night = i === 1 || i === 3;   // the cleaning lights: the centre aisle stays on at night
    R.strips.push(s);
  });
  // felt dome pendants over the pods, in brand colours
  R.pendants = [];
  const domeGeo = new THREE.SphereGeometry(0.28, 20, 10, 0, Math.PI * 2, 0, Math.PI / 2);
  [[-0.7, -3.05, mat.coral], [-2.75, -3.3, mat.butter]].forEach(([x, z, m]) => {
    mesh(domeGeo, m, x, 2.25, z, room, { cast: false });
    B.cyl(0.004, 0.004, CEIL - 2.5, mat.black, x, (CEIL + 2.5) / 2, z, 4, { cast: false });
    const bulb = mesh(new THREE.CircleGeometry(0.2, 18), basic(0xfff3d6), x, 2.249, z, room, { rx: Math.PI / 2, cast: false, receive: false });
    R.pendants.push(bulb);
  });

  await y();
  // ---------------------------------------------------------------- desks
  // a sit-stand desk: white top, birch edge, black T-frame; h = top height
  const deskGeo = (x, z, ry, h = DESK_Y, { w = 1.4, d = 0.75, monitor = true, panel = true, felt = true, screen = null } = {}) => {
    const base = mat4(x, 0, z, { ry });
    B.box(w, 0.028, d, mat.deskTop, 0, h - 0.014, 0, { base });
    B.box(w, 0.012, 0.012, mat.birch, 0, h - 0.02, d / 2, { base });
    for (const s of [-1, 1]) {
      B.box(0.07, h - 0.06, 0.07, mat.black, s * (w / 2 - 0.12), (h - 0.06) / 2 + 0.03, -0.05, { base });
      B.box(0.08, 0.03, d - 0.08, mat.black, s * (w / 2 - 0.12), 0.015, -0.05, { base });
      if (h > 0.9) B.box(0.055, h - 0.5, 0.055, mat.steel, s * (w / 2 - 0.12), (h - 0.5) / 2 + 0.25, -0.05, { base });
    }
    B.box(w - 0.3, 0.05, 0.05, mat.black, 0, h - 0.06, -0.05, { base });
    if (panel) B.box(0.09, 0.022, 0.04, mat.black, w / 2 - 0.2, h - 0.04, d / 2 - 0.01, { base });
    // a privacy screen in felt on the far edge
    if (felt) B.box(w, 0.36, 0.03, mat.sage, 0, h + 0.15, -d / 2 + 0.015, { base });
    if (monitor) {
      // a monitor on an arm: clamp, pole, arm, panel
      B.cyl(0.018, 0.018, 0.42, mat.steel, 0.35, h + 0.21, -d / 2 + 0.09, 8, { base });
      B.box(0.03, 0.03, 0.22, mat.steel, 0.25, h + 0.4, -d / 2 + 0.18, { base, ry: 0.6 });
      B.box(0.58, 0.35, 0.02, mat.monBack, 0.05, h + 0.4, -d / 2 + 0.27, { base });
      B.box(0.58, 0.35, 0.012, mat.monitor, 0.05, h + 0.4, -d / 2 + 0.286, { base });
      if (screen) { const m = mesh(new THREE.PlaneGeometry(0.55, 0.32), basic(0xffffff, { map: screen }), 0, 0, 0, room, { cast: false }); m.matrixAutoUpdate = false; m.matrix.copy(base).multiply(mat4(0.05, h + 0.4, -d / 2 + 0.296)); }
    }
    return base;
  };
  const chair = (x, z, ry, { tilt = 0, color = mat.char } = {}) => {
    const base = mat4(x, 0, z, { ry, rz: tilt });
    for (let i = 0; i < 5; i++) { const a = i / 5 * Math.PI * 2; B.box(0.3, 0.03, 0.05, mat.black, Math.cos(a) * 0.15, 0.05, Math.sin(a) * 0.15, { base, ry: -a }); B.sphere(0.03, mat.black, Math.cos(a) * 0.3, 0.03, Math.sin(a) * 0.3, { base }, 6, 4); }
    B.cyl(0.025, 0.025, 0.36, mat.steel, 0, 0.24, 0, 8, { base });
    B.box(0.48, 0.08, 0.46, color, 0, 0.46, 0, { base });
    B.box(0.44, 0.5, 0.06, color, 0, 0.8, 0.24, { base, rx: -0.12 });
  };
  const potPlant = (x, z, { s = 1, y = 0, pot = mat.potW, kind = 'fig' } = {}) => {
    B.cyl(0.17 * s, 0.13 * s, 0.34 * s, pot, x, y + 0.17 * s, z, 16);
    B.cyl(0.16 * s, 0.16 * s, 0.01, mat.soil, x, y + 0.335 * s, z, 16, { cast: false });
    if (kind === 'fig') {
      B.cyl(0.015 * s, 0.02 * s, 0.9 * s, mat.soil, x, y + 0.75 * s, z, 6);
      for (let i = 0; i < 14; i++) {
        const a = rnd() * Math.PI * 2, hgt = y + (0.75 + rnd() * 0.75) * s, r = (0.12 + rnd() * 0.22) * s;
        const leafG = new THREE.SphereGeometry(0.11 * s, 10, 6); leafG.scale(1, 0.25, 0.75);
        B.add(leafG, i % 3 ? mat.leaf : mat.leaf2, x + Math.cos(a) * r, hgt, z + Math.sin(a) * r, { ry: -a, rz: 0.4 + rnd() * 0.5 });
      }
    } else if (kind === 'snake') {
      for (let i = 0; i < 7; i++) { const a = i / 7 * Math.PI * 2; const lg = new THREE.ConeGeometry(0.035 * s, (0.45 + rnd() * 0.25) * s, 4); lg.scale(1, 1, 0.3); B.add(lg, i % 2 ? mat.leaf : mat.moss, x + Math.cos(a) * 0.05 * s, y + 0.34 * s + 0.25 * s, z + Math.sin(a) * 0.05 * s, { ry: a, rx: Math.cos(a) * 0.15, rz: Math.sin(a) * 0.15 }); }
    } else {
      for (let i = 0; i < 9; i++) { const a = rnd() * Math.PI * 2; const lg = new THREE.SphereGeometry(0.09 * s, 10, 6); lg.scale(1, 0.3, 0.6); B.add(lg, i % 2 ? mat.leaf : mat.leaf2, x + Math.cos(a) * 0.12 * s, y + (0.4 + rnd() * 0.25) * s, z + Math.sin(a) * 0.12 * s, { ry: -a, rz: 0.6 }); }
    }
  };

  // the dev's desk (by hand, below) + the pod: opposite (the birthday desk), left (the huddle), left-opposite (standing)
  deskGeo(0, -1.0, Math.PI, DESK_Y, { monitor: false, felt: false });            // the birthday desk, nobody at it
  deskGeo(1.45, -0.25, 0, DESK_Y, { monitor: false, felt: false });              // the huddle desk (its monitor is a live mesh)
  deskGeo(1.45, -1.0, Math.PI, 1.08, { felt: false });                           // a standing desk, raised
  chair(0.2, -1.6, -0.3, { color: mat.peri });
  // pod B: the next row, back to back; one raised, one sitting
  deskGeo(-0.7, -2.7, 0, DESK_Y, { screen: T.codeTex(0) }); deskGeo(-0.7, -3.45, Math.PI, 1.1, { screen: T.codeTex(1) });
  chair(-0.75, -2.05, 0.15);
  // monitor screens on the pod-B desks (we see their backs mostly; the ones facing us glow a little)
  // plants on desks
  potPlant(-1.0, -2.75, { s: 0.45, y: DESK_Y, kind: 'snake', pot: mat.pot });
  potPlant(0.45, -0.95, { s: 0.42, y: DESK_Y, kind: 'bush', pot: mat.potW });

  await y();
  // ---------------------------------------------------------------- the dev's desk (by hand)
  const dev = new THREE.Group(); room.add(dev); R.dev = dev;
  deskGeo(0, -0.245, 0, DESK_Y, { monitor: false, panel: false, felt: false });
  // the height panel, with its little display ("74.0"), on the front right edge
  const panelTex = T.canvasTex(128, 48, (g, w, h) => { g.fillStyle = '#1b1b2c'; g.fillRect(0, 0, w, h); T.text(g, '74.0', w * 0.4, h * 0.75, 30, { color: '#7df0c0', align: 'center', font: 'ui-monospace, monospace', weight: 700 }); g.fillStyle = '#5a5a7a'; g.fillRect(w * 0.75, 12, 10, 8); g.fillRect(w * 0.75, 28, 10, 8); });
  mesh(new THREE.BoxGeometry(0.12, 0.02, 0.045), [mat.black, mat.black, flat(0xffffff, { map: panelTex }), mat.black, mat.black, mat.black], 0.5, DESK_Y - 0.035, 0.128, dev, { rx: 0.2 });
  // the laptop (same build as the other scenes, so the locked shot fits): silver
  const lap = new THREE.Group(); lap.position.set(0, DESK_Y, -0.12); dev.add(lap);
  const shell = flat(0xc9ccd6);
  mesh(new THREE.BoxGeometry(0.34, 0.018, 0.23), shell, 0, 0.009, 0, lap);
  const keysTex = T.canvasTex(300, 110, (gg, w, h) => {
    gg.fillStyle = '#2a2b3a'; gg.fillRect(0, 0, w, h); gg.fillStyle = '#4a4c62';
    for (let r = 0; r < 5; r++) for (let c = 0; c < 14; c++) { const kw = r === 4 && c > 3 && c < 9 ? 0 : 17; if (kw) gg.fillRect(4 + c * 21 + (r % 2) * 5, 5 + r * 21, kw, 16); }
    gg.fillRect(4 + 4 * 21, 5 + 4 * 21, 21 * 5 - 4, 16);
  });
  const kb = flat(0x2a2b3a);
  mesh(new THREE.BoxGeometry(0.3, 0.002, 0.11), [kb, kb, flat(0xffffff, { map: keysTex }), kb, kb, kb], 0, 0.019, -0.03, lap);
  mesh(new THREE.BoxGeometry(0.11, 0.001, 0.065), flat(0xb5b8c4), 0, 0.019, 0.07, lap);
  const lid = new THREE.Group(); lid.position.set(0, 0.018, -0.115); lid.rotation.x = -0.24; lap.add(lid);
  mesh(new THREE.BoxGeometry(0.34, 0.225, 0.008), shell, 0, 0.1125, -0.004, lid);
  mesh(new THREE.BoxGeometry(0.33, 0.215, 0.001), flat(0x15151f), 0, 0.1125, 0.0005, lid, { cast: false });
  const sw = 0.31, sh = sw / 1.6;
  const screen = new THREE.Mesh(new THREE.PlaneGeometry(sw, sh), new THREE.MeshBasicMaterial({ map: screenTexture, toneMapped: false, fog: false }));
  screen.position.set(0, 0.112, 0.0012); screen.layers.enable(SCREEN_LAYER); lid.add(screen);
  R.screen = screen; R.lid = lid;
  // a sticker on the palm rest
  mesh(new THREE.CircleGeometry(0.014, 16), flat(0xffffff, { map: T.canvasTex(64, 64, (g, w, h) => { g.fillStyle = K.coral; g.beginPath(); g.arc(32, 32, 31, 0, Math.PI * 2); g.fill(); T.text(g, '10x', 32, 41, 24, { color: '#fff', align: 'center' }); }) }), -0.12, 0.0185, 0.07, lap, { rx: -Math.PI / 2, rz: 0.3, cast: false });

  // an earbuds case, open, one bud missing (it's in the dev's ear, presumably; or in the sofa)
  const pods = new THREE.Group(); pods.position.set(-0.3, DESK_Y, 0.03); pods.rotation.y = 0.5; dev.add(pods);
  const podW = flat(0xf8f8fb);
  const caseG = new THREE.CapsuleGeometry(0.018, 0.024, 4, 12); caseG.rotateZ(Math.PI / 2); caseG.scale(1, 1.05, 0.62);
  mesh(caseG, podW, 0, 0.019, 0, pods);
  const lidP = new THREE.Group(); lidP.position.set(0, 0.026, -0.011); lidP.rotation.x = -1.9; pods.add(lidP);
  const capG = new THREE.CapsuleGeometry(0.018, 0.024, 4, 12, 1); capG.rotateZ(Math.PI / 2); capG.scale(1, 0.35, 0.62);
  mesh(capG, podW, 0, 0, 0.011, lidP);
  mesh(new THREE.SphereGeometry(0.008, 10, 8), podW, -0.012, 0.03, 0.002, pods);
  mesh(new THREE.CircleGeometry(0.007, 10), flat(0x1b1b2c), 0.012, 0.0302, 0.002, pods, { rx: -Math.PI / 2, cast: false });

  // the dev's phone, face up (it lights up when the boss writes)
  R.phoneTex = T.phoneTex(0); R.phoneLitTex = T.phoneTex(1, 'Boss: quick one');
  R.phone = mesh(new THREE.BoxGeometry(0.075, 0.008, 0.155), [mat.char, mat.char, basic(0xffffff, { map: R.phoneTex }), mat.char, mat.char, mat.char], -0.42, DESK_Y + 0.004, -0.1, dev, { ry: 0.25 });
  // a company notebook and a lanyard
  B.box(0.15, 0.012, 0.21, flat(K.indigo), -0.5, DESK_Y + 0.006, 0.06, { ry: -0.2 });
  mesh(new THREE.PlaneGeometry(0.1, 0.03), flat(0xffffff, { map: T.signTex([['ONBOARDING', 150, 120]], { w: 1024, h: 256, bg: K.indigo, fg: '#ffffff' }) }), -0.5, DESK_Y + 0.0125, 0.03, dev, { rx: -Math.PI / 2, rz: -0.2, cast: false });

  // the flat white (smoking: it steams) on a coaster
  const cup = new THREE.Group(); cup.position.set(0.3, DESK_Y, 0.02); dev.add(cup); R.cup = cup;
  mesh(new THREE.CylinderGeometry(0.06, 0.06, 0.006, 20), flat(K.birch), 0, 0.003, 0, cup);
  mesh(new THREE.CylinderGeometry(0.042, 0.03, 0.075, 20), flat(0xf6f2ea), 0, 0.0435, 0, cup);
  const latte = T.canvasTex(128, 128, (g, w, h) => { g.fillStyle = '#b07a4a'; g.beginPath(); g.arc(64, 64, 64, 0, Math.PI * 2); g.fill(); g.fillStyle = '#f6e6cf'; g.beginPath(); g.moveTo(64, 98); g.bezierCurveTo(14, 60, 40, 22, 64, 48); g.bezierCurveTo(88, 22, 114, 60, 64, 98); g.fill(); });
  mesh(new THREE.CircleGeometry(0.038, 20), flat(0xffffff, { map: latte }), 0, 0.0782, 0, cup, { rx: -Math.PI / 2, cast: false });
  const handle = new THREE.Mesh(new THREE.TorusGeometry(0.018, 0.006, 6, 12, Math.PI), flat(0xf6f2ea)); handle.position.set(0.045, 0.045, 0); handle.rotation.z = -Math.PI / 2; cup.add(handle);
  const steamTex = T.steamTex();
  R.steam = [];
  for (let i = 0; i < 3; i++) {
    const s = new THREE.Mesh(new THREE.PlaneGeometry(0.05, 0.13), basic(0xffffff, { map: steamTex, transparent: true, depthWrite: false, fog: false }));
    dev.add(s); R.steam.push({ m: s, age: i * 0.9, life: 2.7, side: i - 1 });
  }

  // the desk plant (droop): a pothos in a terracotta pot, trailing over the edge
  const plant = new THREE.Group(); plant.position.set(0.56, DESK_Y, -0.44); dev.add(plant); R.plant = plant;
  mesh(new THREE.CylinderGeometry(0.075, 0.058, 0.12, 16), mat.pot, 0, 0.06, 0, plant);
  mesh(new THREE.CylinderGeometry(0.07, 0.07, 0.005, 16), mat.soil, 0, 0.118, 0, plant, { cast: false });
  R.leaves = [];
  const leafGeo = new THREE.SphereGeometry(0.034, 10, 6); leafGeo.scale(1, 0.22, 0.72); leafGeo.translate(0.04, 0, 0);
  const vineMat = [flat(0x4caa6e), flat(0x6cc08a), flat(0x3f9b6b)];
  for (let v = 0; v < 6; v++) {
    const a = v / 6 * Math.PI * 2 + 0.3;
    const stem = new THREE.Group(); stem.position.set(Math.cos(a) * 0.03, 0.12, Math.sin(a) * 0.03); stem.rotation.set(0, -a, 0, 'YXZ'); plant.add(stem);
    for (let k = 0; k < 4; k++) {
      const pivot = new THREE.Group(); pivot.position.set(0.02 + k * 0.035, 0.02 - k * k * 0.006, 0); stem.add(pivot);
      const lf = new THREE.Mesh(leafGeo, vineMat[(v + k) % 3]); lf.visible = false; lf.rotation.set(0.3 * (k % 2 ? 1 : -1), 0, 0.5 - k * 0.1); pivot.add(lf);
      pivot.userData.base = 0.6 - k * 0.35; pivot.rotation.z = pivot.userData.base; R.leaves.push(pivot);
    }
  }
  // the leaves are templates: bakePlant() merges them (as posed) into one vertex-coloured mesh
  R.plantMesh = new THREE.Mesh(new THREE.BufferGeometry(), flat(0xffffff, { vertexColors: true })); R.plantMesh.castShadow = false; plant.add(R.plantMesh);
  const inv = new THREE.Matrix4(), col = new THREE.Color();
  R.bakePlant = () => {
    plant.updateWorldMatrix(true, true); inv.copy(plant.matrixWorld).invert();
    const geos = [];
    plant.traverse((o) => {
      if (!o.isMesh || o === R.plantMesh || o.parent === plant) return;
      const g = o.geometry.clone().applyMatrix4(new THREE.Matrix4().multiplyMatrices(inv, o.matrixWorld));
      col.copy(o.material.color); const n = g.attributes.position.count, c = new Float32Array(n * 3);
      for (let i = 0; i < n; i++) { c[i * 3] = col.r; c[i * 3 + 1] = col.g; c[i * 3 + 2] = col.b; }
      g.setAttribute('color', new THREE.BufferAttribute(c, 3)); geos.push(g);
    });
    R.plantMesh.geometry.dispose(); R.plantMesh.geometry = mergeGeometries(geos); geos.forEach(g => g.dispose());
  };
  // two dead leaves already on the desk
  for (let i = 0; i < 2; i++) mesh(leafGeo, flat(0xc7a65a), 0.42 + i * 0.05, DESK_Y + 0.003, -0.3 + i * 0.03, dev, { rz: 0, ry: rnd() * 6, cast: false });

  // cans state: cold brew cans and the branded water bottles, piling up round the laptop
  const canMat = [flat(0xffffff, { map: T.canTex('#1c1b2e', K.butter, 'COLD BREW') }), flat(0xb9bdc8), flat(0xb9bdc8)];
  const botMat = [flat(0xffffff, { map: T.bottleTex(K.indigo, '#ffffff', 'HYDR8') }), flat(0xf6f2ea), flat(0xf6f2ea)];
  const botMat2 = [flat(0xffffff, { map: T.bottleTex(K.coral, '#ffffff', 'SYNERGY') }), flat(0xf6f2ea), flat(0xf6f2ea)];
  R.cans = [];
  const slots = [[0.38, -0.36], [0.5, -0.62], [-0.32, -0.4], [0.5, -0.2], [-0.44, -0.62], [0.62, -0.06], [0.22, 0.1], [-0.62, -0.05], [0.47, 0.1], [-0.38, -0.26], [0.7, -0.3], [0.64, 0.08]];
  slots.forEach(([x, z], i) => {
    const g = new THREE.Group(); g.position.set(x, DESK_Y, z); dev.add(g);
    if (i % 3 === 1) { // a bottle: body, shoulder, cap
      mesh(new THREE.CylinderGeometry(0.03, 0.03, 0.17, 14), botMat[0].map && (i % 2 ? botMat2 : botMat), 0, 0.085, 0, g);
      mesh(new THREE.CylinderGeometry(0.014, 0.03, 0.03, 14), flat(0xf6f2ea), 0, 0.185, 0, g);
      mesh(new THREE.CylinderGeometry(0.015, 0.015, 0.02, 12), flat(K.ink), 0, 0.21, 0, g);
    } else {
      mesh(new THREE.CylinderGeometry(0.032, 0.032, 0.12, 14), canMat, 0, 0.06, 0, g);
    }
    g.rotation.y = rnd() * 6;
    if (i === 5 || i === 10) { g.rotation.z = Math.PI / 2; g.position.y = DESK_Y + 0.032; } // knocked over
    g.traverse(o => { if (o.isMesh) o.castShadow = o.receiveShadow = true; });
    g.visible = false; R.cans.push(g);
  });

  // butts state: sticky notes: sticking up off the lid's top edge, on the palm rest, then the desk
  const notes = [
    [K.butter, ['DONT', 'PUSH', 'FRI']], [K.peach, ['1:1', '@ 4?']], [K.mint, ['ship', 'it!!']], [K.lilac, ['ask', 'Priya']],
    [K.butter, ['fix', 'later']], [K.sky, ['PR', '#4021']], [K.peach, ['lunch?']], [K.mint, ['why', 'tho']],
  ];
  const nGeo = new THREE.PlaneGeometry(0.05, 0.05);
  R.butts = notes.map(([c, l], i) => {
    const m = new THREE.Mesh(nGeo, flat(0xffffff, { map: T.stickyTex(c, l, 26) }));
    m.castShadow = false; m.receiveShadow = true;
    if (i < 2) { m.position.set(i ? 0.118 : -0.1, 0.236 + i * 0.004, -0.0005); m.rotation.z = i ? -0.16 : 0.12; lid.add(m); }
    else if (i < 4) { m.rotation.set(-Math.PI / 2, 0, i === 2 ? 0.3 : -0.25); m.position.set(i === 2 ? -0.118 : 0.12, 0.0192, 0.074); m.scale.setScalar(0.9); lap.add(m); }
    else { m.rotation.set(-Math.PI / 2, 0, (rnd() - 0.5) * 0.8); m.position.set([-0.24, 0.2, -0.16, 0.12][i - 4], DESK_Y + 0.001 + i * 0.0002, [0.1, -0.02, -0.4, 0.12][i - 4]); dev.add(m); }
    m.visible = false; return m;
  });

  await y();
  // ---------------------------------------------------------------- the birthday desk (opposite): the sad sheet cake
  const cake = new THREE.Group(); cake.position.set(0.15, DESK_Y, -1.05); cake.rotation.y = 0.15; room.add(cake); R.cake = cake;
  mesh(new THREE.BoxGeometry(0.46, 0.012, 0.34), flat(0xe8e2f0), 0, 0.006, 0, cake);                       // the cake board
  const sponge = flat(0xf2d7a8), icing = flat(0xffd1e3);
  // what's left: an L of cake with the name eaten out of it
  const topMat = flat(0xffffff, { map: T.cakeTopTex() });
  const piece = (x, z, w, d) => {
    const g = new THREE.BoxGeometry(w, 0.06, d);
    // map the top face onto the right part of the whole-cake texture
    const uv = g.attributes.uv, ps = g.attributes.position;
    for (let i = 8; i < 12; i++) uv.setXY(i, (ps.getX(i) + x + 0.2) / 0.4, 1 - (ps.getZ(i) + z + 0.14) / 0.28);
    const m = new THREE.Mesh(g, [icing, icing, topMat, sponge, sponge, sponge]); m.position.set(x, 0.042, z); m.castShadow = m.receiveShadow = true; cake.add(m);
  };
  piece(-0.12, -0.03, 0.16, 0.22); piece(0.08, -0.1, 0.24, 0.08);
  // one candle, stuck in, never lit
  mesh(new THREE.CylinderGeometry(0.004, 0.004, 0.06, 6), flat(K.peri), -0.14, 0.1, -0.08, cake);
  // crumbs, a plastic knife, paper plates, a party hat on its side
  for (let i = 0; i < 7; i++) mesh(new THREE.BoxGeometry(0.01, 0.008, 0.01), sponge, 0.05 + rnd() * 0.15, 0.016, rnd() * 0.12, cake, { ry: rnd() * 3 });
  mesh(new THREE.BoxGeometry(0.15, 0.003, 0.015), flat(0xffffff), 0.16, 0.016, 0.08, cake, { ry: 0.5 });
  for (let i = 0; i < 4; i++) mesh(new THREE.CylinderGeometry(0.08, 0.07, 0.006, 18), flat(i % 2 ? 0xffffff : K.mint), -0.45 + i * 0.005, DESK_Y + 0.004 + i * 0.006, -0.95, room);
  const hatTex = T.canvasTex(64, 64, (g) => { for (let i = 0; i < 8; i++) { g.fillStyle = i % 2 ? K.coral : K.butter; g.fillRect(i * 8, 0, 8, 64); } });
  mesh(new THREE.ConeGeometry(0.05, 0.13, 14), flat(0xffffff, { map: hatTex }), 0.42, DESK_Y + 0.05, -0.9, room, { rz: 1.35, ry: 0.4 });
  // the card propped against the felt screen
  mesh(new THREE.PlaneGeometry(0.2, 0.14), flat(0xffffff, { map: T.signTex([['PLS TAKE', 70, 44], ['THE LAST', 120, 44], ['PIECE :)', 170, 44]], { w: 300, h: 210, bg: K.butter, r: 4 }) }), -0.22, DESK_Y + 0.07, -1.28, room, { rx: -0.15, cast: false });

  await y();
  // ---------------------------------------------------------------- the huddle desk (left): a live monitor, nobody there
  const hud = new THREE.Group(); hud.position.set(1.22, DESK_Y, -0.5); hud.rotation.y = -0.75; room.add(hud);
  B.cyl(0.02, 0.02, 0.44, mat.steel, 1.57, DESK_Y + 0.22, -0.56, 10);
  mesh(new THREE.BoxGeometry(0.62, 0.37, 0.01), mat.monitor, 0, 0.42, -0.005, hud);
  mesh(new THREE.BoxGeometry(0.62, 0.37, 0.02), mat.monBack, 0, 0.42, -0.02, hud);
  R.huddleTex = T.canvasTex(512, 300, (g, w, h) => T.drawHuddle(g, w, h, 0), { mip: true });
  R.huddleScr = mesh(new THREE.PlaneGeometry(0.59, 0.345), basic(0xffffff, { map: R.huddleTex, fog: false }), 0, 0.424, 0.001, hud, { cast: false });
  R.huddle = { t: -99, state: 0 };
  // their stuff: a jacket on the chair back, a half-eaten salad, a bike helmet
  B.box(0.42, 0.05, 0.32, flat(K.mustard), 1.9, DESK_Y + 0.025, 0.0, { ry: 0.4 });
  B.cyl(0.08, 0.06, 0.05, flat(0xffffff), 1.85, DESK_Y + 0.025, -0.12, 16);
  B.sphere(0.07, flat(0x6cc08a), 1.85, DESK_Y + 0.05, -0.12, {}, 10, 6);

  await y();
  // ---------------------------------------------------------------- right wall: the lift, the bike, the world clocks
  const wx = X_RIGHT - 0.005;
  // the lift lobby: a dark slate panel framing brushed-steel doors that meet at a centre seam,
  // steel jambs and sill, a call panel with up/down buttons, the floor display above, a steel car
  const lz = LIFT.z, lw2 = LIFT.w;
  const slate = flat(0x3b3f5c);
  wallPiece(lz - 1.05, LO0 - 0.09, 0, CEIL, slate, 0.004); wallPiece(LO1 + 0.09, lz + 1.05, 0, CEIL, slate, 0.004); wallPiece(LO0 - 0.09, LO1 + 0.09, LOH + 0.1, CEIL, slate, 0.004);
  const jamb = flat(0x9aa0b0);
  B.box(0.14, LOH + 0.1, 0.09, jamb, wx - 0.05, (LOH + 0.1) / 2, LO0 - 0.045);
  B.box(0.14, LOH + 0.1, 0.09, jamb, wx - 0.05, (LOH + 0.1) / 2, LO1 + 0.045);
  B.box(0.14, 0.1, lw2 + 0.18, jamb, wx - 0.05, LOH + 0.05, lz);
  B.box(0.16, 0.012, lw2 + 0.18, jamb, wx - 0.06, 0.006, lz, { cast: false });                       // the sill
  const car = new THREE.Group(); car.position.set(X_RIGHT + 0.75, 0, lz); room.add(car);
  mesh(new THREE.BoxGeometry(1.5, 2.2, 1.3), flat(0xc9cdd6, { side: THREE.BackSide }), 0, 1.1, 0, car, { cast: false });
  mesh(new THREE.PlaneGeometry(1.0, 1.3), basic(0xb9cbe6), 0.74, 1.35, 0, car, { ry: -Math.PI / 2, cast: false });   // the back-wall mirror
  mesh(new THREE.BoxGeometry(0.05, 0.04, 1.1), flat(0x8a90a0), 0.7, 0.95, 0, car, { cast: false });                  // handrail
  mesh(new THREE.PlaneGeometry(1.2, 1.0), basic(0xfff0d0), 0, 2.19, 0, car, { rx: Math.PI / 2, cast: false });      // ceiling light
  mesh(new THREE.PlaneGeometry(1.48, 1.28), flat(0x4a4d63), 0, 0.005, 0, car, { rx: -Math.PI / 2, cast: false });   // floor
  R.carLight = new THREE.PointLight(0xffe0b0, 0, 4, 1.6); R.carLight.position.set(X_RIGHT + 0.5, 2.0, lz); scene.add(R.carLight);
  const brushed = T.canvasTex(64, 256, (g, w, h) => { T.reseed(17); g.fillStyle = '#a9afbe'; g.fillRect(0, 0, w, h); for (let i = 0; i < 18; i++) { g.fillStyle = T.rnd() < 0.5 ? 'rgba(255,255,255,0.08)' : 'rgba(40,44,70,0.06)'; g.fillRect(T.rnd() * w, 0, 1, h); } g.fillStyle = 'rgba(255,255,255,0.18)'; g.fillRect(0, 0, w, 3); });
  const doorMat = flat(0xffffff, { map: brushed }), seamMat = flat(0x23243a);
  R.liftDoors = [-1, 1].map((s) => {
    const d = mesh(new THREE.BoxGeometry(0.03, LOH, lw2 / 2), doorMat, X_RIGHT + 0.02, LOH / 2, lz + s * lw2 / 4, room);   // just behind the wall: they slide into it
    mesh(new THREE.BoxGeometry(0.034, LOH, 0.01), seamMat, 0, 0, -s * (lw2 / 4 - 0.005), d, { cast: false });         // the centre seam
    return d;
  });
  // the call panel by the opening: up and down, the up one lights when somebody's coming
  B.box(0.02, 0.24, 0.11, jamb, wx - 0.01, 1.08, LO0 - 0.3, { cast: false });
  R.callUp = mesh(new THREE.CylinderGeometry(0.022, 0.022, 0.012, 16), basic(0x5a5e72), wx - 0.026, 1.13, LO0 - 0.3, room, { rz: Math.PI / 2, cast: false });
  R.callDn = mesh(new THREE.CylinderGeometry(0.022, 0.022, 0.012, 16), basic(0x5a5e72), wx - 0.026, 1.03, LO0 - 0.3, room, { rz: Math.PI / 2, cast: false });
  // the floor display, in a steel housing over the doors
  B.box(0.05, 0.17, 0.36, jamb, wx - 0.025, LOH + 0.27, lz, { cast: false });
  R.liftTex = T.canvasTex(128, 64, (g, w, h) => T.drawLift(g, w, h, 6, 0, 0), { mip: false });
  mesh(new THREE.PlaneGeometry(0.3, 0.15), basic(0xffffff, { map: R.liftTex, fog: false }), wx - 0.052, LOH + 0.27, lz, room, { ry: -Math.PI / 2, cast: false });
  R.lift = { t: -99, robot: false };
  // the exit sign over the lift (it glows at night)
  R.exitMat = basic(0xffffff, { map: T.signTex([['EXIT', 92, 76, { color: '#ffffff' }]], { w: 256, h: 128, bg: '#1fa86a', r: 10 }) });
  mesh(new THREE.PlaneGeometry(0.3, 0.15), R.exitMat, wx - 0.012, 2.78, lz, room, { ry: -Math.PI / 2, cast: false });
  // the road bike hung on the wall (nobody's ridden it since the offsite)
  const bike = new THREE.Group(); bike.position.set(wx - 0.18, 1.55, -0.85); bike.rotation.y = -Math.PI / 2; room.add(bike); R.bike = bike;
  const tyre = flat(0x24243a), rimM = flat(K.steel), frame = flat(K.coral);
  for (const s of [-1, 1]) {
    mesh(new THREE.TorusGeometry(0.33, 0.018, 8, 36), tyre, s * 0.5, 0, 0, bike);
    mesh(new THREE.TorusGeometry(0.3, 0.008, 6, 36), rimM, s * 0.5, 0, 0, bike);
    mesh(new THREE.CylinderGeometry(0.02, 0.02, 0.04, 10), rimM, s * 0.5, 0, 0, bike, { rx: Math.PI / 2 });
  }
  const tube = (a, b, r = 0.016) => { const d = new THREE.Vector3().subVectors(b, a); const m = mesh(new THREE.CylinderGeometry(r, r, d.length(), 8), frame, (a.x + b.x) / 2, (a.y + b.y) / 2, (a.z + b.z) / 2, bike); m.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), d.normalize()); return m; };
  const pR = new THREE.Vector3(-0.5, 0, 0), pF = new THREE.Vector3(0.5, 0, 0), pB = new THREE.Vector3(-0.05, -0.03, 0), pS = new THREE.Vector3(-0.17, 0.42, 0), pH = new THREE.Vector3(0.38, 0.4, 0);
  tube(pR, pB); tube(pB, pS); tube(pS, pR); tube(pS, pH); tube(pB, pH, 0.02); tube(pH, pF, 0.014);
  mesh(new THREE.BoxGeometry(0.2, 0.03, 0.06), flat(K.ink), -0.19, 0.47, 0, bike);
  mesh(new THREE.TorusGeometry(0.07, 0.012, 6, 14, Math.PI), flat(K.ink), 0.42, 0.43, 0, bike, { rz: Math.PI / 2, ry: Math.PI / 2 });
  B.box(0.06, 0.04, 0.2, mat.black, wx - 0.03, 1.9, -0.6); B.box(0.06, 0.04, 0.2, mat.black, wx - 0.03, 1.9, -1.1);
  // a framed print by the bike
  mesh(new THREE.PlaneGeometry(0.5, 0.66), flat(0xffffff, { map: T.posterTex() }), wx - 0.012, 1.55, -1.78, room, { ry: -Math.PI / 2, cast: false });
  B.box(0.02, 0.7, 0.54, mat.ink, wx - 0.005, 1.55, -1.78, { cast: false });
  // world clocks over the bike: three cities, one scene clock
  R.clocks = [['LONDON', 0], ['NYC', -5], ['TOKYO', 9]].map(([label, off], i) => {
    const tex = T.canvasTex(160, 200, (g, w, h) => T.drawClock(g, w, h, new Date(2000, 0, 1, 15, 0), off, label), { mip: true });
    mesh(new THREE.PlaneGeometry(0.3, 0.375), basic(0xffffff, { map: tex, transparent: true, fog: true }), wx - 0.01, 2.42, -0.45 - i * 0.42, room, { ry: -Math.PI / 2, cast: false });
    return { tex, off, label };
  });

  await y();
  // ---------------------------------------------------------------- the kitchen: back counter, island, the neon
  const kz0 = -4.3, kz1 = -7.0;
  B.box(0.62, 0.9, kz0 - kz1, mat.white, X_RIGHT - 0.31, 0.45, (kz0 + kz1) / 2);
  B.box(0.66, 0.04, kz0 - kz1, mat.birch, X_RIGHT - 0.33, 0.92, (kz0 + kz1) / 2);
  B.box(0.36, 0.7, kz0 - kz1 - 0.9, mat.sage, X_RIGHT - 0.18, 1.85, (kz0 + kz1) / 2 + 0.45);
  // the fridge at the end, stainless
  B.box(0.7, 2.0, 0.8, mat.steel, X_RIGHT - 0.36, 1.0, kz1 + 0.05);
  B.box(0.03, 0.6, 0.03, mat.black, X_RIGHT - 0.72, 1.2, kz1 + 0.35);
  // the coffee machine (chrome + black), cups stacked on top
  B.box(0.38, 0.45, 0.36, mat.char, X_RIGHT - 0.32, 1.165, -4.55);
  B.box(0.06, 0.1, 0.12, mat.steel, X_RIGHT - 0.52, 1.1, -4.55);
  for (let i = 0; i < 4; i++) B.cyl(0.035, 0.028, 0.06, flat(i % 2 ? 0xffffff : K.coral), X_RIGHT - 0.4 + (i % 2) * 0.09, 1.42, -4.62 + Math.floor(i / 2) * 0.09, 12);
  // the microwave (it does the fish): a box with a door and a window that lights up
  const mw = new THREE.Group(); mw.position.set(1.55, 0.94, -4.52); mw.rotation.y = Math.PI / 2; room.add(mw); R.mw = mw;
  mesh(new THREE.BoxGeometry(0.4, 0.28, 0.5), flat(0xeeeef2), 0, 0.14, 0, mw);
  R.mwWin = mesh(new THREE.PlaneGeometry(0.3, 0.18), basic(0x2a2a3a), -0.202, 0.15, 0.04, mw, { ry: -Math.PI / 2, cast: false });
  mesh(new THREE.PlaneGeometry(0.08, 0.2), basic(0x1b1b2c), -0.202, 0.15, -0.18, mw, { ry: -Math.PI / 2, cast: false });
  R.mwLight = new THREE.PointLight(0xffd28a, 0, 1.6, 1.8); R.mwLight.position.set(1.5, 1.1, -4.05); scene.add(R.mwLight);
  R.fish = { t: -99 };
  const stink = T.stinkTex();
  R.stink = [0, 1, 2].map(i => { const m = mesh(new THREE.PlaneGeometry(0.16, 0.6), basic(0xffffff, { map: stink, transparent: true, depthWrite: false, opacity: 0 }), 0, 0, 0, room, { cast: false, receive: false }); m.visible = false; m.userData.k = i; return m; });
  // the sink, a kombucha tap
  B.box(0.4, 0.02, 0.5, mat.steel, X_RIGHT - 0.32, 0.945, -6.1, { cast: false });
  B.cyl(0.012, 0.012, 0.3, mat.steel, X_RIGHT - 0.12, 1.08, -6.1, 8);
  // the island: white body, birch top, three stools, a fruit bowl nobody trusts
  const ix = 1.55, iz = -5.3;
  B.box(0.9, 0.9, 2.1, mat.white, ix, 0.45, iz);
  B.box(1.0, 0.04, 2.2, mat.birch, ix, 0.92, iz);
  for (const z of [iz - 0.65, iz, iz + 0.65]) { B.cyl(0.18, 0.18, 0.05, mat.butter, ix - 0.75, 0.68, z, 16); B.cyl(0.02, 0.02, 0.66, mat.black, ix - 0.75, 0.33, z, 8); B.cyl(0.16, 0.18, 0.02, mat.black, ix - 0.75, 0.01, z, 14); }
  B.cyl(0.16, 0.1, 0.08, flat(K.peri), ix, 0.98, iz - 0.3, 18);
  [[0, 0, K.butter], [0.05, 0.04, K.coral], [-0.05, 0.03, 0x8ac46a], [0.02, -0.06, K.mustard]].forEach(([dx, dz, c]) => B.sphere(0.045, flat(c), ix + dx, 1.04, iz - 0.3 + dz, {}, 10, 8));
  // three globe pendants over the island
  for (const z of [iz - 0.7, iz, iz + 0.7]) { const gl = mesh(new THREE.SphereGeometry(0.12, 16, 12), basic(0xfff1d8), ix, 2.05, z, room, { cast: false, receive: false }); R.pendants.push(gl); B.cyl(0.004, 0.004, CEIL - 2.17, mat.black, ix, (CEIL + 2.17) / 2, z, 4, { cast: false }); }
  // MOVE FAST, in pink neon, hung over the island on two wires (left on since the launch party)
  const neon = new THREE.Group(); neon.position.set(0.55, 2.4, -5.0); neon.rotation.y = -0.3; room.add(neon); R.neon = neon;
  R.neonTex = T.neonTex(['MOVE', 'FAST']);
  R.neonMat = basic(0xffffff, { map: R.neonTex, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, fog: false });
  R.neonSign = mesh(new THREE.PlaneGeometry(1.2, 0.6), R.neonMat, 0, 0, 0.02, neon, { cast: false, receive: false });
  mesh(new THREE.BoxGeometry(1.24, 0.64, 0.015), basic(0x1d1b2e, { transparent: true, opacity: 0.35 }), 0, 0, 0, neon, { cast: false, receive: false });
  for (const s of [-0.5, 0.5]) mesh(new THREE.CylinderGeometry(0.003, 0.003, CEIL - 2.74, 4), mat.black, s, (CEIL - 2.42) / 2 + 0.3, 0, neon, { cast: false });
  R.neonLight = new THREE.PointLight(0xff4fa3, 1.0, 4.5, 1.6); R.neonLight.position.set(0.55, 2.2, -4.7); scene.add(R.neonLight);
  // the note somebody taped under it
  mesh(new THREE.PlaneGeometry(0.34, 0.12), flat(0xffffff, { map: T.signTex([['and fix things', 70, 52, { font: '"Comic Neue", "Marker Felt", sans-serif', weight: 700 }]], { w: 512, h: 128, bg: '#ffffff', r: 2 }) }), 0.3, -0.38, 0.02, neon, { rz: -0.08, cast: false });
  // the kitchen person (P3), with a coffee
  const p3 = makePerson({ skin: SKIN[2], top: K.butter, bottom: '#3a4a8a', hair: '#1b1b2c', hairStyle: 'bun' });
  p3.position.set(2.3, 0, -4.15); p3.rotation.y = -Math.PI / 2 + 0.35; room.add(p3); R.p3 = p3;
  const p3cup = mesh(new THREE.CylinderGeometry(0.035, 0.028, 0.08, 12), flat(0xffffff), 0, -0.29, 0.05, p3.userData.arms[1].elbow, { cast: false });
  p3cup.rotation.x = 0; R.p3cup = p3cup;

  await y();
  // ---------------------------------------------------------------- the left side: ping-pong table nobody uses, beanbags, plants
  const pp = new THREE.Group(); pp.position.set(-2.75, 0, -3.3); pp.rotation.y = 0.04; room.add(pp); R.pp = pp;
  const ppTop = T.canvasTex(256, 460, (g, w, h) => { g.fillStyle = '#2c6fd0'; g.fillRect(0, 0, w, h); g.fillStyle = '#ffffff'; g.fillRect(0, 0, w, 6); g.fillRect(0, h - 6, w, 6); g.fillRect(0, 0, 6, h); g.fillRect(w - 6, 0, 6, h); g.fillRect(w / 2 - 2, 0, 4, h); });
  mesh(new THREE.BoxGeometry(1.525, 0.03, 2.74), [flat(0x2c6fd0), flat(0x2c6fd0), flat(0xffffff, { map: ppTop }), flat(0x2c6fd0), flat(0x2c6fd0), flat(0x2c6fd0)], 0, 0.745, 0, pp);
  for (const [x, z] of [[-0.6, -1.2], [0.6, -1.2], [-0.6, 1.2], [0.6, 1.2]]) mesh(new THREE.BoxGeometry(0.05, 0.73, 0.05), mat.black, x, 0.365, z, pp);
  mesh(new THREE.BoxGeometry(1.6, 0.15, 0.01), flat(0xf3f3f8, { transparent: true, opacity: 0.85 }), 0, 0.835, 0, pp);
  // what lives on it: parcels, a coat, a helmet, a monitor still in its box, the paddles under it all
  const parcel = (x, z, w, h, d, ry, m = mat.card) => { mesh(new THREE.BoxGeometry(w, h, d), m, x, 0.76 + h / 2, z, pp, { ry }); mesh(new THREE.BoxGeometry(w * 1.002, 0.004, 0.05), mat.tape, x, 0.76 + h + 0.002, z, pp, { ry, cast: false }); };
  parcel(-0.35, -0.8, 0.45, 0.3, 0.35, 0.2); parcel(-0.3, -0.75, 0.3, 0.2, 0.25, -0.4, mat.card2); parcel(0.3, -0.1, 0.6, 0.12, 0.5, 0.1);
  parcel(0.25, 0.75, 0.5, 0.4, 0.4, -0.15); parcel(-0.4, 0.3, 0.35, 0.18, 0.3, 0.6, mat.card2);
  mesh(new THREE.BoxGeometry(0.8, 0.5, 0.12), flat(0xf0f0f4), 0.1, 0.76 + 0.06, 1.05, pp, { rx: -Math.PI / 2, ry: 0.15 });          // the monitor box, flat
  mesh(new THREE.BoxGeometry(0.5, 0.05, 0.6), flat(K.indigo), -0.2, 0.79, 0.95, pp, { ry: 0.5 });                          // a coat, folded-ish
  mesh(new THREE.SphereGeometry(0.13, 14, 8, 0, Math.PI * 2, 0, Math.PI / 2), flat(K.butter), 0.45, 0.762, -0.75, pp);    // a bike helmet
  // one paddle, abandoned on the floor, and a ball (the gag rolls it)
  mesh(new THREE.CylinderGeometry(0.08, 0.08, 0.012, 16), flat(0xd23a3a), 0.95, 0.006, 0.3, pp);
  mesh(new THREE.BoxGeometry(0.03, 0.012, 0.11), flat(K.birch), 0.95, 0.006, 0.42, pp);
  R.ball = mesh(new THREE.SphereGeometry(0.028, 12, 8), flat(0xff8a2a), 0.35, 0.788, 0.0, pp);
  R.ballHome = R.ball.position.clone();
  R.rally = { t: -99 };
  // the beanbags by the glass, a rug, a person working from a beanbag (P2)
  const rug = mesh(new THREE.CircleGeometry(1.25, 40), flat(0xffffff, { map: T.rugTex(K.mustard, K.paper) }), -3.3, 0.004, -6.0, room, { rx: -Math.PI / 2, cast: false });
  const bean = (x, z, m, s = 1) => { const g = new THREE.SphereGeometry(0.42 * s, 18, 12); g.scale(1, 0.62, 1); const p = g.attributes.position; for (let i = 0; i < p.count; i++) { const y = p.getY(i); if (y < -0.1) p.setY(i, -0.1 + (y + 0.1) * 0.25); } g.computeVertexNormals(); B.add(g, m, x, 0.22 * s, z); };
  bean(-3.9, -5.5, mat.coral); bean(-2.8, -6.5, flat(0x3fb6a8)); bean(-3.7, -6.7, mat.butter, 0.9);
  const p2 = makePerson({ skin: SKIN[0], top: '#3fb6a8', bottom: K.ink, hair: K.coral, hairStyle: 'long', pose: 'beanbag' });
  p2.position.set(-3.85, 0.0, -5.55); p2.rotation.y = 0.9; room.add(p2); R.p2 = p2;
  p2.userData.torso.rotation.x = -0.35;
  B.box(0.32, 0.015, 0.22, flat(0xc9ccd6), -3.6, 0.5, -5.3, { ry: 0.9 });
  // plants along the glass + the big fig behind the dev
  potPlant(-4.4, -7.0, { s: 1.3 }); potPlant(-4.45, -1.4, { s: 1.15, kind: 'fig', pot: mat.pot });
  potPlant(2.95, -7.05, { s: 0.9, kind: 'snake', pot: mat.potW }); potPlant(-1.1, 1.3, { s: 1.25, kind: 'fig' });
  potPlant(-4.3, -4.0, { s: 0.9, kind: 'bush', pot: mat.potW }); potPlant(3.05, -3.95, { s: 1.0, kind: 'fig', pot: mat.pot });

  await y();
  // ---------------------------------------------------------------- the standing colleague (P1) behind the raised desk
  const p1 = makePerson({ skin: SKIN[1], top: K.peri, bottom: '#2b2d3a', hair: '#3a2418', hairStyle: 'short' });
  p1.position.set(1.4, 0, -1.62); p1.rotation.y = 0; room.add(p1); R.p1 = p1;
  // pod B: one person sitting, facing away (headphones)
  const p4 = makePerson({ skin: SKIN[3], top: K.coral, bottom: '#3a4a8a', hair: K.butter, pose: 'sit', hairStyle: 'short' });
  p4.position.set(-0.75, 0, -2.05 + 0.02); p4.rotation.y = Math.PI; room.add(p4); R.p4 = p4;
  const phones = mesh(new THREE.TorusGeometry(0.12, 0.018, 6, 18, Math.PI), flat(K.ink), 0, 0.15, 0, p4.userData.neck); phones.rotation.y = Math.PI / 2;

  await y();
  // ---------------------------------------------------------------- gag actors (hidden until their gag)
  // the colleague who hovers: "got a sec?"
  const hov = makePerson({ skin: SKIN[4], top: K.mustard, bottom: '#2b2d3a', hair: K.ink, hairStyle: 'long' });
  hov.visible = false; room.add(hov); R.hov = hov;
  mesh(new THREE.BoxGeometry(0.32, 0.012, 0.22), flat(0xc9ccd6), 0, -0.3, 0.05, hov.userData.arms[0].elbow, { cast: false });
  R.bubbles = {
    sec: T.bubbleTex('got a sec?'),
    later: T.bubbleTex('…later is fine', { size: 54 }),
    huddle: T.bubbleTex('huddle?', { size: 66 }),
    fish: T.bubbleTex('is that FISH', { size: 58 }),
    standup: T.bubbleTex('quick standup!', { size: 56 }),
  };
  R.bubble = mesh(new THREE.PlaneGeometry(0.42, 0.18), basic(0xffffff, { map: R.bubbles.sec, transparent: true, depthWrite: false, fog: false }), 0, 0, 0, room, { cast: false, receive: false });
  R.bubble.visible = false; R.bubble.renderOrder = 5;
  R.hover = null;
  // the company dashboard on a big TV on a rolling stand by the window (the stand-up gathers round it)
  const tv = new THREE.Group(); tv.position.set(-2.85, 0, -0.85); tv.rotation.y = 1.25; room.add(tv); R.tv = tv;
  mesh(new THREE.BoxGeometry(1.06, 0.62, 0.012), mat.monitor, 0, 1.5, 0.0, tv);
  mesh(new THREE.BoxGeometry(1.06, 0.62, 0.04), mat.monBack, 0, 1.5, -0.026, tv);
  R.dash = mesh(new THREE.PlaneGeometry(1.0, 0.585), basic(0xffffff, { map: T.dashTex(), fog: false }), 0, 1.5, 0.0065, tv, { cast: false });
  mesh(new THREE.BoxGeometry(0.06, 1.25, 0.05), mat.black, 0, 0.62, -0.06, tv);
  mesh(new THREE.BoxGeometry(0.7, 0.04, 0.5), mat.black, 0, 0.06, -0.06, tv);
  for (const [x, z] of [[-0.32, -0.28], [0.32, -0.28], [-0.32, 0.16], [0.32, 0.16]]) mesh(new THREE.SphereGeometry(0.03, 8, 6), mat.black, x, 0.03, z, tv);
  // the stand-up crowd: four, with the rubber chicken (the speaking token)
  R.crowd = [
    makePerson({ skin: SKIN[3], top: K.lilac, bottom: K.ink, hair: '#3a2418', hairStyle: 'bun' }),
    makePerson({ skin: SKIN[2], top: '#3fb6a8', bottom: '#2b2d3a', hair: '#1b1b2c' }),
    makePerson({ skin: SKIN[0], top: K.coral, bottom: '#3a4a8a', hair: K.ink, hairStyle: 'long' }),
    makePerson({ skin: SKIN[1], top: K.paper, bottom: K.ink, hair: K.mustard }),
  ];
  R.crowd.forEach(p => { p.visible = false; room.add(p); });
  const chicken = mesh(new THREE.CapsuleGeometry(0.035, 0.12, 4, 10), flat(K.butter), 0, -0.3, 0.05, R.crowd[0].userData.arms[1].elbow, { cast: false });
  chicken.rotation.x = 1.2;
  mesh(new THREE.ConeGeometry(0.015, 0.03, 6), flat(K.coral), 0, 0.1, 0, chicken, { rx: 0 });
  R.standup = { t: -99 };
  // the kanban board on wheels (where the stand-up happens)
  const kb2 = new THREE.Group(); kb2.position.set(3.05, 0, -2.9); kb2.rotation.y = -Math.PI / 2 + 0.12; room.add(kb2);
  mesh(new THREE.PlaneGeometry(1.4, 0.9), basic(0xffffff, { map: T.kanbanTex(), transparent: true }), 0, 1.4, 0.01, kb2, { cast: false });
  for (const s of [-0.72, 0.72]) { B.box(0.03, 1.9, 0.03, mat.steel, 0, 0.95, 0, { base: kb2.matrix.compose(kb2.position, kb2.quaternion, kb2.scale).clone().multiply(mat4(s, 0, 0)) }); }
  // the delivery robot (comes out of the lift)
  const robot = new THREE.Group(); robot.visible = false; room.add(robot); R.robot = robot;
  mesh(new THREE.BoxGeometry(0.42, 0.34, 0.56), flat(0xf6f6fa), 0, 0.27, 0, robot);
  mesh(new THREE.BoxGeometry(0.43, 0.06, 0.57), flat(K.ink), 0, 0.47, 0, robot);
  R.robotFace = [T.robotFaceTex(0), T.robotFaceTex(1)];
  R.robotScr = mesh(new THREE.PlaneGeometry(0.22, 0.11), basic(0xffffff, { map: R.robotFace[0], fog: false }), 0, 0.3, 0.282, robot, { cast: false });
  R.wheels = [];
  for (const x of [-0.2, 0.2]) for (const z of [-0.2, 0, 0.2]) { const w = mesh(new THREE.CylinderGeometry(0.06, 0.06, 0.04, 12), flat(0x24243a), x, 0.06, z, robot, { rz: Math.PI / 2 }); R.wheels.push(w); }
  mesh(new THREE.CylinderGeometry(0.005, 0.005, 0.7, 4), flat(K.ink), -0.15, 0.85, -0.2, robot);
  R.flag = mesh(new THREE.PlaneGeometry(0.14, 0.09), flat(K.coral, { side: THREE.DoubleSide }), -0.08, 1.15, -0.2, robot);
  R.bot = { t: -99 };

  await y();
  // ---------------------------------------------------------------- lights
  R.hemi = new THREE.HemisphereLight(0xbcd0ff, 0xefe0c8, 1.4); scene.add(R.hemi);
  R.sun = new THREE.DirectionalLight(0xffe6c0, 3.0);
  R.sun.target.position.set(-0.5, 0, -2.6);
  R.sun.castShadow = true; R.sun.shadow.mapSize.set(2048, 2048); R.sun.shadow.bias = -0.0008; R.sun.shadow.normalBias = 0.025;
  Object.assign(R.sun.shadow.camera, { left: -7.5, right: 7.5, top: 7, bottom: -7, near: 0.5, far: 40 });
  scene.add(R.sun, R.sun.target);
  R.fill = new THREE.PointLight(0xfff0dc, 0, 9, 1.2); R.fill.position.set(-0.6, 2.4, -2.2); scene.add(R.fill);
  R.bounce = new THREE.PointLight(0xffe2c0, 0, 14, 0.6); R.bounce.position.set(-2.2, 0.15, -3.4); scene.add(R.bounce);
  R.screenLight = new THREE.PointLight(0x9fc0ff, 1.2, 1.4, 1.8); R.screenLight.position.set(0, DESK_Y + 0.16, -0.05); scene.add(R.screenLight);

  scene.fog = new THREE.Fog(0xf3ece0, 7, 30);
  B.flush();
  // static prop groups become one mesh per material (draw calls on phones)
  freeze(R.bike, room); freeze(pp, room, [R.ball]); freeze(cake, room); freeze(R.tv, room, [R.dash]); freeze(pods, room); freeze(kb2, room);
  // small props don't cast sun shadows (they'd cost a shadow-pass draw each for a few pixels)
  scene.updateMatrixWorld(true);
  const sc = new THREE.Vector3();
  room.traverse((o) => {
    if (!o.isMesh || !o.castShadow) return;
    if (!o.geometry.boundingSphere) o.geometry.computeBoundingSphere();
    o.getWorldScale(sc);
    if (o.geometry.boundingSphere.radius * Math.max(sc.x, sc.y, sc.z) < 0.06) { o.castShadow = false; return; }
    // the sun only lands left of centre and at the far end: anything right of centre and nearer
    // than the kitchen throws its shadow somewhere the sun never is
    const c = o.geometry.boundingSphere.center.clone().applyMatrix4(o.matrixWorld);
    if (o.geometry.boundingSphere.radius < 1.5 && c.x > -0.2 && c.z > -4.2) o.castShadow = false;
  });
  R.state = { cans: 2, butts: 1, droop: 0, smoking: true, tod: 'day' };
  R.scene = scene;
  return R;
}
