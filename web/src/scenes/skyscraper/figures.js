// People and the pigeon for the skyscraper gags: one silhouette system, built to be seen at mid
// distance or against the light, never as a close-up subject.
//
// A figure is ~1.78 m, feet at y = 0, facing +z. Every part overlaps the next (torso → neck →
// head, shoulder joints the arms hang from, hips the legs hang from), so the silhouette is one
// continuous shape. Arms are posed with an analytic two-bone IK (aimArm), so a hand lands exactly
// where the gag needs it: a squeegee on the glass, knuckles on the pane, a phone at the ear.
import * as THREE from 'three';

const mat = (color, o = {}) => new THREE.MeshStandardMaterial({ color, roughness: 0.75, metalness: 0, ...o });
function add(parent, geo, m, x = 0, y = 0, z = 0) { const o = new THREE.Mesh(geo, m); o.position.set(x, y, z); parent.add(o); return o; }
// a tapered limb hanging from its pivot along -y
const limb = (rTop, rBot, len, seg = 10) => new THREE.CylinderGeometry(rBot, rTop, len, seg, 1).translate(0, -len / 2, 0);

// the torso's outline from the hip (y = 0) to the base of the neck, revolved; flattened front to back
const TORSO = [[0, -0.05], [0.142, -0.05], [0.156, 0.02], [0.148, 0.12], [0.136, 0.2], [0.148, 0.3], [0.166, 0.39], [0.17, 0.45], [0.152, 0.5], [0.105, 0.53], [0.055, 0.545], [0, 0.548]];
const torsoGeo = (k = 1, from = 0, to = TORSO.length) => {
  const g = new THREE.LatheGeometry(TORSO.slice(from, to).map(([r, y]) => new THREE.Vector2(r * k, y)), 24);
  g.scale(1, 1, 0.64); return g;
};

export function makeFigure({ cloth = 0x23262c, trousers = cloth, skin = 0xb48a6e, hair = 0x241c17, vest = null, hat = null, shirt = null } = {}) {
  const g = new THREE.Group();
  const M = { cloth: mat(cloth), trousers: mat(trousers), skin: mat(skin, { roughness: 0.6 }), hair: mat(hair, { roughness: 0.9 }), shoe: mat(0x0e0f10, { roughness: 0.35 }) };
  const hips = new THREE.Group(); hips.position.y = 0.95; g.add(hips);
  const torso = new THREE.Group(); hips.add(torso);
  add(torso, torsoGeo(), M.cloth);
  // the pelvis rounds the join to the legs
  add(torso, new THREE.SphereGeometry(0.1, 16, 10), M.trousers, 0, -0.04, 0).scale.set(1.45, 0.75, 0.82);
  if (vest) {
    // a hi-vis vest: the same outline a little proud of the torso, reflective bands across it
    // dimmed: at night he should read as a shape against the city, the bands only catching light
    const v = add(torso, torsoGeo(1.045, 1, 9), mat(0x8a8a8a, { map: vest.map, roughness: 0.6 }));
    v.userData.vest = true;
  }
  if (shirt) {
    // a shirt-and-tie V at the open jacket (reads as "suit" even in silhouette)
    const sh = new THREE.Shape([new THREE.Vector2(-0.045, 0.53), new THREE.Vector2(0.045, 0.53), new THREE.Vector2(0, 0.38)]);
    add(torso, new THREE.ShapeGeometry(sh), mat(shirt, { roughness: 0.6 }), 0, 0, 0.113);
    const tie = new THREE.Shape([new THREE.Vector2(-0.012, 0.52), new THREE.Vector2(0.012, 0.52), new THREE.Vector2(0.008, 0.4), new THREE.Vector2(0, 0.385), new THREE.Vector2(-0.008, 0.4)]);
    add(torso, new THREE.ShapeGeometry(tie), mat(0x3a1820, { roughness: 0.5 }), 0, 0, 0.114);
  }
  // neck into head
  add(torso, new THREE.CylinderGeometry(0.044, 0.052, 0.13, 12), M.skin, 0, 0.585, 0.005);
  const head = new THREE.Group(); head.position.set(0, 0.715, 0.008); torso.add(head);
  add(head, new THREE.SphereGeometry(0.1, 18, 14), M.skin).scale.set(0.82, 1.08, 0.93);
  if (hat) {
    const hm = mat(hat, { roughness: 0.35 });
    add(head, new THREE.SphereGeometry(0.114, 18, 10, 0, Math.PI * 2, 0, Math.PI * 0.5), hm, 0, 0.022, -0.004).scale.set(0.95, 0.86, 1.04);
    add(head, new THREE.CylinderGeometry(0.128, 0.128, 0.01, 20), hm, 0, 0.024, 0.016).scale.set(0.92, 1, 1.08);
  } else {
    add(head, new THREE.SphereGeometry(0.103, 18, 10, 0, Math.PI * 2, 0, Math.PI * 0.56), M.hair, 0, 0.012, -0.01).scale.set(0.84, 1.08, 0.95);
  }
  // shoulders and arms: each arm hangs from a joint inside the shoulder's curve
  const arms = [];
  for (const s of [-1, 1]) {
    add(torso, new THREE.SphereGeometry(0.062, 14, 10), M.cloth, s * 0.158, 0.448, 0).scale.set(1, 0.92, 0.86);
    const sh = new THREE.Group(); sh.position.set(s * 0.175, 0.44, 0); torso.add(sh);
    add(sh, limb(0.052, 0.045, 0.29), M.cloth);
    const el = new THREE.Group(); el.position.y = -0.29; sh.add(el);
    add(el, new THREE.SphereGeometry(0.046, 12, 8), M.cloth);
    add(el, limb(0.044, 0.034, 0.255), M.cloth);
    const hand = new THREE.Group(); hand.position.y = -0.255; el.add(hand);
    add(hand, new THREE.SphereGeometry(0.04, 12, 8), M.skin, 0, -0.04, 0).scale.set(0.62, 1.1, 0.4);
    arms.push({ s, sh, el, hand, L1: 0.29, L2: 0.255 });
  }
  // legs from the hips, tapering to the ankle; shoes
  const legs = [];
  for (const s of [-1, 1]) {
    const hip = new THREE.Group(); hip.position.set(s * 0.088, 0, 0); hips.add(hip);
    add(hip, limb(0.078, 0.06, 0.46), M.trousers);
    const knee = new THREE.Group(); knee.position.y = -0.46; hip.add(knee);
    add(knee, new THREE.SphereGeometry(0.06, 12, 8), M.trousers);
    add(knee, limb(0.058, 0.044, 0.44), M.trousers);
    const shoe = add(knee, new THREE.CapsuleGeometry(0.042, 0.15, 4, 10), M.shoe, 0, -0.465, 0.045);
    shoe.rotation.x = Math.PI / 2; shoe.scale.set(1.1, 1, 0.62);
    legs.push({ hip, knee });
  }
  g.traverse((o) => { if (o.isMesh) { o.castShadow = true; o.receiveShadow = true; } });
  return { g, hips, torso, head, arms, legs };
}

// ---- IK: put arm i's wrist on a world point; the elbow bends toward `pole` (torso space)
const DOWN = new THREE.Vector3(0, -1, 0);
const _T = new THREE.Vector3(), _u = new THREE.Vector3(), _v = new THREE.Vector3(), _d = new THREE.Vector3(), _E = new THREE.Vector3(), _w = new THREE.Vector3(), _q = new THREE.Quaternion();
export function aimArm(fig, i, world, pole) {
  const a = fig.arms[i];
  fig.g.updateMatrixWorld(true);
  fig.torso.worldToLocal(_T.copy(world));
  const S = a.sh.position;
  _u.copy(_T).sub(S);
  const d = THREE.MathUtils.clamp(_u.length(), Math.abs(a.L1 - a.L2) + 0.01, (a.L1 + a.L2) * 0.995);
  _u.normalize();
  const cosA = (a.L1 * a.L1 + d * d - a.L2 * a.L2) / (2 * a.L1 * d), A = Math.acos(THREE.MathUtils.clamp(cosA, -1, 1));
  _v.copy(pole).addScaledVector(_u, -pole.dot(_u));
  if (_v.lengthSq() < 1e-6) _v.set(0, 0, -1).addScaledVector(_u, -_u.z);
  _v.normalize();
  _d.copy(_u).multiplyScalar(Math.cos(A)).addScaledVector(_v, Math.sin(A));
  a.sh.quaternion.setFromUnitVectors(DOWN, _d);
  _E.copy(S).addScaledVector(_d, a.L1);
  _w.copy(S).addScaledVector(_u, d).sub(_E).normalize().applyQuaternion(_q.copy(a.sh.quaternion).invert());
  a.el.quaternion.setFromUnitVectors(DOWN, _w);
}
// arms at rest, hanging a little away from the body
export function restArm(fig, i, swing = 0) {
  const a = fig.arms[i];
  a.sh.rotation.set(swing, 0, a.s * 0.07); a.el.rotation.set(-0.12 - Math.abs(swing) * 0.4, 0, 0);
}

// ---- the pigeon: a lathed teardrop body (tilted like a standing bird), an iridescent neck, the
// head, folded wings that hug the flanks, a tail fan; separate open wings for flight
export function makePigeon() {
  const g = new THREE.Group();
  const grey = mat(0x8a929c, { roughness: 0.8 }), wingC = mat(0x9ca3ab, { roughness: 0.8 }), dark = mat(0x3b3f45, { roughness: 0.8 });
  const neckM = mat(0x55736c, { roughness: 0.32, metalness: 0.45 });
  const body = new THREE.Group(); body.position.y = 0.085; body.rotation.x = 0.38; g.add(body);
  const prof = [[0, -0.12], [0.012, -0.105], [0.026, -0.075], [0.041, -0.035], [0.051, 0.0], [0.054, 0.028], [0.048, 0.058], [0.032, 0.08], [0, 0.09]];
  const bg = new THREE.LatheGeometry(prof.map(([r, y]) => new THREE.Vector2(r, y)), 18); bg.rotateX(-Math.PI / 2); bg.scale(0.86, 1, 1);
  add(body, bg, grey);
  // folded wings over the back and flanks, darker primaries at the tips
  const folded = [];
  for (const s of [-1, 1]) {
    const w = new THREE.Group(); body.add(w);
    add(w, new THREE.SphereGeometry(0.05, 14, 10), wingC, s * 0.03, 0.014, 0.02).scale.set(0.42, 0.62, 1.55);
    add(w, new THREE.SphereGeometry(0.03, 10, 8), dark, s * 0.022, 0.012, 0.088).scale.set(0.42, 0.45, 1.5);
    for (const z of [0.035, 0.06]) add(w, new THREE.BoxGeometry(0.004, 0.012, 0.018), dark, s * 0.051, 0.018, z).rotation.x = 0.2;
    folded.push(w);
  }
  // tail fan with a dark band
  const tg = new THREE.Shape([new THREE.Vector2(-0.018, 0), new THREE.Vector2(0.018, 0), new THREE.Vector2(0.03, 0.095), new THREE.Vector2(-0.03, 0.095)]);
  const tail = add(body, new THREE.ShapeGeometry(tg), grey, 0, 0.012, 0.09); tail.rotation.x = Math.PI / 2 + 0.05; tail.material = grey.clone(); tail.material.side = THREE.DoubleSide;
  const band = add(tail, new THREE.PlaneGeometry(0.06, 0.016), dark, 0, 0.086, 0.001); band.material = dark.clone(); band.material.side = THREE.DoubleSide;
  // neck and head pivot at the base of the neck (the bob, the look-in)
  const neck = new THREE.Group(); neck.position.set(0, 0.118, -0.05); g.add(neck);
  add(neck, new THREE.CylinderGeometry(0.019, 0.03, 0.06, 12), neckM, 0, 0.01, -0.006).rotation.x = -0.3;
  const head = new THREE.Group(); head.position.set(0, 0.044, -0.016); neck.add(head);
  add(head, new THREE.SphereGeometry(0.025, 14, 10), grey).scale.set(0.88, 0.96, 1.12);
  const beak = add(head, new THREE.ConeGeometry(0.0055, 0.024, 6), mat(0x2a2624, { roughness: 0.5 }), 0, -0.004, -0.036); beak.rotation.x = -Math.PI / 2 - 0.15;
  add(head, new THREE.SphereGeometry(0.0065, 8, 6), mat(0xe8e4dc), 0, 0.002, -0.026).scale.set(1.2, 0.7, 1);
  for (const s of [-1, 1]) { add(head, new THREE.SphereGeometry(0.0055, 8, 6), mat(0xd8641e, { roughness: 0.25 }), s * 0.019, 0.006, -0.01); add(head, new THREE.SphereGeometry(0.003, 6, 5), mat(0x080808), s * 0.0225, 0.0065, -0.012); }
  // legs
  for (const s of [-1, 1]) { add(g, new THREE.CylinderGeometry(0.0035, 0.004, 0.05, 6), mat(0xb4505c), s * 0.016, 0.026, 0.004); add(g, new THREE.SphereGeometry(0.012, 8, 4), mat(0xb4505c), s * 0.016, 0.003, -0.006).scale.set(0.7, 0.25, 1.4); }
  // open wings for flight: a broad inner wing, the fingered primaries darker
  const open = [];
  const wingShape = new THREE.Shape([[0, 0.02], [0.12, 0.03], [0.24, 0.0], [0.3, -0.03], [0.29, -0.06], [0.22, -0.075], [0.12, -0.085], [0.02, -0.06]].map(([x, y]) => new THREE.Vector2(x, y)));
  for (const s of [-1, 1]) {
    const w = new THREE.Group(); w.position.set(s * 0.03, 0.115, -0.02); g.add(w);
    const wg = new THREE.ShapeGeometry(wingShape); wg.rotateX(-Math.PI / 2); if (s < 0) wg.scale(-1, 1, 1);
    const m = add(w, wg, wingC); m.material = wingC.clone(); m.material.side = THREE.DoubleSide;
    w.userData.s = s; w.visible = false; open.push(w);
  }
  g.traverse((o) => { if (o.isMesh) o.castShadow = true; });
  return { g, body, neck, head, folded, open };
}
