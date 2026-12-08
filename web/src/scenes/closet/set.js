// The server closet. Units are metres; the dev sits at z ≈ 0.5 facing -z.
// An aisle of racks down both side walls, fronts facing in, and at the end of it
// a white folding table wedged between them against a cinder-block wall. One bare
// bulb on a cord, a dripping pipe, a steel door on the right, a barred
// street-level window over a camp cot on the left.
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { SCREEN_LAYER } from '../../pixel.ts';
import { playSfx } from '../sound.ts';
import {
  mulberry, canvasTex, blockTex, concreteTex, serverTex, signTex, powerStripTex, canTex, psuTex, psuLabelTex,
  doorTex, extinguisherTagTex, extinguisherBodyTex, stickyTex, StreetView, UpsLcd,
} from './tex.js';

// a build without a yield point (tools, tests)
const noYield = () => Promise.resolve();

const rnd = mulberry(4242);
export const TOP = 0.74;                 // table top
export const BACK = -0.75;               // back wall
const W = 2.4, H = 2.3, FRONT = 1.9;     // room: x -1.2..1.2, z BACK..FRONT
const AISLE = 0.58;                      // rack fronts at x = ±AISLE
const SPOT = 2.6, FILL = 0.7, BOUNCE = 1.2; // the bulb: shadowed downlight, unshadowed fill, bounce off the table
export const OCCLUDER_LAYER = 6;         // the laptop: the only occluders the screen mask needs

const lam = (color, extra = {}) => new THREE.MeshLambertMaterial({ color, ...extra });
const basic = (color, extra = {}) => new THREE.MeshBasicMaterial({ color, ...extra });
function box(w, h, d, mat, x, y, z, parent, { cast = true } = {}) {
  const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat);
  m.position.set(x, y, z); m.castShadow = cast; m.receiveShadow = true; parent.add(m); return m;
}
function cyl(rt, rb, h, mat, x, y, z, parent, seg = 12) {
  const m = new THREE.Mesh(new THREE.CylinderGeometry(rt, rb, h, seg), mat);
  m.position.set(x, y, z); m.castShadow = true; m.receiveShadow = true; parent.add(m); return m;
}
function plane(w, h, mat, x, y, z, parent, ry = 0) {
  const m = new THREE.Mesh(new THREE.PlaneGeometry(w, h), mat);
  m.position.set(x, y, z); m.rotation.y = ry; m.receiveShadow = true; parent.add(m); return m;
}

// cables collect here and are merged into one mesh per material at the end
class CableRun {
  constructor() { this.geos = new Map(); }
  add(pts, r = 0.006, mat = 'black') {
    const curve = new THREE.CatmullRomCurve3(pts.map(p => (p.isVector3 ? p : new THREE.Vector3(...p))));
    const g = new THREE.TubeGeometry(curve, Math.max(8, pts.length * 7), r, 5);
    if (!this.geos.has(mat)) this.geos.set(mat, []);
    this.geos.get(mat).push(g);
  }
  // a cable sagging between two points
  sag(a, b, drop, r, mat) {
    const mid = [(a[0] + b[0]) / 2, Math.min(a[1], b[1]) - drop, (a[2] + b[2]) / 2];
    const q1 = [a[0] * 0.75 + b[0] * 0.25, (a[1] * 0.4 + mid[1] * 0.6), a[2] * 0.75 + b[2] * 0.25];
    const q2 = [a[0] * 0.25 + b[0] * 0.75, (b[1] * 0.4 + mid[1] * 0.6), a[2] * 0.25 + b[2] * 0.75];
    this.add([a, q1, mid, q2, b], r, mat);
  }
  build(parent, mats) {
    for (const [k, list] of this.geos) {
      const m = new THREE.Mesh(mergeGeometries(list), mats[k]);
      m.castShadow = true; m.receiveShadow = true; parent.add(m);
    }
  }
}

// Bake a small multi-part prop into one vertex-coloured mesh (untextured parts only).
const bakedMat = new THREE.MeshLambertMaterial({ vertexColors: true });
function bake(group, skip = new Set()) {
  group.updateMatrixWorld(true);
  const inv = group.matrixWorld.clone().invert(), geos = [], gone = [];
  group.traverse((o) => {
    if (!o.isMesh || o === group || skip.has(o) || [...skip].some(k => k.getObjectById?.(o.id))) return;
    const g = (o.geometry.index ? o.geometry.toNonIndexed() : o.geometry.clone());
    g.applyMatrix4(new THREE.Matrix4().multiplyMatrices(inv, o.matrixWorld));
    for (const n of Object.keys(g.attributes)) if (!['position', 'normal'].includes(n)) g.deleteAttribute(n);
    const c = (Array.isArray(o.material) ? o.material[0] : o.material).color, n = g.attributes.position.count;
    const col = new Float32Array(n * 3); for (let i = 0; i < n; i++) col.set([c.r, c.g, c.b], i * 3);
    g.setAttribute('color', new THREE.BufferAttribute(col, 3)); g.clearGroups();
    geos.push(g); gone.push(o);
  });
  if (!geos.length) return null;
  gone.forEach(o => o.parent.remove(o));
  const m = new THREE.Mesh(mergeGeometries(geos), bakedMat); m.castShadow = m.receiveShadow = true; group.add(m);
  return m;
}

// Merge every static mesh under `root` into one mesh per material: a few dozen
// draw calls instead of a few hundred (the pipeline renders the set 4-5 times a frame).
function mergeStatic(root, keep) {
  root.updateMatrixWorld(true);
  const buckets = new Map(), victims = [];
  const kept = (o) => { for (let p = o; p && p !== root; p = p.parent) if (keep.has(p)) return true; return false; };
  const keyOf = (m) => `${m.type}|${m.color?.getHexString()}|${m.map?.uuid}|${m.side}|${m.transparent}|${m.opacity}`;
  const push = (mat, geo, cast) => {
    const k = keyOf(mat) + '|' + cast;
    if (!buckets.has(k)) buckets.set(k, { mat, cast, geos: [] });
    buckets.get(k).geos.push(geo);
  };
  root.traverse((o) => {
    if (!o.isMesh || o.isInstancedMesh || kept(o) || o.layers.mask !== 1) return;
    let g = o.geometry.index ? o.geometry.toNonIndexed() : o.geometry.clone();
    g.applyMatrix4(o.matrixWorld);
    for (const name of Object.keys(g.attributes)) if (!['position', 'normal', 'uv'].includes(name)) g.deleteAttribute(name);
    if (!g.attributes.uv) g.setAttribute('uv', new THREE.Float32BufferAttribute(new Float32Array(g.attributes.position.count * 2), 2));
    if (Array.isArray(o.material)) {
      const groups = g.groups.length ? g.groups : [{ start: 0, count: g.attributes.position.count, materialIndex: 0 }];
      for (const gr of groups) {
        const sub = new THREE.BufferGeometry();
        for (const [name, a] of Object.entries(g.attributes)) sub.setAttribute(name, new THREE.BufferAttribute(a.array.slice(gr.start * a.itemSize, (gr.start + gr.count) * a.itemSize), a.itemSize));
        push(o.material[gr.materialIndex], sub, o.castShadow);
      }
    } else { g.clearGroups(); push(o.material, g, o.castShadow); }
    victims.push(o);
  });
  for (const o of victims) o.parent.remove(o);
  for (const { mat, cast, geos } of buckets.values()) {
    const m = new THREE.Mesh(mergeGeometries(geos), mat);
    m.castShadow = cast; m.receiveShadow = true; root.add(m);
  }
}

export async function buildCloset(scene, screenTexture, { portrait = false } = {}, y = noYield) {
  const room = new THREE.Group(); scene.add(room);
  const R = { room, t: 0, portrait };
  R.fx = new THREE.Group(); scene.add(R.fx); // particles: kept out of the line + mask passes
  const cables = new CableRun();

  await y();
  // ---------- shell ----------
  const wallTex = blockTex(); wallTex.repeat.set(W / 1.6, H / 1.6); wallTex.offset.set(0.09, 0.02);
  const wallMat = lam(0xffffff, { map: wallTex });
  const wallTexSide = blockTex(); wallTexSide.repeat.set((FRONT - BACK) / 1.6, H / 1.6);
  const sideMat = lam(0xffffff, { map: wallTexSide });
  const floorTex = concreteTex(110); floorTex.repeat.set(3, 3);
  const floor = new THREE.Mesh(new THREE.PlaneGeometry(W, FRONT - BACK), lam(0xffffff, { map: floorTex }));
  floor.rotation.x = -Math.PI / 2; floor.position.set(0, 0, (BACK + FRONT) / 2); floor.receiveShadow = true; room.add(floor);
  const ceilTex = concreteTex(165, false); ceilTex.repeat.set(2, 2);
  const ceil = new THREE.Mesh(new THREE.PlaneGeometry(W, FRONT - BACK), lam(0xffffff, { map: ceilTex }));
  ceil.rotation.x = Math.PI / 2; ceil.position.set(0, H, (BACK + FRONT) / 2); room.add(ceil);
  plane(W, H, wallMat, 0, H / 2, BACK, room);
  plane(W, H, wallMat, 0, H / 2, FRONT, room, Math.PI);
  // left wall with the street-level window
  const lx = -W / 2, wz0 = 0.7, wz1 = 1.3, wy0 = 1.8, wy1 = 2.12;
  for (const [z0, z1, y0, y1] of [[BACK, wz0, 0, H], [wz1, FRONT, 0, H], [wz0, wz1, 0, wy0], [wz0, wz1, wy1, H]]) {
    const p = new THREE.Mesh(new THREE.PlaneGeometry(z1 - z0, y1 - y0), sideMat);
    p.rotation.y = Math.PI / 2; p.position.set(lx, (y0 + y1) / 2, (z0 + z1) / 2); p.receiveShadow = true; p.castShadow = true; room.add(p);
  }
  // right wall with the steel door
  const rx = W / 2, dz0 = 0.82, dz1 = 1.66, dh = 2.02;
  for (const [z0, z1, y0, y1] of [[BACK, dz0, 0, H], [dz1, FRONT, 0, H], [dz0, dz1, dh, H]]) {
    const p = new THREE.Mesh(new THREE.PlaneGeometry(z1 - z0, y1 - y0), sideMat);
    p.rotation.y = -Math.PI / 2; p.position.set(rx, (y0 + y1) / 2, (z0 + z1) / 2); p.receiveShadow = true; room.add(p);
  }

  await y();
  // ---------- racks: two down each side wall, fronts facing the aisle ----------
  // Each rack is built in a local frame (front at z = 0 facing +z, width along x)
  // and turned to face the aisle.
  const rackDark = lam(0x2e2e2e), rackFrame = lam(0x444444), inside = lam(0x0a0a0a);
  const leds = [];
  const UNIT = 0.0445, RW = 0.58, RD = 0.6, RH = 2.02;
  const faceTex = {};
  const faceMat = (kind, u, seed) => { const k = `${kind}${u}${seed % 7}`; if (!faceTex[k]) faceTex[k] = lam(0xffffff, { map: serverTex(kind, u, seed % 7 + 1) }); return faceTex[k]; };
  function rack(side, zc, closed, units) {
    const g = new THREE.Group();
    g.position.set(side * AISLE, 0, zc); g.rotation.y = side < 0 ? Math.PI / 2 : -Math.PI / 2; room.add(g);
    const x0 = -RW / 2, x1 = RW / 2;
    if (closed) {
      box(0.02, RH, RD, rackDark, x0 + 0.01, RH / 2, -RD / 2, g); box(0.02, RH, RD, rackDark, x1 - 0.01, RH / 2, -RD / 2, g);
      box(RW, 0.04, RD, rackDark, 0, RH - 0.02, -RD / 2, g);
      box(RW - 0.04, RH, 0.01, inside, 0, RH / 2, -RD + 0.01, g, { cast: false });
      box(RW, 0.08, 0.03, rackFrame, 0, 0.06, -0.015, g); // kick plate, raised: something can live under it
    } else {
      for (const x of [x0 + 0.02, x1 - 0.02]) for (const z of [-RD + 0.04, -0.02]) box(0.04, RH, 0.04, rackFrame, x, RH / 2, z, g);
      for (const y of [0.04, RH - 0.03]) { box(RW, 0.04, 0.04, rackFrame, 0, y, -0.02, g); box(RW, 0.04, 0.04, rackFrame, 0, y, -RD + 0.04, g); }
      box(RW - 0.04, RH, 0.01, inside, 0, RH / 2, -RD + 0.005, g, { cast: false });
    }
    box(0.03, RH - 0.06, 0.02, rackFrame, x0 + 0.035, RH / 2, -0.01, g); box(0.03, RH - 0.06, 0.02, rackFrame, x1 - 0.035, RH / 2, -0.01, g);
    const local = [];
    for (const [kind, u, y, seed] of units) {
      const ux0 = x0 + 0.05, ux1 = x1 - 0.05, w = ux1 - ux0, h = u * UNIT - 0.003, d = RD - 0.08;
      const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), [rackDark, rackDark, rackDark, rackDark, faceMat(kind, u, seed), rackDark]);
      m.position.set(0, y + h / 2, -0.02 - d / 2); m.castShadow = m.receiveShadow = true; g.add(m);
      const px = (p) => ux0 + (p / 256) * w, zf = -0.017;
      if (kind === 'vents') {
        local.push([px(236), y + h - 0.012, zf, 'pwr'], [px(222), y + h - 0.012, zf, 'act']);
        for (let k = 0; k < 6; k++) local.push([px(132 + k * 13), y + h - 0.012, zf, k % 3 ? 'nic' : 'act']); // a row of port lights
      }
      else if (kind === 'drives') {
        const rows = Math.max(1, Math.floor(u / 1.5)), cw = (256 - 40) / 6, rh = (24 * u - 6) / rows;
        for (let a = 0; a < rows; a++) for (let b = 0; b < 6; b++) local.push([px(16 + b * cw + cw - 9), y + h - (3 + a * rh + 4) / (24 * u) * h, zf, 'hdd']);
        local.push([px(240), y + 0.01, zf, 'pwr']);
      } else if (kind === 'switch') {
        for (let a = 0; a < 2; a++) for (let b = 0; b < 12; b++) local.push([px(22 + b * 15 + Math.floor(b / 6) * 8 + 6), y + h - (3 + a * 11 + 1) / 24 * h, zf, 'port', true]);
      } else if (kind === 'ups') {
        local.push([px(110), y + h * 0.78, zf, 'pwr'], [px(122), y + h * 0.78, zf, 'ups']);
        R.upsLocal = { g, x: ux0 + 0.105, y: y + h * 0.45, z: zf + 0.002 };
      }
    }
    g.updateMatrixWorld(true);
    for (const [x, y, z, kind, small] of local) {
      const p = g.localToWorld(new THREE.Vector3(x, y, z));
      leds.push({ p, q: g.quaternion.clone(), kind, small });
    }
    return g;
  }
  const U = (list) => { let y = 0.12, s = 0; return list.map(([k, u, gap = 0]) => { y += gap; const r = [k, u, y, s++ * 3 + u]; y += u * UNIT; return r; }); };
  // left, back: a full cabinet. left, front: storage and a heap of blanks
  const lbUnits = U([['vents', 2], ['drives', 3], ['vents', 2], ['vents', 2], ['vents', 1], ['vents', 1], ['blank', 1], ['drives', 3], ['vents', 2], ['vents', 2], ['blank', 2], ['vents', 1], ['vents', 1], ['vents', 1], ['blank', 1], ['switch', 1], ['patch', 1], ['vents', 2], ['blank', 2], ['vents', 1], ['vents', 1]]);
  const lb = rack(-1, -0.45, true, lbUnits);
  rack(-1, 0.15, true, U([['drives', 4], ['drives', 4], ['blank', 2], ['vents', 2], ['vents', 2, 0.05], ['vents', 1], ['blank', 3], ['vents', 2], ['drives', 3], ['vents', 1, 0.1], ['vents', 1], ['blank', 4]]));
  // right, back: an open frame, half empty, the core switch and its patch-cable waterfall
  const rbUnits = U([['vents', 2], ['vents', 2], ['blank', 2, 0.1], ['vents', 1, 0.2], ['vents', 1], ['vents', 2, 0.2], ['switch', 1, 0.2], ['patch', 1], ['switch', 1], ['vents', 1, 0.05]]);
  const rb = rack(1, -0.45, false, rbUnits);
  // right, front: a cabinet with the UPS at eye height (the only clock in the room)
  const rf = rack(1, 0.15, true, U([['vents', 2], ['vents', 2], ['drives', 3], ['blank', 2], ['vents', 2], ['ups', 3, 0.42], ['vents', 1], ['vents', 2, 0.05], ['blank', 1], ['vents', 1], ['vents', 2], ['blank', 3]]));
  R.lcd = new UpsLcd();
  if (R.upsLocal) {
    const { g, x, y, z } = R.upsLocal;
    const lcd = plane(0.15, 0.06, basic(0xffffff, { map: R.lcd.tex }), x + 0.075, y, z, g);
    lcd.castShadow = false; R.lcdMesh = lcd;
    R.lcdWorld = lcd.getWorldPosition(new THREE.Vector3());
  }
  // patch cables pouring out of the left-back cabinet's patch panel, looping down its face
  // (on the left, so the drip on the right falls past a calm wall)
  {
    const pts = (arr) => arr.map(([x, y, z]) => lb.localToWorld(new THREE.Vector3(x, y, z)));
    const ySw = lbUnits.find(u => u[0] === 'patch')[2];
    for (let i = 0; i < 12; i++) {
      const x0 = -0.2 + i * 0.033, y0 = ySw + 0.02 + (i % 2) * 0.012;
      cables.add(pts([[x0, y0, 0.0], [x0 + 0.01, y0 - 0.1, 0.04 + rnd() * 0.03], [x0 - 0.06 + rnd() * 0.12, y0 - 0.35 - rnd() * 0.4, 0.06 + rnd() * 0.03], [-0.25 + rnd() * 0.04, 0.6 + rnd() * 0.3, 0.02], [-0.27, 0.3, 0.0]]), 0.004, i % 3 ? 'white' : 'grey');
    }
  }
  // the zip-tied fan on top of the right-front rack, blades visible
  R.fan = new THREE.Group(); rf.add(R.fan); R.fan.position.set(0.08, RH + 0.075, -0.06);
  box(0.15, 0.15, 0.035, lam(0x303030), 0, 0, 0, R.fan);
  R.fanBlades = new THREE.Group(); R.fanBlades.position.z = 0.02; R.fan.add(R.fanBlades);
  const bladeMat = lam(0xd0d0d0);
  for (let i = 0; i < 5; i++) { const b = box(0.058, 0.024, 0.004, bladeMat, 0, 0, 0, R.fanBlades); b.geometry.translate(0.033, 0, 0); b.rotation.z = (i / 5) * Math.PI * 2; b.rotation.x = 0.3; }
  cyl(0.018, 0.018, 0.01, lam(0x202020), 0, 0, 0.025, R.fan, 10).rotation.x = Math.PI / 2;
  for (const xo of [-0.06, 0.06]) box(0.007, 0.2, 0.05, lam(0xf0f0f0), xo, -0.02, 0, R.fan); // zip ties

  // LEDs: true pixel dots (GL points, a fixed size in screen pixels), so they read
  // from any angle down the aisle. Colours are rewritten every frame.
  const ledPos = new Float32Array(leds.length * 3), ledCol = new Float32Array(leds.length * 3);
  const fwd = new THREE.Vector3();
  leds.forEach((l, i) => {
    fwd.set(0, 0, 0.012).applyQuaternion(l.q); // a hair in front of the face
    ledPos.set([l.p.x + fwd.x, l.p.y + fwd.y, l.p.z + fwd.z], i * 3);
    l.rate = l.kind === 'hdd' ? 3 + rnd() * 6 : l.kind === 'port' ? 2 + rnd() * 5 : l.kind === 'nic' ? 2 + rnd() * 4 : 1 + rnd() * 2;
    l.duty = l.kind === 'pwr' ? 1 : l.kind === 'port' ? 0.6 : 0.45; l.acc = rnd() * 100; l.seed = rnd() * 1000; l.dead = rnd() < 0.06;
  });
  const ledGeo = new THREE.BufferGeometry();
  ledGeo.setAttribute('position', new THREE.BufferAttribute(ledPos, 3));
  ledGeo.setAttribute('color', new THREE.BufferAttribute(ledCol, 3));
  R.ledMesh = new THREE.Points(ledGeo, new THREE.PointsMaterial({ size: 1, sizeAttenuation: false, vertexColors: true }));
  R.ledMesh.frustumCulled = false; room.add(R.ledMesh); R.leds = leds;
  // a cable tray over the left racks, spilling onto them
  box(0.3, 0.012, 1.3, lam(0x777777), -0.88, H - 0.16, -0.15, room);
  for (const z of [-0.6, 0.3]) { box(0.008, 0.16, 0.008, lam(0x555555), -0.74, H - 0.08, z, room); box(0.008, 0.16, 0.008, lam(0x555555), -1.02, H - 0.08, z, room); }
  for (let i = 0; i < 7; i++) cables.sag([-0.98 + i * 0.035, H - 0.16, -0.5 + i * 0.13], [-0.95 + i * 0.04, RH + 0.01, -0.55 + i * 0.12], 0.06 + rnd() * 0.12, 0.006, i % 2 ? 'black' : 'grey');

  await y();
  // ---------- table ----------
  const tableMat = lam(0xdedede), legMat = lam(0x6a6a6a);
  box(1.1, 0.03, 0.62, tableMat, 0, TOP - 0.015, -0.26, room);
  box(1.1, 0.035, 0.01, lam(0xa0a0a0), 0, TOP - 0.02, 0.05, room); // moulded front lip
  for (const x of [-0.46, 0.46]) {
    for (const z of [-0.52, -0.02]) box(0.022, TOP - 0.03, 0.022, legMat, x, (TOP - 0.03) / 2, z, room);
    box(0.025, 0.02, 0.56, legMat, x, 0.012, -0.27, room);
    const br = box(0.016, 0.016, 0.5, legMat, x, 0.36, -0.27, room); br.rotation.x = 0.6;
  }

  await y();
  // ---------- laptop (same footprint as every scene: the locked shot depends on it) ----------
  const lap = new THREE.Group(); lap.position.set(0, TOP, -0.12); room.add(lap); R.lap = lap;
  const shell = lam(0x4a4a4a);
  box(0.34, 0.018, 0.23, shell, 0, 0.009, 0, lap);
  box(0.3, 0.002, 0.11, lam(0x1a1a1a), 0, 0.019, -0.03, lap);
  box(0.1, 0.001, 0.06, lam(0x383838), 0, 0.019, 0.07, lap);
  const lid = new THREE.Group(); lid.position.set(0, 0.018, -0.115); lid.rotation.x = -0.24; lap.add(lid);
  box(0.34, 0.225, 0.008, shell, 0, 0.1125, -0.004, lid);
  const sw = 0.31, sh = sw / 1.6;
  const screen = new THREE.Mesh(new THREE.PlaneGeometry(sw, sh), basic(0xffffff, { map: screenTexture, toneMapped: false }));
  screen.position.set(0, 0.112, 0.0005); screen.layers.enable(SCREEN_LAYER); lid.add(screen);
  R.screen = screen; R.lid = lid;
  // two sticky notes on the bezel
  const n1 = plane(0.05, 0.05, lam(0xffffff, { map: stickyTex(['DONT', 'REBOOT']) }), -0.152, 0.2, 0.002, lid); n1.rotation.z = 0.12;
  const n2 = plane(0.05, 0.05, lam(0xffffff, { map: stickyTex(["it's", 'DNS']) }), 0.153, 0.025, 0.002, lid); n2.rotation.z = -0.15;
  box(0.05, 0.012, 0.025, lam(0x2a2a2a), 0.215, 0.006, -0.03, lap); // a USB hub dangling off the side

  await y();
  // ---------- the bare bulb on its cord ----------
  R.pivot = new THREE.Group(); R.pivot.position.set(-0.04, H, -0.26); room.add(R.pivot);
  R.cordLen = 0.72;
  const cord = cyl(0.004, 0.004, R.cordLen, lam(0x111111), 0, -R.cordLen / 2, 0, R.pivot, 5);
  cord.castShadow = false;
  cyl(0.018, 0.022, 0.05, lam(0x222222), 0, -R.cordLen - 0.01, 0, R.pivot, 10).castShadow = false; // socket
  R.bulbMat = basic(0xffffff);
  R.bulb = new THREE.Mesh(new THREE.SphereGeometry(0.032, 14, 10), R.bulbMat);
  R.bulb.scale.set(1, 1.2, 1); R.bulb.position.set(0, -R.cordLen - 0.06, 0); R.pivot.add(R.bulb);
  cyl(0.005, 0.005, 0.012, R.bulbMat, 0, -R.cordLen - 0.03, 0, R.pivot, 6); // neck
  R.bulbAnchor = new THREE.Object3D(); R.bulbAnchor.position.set(0, -R.cordLen - 0.06, 0); R.pivot.add(R.bulbAnchor);
  R.swing = { ax: 0, vx: 0, az: 0, vz: 0 };
  // a soft halo: additive, so the 1-bit pass turns it into a dithered glow round the bulb
  const haloTex = canvasTex(64, 64, (g) => { const gr = g.createRadialGradient(32, 32, 0, 32, 32, 32); gr.addColorStop(0, 'rgba(255,255,255,1)'); gr.addColorStop(0.18, 'rgba(255,255,255,0.55)'); gr.addColorStop(0.5, 'rgba(255,255,255,0.14)'); gr.addColorStop(1, 'rgba(255,255,255,0)'); g.fillStyle = gr; g.fillRect(0, 0, 64, 64); });
  R.halo = new THREE.Sprite(new THREE.SpriteMaterial({ map: haloTex, color: 0xffffff, transparent: true, opacity: 0.6, blending: THREE.AdditiveBlending, depthWrite: false }));
  R.halo.scale.setScalar(0.85); R.fx.add(R.halo);
  cables.add([[-0.04, H - 0.005, -0.26], [-0.2, H - 0.02, -0.35], [-0.5, H - 0.01, -0.5], [-0.62, H - 0.03, -0.66]], 0.004, 'black');

  await y();
  // ---------- ceiling: the pipe that drips ----------
  const pipeMat = lam(0x3a3a3a); // cast iron: dark against the lit ceiling
  const pipeZ = -0.44, pipeY = H - 0.13;
  const pipe = cyl(0.04, 0.04, W, pipeMat, 0, pipeY, pipeZ, room, 14); pipe.rotation.z = Math.PI / 2;
  for (const x of [-0.8, -0.1, 0.75]) { box(0.02, 0.1, 0.02, lam(0x555555), x, H - 0.05, pipeZ, room); }
  R.dripX = 0.36; R.dripZ = pipeZ;
  // a capped drain stub hangs off the main pipe right over the table, its joint wrapped in duct tape: that's what drips
  const stubTop = pipeY, stubEnd = 1.86, tapeMat = lam(0xffffff, { emissive: 0xffffff, emissiveIntensity: 0.12 });
  cyl(0.05, 0.05, 0.11, pipeMat, R.dripX, pipeY, pipeZ, room, 12).rotation.z = Math.PI / 2; // the tee
  cyl(0.03, 0.03, stubTop - stubEnd, pipeMat, R.dripX, (stubTop + stubEnd) / 2, pipeZ, room, 12);
  cyl(0.046, 0.046, 0.12, tapeMat, R.dripX, stubEnd + 0.1, pipeZ, room, 14); // duct tape. lots.
  cyl(0.037, 0.037, 0.03, lam(0x555555), R.dripX, stubEnd + 0.012, pipeZ, room, 12); // the cap
  const p2 = cyl(0.02, 0.02, W, lam(0x6a6a6a), 0, H - 0.06, BACK + 0.12, room, 8); p2.rotation.z = Math.PI / 2;

  // drip + bucket on the table
  const bx = R.dripX, bz = pipeZ + 0.02;
  const bucketMat = lam(0xb8b8b8, { side: THREE.DoubleSide });
  const bucket = new THREE.Mesh(new THREE.CylinderGeometry(0.105, 0.085, 0.19, 18, 1, true), bucketMat);
  bucket.position.set(bx, TOP + 0.095, bz); bucket.castShadow = bucket.receiveShadow = true; room.add(bucket);
  cyl(0.085, 0.085, 0.005, lam(0x808080), bx, TOP + 0.003, bz, room, 18);
  const rim = new THREE.Mesh(new THREE.TorusGeometry(0.105, 0.005, 5, 20), lam(0xd8d8d8)); rim.rotation.x = Math.PI / 2; rim.position.set(bx, TOP + 0.19, bz); room.add(rim);
  const handle = new THREE.Mesh(new THREE.TorusGeometry(0.1, 0.003, 4, 16, Math.PI), lam(0x909090)); handle.position.set(bx, TOP + 0.19, bz); handle.rotation.y = 0.4; room.add(handle);
  R.waterY = TOP + 0.14;
  R.water = new THREE.Mesh(new THREE.CircleGeometry(0.097, 20), lam(0x1c1c1c)); R.water.rotation.x = -Math.PI / 2; R.water.position.set(bx, R.waterY, bz); room.add(R.water);
  R.glint = new THREE.Mesh(new THREE.CircleGeometry(0.012, 8), basic(0xffffff)); R.glint.rotation.x = -Math.PI / 2; R.glint.position.set(bx - 0.03, R.waterY + 0.001, bz + 0.02); room.add(R.glint);
  R.ripple = new THREE.Mesh(new THREE.RingGeometry(0.8, 1, 20), basic(0xffffff, { transparent: true, opacity: 0, depthWrite: false })); R.ripple.rotation.x = -Math.PI / 2; R.ripple.position.set(bx, R.waterY + 0.002, bz); R.fx.add(R.ripple);
  R.drop = new THREE.Mesh(new THREE.SphereGeometry(0.007, 6, 5), basic(0xffffff)); R.drop.scale.set(1, 1.8, 1); R.drop.visible = false; room.add(R.drop);
  // a teardrop, point up at the cap, swelling downward (a sphere under a cap read as a light bulb)
  const tear = []; for (let i = 0; i <= 12; i++) { const a = (i / 12) * Math.PI; tear.push(new THREE.Vector2(Math.sin(a) * Math.sin(a / 2) * 0.012, -0.013 + Math.cos(a) * 0.013)); } // neck at y = 0, belly low
  const tearGeo = new THREE.LatheGeometry(tear, 10); // top point at y = 0
  R.dropHang = new THREE.Mesh(tearGeo, basic(0xffffff)); R.dropHang.position.set(bx, stubEnd - 0.002, pipeZ); room.add(R.dropHang);
  R.dripTop = stubEnd - 0.02;
  R.drip = { phase: 'grow', k: 0, y: 0, v: 0, next: 2.2, ripple: 0 };

  await y();
  // ---------- back wall: power strip, the sign, the fuse panel ----------
  const stripY = 0.93, stripZ = BACK + 0.025;
  box(0.44, 0.05, 0.04, [lam(0xcccccc), lam(0xcccccc), lam(0xcccccc), lam(0xcccccc), lam(0xffffff, { map: powerStripTex() }), lam(0xcccccc)], 0, stripY, stripZ, room);
  const plugX = [];
  for (let i = 0; i < 6; i++) { const x = -0.22 + (34 + i * 36 + 11) / 256 * 0.44; plugX.push(x); box(0.026, 0.034, 0.03, lam(i % 2 ? 0x9a9a9a : 0xd8d8d8), x, stripY, stripZ + 0.035, room); }
  box(0.3, 0.035, 0.05, lam(0xbbbbbb), -0.2, TOP + 0.018, -0.5, room).rotation.y = 0.25; // a second strip, daisy-chained, on the table
  const signT = signTex(); // paper catches the light: a little self-glow keeps the marker legible through the dither
  const sign = plane(0.3, 0.206, lam(0xffffff, { map: signT, emissive: 0xffffff, emissiveMap: signT, emissiveIntensity: 0.3 }), 0.01, 1.2, BACK + 0.006, room); sign.rotation.z = -0.035;
  // fuse panel, upper left, door hanging open
  box(0.26, 0.36, 0.07, lam(0x8c8c8c), -0.34, 1.68, BACK + 0.035, room);
  const pd = box(0.25, 0.35, 0.01, lam(0xa8a8a8), 0, 1.68, BACK + 0.075, room); pd.geometry.translate(0.125, 0, 0); pd.position.x = -0.465; pd.rotation.y = -1.1;
  cyl(0.012, 0.012, 0.45, lam(0x6a6a6a), -0.34, 2.08, BACK + 0.04, room, 8);
  // cable spaghetti: every plug goes somewhere, hugging the wall
  const mats = { black: lam(0x161616), grey: lam(0x6a6a6a), white: lam(0xd0d0d0) };
  const wz = BACK + 0.06;
  plugX.forEach((x, i) => {
    const a = [x, stripY - 0.02, stripZ + 0.05];
    if (i < 2) cables.add([a, [x - 0.04, stripY - 0.15, wz], [-0.35, stripY - 0.05 + i * 0.12, wz], [-AISLE + 0.02, stripY + 0.15 + i * 0.25, wz + 0.05]], 0.007, i ? 'grey' : 'black');
    else if (i > 3) cables.add([a, [x + 0.04, stripY - 0.18, wz], [0.35, stripY - 0.08 + (i - 4) * 0.15, wz], [AISLE - 0.02, stripY + 0.1 + (i - 4) * 0.3, wz + 0.05]], 0.007, i === 5 ? 'grey' : 'black');
    else cables.add([a, [x, stripY - 0.2, wz], [x + (i - 2.5) * 0.2, TOP - 0.1, wz], [x + (i - 2.5) * 0.4, 0.02, wz + 0.1]], 0.007, 'black');
  });
  cables.add([[-0.2, TOP + 0.02, -0.5], [-0.35, TOP - 0.05, -0.6], [-0.38, 0.3, -0.66], [-0.3, 0.01, -0.5], [0.1, 0.01, -0.3], [0.45, 0.01, -0.4]], 0.007, 'black');
  cables.add([[0.17, TOP + 0.01, -0.13], [0.24, TOP + 0.004, -0.22], [0.0, TOP + 0.004, -0.42], [-0.12, TOP + 0.02, -0.48]], 0.0045, 'black'); // laptop charger
  cables.add([[0.27, TOP + 0.04, -0.47], [0.32, TOP + 0.02, -0.56], [0.35, TOP - 0.06, -0.61], [AISLE - 0.02, 0.6, -0.55]], 0.006, 'grey'); // PSU to the rack
  cables.build(room, mats);

  await y();
  // ---------- table props ----------
  R.cans = [];
  const canMats = [['VOLT', true], ['FIZZR', true], ['RUSH', false], ['BLAZE', true], ['HYPR', false]].map(([w, d]) => [lam(0xffffff, { map: canTex(d, w) }), lam(0xc8c8c8)]);
  const slots = [[-0.3, -0.44], [-0.37, -0.37], [-0.25, -0.33], [-0.44, -0.47], [-0.47, -0.27], [-0.4, -0.16], [0.3, -0.2], [0.47, -0.12], [-0.36, -0.06], [0.05, -0.5], [0.27, -0.06], [-0.48, -0.06]];
  slots.forEach(([x, z], i) => {
    const [side, top] = canMats[i % canMats.length];
    const can = new THREE.Mesh(new THREE.CylinderGeometry(0.033, 0.033, 0.12, 12), [side, top, top]);
    can.position.set(x, TOP + 0.06, z); can.castShadow = can.receiveShadow = true; can.rotation.y = rnd() * 6;
    if (i % 4 === 3) { can.rotation.z = Math.PI / 2; can.position.y = TOP + 0.033; }
    can.visible = false; room.add(can); R.cans.push(can);
  });
  // the tray of the fallen: blown fuses and dead USB sticks
  const trayX = -0.3, trayZ = -0.01;
  const trayMat = lam(0x9a9a9a);
  box(0.13, 0.005, 0.1, trayMat, trayX, TOP + 0.003, trayZ, room);
  box(0.13, 0.022, 0.006, trayMat, trayX, TOP + 0.011, trayZ - 0.05, room); box(0.13, 0.022, 0.006, trayMat, trayX, TOP + 0.011, trayZ + 0.05, room);
  box(0.006, 0.022, 0.1, trayMat, trayX - 0.065, TOP + 0.011, trayZ, room); box(0.006, 0.022, 0.1, trayMat, trayX + 0.065, TOP + 0.011, trayZ, room);
  R.butts = [];
  const fuseGlass = lam(0xeeeeee), fuseCap = lam(0x777777), usbBody = lam(0x2a2a2a), usbPlug = lam(0xd8d8d8);
  for (let i = 0; i < 8; i++) {
    const g = new THREE.Group();
    g.position.set(trayX - 0.04 + (i % 4) * 0.026 + (rnd() - 0.5) * 0.01, TOP + 0.01 + Math.floor(i / 4) * 0.007, trayZ - 0.022 + Math.floor(i / 4) * 0.04 + (rnd() - 0.5) * 0.01);
    g.rotation.y = (rnd() - 0.5) * 1.2;
    if (i % 2 === 0) { // glass fuse, blackened in the middle
      const f = cyl(0.005, 0.005, 0.032, fuseGlass, 0, 0, 0, g, 6); f.rotation.x = Math.PI / 2;
      for (const s of [-1, 1]) { const c = cyl(0.0055, 0.0055, 0.006, fuseCap, 0, 0, s * 0.016, g, 6); c.rotation.x = Math.PI / 2; }
      const burn = cyl(0.0052, 0.0052, 0.01, lam(0x111111), 0, 0, 0, g, 6); burn.rotation.x = Math.PI / 2;
    } else { // USB stick
      box(0.018, 0.008, 0.04, usbBody, 0, 0, 0, g); box(0.012, 0.005, 0.012, usbPlug, 0, 0, 0.026, g);
    }
    g.visible = false; room.add(g); R.butts.push(g);
  }
  // the overheating power supply
  const psu = new THREE.Group(); psu.position.set(0.2, TOP, -0.47); psu.rotation.y = -0.2; room.add(psu);
  const psuSide = lam(0x9c9c9c);
  box(0.15, 0.086, 0.14, [psuSide, psuSide, lam(0xffffff, { map: psuTex() }), psuSide, lam(0xffffff, { map: psuLabelTex() }), psuSide], 0, 0.043, 0, psu);
  R.smokeOrigin = new THREE.Vector3(0.22, TOP + 0.095, -0.47);
  const puff = canvasTex(32, 32, (g) => { const gr = g.createRadialGradient(16, 16, 0, 16, 16, 16); gr.addColorStop(0, 'rgba(255,255,255,0.9)'); gr.addColorStop(1, 'rgba(255,255,255,0)'); g.fillStyle = gr; g.fillRect(0, 0, 32, 32); });
  R.smoke = [];
  for (let i = 0; i < 12; i++) {
    const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: puff, transparent: true, opacity: 0, depthWrite: false, color: 0xffffff }));
    s.scale.setScalar(0.02); R.fx.add(s); R.smoke.push({ s, age: (i / 12) * 3.2, life: 3.2 });
  }

  await y();
  // ---------- right wall past the racks: fire extinguisher, steel door, rat trap ----------
  const ext = new THREE.Group(); ext.position.set(rx - 0.09, 0, 0.6); room.add(ext);
  const extBody = new THREE.Mesh(new THREE.CylinderGeometry(0.068, 0.068, 0.5, 16), lam(0xffffff, { map: extinguisherBodyTex() }));
  extBody.position.y = 0.55; extBody.rotation.y = Math.PI; extBody.castShadow = extBody.receiveShadow = true; ext.add(extBody);
  cyl(0.068, 0.03, 0.06, lam(0x5a5a5a), 0, 0.83, 0, ext, 14);
  box(0.03, 0.06, 0.03, lam(0x2a2a2a), 0, 0.89, 0, ext);
  box(0.11, 0.015, 0.025, lam(0x2a2a2a), -0.04, 0.925, 0, ext).rotation.z = 0.2;
  // the hose runs down the far side, clear of the tag
  const hose = new THREE.Mesh(new THREE.TubeGeometry(new THREE.CatmullRomCurve3([new THREE.Vector3(0, 0.9, 0), new THREE.Vector3(0.0, 0.86, 0.085), new THREE.Vector3(0.015, 0.55, 0.09), new THREE.Vector3(0.01, 0.38, 0.078)]), 12, 0.009, 5), lam(0x111111));
  hose.castShadow = true; ext.add(hose);
  box(0.03, 0.06, 0.1, lam(0x444444), 0.06, 0.72, 0, ext); // wall bracket
  // the joke: a big inspection tag hung off the neck, turned to face the dev's chair
  const tagT = extinguisherTagTex();
  const tag = new THREE.Mesh(new THREE.PlaneGeometry(0.13, 0.17), lam(0xffffff, { map: tagT, emissive: 0xffffff, emissiveMap: tagT, emissiveIntensity: 0.55, side: THREE.DoubleSide }));
  tag.position.set(-0.118, 0.66, -0.01); ext.add(tag); ext.updateMatrixWorld(true);
  tag.lookAt(0.05, 1.18, 0.66); tag.rotateZ(0.05); R.extTag = tag;
  const tagString = cyl(0.0015, 0.0015, 0.2, lam(0x333333), -0.06, 0.8, -0.005, ext, 4); tagString.rotation.z = 0.35;
  // steel door
  const doorZ = (dz0 + dz1) / 2;
  R.door = box(0.05, dh - 0.02, dz1 - dz0 - 0.02, [lam(0x9a9a9a), lam(0xffffff, { map: doorTex() }), lam(0x9a9a9a), lam(0x9a9a9a), lam(0x9a9a9a), lam(0x9a9a9a)], rx - 0.03, dh / 2, doorZ, room);
  R.doorBase = R.door.position.clone();
  const frameMat = lam(0x555555);
  box(0.07, dh + 0.06, 0.05, frameMat, rx - 0.03, dh / 2 + 0.03, dz0 - 0.01, room); box(0.07, dh + 0.06, 0.05, frameMat, rx - 0.03, dh / 2 + 0.03, dz1 + 0.01, room);
  box(0.07, 0.05, dz1 - dz0 + 0.06, frameMat, rx - 0.03, dh + 0.02, doorZ, room);
  const lever = box(0.03, 0.025, 0.13, lam(0xd0d0d0), rx - 0.07, 1.02, dz0 + 0.12, room); lever.geometry.translate(0, 0, 0.05); R.lever = lever;
  box(0.05, 0.05, 0.05, lam(0x444444), rx - 0.07, 1.02, dz0 + 0.08, room);
  box(0.06, 0.06, 0.25, lam(0x3a3a3a), rx - 0.08, dh - 0.08, dz1 - 0.22, room); // door closer
  // hallway light under the door; feet stand in it when someone knocks
  R.gapTex = canvasTex(64, 4, () => {}, { nearest: true });
  R.gap = plane(dz1 - dz0 - 0.04, 0.014, basic(0xffffff, { map: R.gapTex }), rx - 0.058, 0.007, doorZ, room, -Math.PI / 2);
  // the hallway light fans out across the floor from under the door; feet cut two shadow wedges into it
  R.fanTex = canvasTex(64, 64, () => {});
  R.lightFan = new THREE.Mesh(new THREE.PlaneGeometry(0.42, dz1 - dz0 + 0.2), new THREE.MeshBasicMaterial({ map: R.fanTex, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false }));
  R.lightFan.rotation.x = -Math.PI / 2; R.lightFan.position.set(rx - 0.05 - 0.21, 0.003, doorZ); R.fx.add(R.lightFan);
  R.feet = 0; drawGap(R);
  R.hallLight = new THREE.PointLight(0xffffff, 0.08, 1.0, 2); R.hallLight.position.set(rx - 0.1, 0.03, doorZ); scene.add(R.hallLight);
  // a caged bulkhead lamp over the door, the dim kind nobody has changed since the extinguisher
  const bh = new THREE.Group(); bh.position.set(rx - 0.05, dh + 0.14, doorZ); room.add(bh);
  box(0.06, 0.1, 0.16, lam(0x3a3a3a), 0.02, 0, 0, bh);
  const glass = new THREE.Mesh(new THREE.SphereGeometry(0.05, 10, 8, 0, Math.PI), basic(0xd8d8d8)); glass.rotation.y = -Math.PI / 2; glass.scale.set(1, 0.85, 1.4); glass.position.x = -0.01; bh.add(glass);
  for (let i = 0; i < 4; i++) { const c = box(0.004, 0.1, 0.004, lam(0x222222), -0.05, 0, -0.06 + i * 0.04, bh); c.castShadow = false; }
  R.bulkhead = new THREE.PointLight(0xffffff, 0.9, 2.6, 2); R.bulkhead.position.set(rx - 0.32, dh + 0.02, doorZ - 0.15); scene.add(R.bulkhead); // offset off the wall so it washes the door

  // rat trap by the door (the cheese is a lie: it goes)
  R.trap = new THREE.Group(); R.trap.position.set(0.82, 0, 0.66); R.trap.rotation.y = 0.4; room.add(R.trap);
  box(0.1, 0.012, 0.045, lam(0xd0d0d0), 0, 0.006, 0, R.trap);
  R.trapBar = new THREE.Group(); R.trapBar.position.set(0, 0.014, 0); R.trap.add(R.trapBar);
  const barMat = lam(0x8a8a8a);
  box(0.004, 0.004, 0.04, barMat, -0.035, 0, 0, R.trapBar); box(0.035, 0.004, 0.004, barMat, -0.0175, 0, -0.018, R.trapBar); box(0.035, 0.004, 0.004, barMat, -0.0175, 0, 0.018, R.trapBar);
  R.cheese = box(0.018, 0.012, 0.016, lam(0xf8f8f8), 0.025, 0.018, 0, R.trap);
  R.ratHome = new THREE.Vector3(AISLE + 0.12, 0, 0.3); // under the right-front rack's kick plate
  R.rat = new THREE.Group(); R.rat.visible = false; R.rat.scale.setScalar(1.5); room.add(R.rat);
  const ratMat = lam(0x5a5a5a);
  const body = new THREE.Mesh(new THREE.SphereGeometry(0.03, 10, 8), ratMat); body.scale.set(1.7, 0.85, 1); body.position.y = 0.026; body.castShadow = true; R.rat.add(body);
  R.ratHead = new THREE.Group(); R.ratHead.position.set(0.05, 0.026, 0); R.rat.add(R.ratHead);
  const head = new THREE.Mesh(new THREE.ConeGeometry(0.018, 0.045, 8), ratMat); head.rotation.z = -Math.PI / 2; head.position.x = 0.015; R.ratHead.add(head);
  for (const s of [-1, 1]) { const e = new THREE.Mesh(new THREE.SphereGeometry(0.009, 6, 5), lam(0x9a9a9a)); e.position.set(0.002, 0.014, s * 0.012); R.ratHead.add(e); }
  const tail = new THREE.Mesh(new THREE.TubeGeometry(new THREE.CatmullRomCurve3([new THREE.Vector3(-0.045, 0.02, 0), new THREE.Vector3(-0.09, 0.006, 0.02), new THREE.Vector3(-0.14, 0.004, -0.01)]), 8, 0.003, 4), lam(0x8a8a8a));
  R.rat.add(tail);
  R.ratAnim = null;

  await y();
  // ---------- left wall past the racks: barred window at street level, the cot under it ----------
  R.street = new StreetView();
  const view = plane(wz1 - wz0, wy1 - wy0, basic(0xffffff, { map: R.street.tex }), lx - 0.12, (wy0 + wy1) / 2, (wz0 + wz1) / 2, room, Math.PI / 2);
  view.castShadow = false;
  const reveal = lam(0x7a7a7a);
  const nc = { cast: false }; // the light well's reveal must not block the street lamp; only the bars do
  box(0.12, 0.02, wz1 - wz0, reveal, lx - 0.06, wy0 - 0.01, (wz0 + wz1) / 2, room, nc); box(0.12, 0.02, wz1 - wz0, reveal, lx - 0.06, wy1 + 0.01, (wz0 + wz1) / 2, room, nc);
  box(0.12, wy1 - wy0, 0.02, reveal, lx - 0.06, (wy0 + wy1) / 2, wz0 - 0.01, room, nc); box(0.12, wy1 - wy0, 0.02, reveal, lx - 0.06, (wy0 + wy1) / 2, wz1 + 0.01, room, nc);
  for (let i = 1; i < 6; i++) cyl(0.008, 0.008, wy1 - wy0, lam(0x2a2a2a), lx - 0.02, (wy0 + wy1) / 2, wz0 + (i / 6) * (wz1 - wz0), room, 6);
  box(0.015, 0.015, wz1 - wz0, lam(0x2a2a2a), lx - 0.02, (wy0 + wy1) / 2, (wz0 + wz1) / 2, room);
  const cotX = -0.86, cz0 = 0.55, cz1 = 1.85, cotY = 0.36;
  const cot = new THREE.Group(); room.add(cot);
  box(0.62, 0.025, cz1 - cz0, lam(0x9a9a9a), cotX, cotY, (cz0 + cz1) / 2, cot);
  for (const x of [cotX - 0.3, cotX + 0.3]) box(0.025, 0.03, cz1 - cz0 + 0.06, lam(0x444444), x, cotY - 0.01, (cz0 + cz1) / 2, cot);
  for (const z of [cz0 + 0.05, (cz0 + cz1) / 2, cz1 - 0.05]) for (const s of [-1, 1]) { const l = box(0.02, 0.42, 0.02, lam(0x444444), cotX, cotY / 2, z, cot); l.rotation.z = s * 0.75; }
  const bag = new THREE.Mesh(new THREE.CapsuleGeometry(0.2, 0.8, 6, 12), lam(0x7a7a7a)); bag.rotation.x = Math.PI / 2; bag.scale.set(1.25, 1, 0.42); bag.position.set(cotX + 0.02, cotY + 0.09, (cz0 + cz1) / 2 + 0.1); bag.castShadow = bag.receiveShadow = true; cot.add(bag);
  const flap = new THREE.Mesh(new THREE.CapsuleGeometry(0.12, 0.25, 4, 10), lam(0x9a9a9a)); flap.rotation.set(Math.PI / 2, 0, 0.6); flap.scale.set(1.4, 1, 0.4); flap.position.set(cotX + 0.12, cotY + 0.15, cz0 + 0.45); cot.add(flap);
  const pillow = new THREE.Mesh(new THREE.SphereGeometry(0.14, 12, 8), lam(0xe0e0e0)); pillow.scale.set(1.3, 0.38, 0.8); pillow.position.set(cotX, cotY + 0.07, cz0 + 0.17); pillow.castShadow = pillow.receiveShadow = true; cot.add(pillow);

  await y();
  // ---------- lights ----------
  R.hemi = new THREE.HemisphereLight(0xffffff, 0x000000, 0.03); scene.add(R.hemi);
  R.spot = new THREE.SpotLight(0xffffff, SPOT, 0, 1.05, 0.7, 2);
  R.spot.castShadow = true; R.spot.shadow.mapSize.set(portrait ? 512 : 1024, portrait ? 512 : 1024); R.spot.shadow.bias = -0.0015;
  R.spot.shadow.camera.near = 0.05; R.spot.shadow.camera.far = 4;
  R.spot.target.position.set(-0.04, 0, -0.26);
  scene.add(R.spot, R.spot.target);
  R.point = new THREE.PointLight(0xffffff, FILL, 0, 2); scene.add(R.point);
  // the white table throws the bulb back up at the ceiling and the pipe (upward only: the rack faces stay dark so the LEDs read)
  R.bounce = new THREE.SpotLight(0xffffff, BOUNCE, 3, 0.62, 0.8, 2); R.bounce.position.set(0, TOP + 0.05, -0.3); R.bounce.target.position.set(0.05, H, -0.35); scene.add(R.bounce, R.bounce.target);
  R.screenLight = new THREE.PointLight(0xffffff, 0.22, 1.4, 2); R.screenLight.position.set(0, TOP + 0.15, 0.0); scene.add(R.screenLight);
  // the street lamp through the barred window: a shaft onto the cot. Nothing there moves, so its
  // shadow map (the bars on the sleeping bag) renders once and stays.
  R.streetLight = new THREE.SpotLight(0xffffff, 24, 0, 0.34, 0.3, 2); R.streetLight.position.set(lx - 0.3, 3.3, (wz0 + wz1) / 2 - 0.05); R.streetLight.target.position.set(-0.84, 0.42, (wz0 + wz1) / 2 + 0.12);
  R.streetLight.shadow.mapSize.set(512, 512); R.streetLight.shadow.bias = -0.002; R.streetLight.shadow.camera.near = 0.3; R.streetLight.shadow.camera.far = 4;
  R.streetLight.castShadow = true; R.streetLight.shadow.autoUpdate = false; R.streetLight.shadow.needsUpdate = true;
  scene.add(R.streetLight, R.streetLight.target);
  R.windowSpill = new THREE.PointLight(0xffffff, 0.5, 1.8, 2); R.windowSpill.position.set(lx + 0.12, (wy0 + wy1) / 2 - 0.05, (wz0 + wz1) / 2); scene.add(R.windowSpill); // the glow round the window

  R.state = { cans: 3, butts: 2, droop: 0, smoking: true, tod: 'night' };
  R.bulbLevel = 1; R.flick = 0; R.flickT = 0; R.brown = 0; R.fanSpeed = 0; R.fanBoost = 0; R.dust = [];
  // everything that moves, toggles or needs its own layer stays a separate mesh
  R.butts.forEach(g => bake(g));
  bake(R.fanBlades); bake(R.fan, new Set([R.fanBlades]));
  bake(R.trap, new Set([R.trapBar, R.cheese])); bake(R.trapBar);
  bake(R.rat, new Set([R.ratHead])); bake(R.ratHead);
  mergeStatic(room, new Set([...R.cans, ...R.butts, R.door, R.pivot, R.fan, R.rat, R.trap, R.drop, R.dropHang, R.glint, R.water, R.lap, R.lcdMesh, R.gap].filter(Boolean)));
  R.lap.traverse(o => o.layers.enable(OCCLUDER_LAYER)); // the only things that can stand between eye and screen
  applyState(R);
  return R;
}

function drawGap(R) {
  const g = R.gapTex.userData.ctx;
  g.fillStyle = '#fff'; g.fillRect(0, 0, 64, 4);
  if (R.feet > 0.01) { g.fillStyle = `rgba(0,0,0,${Math.min(1, R.feet)})`; g.fillRect(20, 0, 9, 4); g.fillRect(35, 0, 9, 4); }
  R.gapTex.needsUpdate = true;
  // floor fan: u runs along the door (z), v away from it into the room (v = 1 at the door after the plane's rotation)
  const f = R.fanTex.userData.ctx, W = 64, H = 64;
  f.clearRect(0, 0, W, H);
  const gr = f.createLinearGradient(W, 0, 0, 0); // canvas x → room x: the door edge is at the right
  gr.addColorStop(0, 'rgba(255,255,255,0.55)'); gr.addColorStop(0.35, 'rgba(255,255,255,0.18)'); gr.addColorStop(1, 'rgba(255,255,255,0)');
  f.fillStyle = gr; f.beginPath(); f.moveTo(W, 8); f.lineTo(0, -6); f.lineTo(0, H + 6); f.lineTo(W, H - 8); f.closePath(); f.fill();
  if (R.feet > 0.01) { // two shadows, widening as they leave the door
    f.fillStyle = `rgba(0,0,0,${Math.min(1, R.feet)})`; f.globalCompositeOperation = 'destination-out';
    for (const c of [24, 38]) { f.beginPath(); f.moveTo(W, c - 3); f.lineTo(W, c + 3); f.lineTo(0, c + 3 + (c - 32) * 0.9 + 6); f.lineTo(0, c - 3 + (c - 32) * 0.9 - 6); f.closePath(); f.fill(); }
    f.globalCompositeOperation = 'source-over';
  }
  R.fanTex.needsUpdate = true;
}

export function applyState(R, patch = {}) {
  Object.assign(R.state, patch);
  const s = R.state;
  R.cans.forEach((c, i) => { c.visible = i < s.cans; });
  R.butts.forEach((b, i) => { b.visible = i < s.butts; });
}

const hash = (n) => { const x = Math.sin(n * 127.1 + 311.7) * 43758.5453; return x - Math.floor(x); };

export function updateCloset(R, t, dt, { clock, workload = 0, glow }) {
  R.t = t;
  const s = R.state;
  // ---- the bulb: pendulum, flicker, brownouts ----
  const sw = R.swing, w2 = 9.81 / (R.cordLen + 0.06), damp = 0.35;
  const draft = (Math.sin(t * 0.37) + Math.sin(t * 0.61 + 1.3)) * 0.0012;
  sw.vx += (-w2 * sw.ax - damp * sw.vx + draft) * dt; sw.ax += sw.vx * dt;
  sw.vz += (-w2 * sw.az - damp * sw.vz + draft * 0.7) * dt; sw.az += sw.vz * dt;
  // a slow idle sway at the pendulum's own frequency (a draft from under the door), plus whatever the knocks add
  const w0 = Math.sqrt(w2);
  R.pivot.rotation.z = sw.ax + 0.03 * Math.sin(w0 * t * 0.995); R.pivot.rotation.x = sw.az + 0.013 * Math.sin(w0 * t + 1.3);
  R.pivot.updateMatrixWorld(true);
  const bp = R.bulbAnchor.getWorldPosition(R._v || (R._v = new THREE.Vector3()));
  R.spot.position.copy(bp); R.point.position.copy(bp); R.halo.position.copy(bp);
  // flicker: more often and deeper as the night wears on (droop)
  R.flickT -= dt;
  if (R.flickT <= 0) {
    if (R.flick > 0) { R.flick = 0; R.flickT = (2 + Math.random() * 10) / (0.3 + s.droop * 3); }
    else if (R.steady) R.flickT = 0.5;   // blinking off: no random flicker (events still dip the bulb, smoothly)
    else { R.flick = 0.15 + Math.random() * (0.25 + s.droop * 0.6); R.flickT = 0.08 + Math.random() * (0.2 + s.droop * 0.5); }
  }
  let level = 1 - 0.45 * s.droop;
  if (R.flick > 0) level *= R.steady ? 1 - R.flick * 0.5 : hash(Math.floor(t * 24)) < 0.5 ? 1 - R.flick * 1.6 : 1 - R.flick * 0.3;
  if (R.brown > 0) { R.brown = Math.max(0, R.brown - dt); level *= 0.55 + (R.steady ? 0 : 0.15 * Math.sin(t * 40)); }
  if (R.allOnT > t) level = Math.min(1.15, level + 0.15);
  level = Math.max(0.04, level);
  R.bulbLevel += (level - R.bulbLevel) * Math.min(1, dt * 30);
  R.spot.intensity = SPOT * R.bulbLevel; R.point.intensity = FILL * R.bulbLevel; R.bounce.intensity = BOUNCE * R.bulbLevel;
  const bm = 0.35 + 0.65 * R.bulbLevel; R.bulbMat.color.setRGB(bm, bm, bm);
  R.halo.material.opacity = 0.85 * R.bulbLevel * R.bulbLevel;
  // ---- screen glow is the second key light ----
  const gc = (R._c || (R._c = new THREE.Color())).set(glow || '#ffffff');
  R.screenLight.intensity = 0.16 + 0.1 * (gc.r + gc.g + gc.b) / 3;
  // ---- rack LEDs: faster with the work ----
  R.fanBoost = Math.max(0, R.fanBoost - dt);
  const speed = 0.25 + workload * 3.2 + (R.fanBoost > 0 ? 5 : 0); // lazy while idle, frantic while it works
  const ca = R.ledMesh.geometry.attributes.color;
  R.leds.forEach((l, i) => {
    l.acc += dt * l.rate * speed;
    let on;
    if (l.dead) on = false;
    else if (R.allOnT > t) on = true; // a pass: everything solid for a beat
    else if (R.steady) on = l.kind === 'pwr' || (l.kind === 'ups' ? s.droop > 0.6 : hash(l.seed) < l.duty + 0.2); // blinking off: a fixed pattern
    else if (l.kind === 'port' && R.msgT != null && t - R.msgT < 0.9) on = Math.abs(((t - R.msgT) * 26) % 12 - (i % 12)) < 1.5; // a message: the switch ports ripple
    else if (l.kind === 'pwr') on = true;
    else if (l.kind === 'ups') on = s.droop > 0.6 ? Math.floor(t * 2) % 2 === 0 : false;
    else on = hash(Math.floor(l.acc) + l.seed) < l.duty + workload * 0.2;
    const v = on ? 1 : 0.04; ca.array[i * 3] = ca.array[i * 3 + 1] = ca.array[i * 3 + 2] = v;
  });
  ca.needsUpdate = true;
  // ---- the fan zip-tied to the rack ----
  const fanTarget = 6 + workload * 14 + (R.fanBoost > 0 ? 40 : 0);
  R.fanSpeed += (fanTarget - R.fanSpeed) * Math.min(1, dt * (R.fanBoost > 0 ? 2.5 : 0.8));
  R.fanBlades.rotation.z -= R.fanSpeed * dt;
  // ---- UPS display ----
  const note = R.faultT > t ? (R.steady || Math.floor(t * 4) % 2 ? 'FAULT' : '') : R.msgT != null && t - R.msgT < 2.5 ? 'MSG' : '';
  R.lcd.update(clock, Math.min(1, 0.35 + workload * 0.6 + (R.fanBoost > 0 ? 0.4 : 0)), s.droop > 0.6, R.steady || Math.floor(t) % 2 === 0, note);
  // ---- drip ----
  updateDrip(R, t, dt);
  // ---- smoke from the PSU ----
  for (const p of R.smoke) {
    p.age += dt; if (p.age > p.life) p.age -= p.life;
    const k = p.age / p.life, o = R.smokeOrigin;
    p.s.position.set(o.x + Math.sin(t * 0.8 + k * 5 + p.life) * 0.03 * k * 2, o.y + k * 0.45, o.z + Math.cos(t * 0.5 + k * 4) * 0.02 * k * 2);
    p.s.scale.setScalar(0.02 + k * 0.09);
    p.s.material.opacity = s.smoking ? Math.sin(k * Math.PI) * 0.5 : 0;
  }
  // ---- street window ----
  R.street.update(t, dt);
  // ---- knock: door jolts, feet in the gap ----
  if (R.knockT != null) {
    const k = t - R.knockT;
    const hit = [0, 0.26, 0.52].reduce((a, h) => a + (k >= h ? Math.exp(-(k - h) * 18) * Math.sin((k - h) * 90) : 0), 0);
    R.door.position.x = R.doorBase.x + hit * 0.004;
    const feet = k < 0.2 ? k / 0.2 : k < 6 ? 1 : Math.max(0, 1 - (k - 6) / 0.6);
    if (Math.abs(feet - R.feet) > 0.02) { R.feet = feet; drawGap(R); }
    if (k > 7) { R.knockT = null; R.feet = 0; drawGap(R); R.door.position.copy(R.doorBase); }
  }
  // ---- dust shaken loose ----
  for (const d of R.dust) {
    d.vy -= 0.6 * dt; d.s.position.y += d.vy * dt; d.s.position.x += Math.sin(t * 2 + d.ph) * 0.01 * dt;
    d.s.material.opacity = Math.max(0, d.s.material.opacity - dt * 0.15);
    if (d.s.position.y < TOP) d.s.material.opacity = 0;
  }
  // ---- the rat ----
  if (R.ratAnim) updateRat(R, t);
}

function updateDrip(R, t, dt) {
  const d = R.drip;
  if (d.phase === 'grow') {
    d.k += dt / (d.big ? 2.83 : 2.0); // the gag drop takes its time: the camera has to get there first
    let sc = 0.6 + Math.min(1, d.k) * (d.big ? 2.0 : 0.9);
    if (d.big && d.k > 0.55) sc *= 1 + 0.07 * Math.sin(t * 31); // trembling
    R.dropHang.scale.set(sc, sc * (1 + Math.min(1, d.k) * 0.35), sc);
    if (d.k >= 1 && t > d.next) { d.phase = 'fall'; d.y = R.dripTop; d.v = 0; R.drop.visible = true; R.dropHang.scale.setScalar(0.6); R.drop.scale.set(d.big ? 1.5 : 1, d.big ? 2.6 : 1.8, d.big ? 1.5 : 1); }
  } else if (d.phase === 'fall') {
    d.v += 9.81 * dt; d.y -= d.v * dt;
    R.drop.position.set(R.dripX, d.y, R.dripZ + 0.02);
    if (d.y <= R.waterY) { if (!d.big) playSfx(R.stage, 'closet_plink', 0.16); d.phase = 'grow'; d.k = 0; d.next = t + 2.5 + Math.random() * 3.5; d.ripple = d.big ? 1.6 : 1; d.big = false; R.drop.visible = false; R.dripped = (R.dripped || 0) + 1; }
  }
  if (d.ripple > 0) {
    d.ripple = Math.max(0, d.ripple - dt * 1.1);
    const k = 1 - Math.min(1, d.ripple);
    R.ripple.scale.setScalar(0.01 + k * 0.085); R.ripple.material.opacity = Math.min(1, d.ripple) * 0.9;
    R.glint.position.x = R.dripX - 0.03 + Math.sin(t * 30) * 0.004 * d.ripple;
  } else R.ripple.material.opacity = 0;
}

// a drip on cue: a fat drop swells for 2.26 s, falls 0.94 m in 0.44 s, plinks at 2.7 s (closet_drip.mp3 is cut to that)
export function bigDrip(R) { const d = R.drip; d.big = true; d.phase = 'grow'; d.k = 0.2; d.next = 0; R.drop.visible = false; }

export function knock(R) {
  R.knockT = R.t;
  R.swing.vx += 0.85; R.swing.vz += 0.25;
  R.flick = 0.6; R.flickT = 0.35;
  R.dust = []; // the pool's sprites are reused: start a fresh fall
  for (let i = 0; i < 14; i++) {
    let s = R.dustPool?.[i];
    if (!s) {
      s = new THREE.Sprite(new THREE.SpriteMaterial({ color: 0xffffff, transparent: true, opacity: 0, depthWrite: false }));
      s.scale.setScalar(0.006); R.fx.add(s); (R.dustPool = R.dustPool || []).push(s);
    }
    s.position.set(-0.6 + Math.random() * 1.3, 2.25, -0.6 + Math.random() * 0.9);
    s.material.opacity = 0.9;
    R.dust.push({ s, vy: -0.05 - Math.random() * 0.1, ph: Math.random() * 6 });
  }
}

export function fans(R) { R.fanBoost = 3.2; R.brown = 2.2; }
export function bossMessage(R) { R.msgT = R.t; }
export function failure(R) { R.flick = 0.75; R.flickT = 0.45; R.faultT = R.t + 2.4; }
export function success(R) { R.allOnT = R.t + 1.2; R.flick = 0; R.flickT = 3; }

export function rat(R) { if (!R.ratAnim) R.ratAnim = { t0: R.t }; }
function updateRat(R, t) {
  const k = t - R.ratAnim.t0, trap = R.trap.position;
  const start = R.ratHome, sniff = new THREE.Vector3(trap.x - 0.12, 0, trap.z - 0.1);
  R.rat.visible = true;
  const ease = (x) => x * x * (3 - 2 * x);
  if (k < 1.0) { // scurry out from under the rack
    const q = ease(k / 1.0); R.rat.position.lerpVectors(start, sniff, q); R.rat.rotation.y = Math.atan2(-(sniff.z - start.z), sniff.x - start.x);
    R.rat.position.y = Math.abs(Math.sin(k * 40)) * 0.006;
  } else if (k < 2.4) { // sniff sniff
    R.rat.position.copy(sniff); R.ratHead.rotation.z = Math.sin(k * 30) * 0.15; R.ratHead.rotation.y = Math.sin(k * 7) * 0.3;
    R.rat.rotation.y = Math.atan2(-(trap.z - sniff.z), trap.x - sniff.x);
  } else if (k < 2.55) { // lunge, grab, SNAP
    const q = (k - 2.4) / 0.15; R.rat.position.lerpVectors(sniff, new THREE.Vector3(trap.x - 0.07, 0, trap.z - 0.04), q);
  } else if (k < 3.6) { // the bar slams down on nothing; the rat flees with the cheese
    R.trapBar.rotation.z = -Math.PI * Math.min(1, (k - 2.55) / 0.06);
    R.cheese.visible = false;
    const q = ease(Math.min(1, (k - 2.6) / 0.9));
    const from = new THREE.Vector3(trap.x - 0.07, 0, trap.z - 0.04);
    R.rat.position.lerpVectors(from, start, q); R.rat.rotation.y = Math.atan2(-(start.z - from.z), start.x - from.x);
    R.rat.position.y = Math.abs(Math.sin(k * 50)) * 0.008 + (k < 2.75 ? Math.sin((k - 2.55) / 0.2 * Math.PI) * 0.05 : 0);
  } else if (k < 14) { R.rat.visible = false; }
  else { R.trapBar.rotation.z = 0; R.cheese.visible = true; R.ratAnim = null; } // someone re-baits it, off camera
}

const TOD = {
  night: { hemi: 0.03, street: 24, day: false },
  dawn: { hemi: 0.05, street: 30, day: true },
  day: { hemi: 0.08, street: 45, day: true },
  evening: { hemi: 0.04, street: 27, day: false },
};
export function setTimeOfDay(R, scene, tod) {
  const p = TOD[tod] || TOD.night; R.state.tod = tod;
  R.hemi.intensity = p.hemi; R.streetLight.intensity = p.street; R.street.tod = tod;
  scene.background = new THREE.Color(0x000000);
}
