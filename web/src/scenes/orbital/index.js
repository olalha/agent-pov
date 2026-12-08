// Orbital: a lone desk on a space station. Clean low-poly, bloom, soft gradients.
// "The most remote job in the universe, and still 'one more thing'."
// JavaScript behind the typed SceneModule contract (index.d.ts).
import * as THREE from 'three';
import { buildSet, DESK_Y, PORT } from './set.js';
import { OrbitalPipeline } from './pipeline.js';
import { drawComms, drawClock, drawDigit, drawMarquee, redraw } from './textures.js';
import { playSfx } from '../sound.ts';

const _c = new THREE.Color(), _c2 = new THREE.Color();

// station lighting cycle (the crew's day/night is simulated with the cabin lights)
const TOD = {
  night:   { cabin: ['#6c84d6', 0.2], strip: ['#8fb0ff', 1.15], hemi: ['#4a5c96', '#100e1a', 0.12], lamp: 3.2, grow: 0.6,
             grade: { exposure: 0.92, lift: '#0a1024', gain: '#ffe6cf', gradTop: '#d2defa', gradBot: '#ffe6d6', vignette: 0.62, bloom: 0.7, saturation: 1.1 } },
  dawn:    { cabin: ['#ffb49a', 1.9], strip: ['#ffd3bb', 1.3], hemi: ['#b0889a', '#251a22', 0.8], lamp: 3, grow: 0.7,
             grade: { exposure: 1.0, lift: '#1a1424', gain: '#fff0e0', gradTop: '#f0e4ff', gradBot: '#ffe8d8', vignette: 0.5, bloom: 0.7, saturation: 1.05 } },
  day:     { cabin: ['#f2f5ff', 3.8], strip: ['#ffffff', 2.0], hemi: ['#d0d8ea', '#3a3640', 1.1], lamp: 0, grow: 0.6,
             grade: { exposure: 1.0, lift: '#161c28', gain: '#fff8f0', gradTop: '#eef3ff', gradBot: '#fff6ee', vignette: 0.42, bloom: 0.55, saturation: 1.02 } },
  evening: { cabin: ['#ffad6a', 1.9], strip: ['#ffc48a', 1.2], hemi: ['#a0789a', '#22161a', 0.75], lamp: 5, grow: 0.8,
             grade: { exposure: 1.0, lift: '#1a1020', gain: '#ffe2c4', gradTop: '#efdcff', gradBot: '#ffe0c8', vignette: 0.55, bloom: 0.8, saturation: 1.08 } },
};

function applyLights(R) {
  const p = TOD[R.state.tod] || TOD.night, d = R.state.droop || 0;
  // droop: the lights sink into the night cycle
  const dim = 1 - 0.55 * d;
  _c2.set('#3d4fb0');
  for (const L of R.cabin) { L.color.set(p.cabin[0]).lerp(_c2, d * 0.6); L.intensity = p.cabin[1] * dim; }
  for (const s of R.strips) s.material.color.set(p.strip[0]).lerp(_c2, d * 0.5).multiplyScalar(p.strip[1] * dim);
  R.hemi.color.set(p.hemi[0]).lerp(_c2, d * 0.4); R.hemi.groundColor.set(p.hemi[1]); R.hemi.intensity = p.hemi[2] * (1 - 0.35 * d);
  R.lamp.intensity = p.lamp; R.lampBulb.material.color.set(p.lamp ? '#ffc27a' : '#6a5a48').multiplyScalar(p.lamp ? 4 : 1);
  R.growBase = p.grow * (1 - 0.5 * d);
  R.grade = { ...p.grade, exposure: p.grade.exposure * (1 - 0.12 * d), version: (R.grade?.version || 0) + 1 };
  R.scene.userData.orbitalGrade = R.grade;
}

function applyState(R, patch = {}) {
  const prev = { ...R.state };
  Object.assign(R.state, patch);
  const s = R.state;
  // new cans drift in from out of frame (not when a seek rebuilds the room in one go)
  const live = R.t - (R.lastState ?? -9) > 0.4;
  R.lastState = R.t;
  R.cans.forEach((f, i) => {
    const show = i < s.cans;
    if (show && !f.obj.visible && live && s.cans - prev.cans <= 2) f.spawnT = R.t;
    f.obj.visible = show;
  });
  R.wrappers.forEach((f, i) => {
    const show = i < s.butts;
    if (show && !f.obj.visible && live && s.butts - prev.butts <= 2) f.spawnT = R.t;
    f.obj.visible = show;
  });
  // Barry wilts
  R.leaves.forEach((l) => {
    l.rotation.x = l.userData.base + s.droop * 1.25;
    l.rotation.z = l.userData.z * (1 + s.droop * 0.6);
    l.material.color.set(l.userData.col || (l.userData.col = '#' + l.material.color.getHexString())).lerp(_c.set('#9a8a3a'), s.droop * 0.7);
  });
  R.sparks.on = !!s.smoking; R.vapour.on = !!s.smoking;
  if (prev.droop !== s.droop || prev.tod !== s.tod) applyLights(R);
  for (const f of R.floaters) f.update(R.t);
}

function failure(R) { R.incident.t = R.t; R.incident.flinch = true; R.incident.climb = false; }

const SHOTS = {
  locked:  { pos: [0, 1.02, 0.2], look: [0, 0.862, -0.262], hfov: [50, 37], lookP: [0, 0.885, -0.262] },
  back:    { pos: [0.04, 1.34, 0.95], look: [0, 1.2, -0.6], hfov: [70, 52], posP: [0.03, 1.42, 1.12], lookP: [0, 1.36, -0.6] },
  window:  { pos: [0.02, 1.25, 0.5], look: [0.0, 1.42, -0.6], hfov: [44, 36] },
  door:    { pos: [0.1, 1.2, 0.6], look: [1.25, 1.1, 0.45], hfov: [62, 70] },
  desk:    { pos: [0.02, 1.16, 0.4], look: [0.3, 0.9, -0.45], hfov: [52, 56] },
  clock:   { pos: [0, 1.25, 0.55], look: [0, 2.0, -0.45], hfov: [46, 56] },
  shelf:   { pos: [0, 1.22, 0.55], look: [-0.68, 1.55, -0.6], hfov: [44, 54] },
  poster:  { pos: [0, 1.2, 0.55], look: [-0.55, 1.18, -0.6], hfov: [42, 52] },
  ceiling: { pos: [0, 1.1, 0.75], look: [0.1, 2.5, 0.0], hfov: [74, 84] },
  _alias: { porthole: 'window', hatch: 'door', sign: 'shelf', photo: 'poster', comms: 'back', plant: 'poster' },
};

export default {
  name: 'Space station',
  // no canvas MSAA: the room is antialiased in the pipeline's own target; the canvas only gets one full-screen
  // quad (the composite), where extra samples change nothing but cost a multisampled copy of the canvas
  antialias: false,
  shots: SHOTS,
  laptopTheme: { bg0: '#0a1224', bg1: '#1b3358', hill: '#13284c' },
  // async: the set yields between its parts, so a cold build never blocks the page for long
  async build(scene, { screenTexture, renderer, yield: y }) {
    const R = await buildSet(scene, screenTexture, { renderer }, y);
    R.scene = scene;
    applyLights(R); applyState(R);
    return R;
  },
  createPipeline(renderer) {
    const pipe = new OrbitalPipeline(renderer);
    const render = pipe.render.bind(pipe);
    pipe.render = (scene, camera, tex, t, blink) => {
      const g = scene.userData.orbitalGrade;
      if (g && g.version !== pipe._gv) { pipe._gv = g.version; pipe.grade(g); }
      render(scene, camera, tex, t, blink);
    };
    return pipe;
  },
  update(R, t, dt, { clock, glow, workload = 0 }) {
    if (R.shakeAt != null && t >= R.shakeAt) { R.shakeRig.shake = Math.max(R.shakeRig.shake, 0.6); R.shakeAt = null; }
    R.t = t;
    // earth: the terminator follows the session clock
    if (clock) R.earth.setClock(clock);
    R.earth.update(t);
    const lit = R.earth.lit;
    R.earthLight.intensity = 0.12 + 1.6 * lit;
    R.earthLight.color.set('#6f8fd8').lerp(_c.set('#cfe2ff'), lit);
    // the screen is the key light
    R.screenLight.color.lerp(_c.set(glow || '#7fa4ff'), 0.15);
    R.screenLight.intensity = 1.5 + workload * 0.5;
    for (const f of R.floaters) f.update(t);
    R.sparks.update(dt); R.vapour.update(t, dt);
    R.sparkLight.intensity = R.state.smoking ? (R.steady ? 0.5 : R.sparks.flash * 2.2) : 0;
    R.growLight.intensity = (R.growBase ?? 0.9) * (0.92 + 0.08 * Math.sin(t * 0.7));
    // vent ribbon flutter
    {
      const a = R.ribbon.geometry.attributes.position, b = R.ribbonBase;
      for (let i = 0; i < a.count; i++) {
        const y = b[i * 3 + 1], k = -y / 0.16;
        a.setX(i, b[i * 3] + Math.sin(y * 40 + t * 11) * 0.006 * k);
        a.setZ(i, b[i * 3 + 2] + 0.02 * k + Math.sin(y * 25 + t * 7) * 0.008 * k);
      }
      a.needsUpdate = true;
    }
    // incoming transmission: comms lamp + display blink, alert light pulses
    {
      const k = t - R.comms.t, on = k >= 0 && k < 6.5;
      const blink = on && (R.steady || Math.floor(k * 3) % 2 === 0);
      R.commsLamp.material.color.set(blink ? '#ffb347' : on ? '#7a4a14' : '#3a2a10').multiplyScalar(blink ? 6 : 1);
      R.alertLight.intensity = on ? (blink ? 2.2 : 0.5) : 0;
      if (on !== R.comms.on || (on && blink !== R.comms.blink)) {
        R.comms.on = on; R.comms.blink = blink;
        redraw(R.commsTex, (g, w, h) => drawComms(g, w, h, on && (blink || k > 0.3) ? 1 : 0));
        R.commsDisplay.material.color.setScalar(on ? (blink ? 3.2 : 1.6) : 1.4);
        redraw(R.marqueeTex, (g, w, h) => drawMarquee(g, w, h, on ? (blink ? 2 : 1) : 0));
        R.marquee.material.color.setScalar(on ? (blink ? 3.4 : 1.8) : 1.2);
        R.bossStrip.material.color.set(blink ? '#ffa030' : on ? '#7a4410' : '#2a1a08').multiplyScalar(blink ? 5 : 1);
      }
    }
    // hatch: the wheel jiggles (somebody's trying it), the lamp goes amber
    {
      const k = t - (R.hatchT ?? -99);
      R.wheel.rotation.z = k >= 0 && k < 2 ? Math.sin(k * 26) * 0.12 * Math.exp(-k * 2.2) + (k < 0.15 ? 0.05 : 0) : 0;
      const amber = k >= 0 && k < 6 && (R.steady || Math.floor(k * 4) % 2 === 0);
      R.hatchLamp.material.color.set(amber ? '#ffb347' : '#39ff7a').multiplyScalar(amber ? 4 : 2.5);
    }
    // DAYS WITHOUT INCIDENT
    {
      const inc = R.incident, k = t - inc.t;
      let v = 0, lit2 = true;
      // a failure: the counter blanks and flashes back to a fresh 0
      if (inc.flinch) { v = k < 0.35 && !R.steady ? null : 0; lit2 = R.steady || !(k < 1.2 && Math.floor(k * 8) % 2 === 1); if (k > 1.3) inc.flinch = false; }
      // the incident gag: it makes it to 1, then a beep, and it's 0 again
      if (inc.climb) { v = k < 2.6 ? 1 : 0; lit2 = R.steady || !(k > 2.6 && k < 3.4 && Math.floor(k * 12) % 2 === 0); if (k > 3.6) inc.climb = false; }
      const key = `${v}${lit2}`;
      if (key !== inc.key) { inc.key = key; redraw(R.digitTex, (g, w, h) => drawDigit(g, w, h, v, lit2)); }
    }
    // the dog photo peels off its velcro and flaps
    {
      const k = t - (R.photoT ?? -99), on = k >= 0 && k < 7;
      const p = R.photo.geometry.attributes.position;
      const lift = on ? Math.sin(Math.min(1, k / 0.6) * Math.PI / 2) * (k > 5.5 ? Math.max(0, 1 - (k - 5.5) / 1.2) : 1) : 0;
      p.setZ(8, 0.012 + lift * (0.05 + Math.sin(k * 3) * 0.012)); p.setZ(6, 0.004 + lift * 0.035); p.setZ(7, lift * 0.02); p.setZ(5, lift * 0.015);
      p.needsUpdate = true;
    }
    // the lasagne escapes
    if (R.blob) {
      const k = t - R.blob.t0, b = R.blob.mesh;
      b.visible = k < 28;
      b.position.set(0.43 + k * 0.006, 0.78 + k * 0.012 + Math.sin(k * 0.8) * 0.01, -0.5 + k * 0.016);
      const w = 1 + Math.sin(k * 5) * 0.12 * Math.exp(-k * 0.2);
      b.scale.set(w, 1 / w, 1 + Math.sin(k * 3.7) * 0.08).multiplyScalar(Math.min(1, k / 0.8));
      b.rotation.set(k * 0.3, k * 0.2, 0);
    }
    // orbital sunrise flare
    {
      const k = t - (R.sunriseT ?? -99), on = k >= 0 && k < 9;
      const f = on ? Math.sin(Math.min(1, k / 2.5) * Math.PI / 2) * Math.max(0, 1 - Math.max(0, k - 5) / 4) : 0;
      R.earth.uniforms.flare.value = f;
      R.flare.material.opacity = f; R.flare.visible = f > 0.01; R.flare.scale.setScalar(1.2 + f * 1.2);
      R.earthLight.intensity += f * 3; R.earthLight.color.lerp(_c.set('#ffd0a0'), f * 0.7);
    }
    // a crumb trail drifts across the porthole
    {
      const k = t - R.crumbT, on = k >= 0 && k < 30;
      R.crumbs.visible = on;
      if (on) {
        const m = new THREE.Matrix4(), q = new THREE.Quaternion(), s = new THREE.Vector3(), p = new THREE.Vector3(), e = new THREE.Euler();
        R.crumbData.forEach((c, i) => {
          const u = k - c.lag;
          if (u < 0 || u > 22) { m.makeScale(0, 0, 0); R.crumbs.setMatrixAt(i, m); return; }
          p.set(-0.42 + u * 0.05, 1.56 - u * 0.01 + Math.sin(u * 0.7 + c.spin) * 0.015, -0.4 + u * 0.004).add(c.off);
          q.setFromEuler(e.set(u * c.spin, u * 1.3, 0)); s.setScalar(c.s);
          R.crumbs.setMatrixAt(i, m.compose(p, q, s));
        });
        R.crumbs.instanceMatrix.needsUpdate = true;
      }
    }
    // mission clock, once a second
    if (clock) {
      const sec = Math.floor(t);
      const key = `${clock.getHours() * 60 + clock.getMinutes()}/${sec}/${R.state.tod}`;
      if (key !== R.clockShown) {
        R.clockShown = key;
        const d = new Date(clock.getTime() + (sec % 60) * 1000);
        redraw(R.clockTex, (g, w, h) => drawClock(g, w, h, d, t, R.state.tod));
      }
    }
  },
  // blinking off: an incoming transmission lights the comms lamp, display, marquee and the boss
  // strip steadily; the hatch lamp holds amber; the incident counter resets without blanking; the
  // welding sparks don't flash the room (the sparks, vapour, crumbs and the earth stay)
  setMotion(R, { blinking }) { R.steady = !blinking; },
  setState: applyState,
  getState: (R) => { const { cans, butts, droop, smoking } = R.state; return { cans, butts, droop, smoking }; },
  setTimeOfDay(R, scene, tod) { R.state.tod = TOD[tod] ? tod : 'night'; applyLights(R); },
  events: {
    // someone at the hatch, and ground wants a word: INCOMING TRANSMISSION + a hatch thunk
    knock(R, stage) {
      R.comms.t = R.t; R.hatchT = R.t + 0.35;
      playSfx(stage, 'orbital_chime', 0.9); playSfx(stage, 'orbital_thunk', 1.0, 0.35);
      // the thunk shakes the camera as it lands, on the scene's clock (a pause or a seek holds it too)
      if (stage?.rig) { R.shakeRig = stage.rig; R.shakeAt = R.t + 0.35; }
    },
    // every boss message: the station treats it as an incoming transmission
    bossMessage(R, stage) { R.comms.t = R.t; playSfx(stage, 'orbital_chime', 0.8); },
    transmission(R, stage) { R.comms.t = R.t; playSfx(stage, 'orbital_chime', 0.8); },
    // a failed command: DAYS WITHOUT INCIDENT resets (to 0, from 0)
    failure(R, stage) { failure(R); playSfx(stage, 'orbital_beep', 0.6); },
    // a crumb trail drifts past the porthole
    crumbs(R) { R.crumbT = R.t; },
    // one of the ~16 sunrises a day flares across the limb
    sunrise(R, stage) { R.sunriseT = R.t; playSfx(stage, 'orbital_sunrise', 0.8); },
    // the counter makes it to 1. briefly.
    incident(R, stage) { R.incident.t = R.t; R.incident.climb = true; playSfx(stage, 'orbital_beep', 0.7); playSfx(stage, 'orbital_beep', 0.9, 2.6); },
    // a blob of lasagne makes a break for it
    lasagne(R, stage) {
      if (!R.blob) {
        const g = new THREE.IcosahedronGeometry(0.022, 1);
        const p = g.attributes.position; for (let i = 0; i < p.count; i++) p.setXYZ(i, p.getX(i) * (0.85 + Math.random() * 0.3), p.getY(i) * (0.85 + Math.random() * 0.3), p.getZ(i));
        g.computeVertexNormals();
        const mesh = new THREE.Mesh(g, new THREE.MeshLambertMaterial({ color: 0xc8582a, flatShading: true }));
        R.room.add(mesh); R.blob = { mesh };
      }
      R.blob.t0 = R.t; playSfx(stage, 'orbital_squelch', 0.9);
    },
    // the dog photo comes unstuck for a moment
    photo(R, stage) { R.photoT = R.t; playSfx(stage, 'orbital_velcro', 0.8); },
  },
  // no lighters or cigarettes in space
  sfxMap: { lighter: null, exhale: null, creak: 'orbital_velcro' }, // and nobody creaks back in a chair: the straps' velcro
  // a space station: the food docks at the hatch (its knock event plays the chime and the thunk)
  place: 'orbit',
  arrival: { name: 'knock', shot: 'door' },
  // each of these events plays its own sound (above), so the gag names none: one sound per event
  idle: [
    { name: 'sunrise', says: 'a sunrise over the earth', shot: 'window', sfx: null, weight: 2 },
    { name: 'lasagne', says: 'a blob of lasagne floats off', shot: 'desk', sfx: null, weight: 1 },
    { name: 'incident', says: 'the incident counter climbs to 1', shot: 'shelf', sfx: null, weight: 1 },
    { name: 'photo', says: 'the dog photo comes unstuck', shot: 'poster', sfx: null, weight: 1 },
    { name: 'crumbs', says: 'crumbs drift past the porthole', shot: 'window', sfx: null, weight: 1 },
  ],
  // what the dev's eyes wander to in a long wait (words resolved to the rig's shots)
  lookAt: ['incident', 'lasagne', 'sunrise', 'can'],
  ambience: { amb_orbital_hum: 0.9, amb_orbital_telemetry: 0.45, amb_fan: 0.22 },
};

export { DESK_Y, PORT };
