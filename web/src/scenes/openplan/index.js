// Open plan: a modern open-plan office on a Friday afternoon, drawn like the company's own
// careers page (flat vector illustration with grain shading). Set in set.js, the art style in
// pipeline.js, the canvas textures in tex.js. JavaScript behind the typed SceneModule contract
// (index.d.ts).
import * as THREE from 'three';
import { buildSet, DESK_Y, LIFT, X_RIGHT, poseArms } from './set.js';
import { FlatPipeline } from './pipeline.js';
import * as T from './tex.js';
import { playSfx } from '../sound.ts';
import { shadowOn } from '../../shadow-light.ts';

const _c = new THREE.Color(), _c2 = new THREE.Color(), _v = new THREE.Vector3();
const smooth = (x) => { x = Math.max(0, Math.min(1, x)); return x * x * (3 - 2 * x); };
const lerp = (a, b, k) => a + (b - a) * k;

// light per time of day (the stage calls setTimeOfDay from the scene clock)
const TOD = {
  day: {
    sun: ['#ffe4bc', 3.3], sunDir: [-8, 5.0, -5.0], hemi: ['#a9c0ff', '#ffdcb8', 1.8], fog: ['#f1ebe2', 9, 34], bg: '#f3ece0', bounce: 1.6,
    strips: 1.0, nightStrips: 1.0, pendants: 1.0, fill: 0.0, neon: 1.0, neonLight: 0.6, sky: 'day', skyBright: 1.05, people: ['p1', 'p2', 'p3', 'p4'], screen: 0.9,
    grade: { exposure: 1.0, lift: '#2a2648', gain: '#fff6ea', gradTop: '#fbfbff', gradBot: '#fff6ea', vignette: 0.14, bloom: 0.32, saturation: 1.14, lineInk: '#2f2b5c' },
  },
  evening: {
    sun: ['#ff9a5c', 2.5], sunDir: [-9, 2.3, -3.6], hemi: ['#c9a6d8', '#6a4a50', 0.8], bounce: 1.0, fog: ['#e3bcb4', 7, 28], bg: '#e8c0b0',
    strips: 1.0, nightStrips: 1.0, pendants: 1.0, fill: 0.9, neon: 1.4, neonLight: 1.1, sky: 'evening', skyBright: 1.2, people: ['p1', 'p2'], screen: 1.2,
    grade: { exposure: 1.0, lift: '#2e2048', gain: '#ffe6cc', gradTop: '#f4e8ff', gradBot: '#ffe8d4', vignette: 0.22, bloom: 0.5, saturation: 1.06, lineInk: '#352a5e' },
  },
  dawn: {
    sun: ['#ffc6a8', 1.2], sunDir: [-7, 1.6, -7.5], hemi: ['#b8b8e0', '#8a7a80', 0.7], bounce: 0.4, fog: ['#d6cbe0', 6, 26], bg: '#d9cde0',
    strips: 0.0, nightStrips: 0.8, pendants: 0.0, fill: 0.5, neon: 1.4, neonLight: 1.1, sky: 'dawn', skyBright: 1.1, people: [], screen: 1.3,
    grade: { exposure: 1.02, lift: '#2a2650', gain: '#fff0e4', gradTop: '#efeaff', gradBot: '#ffece4', vignette: 0.24, bloom: 0.45, saturation: 1.0, lineInk: '#2f2b5c' },
  },
  // the office at 2 am: the floor dark, the cleaning lights over the centre aisle, MOVE FAST still on
  night: {
    sun: ['#8090c0', 0.0], sunDir: [-8, 5, -5], hemi: ['#3a4478', '#1c1828', 0.32], fog: ['#141a36', 5, 22], bg: '#141a36',
    strips: 0.0, nightStrips: 0.55, pendants: 0.0, fill: 1.4, neon: 1.9, neonLight: 2.2, sky: 'night', skyBright: 1.0, people: [], screen: 2.0,
    grade: { exposure: 1.05, lift: '#0e1230', gain: '#e8ecff', gradTop: '#dfe6ff', gradBot: '#efe8ff', vignette: 0.42, bloom: 0.75, saturation: 1.05, lineInk: '#0c0e26' },
  },
};

function applyLights(R) {
  const p = TOD[R.state.tod] || TOD.day, d = R.state.droop || 0;
  // droop: the afternoon light drains out of the room (dimmer, warmer); at night the cleaning lights sag
  R.sun.color.set(p.sun[0]).lerp(_c.set('#ff9a50'), d * 0.55);
  R.sun.intensity = p.sun[1] * (1 - 0.5 * d);
  shadowOn(R.sun, p.sun[1] > 0.05); // kept, with no effect and no map drawn when the sun is down (shadow-light.ts)
  R.sun.position.set(...p.sunDir).multiplyScalar(1.2).add(R.sun.target.position);
  R.hemi.color.set(p.hemi[0]); R.hemi.groundColor.set(p.hemi[1]); R.hemi.intensity = p.hemi[2] * (1 - 0.25 * d);
  R.fill.intensity = p.fill * (1 - 0.4 * d);
  R.bounce.intensity = (p.bounce || 0) * (1 - 0.5 * d); R.bounce.color.copy(R.sun.color).lerp(_c.set('#ffffff'), 0.3); R.fill.color.set(R.state.tod === 'night' ? '#cfe0ff' : '#ffe8cc');
  R.strips.forEach((s) => { const k = s.userData.night ? p.nightStrips : p.strips; s.material.color.set(k > 0 ? '#fffaf0' : '#8a8a96').multiplyScalar(k > 0 ? 0.8 + 0.6 * k : 1); });
  R.pendants.forEach((b) => b.material.color.set(p.pendants ? '#fff1d4' : '#6e6a78').multiplyScalar(p.pendants ? 1.4 : 1));
  R.neonBase = p.neon; R.neonLightBase = p.neonLight;
  R.exitMat.color.setScalar(R.state.tod === 'night' ? 1.6 : 1.0);
  R.scene.fog.color.set(p.fog[0]); R.scene.fog.near = p.fog[1]; R.scene.fog.far = p.fog[2];
  R.scene.background.set(p.bg);
  R.skyMat.color.setScalar(p.skyBright * (1 - 0.2 * d));
  if (R.skyDrawn !== p.sky) { R.skyDrawn = p.sky; T.redraw(R.skyTex, (g, w, h) => T.drawSky(g, w, h, p.sky)); }
  R.screenBase = p.screen;
  // who's in: nobody at night, the beanbag person stays late
  for (const k of ['p1', 'p2', 'p3', 'p4']) R[k].visible = p.people.includes(k);
  R.grade = { ...p.grade, exposure: p.grade.exposure * (1 - 0.1 * d), version: (R.grade?.version || 0) + 1 };
}

function applyState(R, patch = {}) {
  Object.assign(R.state, patch);
  const s = R.state;
  R.cans.forEach((c, i) => { c.visible = i < s.cans; });
  R.butts.forEach((b, i) => { b.visible = i < s.butts; });
  // the pothos wilts: every leaf hangs lower, the tips most
  R.leaves.forEach((l, i) => { l.rotation.z = l.userData.base - s.droop * (0.5 + (i % 4) * 0.25); });
  if (R.plantDroop !== s.droop) { R.plantDroop = s.droop; R.bakePlant(); }
  R.steam.forEach((p) => { p.m.visible = !!s.smoking; });
  applyLights(R);
}

// ---------------------------------------------------------------- gags
const people = (R) => R.p1.visible;   // daytime: the office is in

function bubble(R, tex, pos, k = 1) {
  const b = R.bubble;
  if (!tex || k <= 0.01) { b.visible = false; return; }
  if (b.material.map !== tex) { b.material.map = tex; b.material.needsUpdate = true; }
  b.visible = true; b.position.copy(pos);
  // farther bubbles grow, so every one reads at phone size
  const dist = R.cam ? R.cam.position.distanceTo(pos) : 1.7;
  b.scale.setScalar((0.6 + 0.4 * smooth(k)) * Math.max(1, dist / 1.8));
  b.material.opacity = smooth(k);
}

function walkTo(P, a, b, k, t) {
  P.position.set(lerp(a[0], b[0], k), 0, lerp(a[1], b[1], k));
  const moving = k > 0 && k < 1;
  P.userData.torso.position.y = P.userData.hip + (moving ? Math.abs(Math.sin(t * 9)) * 0.025 : 0);
  P.userData.torso.rotation.z = moving ? Math.sin(t * 9) * 0.04 : 0;
  if (moving) P.rotation.y = Math.atan2(b[0] - a[0], b[1] - a[1]);
}

function updateHover(R, t, cam) {
  const h = R.hover; if (!h) return;
  const k = t - h.t0, P = R.hov;
  const start = [3.0, 2.35], spot = [2.3, 1.85];   // mid distance, by the lift: a shape, not a face
  P.visible = k < 8.6;
  if (!P.visible) { R.hover = null; R.bubble.visible = false; return; }
  if (k < 2) walkTo(P, start, spot, smooth(k / 2), t);
  else if (k < 6.4) { walkTo(P, spot, spot, 1, t); P.rotation.y = Math.atan2(0 - spot[0], 0.2 - spot[1]); }
  else walkTo(P, spot, start, smooth((k - 6.4) / 2), t);
  // hugging the laptop, then a little wave on "later"
  poseArms(P, k > 4.9 && k < 6.3 ? 'wave' : 'laptop', t);
  P.userData.neck.rotation.z = k > 2 && k < 6.4 ? Math.sin(k * 1.3) * 0.08 : 0;
  const top = _v.set(P.position.x - 0.12, 2.02, P.position.z - 0.08);
  if (k > 2.1 && k < 4.6) bubble(R, h.night ? R.bubbles.still : R.bubbles.sec, top, Math.min((k - 2.1) / 0.3, (4.6 - k) / 0.2));
  else if (k > 4.8 && k < 6.5) bubble(R, h.night ? R.bubbles.night : R.bubbles.later, top, Math.min((k - 4.8) / 0.3, (6.5 - k) / 0.2));
  else R.bubble.visible = false;
  if (cam) R.bubble.lookAt(cam.position);
}

function updateHuddle(R, t) {
  const h = R.huddle, k = t - h.t;
  const state = k >= 0 && k < 6.5 ? 1 : k >= 6.5 && k < 12 ? 2 : 0;
  const pulse = state === 1 && !R.steady ? (k * 1.2) % 1 : 0.4;
  const key = state === 1 ? `1/${Math.floor(pulse * 8)}` : String(state);
  if (key !== h.key) { h.key = key; T.redraw(R.huddleTex, (g, w, hh) => T.drawHuddle(g, w, hh, state, pulse)); }
  R.huddleScr.material.color.setScalar(state === 1 ? 1.35 : 1.0);
}

function updateLift(R, t, dt) {
  const L = R.lift, k = t - L.t;
  // doors: open 0.4–1.3 s, hold, close 4.6–5.6 s (the robot needs a moment longer)
  const hold = L.robot ? 5.2 : 4.6;
  const open = k < 0 ? 0 : k < 0.4 ? 0 : k < 1.3 ? smooth((k - 0.4) / 0.9) : k < hold ? 1 : k < hold + 1 ? 1 - smooth((k - hold) / 1) : 0;
  R.liftDoors.forEach((d, i) => { d.position.z = LIFT.z + (i ? 1 : -1) * (LIFT.w / 4 + open * LIFT.w * 0.48); });
  R.carLight.intensity = open * 2.6;
  // the floor display counts up to us, the arrow lights
  const floorN = k < -1.2 ? 4 : k < 0 ? 5 : 6;
  const lit = k > -2.5 && k < hold + 1;
  const key = `${floorN}/${lit}`;
  if (key !== L.key) { L.key = key; T.redraw(R.liftTex, (g, w, h) => T.drawLift(g, w, h, floorN, lit && k < 0.4 ? 1 : 0, lit ? 1 : 0)); }
  // the call button: lit from when it's called until the doors open
  const called = k > -2.5 && k < 0.6;
  if (called !== L.called) { L.called = called; R.callUp.material.color.set(called ? '#ffd36e' : '#5a5e72').multiplyScalar(called ? 1.6 : 1); }
}

// the delivery robot: out of the lift, down the right-hand aisle, round to the kitchen
const BOT_PATH = [[X_RIGHT + 0.45, LIFT.z, 0], [2.75, LIFT.z - 0.05, 1.6], [2.7, 0.2, 2.8], [2.62, -1.6, 5.2], [2.55, -3.4, 7.6], [2.45, -4.2, 9.0]];
function updateRobot(R, t, dt) {
  const b = R.bot, k = t - b.t - 0.9;
  R.robot.visible = k > -0.9 && k < 9.4;
  if (!R.robot.visible) return;
  const P = BOT_PATH;
  let i = 0; while (i < P.length - 2 && k > P[i + 1][2]) i++;
  const a = P[i], c = P[i + 1], f = smooth(Math.max(0, Math.min(1, (k - a[2]) / (c[2] - a[2]))));
  R.robot.position.set(lerp(a[0], c[0], f), Math.abs(Math.sin(k * 14)) * 0.004, lerp(a[1], c[1], f));
  const want = Math.atan2(c[0] - a[0], c[1] - a[1]);
  R.robot.rotation.y += (Math.atan2(Math.sin(want - R.robot.rotation.y), Math.cos(want - R.robot.rotation.y))) * Math.min(1, dt * 4);
  R.wheels.forEach((w) => { w.rotation.x += dt * 9; });
  R.flag.rotation.y = Math.sin(t * 6) * 0.35;
  // a happy face when it stops by the island
  const happy = k > 8.2 ? 1 : 0;
  if (R.robotScr.material.map !== R.robotFace[happy]) { R.robotScr.material.map = R.robotFace[happy]; R.robotScr.material.needsUpdate = true; }
}

function updateFish(R, t, cam) {
  const k = t - R.fish.t;
  const on = k >= 0 && k < 2.7;
  R.mwLight.intensity = on ? 1.8 : 0;
  R.mwWin.material.color.set(on ? '#ffd890' : '#2a2a3a');
  const smell = k > 2.6 && k < 13;
  R.stink.forEach((m) => {
    m.visible = smell;
    if (!smell) return;
    const u = ((k - 2.6) * 0.32 + m.userData.k * 0.33) % 1;
    const life = Math.min(1, (k - 2.6) / 1.2) * Math.min(1, (13 - k) / 1.5);
    m.position.set(1.5 - u * 0.7 - (m.userData.k - 1) * 0.22, 1.3 + u * 0.85, -4.15 + u * 1.3 + m.userData.k * 0.1);
    m.material.opacity = Math.sin(u * Math.PI) * 0.85 * life;
    if (cam) { m.lookAt(cam.position); }
  });
  if (!people(R)) return;
  // P3 fans the air; the standing colleague turns to the kitchen and says it
  if (k > 3 && k < 12) poseArms(R.p3, 'fan', t);
  const look = k > 3.2 && k < 10.5 ? smooth(Math.min((k - 3.2) / 0.5, (10.5 - k) / 0.6)) : 0;
  R.p1.userData.neck.rotation.y = 1.2 * look;
  if (k > 4 && k < 7.5) { bubble(R, R.bubbles.fish, _v.set(R.p1.position.x + 0.15, 2.05, R.p1.position.z + 0.05), Math.min((k - 4) / 0.3, (7.5 - k) / 0.3)); if (cam) R.bubble.lookAt(cam.position); }
  else if (!R.hover && R.bubble.material.map === R.bubbles.fish) R.bubble.visible = false;
}

// the stand-up: four of them, a semicircle round the kanban board, one rubber chicken
const STAND = [[-1.5, -1.15], [-1.6, -1.8], [-2.2, -1.7], [-2.6, -1.25]];
const STAND_C = [-2.0, -1.45];
function updateStandup(R, t, cam) {
  const s = R.standup, k = t - s.t;
  const on = k >= 0 && k < 14;
  R.crowd.forEach((P, i) => {
    P.visible = on;
    if (!on) return;
    const from = [-1.5 - i * 0.45, 0.75], to = STAND[i];
    if (k < 2 + i * 0.25) walkTo(P, from, to, smooth((k - i * 0.25) / 2), t);
    else if (k < 11.5) { walkTo(P, to, to, 1, t); P.rotation.y = Math.atan2(STAND_C[0] - to[0], STAND_C[1] - to[1]); }
    else walkTo(P, to, [-1.5 - i * 0.45, 0.75], smooth((k - 11.5 - i * 0.15) / 2), t);
    const talking = i === 0 && k > 2.5 && k < 11;
    poseArms(P, i === 0 ? (talking ? 'chicken' : 'idle') : i === 2 && k > 5 && k < 8 ? 'talk' : 'idle', t);
    P.userData.neck.rotation.x = talking ? Math.sin(t * 4) * 0.05 : 0;
  });
  if (on && k > 2.3 && k < 4.8) { bubble(R, R.bubbles.standup, _v.set(STAND[0][0], 2.05, STAND[0][1]), Math.min((k - 2.3) / 0.3, (4.8 - k) / 0.3)); if (cam) R.bubble.lookAt(cam.position); }
  else if (!R.hover && R.bubble.material.map === R.bubbles.standup) R.bubble.visible = false;
}

// ping-pong: the ball rolls off the table and bounces away; nobody gets up
function updateRally(R, t) {
  const k = t - R.rally.t;
  if (k < 0 || k > 12) return;
  const b = R.ball, h = R.ballHome;
  if (k < 1.3) { b.position.set(h.x + k * 0.33, h.y, h.z + k * 0.05); return; }
  const u = k - 1.3;
  let y = h.y, vy = 0, tt = u, e = 0.62;
  // fall from the table, then bounces with restitution e
  const g = 9.8, t0 = Math.sqrt(2 * (h.y - 0.02) / g);
  if (tt < t0) y = h.y - 0.5 * g * tt * tt;
  else {
    tt -= t0; vy = g * t0 * e; y = 0.02;
    while (vy > 0.15) { const dur = 2 * vy / g; if (tt < dur) { y = 0.02 + vy * tt - 0.5 * g * tt * tt; break; } tt -= dur; vy *= e; }
  }
  const roll = Math.min(u, 5) * 0.32 - Math.max(0, Math.min(u, 5) - 2.5) ** 2 * 0.03;
  b.position.set(h.x + 1.3 * 0.33 + roll, y, h.z + 0.065 + roll * 0.25);
}

function updatePeople(R, t) {
  if (R.p1.visible) {
    poseArms(R.p1, 'type', t);
    R.p1.userData.torso.rotation.z = Math.sin(t * 0.6) * 0.015;
    // now and then he glances over the monitor at you (or at a failure)
    const g = t - (R.p1Glance ?? -99);
    if (g >= 0 && g < 2.4) { R.p1.userData.neck.rotation.y = -0.35 * smooth(Math.min(g / 0.3, (2.4 - g) / 0.4)); R.p1.userData.neck.rotation.x = -0.15 * smooth(Math.min(g / 0.3, (2.4 - g) / 0.4)); }
    else if (t - R.fish.t > 11 || t - R.fish.t < 0) { R.p1.userData.neck.rotation.y = Math.sin(t * 0.21) * 0.12; R.p1.userData.neck.rotation.x = 0; }
    const cheer = t - (R.p1Cheer ?? -99);
    if (cheer >= 0 && cheer < 1.8) poseArms(R.p1, 'wave', t);
  }
  if (R.p2.visible) { poseArms(R.p2, 'laptop', t); R.p2.userData.torso.rotation.x = -0.35 + Math.sin(t * 0.9) * 0.012; }
  if (R.p3.visible && !(t - R.fish.t > 3 && t - R.fish.t < 12)) poseArms(R.p3, 'cup', t);
  if (R.p4.visible) { poseArms(R.p4, 'type', t + 1.7); R.p4.userData.neck.rotation.x = Math.sin(t * 2.2) * 0.04; }
}

function startEvent(R, name) {
  const t = R.t || 0;
  if (name === 'knock' || name === 'colleague') {
    // by day a colleague with a laptop; at night, building security doing the rounds
    R.hover = { t0: t, night: !people(R) };
    R.hov.userData.M.top.color.set(R.hover.night ? '#2b3566' : T.K.mustard);
  }
  else if (name === 'huddle') R.huddle.t = t;
  else if (name === 'lift') { R.lift.t = t; R.lift.robot = false; }
  else if (name === 'robot') { R.lift.t = t; R.lift.robot = true; R.bot.t = t; R.robot.rotation.y = -Math.PI / 2; }
  else if (name === 'fish') R.fish.t = t;
  else if (name === 'standup') { if (people(R)) R.standup.t = t; else R.huddle.t = t; }
  else if (name === 'pingpong') R.rally.t = t;
}

const SHOTS = {
  locked:  { pos: [0, 1.02, 0.2], look: [0, 0.862, -0.262], hfov: [50, 37], lookP: [0, 0.885, -0.262] },
  back:    { pos: [0.05, 1.42, 1.15], look: [-0.35, 1.08, -4.0], hfov: [76, 60], posP: [0.05, 1.42, 1.05], lookP: [-0.2, 1.02, -4.0] },
  window:  { pos: [-0.1, 1.25, 0.6], look: [-4.7, 1.3, -3.2], hfov: [64, 70] },
  door:    { pos: [0.1, 1.25, 0.6], look: [2.3, 1.3, 1.2], hfov: [64, 74] },
  desk:    { pos: [0.02, 1.2, 0.52], look: [0.2, 0.78, -0.24], hfov: [54, 56] },
  clock:   { pos: [0.1, 1.22, 0.6], look: [3.3, 2.4, -0.88], hfov: [30, 34] },
  shelf:   { pos: [0.1, 1.22, 0.6], look: [3.2, 1.55, -0.9], hfov: [44, 50] },
  poster:  { pos: [0.05, 1.22, 0.6], look: [0.9, 2.3, -4.6], hfov: [40, 46] },
  ceiling: { pos: [0, 1.15, 0.75], look: [-0.6, 2.75, -2.6], hfov: [62, 68] },
  kitchen: { pos: [0.1, 1.22, 0.6], look: [1.45, 1.25, -4.6], hfov: [44, 50] },
  huddle:  { pos: [0.08, 1.18, 0.55], look: [1.22, 1.12, -0.5], hfov: [42, 48] },
  standup: { pos: [-0.05, 1.22, 0.6], look: [-2.2, 1.25, -1.45], hfov: [56, 62] },
  pingpong:{ pos: [-0.05, 1.22, 0.6], look: [-2.6, 0.7, -3.2], hfov: [52, 58] },
  cake:    { pos: [0, 1.22, 0.55], look: [0.1, 0.8, -1.08], hfov: [28, 32] },
  _alias: { dashboard: 'standup', tv: 'standup', lift: 'door', colleague: 'door', robot: 'door', neon: 'poster', sign: 'poster', bike: 'shelf', clocks: 'clock', island: 'kitchen', microwave: 'kitchen', fish: 'kitchen', fridge: 'kitchen', sun: 'window', view: 'window', beanbag: 'window', beanbags: 'window', monitor: 'huddle', table: 'pingpong', parcels: 'pingpong', bottle: 'desk', airpods: 'desk', lights: 'ceiling' },
};

export default {
  name: 'Open-plan office',
  antialias: false,
  shots: SHOTS,
  laptopTheme: { bg0: '#2b2a5c', bg1: '#6d6ad6', hill: '#4b46a8' },
  // async: the set yields between its parts, so a cold build never blocks the page for long
  async build(scene, { screenTexture, yield: y }) {
    const R = await buildSet(scene, screenTexture, y);
    R.bubbles.still = T.bubbleTex('still here?', { size: 62 });
    R.bubbles.night = T.bubbleTex('…go home', { size: 62 });
    applyState(R);
    return R;
  },
  createPipeline(renderer) {
    const pipe = new FlatPipeline(renderer);
    const render = pipe.render.bind(pipe);
    pipe.render = (scene, camera, tex, t, blink) => {
      const g = scene.userData.openplanGrade;
      if (g && g.version !== pipe._gv) { pipe._gv = g.version; pipe.grade(g); }
      render(scene, camera, tex, t, blink);
    };
    return pipe;
  },
  update(R, t, dt, info = {}) {
    R.t = t;
    R.scene.userData.openplanGrade = R.grade;
    const cam = info.camera; R.cam = cam;
    // the screen is the key light on the desk (it matters most at night)
    if (info.glow) R.screenLight.color.lerp(_c.set(info.glow), 0.15);
    R.screenLight.intensity = (R.screenBase ?? 1) * (1 + (info.workload || 0) * 0.35);
    // MOVE FAST: the neon breathes a little; a failure makes it sputter (one soft dip with blinking off)
    const f = t - (R.neonDipT ?? -99);
    let dip = 1;
    if (f >= 0 && f < 1.6) dip = R.steady ? 1 - 0.65 * Math.sin(Math.min(1, f / 1.6) * Math.PI) : (f < 0.7 ? ((Math.sin(f * 47) > 0.1) ? 0.95 : 0.15) : 0.25 + 0.75 * smooth((f - 0.7) / 0.9));
    const nb = (R.neonBase ?? 1) * dip;
    R.neonMat.color.setScalar(nb * 1.6);
    R.neonLight.intensity = (R.neonLightBase ?? 1) * dip;
    // steam off the flat white
    if (R.state.smoking && cam) {
      const cp = R.cup.getWorldPosition(_v);
      for (const p of R.steam) {
        p.age += dt; if (p.age > p.life) p.age -= p.life;
        const k = p.age / p.life;
        p.m.position.set(cp.x + p.side * 0.014 + Math.sin(t * 1.3 + p.side) * 0.005, cp.y + 0.1 + k * 0.11, cp.z);
        p.m.lookAt(cam.position);
        p.m.scale.set(0.7 + k * 0.5, 0.6 + k * 0.6, 1);
        p.m.material.opacity = Math.sin(k * Math.PI) * 0.8;
      }
    }
    // the phone lights up for a boss message
    const pk = t - (R.phoneT ?? -99), lit = pk >= 0 && pk < 5;
    if (lit !== R.phoneLit) { R.phoneLit = lit; R.phone.material[2].map = lit ? R.phoneLitTex : R.phoneTex; R.phone.material[2].needsUpdate = true; }
    // world clocks: the scene clock in three cities, redrawn once a minute
    if (info.clock) {
      const key = info.clock.getHours() * 60 + info.clock.getMinutes();
      if (key !== R.clockKey) { R.clockKey = key; R.clocks.forEach((c) => T.redraw(c.tex, (g, w, h) => T.drawClock(g, w, h, info.clock, c.off, c.label))); }
    }
    updatePeople(R, t);
    updateHover(R, t, cam);
    updateHuddle(R, t);
    updateLift(R, t, dt);
    updateRobot(R, t, dt);
    updateFish(R, t, cam);
    updateStandup(R, t, cam);
    updateRally(R, t);
  },
  // blinking off: the neon's failure sputter becomes one smooth dip, the huddle's ringing pulse
  // holds still (the walk-ons, the steam, the robot and the ball keep moving)
  setMotion(R, { blinking }) { R.steady = !blinking; },
  // low: the sun's shadow map at half size (the pipeline drops MSAA, a bloom level and resolution)
  setQuality(R, level) { R.sun.shadow.mapSize.setScalar(level === 'low' ? 1024 : 2048); R.sun.shadow.map?.dispose(); R.sun.shadow.map = null; },
  setState: applyState,
  getState: (R) => ({ cans: R.state.cans, butts: R.state.butts, droop: R.state.droop, smoking: R.state.smoking }),
  setTimeOfDay(R, scene, tod) { R.state.tod = TOD[tod] ? tod : 'day'; applyLights(R); scene.userData.openplanGrade = R.grade; },
  events: {
    // a colleague hovers behind the dev's shoulder with a laptop: "got a sec?" (at night: security, "still here?")
    knock(R) { startEvent(R, 'knock'); },
    colleague(R) { startEvent(R, 'knock'); },
    // every boss message: the dev's phone lights up on the desk too
    bossMessage(R) { R.phoneT = R.t; },
    // a failed command: MOVE FAST sputters; the standing colleague glances over
    failure(R) { R.neonDipT = R.t; if (people(R)) R.p1Glance = R.t + 0.4; },
    // tests pass: the standing colleague throws a little fist up
    success(R) { if (people(R)) R.p1Cheer = R.t + 0.3; },
    huddle(R) { startEvent(R, 'huddle'); },
    lift(R) { startEvent(R, 'lift'); },
    robot(R, stage) { startEvent(R, 'robot'); playSfx(stage, 'robot_roll', 0.8, 1.2); },
    fish(R) { startEvent(R, 'fish'); },
    // the stand-up gathers (by day; at night nobody's in, so it's Tokyo calling a huddle instead)
    standup(R, stage) {
      const day = people(R); startEvent(R, 'standup'); playSfx(stage, day ? 'standup_murmur' : 'huddle_ring', 0.8, day ? 0.6 : 0);
      if (!day) stage?.rig?.set?.('huddle', { speed: 1.2 });   // the eyes go to the ringing screen
    },
    pingpong(R) { startEvent(R, 'pingpong'); },
  },
  idle: [
    { name: 'huddle', says: 'a video huddle rings', shot: 'huddle', sfx: 'huddle_ring', weight: 2, work: true },
    { name: 'knock', shot: 'door', sfx: 'knock', weight: 1, react: 'knock', lead: { sfx: 'steps_door', s: 2.6 } },
    { name: 'robot', says: 'the delivery robot rolls past', shot: 'door', sfx: 'lift_ding', weight: 1 },
    // people walking in: at most once in ten minutes each (the stand-up and the fish a while into a wait)
    { name: 'lift', says: 'the lift dings', shot: 'door', sfx: 'lift_ding', weight: 1, every: 600, work: true },
    { name: 'fish', says: 'someone microwaves fish', shot: 'kitchen', sfx: 'microwave_beep', weight: 1, every: 600, after: 120 },
    { name: 'standup', says: 'the stand-up gathers', shot: 'standup', sfx: null, weight: 1, every: 600, after: 180 },   // the event picks its sound (day/night)
    { name: 'pingpong', says: 'a ping-pong rally', shot: 'pingpong', sfx: 'pingpong_bounce', weight: 1, work: true },
  ],
  // what the dev's eyes wander to in a long wait (words resolved to the rig's shots)
  lookAt: ['neon', 'table', 'cake', 'huddle', 'bike', 'bottle'],
  ambience: { amb_office_day: 0.8, amb_room: 0.35, afterhours_hvac: 0.45 },
  // the office murmur follows the scene clock: busy by day, a few voices in the evening, none at
  // night, when the air handling is what you hear (ambienceFor)
  ambienceFor(tod) {
    const murmur = { day: 0.8, evening: 0.4, dawn: 0.05, night: 0 }[tod] ?? 0.8;
    return { amb_office_day: murmur, afterhours_hvac: tod === 'night' || tod === 'dawn' ? 0.75 : 0.45 };
  },
  // the office's own sounds: a sip from a mug instead of a lighter
  sfxMap: { lighter: 'sip' },
  // an office: the food comes up in the lift
  place: 'office',
  arrival: { name: 'lift', shot: 'door', sfx: 'lift_ding' },
};

export { DESK_Y };
