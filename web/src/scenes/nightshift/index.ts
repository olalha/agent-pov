// Night shift: a pixel-3D rented room at night. The reference scene.
import * as THREE from 'three';
import { buildRoom, updateRoom, setTimeOfDay, applyRoomState } from './room.ts';
import type { NightRoom } from './room.ts';
import { PixelPipeline, NIGHT_PALETTE, NIGHT_LOOK } from '../../pixel.ts';
import type { Anchors, QualityLevel, SceneModule } from '../types.ts';

// screen centre is around (0, 0.867, -0.262)
// hfov = [landscape, portrait] horizontal field of view in degrees
export const SHOTS: Anchors = {
  // portrait: the screen is ~90 % of the frame width, so the 1.5 cm bezel shows on both sides
  locked:  { pos: [0, 1.02, 0.2],  look: [0, 0.862, -0.262], hfov: [50, 39], lookP: [0, 0.82, -0.262] },
  // leaned back: window at the left edge (portrait too), lamp + cans + ashtray, laptop right of centre
  back:    { pos: [0.22, 1.12, 0.78], look: [-0.32, 0.9, -0.6], hfov: [70, 60], posP: [0.12, 1.24, 0.66], lookP: [-0.39, 1.02, -0.48] },
  window:  { pos: [-0.05, 1.18, 0.6], look: [-1.2, 1.3, 0.02], hfov: [62, 58] },
  door:    { pos: [0.05, 1.15, 0.5], look: [1.2, 0.56, 0.92], hfov: [80, 62], lookP: [1.2, 0.89, 0.9] },
  // at night only lit things: 'shelf' is the lamp, its glow on the wall and the shelf's edge above,
  // the clock with the neon's pink wash on the wall under it
  shelf:   { pos: [0.02, 1.15, 0.6], look: [-0.38, 1.25, -0.6], hfov: [56, 62] },
  clock:   { pos: [-0.04, 1.15, 0.6], look: [-0.8, 1.62, -0.6], hfov: [58, 62] },
  desk:    { pos: [0, 1.15, 0.5],   look: [-0.25, 0.74, -0.1],  hfov: [56, 44], lookP: [-0.2, 0.855, -0.2] },
  // up and left: the top of the window (city lights, rain) and the ceiling over it
  ceiling: { pos: [0, 1.1, 0.75],   look: [-1.15, 1.95, 0.05], hfov: [70, 78] },
  // the wall behind the laptop in the screen's halo: BURN DOWN sheet, sticky notes, the beach photo
  poster:  { pos: [0.05, 1.18, 0.6], look: [0.14, 1.2, -0.6],   hfov: [46, 52] },
  // the right of the room (a look around while waiting goes both ways): the pizza box at the desk's right end in
  // the screen's spill; the HANG IN THERE poster and the framed photo on the back wall's right; the gig poster on
  // the door wall, in the window's city light at night
  pizza:   { pos: [0.08, 1.16, 0.55], look: [0.6, 0.8, -0.32],  hfov: [56, 52] },
  photo:   { pos: [0.06, 1.18, 0.6],  look: [0.72, 1.38, -0.6], hfov: [52, 56] },
  gig:     { pos: [0.1, 1.18, 0.6],   look: [1.19, 1.42, 0.22], hfov: [60, 62] },
};

// pixel size is in css px: the low-res target follows the canvas size
// (low quality: chunkier pixels, 4 css px instead of 3, 3 instead of 2.25 on phones)
class NightPipeline extends PixelPipeline {
  coarse = 1; lastPs = 0; pixelSize: number;
  constructor(renderer: THREE.WebGLRenderer) {
    // the whole look goes to the pipeline (dither, outlines, glow, lcd, grain…)
    const { pixelSize, ...look } = NIGHT_LOOK;
    super(renderer, { ...look, palette: NIGHT_PALETTE, levels: 0 });
    this.pixelSize = pixelSize;
  }
  setQuality(level: QualityLevel): void { this.coarse = level === 'low' ? 4 / 3 : 1; }
  renderSize(): [number, number] { return [this.opts.lowWidth, this.opts.lowHeight]; }
  // css px per art pixel, when whole: the page sizes the stage to a multiple of it (crisp pixels)
  pixelSnap(): number { return Number.isInteger(this.lastPs) ? this.lastPs : 0; }
  setSize(w: number, h: number): void {
    const base = this.pixelSize * (w < 600 ? 0.75 : 1);
    // chunkier only down to the 160×120 floor, so pixels stay square on a small phone
    const ps = this.coarse > 1 ? Math.max(base, Math.min(base * this.coarse, w / 160, h / 120)) : base;
    this.lastPs = ps;
    const lw = Math.max(160, Math.round(w / ps)), lh = Math.max(120, Math.round(h / ps));
    if (lw !== this.opts.lowWidth || lh !== this.opts.lowHeight) this.applyOptions({ lowWidth: lw, lowHeight: lh });
    super.setSize(w, h);
  }
}

const nightshift: SceneModule<NightRoom> = {
  name: 'Rented room',
  shots: SHOTS,
  alias: {},
  // async: the room yields between its parts, so a cold build never blocks the page for long
  build(scene, { screenTexture, yield: y }) { return buildRoom(scene, screenTexture, y); },
  createPipeline(renderer) { return new NightPipeline(renderer); },
  update(R, t, dt, { clock, glow }) {
    if (R.steady) { R.city.neon = 1; R.city.neonT = 1; }   // the sign holds (its flicker timer never runs out)
    updateRoom(R, t, dt, clock);
    if (R.steady) R.routerLed.material.color.set(0x3aff6a);
    R.screenLight.color.lerp(new THREE.Color(glow), 0.15);
  },
  // low: the window light's shadow map at half size (the big pixels hide it)
  setQuality(R, level) { R.windowLight.shadow.mapSize.setScalar(level === 'low' ? 512 : 1024); },
  // blinking off: the neon sign stays lit, the router LED stays on (rain, smoke and the ember stay)
  setMotion(R, { blinking }) { R.steady = !blinking; },
  setState: applyRoomState,
  getState: (R) => ({ ...R.state }),
  setTimeOfDay,
  events: {
    knock: (R, stage) => { (R.knock || (() => {}))(R, stage.t); },
  },
  // the neighbours upstairs (a thump through the ceiling) happen only with the dev's reaction to them
  idle: [
    { name: 'upstairs', says: 'a thump from the flat upstairs', shot: 'ceiling', sfx: 'upstairs', weight: 1, every: 900, react: 'upstairs' },
    { name: 'gust', says: 'rain gusting at the window', shot: 'window', sfx: 'rain_gust', weight: 0.8, every: 420, work: true }, // rain thrown at the window
  ],
  // a rented room: home. The food comes up the stairs and knocks
  place: 'home',
  arrival: { name: 'knock', shot: 'door', sfx: 'knock', lead: { sfx: 'steps_door', s: 2.6 } },
  // what the dev's eyes wander to in a long wait (words resolved to the rig's shots)
  lookAt: ['rain', 'plant', 'neon', 'can'],
  ambience: { amb_room: 0.8, amb_rain: 0.9, amb_traffic: 0.45, amb_fan: 0.25, amb_neon: 0.35 }, // amb_neon: the neon sign's buzz
};
export default nightshift;
