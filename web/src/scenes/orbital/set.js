// The orbital set: a cramped station module with one fold-out desk.
// Units are metres. The desk wall is z = -0.6 (FZ); the module runs along x; the eye sits
// around z = 0.2–0.9. The laptop is placed exactly like the night-shift one, so the
// shared `locked` framing holds. Porthole straight above the desk, the hatch on the right cap.
import * as THREE from 'three';
import { SCREEN_LAYER } from '../../pixel.ts';
import { Earth, starField } from './earth.js';
import * as T from './textures.js';
// a build without a yield point (tools, tests)
const noYield = () => Promise.resolve();

export const FZ = -0.6;
const XL = -1.25, XR = 1.25, YT = 2.2, ZB = 1.6, CH = 0.35;
export const DESK_Y = 0.74;
export const PORT = new THREE.Vector3(0, 1.425, FZ);
const PORT_R = 0.27;
const WALL = FZ + 0.068;          // just proud of the padding (cushions bulge up to ~0.065)

function mulberry(a) { return () => { a |= 0; a = a + 0x6D2B79F5 | 0; let t = Math.imul(a ^ a >>> 15, 1 | a); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; }; }
const rnd = mulberry(11);

const LAM = new Map();
const lam = (color, o = {}) => {
  if (o.map || o.emissiveMap) return new THREE.MeshLambertMaterial({ color, flatShading: true, ...o });
  const key = color + JSON.stringify(o);
  if (!LAM.has(key)) LAM.set(key, new THREE.MeshLambertMaterial({ color, flatShading: true, ...o }));
  return LAM.get(key);
};
const glowMat = (color, k = 1, o = {}) => new THREE.MeshBasicMaterial({ color: new THREE.Color(color).multiplyScalar(k), ...o });
function add(parent, geo, mat, x = 0, y = 0, z = 0) { const m = new THREE.Mesh(geo, mat); m.position.set(x, y, z); parent.add(m); return m; }
const box = (p, w, h, d, mat, x, y, z) => add(p, new THREE.BoxGeometry(w, h, d), mat, x, y, z);
const cyl = (p, rt, rb, h, seg, mat, x, y, z) => add(p, new THREE.CylinderGeometry(rt, rb, h, seg), mat, x, y, z);
const plane = (p, w, h, mat, x, y, z) => add(p, new THREE.PlaneGeometry(w, h), mat, x, y, z);

// a padded cushion: a grid pushed out into a faceted pillow
export function pillowGeo(w, h, depth, nx = 4, ny = 4, pw = 0.55) {
  const g = new THREE.PlaneGeometry(w, h, nx, ny);
  const p = g.attributes.position;
  for (let i = 0; i < p.count; i++) {
    const u = p.getX(i) / w + 0.5, v = p.getY(i) / h + 0.5;
    p.setZ(i, depth * Math.pow(Math.max(0, Math.sin(Math.PI * u) * Math.sin(Math.PI * v)), pw));
  }
  const ng = g.toNonIndexed(); ng.computeVertexNormals();
  return ng;
}

const _m = new THREE.Matrix4(), _q = new THREE.Quaternion(), _s = new THREE.Vector3(), _p = new THREE.Vector3();
// tile cushions over a rectangle of a face. face = { o, u, v } (origin + unit axes; normal = u × v)
function tileFace(list, face, u0, u1, v0, v1, nu, nv, skip = () => false) {
  const cw = (u1 - u0) / nu, chh = (v1 - v0) / nv;
  const n = new THREE.Vector3().crossVectors(face.u, face.v);
  for (let i = 0; i < nu; i++) for (let j = 0; j < nv; j++) {
    const cu = u0 + (i + 0.5) * cw, cv = v0 + (j + 0.5) * chh;
    if (skip(cu, cv, cw, chh)) continue;
    const pos = face.o.clone().addScaledVector(face.u, cu).addScaledVector(face.v, cv);
    // a hair of overlap, no gap: the seams come from the pillows' own sloped edges. A dark gap of a few
    // millimetres between them crawled as the camera drifted (worst without MSAA, on phones)
    list.push({ pos, u: face.u, v: face.v, n, sx: cw + 0.002, sy: chh + 0.002 });
  }
}
function faceMesh(parent, face, cu, cv, w, h, mat) {
  const m = new THREE.Mesh(new THREE.PlaneGeometry(w, h), mat);
  const n = new THREE.Vector3().crossVectors(face.u, face.v);
  m.matrixAutoUpdate = false;
  m.matrix.makeBasis(face.u, face.v, n).setPosition(face.o.clone().addScaledVector(face.u, cu).addScaledVector(face.v, cv));
  parent.add(m); return m;
}
// orient an object so its +z faces `n` and +x runs along `u`
function orient(obj, u, n) { const v = new THREE.Vector3().crossVectors(n, u); obj.quaternion.setFromRotationMatrix(new THREE.Matrix4().makeBasis(u, v, n)); return obj; }

function tube(parent, pts, r, mat, seg = 5, tseg = 24, closed = false) {
  const curve = new THREE.CatmullRomCurve3(pts.map(p => new THREE.Vector3(...p)), closed);
  return add(parent, new THREE.TubeGeometry(curve, tseg, r, seg, closed), mat);
}
// a handrail: bar + two standoffs, from a to b, standing off the wall along n
function handrail(parent, a, b, n, mat, off = 0.055) {
  a = new THREE.Vector3(...a); b = new THREE.Vector3(...b); n = new THREE.Vector3(...n);
  const a2 = a.clone().addScaledVector(n, off), b2 = b.clone().addScaledVector(n, off);
  const bar = new THREE.Mesh(new THREE.CylinderGeometry(0.014, 0.014, a2.distanceTo(b2) + 0.028, 6), mat);
  bar.position.copy(a2).add(b2).multiplyScalar(0.5);
  bar.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), b2.clone().sub(a2).normalize());
  parent.add(bar);
  for (const p of [a, b]) {
    const s = new THREE.Mesh(new THREE.CylinderGeometry(0.012, 0.016, off, 6), mat);
    s.position.copy(p).addScaledVector(n, off / 2); s.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), n); parent.add(s);
  }
  return bar;
}

function blobTex() {
  return T.canvasTex(64, 64, (g) => { const gr = g.createRadialGradient(32, 32, 0, 32, 32, 32); gr.addColorStop(0, 'rgba(0,0,0,1)'); gr.addColorStop(0.5, 'rgba(0,0,0,0.5)'); gr.addColorStop(1, 'rgba(0,0,0,0)'); g.fillStyle = gr; g.fillRect(0, 0, 64, 64); });
}
function softTex() {
  return T.canvasTex(64, 64, (g) => { const gr = g.createRadialGradient(32, 32, 0, 32, 32, 32); gr.addColorStop(0, 'rgba(255,255,255,1)'); gr.addColorStop(0.4, 'rgba(255,255,255,0.45)'); gr.addColorStop(1, 'rgba(255,255,255,0)'); g.fillStyle = gr; g.fillRect(0, 0, 64, 64); });
}

// ---------------------------------------------------------------- floaters
// Things drifting in zero-g: a slow Lissajous drift around an anchor and a steady tumble.
// They are kept out of the line of sight to the screen (the locked shot).
const KEEP = { x0: -0.3, x1: 0.3, y0: 0.7, y1: 1.2, z0: -0.42, z1: 0.34 };
class Floater {
  constructor(obj, { anchor, amp = [0.065, 0.045, 0.05], freq, spin = 0.3, axis, phase }) {
    this.obj = obj; this.anchor = new THREE.Vector3(...anchor); this.amp = new THREE.Vector3(...amp);
    this.freq = freq || [0.05 + rnd() * 0.08, 0.04 + rnd() * 0.07, 0.05 + rnd() * 0.08];
    this.phase = phase || [rnd() * 6.28, rnd() * 6.28, rnd() * 6.28];
    this.axis = new THREE.Vector3(...(axis || [rnd() - 0.5, rnd() - 0.5, rnd() - 0.5])).normalize();
    this.spin = spin; this.q0 = new THREE.Quaternion().setFromEuler(new THREE.Euler(rnd() * 6, rnd() * 6, rnd() * 6));
    this.spawnT = -99; this.spawnFrom = new THREE.Vector3(); this.extra = new THREE.Vector3();
    this.shadow = null;
  }
  update(t) {
    const p = this.obj.position;
    p.set(Math.sin(t * this.freq[0] * 6.28 + this.phase[0]), Math.sin(t * this.freq[1] * 6.28 + this.phase[1]), Math.sin(t * this.freq[2] * 6.28 + this.phase[2]))
      .multiply(this.amp).add(this.anchor).add(this.extra);
    const k = t - this.spawnT;
    if (k < 6) p.addScaledVector(this.spawnFrom, Math.exp(-k * 1.1));
    // stay out of the screen's sight line
    if (p.x > KEEP.x0 && p.x < KEEP.x1 && p.y > KEEP.y0 && p.y < KEEP.y1 && p.z > KEEP.z0 && p.z < KEEP.z1) {
      const dx = Math.min(p.x - KEEP.x0, KEEP.x1 - p.x), dy = Math.min(p.y - KEEP.y0, KEEP.y1 - p.y);
      if (dx < dy) p.x = p.x < 0 ? KEEP.x0 : KEEP.x1; else p.y = p.y - KEEP.y0 < KEEP.y1 - p.y ? KEEP.y0 : KEEP.y1;
    }
    this.obj.quaternion.copy(this.q0).multiply(_q.setFromAxisAngle(this.axis, t * this.spin));
    if (this.shadow) {
      const s = this.shadow, h = p.y - DESK_Y;
      const over = p.x > -0.62 && p.x < 0.62 && p.z > -0.6 && p.z < 0.05 && h > 0;
      s.visible = this.obj.visible && over;
      if (s.visible) { s.position.set(p.x, DESK_Y + 0.002, p.z); s.scale.setScalar(0.07 + h * 0.25); s.material.opacity = 0.42 * Math.max(0, 1 - h / 0.9); }
    }
  }
}

// ---------------------------------------------------------------- effects
class Sparks {
  constructor(parent, origin) {
    this.origin = origin.clone(); this.n = 28;
    const g = new THREE.BufferGeometry();
    this.pos = new Float32Array(this.n * 3); this.col = new Float32Array(this.n * 3);
    g.setAttribute('position', new THREE.BufferAttribute(this.pos, 3)); g.setAttribute('color', new THREE.BufferAttribute(this.col, 3));
    this.pts = new THREE.Points(g, new THREE.ShaderMaterial({
      vertexShader: 'attribute vec3 color; varying vec3 vC; void main(){ vC = color; vec4 mv = modelViewMatrix * vec4(position,1.0); gl_Position = projectionMatrix * mv; gl_PointSize = clamp(5.0 / -mv.z, 1.5, 8.0); }',
      fragmentShader: 'precision highp float; varying vec3 vC; void main(){ vec2 d = gl_PointCoord - 0.5; gl_FragColor = vec4(vC * smoothstep(0.5, 0.0, length(d)), 1.0); }',
      transparent: true, blending: THREE.AdditiveBlending, depthWrite: false,
    }));
    this.pts.frustumCulled = false; parent.add(this.pts);
    this.parts = Array.from({ length: this.n }, () => ({ age: 9, life: 0.5, v: new THREE.Vector3() }));
    this.next = 0.5; this.on = true; this.flash = 0;
  }
  burst(count = 14) {
    let k = 0;
    for (const p of this.parts) {
      if (p.age < p.life || k >= count) continue;
      k++; p.age = 0; p.life = 0.25 + rnd() * 0.5;
      p.v.set((rnd() - 0.3) * 0.9, (rnd() - 0.4) * 0.9, 0.3 + rnd() * 0.8); // zero-g: straight lines
    }
    this.flash = 1;
  }
  update(dt) {
    this.next -= dt;
    if (this.on && this.next <= 0) { this.burst(8 + Math.floor(rnd() * 12)); this.next = rnd() < 0.35 ? 0.12 : 1.2 + rnd() * 3.5; }
    this.flash = Math.max(0, this.flash - dt * 7);
    this.parts.forEach((p, i) => {
      p.age += dt;
      const k = p.age / p.life, alive = k < 1;
      const x = this.origin.x + p.v.x * p.age, y = this.origin.y + p.v.y * p.age, z = this.origin.z + p.v.z * p.age;
      this.pos.set(alive ? [x, y, z] : [0, -10, 0], i * 3);
      const b = alive ? (1 - k) * 6 : 0;
      this.col.set([b * 1.0, b * 0.62, b * 0.25], i * 3);
    });
    this.pts.geometry.attributes.position.needsUpdate = true; this.pts.geometry.attributes.color.needsUpdate = true;
  }
}

class Vapour {
  constructor(parent, origin, tex) {
    this.origin = origin.clone(); this.parts = [];
    for (let i = 0; i < 10; i++) {
      const m = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, transparent: true, opacity: 0, depthWrite: false, color: 0xdfe9f2 }));
      parent.add(m); this.parts.push({ m, age: i * 0.45, life: 4.5, d: new THREE.Vector3(rnd() - 0.6, rnd() * 0.5, 0.4 + rnd() * 0.4).normalize() });
    }
    this.on = true; this.puff = 0;
  }
  update(t, dt) {
    for (const p of this.parts) {
      p.age += dt; if (p.age > p.life) { p.age = 0; p.d.set(rnd() - 0.6, rnd() * 0.5 - 0.1, 0.4 + rnd() * 0.4).normalize(); }
      const k = p.age / p.life;
      // in zero-g the plume just expands and drifts toward the vent
      p.m.position.copy(this.origin).addScaledVector(p.d, k * 0.32).add(_p.set(Math.sin(t * 0.6 + p.life) * 0.01, k * 0.06, 0));
      p.m.scale.setScalar(0.03 + k * 0.2);
      p.m.material.opacity = this.on ? Math.sin(Math.PI * k) * 0.28 * (0.7 + 0.3 * Math.sin(t * 2.1 + p.life * 3)) : Math.max(0, p.m.material.opacity - dt);
    }
  }
}

// ---------------------------------------------------------------- build
export async function buildSet(scene, screenTexture, { renderer } = {}, y = noYield) {
  const R = { t: 0, lastState: 0, state: { cans: 3, butts: 2, droop: 0, smoking: true, tod: 'night' } };
  const room = new THREE.Group(); scene.add(room); R.room = room;
  const aniso = renderer ? Math.min(8, renderer.capabilities.getMaxAnisotropy()) : 4;

  await y();
  // ---- materials
  const M = {
    back: lam(0x6a7282),
    cushion: lam(0xffffff),
    panel: lam(0xc9ced6), panelDark: lam(0x59606e),
    trim: lam(0x8f97a6), metal: lam(0xa7aeb9), dark: lam(0x23262f),
    rail: lam(0xf09a2a), velcro: lam(0xffffff, { map: T.velcroTex() }),
    desk: lam(0x7f889a), deskUnder: lam(0x4e5564),
  };

  await y();
  // ---- shell: faces of an octagonal-section module
  const s2 = Math.SQRT1_2;
  const F = {
    front: { o: new THREE.Vector3(0, 0, FZ), u: new THREE.Vector3(1, 0, 0), v: new THREE.Vector3(0, 1, 0) },
    ceil: { o: new THREE.Vector3(0, YT, 0), u: new THREE.Vector3(1, 0, 0), v: new THREE.Vector3(0, 0, 1) },
    chamTop: { o: new THREE.Vector3(0, YT - CH, FZ), u: new THREE.Vector3(1, 0, 0), v: new THREE.Vector3(0, s2, s2) },
    floor: { o: new THREE.Vector3(0, 0, 0), u: new THREE.Vector3(1, 0, 0), v: new THREE.Vector3(0, 0, -1) },
    chamBot: { o: new THREE.Vector3(0, 0, FZ + CH), u: new THREE.Vector3(1, 0, 0), v: new THREE.Vector3(0, s2, -s2) },
    back: { o: new THREE.Vector3(0, 0, ZB), u: new THREE.Vector3(-1, 0, 0), v: new THREE.Vector3(0, 1, 0) },
    chamBackTop: { o: new THREE.Vector3(0, YT, ZB - CH), u: new THREE.Vector3(1, 0, 0), v: new THREE.Vector3(0, -s2, s2) },
    chamBackBot: { o: new THREE.Vector3(0, CH, ZB), u: new THREE.Vector3(1, 0, 0), v: new THREE.Vector3(0, -s2, -s2) },
  };
  const W = XR - XL, chL = CH * Math.SQRT2;
  // backing: front wall with a round hole for the porthole
  {
    const sh = new THREE.Shape(); sh.moveTo(XL, CH); sh.lineTo(XR, CH); sh.lineTo(XR, YT - CH); sh.lineTo(XL, YT - CH); sh.lineTo(XL, CH);
    const hole = new THREE.Path(); hole.absarc(PORT.x, PORT.y, PORT_R, 0, Math.PI * 2, true); sh.holes.push(hole);
    const m = add(room, new THREE.ShapeGeometry(sh, 24), M.back, 0, 0, FZ - 0.002);
  }
  faceMesh(room, F.ceil, 0, (FZ + ZB) / 2, W, ZB - FZ - 2 * CH, M.back);
  faceMesh(room, F.floor, 0, -(FZ + ZB) / 2, W, ZB - FZ - 2 * CH, M.back);
  faceMesh(room, F.chamTop, 0, chL / 2, W, chL, M.back);
  faceMesh(room, F.chamBot, 0, chL / 2, W, chL, M.back);
  faceMesh(room, F.back, 0, YT / 2, W, YT - 2 * CH, M.back);
  faceMesh(room, F.chamBackTop, 0, chL / 2, W, chL, M.back);
  faceMesh(room, F.chamBackBot, 0, chL / 2, W, chL, M.back);
  // end caps: octagons
  const octa = new THREE.Shape([[FZ, CH], [FZ, YT - CH], [FZ + CH, YT], [ZB - CH, YT], [ZB, YT - CH], [ZB, CH], [ZB - CH, 0], [FZ + CH, 0]].map(([z, y]) => new THREE.Vector2(z, y)));
  for (const [x, ry] of [[XL, -Math.PI / 2], [XR, -Math.PI / 2]]) {
    const cap = add(room, new THREE.ShapeGeometry(octa), lam(0x2a2f3c, { side: THREE.DoubleSide }), x, 0, 0);
    cap.rotation.y = ry;
  }
  // (rotation -90° maps shape x → world +z on both caps; DoubleSide covers the facing)

  await y();
  // ---- cushions (instanced)
  const cells = [];
  const PW = 0.41; // half width of the porthole panel
  tileFace(cells, F.front, XL, -PW, CH, YT - CH, 3, 5);
  tileFace(cells, F.front, PW, XR, CH, YT - CH, 3, 5);
  tileFace(cells, F.front, -PW, PW, CH, 1.0, 3, 2);
  tileFace(cells, F.chamTop, XL, XR, 0, chL, 8, 1);
  tileFace(cells, F.chamBot, XL, XR, 0, chL, 8, 1);
  // ceiling: two light strips run along x
  tileFace(cells, F.ceil, XL, XR, FZ + CH, 0.02, 8, 1);
  tileFace(cells, F.ceil, XL, XR, 0.2, 0.78, 8, 2);
  tileFace(cells, F.ceil, XL, XR, 0.96, ZB - CH, 8, 1);
  tileFace(cells, F.floor, XL, XR, -(ZB - CH), -(FZ + CH), 8, 4);
  {
    const geo = pillowGeo(1, 1, 1, 4, 4, 0.4);
    const inst = new THREE.InstancedMesh(geo, M.cushion, cells.length);
    const tints = [0xd4cfc2, 0xcdc8bb, 0xc8c4b9, 0xc2c7cd, 0xd2ccbf];
    cells.forEach((c, i) => {
      _m.makeBasis(c.u, c.v, c.n);
      _m.scale(_s.set(c.sx, c.sy, 0.05 + rnd() * 0.015)); _m.setPosition(c.pos);
      inst.setMatrixAt(i, _m);
      const col = new THREE.Color(tints[Math.floor(rnd() * tints.length)]);
      if (rnd() < 0.06) col.set(0xb9c6d6); // a replacement panel from another batch
      inst.setColorAt(i, col);
    });
    room.add(inst); R.cushions = inst;
  }
  // end-cap padding (rings of cushions around each cap)
  {
    const caps = [];
    const capL = { o: new THREE.Vector3(XL, 0, 0), u: new THREE.Vector3(0, 0, -1), v: new THREE.Vector3(0, 1, 0) };
    const capR = { o: new THREE.Vector3(XR, 0, 0), u: new THREE.Vector3(0, 0, 1), v: new THREE.Vector3(0, 1, 0) };
    tileFace(caps, capL, -ZB + 0.05, -FZ - 0.05, CH, YT - CH, 5, 4);
    tileFace(caps, capR, FZ + 0.05, ZB - 0.05, CH, YT - CH, 5, 4, (u, v) => Math.abs(u - 0.5) < 0.62 && v > 0.45 && v < 1.75);
    const inst = new THREE.InstancedMesh(pillowGeo(1, 1, 1), M.cushion, caps.length);
    caps.forEach((c, i) => { _m.makeBasis(c.u, c.v, c.n); _m.scale(_s.set(c.sx, c.sy, 0.04)); _m.setPosition(c.pos); inst.setMatrixAt(i, _m); inst.setColorAt(i, new THREE.Color(0xe2ddd0)); });
    room.add(inst);
  }

  await y();
  // ---- porthole: a hard panel in the padding, a deep ring, the tunnel, the glass
  {
    const w = PW * 2, h = YT - CH - 1.0, cy = 1.0 + h / 2;
    const sh = new THREE.Shape(); sh.moveTo(-w / 2, -h / 2); sh.lineTo(w / 2, -h / 2); sh.lineTo(w / 2, h / 2); sh.lineTo(-w / 2, h / 2); sh.lineTo(-w / 2, -h / 2);
    const hole = new THREE.Path(); hole.absarc(PORT.x, PORT.y - cy, PORT_R, 0, Math.PI * 2, true); sh.holes.push(hole);
    const g = new THREE.ExtrudeGeometry(sh, { depth: 0.03, bevelEnabled: true, bevelThickness: 0.008, bevelSize: 0.008, bevelSegments: 1, curveSegments: 10 });
    add(room, g, M.panel, 0, cy, FZ);
    const ring = add(room, new THREE.TorusGeometry(PORT_R + 0.025, 0.034, 6, 28), lam(0x9aa2b0), PORT.x, PORT.y, FZ + 0.045);
    const ring2 = add(room, new THREE.TorusGeometry(PORT_R + 0.075, 0.012, 5, 28), M.trim, PORT.x, PORT.y, FZ + 0.04);
    for (let i = 0; i < 16; i++) {
      const a = i / 16 * Math.PI * 2;
      const b = cyl(room, 0.008, 0.008, 0.012, 6, M.dark, PORT.x + Math.cos(a) * (PORT_R + 0.075), PORT.y + Math.sin(a) * (PORT_R + 0.075), FZ + 0.052);
      b.rotation.x = Math.PI / 2;
    }
    const tun = add(room, new THREE.CylinderGeometry(PORT_R, PORT_R * 0.97, 0.18, 28, 1, true), lam(0x3a4150, { side: THREE.BackSide }), PORT.x, PORT.y, FZ - 0.07);
    tun.rotation.x = Math.PI / 2;
    const inner = add(room, new THREE.TorusGeometry(PORT_R * 0.97, 0.012, 5, 28), M.dark, PORT.x, PORT.y, FZ - 0.155);
    // glass: a faint diagonal reflection
    const glass = plane(room, PORT_R * 2, PORT_R * 2, new THREE.MeshBasicMaterial({
      map: T.canvasTex(128, 128, (g2) => {
        g2.clearRect(0, 0, 128, 128); g2.save(); g2.beginPath(); g2.arc(64, 64, 63, 0, 7); g2.clip();
        const gr = g2.createLinearGradient(0, 0, 128, 128); gr.addColorStop(0.2, 'rgba(200,220,255,0)'); gr.addColorStop(0.32, 'rgba(200,220,255,0.55)'); gr.addColorStop(0.38, 'rgba(200,220,255,0)'); gr.addColorStop(0.44, 'rgba(200,220,255,0.3)'); gr.addColorStop(0.48, 'rgba(200,220,255,0)');
        g2.fillStyle = gr; g2.fillRect(0, 0, 128, 128); g2.restore();
      }), transparent: true, opacity: 0.045, blending: THREE.AdditiveBlending, depthWrite: false,
    }), PORT.x, PORT.y, FZ - 0.1);
    R.glass = glass;
    // a crank for the outer shutter
    const crank = box(room, 0.02, 0.07, 0.02, M.dark, PORT.x + PORT_R + 0.13, PORT.y - 0.18, FZ + 0.05);
    cyl(room, 0.014, 0.014, 0.04, 6, M.rail, PORT.x + PORT_R + 0.13, PORT.y - 0.22, FZ + 0.07).rotation.x = Math.PI / 2;
    // LED marquee under the porthole: someone wired the ground link to it. It lights for the boss.
    box(room, 0.38, 0.056, 0.022, lam(0x1a1d25), 0, 1.03, FZ + 0.052);
    R.marqueeTex = T.marqueeTex(); R.marqueeTex.anisotropy = aniso;
    R.marquee = plane(room, 0.36, 0.045, new THREE.MeshBasicMaterial({ map: R.marqueeTex, color: new THREE.Color(1, 1, 1) }), 0, 1.03, FZ + 0.0635);
  }

  await y();
  // ---- earth + stars beyond the porthole
  {
    const eye = new THREE.Vector3(0.03, 1.34, 0.88);
    const dir = PORT.clone().sub(eye).normalize();
    const pos = eye.clone().addScaledVector(dir, 22); pos.y -= 0.25; pos.x += 0.2;
    R.earth = new Earth(scene, { position: pos, radius: 2.9, toward: eye.clone().sub(pos) });
    R.stars = starField(scene, { center: eye, toward: eye.clone().sub(pos) });
    // the sun about to clear the limb (only shown by the sunrise gag)
    const flareTex = T.canvasTex(128, 128, (g) => {
      const gr = g.createRadialGradient(64, 64, 0, 64, 64, 64); gr.addColorStop(0, 'rgba(255,255,255,1)'); gr.addColorStop(0.06, 'rgba(255,244,220,0.85)'); gr.addColorStop(0.18, 'rgba(255,200,140,0.2)'); gr.addColorStop(0.45, 'rgba(255,170,100,0.05)'); gr.addColorStop(1, 'rgba(255,160,90,0)');
      g.fillStyle = gr; g.fillRect(0, 0, 128, 128);
      // a soft anamorphic streak
      g.globalCompositeOperation = 'lighter';
      const st = g.createLinearGradient(0, 0, 128, 0); st.addColorStop(0, 'rgba(255,200,150,0)'); st.addColorStop(0.5, 'rgba(255,225,190,0.55)'); st.addColorStop(1, 'rgba(255,200,150,0)');
      g.fillStyle = st; g.beginPath(); g.ellipse(64, 64, 64, 2.2, 0, 0, 7); g.fill();
    });
    R.flare = new THREE.Sprite(new THREE.SpriteMaterial({ map: flareTex, color: new THREE.Color(5, 4.2, 3.2), transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false }));
    // on the limb as seen from the desk: up-left of the globe, just behind its silhouette
    const tw = eye.clone().sub(pos).normalize();
    const rt = new THREE.Vector3().crossVectors(new THREE.Vector3(0, 1, 0), tw).normalize(), up = new THREE.Vector3().crossVectors(tw, rt);
    R.flare.position.copy(pos).addScaledVector(rt, -2.9 * 0.72).addScaledVector(up, 2.9 * 0.7).addScaledVector(tw, -0.9);
    R.flare.scale.setScalar(1.6); R.flare.visible = false; scene.add(R.flare);
  }

  await y();
  // ---- ceiling light strips + vent with a ribbon
  R.strips = [];
  for (const z of [0.11, 0.87]) {
    box(room, W - 0.1, 0.03, 0.16, M.trim, 0, YT - 0.012, z);
    const s = box(room, W - 0.16, 0.01, 0.12, glowMat(0xffffff, 1), 0, YT - 0.03, z);
    R.strips.push(s);
  }
  {
    const vx = 0.55, vz = -0.36;
    const vent = new THREE.Group(); room.add(vent);
    vent.position.set(vx, 2.0, vz);
    orient(vent, new THREE.Vector3(1, 0, 0), new THREE.Vector3(0, -s2, s2));
    box(vent, 0.24, 0.12, 0.03, M.panelDark, 0, 0, 0);
    for (let i = 0; i < 5; i++) box(vent, 0.22, 0.008, 0.02, M.dark, 0, -0.045 + i * 0.022, 0.012);
    // the ribbon shows the air is moving (real stations do this)
    const seg = 8, rg = new THREE.PlaneGeometry(0.02, 0.16, 1, seg); rg.translate(0, -0.08, 0);
    R.ribbon = add(vent, rg, lam(0xd83a3a, { side: THREE.DoubleSide }), 0.05, -0.05, 0.03);
    R.ribbonBase = Float32Array.from(rg.attributes.position.array);
  }

  await y();
  // ---- mission clock on the upper chamfer
  {
    R.clockTex = T.clockTex(); R.clockTex.anisotropy = aniso;
    const g = new THREE.Group(); room.add(g);
    const nrm = new THREE.Vector3(0, -s2, s2);
    g.position.copy(F.chamTop.o).addScaledVector(F.chamTop.v, chL * 0.42).addScaledVector(nrm, 0.1); g.position.x = 0;
    orient(g, F.chamTop.u, nrm);
    box(g, 0.44, 0.15, 0.035, lam(0x1c1f27), 0, 0, -0.012);
    box(g, 0.45, 0.012, 0.04, M.trim, 0, 0.078, -0.01); box(g, 0.45, 0.012, 0.04, M.trim, 0, -0.078, -0.01);
    for (const x of [-0.16, 0.16]) box(g, 0.03, 0.03, 0.09, M.trim, x, 0, -0.07);
    R.clockFace = plane(g, 0.41, 0.135, new THREE.MeshBasicMaterial({ map: R.clockTex, color: new THREE.Color(1.6, 1.6, 1.6) }), 0, 0, 0.0065);
    R.clockShown = -1;
  }

  await y();
  // ---- handrails
  handrail(room, [-0.33, YT - CH + 0.03, WALL], [0.33, YT - CH + 0.03, WALL], [0, 0, 1], M.rail, 0.04);
  handrail(room, [-1.0, 0.95, WALL], [-1.0, 1.55, WALL], [0, 0, 1], M.rail);
  handrail(room, [XR - 0.045, 0.75, 1.15], [XR - 0.045, 1.45, 1.15], [-1, 0, 0], M.rail);
  handrail(room, [-0.55, DESK_Y - 0.03, 0.045], [0.55, DESK_Y - 0.03, 0.045], [0, 0, 1], M.rail, 0.04);
  handrail(room, [-0.42, 0.2, FZ + 0.25], [0.42, 0.2, FZ + 0.25], [0, s2, s2], M.rail, 0.05); // foot loop

  await y();
  // ---- cable bundles (zip-tied), and the laptop's power cable floating in a lazy loop
  {
    const cols = [0x2a2d36, 0x5a606e, 0x1e2028, 0xd8752a, 0x3d4350];
    const run = (pts, n = 4, r = 0.007) => {
      for (let i = 0; i < n; i++) {
        const o = [(i % 2) * 0.012, Math.floor(i / 2) * 0.012 - 0.006, (i % 3) * 0.006];
        tube(room, pts.map(p => [p[0] + o[0] * 0.2, p[1] + o[1], p[2] + o[2]]), r, lam(cols[i % cols.length]), 5, 40);
      }
    };
    run([[XL, 1.02, WALL + 0.01], [-0.7, 1.0, WALL + 0.012], [-0.42, 0.985, WALL + 0.016], [0, 0.972, WALL + 0.004], [0.42, 0.985, WALL + 0.016], [0.8, 1.02, WALL + 0.01], [XR, 1.0, WALL + 0.01]], 5);
    run([[XL, YT - CH + 0.02, FZ + 0.06], [0, YT - CH + 0.07, FZ + 0.08], [XR, YT - CH + 0.02, FZ + 0.06]], 4, 0.008);
    for (const x of [-1.0, -0.6, 0.6, 1.0]) add(room, new THREE.TorusGeometry(0.022, 0.004, 4, 8), lam(0x111111), x, 1.01, WALL + 0.012);
    // laptop power: from a wall port, a loose loop in the air, into the laptop's side
    tube(room, [[-0.27, 0.975, WALL + 0.008], [-0.29, 0.9, WALL + 0.03], [-0.27, 0.8, -0.42], [-0.22, 0.765, -0.3], [-0.175, 0.762, -0.16]], 0.0035, lam(0x1c1e24), 5, 40);
  }

  await y();
  // ---- desk: a fold-out table with seat-track edges and velcro
  {
    box(room, 1.24, 0.03, 0.645, M.desk, 0, DESK_Y - 0.015, -0.2775);
    box(room, 1.26, 0.026, 0.03, M.metal, 0, DESK_Y - 0.013, 0.03);
    box(room, 0.03, 0.026, 0.645, M.metal, -0.63, DESK_Y - 0.013, -0.2775);
    box(room, 0.03, 0.026, 0.645, M.metal, 0.63, DESK_Y - 0.013, -0.2775);
    for (const x of [-0.5, 0.5]) { const s = box(room, 0.025, 0.025, 0.55, M.deskUnder, x, DESK_Y - 0.2, -0.36); s.rotation.x = -0.62; }
    // a notebook under an elastic strap
    const nb = new THREE.Group(); nb.position.set(-0.38, DESK_Y, -0.16); nb.rotation.y = 0.18; room.add(nb);
    const nt = T.notebookTex(); nt.anisotropy = aniso;
    box(nb, 0.16, 0.014, 0.21, lam(0x24324a), 0, 0.007, 0);
    plane(nb, 0.155, 0.205, new THREE.MeshLambertMaterial({ map: nt }), 0, 0.0145, 0).rotation.x = -Math.PI / 2;
    box(nb, 0.17, 0.004, 0.018, lam(0x15161a), 0, 0.016, 0.055);
    for (let i = 0; i < 9; i++) cyl(nb, 0.004, 0.004, 0.018, 5, M.metal, -0.08, 0.011, -0.09 + i * 0.022).rotation.x = Math.PI / 2;
    // drink pouches, velcroed down, straws clamped
    const pouch = (x, z, ry, label, col, k) => {
      const p = new THREE.Group(); p.position.set(x, DESK_Y + 0.003, z); p.rotation.y = ry; room.add(p);
      const tx = T.drinkTex(label, col, k); tx.anisotropy = aniso;
      const m = add(p, pillowGeo(0.085, 0.12, 0.02, 3, 4, 0.5), new THREE.MeshLambertMaterial({ map: tx, flatShading: true }), 0, 0.004, 0);
      m.rotation.x = -Math.PI / 2;
      box(p, 0.06, 0.003, 0.03, M.velcro, 0, 0.0, 0.0);
      const straw = cyl(p, 0.004, 0.004, 0.06, 5, lam(0xe8e2d6), 0, 0.012, -0.085); straw.rotation.x = Math.PI / 2 - 0.25;
      cyl(p, 0.008, 0.008, 0.01, 6, lam(0x2f9a5a), 0, 0.018, -0.115).rotation.x = Math.PI / 2 - 0.25;
      return p;
    };
    pouch(0.27, -0.02, -0.25, 'COFFEE', '#6b3f22', 'BLACK · #4');
    pouch(0.36, -0.1, -0.55, 'COFFEE', '#6b3f22', 'BLACK · #5');
    pouch(-0.55, -0.42, 0.3, 'ORANGE', '#e27b1c', 'DRINK (sort of)');
    // a laminated procedure card under a bungee
    const pc = T.procTex(); pc.anisotropy = aniso;
    const card = plane(room, 0.11, 0.15, new THREE.MeshLambertMaterial({ map: pc }), 0.52, DESK_Y + 0.002, -0.4); card.rotation.x = -Math.PI / 2; card.rotation.z = 0.12;
    box(room, 0.14, 0.004, 0.012, lam(0x2f7fd0), 0.52, DESK_Y + 0.004, -0.38).rotation.y = -0.12;
  }

  await y();
  // ---- laptop (same footprint as the night-shift one), strapped down
  {
    const lap = new THREE.Group(); lap.position.set(0, DESK_Y, -0.12); room.add(lap);
    const shell = lam(0x2b2f39);
    box(lap, 0.34, 0.018, 0.23, shell, 0, 0.009, 0);
    const kb = box(lap, 0.3, 0.002, 0.11, new THREE.MeshLambertMaterial({ map: T.keyboardTex() }), 0, 0.019, -0.03);
    box(lap, 0.1, 0.001, 0.06, lam(0x353a46), 0, 0.019, 0.07);
    const lid = new THREE.Group(); lid.position.set(0, 0.018, -0.115); lid.rotation.x = -0.24; lap.add(lid);
    box(lid, 0.34, 0.225, 0.008, shell, 0, 0.1125, -0.004);
    const sw = 0.31, sh = sw / 1.6;
    const screen = new THREE.Mesh(new THREE.PlaneGeometry(sw, sh), new THREE.MeshBasicMaterial({ map: screenTexture, toneMapped: false, color: new THREE.Color(1.35, 1.35, 1.35) }));
    screen.position.set(0, 0.112, 0.0005); screen.layers.enable(SCREEN_LAYER); lid.add(screen);
    R.screen = screen; R.lid = lid;
    // a DIY LED strip on the bottom bezel, wired to the ground link: it blinks for the boss
    R.bossStrip = plane(lid, 0.26, 0.0055, glowMat(0x3a2408, 1), 0, 0.0078, 0.0012);
    // label-maker tape on the top bezel
    const tape = T.labelTape('DO NOT REBOOT DURING DOCKING', { w: 640, h: 56, font: 'bold 34px ui-monospace, Menlo, "DejaVu Sans Mono", monospace' }); tape.anisotropy = aniso;
    const lt = plane(lid, 0.125, 0.011, new THREE.MeshLambertMaterial({ map: tape }), 0.062, 0.2165, 0.0012); lt.rotation.z = -0.012;
    // bungee straps over the palm rest to the desk
    const bungee = lam(0x2f7fd0);
    tube(room, [[-0.25, DESK_Y + 0.001, -0.02], [-0.16, DESK_Y + 0.02, -0.03], [-0.1, DESK_Y + 0.021, -0.012], [-0.05, DESK_Y + 0.019, 0.04], [-0.03, DESK_Y + 0.001, 0.07]], 0.0035, bungee, 5, 16);
    tube(room, [[0.25, DESK_Y + 0.001, -0.02], [0.16, DESK_Y + 0.02, -0.03], [0.1, DESK_Y + 0.021, -0.012], [0.05, DESK_Y + 0.019, 0.04], [0.03, DESK_Y + 0.001, 0.07]], 0.0035, bungee, 5, 16);
    for (const x of [-0.25, 0.25, -0.03, 0.03]) cyl(room, 0.006, 0.006, 0.004, 6, M.dark, x, DESK_Y + 0.002, x * x > 0.01 ? -0.02 : 0.07);
  }

  await y();
  // ---- left: DAYS WITHOUT INCIDENT, the dog, Barry the plant under his grow light
  {
    const st = T.signTex(); st.anisotropy = aniso;
    const sign = new THREE.Group(); sign.position.set(-0.56, 1.6, WALL + 0.012); room.add(sign);
    box(sign, 0.27, 0.22, 0.012, M.panelDark, 0, 0, -0.008);
    plane(sign, 0.26, 0.211, new THREE.MeshLambertMaterial({ map: st }), 0, 0, 0.0);
    R.digitTex = T.digitTex(0);
    R.digit = plane(sign, 0.072, 0.096, new THREE.MeshBasicMaterial({ map: R.digitTex, color: new THREE.Color(3.2, 3.2, 3.2) }), 0, -0.0406, 0.002);
    R.sign = sign;
    R.incident = { t: -99, value: 0 };
    // the dog: a polaroid on a velcro dot, one corner lifting
    const dt = T.dogTex(); dt.anisotropy = aniso;
    const photo = new THREE.Group(); photo.position.set(-0.57, 1.27, WALL + 0.006); photo.rotation.z = 0.09; room.add(photo);
    const pg = new THREE.PlaneGeometry(0.12, 0.14, 2, 2);
    pg.attributes.position.setZ(8, 0.012); pg.attributes.position.setZ(6, 0.004);
    pg.computeVertexNormals();
    R.photo = add(photo, pg, new THREE.MeshLambertMaterial({ map: dt, side: THREE.DoubleSide }), 0, 0, 0);
    box(photo, 0.025, 0.018, 0.003, M.velcro, 0, 0.055, -0.002);
    // hydroponic pouch with Barry in it
    const pt = T.plantPouchTex(); pt.anisotropy = aniso;
    const pouch = add(room, pillowGeo(0.13, 0.16, 0.035, 4, 4, 0.5), new THREE.MeshLambertMaterial({ map: pt, flatShading: true }), -0.47, 0.92, WALL + 0.002);
    box(room, 0.14, 0.014, 0.02, M.trim, -0.47, 1.0, WALL + 0.012);
    R.leaves = [];
    const leafGeo = new THREE.BufferGeometry();
    const L = [[0, 0, 0], [0.034, 0.04, 0.01], [0, 0.08, 0.012], [-0.034, 0.04, 0.01], [0.03, 0.095, -0.004], [-0.03, 0.095, -0.004], [0, 0.125, -0.012]];
    const tri = (a, b, c) => [...L[a], ...L[b], ...L[c]];
    leafGeo.setAttribute('position', new THREE.Float32BufferAttribute([...tri(0, 1, 2), ...tri(0, 2, 3), ...tri(1, 4, 2), ...tri(3, 2, 5), ...tri(2, 4, 6), ...tri(2, 6, 5)], 3));
    leafGeo.computeVertexNormals();
    const leafMat = (c, e) => new THREE.MeshLambertMaterial({ color: c, emissive: e, side: THREE.DoubleSide, flatShading: true });
    const leafMats = [leafMat(0x4fbf3a, 0x2a7a18), leafMat(0x79d84a, 0x3a8a20), leafMat(0x37a032, 0x1f6414)];
    for (let i = 0; i < 11; i++) {
      const leaf = new THREE.Mesh(leafGeo, leafMats[i % 3]);
      const a = (i / 11) * Math.PI * 1.7 - Math.PI * 0.85;
      leaf.position.set(-0.47 + Math.sin(a) * 0.02, 1.0, WALL + 0.025 + (i % 3) * 0.008);
      leaf.rotation.order = 'ZYX'; leaf.userData.base = 0.25 + rnd() * 0.45; leaf.userData.z = -a * 0.45;
      leaf.scale.setScalar(1.15 + rnd() * 0.55);
      room.add(leaf); R.leaves.push(leaf);
    }
    // grow light
    box(room, 0.18, 0.018, 0.05, M.panelDark, -0.47, 1.17, WALL + 0.03);
    R.growStrip = box(room, 0.15, 0.004, 0.03, glowMat(0xff4fd8, 2.2), -0.47, 1.16, WALL + 0.035);
  }

  await y();
  // ---- right: comms panel, task lamp, the lasagne, the sparking access panel, duct tape
  {
    const ct = T.commsTex(); ct.anisotropy = aniso;
    const comms = new THREE.Group(); comms.position.set(0.585, 1.6, WALL + 0.012); room.add(comms);
    box(comms, 0.25, 0.19, 0.016, M.dark, 0, 0, -0.01);
    plane(comms, 0.24, 0.18, new THREE.MeshLambertMaterial({ map: ct }), 0, 0, 0);
    R.commsTex = T.commsDisplayTex();
    R.commsDisplay = plane(comms, 0.21, 0.049, new THREE.MeshBasicMaterial({ map: R.commsTex, color: new THREE.Color(1.4, 1.4, 1.4) }), 0, 0.0225, 0.001);
    R.commsLamp = cyl(comms, 0.017, 0.019, 0.012, 10, glowMat(0x5a3a10, 1), 0.088, 0.066, 0.006); R.commsLamp.rotation.x = Math.PI / 2;
    R.comms = { t: -99, on: false };
    // lasagne pouch, velcroed to the wall at desk height
    const lt = T.lasagneTex(); lt.anisotropy = aniso;
    const las = new THREE.Group(); las.position.set(0.4, 0.855, WALL + 0.004); las.rotation.z = -0.07; room.add(las);
    add(las, pillowGeo(0.12, 0.15, 0.03, 4, 5, 0.45), new THREE.MeshLambertMaterial({ map: lt, flatShading: true }), 0, 0, 0);
    cyl(las, 0.009, 0.009, 0.03, 6, lam(0x3a8a5a), 0.03, -0.085, 0.012);
    R.lasagne = las; R.blob = null;
    // gooseneck task lamp, warm
    tube(room, [[0.62, 1.1, WALL + 0.01], [0.62, 1.2, -0.48], [0.56, 1.26, -0.4], [0.48, 1.23, -0.35]], 0.007, M.dark, 5, 20);
    box(room, 0.04, 0.05, 0.02, M.dark, 0.62, 1.1, WALL + 0.01);
    const head = cyl(room, 0.018, 0.04, 0.05, 8, lam(0x3a3f4c), 0.47, 1.215, -0.34); head.rotation.x = 0.35; head.rotation.z = -0.2;
    R.lampBulb = cyl(room, 0.034, 0.034, 0.004, 10, glowMat(0xffc27a, 4), 0.466, 1.19, -0.333); R.lampBulb.rotation.x = 0.35; R.lampBulb.rotation.z = -0.2;
    // access panel: cover hanging open on its tether, wires out, sparking
    const ap = new THREE.Group(); ap.position.set(0.82, 0.93, WALL + 0.01); room.add(ap);
    box(ap, 0.16, 0.12, 0.02, lam(0x15171d), 0, 0, -0.005);
    const cover = box(ap, 0.16, 0.12, 0.008, M.panel, 0, -0.1, 0.05); cover.rotation.x = 1.0; cover.rotation.z = 0.25;
    tube(ap, [[-0.03, 0.0, 0.0], [-0.05, 0.03, 0.06], [0.01, 0.05, 0.09]], 0.004, lam(0xd83a3a), 4, 10);
    tube(ap, [[0.02, -0.01, 0.0], [0.05, 0.02, 0.05], [0.03, 0.06, 0.08]], 0.004, lam(0xe8c23a), 4, 10);
    tube(ap, [[0.0, 0.0, 0.0], [-0.02, -0.03, 0.07], [0.02, -0.02, 0.1]], 0.004, lam(0x3a6fb0), 4, 10);
    R.sparks = new Sparks(room, new THREE.Vector3(0.83, 0.98, WALL + 0.1));
    // coolant line with a leaky joint
    tube(room, [[0.55, 1.12, WALL + 0.015], [0.9, 1.12, WALL + 0.015], [XR, 1.14, WALL + 0.015]], 0.011, lam(0x8fa6b8), 6, 8);
    cyl(room, 0.018, 0.018, 0.035, 8, M.metal, 0.97, 1.12, WALL + 0.015).rotation.z = Math.PI / 2;
    const ln = T.labelTape('COOLANT B', { w: 256, h: 48, font: 'bold 30px "Arial Narrow", Arial, sans-serif', bg: '#2d7fd0', ink: '#ffffff' });
    plane(room, 0.07, 0.013, new THREE.MeshLambertMaterial({ map: ln }), 0.76, 1.12, WALL + 0.028);
    R.vapour = new Vapour(room, new THREE.Vector3(0.98, 1.13, WALL + 0.05), softTex());
    // duct tape, obviously
    const tape = add(room, new THREE.TorusGeometry(0.04, 0.02, 6, 12), lam(0x9aa0a8), 1.0, 1.36, WALL + 0.025);
    box(room, 0.03, 0.02, 0.003, M.velcro, 1.0, 1.36, WALL + 0.002);
  }

  await y();
  // ---- left cap: cargo bags, fire extinguisher
  {
    const bags = [['SOCKS', -0.3, 0.6], ['MORE SOCKS', 0.3, 0.6], ['CABLES (??)', -0.3, 1.1], ['DO NOT OPEN', 0.35, 1.15]];
    for (const [txt, z, y] of bags) {
      const t = T.ctbTex(txt); t.anisotropy = aniso;
      const b = add(room, pillowGeo(0.42, 0.4, 0.2, 4, 4, 0.35), new THREE.MeshLambertMaterial({ map: t, flatShading: true }), XL + 0.04, y, z + 0.3);
      b.rotation.y = Math.PI / 2;
    }
    const ex = cyl(room, 0.05, 0.05, 0.36, 8, lam(0xc8322a), XL + 0.09, 1.62, 1.1); ex.rotation.z = 0.1;
  }

  await y();
  // ---- right cap: the hatch
  {
    const hz = 0.48, hy = 1.12;
    const hatch = new THREE.Group(); hatch.position.set(XR, hy, hz); hatch.rotation.y = -Math.PI / 2; room.add(hatch);
    const rrect = (w, h, r) => { const s = new THREE.Shape(); s.moveTo(-w / 2 + r, -h / 2); s.lineTo(w / 2 - r, -h / 2); s.quadraticCurveTo(w / 2, -h / 2, w / 2, -h / 2 + r); s.lineTo(w / 2, h / 2 - r); s.quadraticCurveTo(w / 2, h / 2, w / 2 - r, h / 2); s.lineTo(-w / 2 + r, h / 2); s.quadraticCurveTo(-w / 2, h / 2, -w / 2, h / 2 - r); s.lineTo(-w / 2, -h / 2 + r); s.quadraticCurveTo(-w / 2, -h / 2, -w / 2 + r, -h / 2); return s; };
    const frame = rrect(1.0, 1.0, 0.16); const hole = rrect(0.8, 0.8, 0.12); frame.holes.push(hole);
    const hz2 = T.hazardTex(); hz2.repeat.set(8, 8);
    add(hatch, new THREE.ExtrudeGeometry(frame, { depth: 0.05, bevelEnabled: true, bevelThickness: 0.01, bevelSize: 0.01, bevelSegments: 1, curveSegments: 3 }), new THREE.MeshLambertMaterial({ map: hz2, flatShading: true, emissive: 0xffffff, emissiveMap: hz2, emissiveIntensity: 0.16 }), 0, 0, 0);
    R.hatchStrip = box(hatch, 0.6, 0.014, 0.02, glowMat(0x9cc8ff, 2.2), 0, 0.56, 0.03);
    box(hatch, 0.64, 0.03, 0.03, M.panelDark, 0, 0.575, 0.015);
    const ht = T.hatchTex(); ht.anisotropy = aniso;
    const door = add(hatch, new THREE.ExtrudeGeometry(rrect(0.78, 0.78, 0.11), { depth: 0.035, bevelEnabled: true, bevelThickness: 0.008, bevelSize: 0.008, bevelSegments: 1, curveSegments: 3 }), lam(0xc9ced6, { emissive: 0x1c2333 }), 0, 0, 0.005);
    const face = plane(hatch, 0.68, 0.68, new THREE.MeshLambertMaterial({ map: ht, emissive: 0xffffff, emissiveMap: ht, emissiveIntensity: 0.12 }), 0, 0, 0.05);
    // the wheel
    const wheel = new THREE.Group(); wheel.position.set(0, -0.06, 0.08); hatch.add(wheel);
    add(wheel, new THREE.TorusGeometry(0.13, 0.016, 6, 14), lam(0x5a616e));
    for (let i = 0; i < 3; i++) { const s = box(wheel, 0.26, 0.02, 0.018, lam(0x5a616e), 0, 0, 0); s.rotation.z = i * Math.PI / 3; }
    cyl(wheel, 0.035, 0.035, 0.04, 8, M.dark, 0, 0, 0).rotation.x = Math.PI / 2;
    R.wheel = wheel;
    // small window in the hatch, and the status lamp
    add(hatch, new THREE.CircleGeometry(0.055, 14), glowMat(0x0b1424, 1), -0.2, 0.2, 0.052);
    add(hatch, new THREE.TorusGeometry(0.06, 0.01, 5, 14), M.trim, -0.2, 0.2, 0.054);
    R.hatchLamp = cyl(hatch, 0.016, 0.016, 0.012, 10, glowMat(0x39ff7a, 2.5), 0.45, 0.45, 0.06); R.hatchLamp.rotation.x = Math.PI / 2;
    R.hatch = hatch;
    // in case of fire
    const fc = T.fireCardTex(); fc.anisotropy = aniso;
    const card = plane(room, 0.15, 0.2, new THREE.MeshLambertMaterial({ map: fc }), XR - 0.046, 1.32, -0.25);
    card.rotation.y = -Math.PI / 2; card.rotation.x = 0.0; card.rotation.z = 0.04;
  }

  await y();
  // ---- floating junk
  const blob = blobTex();
  const mkShadow = () => { const s = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), new THREE.MeshBasicMaterial({ map: blob, transparent: true, depthWrite: false, opacity: 0.4, color: 0x000000 })); s.rotation.x = -Math.PI / 2; s.renderOrder = 1; room.add(s); return s; };
  R.floaters = [];
  const canDefs = [['#1b2a8f', '#e8e04a', 'VOLT'], ['#101010', '#7cff3a', 'NRG'], ['#d8d8d8', '#d82a2a', 'RUSH'], ['#ff7a1a', '#222', 'BLAZE'], ['#5a1a8a', '#ff5fd0', 'HYPR'], ['#0f6e6a', '#f4f1e4', 'ZERO-G']];
  const canMats = canDefs.map(([a, b, t]) => [new THREE.MeshLambertMaterial({ map: T.canTex(a, b, t), flatShading: true }), lam(0xc2c7cf)]);
  const canGeo = new THREE.CylinderGeometry(0.033, 0.033, 0.12, 9);
  const canAnchors = [
    [0.4, 1.12, -0.16], [-0.3, 1.6, -0.4], [0.22, 1.95, 0.28], [-0.2, 1.75, 0.0], [0.88, 1.25, -0.3], [0.36, 1.86, -0.2],
    [-0.22, 2.0, 0.55], [0.52, 0.98, 0.1], [-0.68, 1.45, 0.12], [0.95, 1.55, 0.35], [0.42, 1.66, 0.42], [-0.4, 0.94, 0.16],
  ];
  R.cans = canAnchors.map((a, i) => {
    const [side, top] = canMats[i % canMats.length];
    const m = new THREE.Mesh(canGeo, [side, top, top]); room.add(m);
    const f = new Floater(m, { anchor: a, spin: 0.18 + rnd() * 0.35 }); f.shadow = mkShadow();
    f.spawnFrom.set((rnd() - 0.5) * 0.6, 0.5 + rnd() * 0.3, 0.6);
    R.floaters.push(f); m.visible = false; return f;
  });
  // the pen, always: drifting in front of the earth
  {
    const pen = new THREE.Group();
    cyl(pen, 0.0045, 0.0045, 0.13, 6, lam(0x2456c8), 0, 0, 0);
    cyl(pen, 0.0048, 0.0048, 0.03, 6, lam(0xf2f2f2), 0, 0.05, 0);
    cyl(pen, 0.0045, 0.001, 0.012, 6, lam(0x888888), 0, -0.07, 0);
    room.add(pen);
    const f = new Floater(pen, { anchor: [-0.17, 1.32, -0.2], amp: [0.06, 0.05, 0.04], spin: 0.5 }); f.shadow = mkShadow();
    R.floaters.push(f); R.pen = f;
  }
  // sock + spoon overhead
  {
    const sock = new THREE.Group(); const sm = lam(0xe8e2d6), stripe = lam(0xd84a4a);
    box(sock, 0.06, 0.13, 0.035, sm, 0, 0, 0); box(sock, 0.061, 0.02, 0.036, stripe, 0, 0.05, 0);
    box(sock, 0.06, 0.035, 0.1, sm, 0, -0.06, 0.035).rotation.x = 0.2;
    room.add(sock); R.floaters.push(new Floater(sock, { anchor: [-0.35, 1.98, 0.25], spin: 0.12 }));
    const spoon = new THREE.Group(); cyl(spoon, 0.003, 0.003, 0.12, 5, M.metal, 0, 0, 0);
    const bowl = add(spoon, new THREE.SphereGeometry(0.016, 6, 4), M.metal, 0, 0.065, 0); bowl.scale.set(1, 1.4, 0.4);
    room.add(spoon); R.floaters.push(new Floater(spoon, { anchor: [0.42, 2.02, 0.6], spin: 0.4 }));
  }
  // ration wrappers + crumbs (the generic "butts")
  R.wrappers = [];
  {
    const wrapAnchors = [[0.5, 1.45, -0.05], [0.46, 1.32, -0.44], [-0.14, 1.72, -0.22], [0.3, 1.5, 0.12], [-0.56, 1.42, -0.28], [0.72, 1.12, 0.1], [-0.08, 2.04, 0.32], [0.2, 1.84, 0.62]];
    const hues = ['#d8752a', '#3a6fb0', '#2f9a5a', '#c0392b'];
    const crumbMat = lam(0x9a6a3a);
    const crumbGeo = new THREE.TetrahedronGeometry(0.006);
    wrapAnchors.forEach((a, i) => {
      const g = new THREE.Group();
      const geo = new THREE.IcosahedronGeometry(0.028, 0);
      const p = geo.attributes.position;
      for (let k = 0; k < p.count; k++) { const s = 0.7 + rnd() * 0.6; p.setXYZ(k, p.getX(k) * s * 1.3, p.getY(k) * s * 0.55, p.getZ(k) * s); }
      geo.computeVertexNormals();
      add(g, geo, new THREE.MeshLambertMaterial({ map: T.wrapperTex(hues[i % 4]), flatShading: true }));
      for (let c = 0; c < 5; c++) add(g, crumbGeo, crumbMat, (rnd() - 0.5) * 0.12, (rnd() - 0.5) * 0.1, (rnd() - 0.5) * 0.12);
      room.add(g); g.visible = false;
      const f = new Floater(g, { anchor: a, spin: 0.25 + rnd() * 0.3 }); f.shadow = mkShadow();
      f.spawnFrom.set(0, 0.2, 0.3);
      R.floaters.push(f); R.wrappers.push(f);
    });
  }

  await y();
  // ---- lights
  R.hemi = new THREE.HemisphereLight(0x6f86c8, 0x1a1626, 0.6); scene.add(R.hemi);
  // one cabin light between the two strips (one light fewer per fragment on phones)
  R.cabin = [new THREE.PointLight(0x8fa8ff, 1, 5, 1.2)];
  R.cabin[0].position.set(0, YT - 0.15, 0.45); scene.add(...R.cabin);
  R.screenLight = new THREE.PointLight(0x7fa4ff, 1.6, 1.4, 1.5); R.screenLight.position.set(0, DESK_Y + 0.16, -0.02); scene.add(R.screenLight);
  R.earthLight = new THREE.PointLight(0x9cc0ff, 1.2, 2.8, 1.2); R.earthLight.position.set(PORT.x, PORT.y, FZ + 0.15); scene.add(R.earthLight);
  R.lamp = new THREE.SpotLight(0xffb066, 6, 2.2, 0.75, 0.6, 1.3);
  R.lamp.position.set(0.47, 1.2, -0.33); R.lamp.target.position.set(0.33, DESK_Y, -0.25); scene.add(R.lamp, R.lamp.target);
  R.growLight = new THREE.PointLight(0xff4fd8, 0.9, 0.75, 1.6); R.growLight.position.set(-0.47, 1.1, WALL + 0.12); scene.add(R.growLight);
  R.sparkLight = new THREE.PointLight(0xffa040, 0, 1.4, 1.6); R.sparkLight.position.set(0.83, 0.98, WALL + 0.12); scene.add(R.sparkLight);
  R.alertLight = new THREE.PointLight(0xff9a30, 0, 2.4, 1.3); R.alertLight.position.set(0.1, 1.12, -0.3); scene.add(R.alertLight);

  await y();
  // ---- crumbs: a trail that drifts past the porthole (the `crumbs` gag)
  {
    const n = 36, geo = new THREE.TetrahedronGeometry(0.009);
    R.crumbs = new THREE.InstancedMesh(geo, new THREE.MeshLambertMaterial({ color: 0xd8a060, emissive: 0x4a2e12, flatShading: true }), n); R.crumbs.frustumCulled = false; R.crumbs.visible = false;
    R.crumbData = Array.from({ length: n }, (_, i) => ({ lag: i * 0.32 + rnd() * 0.3, off: new THREE.Vector3((rnd() - 0.5) * 0.04, (rnd() - 0.5) * 0.07, (rnd() - 0.5) * 0.06), s: 0.6 + rnd() * 1.1, spin: rnd() * 3 }));
    R.crumbT = -99; room.add(R.crumbs);
  }

  scene.background = null;
  await y();
  // ---- merge everything that never moves into one mesh per material (draw calls ~300 -> ~110)
  const keep = new Set([R.screen, R.photo, R.ribbon, R.wheel, R.glass, R.marquee, R.digit, R.commsDisplay, R.clockFace, ...R.leaves]);
  for (const f of R.floaters) { keep.add(f.obj); if (f.shadow) keep.add(f.shadow); }
  R.merged = mergeStatic(room, keep);
  return R;
}

// Bake static meshes into one geometry per shared material (position/normal/uv, non-indexed).
function mergeStatic(root, keep) {
  root.updateMatrixWorld(true);
  const byMat = new Map();
  root.traverse((o) => {
    if (!o.isMesh || o.isInstancedMesh || Array.isArray(o.material) || o.material.transparent || o.layers.mask !== 1) return;
    for (let p = o; p && p !== root; p = p.parent) if (keep.has(p)) return;
    if (!byMat.has(o.material)) byMat.set(o.material, []);
    byMat.get(o.material).push(o);
  });
  let n = 0;
  for (const [mat, list] of byMat) {
    if (list.length < 2) continue;
    const parts = list.map((m) => {
      const g = (m.geometry.index ? m.geometry.toNonIndexed() : m.geometry.clone());
      g.applyMatrix4(m.matrixWorld);
      if (!g.attributes.normal) g.computeVertexNormals();
      return g;
    });
    const count = parts.reduce((s, g) => s + g.attributes.position.count, 0);
    const pos = new Float32Array(count * 3), nor = new Float32Array(count * 3), uv = new Float32Array(count * 2);
    let o = 0;
    for (const g of parts) {
      const c = g.attributes.position.count;
      pos.set(g.attributes.position.array.subarray(0, c * 3), o * 3);
      nor.set(g.attributes.normal.array.subarray(0, c * 3), o * 3);
      if (g.attributes.uv) uv.set(g.attributes.uv.array.subarray(0, c * 2), o * 2);
      o += c; g.dispose();
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    geo.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
    geo.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
    geo.computeBoundingSphere();
    const inv = new THREE.Matrix4().copy(root.matrixWorld).invert();
    geo.applyMatrix4(inv);
    root.add(new THREE.Mesh(geo, mat));
    for (const m of list) m.parent.remove(m);
    n += list.length - 1;
  }
  return n;
}

export { Floater };
