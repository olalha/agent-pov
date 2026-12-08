// After hours: the set. An empty open-plan office on floor 14 at night.
// Units are metres. The dev's desk is at the origin (laptop where the reference
// skin has it, so the screen sits at ~(0, 0.867, -0.262)); the office runs ahead
// (-z) to a floor-to-ceiling glass wall, glass on the left (-x) too; the right
// wall (+x) has the frosted door, the clock, the vending machine, the poster and
// the whiteboard.
import * as THREE from 'three';
import { SCREEN_LAYER } from '../../pixel.ts';
import { FX_LAYER } from './ink.js';
import * as T from './textures.js';
// a build without a yield point (tools, tests)
const noYield = () => Promise.resolve();

const { K, rnd } = T;
export const DESK_Y = 0.74;
export const CEIL = 2.75;
export const X_LEFT = -6.8, X_RIGHT = 2.6, Z_FAR = -8.4, Z_BACK = 2.6;
export const SCREEN_CENTRE = new THREE.Vector3(0, 0.867, -0.262);

function gradient(vals) {
  const data = new Uint8Array(vals.length * 4);
  vals.forEach((v, i) => data.set([v, v, v, 255], i * 4));
  const t = new THREE.DataTexture(data, vals.length, 1, THREE.RGBAFormat);
  t.minFilter = t.magFilter = THREE.NearestFilter; t.needsUpdate = true; return t;
}
const GRAD = gradient([0, 0, 150, 255]);
export const toon = (color, extra = {}) => new THREE.MeshToonMaterial({ color, gradientMap: GRAD, ...extra });
const basic = (color, extra = {}) => new THREE.MeshBasicMaterial({ color, ...extra });

const M = (x = 0, y = 0, z = 0, ry = 0, rx = 0, rz = 0, sx = 1, sy = 1, sz = 1) => {
  const m = new THREE.Matrix4();
  m.compose(new THREE.Vector3(x, y, z), new THREE.Quaternion().setFromEuler(new THREE.Euler(rx, ry, rz, 'YXZ')), new THREE.Vector3(sx, sy, sz));
  return m;
};
function mesh(geo, mat, x, y, z, parent, { ry = 0, rx = 0, rz = 0, shadow = true } = {}) {
  const m = new THREE.Mesh(geo, mat); m.position.set(x, y, z); m.rotation.set(rx, ry, rz, 'YXZ');
  m.castShadow = m.receiveShadow = shadow; parent.add(m); return m;
}
const box = (w, h, d, mat, x, y, z, parent, o) => mesh(new THREE.BoxGeometry(w, h, d), mat, x, y, z, parent, o);
const cyl = (rt, rb, h, mat, x, y, z, parent, seg = 14, o) => mesh(new THREE.CylinderGeometry(rt, rb, h, seg), mat, x, y, z, parent, o);
const fx = (m) => { m.layers.set(FX_LAYER); m.castShadow = false; m.receiveShadow = false; return m; };

// Instanced furniture kit: each part type becomes one InstancedMesh (phone-friendly draw calls).
class Kit {
  constructor(parent) { this.parent = parent; this.parts = new Map(); }
  add(key, geo, mat, local, base = null) { let p = this.parts.get(key); if (!p) { p = { geo, mat, ms: [] }; this.parts.set(key, p); } p.ms.push(base ? base.clone().multiply(local) : local); }
  build() {
    const out = {};
    for (const [k, p] of this.parts) {
      const im = new THREE.InstancedMesh(p.geo, p.mat, p.ms.length);
      p.ms.forEach((m, i) => im.setMatrixAt(i, m));
      im.castShadow = im.receiveShadow = true; this.parent.add(im); out[k] = im;
    }
    return out;
  }
}

function cupMatFloor() { return [toon(0xffffff, { map: T.cupTex() }), toon(0xf1e8d4), toon(0x3a2418)]; }

export async function buildSet(scene, screenTexture, y = noYield) {
  const R = { t: 0 };
  const room = new THREE.Group(); scene.add(room); R.room = room;
  scene.background = new THREE.Color(K.navy);

  await y();
  // ---------------------------------------------------------------- materials
  const mat = {
    carpet: toon(0xffffff, { map: T.carpetTex() }),
    ceil: toon(0xffffff, { map: T.ceilingTex() }),
    wall: toon(0xffffff, { map: T.wallTex() }),
    lam: toon(0xffffff, { map: T.laminateTex() }),
    deskEdge: toon(0x9a958a),
    leg: toon(0x55535a),
    fabric: toon(0xffffff, { map: T.fabricTex() }),
    chair: toon(0x2a2830),
    chairSeat: toon(0x353447),
    chrome: toon(0x8e8c94),
    monitor: toon(0x1d1b22),
    mullion: toon(0x24222a),
    paper: toon(0xf1e8d4),
    ink: toon(0x16131c),
    red: toon(0xd2382f),
    amber: toon(0xf5c27a),
    sodium: toon(0xe8782a),
    blue: toon(0x3f7cc0),
    grey: toon(0x8f8a80),
    dgrey: toon(0x4a4750),
  };

  await y();
  // ---------------------------------------------------------------- shell
  const W = X_RIGHT - X_LEFT, D = Z_BACK - Z_FAR, cx = (X_LEFT + X_RIGHT) / 2, cz = (Z_FAR + Z_BACK) / 2;
  const floor = mesh(new THREE.PlaneGeometry(W, D), mat.carpet, cx, 0, cz, room, { rx: -Math.PI / 2 }); floor.castShadow = false;
  const ceil = mesh(new THREE.PlaneGeometry(W, D), mat.ceil, cx, CEIL, cz, room, { rx: Math.PI / 2 }); ceil.castShadow = false;
  // the T-bar grid sits under the light glow decals so the ink lines survive a lit ceiling
  const gridTex = T.canvasTex(64, 64, (gg, w, h) => { gg.clearRect(0, 0, w, h); gg.fillStyle = '#3a3640'; gg.fillRect(0, 0, w, 3); gg.fillRect(0, 0, 3, h); }, { repeat: [W / 0.6, D / 0.6] });
  fx(mesh(new THREE.PlaneGeometry(W, D), basic(0xffffff, { map: gridTex, transparent: true, depthWrite: false }), cx, CEIL - 0.01, cz, room, { rx: Math.PI / 2 }));
  const right = mesh(new THREE.PlaneGeometry(D, CEIL), mat.wall, X_RIGHT, CEIL / 2, cz, room, { ry: -Math.PI / 2 }); right.castShadow = false;
  const back = mesh(new THREE.PlaneGeometry(W, CEIL), mat.wall, cx, CEIL / 2, Z_BACK, room, { ry: Math.PI }); back.castShadow = false;
  box(D, 0.09, 0.02, mat.dgrey, X_RIGHT - 0.01, 0.045, cz, room, { ry: Math.PI / 2 }); // skirting
  // a structural column in the facade, with the fire extinguisher
  box(0.5, CEIL, 0.5, mat.wall, X_LEFT + 0.25, CEIL / 2, -2.25, room);
  cyl(0.07, 0.07, 0.42, mat.red, X_LEFT + 0.57, 0.55, -2.25, room, 12);
  box(0.12, 0.1, 0.02, toon(0xffffff, { map: T.signTex([['FIRE', 60, K.paper]], { bg: K.red, w: 128, h: 96, size: 60 }) }), X_LEFT + 0.51, 1.05, -2.25, room, { ry: Math.PI / 2 });

  await y();
  // ---------------------------------------------------------------- glass walls + the city
  R.cityTex = T.cityTex('night');
  const cityR = 24, cityH = 18;
  const city = new THREE.Mesh(new THREE.CylinderGeometry(cityR, cityR, cityH, 64, 1, true, Math.PI - 0.75, Math.PI / 2 + 1.1), basic(0xffffff, { map: R.cityTex, side: THREE.BackSide, fog: false }));
  city.position.set(-1.5, 1.3, -1); room.add(city); R.city = city;
  // an aircraft-warning light on the tallest tower
  const cityPoint = ([fx, fy], r = cityR - 0.3) => { const th = Math.PI - 0.75 + (1 - fx) * (Math.PI / 2 + 1.1); return new THREE.Vector3(-1.5 + r * Math.sin(th), 1.3 + (0.5 - fy) * cityH, -1 + r * Math.cos(th)); };
  R.beacon = new THREE.Mesh(new THREE.SphereGeometry(0.14, 8, 6), basic(0xd2382f)); R.beacon.position.copy(cityPoint(T.CITY.beacon)); room.add(R.beacon);
  const mull = mat.mullion;
  for (let x = X_LEFT; x <= X_RIGHT - 0.4; x += 1.5) box(0.07, CEIL, 0.12, mull, x, CEIL / 2, Z_FAR, room);
  for (let z = Z_FAR; z <= Z_BACK - 0.4; z += 1.5) box(0.12, CEIL, 0.07, mull, X_LEFT, CEIL / 2, z, room);
  box(W, 0.12, 0.14, mull, cx, 0.06, Z_FAR, room); box(W, 0.1, 0.14, mull, cx, CEIL - 0.05, Z_FAR, room);
  box(0.14, 0.12, D, mull, X_LEFT, 0.06, cz, room); box(0.14, 0.1, D, mull, X_LEFT, CEIL - 0.05, cz, room);
  // glass: comic shine strokes on a few panes (no outlines: FX layer)
  const shine = T.canvasTex(128, 256, (g, w, h) => {
    g.strokeStyle = K.paper; g.lineCap = 'round';
    g.lineWidth = 5; g.beginPath(); g.moveTo(24, 170); g.lineTo(84, 60); g.stroke();
    g.lineWidth = 3; g.beginPath(); g.moveTo(44, 184); g.lineTo(100, 82); g.stroke();
  });
  const shineMat = basic(0xffffff, { map: shine, transparent: true, opacity: 0.28, depthWrite: false });
  [[-3.0, Z_FAR + 0.05, 0], [1.5, Z_FAR + 0.05, 0]].forEach(([x, z]) => fx(mesh(new THREE.PlaneGeometry(1.1, 2.2), shineMat, x, 1.4, z, room)));
  [[-4.4]].forEach(([z]) => fx(mesh(new THREE.PlaneGeometry(1.1, 2.2), shineMat, X_LEFT + 0.05, 1.4, z, room, { ry: Math.PI / 2 })));

  await y();
  // ---------------------------------------------------------------- the sea of desks
  const kit = new Kit(room);
  const g = {
    top: new THREE.BoxGeometry(1.5, 0.035, 0.75), side: new THREE.BoxGeometry(0.035, DESK_Y - 0.04, 0.68), modesty: new THREE.BoxGeometry(1.4, 0.36, 0.02),
    divider: new THREE.BoxGeometry(1, 0.22, 0.035), dividerCap: new THREE.BoxGeometry(1, 0.02, 0.05),
    seat: new THREE.BoxGeometry(0.48, 0.08, 0.46), back: new THREE.BoxGeometry(0.44, 0.52, 0.06), post: new THREE.CylinderGeometry(0.025, 0.025, 0.36, 8),
    leg: new THREE.BoxGeometry(0.33, 0.03, 0.05), wheel: new THREE.SphereGeometry(0.03, 6, 4), arm: new THREE.BoxGeometry(0.05, 0.03, 0.28),
    mon: new THREE.BoxGeometry(0.56, 0.34, 0.035), monStand: new THREE.BoxGeometry(0.05, 0.2, 0.05), monFoot: new THREE.BoxGeometry(0.22, 0.015, 0.16),
    binder: new THREE.BoxGeometry(0.06, 0.3, 0.24), mug: new THREE.CylinderGeometry(0.04, 0.036, 0.1, 10), pedestal: new THREE.BoxGeometry(0.42, 0.6, 0.55),
  };
  const desk = (x, z, f, { monitor = true, pedestal = true, stuff = 0 } = {}) => {
    const B = M(x, 0, z, f > 0 ? 0 : Math.PI);
    kit.add('top', g.top, mat.lam, M(0, DESK_Y - 0.0175, 0), B);
    kit.add('side', g.side, mat.leg, M(-0.72, (DESK_Y - 0.04) / 2, 0), B);
    kit.add('side', g.side, mat.leg, M(0.72, (DESK_Y - 0.04) / 2, 0), B);
    kit.add('modesty', g.modesty, mat.leg, M(0, 0.5, -0.33), B);
    if (pedestal) kit.add('ped', g.pedestal, mat.dgrey, M(0.45, 0.3, -0.05), B);
    if (monitor) {
      kit.add('mon', g.mon, mat.monitor, M(0.05, DESK_Y + 0.33, -0.22, (rnd() - 0.5) * 0.3), B);
      kit.add('monStand', g.monStand, mat.chrome, M(0.05, DESK_Y + 0.1, -0.25), B);
      kit.add('monFoot', g.monFoot, mat.chrome, M(0.05, DESK_Y + 0.008, -0.24), B);
    }
    for (let i = 0; i < stuff; i++) {
      if (rnd() < 0.5) kit.add('binder', g.binder, rnd() < 0.5 ? mat.blue : mat.paper, M(-0.6 + i * 0.07, DESK_Y + 0.15, -0.25, 0, 0, rnd() < 0.3 ? 0.3 : 0), B);
      else kit.add('mug', g.mug, rnd() < 0.5 ? mat.paper : mat.red, M(-0.3 + rnd() * 0.5, DESK_Y + 0.05, rnd() * 0.2), B);
    }
  };
  const chair = (x, z, ry, { tilt = 0 } = {}) => {
    const B = M(x, 0, z, ry, 0, tilt);
    for (let i = 0; i < 5; i++) { const a = i / 5 * Math.PI * 2; kit.add('cleg', g.leg, mat.chair, M(Math.cos(a) * 0.15, 0.05, Math.sin(a) * 0.15, -a), B); kit.add('wheel', g.wheel, mat.chair, M(Math.cos(a) * 0.3, 0.03, Math.sin(a) * 0.3), B); }
    kit.add('post', g.post, mat.chrome, M(0, 0.24, 0), B);
    kit.add('seat', g.seat, mat.chairSeat, M(0, 0.46, 0), B);
    kit.add('cback', g.back, mat.chairSeat, M(0, 0.82, 0.24, 0, -0.12), B);
    kit.add('arm', g.arm, mat.chair, M(-0.26, 0.64, 0.02), B); kit.add('arm', g.arm, mat.chair, M(0.26, 0.64, 0.02), B);
  };
  const divider = (x, z, len) => {
    kit.add('div', g.divider, mat.fabric, M(x, DESK_Y + 0.11, z, 0, 0, 0, len, 1, 1));
    kit.add('divCap', g.dividerCap, mat.chrome, M(x, DESK_Y + 0.23, z, 0, 0, 0, len, 1, 1));
  };
  // pods of four: two desks a side, a fabric divider down the middle
  const pods = [[-0.775, -0.62], [-0.775, -3.6], [-0.775, -6.5], [-4.6, -0.62], [-4.6, -3.6], [-4.6, -6.5]];
  pods.forEach(([px, pz], pi) => {
    divider(px, pz, 3.1);
    for (const sx of [-1, 1]) for (const f of [1, -1]) {
      const dx = px + sx * 0.775, dz = pz + f * 0.375;
      const isDev = pi === 0 && sx === 1 && f === 1;
      if (isDev) continue; // the dev's own desk is built by hand below
      const isGary = pi === 0 && sx === -1 && f === 1;
      desk(dx, dz, f, { monitor: !(pi === 0 && f === -1 && sx === 1), stuff: Math.floor(rnd() * 4) });
      // chairs: left where people left them. pushed out, turned to the window, one missing
      if (rnd() < 0.12 && !isGary) continue;
      const out = isGary ? 0.75 : 0.45 + rnd() * 0.5;
      const turn = isGary ? 0.5 : (rnd() - 0.5) * 1.6;
      chair(dx + (rnd() - 0.5) * 0.4, dz + f * out, (f > 0 ? Math.PI : 0) + turn);
    }
  });
  // a couple of strays in the aisles
  chair(1.1, -4.6, 2.2); chair(-2.7, -5.1, -0.9); chair(-6.0, -2.2, 1.4);
  R.kit = kit.build();

  await y();
  // ---------------------------------------------------------------- the dev's desk (by hand)
  const dev = new THREE.Group(); room.add(dev);
  box(1.5, 0.035, 0.75, mat.lam, 0, DESK_Y - 0.0175, -0.245, dev);
  box(0.035, DESK_Y - 0.04, 0.68, mat.leg, -0.72, (DESK_Y - 0.04) / 2, -0.25, dev);
  box(0.035, DESK_Y - 0.04, 0.68, mat.leg, 0.72, (DESK_Y - 0.04) / 2, -0.25, dev);
  box(1.4, 0.36, 0.02, mat.leg, 0, 0.5, -0.58, dev);
  // the laptop (same build as the reference so the locked shot fits)
  const lap = new THREE.Group(); lap.position.set(0, DESK_Y, -0.12); dev.add(lap);
  const shell = toon(0x9a98a2);
  box(0.34, 0.018, 0.23, shell, 0, 0.009, 0, lap);
  const keysTex = T.canvasTex(300, 110, (gg, w, h) => {
    gg.fillStyle = '#16131c'; gg.fillRect(0, 0, w, h);
    gg.fillStyle = '#4a4656';
    for (let r = 0; r < 5; r++) for (let c = 0; c < 14; c++) { const kw = r === 4 && c > 3 && c < 9 ? 0 : 17; if (kw) gg.fillRect(4 + c * 21 + (r % 2) * 5, 5 + r * 21, kw, 16); }
    gg.fillRect(4 + 4 * 21, 5 + 4 * 21, 21 * 5 - 4, 16); // space bar
  });
  mesh(new THREE.BoxGeometry(0.3, 0.002, 0.11), [toon(0x2a2830), toon(0x2a2830), toon(0xffffff, { map: keysTex }), toon(0x2a2830), toon(0x2a2830), toon(0x2a2830)], 0, 0.019, -0.03, lap);
  box(0.1, 0.001, 0.06, toon(0x7a7882), 0, 0.019, 0.07, lap);
  const lid = new THREE.Group(); lid.position.set(0, 0.018, -0.115); lid.rotation.x = -0.24; lap.add(lid);
  box(0.34, 0.225, 0.008, shell, 0, 0.1125, -0.004, lid);
  const sw = 0.31, sh = sw / 1.6;
  const screen = new THREE.Mesh(new THREE.PlaneGeometry(sw, sh), new THREE.MeshBasicMaterial({ map: screenTexture, toneMapped: false }));
  screen.position.set(0, 0.112, 0.0005); screen.layers.enable(SCREEN_LAYER); lid.add(screen);
  R.screen = screen; R.lid = lid;
  const notes = [[K.amber, ['DONT', 'PUSH', 'FRI']], [K.ice, ['1:1 w/', 'boss', '9AM']], [K.paper, ['pw is', 'NOT', 'hunter2']]];
  notes.forEach(([c, l], i) => {
    const n = new THREE.Mesh(new THREE.PlaneGeometry(0.045, 0.045), toon(0xffffff, { map: T.stickyTex(c, l, 20) }));
    n.position.set(i === 0 ? -0.162 : 0.162, 0.2 - i * 0.03, 0.002); n.rotation.z = (rnd() - 0.5) * 0.4;
    if (i === 2) n.position.set(0.15, 0.03, 0.002);
    lid.add(n);
  });
  // mouse, a sad desk phone, a stack of printouts
  box(0.22, 0.003, 0.18, toon(0x2a2830), 0.33, DESK_Y + 0.002, -0.05, dev);
  box(0.04, 0.022, 0.065, toon(0x9a98a2), 0.34, DESK_Y + 0.013, -0.04, dev);
  const phone = box(0.2, 0.06, 0.18, mat.dgrey, -0.55, DESK_Y + 0.03, -0.42, dev, { ry: 0.3 }); phone.rotation.x = -0.15;
  box(0.2, 0.04, 0.05, mat.ink, -0.56, DESK_Y + 0.08, -0.47, dev, { ry: 0.3 });
  for (let i = 0; i < 6; i++) box(0.21, 0.006, 0.297, mat.paper, -0.42 + (rnd() - 0.5) * 0.02, DESK_Y + 0.003 + i * 0.007, -0.05 + (rnd() - 0.5) * 0.02, dev, { ry: -0.25 + (rnd() - 0.5) * 0.1 });
  const memo = new THREE.Mesh(new THREE.PlaneGeometry(0.25, 0.34), toon(0xffffff, { map: T.memoTex([['SPRINT RETRO', 60], ['what went well?', 50], ['', 30], ['(nothing)', 112, K.red, '"Comic Neue", "Marker Felt", "URW Gothic", sans-serif']], { w: 512, h: 696, top: 30 }) }));
  memo.rotation.set(-Math.PI / 2, 0, 0.18); memo.position.set(-0.42, DESK_Y + 0.046, -0.05); dev.add(memo);
  // a sign pinned to the divider, facing the dev
  const pin = new THREE.Mesh(new THREE.PlaneGeometry(0.26, 0.2), toon(0xffffff, { map: T.memoTex([['CLEAN THE', 64], ['FRIDGE', 84], ['this means you,', 40, K.red], ['DEREK', 64, K.red]], { w: 512, h: 394, top: 4 }) }));
  pin.position.set(-0.45, DESK_Y + 0.17, -0.6); pin.rotation.z = 0.04; dev.add(pin);
  const pushpin = (x, y, z) => mesh(new THREE.SphereGeometry(0.009, 6, 4), mat.red, x, y, z, room, { shadow: false });
  pushpin(-0.45, DESK_Y + 0.26, -0.594);
  const memo2 = new THREE.Mesh(new THREE.PlaneGeometry(0.22, 0.2), toon(0xffffff, { map: T.memoTex([['MANDATORY', 66], ['FUN', 120, K.red], ['(unpaid)', 56]], { bg: K.amber, w: 448, h: 408, top: 6 }) }));
  memo2.position.set(0.5, DESK_Y + 0.2, -0.6); memo2.rotation.z = -0.07; dev.add(memo2); pushpin(0.5, DESK_Y + 0.29, -0.594);
  // Gary's half of the divider: the birthday banner, one pin already gone
  const banner = new THREE.Mesh(new THREE.PlaneGeometry(0.62, 0.11), toon(0xffffff, { map: T.signTex([['HAPPY BIRTHDAY GARY!', 40, K.red]], { w: 512, h: 90, size: 40 }) }));
  banner.geometry.translate(0.31, -0.055, 0); banner.position.set(-1.92, DESK_Y + 0.2, -0.6); banner.rotation.z = -0.32; room.add(banner); pushpin(-1.92, DESK_Y + 0.2, -0.594);

  // the vending-machine coffee + its comic steam (smoking state)
  const cupTex = T.cupTex();
  const cupMat = [toon(0xffffff, { map: cupTex }), toon(0xf1e8d4), toon(0x3a2418)];
  R.coffee = new THREE.Mesh(new THREE.CylinderGeometry(0.04, 0.03, 0.1, 14), cupMat); R.coffee.position.set(0.27, DESK_Y + 0.05, 0.08); R.coffee.castShadow = true; dev.add(R.coffee);
  const steamTex = T.canvasTex(64, 160, (gg) => {
    gg.lineCap = 'round'; gg.lineJoin = 'round';
    const path = () => { gg.beginPath(); gg.moveTo(32, 150); gg.bezierCurveTo(8, 120, 56, 90, 32, 60); gg.bezierCurveTo(14, 38, 44, 22, 30, 6); };
    gg.strokeStyle = K.ink; gg.lineWidth = 11; path(); gg.stroke();
    gg.strokeStyle = K.paper; gg.lineWidth = 6; path(); gg.stroke();
  });
  R.steam = [];
  for (let i = 0; i < 3; i++) {
    const s = fx(new THREE.Mesh(new THREE.PlaneGeometry(0.07, 0.175), basic(0xffffff, { map: steamTex, transparent: true, depthWrite: false })));
    dev.add(s); R.steam.push({ m: s, age: i * 0.9, life: 2.7, side: i - 1 });
  }

  // cans + cups (the cans state): they pile up around the laptop
  const canMats = [[T.canTex(K.blue, K.ink, 'VOLT'), 0], [T.canTex(K.ink, K.sodium, 'RUSH'), 0], [T.canTex(K.red, K.ink, 'HYPR'), 0]].map(([t]) => [toon(0xffffff, { map: t }), toon(0xb8b6bc), toon(0xb8b6bc)]);
  R.cans = [];
  const slots = [[0.42, -0.42], [0.36, -0.5], [-0.3, -0.42], [0.5, -0.33], [-0.24, -0.52], [0.58, -0.47], [0.2, 0.05], [-0.62, -0.05], [0.47, 0.06], [-0.33, -0.3], [0.66, -0.2], [0.63, 0.02]];
  slots.forEach(([x, z], i) => {
    let o;
    if (i % 3 === 1) { o = new THREE.Mesh(new THREE.CylinderGeometry(0.04, 0.03, 0.1, 12), cupMat); o.position.set(x, DESK_Y + 0.05, z); }
    else { o = new THREE.Mesh(new THREE.CylinderGeometry(0.033, 0.033, 0.12, 12), canMats[i % 3]); o.position.set(x, DESK_Y + 0.06, z); o.rotation.y = rnd() * 6; }
    if (i === 5 || i === 10) { o.rotation.z = Math.PI / 2; o.position.y = DESK_Y + 0.034; } // knocked over
    o.castShadow = o.receiveShadow = true; o.visible = false; dev.add(o); R.cans.push(o);
  });

  // crumpled sticky notes (the butts state): on the desk, then the floor round the bin
  const crumpleGeo = (() => {
    const gg = new THREE.IcosahedronGeometry(0.022, 1); const p = gg.attributes.position;
    for (let i = 0; i < p.count; i++) { const v = new THREE.Vector3().fromBufferAttribute(p, i); const h = Math.sin(v.x * 431 + v.y * 197 + v.z * 911) * 0.5 + 0.5; v.multiplyScalar(0.7 + h * 0.5); p.setXYZ(i, v.x, v.y, v.z); }
    gg.computeVertexNormals(); return gg;
  })();
  const binX = 0.46, binZ = -0.36;
  cyl(0.13, 0.11, 0.32, mat.dgrey, binX, 0.16, binZ, room, 14);
  R.butts = [];
  const bslots = [[-0.18, DESK_Y, 0.04], [-0.12, DESK_Y, -0.02], [0.55, DESK_Y, -0.1], [binX - 0.22, 0, binZ + 0.04], [binX - 0.1, 0, binZ - 0.16], [binX + 0.05, 0, binZ + 0.2], [binX - 0.3, 0, binZ - 0.1], [binX, 0.33, binZ]];
  // a vending cup that didn't make it, and its puddle
  const tipped = new THREE.Mesh(new THREE.CylinderGeometry(0.04, 0.03, 0.1, 12), cupMatFloor()); tipped.rotation.set(0, 0.9, Math.PI / 2); tipped.position.set(-0.12, 0.04, -0.42); tipped.castShadow = true; room.add(tipped);
  const puddle = mesh(new THREE.CircleGeometry(0.12, 18), toon(0x3a2418), -0.24, 0.003, -0.4, room, { rx: -Math.PI / 2, shadow: false }); puddle.scale.set(1.3, 0.7, 1);
  // somebody's lanyard: badge face up, strap looping
  const badge = mesh(new THREE.PlaneGeometry(0.07, 0.1), toon(0xffffff, { map: T.memoTex([['SYNRGY', 70, K.blue], ['', 60], ['VISITOR', 74, K.red]], { w: 300, h: 428, top: 10 }) }), 0.12, 0.004, -0.3, room, { rx: -Math.PI / 2, rz: 0.5, shadow: false });
  const strap = new THREE.CatmullRomCurve3([[0.12, 0.006, -0.35], [0.2, 0.006, -0.46], [0.08, 0.006, -0.56], [-0.04, 0.006, -0.48], [0.02, 0.006, -0.36], [0.1, 0.006, -0.34]].map(v => new THREE.Vector3(...v)));
  mesh(new THREE.TubeGeometry(strap, 30, 0.007, 4), mat.blue, 0, 0, 0, room, { shadow: false });
  // the cleaner's vacuum cord, snaking in from the aisle and under the desk to a socket
  const cord = new THREE.CatmullRomCurve3([[1.6, 0.01, 0.4], [1.0, 0.01, 0.1], [0.75, 0.01, -0.5], [0.3, 0.01, -0.55], [0.1, 0.01, -0.25], [-0.3, 0.01, -0.58], [-0.65, 0.01, -0.3], [-1.0, 0.01, -0.5]].map(v => new THREE.Vector3(...v)));
  mesh(new THREE.TubeGeometry(cord, 80, 0.008, 5), mat.sodium, 0, 0, 0, room, { shadow: false });
  bslots.forEach(([x, y, z], i) => {
    const b = mesh(crumpleGeo, toon(i % 3 === 2 ? 0xa9d3ee : 0xf5c27a), x, y + 0.02, z, room, { ry: rnd() * 6, rx: rnd() * 6 });
    b.visible = false; R.butts.push(b);
  });

  // the sad fern on the desk's right corner (the droop state)
  cyl(0.075, 0.06, 0.12, toon(0xd8cfbc), 0.6, DESK_Y + 0.06, -0.47, dev, 12);
  cyl(0.07, 0.07, 0.005, toon(0x3a2418), 0.6, DESK_Y + 0.118, -0.47, dev, 12);
  const frondGeo = (() => {
    const pos = []; const L = 0.3, n = 9;
    for (let k = 0; k < n; k++) {
      const t0 = k / n, t1 = (k + 0.6) / n;
      const y0 = t0 * L, y1 = t1 * L, len = 0.075 * (1 - t0 * 0.8);
      for (const s of [-1, 1]) pos.push(0, y0, 0, s * len, y0 + len * 0.6, 0.004, 0, y1, 0);
    }
    pos.push(-0.004, 0, 0, 0.004, 0, 0, 0, L, 0); // the rib
    const gg = new THREE.BufferGeometry(); gg.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); gg.computeVertexNormals(); return gg;
  })();
  const frondMat = toon(0x9ab88a, { side: THREE.DoubleSide });
  R.fronds = [];
  for (let i = 0; i < 9; i++) {
    const f = new THREE.Mesh(frondGeo, frondMat); f.position.set(0.6, DESK_Y + 0.12, -0.47);
    f.rotation.order = 'YXZ'; f.rotation.y = i / 9 * Math.PI * 2 + rnd() * 0.3; f.userData.base = 0.35 + rnd() * 0.35; f.userData.len = 0.8 + rnd() * 0.4;
    f.scale.setScalar(f.userData.len); f.castShadow = true; dev.add(f); R.fronds.push(f);
  }
  // a few brown dead fronds on the desk already
  for (let i = 0; i < 3; i++) { const f = mesh(frondGeo, toon(0x4a4038, { side: THREE.DoubleSide }), 0.5 + rnd() * 0.2, DESK_Y + 0.003, -0.32 + rnd() * 0.1, dev, { rx: -Math.PI / 2, rz: rnd() * 6 }); f.scale.setScalar(0.7); }

  await y();
  // ---------------------------------------------------------------- Gary's desk: the forgotten birthday
  const gx = -1.55, gz = -0.245;
  // party hat, a cupcake with a candle nobody lit, a card
  const hat = cyl(0.0, 0.06, 0.16, toon(0xffffff, { map: T.canvasTex(64, 64, (gg) => { for (let i = 0; i < 8; i++) { gg.fillStyle = i % 2 ? K.red : K.paper; gg.fillRect(i * 8, 0, 8, 64); } }) }), gx + 0.3, DESK_Y + 0.08, gz + 0.05, room, 12);
  hat.rotation.z = 1.2; hat.position.y = DESK_Y + 0.06;
  cyl(0.035, 0.028, 0.04, toon(0xd9c09a), gx + 0.05, DESK_Y + 0.02, gz + 0.1, room, 10);
  cyl(0.04, 0.035, 0.025, mat.paper, gx + 0.05, DESK_Y + 0.052, gz + 0.1, room, 10);
  cyl(0.004, 0.004, 0.05, mat.blue, gx + 0.05, DESK_Y + 0.09, gz + 0.1, room, 6);
  const card = box(0.12, 0.09, 0.004, toon(0xffffff, { map: T.signTex([['SORRY', 40, K.red], ['WE ALL', 34], ['LEFT AT 5', 34]], { w: 200, h: 150, size: 34 }) }), gx - 0.25, DESK_Y + 0.045, gz - 0.02, room, { ry: 0.35, rx: -0.2 });
  // the balloon, tied to Gary's chair, sagging (droop)
  R.balloon = new THREE.Group(); room.add(R.balloon);
  const bal = new THREE.Mesh(new THREE.SphereGeometry(0.15, 20, 14), toon(0xffffff, { map: T.balloonTex() }));
  bal.scale.set(1, 1.12, 1); bal.castShadow = true; R.balloon.add(bal); R.balloonBody = bal;
  const knot = cyl(0.0, 0.02, 0.03, mat.red, 0, -0.175, 0, R.balloon, 8);
  R.balloonAnchor = new THREE.Vector3(gx + 0.45, DESK_Y + 0.05, gz - 0.12);
  cyl(0.03, 0.035, 0.05, mat.red, gx + 0.45, DESK_Y + 0.025, gz - 0.12, room, 10);
  R.string = new THREE.Mesh(new THREE.BufferGeometry(), mat.ink); R.string.castShadow = true; room.add(R.string);

  await y();
  // ---------------------------------------------------------------- the team-building pizza (opposite desk)
  const pzx = 0.42, pzz = -1.05;
  const pzMat = [toon(0xd9c09a), toon(0xd9c09a), toon(0xffffff, { map: T.pizzaTex(true) }), toon(0xd9c09a), toon(0xd9c09a), toon(0xd9c09a)];
  for (let i = 0; i < 3; i++) box(0.38, 0.045, 0.38, pzMat, pzx + (rnd() - 0.5) * 0.04, DESK_Y + 0.023 + i * 0.046, pzz + (rnd() - 0.5) * 0.04, room, { ry: (rnd() - 0.5) * 0.3 });
  // the top one open, one slice left, a note on the lid
  const lidG = new THREE.Group(); lidG.position.set(pzx, DESK_Y + 0.139, pzz - 0.19); lidG.rotation.x = -1.95; room.add(lidG);
  box(0.38, 0.008, 0.38, toon(0xd9c09a), 0, 0, 0.19, lidG);
  const lidNote = new THREE.Mesh(new THREE.PlaneGeometry(0.16, 0.16), toon(0xffffff, { map: T.stickyTex(K.amber, ['TEAM', 'BUILDING', ':)'], 22) }));
  lidNote.position.set(0.02, -0.006, 0.2); lidNote.rotation.x = Math.PI / 2; lidNote.rotation.z = 0.12; lidG.add(lidNote);
  const grease = new THREE.Mesh(new THREE.CircleGeometry(0.05, 12), toon(0xa0703a)); grease.position.set(-0.1, -0.0055, 0.08); grease.rotation.x = Math.PI / 2; lidG.add(grease);
  const slice = new THREE.Mesh(new THREE.CylinderGeometry(0.16, 0.16, 0.012, 3, 1, false, 0, 0.75), toon(0xe8a050)); slice.position.set(pzx - 0.05, DESK_Y + 0.145, pzz + 0.02); slice.rotation.y = 0.6; slice.castShadow = true; room.add(slice);

  await y();
  // ---------------------------------------------------------------- right wall: door, clock, vending machine, poster, whiteboard
  const wx = X_RIGHT - 0.01;
  // the frosted glass door to the corridor
  const doorZ = 1.0;
  box(0.08, 2.15, 0.06, mat.dgrey, wx, 1.075, doorZ - 0.5, room); box(0.08, 2.15, 0.06, mat.dgrey, wx, 1.075, doorZ + 0.5, room);
  box(0.08, 0.08, 1.06, mat.dgrey, wx, 2.15, doorZ, room);
  box(0.05, 0.03, 0.18, mat.chrome, wx - 0.05, 1.0, doorZ - 0.36, room);
  R.doorTex = T.doorGlassCanvas(); T.drawDoorGlass(R.doorTex, {});
  R.doorGlass = mesh(new THREE.PlaneGeometry(0.94, 2.08), basic(0xffffff, { map: R.doorTex }), wx - 0.005, 1.07, doorZ, room, { ry: -Math.PI / 2, shadow: false });
  // the clock above it
  R.clockFace = mesh(new THREE.CircleGeometry(0.17, 32), toon(0xffffff, { map: T.clockTex() }), wx - 0.03, 2.42, doorZ, room, { ry: -Math.PI / 2, shadow: false });
  const rim = new THREE.Mesh(new THREE.TorusGeometry(0.17, 0.018, 6, 32), mat.ink); rim.position.set(wx - 0.03, 2.42, doorZ); rim.rotation.y = -Math.PI / 2; room.add(rim);
  const hand = (len, w, m) => { const h = new THREE.Mesh(new THREE.BoxGeometry(w, len, 0.004), m); h.geometry.translate(0, len / 2 - 0.015, 0); const p = new THREE.Group(); p.position.set(wx - 0.04, 2.42, doorZ); p.rotation.y = -Math.PI / 2; p.add(h); room.add(p); return h; };
  const eod = T.canvasTex(256, 200, (gg, w, h) => {
    gg.fillStyle = K.amber; gg.fillRect(0, 0, w, h); gg.fillStyle = 'rgba(0,0,0,0.12)'; gg.fillRect(0, 0, w, 14);
    T.letter(gg, 'DEADLINE:', w / 2, 70, 42, { align: 'center', face: '"Comic Neue", "Marker Felt", "URW Gothic", sans-serif', weight: '700' });
    T.letter(gg, 'EOD', 96, 160, 84, { align: 'center', color: K.red });
    gg.strokeStyle = K.ink; gg.lineWidth = 10; gg.lineCap = 'round'; gg.beginPath(); gg.moveTo(160, 132); gg.lineTo(236, 132); gg.moveTo(212, 110); gg.lineTo(238, 132); gg.lineTo(212, 154); gg.stroke();
  });
  mesh(new THREE.PlaneGeometry(0.32, 0.25), toon(0xffffff, { map: eod }), wx - 0.012, 2.36, doorZ - 0.4, room, { ry: -Math.PI / 2, rz: -0.06, shadow: false });
  R.hourHand = hand(0.09, 0.016, mat.ink); R.minHand = hand(0.14, 0.01, mat.ink); R.secHand = hand(0.15, 0.004, mat.red);
  // vending machine (its glow is a light in the room)
  const vz = 2.05;
  box(0.8, 1.85, 0.8, mat.ink, wx - 0.42, 0.925, vz, room);
  const vendTex = T.canvasTex(256, 512, (gg, w, h) => {
    gg.fillStyle = K.ice; gg.fillRect(0, 0, w, h);
    gg.fillStyle = K.paper; gg.fillRect(10, 10, w - 20, 70);
    T.letter(gg, 'COFFEE', w / 2, 62, 44, { align: 'center', color: K.red, jitter: 0.02 });
    for (let r = 0; r < 5; r++) for (let c = 0; c < 4; c++) { gg.fillStyle = [K.red, K.blue, K.sodium, K.paper][(r + c) % 4]; gg.fillRect(18 + c * 58, 100 + r * 66, 40, 50); gg.fillStyle = K.ink; gg.fillRect(14 + c * 58, 152 + r * 66, 50, 6); }
    gg.fillStyle = K.ink; gg.fillRect(10, h - 80, w - 20, 60);
    T.letter(gg, 'OUT OF ORDER', w / 2, h - 40, 22, { align: 'center', color: K.amber, jitter: 0.05 });
  });
  mesh(new THREE.PlaneGeometry(0.62, 1.4), basic(0xffffff, { map: vendTex }), wx - 0.83, 1.05, vz, room, { ry: -Math.PI / 2, shadow: false });
  // the poster
  mesh(new THREE.PlaneGeometry(0.8, 1.1), toon(0xffffff, { map: T.posterTex() }), wx - 0.01, 1.45, -1.0, room, { ry: -Math.PI / 2, rz: 0.02, shadow: false });
  // the whiteboard, with its marker tray
  const wb = new THREE.Group(); wb.position.set(1.95, 0, -3.35); wb.rotation.y = -0.75; room.add(wb);
  mesh(new THREE.PlaneGeometry(1.65, 1.0), toon(0xffffff, { map: T.whiteboardTex() }), 0, 1.42, 0.02, wb, { shadow: false });
  box(1.71, 1.06, 0.03, mat.chrome, 0, 1.42, 0, wb);
  for (const sx of [-0.88, 0.88]) { box(0.04, 1.95, 0.04, mat.chrome, sx, 0.975, 0, wb); box(0.05, 0.03, 0.55, mat.chrome, sx, 0.05, 0, wb); for (const sz of [-0.25, 0.25]) mesh(new THREE.SphereGeometry(0.03, 6, 4), mat.ink, sx, 0.03, sz, wb); }
  box(1.65, 0.03, 0.08, mat.chrome, 0, 0.9, 0.05, wb);
  [[K.blue, -0.4], [K.red, -0.3], [K.ink, 0.5]].forEach(([c, dx]) => cyl(0.009, 0.009, 0.12, toon(c), dx, 0.925, 0.06, wb, 6, { rz: Math.PI / 2 }));

  await y();
  // ---------------------------------------------------------------- the cleaner's cart (parked in the aisle)
  const cart = new THREE.Group(); cart.position.set(1.55, 0, -2.3); cart.rotation.y = -0.35; room.add(cart); R.cart = cart;
  const cartMat = toon(0x4a4750);
  box(0.95, 0.03, 0.48, cartMat, 0, 0.18, 0, cart); box(0.95, 0.03, 0.48, cartMat, 0, 0.78, 0, cart);
  for (const [x, z] of [[-0.46, -0.22], [0.46, -0.22], [-0.46, 0.22], [0.46, 0.22]]) { box(0.03, 0.8, 0.03, cartMat, x, 0.48, z, cart); mesh(new THREE.SphereGeometry(0.04, 6, 4), mat.ink, x, 0.04, z, cart); }
  box(0.03, 0.3, 0.42, cartMat, -0.5, 1.0, 0, cart); // handle
  // bin + black bag
  cyl(0.2, 0.18, 0.62, toon(0x8f8a80), 0.25, 0.5, 0, cart, 14);
  const bag = mesh(new THREE.SphereGeometry(0.21, 10, 8), mat.ink, 0.25, 0.86, 0, cart); bag.scale.set(1, 0.6, 1);
  // bin bags waiting below
  for (let i = 0; i < 2; i++) { const b = mesh(new THREE.SphereGeometry(0.16, 9, 7), mat.ink, -0.2 + i * 0.28, 0.34, (rnd() - 0.5) * 0.1, cart); b.scale.set(1, 0.85, 0.9); }
  // the bucket and the mop
  cyl(0.16, 0.13, 0.26, mat.amber, -0.22, 0.93, 0, cart, 14);
  box(0.2, 0.08, 0.2, toon(0x8f8a80), -0.22, 1.1, 0, cart);
  const mop = cyl(0.013, 0.013, 1.35, toon(0xb8b6bc), -0.2, 1.48, 0.02, cart, 6); mop.rotation.z = 0.18; mop.rotation.x = -0.1;
  // spray bottles
  [[0.1, 0.12, K.blue], [0.04, -0.12, K.red]].forEach(([x, z, c]) => { cyl(0.035, 0.035, 0.16, toon(c), x, 0.88, z, cart, 8); box(0.03, 0.05, 0.07, mat.ink, x, 0.98, z + 0.02, cart); });
  // the wet floor sign, standing guard over nothing
  const wf = new THREE.Group(); wf.position.set(1.0, 0, -1.35); wf.rotation.y = 0.5; room.add(wf);
  const wfMat = toon(0xffffff, { map: T.wetFloorTex(), side: THREE.DoubleSide });
  const p1 = mesh(new THREE.PlaneGeometry(0.3, 0.6), wfMat, 0, 0.3, 0.09, wf, { rx: -0.28 });
  const p2 = mesh(new THREE.PlaneGeometry(0.3, 0.6), wfMat, 0, 0.3, -0.09, wf, { rx: 0.28, ry: Math.PI });

  await y();
  // ---------------------------------------------------------------- ceiling: the motion-sensor lights
  // troffers in rows; four sections, the far ones give up first
  // sections: the dev's column (lit longest, dark creeping from the window toward the desk)
  // and the empty left half (gives up first). Index order = the stagger when they snap back on.
  R.zones = [
    { name: 'devNear', panels: [], on: 1, offAt: 16 },
    { name: 'devMid', panels: [], on: 1, offAt: 11.5 },
    { name: 'devFar', panels: [], on: 1, offAt: 7.5 },
    { name: 'leftNear', panels: [], on: 1, offAt: 6 },
    { name: 'leftFar', panels: [], on: 1, offAt: 4 },
  ];
  const panelGeo = new THREE.BoxGeometry(1.2, 0.04, 0.32);
  const panelTex = T.canvasTex(192, 64, (gg, w, h) => {
    gg.fillStyle = '#ffffff'; gg.fillRect(0, 0, w, h);
    gg.fillStyle = '#d8d2c6'; gg.fillRect(0, h / 2 - 2, w, 4); // the diffuser seam
    gg.fillStyle = '#16131c'; gg.fillRect(0, 0, w, 4); gg.fillRect(0, h - 4, w, 4); gg.fillRect(0, 0, 4, h); gg.fillRect(w - 4, 0, 4, h);
  });
  const offMat = basic(0x4a4750, { map: panelTex });
  const xs = [-4.8, -2.7, -0.6, 1.5], zs = [1.4, -0.9, -3.2, -5.5, -7.6];
  const onMat = basic(0xfffbf0, { map: panelTex });
  const glowTex = T.canvasTex(128, 96, (gg, w, h) => {
    const gr = gg.createRadialGradient(w / 2, h / 2, 4, w / 2, h / 2, w / 2);
    gr.addColorStop(0, 'rgba(255,255,255,1)'); gr.addColorStop(0.45, 'rgba(255,255,255,0.55)'); gr.addColorStop(1, 'rgba(255,255,255,0)');
    gg.fillStyle = gr; gg.fillRect(0, 0, w, h);
  });
  for (const z of zs) for (const x of xs) {
    const zi = x > -1.5 ? (z > -2 ? 0 : z > -4.5 ? 1 : 2) : (z > -2 ? 3 : 4);
    const p = mesh(panelGeo, onMat, x, CEIL - 0.02, z, room, { shadow: false });
    p.userData.offMat = offMat; p.userData.onMat = onMat;
    // the light the tube throws on the tiles round it (no lines: FX layer)
    const glow = fx(mesh(new THREE.PlaneGeometry(2.2, 1.3), basic(0xfff4e0, { map: glowTex, transparent: true, opacity: 0.45, blending: THREE.AdditiveBlending, depthWrite: false }), x, CEIL - 0.004, z, room, { rx: Math.PI / 2 }));
    p.userData.glow = glow;
    R.zones[zi].panels.push(p);
  }
  R.zones.forEach((zn) => {
    const c = zn.panels.reduce((a, p) => a.add(p.position), new THREE.Vector3()).multiplyScalar(1 / zn.panels.length);
    zn.light = new THREE.PointLight(0xf6f1e6, 0, 6, 2); zn.light.position.set(c.x, CEIL - 0.6, c.z); scene.add(zn.light);
    zn.centre = c;
  });

  // the motion sensor itself, a red eye, and the sign somebody hung under it
  const sensorX = -0.35, sensorZ = -1.75;
  const dome = mesh(new THREE.SphereGeometry(0.07, 14, 8, 0, Math.PI * 2, 0, Math.PI / 2), toon(0xf1e8d4), sensorX, CEIL, sensorZ, room, { rx: Math.PI, shadow: false });
  R.sensorLed = mesh(new THREE.SphereGeometry(0.012, 6, 4), basic(0xd2382f), sensorX, CEIL - 0.065, sensorZ + 0.02, room, { shadow: false });
  const wave = T.memoTex([['WAVE', 150, K.red], ['if the lights', 50], ['go out', 50]], { w: 512, h: 380, top: 0 });
  const sign = mesh(new THREE.PlaneGeometry(0.56, 0.42), toon(0xffffff, { map: wave, side: THREE.DoubleSide }), sensorX, CEIL - 0.48, sensorZ + 0.06, room, { rx: 0.35, shadow: false });
  for (const sx of [-0.24, 0.24]) { const st = cyl(0.003, 0.003, 0.3, mat.ink, sensorX + sx, CEIL - 0.13, sensorZ + 0.02, room, 4); st.castShadow = false; }

  await y();
  // ---------------------------------------------------------------- lights
  R.hemi = new THREE.HemisphereLight(0x2a3a66, 0x2a2230, 0.35); scene.add(R.hemi);
  R.cityKey = new THREE.DirectionalLight(0xff8a3a, 1.4);
  R.cityKey.position.set(-9.5, 5.2, -7.5); R.cityKey.target.position.set(-1, 0, -1.5);
  R.cityKey.castShadow = true; R.cityKey.shadow.mapSize.set(1024, 1024); R.cityKey.shadow.bias = -0.0015; R.cityKey.shadow.normalBias = 0.02;
  Object.assign(R.cityKey.shadow.camera, { left: -9, right: 9, top: 7, bottom: -7, near: 0.5, far: 30 });
  scene.add(R.cityKey, R.cityKey.target);
  R.screenLight = new THREE.PointLight(0x7fb0ff, 1.6, 1.5, 1.8); R.screenLight.position.set(0, DESK_Y + 0.16, -0.05); scene.add(R.screenLight);
  R.doorLight = new THREE.PointLight(0xf5b060, 1.6, 3.2, 1.4); R.doorLight.position.set(wx - 0.4, 1.4, doorZ); scene.add(R.doorLight);
  R.vendLight = new THREE.PointLight(0xa9d3ee, 2.0, 3.0, 1.4); R.vendLight.position.set(wx - 1.1, 1.1, vz); scene.add(R.vendLight);

  R.state = { cans: 3, butts: 2, droop: 0, smoking: true, tod: 'night' };
  R.idle = 6; // the office has been still for a while when we arrive: the far lights are already off
  R.cleaner = null;
  return R;
}
