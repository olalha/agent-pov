// Skyscraper: a corner desk on the 54th floor of a glass tower. Cool, cinematic glass-and-steel:
// a muted grade with teal shadows and warm practicals, anamorphic streaks on the city lights,
// the office reflected in the glass at night. The view carries the skin: the scene clock picks
// night (a carpet of lights, beacons), dawn (a sea of cloud below), day (clouds drifting below
// the floor) or evening (gold on the towers across).
// Set in set.js, the view in city.js, the grade in pipeline.js, textures in textures.js. JavaScript
// behind the typed SceneModule contract (index.d.ts).
import * as THREE from 'three';
import { buildSet, syncReflections, bakeStatic, DESK_Y, FZ, XR, YT } from './set.js';
import { City } from './city.js';
import { aimArm, restArm } from './figures.js';
import { SkyscraperPipeline } from './pipeline.js';
import { shadowOn } from '../../shadow-light.ts';
import { drawClockFace, drawLiftIndicator, redraw } from './textures.js';
import { playSfx } from '../sound.ts';
import { loadAtlases, envMap, warmEnvBake } from './env.js';
import { driverDone } from '../../gl-settle.ts';

const _c = new THREE.Color(), _v = new THREE.Vector3();
const smooth = (a, b, x) => { const k = Math.min(1, Math.max(0, (x - a) / (b - a))); return k * k * (3 - 2 * k); };
const ease = (x) => smooth(0, 1, x);

// ---------------------------------------------------------------- times of day
const TOD = {
  night: {
    city: { night: 1, sunVis: 0, moonVis: 1, sunDir: [-0.4, 0.3, -0.8], sunCol: '#000000', zen: '#060912', hor: '#181a24', glow: '#33251c', glowK: 7,
      amb: '#05070b', fog: '#16161e', fogLow: '#33221a', fogDen: 0.00017, cloud: 0.16, cloudTop: '#15171c', cloudShade: '#0a0b0e', cloudGlow: '#3b2412', litK: 0.75,
      skyCloud: 0.75, skyCloudCol: '#4a3830' },
    hemi: ['#56667c', '#121214', 0.5], sun: 0, sunCol: '#000000', fill: ['#8a6a50', 0.9],
    lamp: 1.1, down: 2.2, screen: 1.4, slots: { desk: 0.9, near: 0.35, far: 0.15, meeting: 0 }, lobby: 4,
    reflK: 1, glassRefl: '#0d1014', absorb: 0.06, below: 0.45,
    grade: { exposure: 1.18, contrast: 1.05, saturation: 0.86, lift: '#081016', gain: '#fff1e2', gammaW: [1, 1, 1.02],
      shadowTint: '#375566', highTint: '#ffcf9c', splitAmt: 0.26, bloom: 0.6, streak: 0.42, halation: 0.12, vignette: 0.55 },
  },
  dawn: {
    city: { night: 0.35, sunVis: 1, moonVis: 0.2, sunDir: [-0.78, 0.06, -0.62], sunCol: '#ffb08a', sunK: 2.2, zen: '#34466e', hor: '#c9a3a2', glow: '#f08a5e', glowK: 9,
      amb: '#5a5a6e', fog: '#b49aa6', fogLow: '#7e7896', fogDen: 0.00012, cloud: 0.78, cloudTop: '#ffd0bc', cloudShade: '#6c6484', cloudGlow: '#000000', litK: 0.5,
      skyCloud: 0.35, skyCloudCol: '#c89aa0' },
    hemi: ['#a9a6c0', '#2a2428', 0.75], sun: 2.6, sunCol: '#ffb69a', fill: ['#b0a6c8', 0.5],
    lamp: 0.8, down: 1.2, screen: 1.0, slots: { desk: 0.6, near: 0.3, far: 0, meeting: 0 }, lobby: 3,
    reflK: 0.3, glassRefl: '#3a3644', absorb: 0.07, below: 0.6,
    grade: { exposure: 0.92, contrast: 1.07, saturation: 0.88, lift: '#0e1220', gain: '#fff0ea', gammaW: [1, 1, 1],
      shadowTint: '#475676', highTint: '#ffd2c2', splitAmt: 0.22, bloom: 0.45, streak: 0.18, halation: 0.08, vignette: 0.48 },
  },
  day: {
    city: { night: 0, sunVis: 1, moonVis: 0, sunDir: [0.42, 0.72, -0.55], sunCol: '#fff4e6', sunK: 2.4, zen: '#3a64a0', hor: '#adc3da', glow: '#c4d2e0', glowK: 14,
      amb: '#8a96a6', fog: '#a6b9cc', fogLow: '#97a5b2', fogDen: 0.0001, cloud: 0.55, cloudTop: '#ffffff', cloudShade: '#8c97a8', cloudGlow: '#000000', litK: 0.3,
      skyCloud: 0.4, skyCloudCol: '#e6ebf0' },
    hemi: ['#cfdcec', '#40403e', 1.1], sun: 3.4, sunCol: '#fff3e2', fill: ['#c0d2e8', 0.9],
    lamp: 0, down: 2.0, screen: 0.6, slots: { desk: 1.2, near: 1.2, far: 1.2, meeting: 1.0 }, lobby: 3,
    reflK: 0.08, glassRefl: '#8a98a8', absorb: 0.09, below: 0.8,
    grade: { exposure: 0.95, contrast: 1.08, saturation: 0.9, lift: '#0a1016', gain: '#fffaf4', gammaW: [1, 1, 1],
      shadowTint: '#46596a', highTint: '#fff0e0', splitAmt: 0.16, bloom: 0.3, streak: 0.08, halation: 0.04, vignette: 0.4 },
  },
  evening: {
    city: { night: 0.65, sunVis: 1, moonVis: 0, sunDir: [0.82, 0.07, -0.56], sunCol: '#ff9852', sunK: 2.6, zen: '#1e2c52', hor: '#c88a6c', glow: '#e07438', glowK: 9,
      amb: '#6a5a5e', fog: '#a7826e', fogLow: '#5e4a50', fogDen: 0.00016, cloud: 0.26, cloudTop: '#ffb486', cloudShade: '#6a5062', cloudGlow: '#2a1408', litK: 0.95,
      skyCloud: 0.5, skyCloudCol: '#a46a64' },
    hemi: ['#9a8aa0', '#2a1e1c', 0.6], sun: 3.0, sunCol: '#ffa868', fill: ['#a08ab0', 0.35],
    lamp: 1.2, down: 1.6, screen: 1.0, slots: { desk: 0.9, near: 0.6, far: 0.3, meeting: 0.5 }, lobby: 3.5,
    reflK: 0.25, glassRefl: '#2c2630', absorb: 0.07, below: 0.6,
    grade: { exposure: 1.0, contrast: 1.04, saturation: 0.92, lift: '#140f14', gain: '#ffe6cc', gammaW: [1, 1, 1],
      shadowTint: '#3a4864', highTint: '#ffc690', splitAmt: 0.28, bloom: 0.55, streak: 0.3, halation: 0.1, vignette: 0.5 },
  },
};

function applyTod(R) {
  const p = TOD[R.state.tod] || TOD.night;
  R.p = p;
  R.city.setTod(p.city);
  R.hemi.color.set(p.hemi[0]); R.hemi.groundColor.set(p.hemi[1]); R.hemi.intensity = p.hemi[2];
  R.sun.intensity = p.sun; R.sun.color.set(p.sunCol);
  // a light that is off keeps its shadow (switching it off would change every lit program: a compile mid-frame) with
  // no effect and no map drawn (shadow-light.ts)
  shadowOn(R.sun, p.sun > 0); shadowOn(R.lamp, p.lamp > 0);
  _v.set(...p.city.sunDir).normalize();
  R.sun.position.copy(R.sun.target.position).addScaledVector(_v, 8);
  R.fill.color.set(p.fill[0]); R.fill.intensity = p.fill[1];
  R.fill.position.set(-0.4, p.city.night > 0.5 ? -1.4 : 1.2, -3);
  R.lampBase = p.lamp; R.downLight.intensity = p.down;
  R.slotLevels = { ...p.slots };
  R.lobbyLight.intensity = p.lobby;
  for (const m of R.glassMats) { m.uniforms.uRefl.value.set(p.glassRefl); m.uniforms.uAbsorb.value = p.absorb; }
  R.belowMat.color.setScalar(p.below);
  R.grade = { ...p.grade, version: (R.grade?.version || 0) + 1 };
  R.scene.userData.skyGrade = R.grade;
  // the baked environment map
  if (R.renderer && R.atlases) R.scene.environment = envMap(R.renderer, R.state.tod, R.atlases[R.state.tod] || R.atlases.night);
}

// ---------------------------------------------------------------- room state
function applyState(R, patch = {}) {
  Object.assign(R.state, patch);
  const s = R.state;
  R.cups.forEach((c, i) => { c.visible = i < s.cans; });
  R.balls.forEach((b, i) => { b.visible = i < s.butts; });
  // the orchid bows: the spike arcs over, the leaves sag, petals fall
  const d = Math.min(1, Math.max(0, s.droop || 0));
  R.stem.forEach((g, i) => { g.rotation.z = -(g.userData.base + d * (i < 3 ? 0.05 : 0.2 + i * 0.03)); });
  R.leaves.forEach((l) => { l.rotation.x = l.userData.rx + d * 0.35; });
  R.flowers.forEach((f, i) => { f.visible = !(d > 0.55 && i === 3) && !(d > 0.8 && i === 2); f.rotation.x = d * 0.9; });
  R.fallen.forEach((p, i) => { p.visible = d > 0.35 + i * 0.15; });
  // the steam needs a cup to come from
  R.steamOn = !!s.smoking && s.cans > 0;
}

// ---------------------------------------------------------------- gags
// ---- the window cleaner: soap on the glass, strokes that wipe it off where the blade passes
const WET = { x0: -0.75, w: 1.5, h: 2.85 };   // the front pane's rect in world x / y (uWetRect)
const wetXY = (R, x, y) => [(x - WET.x0) / WET.w * R.wetTex.image.width, (1 - y / WET.h) * R.wetTex.image.height];
function wetSoap(R, cx) {
  // a soapy patch where he's about to work: streaky, a few runs
  redraw(R.wetTex, (g, w, h) => {
    g.clearRect(0, 0, w, h);
    const [x0, y0] = wetXY(R, cx - 0.36, 1.78), [x1, y1] = wetXY(R, cx + 0.34, 0.95);
    // the applicator's sweeps: overlapping translucent arcs, thicker where they cross, a few runs
    g.lineCap = 'round';
    const cx2 = (x0 + x1) / 2, cy2 = (y0 + y1) / 2, rx = (x1 - x0) / 2, ry = (y1 - y0) / 2;
    for (let i = 0; i < 7; i++) {
      g.strokeStyle = `rgba(255,255,255,${0.16 + (i % 3) * 0.05})`; g.lineWidth = 16 + (i % 4) * 6;
      g.beginPath(); g.ellipse(cx2 + (i - 3) * rx * 0.08, cy2 + (i % 2 ? -1 : 1) * ry * 0.25, rx * (0.55 + 0.06 * i), ry * (0.3 + 0.08 * (i % 4)), (i - 3) * 0.08, Math.PI * (0.9 + i * 0.03), Math.PI * (2.15 - i * 0.02)); g.stroke();
    }
    g.fillStyle = 'rgba(255,255,255,0.25)';
    for (let i = 0; i < 9; i++) { const x = x0 + (x1 - x0) * (0.12 + i * 0.09); g.fillRect(x, y1 - 4, 2, 10 + (i % 3) * 8); }
  });
}
function wetWipe(R, xa, xb, y) {
  // the blade (0.3 m, vertical) clears a band between its last and current x
  const g = R.wetTex.image.getContext('2d');
  const [ax, ay] = wetXY(R, Math.min(xa, xb) - 0.01, y + 0.15), [bx, by] = wetXY(R, Math.max(xa, xb) + 0.01, y - 0.15);
  g.save(); g.globalCompositeOperation = 'destination-out'; g.fillStyle = 'rgba(0,0,0,0.92)'; g.fillRect(ax, ay, bx - ax, by - ay); g.restore();
  R.wetTex.needsUpdate = true;
}

const _p = new THREE.Vector3(), _q2 = new THREE.Vector3(), _s2 = new THREE.Vector3(), _up = new THREE.Vector3(0, 1, 0);
const POLE_R = new THREE.Vector3(-0.7, -1, -0.15), POLE_L = new THREE.Vector3(0.7, -1, -0.15);
// place the squeegee: blade at B (on the glass), pole back toward the hand
function placeSqueegee(R, B, grip) {
  const S = R.squeegee;
  S.blade.position.copy(B); S.blade.rotation.set(0, 0, Math.PI / 2);
  S.pole.position.copy(B);
  _q2.copy(grip).sub(B); const L = _q2.length();
  S.pole.scale.set(1, L, 1); S.pole.quaternion.setFromUnitVectors(_up, _q2.normalize());
}

function updateCradle(R, t, stage) {
  const c = R.cradleGag, C = R.cradle, cl = R.cleaner, S = R.squeegee;
  if (!c) { C.visible = false; S.g.visible = false; R.cradleLight.intensity = 0; R.frontGlass.uniforms.uWetOn.value = 0; return; }
  const k = t - c.t0;
  // knock: it slides in from the left; idle: it comes down from the roof. Then the routine.
  const arrive = c.knock ? 1.2 : 1.8, end = arrive + 9.5;
  let x = -0.1, y = 0.3;
  if (k < arrive) { const u = ease(k / arrive); if (c.knock) x = -3.4 + 3.3 * u; else y = 3.4 - 3.1 * u; }
  else if (k > end - 2.6) { const u = ease((k - (end - 2.6)) / 2.6); y = 0.3 - 2.9 * u; }
  const sway = Math.sin(k * 1.7) * 0.01 * Math.exp(-Math.max(0, k - arrive) * 0.5);
  C.position.set(x + sway, y, FZ - 0.32);
  C.rotation.z = sway * 0.5;
  C.visible = S.g.visible = k < end;
  const night = R.p.city.night > 0.3;
  // the cradle's lamp is behind him: he reads as a silhouette against the city, rim-lit
  R.cradleLight.intensity = night && C.visible ? 1.6 : 0;
  R.cradleLight.position.set(C.position.x + 0.5, C.position.y + 1.25, FZ - 1.25);
  R.workLamp.material.color.setScalar(night ? 6 : 0.5);
  const a = k - arrive, cx = C.position.x - 0.15;
  const tapAt = c.knock ? 0.0 : 3.9, waveAt = tapAt + 1.0, wipeAt = c.knock ? 2.4 : 0.3, WIPE = 3.3;
  restArm(cl, 0); restArm(cl, 1);
  cl.head.rotation.set(0.18, 0, 0); cl.torso.rotation.set(0.06, 0, 0);
  // squeegee: three rows of side-to-side strokes, top to bottom
  let wiping = false;
  if (a > wipeAt && a < wipeAt + WIPE) {
    if (!c.soaped) { c.soaped = true; wetSoap(R, cx); }
    const u = (a - wipeAt) / WIPE * 3, row = Math.min(2, Math.floor(u)), f = smooth(0.08, 0.92, u - row);
    const xa = cx - 0.3, xb = cx + 0.28, bx = row % 2 ? xb + (xa - xb) * f : xa + (xb - xa) * f;
    const by = 1.62 - row * 0.27 - f * 0.03;
    _p.set(bx, by, FZ - 0.032);
    cl.arms[0].sh.getWorldPosition(_s2);
    const grip = _q2.copy(_s2).sub(_p).normalize().multiplyScalar(0.5).add(_p).clone();
    placeSqueegee(R, _p, grip);
    aimArm(cl, 0, grip, POLE_R);
    cl.torso.rotation.z = (bx - cx) * 0.25;
    cl.head.rotation.y = -(bx - cx) * 0.6;
    wetWipe(R, c.lastBx ?? bx, bx, by); c.lastBx = bx;
    if (!c.squeak && a > wipeAt + 0.3) { c.squeak = true; playSfx(stage, 'squeegee', 0.55); }
    R.frontGlass.uniforms.uWetOn.value = 1; wiping = true;
  } else if (c.soaped && a >= wipeAt + WIPE) R.frontGlass.uniforms.uWetOn.value = a < wipeAt + WIPE + 1.5 ? 1 : 0;
  if (!wiping) {
    // the squeegee hangs from his hand, blade down
    cl.g.updateMatrixWorld(true);
    cl.arms[0].hand.getWorldPosition(_s2);
    placeSqueegee(R, _p.copy(_s2).add(_q2.set(0.04, -0.5, 0.06)), _s2.clone());
  }
  // knuckles on the glass, twice
  if (a > tapAt && a < tapAt + 0.85) {
    const u = a - tapAt, tap = 0.06 * Math.abs(Math.sin(Math.min(u, 0.6) * Math.PI / 0.3 + Math.PI / 2));   // contact at 0.15 s and 0.45 s
    aimArm(cl, 1, _p.set(cx + 0.12, 1.5, FZ - 0.095 - tap), POLE_L);
    cl.head.rotation.x = 0.05;
    if (!c.tapped && !c.knock) { c.tapped = true; playSfx(stage, 'glass_tap', 1.0); }
  }
  // a wave
  if (a > waveAt && a < waveAt + 1.1) {
    cl.arms[1].sh.getWorldPosition(_s2);
    aimArm(cl, 1, _p.set(_s2.x + 0.22 + Math.sin((a - waveAt) * 13) * 0.08, _s2.y + 0.4, _s2.z + 0.08), POLE_L);
    cl.head.rotation.set(0.05, 0, 0.1);
  }
  if (k >= end) R.cradleGag = null;
}

function updatePigeon(R, t, stage) {
  const g = R.pigGag, P = R.pigeon, pg = R.pig;
  if (!g) { P.visible = false; return; }
  const k = t - g.t0, perch = new THREE.Vector3(-0.28, 0.62, FZ - 0.14);
  P.visible = k < 11;
  let flap = 0;
  pg.neck.position.set(0, 0.118, -0.05); pg.neck.rotation.set(0, 0, 0); pg.head.rotation.set(0, 0, 0);
  if (k < 1.1) {
    const u = ease(k / 1.1);
    P.position.set(perch.x - 1.4 * (1 - u), perch.y + 0.9 * (1 - u) * (1 - u), perch.z - 0.6 * (1 - u));
    P.rotation.set(-0.3 * (1 - u), Math.PI / 2 + 0.6 * (1 - u), 0);
    flap = 1 - smooth(0.75, 1, u) * 0.6;
  } else if (k < 9.4) {
    P.position.copy(perch);
    const a = k - 1.1;
    const step = Math.min(1, a / 2.2);
    P.position.x = perch.x - step * 0.16;
    P.rotation.set(0, a < 2.4 ? Math.PI / 2 : Math.PI / 2 + Math.min(1, (a - 2.4) * 2) * Math.PI / 2, 0);
    // the walk: the head bobs, held still while the foot moves
    if (a < 2.2) pg.neck.position.z = -0.05 - Math.max(0, Math.sin(a * Math.PI * 2.6)) * 0.022;
    // it looks in at the dev, head cocked
    if (a > 3.5 && a < 6.5) { pg.head.rotation.z = Math.sin((a - 3.5) * 1.3) * 0.4; pg.head.rotation.y = Math.sin((a - 3.5) * 0.9) * 0.3; }
    // a peck at the glass
    if (a > 5.2 && a < 5.6) { pg.neck.rotation.x = -0.55; if (!g.peck) { g.peck = true; playSfx(stage, 'glass_tap', 0.18); } }
    flap = k < 1.4 ? 0.4 * (1 - (k - 1.1) / 0.3) : 0;
  } else {
    const u = (k - 9.4) / 1.6;
    P.position.set(perch.x - 0.16 - u * 1.8, perch.y + u * 0.7 + u * u * 0.8, perch.z - u * 1.2);
    P.rotation.set(-0.3, Math.PI * 0.3, 0);
    flap = 1;
    if (!g.off) { g.off = true; playSfx(stage, 'pigeon_flutter', 0.5); }
  }
  const flying = flap > 0.05;
  pg.folded.forEach((w) => { w.visible = !flying; });
  pg.open.forEach((w) => { w.visible = flying; w.rotation.z = w.userData.s * (0.2 + Math.sin(t * 36) * 0.85 * flap); });
  if (k >= 11) R.pigGag = null;
}

const _ear = new THREE.Vector3(), _hand = new THREE.Vector3();
const POLE_PHONE = new THREE.Vector3(0.35, -1, 0.7), POLE_TALK = new THREE.Vector3(-0.8, -0.8, 0.2);
function updateExec(R, t, stage) {
  const g = R.execGag, E = R.exec;
  if (!g) { E.g.visible = false; return 0; }
  const k = t - g.t0, D = 24;
  E.g.visible = k < D;
  // pacing the far side of the table, a silhouette against the lit lobby glass, then out
  const lane = 4.06;
  const path = [[0, lane, 2.75], [3.0, lane, 0.55], [4.0, lane, 0.55], [7.0, lane, 2.6], [7.8, lane, 2.6], [10.6, lane, 0.5], [11.6, lane, 0.5], [14.6, lane, 2.55], [15.6, lane, 2.55], [18.2, lane, 1.0], [19.4, lane, 1.0], [22.4, 3.0, 2.95], [24, 2.4, 3.05]];
  let i = 0; while (i < path.length - 2 && k > path[i + 1][0]) i++;
  const [t0, x0, z0] = path[i], [t1, x1, z1] = path[i + 1];   // [t, x, z]
  const u = Math.min(1, Math.max(0, (k - t0) / (t1 - t0)));
  const moving = Math.hypot(x1 - x0, z1 - z0) > 0.05;
  E.g.position.set(x0 + (x1 - x0) * u, 0, z0 + (z1 - z0) * u);
  // standing still he faces the room (toward us), turning on the spot to walk back
  const heading = moving ? Math.atan2(x1 - x0, z1 - z0) : -Math.PI / 2;
  let dh = heading - E.g.rotation.y; dh = ((dh + Math.PI) % (2 * Math.PI) + 2 * Math.PI) % (2 * Math.PI) - Math.PI;
  E.g.rotation.y += dh * 0.12;
  // a walk: legs swing, the knee folds on the back swing, the body rises on the passing step
  const ph = k * 6.2, w = moving ? Math.sin(ph) : 0;
  E.legs.forEach((L, j) => { const sgn = j ? -1 : 1; L.hip.rotation.x = sgn * w * 0.38; L.knee.rotation.x = moving ? 0.45 * Math.max(0, Math.sin(ph * sgn + 1.2)) : 0; });
  E.hips.position.y = 0.95 + (moving ? Math.abs(Math.cos(ph)) * 0.018 - 0.01 : 0);
  E.torso.rotation.set(moving ? 0.04 : 0, moving ? -w * 0.06 : 0, 0);
  E.head.rotation.set(0.05, Math.sin(k * 0.9) * 0.25, 0);
  // the phone at his ear (left hand); the right hand chops the air when he stops to make a point
  E.g.updateMatrixWorld(true);
  // the wrist sits below the jaw so the phone (in the hand) is at the ear; elbow down and forward
  aimArm(E, 1, E.head.localToWorld(_ear.set(0.085, -0.115, 0.045)), POLE_PHONE);
  if (moving) restArm(E, 0, -w * 0.3);
  else aimArm(E, 0, E.torso.localToWorld(_hand.set(-0.06 + Math.sin(k * 5) * 0.05, 0.26 + Math.sin(k * 7.3) * 0.07, 0.3)), POLE_TALK);
  if (!g.talk && k > 2) { g.talk = true; playSfx(stage, 'muffled_voice', 0.5); }
  if (!g.talk2 && k > 11) { g.talk2 = true; playSfx(stage, 'muffled_voice', 0.45); }
  if (k >= D + 8) R.execGag = null;
  // the meeting room's lights: on as he walks in, off a while after he leaves (motion sensor)
  return k < D + 6 ? smooth(0.2, 1.0, k) : 0;
}

function updateLifts(R, t, steady) {
  R.lifts.forEach((L, i) => {
    const k = t - L.t;
    const open = k < 0 ? 0 : k < 0.7 ? 0 : k < 1.9 ? ease((k - 0.7) / 1.2) : k < 5.2 ? 1 : k < 6.4 ? 1 - ease((k - 5.2) / 1.2) : 0;
    L.dl.position.x = -0.25 - open * 0.48; L.dr.position.x = 0.25 + open * 0.48;
    L.car.material.color.setScalar(0.2 + open * 1.15);
    L.cw.emissive.setRGB(1, 0.94, 0.84).multiplyScalar(open * 0.22);
    const arrow = k >= -0.1 && k < 6.4 && (steady || Math.floor(k * 2) % 2 === 0);
    const key = `${arrow}`;
    if (key !== L.shown) { L.shown = key; redraw(L.it, (g, w, h) => drawLiftIndicator(g, w, h, 54, arrow)); }
  });
}

function updateBlinds(R, t, dt, steady) {
  const g = R.blindGag;
  // the plan: [time, [left, middle, right] drop in metres]; the motors don't agree with each other
  const plan = [[0, [0, 0, 0]], [2.6, [0, 1.1, 0]], [3.4, [0, 1.1, 0]], [4.6, [1.5, 0.9, 0]], [5.2, [1.5, 0.9, 0.5]], [5.6, [1.5, 1.4, 0.5]],
    [6.6, [0.6, 1.4, 1.8]], [7.4, [0.6, 0.3, 1.8]], [8.0, [2.1, 0.3, 1.8]], [8.6, [2.1, 0.3, 1.8]], [11.5, [0, 0, 0]]];
  let target = [0, 0, 0];
  if (g) {
    const k = t - g.t0;
    let i = 0; while (i < plan.length - 1 && k > plan[i + 1][0]) i++;
    target = plan[i][1];
    if (k > 12) R.blindGag = null;
    R.blindLed.material.color.set(steady || Math.floor(k * 3) % 2 ? '#46ff8a' : '#0a3a1a').multiplyScalar(2);
  } else R.blindLed.material.color.set('#46ff8a').multiplyScalar(1.2);
  R.blinds.forEach((b, i) => {
    const d = target[i] - b.drop, v = 0.55;   // motor speed m/s
    b.drop += Math.sign(d) * Math.min(Math.abs(d), v * dt);
    b.m.scale.y = Math.max(0.001, b.drop);
    b.rail.position.y = YT - 0.18 - b.drop;
    b.m.visible = b.rail.visible = b.drop > 0.002;
  });
}

function updateSteam(R, t, dt) {
  const src = R.cups.slice(0, R.state.cans).filter(c => c.visible && c.userData.cup).pop();
  for (const p of R.steam) {
    p.age += dt; if (p.age > p.life) p.age -= p.life;
    const k = p.age / p.life;
    if (src && R.steamOn) {
      p.s.position.set(src.position.x + Math.sin(t * 0.8 + p.life * 3 + k * 4) * 0.012 * (1 + k * 3), DESK_Y + 0.05 + k * 0.22, src.position.z + Math.cos(t * 0.6 + p.life) * 0.01 * k);
      p.s.scale.setScalar(0.025 + k * 0.08);
      p.s.material.opacity = Math.sin(Math.PI * k) * 0.22;
    } else p.s.material.opacity = Math.max(0, p.s.material.opacity - dt);
  }
}

// ---------------------------------------------------------------- shots
const SHOTS = {
  locked:  { pos: [0, 1.02, 0.2], look: [0, 0.862, -0.262], hfov: [50, 37], lookP: [0, 0.885, -0.262] },
  // leaned back: the desk, the corner of glass and the city at a glance
  back:    { pos: [0.16, 1.32, 0.92], look: [-0.34, 0.98, -0.8], hfov: [72, 60], posP: [0.14, 1.36, 1.0], lookP: [-0.34, 1.05, -0.78] },
  window:  { pos: [-0.08, 1.24, 0.55], look: [-2.0, 1.08, -0.5], hfov: [58, 58] },
  door:    { pos: [0.18, 1.26, 0.66], look: [3.2, 1.4, 1.25], hfov: [54, 58] },
  desk:    { pos: [0.02, 1.16, 0.42], look: [0.2, 0.78, -0.32], hfov: [58, 54] },
  clock:   { pos: [0.1, 1.24, 0.6], look: [XR, 2.26, -0.24], hfov: [44, 52] },
  shelf:   { pos: [0.12, 1.2, 0.55], look: [1.3, 0.85, -0.3], hfov: [50, 56] },
  poster:  { pos: [0.1, 1.22, 0.6], look: [XR, 1.5, -0.24], hfov: [40, 48] },
  ceiling: { pos: [0, 1.1, 0.75], look: [0.1, 2.85, 0.1], hfov: [74, 84] },
  // the set's own sights
  // the cradle and the pane he works on, from leaned back: he stays a mid-distance silhouette
  glass:   { pos: [0.08, 1.3, 0.88], look: [-0.22, 1.3, -0.9], hfov: [72, 74] },
  ledge:   { pos: [-0.04, 1.22, 0.45], look: [-0.38, 0.82, -0.95], hfov: [42, 46] },
  lift:    { pos: [0.18, 1.22, 0.68], look: [6.0, 1.25, 1.4], hfov: [34, 42] },
  blinds:  { pos: [0.0, 1.18, 0.62], look: [-0.25, 1.75, -0.78], hfov: [66, 70] },
  telescope: { pos: [-0.08, 1.2, 0.55], look: [-1.0, 1.0, -0.42], hfov: [50, 54] },
  _alias: {
    city: 'window', view: 'window', helicopter: 'window', sky: 'window', tower: 'window', cloud: 'window',
    cleaner: 'glass', cradle: 'glass', squeegee: 'glass', pigeon: 'ledge',
    meeting: 'door', exec: 'door', corridor: 'door', elevator: 'lift',
    orchid: 'desk', plant: 'desk', espresso: 'desk', cup: 'desk', bottle: 'desk', water: 'desk', printout: 'desk',
    innovation: 'poster', print: 'poster', clocks: 'clock', deadline: 'clock', machine: 'shelf', credenza: 'shelf',
  },
};

export default {
  name: 'High-rise office',
  // the pipeline renders into its own multisampled target; canvas MSAA would be wasted
  antialias: false,
  shadowType: THREE.PCFShadowMap, // soft-edged shadows in this room only (the stage sets it while this room is drawn)
  shots: SHOTS,
  laptopTheme: { bg0: '#0b1217', bg1: '#24363f', hill: '#16262e' },
  // async: the set yields between its parts, so a cold build never blocks the page for long
  async build(scene, { screenTexture, renderer, portrait, quality, yield: y }) {
    const R = await buildSet(scene, screenTexture, { renderer, portrait }, y);
    await y();
    // merge everything static into a few dozen draw calls; what moves or toggles stays separate
    R.baked = bakeStatic(R.room, [...R.cups, ...R.balls, ...R.fallen, R.orchid, R.exec.g, R.cradle, R.pigeon, R.squeegee.g, R.screen, R.spill,
      ...R.blinds.flatMap(b => [b.m, b.rail]), ...R.lifts.map(l => l.g), R.lampBulb, R.machineLed, R.blindLed, R.wash, R.washBulb]);
    await y();
    R.scene = scene; R.renderer = renderer; R.low = quality === 'low';
    R.city = new City({ quality });
    R.atlases = await loadAtlases();
    if (renderer) await warmEnvBake(renderer, () => driverDone(renderer)); // its bake's program ready before the first bake below
    scene.userData.skyOutside = R.city.scene;
    R.steady = true; R.slotK = {};
    applyTod(R); applyState(R);
    return R;
  },
  createPipeline(renderer) {
    const pipe = new SkyscraperPipeline(renderer);
    const render = pipe.render.bind(pipe);
    pipe.render = (scene, camera, tex, t, blink) => {
      const g = scene.userData.skyGrade;
      if (g && g.version !== pipe._gv) { pipe._gv = g.version; pipe.grade(g); }
      pipe.steady = !!scene.userData.skySteady;
      render(scene, camera, tex, t, blink);
    };
    return pipe;
  },
  update(R, t, dt, { clock, glow, workload = 0, camera }) {
    R.t = t;
    const p = R.p, steady = R.steady;
    R.city.setPixelRatio(R.renderer?.getPixelRatio?.() || 1);
    // now and then a helicopter crosses on its own (seeded by the scene time, so stills repeat)
    // (first at 140 s, then every 240 s; a seek back before the last pass starts the count again)
    if (R.heliT == null || t < R.heliT - 240) R.heliT = 140;
    if (t > R.heliT) { R.city.heliPass(t); R.heliT = t + 240; }
    R.city.update(t, dt);
    // the screen is the key light
    R.screenLight.color.lerp(_c.set(glow || '#9fc4ff'), 0.15);
    R.screenLight.intensity = p.screen * (0.8 + workload * 0.3);
    R.spill.material.color.copy(R.screenLight.color).multiplyScalar(0.12 * p.screen);
    // the desk lamp at its time-of-day level
    R.lamp.intensity = R.lampBase;
    R.lampBulb.material.color.set('#ffd9a0').multiplyScalar(R.lampBase > 0 ? 2.4 : 0.15);
    // gags
    updateCradle(R, t, R.stage);
    updatePigeon(R, t, R.stage);
    const meet = updateExec(R, t, R.stage);
    updateLifts(R, t, steady);
    updateBlinds(R, t, dt, steady);
    updateSteam(R, t, dt);
    // ceiling slots: this zone per time of day; the meeting room follows its motion sensor
    for (const s of R.slots) {
      let lv = R.slotLevels[s.userData.zone] || 0;
      if (s.userData.zone === 'meeting') lv = Math.max(lv, meet * 1.1);
      s.material.color.setScalar(lv * 2.2 + 0.04);
    }
    R.meetLight.intensity = Math.max(R.slotLevels.meeting || 0, meet) * 6;
    R.machineLed.material.color.set('#5ad1ff').multiplyScalar(R.steamOn ? 3 : 1.4);
    // the picture light: on after hours, off by day
    { const k = p.city.night; R.wash.material.color.setRGB(0.24, 0.19, 0.135).multiplyScalar(k); R.washBulb.material.color.set('#ffd9a0').multiplyScalar(0.2 + 2 * k); }
    // the world clocks, once a minute
    if (clock) {
      const key = clock.getHours() * 60 + clock.getMinutes();
      for (const c of R.clocks) {
        if (c.shown === key) continue;
        c.shown = key;
        const d = new Date(clock.getTime() + c.off * 3600e3);
        redraw(c.tex, (g, w, h) => drawClockFace(g, w, h, d, c.label));
      }
    }
    syncReflections(R, p.reflK);
    R.scene.userData.skySteady = steady;
  },
  // blinking off: the aircraft beacons and the plane hold steady, the lift arrow and the blinds'
  // LED stay lit, the grain stops moving (the clouds, traffic, steam and the gags still move)
  setMotion(R, { blinking }, ctx) {
    R.steady = !blinking; R.city.setSteady(R.steady);
    if (ctx?.stage) R.stage = ctx.stage;
  },
  // low: smaller sun/lamp shadow maps (the pipeline drops MSAA, a bloom level, a streak pass and
  // the colour fringe); the baked environment map is the same at both levels
  setQuality(R, level, ctx) {
    R.low = level === 'low'; R.city.setQuality(level);
    R.sun.shadow.mapSize.setScalar(R.low ? 1024 : (ctx?.portrait ? 1024 : 2048));
    R.lamp.shadow.mapSize.setScalar(R.low ? 512 : 1024);
    R.sun.shadow.map?.dispose(); R.sun.shadow.map = null;
    R.lamp.shadow.map?.dispose(); R.lamp.shadow.map = null;
    if (ctx?.stage) R.stage = ctx.stage;
  },
  setState: applyState,
  getState: (R) => { const { cans, butts, droop, smoking } = R.state; return { cans, butts, droop, smoking }; },
  setTimeOfDay(R, scene, tod) { R.state.tod = TOD[tod] ? tod : 'night'; applyTod(R); },
  events: {
    // someone at the "door": the window cleaner's cradle slides in and he knocks on the glass
    knock(R, stage) {
      R.stage = stage || R.stage;
      R.cradleGag = { t0: R.t, knock: true };
      playSfx(stage, 'glass_tap', 1.0, 1.33);
      stage?.rig?.set('glass', { speed: 2.4 });
    },
    // the same cradle, coming down from the roof (an idle gag)
    cleaner(R, stage) { R.stage = stage || R.stage; if (!R.cradleGag) R.cradleGag = { t0: R.t, knock: false }; },
    bossMessage(R) { /* the screen carries it; the room stays cool */ },
    failure(R) { /* the red glow on the desk is the screen light's job */ },
    success(R) { },
    pigeon(R, stage) { R.stage = stage || R.stage; R.pigGag = { t0: R.t }; },
    exec(R, stage) { R.stage = stage || R.stage; R.execGag = { t0: R.t }; },
    lift(R) { const L = R.lifts[R.liftIdx = ((R.liftIdx ?? -1) + 1) % R.lifts.length]; L.t = R.t; },
    blinds(R, stage) { R.stage = stage || R.stage; R.blindGag = { t0: R.t }; playSfx(stage, 'blinds_motor', 0.6, 2.4); playSfx(stage, 'blinds_motor', 0.5, 5.4); playSfx(stage, 'blinds_motor', 0.6, 7.8); },
    helicopter(R) { R.city.heliPass(R.t - 4); },
  },
  // the knock is the cleaner's knuckles, played by the gag on cue; cans are espresso cups,
  // a crushed can is a crumpled printout, the lighter is the machine's steam wand
  sfxMap: { knock: null, can_open: 'mug_down', can_crush: null, lighter: 'espresso_hiss', exhale: null },
  // an office on the 54th floor: the food comes up in the lift
  place: 'office',
  arrival: { name: 'delivery', shot: 'lift', sfx: 'lift_ding' },
  idle: [
    // people walking in: at most once in ten minutes each, and only a while into a wait
    { name: 'cleaner', says: 'the window cleaner outside', shot: 'glass', sfx: null, weight: 2, every: 600, after: 180 },
    { name: 'pigeon', says: 'a pigeon on the window ledge', shot: 'ledge', sfx: 'pigeon_flutter', weight: 2, work: true },
    { name: 'exec', says: 'an executive walks past', shot: 'door', sfx: null, weight: 1.5, every: 600, after: 240 },
    { name: 'lift', says: 'the lift dings', shot: 'lift', sfx: 'lift_ding', weight: 1, work: true },
    { name: 'blinds', says: 'the motor blinds move', shot: 'blinds', sfx: null, weight: 1 },
    { name: 'helicopter', says: 'a helicopter passes the window', shot: 'window', sfx: 'helicopter_pass', weight: 1, work: true },
  ],
  // what the dev's eyes wander to in a long wait (words resolved to the rig's shots)
  lookAt: ['pigeon', 'orchid', 'innovation', 'clocks', 'window', 'desk'],
  ambience: { amb_highrise: 0.9, amb_city_far: 0.5, amb_fan: 0.2 },
};

export { DESK_Y };
