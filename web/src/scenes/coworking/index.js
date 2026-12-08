// Co-working: a converted-warehouse co-working space, printed on a three-drum risograph
// (fluorescent pink, blue and yellow on cream stock; see riso.js). Light is bare paper.
// At night it's nearly empty: the neon on, the desk bulbs, a night owl at the bar, the dog.
// Set and gags in set.js, textures in tex.js. JavaScript behind the typed SceneModule contract (index.d.ts).
import * as THREE from 'three';
import { buildCoworking, updateCoworking, applyState, setTimeOfDay, gong, dogSniff, pitch, espresso, socket, pizza, bossMessage, failure, success, OCCLUDER_LAYER } from './set.js';
import { playSfx } from '../sound.ts';
import { RisoPipeline } from './riso.js';
import { shadowOn } from '../../shadow-light.ts';

const SETS = new WeakMap();   // the set and its pipeline find each other through the renderer

// screen centre is (0, 0.867, -0.262), as in every skin
const SHOTS = {
  locked:  { pos: [0, 1.02, 0.2], look: [0, 0.862, -0.262], hfov: [50, 37], lookP: [0, 0.885, -0.262] },
  back:    { pos: [0.02, 1.3, 1.0], look: [0, 1.5, -5.5], hfov: [76, 66], posP: [0.02, 1.32, 0.92], lookP: [0, 1.62, -5.5] },
  window:  { pos: [-0.1, 1.28, 0.8], look: [-2.95, 2.1, -6.4], hfov: [50, 56] },
  door:    { pos: [0.12, 1.24, 0.6], look: [3.6, 1.35, -2.0], hfov: [62, 66] },
  desk:    { pos: [0, 1.2, 0.5], look: [0.06, 0.84, -0.5], hfov: [62, 58] },
  clock:   { pos: [0.02, 1.25, 0.6], look: [0.85, 3.18, -2.6], hfov: [18, 22] },
  shelf:   { pos: [-0.06, 1.24, 0.6], look: [-2.2, 1.5, -2.45], hfov: [38, 46] },
  ceiling: { pos: [0, 1.15, 0.75], look: [0.2, 3.7, -1.9], hfov: [74, 80] },
  // the set's own sights (idle wander and gags look here too)
  neon:     { pos: [0, 1.26, 0.7], look: [0.15, 2.6, -6.3], hfov: [32, 38] },
  bar:      { pos: [0, 1.26, 0.7], look: [-0.6, 1.62, -5.9], hfov: [34, 40] },
  gong:     { pos: [0.08, 1.26, 0.7], look: [2.4, 1.6, -5.45], hfov: [30, 36] },
  booth:    { pos: [0.1, 1.24, 0.65], look: [3.0, 1.62, -3.1], hfov: [36, 42] },
  entrance: { pos: [0.12, 1.24, 0.6], look: [3.0, 1.55, -1.05], hfov: [52, 56] },
  socket:   { pos: [-0.05, 1.22, 0.55], look: [-0.5, 0.86, -0.7], hfov: [46, 46] },
  owl:      { pos: [0.08, 1.26, 0.7], look: [1.85, 0.95, -5.1], hfov: [34, 40] },
  dog:      { pos: [0.1, 1.22, 0.55], look: [1.78, 0.3, 0.0], hfov: [50, 56] },
  plants:   { pos: [-0.12, 1.26, 0.7], look: [-4.3, 1.8, -3.9], hfov: [52, 58] },
  _alias: {
    poster: 'shelf', whiteboard: 'shelf', slogan: 'shelf', board: 'shelf',
    sign: 'neon', hustle: 'neon', kombucha: 'bar', espresso: 'bar', barista: 'bar', machine: 'bar', fridge: 'bar',
    founder: 'booth', pitch: 'booth', phone: 'booth', deal: 'gong', mallet: 'gong', pizza: 'entrance', biscuit: 'dog', owl: 'owl', plant: 'plants', wall: 'plants',
    beam: 'ceiling', bulb: 'ceiling', duct: 'ceiling', napkin: 'desk', cup: 'desk', bottle: 'desk', rules: 'desk', charger: 'socket',
  },
};

// the drums slip a little when a test fails, and register cleanly for a beat on a pass
const OFF = [[0, 0], [1.4, -1.0], [-1.1, 0.8]];

export default {
  name: 'Co-working space',
  antialias: false,
  shots: SHOTS,
  // async: the set yields between its parts, so a cold build never blocks the page for long
  async build(scene, { screenTexture, renderer, portrait, yield: y }) {
    const R = await buildCoworking(scene, screenTexture, { portrait }, y);
    SETS.set(renderer, R);
    return R;
  },
  createPipeline(renderer) {
    const pipe = new RisoPipeline(renderer, { off: OFF.map(o => [...o]) });
    const R = SETS.get(renderer);
    if (R) { R.pipe = pipe; pipe.occluderLayer = OCCLUDER_LAYER; }
    return pipe;
  },
  update(R, t, dt, info) {
    updateCoworking(R, t, dt, info);
    const pipe = R.pipe; if (!pipe) return;
    pipe.opts.exposure += ((R.exposure || 1) - pipe.opts.exposure) * Math.min(1, dt * 2);
    // registration: a failure knocks the pink and yellow drums out by a couple of pixels (one smooth
    // jolt and settle), a pass pulls everything into register for a moment
    let slip = 1, jolt = 0;
    if (R.failT != null && t - R.failT < 1.6) { const k = (t - R.failT) / 1.6; jolt = Math.sin(Math.min(1, k * 5) * Math.PI / 2) * (1 - k) * (1 - k); }
    if (R.passT != null && t - R.passT < 3.2) { const k = (t - R.passT) / 3.2; slip = 1 - Math.sin(Math.min(1, k * 2.5) * Math.PI / 2) * (1 - k * k) * 0.85; }
    const u = pipe.printMat.uniforms;
    u.off1.value.set((OFF[1][0] + jolt * 2.2) * slip, -(OFF[1][1] - jolt * 1.4) * slip);
    u.off2.value.set((OFF[2][0] - jolt * 1.6) * slip, -(OFF[2][1] + jolt * 1.8) * slip);
  },
  // blinking off: nothing here blinks anyway (the neon is steady, its brown-out on a failure is one
  // smooth dip); the espresso bubble stops shaking. Bulb sway, steam, the dog and the people stay.
  setMotion(R, { blinking }, ctx) { R.steady = !blinking; if (ctx?.stage) R.stage = ctx.stage; },
  // low: smaller internal picture (in the pipeline), no sun shadow pass (day), desk bulb map 1024 → 512
  setQuality(R, level, ctx) {
    const low = level === 'low';
    if (ctx?.stage) R.stage = ctx.stage;
    R.sun.shadow.mapSize.setScalar(2048); R.sun.shadow.map?.dispose(); R.sun.shadow.map = null;
    R.sunShadow = !low; R.sun.castShadow = R.sunShadow; shadowOn(R.sun, R.state.tod !== 'night');   // low: no sun shadow pass at all
    R.key.shadow.mapSize.setScalar(low ? 512 : 1024); R.key.shadow.map?.dispose(); R.key.shadow.map = null;
  },
  setState: applyState,
  getState: (R) => ({ cans: R.state.cans, butts: R.state.butts, droop: R.state.droop, smoking: R.state.smoking }),
  setTimeOfDay,
  events: {
    knock: (R, stage) => { R.stage = stage; gong(R); },          // the night owl bangs the gong: a deal closed (a free trial)
    gong: (R, stage) => { R.stage = stage; gong(R); },
    dog: (R, stage) => { R.stage = stage; dogSniff(R); playSfx(stage, 'dog_sniff', 0.9, 3.6); },        // Biscuit trots across to the night owl, sits by the stool, gets a pat
    pitch: (R) => pitch(R),                                       // the booth light comes on: a founder rehearsing "Uber, but for kombucha"
    espresso: (R) => espresso(R),                                 // the espresso machine screams (steam burst, SKREEEEE), the owl jumps
    socket: (R, stage) => { R.stage = stage; socket(R); },          // "mind if I share your socket?" → plugs in
    pizza: (R) => pizza(R),                                       // the community manager: FREE PIZZA (from the 6pm mixer)
    bossMessage: (R) => bossMessage(R),                           // Biscuit's head comes up, ears perk
    failure: (R) => failure(R),                                   // the neon browns out, the drums slip, Biscuit's ears go down
    success: (R) => success(R),                                   // the bulbs swell, the print snaps into register, tail wag
  },
  idle: [
    { name: 'gong', says: 'someone bangs the sales gong', shot: 'gong', sfx: 'gong', weight: 3, work: true },
    { name: 'dog', says: 'the office dog comes over', shot: 'owl', sfx: null, weight: 3, react: 'dog' },   // the event plays dog_sniff on arrival and holds the eyes on the owl's corner
    { name: 'bark', says: 'the office dog barks', shot: 'owl', sfx: 'dog_bark', weight: 0.6, every: 900, react: 'dog', reactOptional: true }, // Biscuit, somewhere behind the owl
    { name: 'pitch', says: 'a founder rehearses a pitch', shot: 'booth', sfx: 'muffled_voice', weight: 2 },
    { name: 'espresso', says: 'the espresso machine screams', shot: 'bar', sfx: 'espresso_hiss', weight: 2, work: true },
    // people walking in (the pizza, the socket): at most once in ten minutes each, and only a while into a wait
    { name: 'pizza', says: 'free pizza at the entrance', shot: 'entrance', sfx: 'handbell', weight: 1, every: 600, after: 180 },
    { name: 'socket', says: 'someone borrows your socket', shot: 'socket', sfx: null, weight: 1, every: 600, after: 120 },   // a stranger comes over to share the socket
  ],
  // what the dev's eyes wander to in a long wait (words resolved to the rig's shots)
  lookAt: ['hustle', 'biscuit', 'kombucha', 'whiteboard', 'plant', 'deal'],
  // from the shared catalogue: the knock is the gong, cans are kombucha bottles, crushing one is a napkin; no smoking
  sfxMap: { knock: 'gong', can_open: 'bottle_pop', can_crush: null, lighter: null, exhale: null },
  // a co-working space counts as an office: the front desk rings its bell for a delivery
  place: 'office',
  arrival: { name: 'delivery', shot: 'entrance', sfx: 'handbell' },
  ambience: { afterhours_hvac: 0.5, amb_room: 0.5, amb_traffic: 0.25, amb_cafe: 0.4 }, // amb_cafe: the café's murmur
  laptopTheme: {
    bg0: '#1b2660', bg1: '#2f5fb3', hill: '#26489a', bar: '#121a44',
    accent: '#ff7ab8', pink: '#ff7ab8', yellow: '#ffd84a',
  },
};
