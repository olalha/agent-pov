// After hours: an empty open-plan office at night, inked like a graphic novel.
// Set in set.js, art style in ink.js, hand-drawn textures in textures.js. JavaScript behind the typed
// SceneModule contract (index.d.ts).
import * as THREE from 'three';
import { buildSet, DESK_Y, SCREEN_CENTRE } from './set.js';
import { InkPipeline } from './ink.js';
import * as T from './textures.js';

const PIPE = { p: null };   // the skin's pipeline, for the caption box
const ZONE_I = 4.5;          // a section's light at full strength
// fluorescent start-up: on/off pairs (seconds) before it holds
const FLICKER = [[0, 0.05], [0.13, 0.17], [0.3, 0.33], [0.42, 99]];

function zoneLevel(zn, steady) {
  if (zn.flickT == null) return zn.on ? 1 : 0;
  const t = zn.flickT;
  if (t < 0) return 0;
  if (steady) return 1;   // blinking off: the sections still come on one after another, without the strobe
  return FLICKER.some(([a, b]) => t >= a && t < b) ? 1 : 0.06;
}

function updateBalloon(R, t) {
  const d = R.state.droop;
  const sway = Math.sin(t * 0.37) * 0.05 + Math.sin(t * 0.91) * 0.015;
  const y = 1.32 - d * 0.42 + Math.sin(t * 0.6) * 0.012;
  R.balloon.position.set(R.balloonAnchor.x + 0.3 + sway, y, R.balloonAnchor.z - 0.3 + sway * 0.5);
  R.balloon.rotation.set(0.15 + d * 0.5, t * 0.08, sway * 0.8 + d * 0.3);
  // sagging = slowly losing helium: a little wrinkled and squat
  R.balloonBody.scale.set(1 + d * 0.06, 1.12 - d * 0.22, 1 + d * 0.06);
  if (!R.strTick || t - R.strTick > 0.07) {
    R.strTick = t;
    const top = new THREE.Vector3(0, -0.19, 0).applyEuler(R.balloon.rotation).add(R.balloon.position);
    const a = R.balloonAnchor;
    const mid = a.clone().lerp(top, 0.5).add(new THREE.Vector3(0.04 + sway * 0.4, -0.06 - d * 0.08, 0));
    const geo = new THREE.TubeGeometry(new THREE.QuadraticBezierCurve3(a, mid, top), 10, 0.0035, 4);
    R.string.geometry.dispose(); R.string.geometry = geo;
  }
}

function updateCleaner(R, dt) {
  const c = R.cleaner;
  if (!c) return;
  c.t += dt;
  const keys = c.keys; // [{t, x, pose}]
  let k = 0; while (k < keys.length - 1 && c.t > keys[k + 1].t) k++;
  const a = keys[k], b = keys[Math.min(k + 1, keys.length - 1)];
  const f = b.t > a.t ? Math.min(1, (c.t - a.t) / (b.t - a.t)) : 1;
  const x = a.x + (b.x - a.x) * f;
  const pose = a.pose;
  if (!c.drawT || c.t - c.drawT > 1 / 20) {
    c.drawT = c.t;
    T.drawDoorGlass(R.doorTex, { who: { x, pose, phase: c.t * 7, dir: c.dir, tool: c.tool } });
  }
  // the glass rattles a little under the knuckles
  R.doorGlass.position.x = (pose === 'tap' ? Math.sin(c.t * 60) * 0.002 : 0) + R.doorGlassX;
  if (c.t > keys[keys.length - 1].t) { R.cleaner = null; T.drawDoorGlass(R.doorTex, {}); R.doorGlass.position.x = R.doorGlassX; }
}

// narration box, top-left, like a comic panel: "2:47 AM. FLOOR 14." Hidden when leaned in.
function updateCaption(R, info, dt) {
  const pipe = PIPE.p; if (!pipe || !info.camera) return;
  const css = pipe.cssSize || [800, 600];
  const w = Math.round(Math.min(230, Math.max(150, css[0] * 0.36))), h = Math.round(w * 0.19);
  if (!R.capTex) { R.capTex = T.canvasTex(460, 88, () => {}, { mip: false }); }
  const c = info.clock;
  const label = c ? `${(c.getHours() % 12) || 12}:${String(c.getMinutes()).padStart(2, '0')} ${c.getHours() < 12 ? 'AM' : 'PM'}. FLOOR 14.` : 'FLOOR 14.';
  if (label !== R.capLabel) { R.capLabel = label; T.drawCaption(R.capTex, label); }
  const near = info.camera.position.distanceTo(SCREEN_CENTRE) < 0.75;
  R.capA = (R.capA ?? 0) + ((near ? 0 : 1) - (R.capA ?? 0)) * Math.min(1, dt * 3);
  pipe.setCaption(R.capTex, R.capA, w, h);
}

function applyState(R, patch = {}) {
  Object.assign(R.state, patch);
  const s = R.state;
  R.cans.forEach((c, i) => { c.visible = i < s.cans; });
  R.butts.forEach((b, i) => { b.visible = i < s.butts; });
  R.fronds.forEach((f) => { f.rotation.x = f.userData.base + s.droop * 1.1; });
  R.steam.forEach((p) => { p.m.visible = !!s.smoking; });
  updateBalloon(R, R.t || 0);
}

const TOD = {
  night: { hemi: [0x2a3a66, 0x2a2230, 0.35], key: [0xff8a3a, 1.4], bg: '#1f2b47' },
  evening: { hemi: [0x4a4a7a, 0x4a3030, 0.8], key: [0xff9a50, 1.8], bg: '#4a3a6a' },
  dawn: { hemi: [0x8a8aaa, 0x6a5040, 1.1], key: [0xffc8a0, 1.8], bg: '#7a7aa0' },
  day: { hemi: [0xc8d8e8, 0x8a8070, 1.6], key: [0xfff0d8, 2.6], bg: '#a9d3ee' },
};

export default {
  name: 'Empty office',
  antialias: false,
  shots: {
    locked: { pos: [0, 1.02, 0.2], look: [0, 0.862, -0.262], hfov: [50, 37], lookP: [0, 0.885, -0.262] },
    back: { pos: [0.05, 1.4, 1.15], look: [-0.2, 0.86, -2.6], hfov: [74, 64], posP: [0.05, 1.4, 1.0], lookP: [-0.15, 0.95, -2.6] },
    window: { pos: [-0.1, 1.25, 0.6], look: [-4.6, 1.5, -3.2], hfov: [64, 72] },
    door: { pos: [0.1, 1.25, 0.6], look: [2.6, 1.3, 1.2], hfov: [62, 72] },
    desk: { pos: [0.02, 1.2, 0.52], look: [-0.28, 0.74, -0.12], hfov: [52, 56] },
    clock: { pos: [0.1, 1.2, 0.6], look: [2.6, 2.3, 0.82], hfov: [28, 30] },
    shelf: { pos: [0.1, 1.25, 0.6], look: [1.95, 1.42, -3.35], hfov: [34, 32] },
    poster: { pos: [0.1, 1.22, 0.6], look: [2.6, 1.45, -1.0], hfov: [30, 34] },
    ceiling: { pos: [0, 1.15, 0.75], look: [-0.38, 2.45, -2.0], hfov: [54, 56] },
    _alias: { whiteboard: 'shelf', lights: 'ceiling', city: 'window', corridor: 'door' },
  },
  // async: the set yields between its parts, so a cold build never blocks the page for long
  async build(scene, { screenTexture, yield: y }) {
    const R = await buildSet(scene, screenTexture, y);
    R.doorGlassX = R.doorGlass.position.x; R.hemiBase = R.hemi.intensity;
    // the sections already off when we arrive start off, silently (no relay clunks on the first frame)
    for (const zn of R.zones) zn.on = R.idle < zn.offAt;
    applyState(R);
    return R;
  },
  createPipeline(renderer) {
    return PIPE.p = new InkPipeline(renderer, { lineWidth: 1.5, cell: 5.0, hatchGap: 4.0, exposure: 1.0, border: 0 });
  },
  update(R, t, dt, info = {}) {
    R.t = t;
    // motion sensors: superhuman typing counts as motion; a dev staring at the wall doesn't
    const active = (info.workload || 0) > 0.2 || R.forceOn > 0;
    if (R.forceOn > 0) R.forceOn -= dt;
    if (active) R.idleBoost = 1;
    R.idle = active ? 0 : R.idle + dt * (R.idleBoost || 1);
    R.sfx = info.sfx || R.sfx;
    let lit = 0, snapped = false, clunked = false;
    R.zones.forEach((zn, i) => {
      const want = R.idle < zn.offAt;
      // one relay clunk a frame, however many sections drop out in it
      if (zn.on && !want) { zn.on = false; zn.flickT = null; if (!clunked) { clunked = true; R.sfx?.('afterhours_relay'); } }
      else if (!zn.on && want) { zn.on = true; zn.flickT = -i * 0.22; snapped = true; }
      if (zn.flickT != null) { zn.flickT += dt; if (zn.flickT > 0.5) zn.flickT = null; }
      const lv = zoneLevel(zn, R.steady);
      zn.light.intensity = lv * ZONE_I;
      const m = lv > 0.5 ? zn.panels[0].userData.onMat : zn.panels[0].userData.offMat;
      if (zn.lastMat !== m) { zn.panels.forEach(p => { p.material = m; p.userData.glow.visible = lv > 0.5; }); zn.lastMat = m; }
      lit += lv;
    });
    R.lit = lit / R.zones.length;
    if (snapped && (!R.lastFlick || t - R.lastFlick > 1.5)) { R.lastFlick = t; R.sfx?.('afterhours_flicker'); }
    // the sensor's red eye: blinks when it sees typing, otherwise a slow tick
    R.sensorLed.visible = R.steady || (active ? (t % 0.5) < 0.25 : (t % 3) < 0.12);
    R.hemi.intensity = R.hemiBase * (0.75 + 0.6 * R.lit);
    // the screen is the key light on the desk
    if (info.glow) R.screenLight.color.lerp(new THREE.Color(info.glow), 0.15);
    R.screenLight.intensity = 1.6 + (info.workload || 0) * 0.6;
    // the wall clock: real session time, a ticking red second hand
    if (info.clock) {
      const h = info.clock.getHours() % 12, m = info.clock.getMinutes();
      R.minHand.rotation.z = -m / 60 * Math.PI * 2;
      R.hourHand.rotation.z = -(h + m / 60) / 12 * Math.PI * 2;
      R.secHand.rotation.z = -Math.floor(t % 60) / 60 * Math.PI * 2;
    }
    // steam: comic squiggles rising off the vending-machine coffee
    if (R.state.smoking && info.camera) {
      const cp = R.coffee.getWorldPosition(new THREE.Vector3());
      for (const p of R.steam) {
        p.age += dt; if (p.age > p.life) p.age -= p.life;
        const k = p.age / p.life;
        p.m.position.set(cp.x + p.side * 0.018 + Math.sin(t * 1.3 + p.side) * 0.006, cp.y + 0.07 + k * 0.14, cp.z);
        p.m.lookAt(info.camera.position);
        p.m.scale.set(0.7 + k * 0.5, 0.6 + k * 0.6, 1);
        p.m.material.opacity = Math.sin(k * Math.PI) * 0.95;
      }
    }
    updateBalloon(R, t);
    updateCleaner(R, dt);
    updateCaption(R, info, dt);
    R.beacon.visible = R.steady || (t % 2.2) < 0.35;
    // the broken vending machine buzzes now and then
    R.vendLight.intensity = 2.0 * (!R.steady && (Math.sin(t * 13) > 0.97 || (t % 17) < 0.12) ? 0.35 : 1);
  },
  // blinking off: the fluorescents come on without the start-up strobe, the sensor LED, the
  // rooftop beacon and the vending machine hold steady (the ink's line boil stays)
  setMotion(R, { blinking }) { R.steady = !blinking; },
  // low: the city light's shadow map at half size (hatching hides it)
  setQuality(R, level) { R.cityKey.shadow.mapSize.setScalar(level === 'low' ? 512 : 1024); },
  setState: applyState,
  getState: (R) => ({ cans: R.state.cans, butts: R.state.butts, droop: R.state.droop, smoking: R.state.smoking }),
  setTimeOfDay(R, scene, tod) {
    const p = TOD[tod] || TOD.night; R.state.tod = tod;
    R.hemi.color.set(p.hemi[0]); R.hemi.groundColor.set(p.hemi[1]); R.hemiBase = p.hemi[2]; R.hemi.intensity = p.hemi[2];
    R.cityKey.color.set(p.key[0]); R.cityKey.intensity = p.key[1];
    scene.background = new THREE.Color(p.bg);
    const g = R.cityTex.userData.ctx, c = R.cityTex.userData.canvas;
    T.drawCity(g, c.width, c.height, tod); R.cityTex.needsUpdate = true;
  },
  events: {
    // the cleaner taps on the frosted glass of the door, then pushes the cart on
    knock(R) {
      R.cleaner = { t: 0, dir: 1, tool: 'cart', keys: [{ t: 0, x: -0.9, pose: 'walk' }, { t: 1.6, x: 0.45, pose: 'tap' }, { t: 3.0, x: 0.45, pose: 'walk' }, { t: 5.2, x: 2.0, pose: 'walk' }] };
    },
    // the cleaner vacuums the corridor: back and forth behind the glass
    vacuum(R) {
      R.cleaner = { t: 0, dir: -1, tool: 'vacuum', keys: [{ t: 0, x: 1.6, pose: 'walk' }, { t: 2.5, x: 0.6, pose: 'walk' }, { t: 4, x: 0.9, pose: 'walk' }, { t: 5.5, x: 0.3, pose: 'walk' }, { t: 8, x: -1.0, pose: 'walk' }] };
    },
    // motion sensors give up: every section goes dark, one after another
    lightsOff(R) { R.idle = Math.max(R.idle, 3.6); R.idleBoost = 2.5; },
    // somebody waved: they all stutter back on
    lightsOn(R) { R.forceOn = 0.5; },
  },
  // an office after hours: a knock at the frosted door (not the cleaner's tap: nobody shows behind the glass)
  place: 'office',
  arrival: { name: 'delivery', shot: 'door', sfx: 'knock', lead: { sfx: 'steps_door', s: 2.6 } },
  idle: [
    { name: 'lightsOff', says: 'the lights go off one by one', shot: 'ceiling', weight: 2, react: 'lights' },   // each section clunks off by itself (info.sfx)
    { name: 'vacuum', says: 'the cleaner vacuums the corridor', shot: 'door', sfx: 'afterhours_vacuum', weight: 0.6, every: 600, after: 180, react: 'vacuum' },  // a person: rare (at most once in ten minutes), a while into a wait
    { name: 'knock', shot: 'door', sfx: 'knock', weight: 1, react: 'knock', lead: { sfx: 'steps_door', s: 2.6 } },
  ],
  ambience: { amb_room: 0.45, amb_traffic: 0.3, afterhours_hvac: 0.9 },
  // what the dev's eyes wander to in a long wait (words resolved to the rig's shots)
  lookAt: ['sensor', 'lights', 'street'],
};
export { DESK_Y };
