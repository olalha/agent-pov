// Server closet: a basement server closet in 1-bit amber phosphor (see pipeline.js).
// An aisle of racks down both walls, a folding table wedged at the end of it, one bare
// bulb on a cord, a pipe that drips into a bucket next to the laptop, a steel door,
// a barred street-level window over a camp cot. The set is in set.js, textures in
// tex.js. JavaScript behind the typed SceneModule contract (index.d.ts).
import * as THREE from 'three';
import { buildCloset, updateCloset, applyState, setTimeOfDay, knock, bigDrip, fans, rat, bossMessage, failure, success, OCCLUDER_LAYER } from './set.js';
import { PhosphorPipeline } from './pipeline.js';

// the set and its pipeline find each other through the renderer they share
const SETS = new WeakMap();

// screen centre is (0, 0.867, -0.262), as in every scene
const SHOTS = {
  locked:  { pos: [0, 1.02, 0.2], look: [0, 0.862, -0.262], hfov: [50, 37], lookP: [0, 0.885, -0.262] },
  back:    { pos: [0.02, 1.3, 1.02], look: [0, 1.13, -0.5], hfov: [74, 64], posP: [0.02, 1.28, 0.86], lookP: [0, 1.12, -0.5] },
  window:  { pos: [0.35, 1.3, 0.95], look: [-1.2, 1.25, 1.1], hfov: [66, 70] },
  door:    { pos: [0.05, 1.22, 0.62], look: [1.2, 1.0, 1.2], hfov: [64, 72] },
  desk:    { pos: [0, 1.2, 0.5], look: [0, 0.78, -0.25], hfov: [64, 70] },
  clock:   { pos: [-0.05, 1.18, 0.45], look: [0.595, 1.09, 0.09], hfov: [34, 40] },
  shelf:   { pos: [0.05, 1.18, 0.66], look: [1.0, 0.68, 0.6], hfov: [24, 30] },
  poster:  { pos: [0.02, 1.22, 0.45], look: [0.01, 1.18, -0.75], hfov: [36, 42] },
  // the drip gag: the taped coupling up top, the bucket's rim on the bottom edge, the drop between
  ceiling: { pos: [0.36, 1.32, 0.9], look: [0.36, 1.43, -0.43], hfov: [71, 47], posP: [0.36, 1.3, 0.45], lookP: [0.36, 1.44, -0.43] },
  floor:   { pos: [0.12, 1.2, 0.66], look: [0.75, 0.03, 0.5], hfov: [32, 38] },
  street:  { pos: [0.15, 1.32, 0.98], look: [-1.2, 1.94, 1.0], hfov: [30, 36] },
  _alias: { racks: 'back', bucket: 'desk', sign: 'poster', extinguisher: 'shelf', rat: 'floor', pipe: 'ceiling', feet: 'street' },
};

const glowC = new THREE.Color();
function parseGlow(css) {
  const c = glowC; try { c.setStyle(css || '#ffffff'); } catch { c.set(0xffffff); }
  const r = c.r, g = c.g, b = c.b;
  if (r > 0.6 && r > g * 1.6 && r > b * 1.6) return 'err';
  if (g > 0.5 && g > r * 1.3 && g > b * 1.2) return 'ok';
  return 'idle';
}

export default {
  name: 'Server closet',
  antialias: false,
  shots: SHOTS,
  // async: the set yields between its parts, so a cold build never blocks the page for long
  async build(scene, { screenTexture, renderer, portrait, yield: y }) {
    const R = await buildCloset(scene, screenTexture, { portrait }, y);
    SETS.set(renderer, R);
    return R;
  },
  createPipeline(renderer) {
    const pipe = new PhosphorPipeline(renderer);
    const R = SETS.get(renderer);
    if (R) { R.pipe = pipe; pipe.hidden = [R.fx, R.ledMesh]; pipe.occluderLayer = OCCLUDER_LAYER; }
    // LED dots: 2 art pixels on every screen (the same share of the frame on phone and desktop)
    const setSize = pipe.setSize.bind(pipe);
    pipe.setSize = (w, h) => { setSize(w, h); if (R) R.ledMesh.material.size = 2; };
    return pipe;
  },
  update(R, t, dt, info) {
    updateCloset(R, t, dt, info);
    // the phosphor itself reacts to the screen: alarm red on failures, a pale flash on a pass
    if (R.pipe) {
      const mood = parseGlow(info.glow);
      const target = mood === 'err' ? 1 : mood === 'ok' ? 0.5 : 0;
      R.inkK = (R.inkK || 0) + (target - (R.inkK || 0)) * Math.min(1, dt * (target > (R.inkK || 0) ? 12 : 2.5));
      if (mood !== 'idle') R.inkHex = mood === 'err' ? 0xff3a12 : 0xffe9a0;
      R.pipe.setInk(R.inkHex || 0xff3a12, R.inkK);
    }
  },
  // blinking off: no bulb flicker or brown-out wobble (events dip it smoothly), rack LEDs in a fixed
  // pattern, the UPS display steady, no phosphor refresh roll (the drip, dust and the rat stay)
  setMotion(R, { blinking }, ctx) {
    if (ctx?.stage) R.stage = ctx.stage;   // the set's own sounds (the drip's plink) play through it
    R.steady = !blinking;
    if (R.pipe) R.pipe.compMat.uniforms.roll.value = blinking ? R.pipe.opts.roll : 0;
  },
  // low: the bulb's shadow map at half size (the 1-bit dither hides it)
  setQuality(R, level) { const n = (R.portrait ? 512 : 1024) / (level === 'low' ? 2 : 1); R.spot.shadow.mapSize.set(n, n); },
  setState: applyState,
  getState: (R) => ({ cans: R.state.cans, butts: R.state.butts, droop: R.state.droop, smoking: R.state.smoking }),
  setTimeOfDay,
  events: {
    knock: (R, stage) => { R.stage = stage; knock(R); },         // steel door bangs, the bulb swings, dust falls, feet in the light under the door
    drip: (R) => bigDrip(R),        // a fat drop swells on the duct-taped drain stub, trembles, falls, plinks into the bucket (2.7 s)
    fans: (R) => fans(R),           // the racks spin up: LEDs go wild, the zip-tied fan screams, the bulb browns out
    rat: (R) => rat(R),             // a rat robs the trap by the door
    feet: (R) => R.street.walk(),   // someone walks past the basement window
    bossMessage: (R) => bossMessage(R), // the core switch's port lights ripple, the UPS display flashes MSG
    failure: (R) => failure(R),     // (with the alarm-red phosphor) the bulb stutters, the UPS display blinks FAULT
    success: (R) => success(R),     // every LED holds solid for a beat, the bulb steadies and brightens
  },
  // what the dev's eyes wander to in a long wait (words resolved to the rig's shots)
  lookAt: ['drip', 'bucket', 'extinguisher', 'rat', 'daylight'],
  idle: [
    { name: 'drip', says: 'a drip into the bucket', shot: 'ceiling', sfx: 'closet_drip', weight: 3, work: true }, // the drop lands 2.7 s after the cue
    { name: 'fans', says: 'the server fans scream', shot: 'back', sfx: 'closet_fans', weight: 2, work: true },
    { name: 'rat', says: 'a rat at the trap by the door', shot: 'floor', sfx: 'closet_rat', weight: 1 },
    { name: 'feet', says: 'someone walks past the window', shot: 'street', sfx: 'closet_steps', weight: 2, work: true },
  ],
  // the generic knock is wood; this door is steel
  sfxMap: { knock: 'closet_knock' },
  // a server closet at work: the rider bangs on the steel door
  place: 'office',
  arrival: { name: 'knock', shot: 'door', sfx: 'closet_knock' },
  ambience: { amb_closet_hum: 0.9, amb_closet_pipes: 0.6, amb_fan: 0.2 },
  laptopTheme: {
    // amber monochrome: neutral greys with clear value steps, then multiplied by the phosphor
    bg0: '#050505', bg1: '#141414', hill: '#1c1c1c', bar: '#000000', win: '#0c0c0c', title: '#262626',
    text: '#f2f2f2', dim: '#8c8c8c', accent: '#ffffff', green: '#ffffff', red: '#ff2a1a', yellow: '#d8d8d8', pink: '#bdbdbd',
    chat: '#e6e6e6', chatText: '#101010', boss: '#3a3a3a', me: '#cfcfcf',
    tint: '#ffb000', tintMode: 'multiply',
  },
};
