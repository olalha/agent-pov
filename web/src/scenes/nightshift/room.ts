// The night-shift room: simple geometry, toon materials, canvas textures.
// Units are metres. Desk against the back wall (z = -0.6); the dev sits at z ≈ 0.5.
// Window in the left wall (x = -1.2), door in the right wall (x = +1.2).
//
// API (the night-shift scene wraps it):
//   buildRoom(scene, screenTexture, yield?) -> Promise<R>
//   applyRoomState(R, { cans, butts, droop, smoking })
//   setTimeOfDay(R, scene, 'night' | 'dawn' | 'day' | 'evening')
//   updateRoom(R, t, dt, clockDate)
//   knock(R, t)  (also R.knock): someone is at the door — their feet shadow the hallway
//                light under it, the door rattles three times right away (KNOCK_TIMES,
//                s after t: fire the knock sound together with knock()), they shift their
//                weight, then walk off along the strip. t = the clock updateRoom gets.
//                Returns the duration (KNOCK_DUR, ~2.8 s).
// R fields: city, door (a Group), doorGap, doorSpill, feet, hallLight, screenLight (key
//   light, colour follows the screen), screenSpill + screenHalo (copy screenLight's colour
//   each frame), lamp, windowLight, neonLight, neonWash, hemi, smoke, ember, emberGlow,
//   glassRain, cans, butts, leaves, blind, lid, screen.
// Lighting: the screen is the cool key (a spot out of the panel toward the keyboard, desk,
// dev and, faintly, the door; it red-washes the room on errors), a short spill onto the
// nearest cans, and a screen-shaped glow painted on the wall behind the lid (wallGlow);
// the lamp is a warm pool on the desk; the window throws the city light, with the
// mullion's shadow, across the door; the neon outside gives a pink rim from the left.
// Two shadow maps only (lamp 512, window 1024).
import * as THREE from 'three';
import { SCREEN_LAYER, FX_LAYER } from '../../pixel.ts';
import type { RoomState, Tod } from '../types.ts';
import { calendarPage, drawCalendar, pageKey } from './calendar.ts';

type Mat = THREE.Material | THREE.Material[];
type Glow = THREE.Group & { setLevel(k: number): void; userData: { color: THREE.Color; base: { mul: number; add: number } } };
type ShaderMesh = THREE.Mesh<THREE.BufferGeometry, THREE.ShaderMaterial>;
type BasicMesh = THREE.Mesh<THREE.BufferGeometry, THREE.MeshBasicMaterial>;
/** The room's handle: everything updateRoom, setTimeOfDay and applyRoomState touch. */
export interface NightRoom {
  revealMat: THREE.MeshToonMaterial; city: CityView; sunBeam: SunBeam; glassRain: GlassRain; neonWash: Glow; blind: THREE.Group;
  door: THREE.Group; feet: { value: THREE.Vector4 }; doorGap: ShaderMesh; doorSpill: ShaderMesh;
  screen: THREE.Mesh; lid: THREE.Group; lampBulb: BasicMesh; cans: THREE.Mesh[]; canSlots: number[][]; butts: THREE.Group[];
  ember: BasicMesh; emberGlow: THREE.Sprite; smoke: Smoke; leaves: THREE.Mesh[]; routerLed: BasicMesh; hourHand: THREE.Mesh; minHand: THREE.Mesh;
  /** The wall calendar's page (calendar.ts) and the day it shows. */
  calendar: THREE.CanvasTexture; calendarDay: number;
  hemi: THREE.HemisphereLight; lamp: THREE.SpotLight; screenLight: THREE.SpotLight; screenSpill: THREE.SpotLight; screenHalo: Glow;
  windowLight: THREE.DirectionalLight; neonLight: THREE.PointLight; hallLight: THREE.PointLight;
  deskTopY: number; hallBase: number; knockT0: number; knock: (R: NightRoom, t: number) => number;
  state: RoomState & { tod: Tod }; doorX?: number; neonBase?: number;
  /** Blinking off: the sign and the LED hold steady (index.ts). */
  steady?: boolean;
}

const rnd = mulberry(7);
function mulberry(a: number) { return () => { a |= 0; a = a + 0x6D2B79F5 | 0; let t = Math.imul(a ^ a >>> 15, 1 | a); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; }; }

// toon ramp over N·L in [-1, 1]: faces turned away get nothing (no wrap-around haze),
// then three lit bands. Ambient (hemi) fills the shadow sides.
function gradientMap() {
  const vals = [0, 0, 0, 0, 80, 160, 220, 255];
  const data = new Uint8Array(vals.length * 4);
  vals.forEach((v, i) => data.set([v, v, v, 255], i * 4));
  const t = new THREE.DataTexture(data, vals.length, 1, THREE.RGBAFormat);
  t.minFilter = t.magFilter = THREE.NearestFilter; t.needsUpdate = true;
  return t;
}
const GRAD = gradientMap();
const toon = (color: THREE.ColorRepresentation, extra: THREE.MeshToonMaterialParameters = {}) => new THREE.MeshToonMaterial({ color, gradientMap: GRAD, ...extra });

function canvasTex(w: number, h: number, draw: (g: CanvasRenderingContext2D, w: number, h: number) => void, { repeat = null as [number, number] | null, nearest = true } = {}): THREE.CanvasTexture {
  const c = document.createElement('canvas'); c.width = w; c.height = h;
  const g = c.getContext('2d')!; draw(g, w, h);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  if (nearest) { t.magFilter = THREE.NearestFilter; t.minFilter = THREE.NearestFilter; t.generateMipmaps = false; }
  if (repeat) { t.wrapS = t.wrapT = THREE.RepeatWrapping; t.repeat.set(...repeat); }
  t.userData.canvas = c; t.userData.ctx = g;
  return t;
}

function box(w: number, h: number, d: number, mat: Mat, x: number, y: number, z: number, parent: THREE.Object3D): THREE.Mesh {
  const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat);
  m.position.set(x, y, z); m.castShadow = true; m.receiveShadow = true;
  parent.add(m); return m;
}
function cyl(rt: number, rb: number, h: number, mat: Mat, x: number, y: number, z: number, parent: THREE.Object3D, seg = 12): THREE.Mesh {
  const m = new THREE.Mesh(new THREE.CylinderGeometry(rt, rb, h, seg), mat);
  m.position.set(x, y, z); m.castShadow = true; m.receiveShadow = true;
  parent.add(m); return m;
}
function plane(w: number, h: number, mat: Mat, parent: THREE.Object3D): THREE.Mesh { const m = new THREE.Mesh(new THREE.PlaneGeometry(w, h), mat); m.receiveShadow = true; parent.add(m); return m; }

// ---------- textures ----------
function floorTex() {
  // two-tone planks with dark seams: reads as floorboards without per-pixel noise
  return canvasTex(64, 64, (g, w, h) => {
    for (let y = 0; y < h; y += 8) {
      g.fillStyle = (y / 8) % 2 ? '#5a4632' : '#524030'; g.fillRect(0, y, w, 8);
      g.fillStyle = '#2a2018'; g.fillRect(0, y, w, 1);
      g.fillRect((y * 23) % w, y, 1, 8);
    }
  }, { repeat: [4, 5] });
}
function stainTex() {
  // one damp stain for the ceiling corner: hard-edged rings, not a soft blob
  return canvasTex(48, 32, (g) => {
    g.fillStyle = 'rgba(0,0,0,0)'; g.clearRect(0, 0, 48, 32);
    const ring = (r: number, a: number) => { g.fillStyle = `rgba(92,70,40,${a})`; g.beginPath(); g.ellipse(26, 0, r * 1.5, r, 0, 0, Math.PI * 2); g.fill(); };
    ring(22, 0.35); ring(15, 0.3); ring(8, 0.25);
  });
}
function posterTex() {
  return canvasTex(48, 64, (g, w, h) => {
    g.fillStyle = '#1d2b3a'; g.fillRect(0, 0, w, h);
    g.fillStyle = '#e8b04a'; g.beginPath(); g.arc(24, 26, 13, 0, Math.PI * 2); g.fill();
    g.fillStyle = '#1d2b3a'; g.fillRect(0, 26, w, 2); g.fillRect(0, 31, w, 2); g.fillRect(0, 36, w, 3);
    g.fillStyle = '#c44a5c'; g.fillRect(0, 44, w, 20);
    g.fillStyle = '#f3e7cf'; g.font = 'bold 9px monospace'; g.fillText('HANG IN', 6, 53); g.fillText('THERE', 11, 62);
    g.fillStyle = '#8a7f68'; g.beginPath(); g.moveTo(w, 0); g.lineTo(w - 9, 0); g.lineTo(w, 8); g.fill(); // torn corner
  });
}
function gigPosterTex() {
  // a gig poster by the door: big shapes, few colours, so it survives the palette
  return canvasTex(32, 48, (g, w, h) => {
    g.fillStyle = '#e9dfc4'; g.fillRect(0, 0, w, h);
    g.fillStyle = '#ff5f8f'; g.fillRect(0, 0, w, 20);
    g.fillStyle = '#1b1829'; g.beginPath(); g.arc(16, 20, 10, Math.PI, 0); g.fill();
    g.fillRect(4, 26, 24, 3); g.fillRect(4, 32, 18, 3); g.fillRect(4, 38, 22, 2);
    g.fillStyle = '#1b1829'; g.font = 'bold 7px monospace'; g.fillText('NULL', 2, 9);
  });
}
function canTex(base: string, stripe: string, text: string) {
  return canvasTex(32, 32, (g, w, h) => {
    g.fillStyle = base; g.fillRect(0, 0, w, h);
    g.fillStyle = stripe; g.fillRect(0, 10, w, 9);
    g.fillStyle = '#ffffff'; g.font = 'bold 7px monospace'; g.fillText(text, 2, 17);
    g.fillStyle = 'rgba(255,255,255,0.35)'; g.fillRect(4, 0, 2, h);
  });
}
function clockTex() {
  return canvasTex(64, 64, (g) => {
    g.fillStyle = '#e9e2cf'; g.beginPath(); g.arc(32, 32, 31, 0, Math.PI * 2); g.fill();
    g.fillStyle = '#222'; for (let i = 0; i < 12; i++) { const a = i / 12 * Math.PI * 2; g.fillRect(32 + Math.sin(a) * 26 - 1, 32 - Math.cos(a) * 26 - 1, 3, 3); }
  }, { nearest: false });
}
function stickyTex(color: string, lines: string[]) {
  return canvasTex(32, 32, (g) => {
    g.fillStyle = color; g.fillRect(0, 0, 32, 32);
    g.fillStyle = '#2a2a3a'; g.font = '6px monospace';
    lines.forEach((l, i) => g.fillText(l, 2, 8 + i * 7));
  });
}
function pizzaTex() {
  return canvasTex(32, 32, (g) => {
    g.fillStyle = '#c9a477'; g.fillRect(0, 0, 32, 32);
    g.fillStyle = '#b0352c'; g.font = 'bold 8px monospace'; g.fillText('PIZZA', 3, 14);
    g.fillStyle = 'rgba(90,50,20,0.5)'; g.beginPath(); g.arc(22, 22, 6, 0, Math.PI * 2); g.fill();
  });
}
// 3×5 pixel font for signs that must read at phone size (one canvas px = one font px)
const FONT: Record<string, string> = {
  A: '010101111101101', C: '011100100100011', D: '110101101101110', E: '111100110100111', I: '111010010010111',
  N: '101111111101101', O: '010101101101010', R: '110101110101101', T: '111010010010010', U: '101101101101111',
  2: '110001010100111', ' ': '000000000000000',
};
function pixelText(g: CanvasRenderingContext2D, text: string, x: number, y: number, color: string) {
  g.fillStyle = color;
  [...text].forEach((ch, i) => { const b = FONT[ch] || FONT[' ']!; for (let k = 0; k < 15; k++) if (b[k] === '1') g.fillRect(x + i * 4 + (k % 3), y + Math.floor(k / 3), 1, 1); });
}
function noticeTex() {
  // the landlord's A3 notice: RENT / DUE, a rule, and a red 2ND NOTICE stamp
  return canvasTex(24, 34, (g) => {
    g.fillStyle = '#f2ecdc'; g.fillRect(0, 0, 24, 34);
    g.fillStyle = 'rgba(235,225,150,0.9)'; g.fillRect(0, 0, 6, 2); g.fillRect(18, 0, 6, 2);  // tape
    pixelText(g, 'RENT', 5, 3, '#1b1829'); pixelText(g, 'DUE', 7, 9, '#1b1829');
    g.fillStyle = '#75675a'; g.fillRect(3, 15, 18, 1);
    g.fillStyle = '#c8302a'; g.fillRect(0, 18, 24, 1); g.fillRect(0, 32, 24, 1);
    pixelText(g, '2ND', 7, 20, '#c8302a'); pixelText(g, 'NOTICE', 1, 26, '#c8302a');
  });
}
function doorTex() {
  // four panels drawn, not modelled: thin raised edges alias into dashes at grazing angles
  return canvasTex(64, 160, (g, w, h) => {
    g.fillStyle = '#b3ad96'; g.fillRect(0, 0, w, h);
    for (const [x, y, pw, ph] of [[7, 8, 22, 62], [35, 8, 22, 62], [7, 84, 22, 66], [35, 84, 22, 66]]) {
      g.fillStyle = '#8a846e'; g.fillRect(x, y, pw, ph);            // shadowed groove
      g.fillStyle = '#c4bea6'; g.fillRect(x + 1, y + 1, pw - 1, ph - 1); // lit bevel
      g.fillStyle = '#aaa48c'; g.fillRect(x + 2, y + 2, pw - 3, ph - 3); // panel field
    }
  });
}
function keyboardTex() {
  // keycaps with dark gaps, a space bar: reads as a keyboard when the screen lights it
  return canvasTex(60, 22, (g) => {
    g.fillStyle = '#121318'; g.fillRect(0, 0, 60, 22);
    g.fillStyle = '#3a3d48';
    for (let r = 0; r < 4; r++) for (let c = 0; c < 15; c++) { const off = r % 2 ? 2 : 0; if (off + c * 4 + 3 <= 60) g.fillRect(off + c * 4, 1 + r * 4, 3, 3); }
    g.fillRect(14, 17, 30, 3);
    g.fillRect(2, 17, 10, 3); g.fillRect(46, 17, 12, 3);
  });
}

// The city outside: drawn per frame (lit windows, flickering neon, rain).
interface Win { x: number; y: number; on: boolean; warm: boolean }
class CityView {
  w: number; h: number; tex: THREE.CanvasTexture; g: CanvasRenderingContext2D;
  buildings: Array<{ x: number; w: number; h: number; shade: number; wins: Win[] }>;
  drops: Array<{ x: number; y: number; v: number }>;
  neon: number; neonT = 0; tod: Tod; rain: boolean;
  constructor() {
    this.w = 96; this.h = 80;
    this.tex = canvasTex(this.w, this.h, () => {});
    this.g = this.tex.userData.ctx;
    this.buildings = [];
    let x = -4;
    while (x < this.w) {
      const bw = 10 + Math.floor(rnd() * 16), bh = 20 + Math.floor(rnd() * 45);
      const wins: Win[] = [];
      for (let wy = this.h - bh + 4; wy < this.h - 2; wy += 5) for (let wx = x + 2; wx < x + bw - 2; wx += 4) wins.push({ x: wx, y: wy, on: rnd() < 0.3, warm: rnd() < 0.7 });
      this.buildings.push({ x, w: bw, h: bh, shade: 14 + Math.floor(rnd() * 14), wins });
      x += bw + Math.floor(rnd() * 3);
    }
    this.drops = Array.from({ length: 40 }, () => ({ x: rnd() * this.w, y: rnd() * this.h, v: 18 + rnd() * 20 }));
    this.neon = 1; this.tod = 'night'; this.rain = true;
  }
  update(_t: number, dt: number, tod: Tod) {
    const g = this.g, W = this.w, H = this.h;
    const sky = ({ night: ['#0b1030', '#1f2450'], dawn: ['#3b3554', '#b57d7d'], day: ['#8d99a6', '#c7ccd0'], evening: ['#3a2c52', '#e0784a'] } as Record<string, [string, string]>)[tod] || ['#0b1030', '#1f2450'];
    const gr = g.createLinearGradient(0, 0, 0, H); gr.addColorStop(0, sky[0]); gr.addColorStop(1, sky[1]);
    g.fillStyle = gr; g.fillRect(0, 0, W, H);
    const dark = tod === 'night' || tod === 'evening';
    // occasionally a window switches
    if (rnd() < dt * 0.6) { const b = this.buildings[Math.floor(rnd() * this.buildings.length)]!; const w = b.wins[Math.floor(rnd() * b.wins.length)]; if (w) w.on = !w.on; }
    for (const b of this.buildings) {
      const s = dark ? b.shade : b.shade * 4;
      g.fillStyle = `rgb(${s},${s},${s + 10})`; g.fillRect(b.x, H - b.h, b.w, b.h);
      for (const w of b.wins) {
        if (dark && w.on) { g.fillStyle = w.warm ? '#ffcf6a' : '#9fd6ff'; g.fillRect(w.x, w.y, 2, 2); }
        else if (!dark) { g.fillStyle = 'rgba(40,50,60,0.5)'; g.fillRect(w.x, w.y, 2, 2); }
      }
    }
    // neon sign on the nearest building: flickers, sometimes dies for a beat
    this.neonT = (this.neonT || 0) - dt;
    if (this.neonT <= 0) { this.neon = rnd() < 0.12 ? 0 : 1; this.neonT = this.neon ? 0.2 + rnd() * 3 : 0.05 + rnd() * 0.25; }
    if (dark) {
      g.fillStyle = this.neon ? '#ff5f8f' : '#4a2030';
      g.font = 'bold 9px monospace'; g.fillText('24H', 30, 30);
      g.fillStyle = this.neon ? '#ff8fb0' : '#4a2030'; g.fillText('PHO', 30, 40);
    }
    if (this.rain) {
      g.fillStyle = dark ? 'rgba(160,190,230,0.55)' : 'rgba(230,235,240,0.6)';
      for (const d of this.drops) { d.y += d.v * dt; if (d.y > H) { d.y = -4; d.x = rnd() * W; } g.fillRect(Math.floor(d.x), Math.floor(d.y), 1, 3); }
    }
    this.tex.needsUpdate = true;
  }
}

// Smoke from the cigarette: one thin thread that wavers and widens as it rises.
// Two crossed ribbons (so it has width from any side), vertex alpha fades it out.
// On FX_LAYER: drawn in the colour pass only (no outline, never cuts the screen mask).
class Smoke {
  origin: THREE.Vector3; on = true; level = 1; N = 30; len = 0.3;
  ribbons: Array<{ m: THREE.Mesh; pos: Float32Array; col: Float32Array; axis: number }>;
  constructor(origin: THREE.Vector3, parent: THREE.Object3D) {
    this.origin = origin.clone(); this.on = true; this.level = 1;
    this.N = 30; this.len = 0.3;
    this.ribbons = [0, 1].map((axis) => {
      const n = this.N + 1;
      const pos = new Float32Array(n * 6), col = new Float32Array(n * 8);
      const idx: number[] = [];
      for (let i = 0; i < this.N; i++) { const a = i * 2; idx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2); }
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
      g.setAttribute('color', new THREE.BufferAttribute(col, 4));
      g.setIndex(idx);
      const m = new THREE.Mesh(g, new THREE.MeshBasicMaterial({ vertexColors: true, transparent: true, depthWrite: false, side: THREE.DoubleSide }));
      m.frustumCulled = false; m.layers.set(FX_LAYER); parent.add(m);
      return { m, pos, col, axis };
    });
    this.update(0, 0);
  }
  update(t: number, dt: number) {
    const o = this.origin;
    this.level += ((this.on ? 1 : 0) - this.level) * Math.min(1, dt * 2.5);
    for (const r of this.ribbons) {
      for (let i = 0; i <= this.N; i++) {
        const k = i / this.N, h = k * this.len;
        const amp = 0.004 + 0.012 * k + 0.045 * k * k;
        const x = o.x + Math.sin(t * 1.4 - h * 26) * amp + Math.sin(t * 0.33 + h * 9) * 0.03 * k + Math.sin(t * 2.3 - h * 58) * 0.012 * k;
        const z = o.z + Math.cos(t * 1.1 - h * 20) * amp * 0.8;
        const y = o.y + 0.004 + h;
        const w = 0.0016 + 0.009 * k * k;
        const dx = r.axis === 0 ? w : 0, dz = r.axis === 1 ? w : 0;
        r.pos.set([x - dx, y, z - dz, x + dx, y, z + dz], i * 6);
        const a = this.level * 0.36 * Math.min(1, k * 14) * Math.pow(1 - k, 2.4);
        r.col.set([0.42, 0.45, 0.55, a, 0.42, 0.45, 0.55, a], i * 8);
      }
      r.m.geometry.attributes.position.needsUpdate = true;
      r.m.geometry.attributes.color.needsUpdate = true;
    }
  }
}

// Hallway light under the door: the bright gap + a short warm fan on the floor.
// Feet in the hallway cut dark gaps into both (uniform `feet`: u of each foot across
// the door width, 0..1, and how solid each shadow is).
const GAP_VERT = /* glsl */`
varying vec3 vW;
void main() { vec4 w = modelMatrix * vec4(position, 1.0); vW = w.xyz; gl_Position = projectionMatrix * viewMatrix * w; }`;
const GAP_FRAG = /* glsl */`
uniform vec4 feet;      // uA, uB, solidA, solidB
uniform vec3 warm;
uniform float level;
uniform vec4 door;      // z0, z1, wall x, fan depth
uniform float isFloor;
varying vec3 vW;
float foot(float u, float c, float w) { return 1.0 - smoothstep(w * 0.8, w, abs(u - c)); }
void main() {
  float u = (vW.z - door.x) / (door.y - door.x);
  float v = isFloor > 0.5 ? clamp((door.z - vW.x) / door.w, 0.0, 1.0) : 0.0;
  float fw = 0.09 * (1.0 + v * 2.4);                          // shadows widen into the room: wedges
  float sh = max(foot(u, feet.x, fw) * feet.z, foot(u, feet.y, fw) * feet.w);
  float inside = smoothstep(-0.02, 0.03, u) * smoothstep(1.02, 0.97, u);
  float k = 1.0;
  if (isFloor > 0.5) {
    float dist = door.z - vW.x;                                 // metres from the door
    float spread = 0.03 + v * 0.12;                             // the fan widens away from the door
    float side = smoothstep(-spread, 0.04, u) * smoothstep(1.0 + spread, 0.96, u);
    k = side * (exp(-dist / 0.03) * 1.5 + pow(1.0 - v, 1.6) * 0.4);
  } else k = inside;
  gl_FragColor = vec4(warm * level * k * (1.0 - sh), 1.0);
}`;

// Light painted onto a wall: a soft rounded-rectangle falloff (p→∞ is a rectangle, 2 an
// ellipse). Two blends: 'mul' brightens what's already there (keeps the contrast of notes
// and posters), 'add' lifts the dark wall itself. On FX_LAYER: colour pass only.
const GLOW_VERT = /* glsl */`
varying vec2 vP;
void main() { vP = position.xy; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`;
const GLOW_FRAG = /* glsl */`
uniform vec3 color;
uniform float amt;
uniform vec2 centre;
uniform vec2 radius;
uniform float p;
varying vec2 vP;
void main() {
  vec2 q = abs(vP - centre) / radius;
  float d = pow(pow(q.x, p) + pow(q.y, p), 1.0 / p);
  float f = pow(clamp(1.0 - d, 0.0, 1.0), 1.4);
  gl_FragColor = vec4(color * amt * f, 1.0);
}`;
function wallGlow(parent: THREE.Object3D, w: number, h: number, { centre = [0, 0] as [number, number], radius = [0.5, 0.3] as [number, number], p = 2.6, mul = 2, add = 0.03, color = 0xffffff as THREE.ColorRepresentation } = {}): Glow {
  const col = new THREE.Color(color);
  const mk = (blend: 'mul' | 'add', amt: number) => {
    const mat = new THREE.ShaderMaterial({
      vertexShader: GLOW_VERT, fragmentShader: GLOW_FRAG, transparent: true, depthWrite: false,
      uniforms: { color: { value: col }, amt: { value: amt }, centre: { value: new THREE.Vector2(...centre) }, radius: { value: new THREE.Vector2(...radius) }, p: { value: p } },
    });
    if (blend === 'mul') Object.assign(mat, { blending: THREE.CustomBlending, blendEquation: THREE.AddEquation, blendSrc: THREE.DstColorFactor, blendDst: THREE.OneFactor });
    else mat.blending = THREE.AdditiveBlending;
    const m = new THREE.Mesh(new THREE.PlaneGeometry(w, h), mat);
    m.layers.set(FX_LAYER); m.renderOrder = blend === 'mul' ? 2 : 1; parent.add(m);
    return m;
  };
  const g = new THREE.Group() as Glow; parent.add(g);
  const lo = mk('add', add), hi = mk('mul', mul); g.add(lo); g.add(hi);
  g.userData = { color: col, base: { mul, add } };
  g.setLevel = (k) => { lo.material.uniforms.amt!.value = add * k; hi.material.uniforms.amt!.value = mul * k; };
  return g;
}

// Rain on the glass: drops that hang, then slide down leaving a trail.
class GlassRain {
  n: number; tex: THREE.CanvasTexture; g: CanvasRenderingContext2D; on = true;
  drops: Array<{ x: number; y: number; wait: number; v: number; trail: number }>;
  constructor() {
    this.n = 64;
    this.tex = canvasTex(this.n, this.n, () => {});
    this.g = this.tex.userData.ctx;
    this.drops = Array.from({ length: 18 }, () => ({ x: Math.floor(rnd() * this.n), y: rnd() * this.n, wait: rnd() * 3, v: 0, trail: 0 }));
    this.on = true;
  }
  update(dt: number) {
    const g = this.g, n = this.n;
    g.clearRect(0, 0, n, n);
    if (!this.on) { this.tex.needsUpdate = true; return; }
    for (const d of this.drops) {
      d.wait -= dt;
      if (d.wait <= 0) { d.v = 10 + rnd() * 14; if (rnd() < dt * 1.5) { d.wait = 0.4 + rnd() * 2.5; d.v = 0; } }
      d.y += d.v * dt; d.trail = Math.min(10, d.trail + d.v * dt * 0.6); if (d.v === 0) d.trail = Math.max(0, d.trail - dt * 2);
      if (d.y > n + 2) { d.y = -2; d.x = Math.floor(rnd() * n); d.trail = 0; d.wait = rnd() * 2; }
      const y = Math.floor(d.y);
      g.fillStyle = 'rgba(150,160,190,0.3)'; g.fillRect(d.x, y - Math.floor(d.trail), 1, Math.floor(d.trail));
      g.fillStyle = 'rgba(190,198,220,0.8)'; g.fillRect(d.x, y, 1, 3);
    }
    this.tex.needsUpdate = true;
  }
}

// A shaft of daylight in the air: the window opening swept along the sun's direction,
// additive and fading with distance (crude volume: front and back faces both add).
const BEAM_VERT = /* glsl */`
attribute float along;
varying float vA;
void main() { vA = along; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`;
const BEAM_FRAG = /* glsl */`
uniform vec3 color;
uniform float level;
varying float vA;
void main() { gl_FragColor = vec4(color * level * smoothstep(0.0, 0.08, vA) * pow(1.0 - vA, 1.6), 1.0); }`;
class SunBeam {
  corners: THREE.Vector3[]; mat: THREE.ShaderMaterial; mesh: THREE.Mesh;
  constructor(parent: THREE.Object3D, corners: Array<[number, number, number]>) {
    this.corners = corners.map(c => new THREE.Vector3(...c));   // the opening, in order round the rectangle
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(8 * 3), 3));
    g.setAttribute('along', new THREE.BufferAttribute(new Float32Array([0, 0, 0, 0, 1, 1, 1, 1]), 1));
    const idx: number[] = []; for (let i = 0; i < 4; i++) { const j = (i + 1) % 4; idx.push(i, j, 4 + j, i, 4 + j, 4 + i); }
    g.setIndex(idx);
    this.mat = new THREE.ShaderMaterial({ vertexShader: BEAM_VERT, fragmentShader: BEAM_FRAG, uniforms: { color: { value: new THREE.Color() }, level: { value: 0 } },
      transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide });
    this.mesh = new THREE.Mesh(g, this.mat); this.mesh.frustumCulled = false; this.mesh.layers.set(FX_LAYER); parent.add(this.mesh);
  }
  aim(dir: THREE.Vector3, len: number, color: THREE.ColorRepresentation, level: number) {
    const pos = this.mesh.geometry.attributes.position as THREE.BufferAttribute;
    this.corners.forEach((c, i) => { pos.setXYZ(i, c.x, c.y, c.z); const f = c.clone().addScaledVector(dir, len); pos.setXYZ(4 + i, f.x, f.y, f.z); });
    pos.needsUpdate = true; this.mat.uniforms.color!.value.set(color); this.mat.uniforms.level!.value = level;
    this.mesh.visible = level > 0;
  }
}

export const KNOCK_DUR = 2.8;
export const KNOCK_TIMES = [0.05, 0.25, 0.45];

/** Builds the room; `y` gives the main thread back between its parts (a no-op for tools and tests). */
export async function buildRoom(scene: THREE.Scene, screenTexture: THREE.Texture, y: () => Promise<void> = () => Promise.resolve()): Promise<NightRoom> {
  const room = new THREE.Group(); scene.add(room);
  const R = {} as NightRoom;
  // shell
  const W = 2.4, D = 3.0, H = 2.5, backZ = -0.6;
  const wallCol = 0x8a7f68;
  const wallMat = toon(wallCol);
  const floor = plane(W, D, toon(0xffffff, { map: floorTex() }), room);
  floor.rotation.x = -Math.PI / 2; floor.position.set(0, 0, backZ + D / 2);
  const ceil = plane(W, D, toon(0x5a5448), room); ceil.rotation.x = Math.PI / 2; ceil.position.set(0, H, backZ + D / 2);
  const back = plane(W, H, wallMat, room); back.position.set(0, H / 2, backZ);
  const front = plane(W, H, wallMat, room); front.rotation.y = Math.PI; front.position.set(0, H / 2, backZ + D);
  // a damp stain up in the corner, not mid-wall
  const stain = plane(0.7, 0.45, toon(0xffffff, { map: stainTex(), transparent: true, alphaTest: 0.05 }), room);
  stain.position.set(-0.75, H - 0.225, backZ + 0.003); stain.receiveShadow = false;

  // left wall with a window: four panels round the hole, a 12 cm reveal, glass at the far end
  const lx = -W / 2, winZ0 = -0.45, winZ1 = 0.5, winY0 = 0.92, winY1 = 1.82, rev = 0.12;
  const wz = (winZ0 + winZ1) / 2, wy = (winY0 + winY1) / 2, ww = winZ1 - winZ0, wh = winY1 - winY0;
  for (const [z0, z1, y0, y1] of [[backZ, winZ0, 0, H], [winZ1, backZ + D, 0, H], [winZ0, winZ1, 0, winY0], [winZ0, winZ1, winY1, H]]) {
    const p = plane(z1 - z0, y1 - y0, wallMat, room);
    p.rotation.y = Math.PI / 2; p.position.set(lx, (y0 + y1) / 2, (z0 + z1) / 2);
    p.castShadow = true; // the window light only gets in through the hole
  }
  const right = plane(D, H, wallMat, room); right.rotation.y = -Math.PI / 2; right.position.set(W / 2, H / 2, backZ + D / 2);
  // skirting
  const skirt = toon(0x3a3028);
  box(W, 0.08, 0.02, skirt, 0, 0.04, backZ + 0.01, room);
  box(0.02, 0.08, D, skirt, lx + 0.01, 0.04, backZ + D / 2, room);

  await y();
  // window
  // reveals catch the neon outside (emissive pink, flickers with the sign)
  R.revealMat = toon(0x9a8f76, { emissive: 0xff4f8f, emissiveIntensity: 0 });
  box(rev, 0.01, ww, R.revealMat, lx - rev / 2, winY1 + 0.005, wz, room);   // soffit
  box(rev, 0.01, ww, R.revealMat, lx - rev / 2, winY0 - 0.005, wz, room);   // inner sill
  box(rev, wh, 0.01, R.revealMat, lx - rev / 2, wy, winZ0 - 0.005, room);   // jamb reveals
  box(rev, wh, 0.01, R.revealMat, lx - rev / 2, wy, winZ1 + 0.005, room);
  R.city = new CityView();
  const view = new THREE.Mesh(new THREE.PlaneGeometry(ww, wh), new THREE.MeshBasicMaterial({ map: R.city.tex }));
  view.rotation.y = Math.PI / 2; view.position.set(lx - rev + 0.005, wy, wz); room.add(view);
  R.sunBeam = new SunBeam(room, [[lx, winY0, winZ0], [lx, winY1, winZ0], [lx, winY1, winZ1], [lx, winY0, winZ1]]);
  R.glassRain = new GlassRain();
  const rain = new THREE.Mesh(new THREE.PlaneGeometry(ww, wh), new THREE.MeshBasicMaterial({ map: R.glassRain.tex, transparent: true, depthWrite: false }));
  rain.rotation.y = Math.PI / 2; rain.position.set(lx - rev + 0.012, wy, wz); rain.layers.set(FX_LAYER); room.add(rain);
  // the neon's pink spilling through the window onto the back wall's corner
  R.neonWash = wallGlow(room, 0.6, 1.2, { centre: [-0.3, 0.05], radius: [0.32, 0.55], p: 2, mul: 2.2, add: 0.008, color: 0xff4f8f });
  R.neonWash.position.set(lx + 0.3, wy, backZ + 0.008);
  // frame: straight members just inside the glass, square to the wall
  const frameMat = toon(0xd8d0bc), fx = lx - rev + 0.03, fd = 0.03, fw = 0.045;
  box(fd, fw, ww, frameMat, fx, winY1 - fw / 2, wz, room);                // head
  box(fd, fw, ww, frameMat, fx, winY0 + fw / 2, wz, room);                // bottom rail
  box(fd, wh, fw, frameMat, fx, wy, winZ0 + fw / 2, room);                // jambs
  box(fd, wh, fw, frameMat, fx, wy, winZ1 - fw / 2, room);
  box(fd, wh, 0.03, frameMat, fx, wy, wz, room);                          // mullion
  box(fd, 0.03, ww, frameMat, fx, winY0 + wh * 0.64, wz, room);           // transom
  box(0.15, 0.03, ww + 0.12, toon(0xc9c0aa), lx + 0.02, winY0 - 0.015, wz, room); // sill into the room
  // a cheap venetian blind, pulled up into a bundle under the head rail; a few slats
  // still hang below it, the lowest one crooked
  const slatMat = toon(0xcfc4a6), bx0 = lx - 0.03, sl = ww - 0.04;
  R.blind = new THREE.Group(); room.add(R.blind);
  box(0.035, 0.03, ww - 0.01, toon(0xb9ad90), bx0, winY1 - 0.015, wz, R.blind);          // head rail
  const slat = (y: number, tiltX = 0, dz = 0) => { const m = box(0.032, 0.005, sl, slatMat, bx0, y, wz + dz, R.blind); m.rotation.z = 0.45; m.rotation.x = tiltX; return m; };
  for (let i = 0; i < 7; i++) slat(winY1 - 0.04 - i * 0.011);                             // the pulled-up bundle
  slat(winY1 - 0.15); slat(winY1 - 0.21, 0.03); slat(winY1 - 0.3, 0.16, 0.01);            // stragglers, the last one hanging crooked
  for (const cz of [-0.3, 0.3]) box(0.003, 0.3, 0.003, toon(0xe0d8c0), bx0, winY1 - 0.165, wz + cz * sl, R.blind); // ladder cords
  box(0.004, 0.5, 0.004, toon(0xb9ad90), lx - 0.005, winY1 - 0.28, winZ1 - 0.06, room);  // pull cord
  // radiator under the window
  const radMat = toon(0xc9c2b0);
  for (let i = 0; i < 9; i++) box(0.06, 0.45, 0.05, radMat, lx + 0.08, 0.42, winZ0 + 0.1 + i * 0.09, room);
  box(0.02, 0.02, 0.8, radMat, lx + 0.08, 0.17, winZ0 + 0.46, room);

  await y();
  // door on the right wall, painted, with panels; a 2 cm gap under it
  const doorZ = 0.95, doorW = 0.84, dx = W / 2;
  const doorMat = toon(0xb3ad96), frameD = toon(0x8f8a76);
  R.door = new THREE.Group(); R.door.position.set(dx - 0.025, 0, doorZ); room.add(R.door);
  const doorFace = toon(0xffffff, { map: doorTex() });
  box(0.04, 1.98, doorW, [doorMat, doorFace, doorMat, doorMat, doorMat, doorMat], 0, 0.02 + 0.99, 0, R.door);
  box(0.04, 0.03, 0.12, toon(0xc0a060), -0.04, 1.0, -0.33, R.door);        // lever handle
  box(0.012, 0.16, 0.05, toon(0xc0a060), -0.026, 0.98, -0.34, R.door);     // plate
  box(0.07, 2.1, 0.08, frameD, dx - 0.025, 1.05, doorZ - doorW / 2 - 0.04, room); // architrave
  box(0.07, 2.1, 0.08, frameD, dx - 0.025, 1.05, doorZ + doorW / 2 + 0.04, room);
  box(0.07, 0.08, doorW + 0.16, frameD, dx - 0.025, 2.06, doorZ, room);
  // hallway light under the door + its fan on the floor; feet shadows for knocks
  R.feet = { value: new THREE.Vector4(-1, -1, 0, 0) };
  const gapUni = (isFloor: number) => ({ feet: R.feet, warm: { value: new THREE.Color(0xffc977) }, level: { value: 1.6 }, door: { value: new THREE.Vector4(doorZ - doorW / 2, doorZ + doorW / 2, dx, 0.2) }, isFloor: { value: isFloor } });
  R.doorGap = new THREE.Mesh(new THREE.PlaneGeometry(doorW, 0.022), new THREE.ShaderMaterial({ vertexShader: GAP_VERT, fragmentShader: GAP_FRAG, uniforms: gapUni(0) }));
  R.doorGap.material.uniforms.warm!.value.set(0xffe2a8);
  R.doorGap.rotation.y = -Math.PI / 2; R.doorGap.position.set(dx - 0.012, 0.011, doorZ); room.add(R.doorGap);
  R.doorSpill = new THREE.Mesh(new THREE.PlaneGeometry(0.5, doorW + 0.5), new THREE.ShaderMaterial({ vertexShader: GAP_VERT, fragmentShader: GAP_FRAG, uniforms: gapUni(1), transparent: true, blending: THREE.AdditiveBlending, depthWrite: false }));
  R.doorSpill.rotation.x = -Math.PI / 2; R.doorSpill.position.set(dx - 0.25, 0.002, doorZ); room.add(R.doorSpill);
  R.doorSpill.material.uniforms.door!.value.z = dx - 0.045; // the door's face, where the light comes out
  // coat hooks right of the door: a rail, a hoodie hung by its hood, a tote bag
  box(0.03, 0.04, 0.42, toon(0x5a4433), dx - 0.015, 1.72, doorZ + 0.78, room);
  for (const hz of [0.64, 0.78, 0.92]) box(0.05, 0.015, 0.015, toon(0x9a9a9a), dx - 0.04, 1.7, doorZ + hz, room);
  const hood = toon(0x6a2c3a), hoodDark = toon(0x4a1e2a), hz0 = doorZ + 0.64;
  box(0.07, 0.17, 0.17, hood, dx - 0.055, 1.62, hz0, room);                      // the hood, on the hook
  box(0.09, 0.5, 0.32, hood, dx - 0.065, 1.29, hz0, room);                       // body
  box(0.012, 0.13, 0.32, hoodDark, dx - 0.112, 1.1, hz0, room);                  // front pocket
  box(0.07, 0.46, 0.07, hood, dx - 0.07, 1.22, hz0 - 0.19, room).rotation.x = 0.06;  // sleeves
  box(0.07, 0.46, 0.07, hood, dx - 0.07, 1.22, hz0 + 0.19, room).rotation.x = -0.05;
  for (const sz of [-0.03, 0.03]) box(0.006, 0.16, 0.006, toon(0xe6e0cc), dx - 0.112, 1.44, hz0 + sz, room); // drawstrings
  box(0.05, 0.34, 0.24, toon(0xd8ccae), dx - 0.05, 1.42, doorZ + 0.9, room);  // tote
  box(0.012, 0.18, 0.012, toon(0xd8ccae), dx - 0.05, 1.62, doorZ + 0.84, room);
  // on the door: a peephole, and the landlord's note taped at eye level-ish
  const peep = cyl(0.011, 0.011, 0.01, toon(0xc0a060), 0, 0, 0, R.door, 10); peep.rotation.z = Math.PI / 2; peep.position.set(-0.024, 1.55, 0);
  const peepHole = cyl(0.005, 0.005, 0.004, toon(0x111111), 0, 0, 0, R.door, 8); peepHole.rotation.z = Math.PI / 2; peepHole.position.set(-0.03, 1.55, 0);
  // big enough to read on a phone (one font pixel ≈ 1.4 cm), faintly self-lit so it reads in the dark
  const noteTex = noticeTex();
  const rent = plane(0.336, 0.476, toon(0xffffff, { map: noteTex, emissive: 0xffffff, emissiveMap: noteTex, emissiveIntensity: 0.14 }), R.door);
  rent.rotation.y = -Math.PI / 2; rent.position.set(-0.0215, 1.04, 0.13);
  // a takeaway flyer slid under the door, lying in the hallway light
  const flyer = plane(0.15, 0.21, toon(0xffffff, { map: canvasTex(16, 24, (g) => {
    g.fillStyle = '#f0e6c8'; g.fillRect(0, 0, 16, 24); g.fillStyle = '#c8302a'; g.fillRect(0, 0, 16, 8);
    g.fillStyle = '#fff'; g.font = 'bold 6px monospace'; g.fillText('PHO', 2, 7);
    g.fillStyle = '#2a2420'; for (let i = 0; i < 5; i++) g.fillRect(2, 11 + i * 2.5, 8 + (i % 3) * 2, 1);
  }) }), room);
  flyer.rotation.x = -Math.PI / 2; flyer.rotation.z = 0.5; flyer.position.set(dx - 0.14, 0.0015, doorZ + 0.33); // clear of the feet
  // a gig poster left of the door, a light switch
  const gig = plane(0.34, 0.5, toon(0xffffff, { map: gigPosterTex() }), room);
  gig.rotation.y = -Math.PI / 2; gig.rotation.x = 0.03; gig.position.set(dx - 0.004, 1.45, doorZ - 0.7);
  box(0.012, 0.09, 0.07, toon(0xe6e0cc), dx - 0.006, 1.05, doorZ - doorW / 2 - 0.12, room);

  await y();
  // desk
  const deskMat = toon(0x6e5440), deskTopY = 0.74;
  box(1.5, 0.04, 0.75, deskMat, 0, deskTopY - 0.02, backZ + 0.375, room);
  for (const [x, z] of [[-0.72, backZ + 0.05], [0.72, backZ + 0.05], [-0.72, backZ + 0.7], [0.72, backZ + 0.7]]) box(0.04, deskTopY - 0.04, 0.04, toon(0x3d2e22), x, (deskTopY - 0.04) / 2, z, room);
  box(0.5, 0.25, 0.7, toon(0x5a4433), 0.48, deskTopY - 0.17, backZ + 0.375, room); // drawers
  // a mouse mat
  box(0.22, 0.003, 0.18, toon(0x22252e), 0.3, deskTopY + 0.002, -0.05, room);
  box(0.035, 0.02, 0.06, toon(0x2c2c34), 0.31, deskTopY + 0.012, -0.04, room);

  // laptop
  const lap = new THREE.Group(); lap.position.set(0, deskTopY, -0.12); room.add(lap);
  const shell = toon(0x4a4e5c);
  box(0.34, 0.018, 0.23, shell, 0, 0.009, 0, lap);
  box(0.3, 0.002, 0.11, [toon(0x23252e), toon(0x23252e), toon(0xffffff, { map: keyboardTex() }), toon(0x23252e), toon(0x23252e), toon(0x23252e)], 0, 0.019, -0.03, lap); // keyboard
  box(0.1, 0.001, 0.06, toon(0x3a3e4a), 0, 0.019, 0.07, lap); // touchpad
  const lid = new THREE.Group(); lid.position.set(0, 0.018, -0.115); lid.rotation.x = -0.24; lap.add(lid);
  box(0.34, 0.225, 0.008, shell, 0, 0.1125, -0.004, lid);
  const sw = 0.31, sh = sw / 1.6;
  const screen = new THREE.Mesh(new THREE.PlaneGeometry(sw, sh), new THREE.MeshBasicMaterial({ map: screenTexture, toneMapped: false }));
  screen.position.set(0, 0.112, 0.0005); screen.layers.enable(SCREEN_LAYER); lid.add(screen);
  R.screen = screen; R.lid = lid;
  // sticky notes stuck to the bezel's outer edge, hanging off the lid: never over the screen
  // (the screen spans x ±0.155, y 0.015..0.209 on the lid)
  ([[['#f6e36a', ['DONT', 'PUSH', 'FRI']], -0.184, 0.185, 0.12], [['#ff9fb8', ['pay', 'rent!!']], 0.184, 0.16, -0.1], [['#9fe3b0', ['ssh', 'pw??']], 0.183, 0.05, 0.08]] as Array<[[string, string[]], number, number, number]>)
    .forEach(([[c, l], x, y, rz]) => {
      const n = new THREE.Mesh(new THREE.PlaneGeometry(0.04, 0.04), toon(0xffffff, { map: stickyTex(c, l), side: THREE.DoubleSide }));
      n.position.set(x, y, 0.002); n.rotation.z = rz; lid.add(n);
    });

  // lamp (left back), warm cone of light
  const lampMat = toon(0xb8a88a);
  cyl(0.07, 0.08, 0.02, lampMat, -0.55, deskTopY + 0.01, backZ + 0.18, room);
  cyl(0.008, 0.008, 0.45, toon(0x9a9a9a), -0.55, deskTopY + 0.23, backZ + 0.18, room);
  const shade = cyl(0.03, 0.09, 0.1, lampMat, -0.47, deskTopY + 0.44, backZ + 0.22, room, 14); shade.rotation.z = 0.5;
  R.lampBulb = cyl(0.02, 0.02, 0.01, new THREE.MeshBasicMaterial({ color: 0xffe2a0 }), -0.455, deskTopY + 0.4, backZ + 0.22, room) as BasicMesh;

  await y();
  // energy-drink cans (not one brand)
  R.cans = []; R.canSlots = [];
  const canDefs: Array<[string, string, string]> = [['#1b2a8f', '#e8e04a', 'VOLT'], ['#101010', '#7cff3a', 'FIZZR'], ['#d8d8d8', '#d82a2a', 'RUSH'], ['#ff7a1a', '#222', 'BLAZE'], ['#5a1a8a', '#ff5fd0', 'HYPR']];
  const canMats = canDefs.map(([a, b, t]) => [toon(0xffffff, { map: canTex(a, b, t) }), toon(0xb8bcc4)]);
  const slots = [[-0.32, -0.42], [-0.38, -0.36], [-0.27, -0.33], [0.34, -0.44], [0.4, -0.38], [-0.62, -0.05], [0.58, -0.2], [0.6, -0.1], [-0.43, -0.45], [0.46, -0.47], [0.66, -0.44], [-0.66, -0.4]];
  slots.forEach(([x, z], i) => {
    const [side, top] = canMats[i % canMats.length]!;
    const can = new THREE.Mesh(new THREE.CylinderGeometry(0.033, 0.033, 0.12, 10), [side, top, top]);
    can.position.set(x, deskTopY + 0.06, z); can.castShadow = can.receiveShadow = true;
    if (i % 4 === 3) { can.rotation.z = Math.PI / 2; can.position.y = deskTopY + 0.033; can.rotation.y = rnd() * 3; } // knocked over
    can.visible = false; room.add(can); R.cans.push(can);
  });

  // ashtray: a low metal dish with a dark ash bed; butts with tan filters; one still burning
  const ax = -0.3, az = 0.02, ay = deskTopY;
  cyl(0.06, 0.052, 0.022, toon(0x7a8a90), ax, ay + 0.011, az, room, 16);
  cyl(0.048, 0.048, 0.002, toon(0x2e2c2c), ax, ay + 0.0215, az, room, 16);   // ash bed
  const paper = toon(0xe8e0cc), filter = toon(0xc98a4a), ashMat = toon(0x6a6866);
  const butt = (len: number, bend: number) => {
    // a stubbed-out butt: filter + a short crumpled paper end, bent a little
    const g = new THREE.Group();
    const f = cyl(0.0042, 0.0042, 0.02, filter, 0, 0.01, 0, g, 6);
    const p = cyl(0.0042, 0.0036, len, paper, 0, 0, 0, g, 6);
    p.geometry.translate(0, len / 2, 0); p.position.set(0, 0.02, 0); p.rotation.z = bend;
    const tip = cyl(0.0038, 0.0032, 0.003, ashMat, 0, 0, 0, p, 6); tip.position.y = len;
    f.castShadow = p.castShadow = false;
    return g;
  };
  R.butts = [];
  for (let i = 0; i < 8; i++) {
    const b = butt(0.006 + rnd() * 0.008, (rnd() - 0.5) * 0.9);
    const a = rnd() * Math.PI * 2, rr = 0.012 + rnd() * 0.022;
    b.position.set(ax + Math.cos(a) * rr, ay + 0.026, az + Math.sin(a) * rr);
    b.rotation.set(0, rnd() * Math.PI * 2, Math.PI / 2 + (rnd() - 0.5) * 0.3, 'YZX');
    b.visible = false; room.add(b); R.butts.push(b);
  }
  // the burning one rests on the rim, lit end over the dish
  const cig = new THREE.Group(); cig.position.set(ax + 0.058, ay + 0.026, az + 0.012); cig.rotation.set(0, 0.35, 0); room.add(cig);
  const cf = cyl(0.0045, 0.0045, 0.022, filter, 0, 0, 0, cig, 6); cf.rotation.z = Math.PI / 2; cf.position.x = 0.011;
  const cp = cyl(0.0045, 0.0045, 0.018, paper, 0, 0, 0, cig, 6); cp.rotation.z = Math.PI / 2; cp.position.x = -0.009;
  cig.rotation.z = 0.1;
  R.ember = new THREE.Mesh(new THREE.CylinderGeometry(0.0058, 0.0058, 0.007, 8), new THREE.MeshBasicMaterial({ color: 0xffa040 }));
  R.ember.rotation.z = Math.PI / 2; R.ember.position.set(-0.0215, 0, 0); cig.add(R.ember);
  const ca = cyl(0.004, 0.0035, 0.004, ashMat, 0, 0, 0, cig, 6); ca.rotation.z = Math.PI / 2; ca.position.x = -0.027; ca.castShadow = false;
  const glowTex = canvasTex(16, 16, (g: CanvasRenderingContext2D) => { const gr = g.createRadialGradient(8, 8, 0, 8, 8, 8); gr.addColorStop(0, 'rgba(255,255,255,1)'); gr.addColorStop(1, 'rgba(255,255,255,0)'); g.fillStyle = gr; g.fillRect(0, 0, 16, 16); }, { nearest: false });
  R.emberGlow = new THREE.Sprite(new THREE.SpriteMaterial({ map: glowTex, color: 0xff3a12, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false }));
  R.emberGlow.scale.setScalar(0.028); R.emberGlow.layers.set(FX_LAYER); R.ember.add(R.emberGlow);
  room.updateMatrixWorld(true);
  const emberWorld = R.ember.getWorldPosition(new THREE.Vector3());
  R.smoke = new Smoke(emberWorld, room);

  // mug of old coffee
  cyl(0.035, 0.032, 0.09, toon(0xd9d3c4), 0.27, deskTopY + 0.045, 0.12, room, 12);
  cyl(0.031, 0.031, 0.002, toon(0x2b1a10), 0.27, deskTopY + 0.08, 0.12, room, 12);
  const handle = new THREE.Mesh(new THREE.TorusGeometry(0.022, 0.006, 5, 10), toon(0xd9d3c4)); handle.position.set(0.31, deskTopY + 0.05, 0.12); handle.rotation.y = Math.PI / 2; room.add(handle);

  await y();
  // pizza box, half off the right of the desk
  const pz = box(0.32, 0.04, 0.32, toon(0xffffff, { map: pizzaTex() }), 0.62, deskTopY + 0.02, -0.33, room); pz.rotation.y = 0.2;
  box(0.32, 0.04, 0.32, toon(0xc9a477), 0.6, deskTopY + 0.06, -0.35, room).rotation.y = 0.35;

  // dying plant on the back corner of the desk
  cyl(0.05, 0.04, 0.09, toon(0xa0522d), -0.62, deskTopY + 0.045, backZ + 0.45, room, 10);
  R.leaves = [];
  for (let i = 0; i < 7; i++) {
    const leaf = new THREE.Mesh(new THREE.PlaneGeometry(0.03, 0.12), toon(0x6b7d34, { side: THREE.DoubleSide }));
    leaf.geometry.translate(0, 0.06, 0);
    leaf.position.set(-0.62, deskTopY + 0.09, backZ + 0.45); leaf.rotation.y = i / 7 * Math.PI * 2; leaf.userData.base = 0.3 + rnd() * 0.3;
    leaf.rotation.x = leaf.userData.base; room.add(leaf); R.leaves.push(leaf);
  }

  // shelf above the desk with junk
  box(1.0, 0.025, 0.2, toon(0x5a4433), 0.05, 1.62, backZ + 0.1, room);
  let bx = -0.4;
  const bookCols = [0x7a2e2e, 0x2e4a7a, 0x8a7a3a, 0x3a6a4a, 0x5a3a6a, 0x9a5a2a];
  for (let i = 0; i < 9; i++) { const bw = 0.03 + rnd() * 0.03, bh = 0.16 + rnd() * 0.08; const b = box(bw, bh, 0.15, toon(bookCols[i % 6]), bx, 1.635 + bh / 2, backZ + 0.1, room); if (i === 8) b.rotation.z = 0.35; bx += bw + 0.004; }
  box(0.12, 0.1, 0.12, toon(0x4a4f58), 0.32, 1.685, backZ + 0.1, room); // old router
  R.routerLed = box(0.008, 0.008, 0.002, new THREE.MeshBasicMaterial({ color: 0x3aff6a }), 0.3, 1.70, backZ + 0.161, room) as BasicMesh;
  // rubber duck. obviously.
  cyl(0.025, 0.03, 0.04, toon(0xf2d23a), 0.45, 1.652, backZ + 0.1, room, 8);
  cyl(0.016, 0.016, 0.03, toon(0xf2d23a), 0.455, 1.69, backZ + 0.1, room, 8);

  // poster, clock
  const poster = plane(0.42, 0.56, toon(0xffffff, { map: posterTex() }), room);
  poster.position.set(0.88, 1.55, backZ + 0.005); poster.rotation.z = -0.04;
  const clockFace = new THREE.Mesh(new THREE.CircleGeometry(0.14, 24), toon(0xffffff, { map: clockTex() }));
  clockFace.position.set(-0.75, 1.95, backZ + 0.01); room.add(clockFace);
  const rim = new THREE.Mesh(new THREE.TorusGeometry(0.14, 0.012, 6, 24), toon(0x2a2a2a)); rim.position.copy(clockFace.position); room.add(rim);
  const hand = (len: number, w: number, color: THREE.ColorRepresentation) => { const m = new THREE.Mesh(new THREE.PlaneGeometry(w, len), new THREE.MeshBasicMaterial({ color })); m.geometry.translate(0, len / 2, 0); m.position.copy(clockFace.position).add(new THREE.Vector3(0, 0, 0.004)); room.add(m); return m; };
  R.hourHand = hand(0.07, 0.014, 0x111111); R.minHand = hand(0.11, 0.009, 0x111111);

  // cables: drooping from the laptop over the desk edge to a power strip
  const cableMat = toon(0x15161a);
  const cable = (pts: Array<[number, number, number]>) => { const c = new THREE.Mesh(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts.map(p => new THREE.Vector3(...p))), 24, 0.005, 4), cableMat); c.castShadow = true; room.add(c); };
  cable([[0.17, deskTopY + 0.01, -0.12], [0.24, deskTopY + 0.004, -0.25], [0.2, deskTopY + 0.004, -0.5], [0.15, deskTopY - 0.2, backZ + 0.02], [0.1, 0.05, backZ + 0.05]]);
  cable([[-0.55, deskTopY + 0.01, backZ + 0.16], [-0.6, deskTopY - 0.2, backZ + 0.03], [-0.3, 0.05, backZ + 0.08]]);
  box(0.3, 0.04, 0.06, toon(0xdedede), -0.05, 0.02, backZ + 0.1, room);

  await y();
  // more on the back wall: a calendar on the room's date (the page turns with the room's clock: updateRoom), a framed
  // photo, a socket
  const today = new Date();
  R.calendar = canvasTex(32, 44, (g) => drawCalendar(g, calendarPage(today))); R.calendarDay = pageKey(today);
  const cal = plane(0.22, 0.3, toon(0xffffff, { map: R.calendar }), room);
  cal.position.set(-0.98, 1.3, backZ + 0.006); cal.rotation.z = 0.03;
  const frame = box(0.2, 0.15, 0.015, toon(0x2a2018), 0.55, 1.28, backZ + 0.01, room);
  const photo = plane(0.16, 0.11, toon(0xffffff, { map: canvasTex(24, 16, (g) => {
    g.fillStyle = '#6aa3c8'; g.fillRect(0, 0, 24, 9); g.fillStyle = '#e8d8a0'; g.fillRect(0, 9, 24, 7);
    g.fillStyle = '#3a2a20'; g.fillRect(9, 6, 2, 6); g.fillRect(13, 7, 2, 5); // two tiny people on a beach. those were the days.
  }) }), room);
  photo.position.set(0.55, 1.28, backZ + 0.019);
  frame.rotation.z = -0.06; photo.rotation.z = -0.06;
  box(0.07, 0.09, 0.01, toon(0xd8d2c0), -0.95, 0.35, backZ + 0.005, room);
  // notes taped to the wall behind the laptop: the to-do list that never shrinks
  const wallNotes: Array<[string, string[]]> = [['#f6e36a', ['TODO', 'sleep']], ['#9fe3b0', ['fix', 'tests']], ['#ff9fb8', ['call', 'mum']], ['#f6e36a', ['ECB', 'rates?']], ['#b9d8ff', ['v2', 'never']]];
  [[-0.11, 1.0], [-0.2, 1.1], [0.13, 1.01], [0.24, 1.12], [0.1, 1.19]].forEach(([x, y], i) => {
    const [c, l] = wallNotes[i]!;
    const n = plane(0.07, 0.07, toon(0xffffff, { map: stickyTex(c, l) }), room);
    n.position.set(x, y, backZ + 0.004); n.rotation.z = (rnd() - 0.5) * 0.3;
  });
  const sheet = plane(0.15, 0.2, toon(0xffffff, { map: canvasTex(24, 32, (g) => {
    g.fillStyle = '#ece6d6'; g.fillRect(0, 0, 24, 32);
    g.fillStyle = '#1b1829'; g.font = 'bold 6px monospace'; g.fillText('BURN', 2, 7); g.fillText('DOWN', 2, 13);
    g.fillStyle = '#a8302a'; for (let i = 0; i < 9; i++) g.fillRect(2 + i * 2, 16 + Math.round(i * 0.4 + (i > 5 ? -(i - 5) * 1.6 : 0)), 2, 2); // it goes up. it's a burn-up.
  }) }), room);
  sheet.position.set(-0.03, 1.15, backZ + 0.003); sheet.rotation.z = 0.04;

  await y();
  // ---------- lights ----------
  R.hemi = new THREE.HemisphereLight(0x303a78, 0x140e0a, 1.3); scene.add(R.hemi);
  // lamp: warm pool on the desk, the only shadow-casting light besides the window
  R.lamp = new THREE.SpotLight(0xffb060, 9, 1.4, 0.75, 0.55, 1.4);
  R.lamp.position.set(-0.45, deskTopY + 0.42, backZ + 0.22); R.lamp.target.position.set(-0.2, deskTopY, 0.0);
  R.lamp.castShadow = true; R.lamp.shadow.mapSize.set(512, 512); R.lamp.shadow.bias = -0.002;
  scene.add(R.lamp, R.lamp.target);
  // the screen: key light out of the panel, toward the keyboard, the desk and the dev
  const scr = new THREE.Vector3(0, 0.867, -0.262), nrm = new THREE.Vector3(0, Math.sin(0.24), Math.cos(0.24));
  R.screenLight = new THREE.SpotLight(0x7fa4ff, 2.2, 3.2, 1.25, 0.6, 1.3);
  R.screenLight.position.copy(scr).addScaledVector(nrm, 0.03); R.screenLight.target.position.set(0, deskTopY - 0.1, 0.55);
  scene.add(R.screenLight, R.screenLight.target);
  // ... its back-spill onto the nearest cans and the back of the desk (cut off before the wall) ...
  R.screenSpill = new THREE.SpotLight(0x7fa4ff, 1.3, 1.15, 0.42, 1.0, 1.0);
  R.screenSpill.position.set(0, 1.05, 0.5); R.screenSpill.target.position.set(0, 0.8, -0.45);
  scene.add(R.screenSpill, R.screenSpill.target);
  // ... and the glow on the wall behind it: shaped like the screen, wider than tall,
  // strongest just behind and above the lid; its colour follows R.screenLight
  R.screenHalo = wallGlow(room, 1.2, 0.8, { centre: [0, -0.08], radius: [0.44, 0.25], p: 3, mul: 18, add: 0.02 });
  R.screenHalo.position.set(0, 1.08, backZ + 0.008);
  // the city through the window: lands on the door wall with the window's shape
  R.windowLight = new THREE.DirectionalLight(0x6a80d0, 1.1);
  R.windowLight.position.set(-3.0, 1.41, -0.42); R.windowLight.target.position.set(0, 1.2, 0.3);
  R.windowLight.castShadow = true; R.windowLight.shadow.mapSize.set(1024, 1024); R.windowLight.shadow.bias = -0.001;
  Object.assign(R.windowLight.shadow.camera, { left: -1.7, right: 1.7, top: 1.5, bottom: -1.5, near: 0.5, far: 6 });
  R.windowLight.shadow.camera.updateProjectionMatrix();
  scene.add(R.windowLight, R.windowLight.target);
  // neon sign outside: a pink rim on everything that faces the window
  // level with the back wall, so the wall itself stays out of it: only faces turned to the window get pink
  R.neonLight = new THREE.PointLight(0xff4f8f, 1.8, 2.6, 1.2); R.neonLight.position.set(-2.0, 1.55, backZ - 0.02); scene.add(R.neonLight);
  // hallway glow: sits in the gap behind the door's face, so it lights the floor, not the door
  R.hallLight = new THREE.PointLight(0xffc070, 0.35, 0.9, 2); R.hallLight.position.set(dx - 0.004, 0.03, doorZ); scene.add(R.hallLight);

  R.deskTopY = deskTopY;
  R.hallBase = 0.35;
  R.knockT0 = -1e9;
  R.knock = knock;
  R.state = { cans: 3, butts: 2, droop: 0, tod: 'night', smoking: true };
  applyRoomState(R);
  return R;
}

// Someone at the door: they've just stepped up (one settling step), knock (the door
// rattles at KNOCK_TIMES), wait, then walk off towards the hinge side. Returns seconds.
export function knock(R: NightRoom, t: number): number { R.knockT0 = t; return KNOCK_DUR; }

function updateFeet(R: NightRoom, t: number) {
  const k = t - R.knockT0, f = R.feet.value;
  if (k < 0 || k > KNOCK_DUR) { f.set(-1, -1, 0, 0); R.door.position.x = R.doorX ?? R.door.position.x; return; }
  R.doorX = R.doorX ?? R.door.position.x;
  const ease = (x: number) => x * x * (3 - 2 * x);
  const stand = 0.42, from = 1.35, leave = 2.0;
  let c: number, walking = 0;
  if (k < 0.25) { const q = k / 0.25; c = stand + 0.12 * (1 - ease(q)); walking = 1 - q; }
  else if (k < leave) { c = stand + Math.sin((k - 0.25) * 2.2) * 0.012; }   // weight shifts
  else { const q = (k - leave) / (KNOCK_DUR - leave); c = stand + (from - stand) * ease(q); walking = Math.min(1, q * 3); }
  // a step cycle: the lifted foot's shadow thins out
  const ph = k * 9.5;
  const liftA = walking * Math.max(0, Math.sin(ph)), liftB = walking * Math.max(0, -Math.sin(ph));
  f.set(c - 0.13 + liftA * 0.04, c + 0.13 - liftB * 0.04, 1 - liftA * 0.6, 1 - liftB * 0.6);
  // knocks rattle the door a few millimetres
  let rattle = 0;
  for (const kt of KNOCK_TIMES) { const d = k - kt; if (d >= 0 && d < 0.09) rattle = Math.sin(d * 140) * 0.003 * (1 - d / 0.09); }
  R.door.position.x = R.doorX + rattle;
}

export function applyRoomState(R: NightRoom, patch: Partial<RoomState> = {}): void {
  Object.assign(R.state, patch);
  const s = R.state;
  R.cans.forEach((c, i) => { c.visible = i < s.cans; });
  R.butts.forEach((b, i) => { b.visible = i < s.butts; });
  R.leaves.forEach((l) => { l.rotation.x = (l.userData.base as number) + s.droop * 0.9; });
  R.smoke.on = s.smoking; R.ember.visible = s.smoking;
}

// Time-of-day lighting presets.
interface TodPreset { hemi: [number, number, number]; win: [number, number]; sun: [[number, number, number], [number, number, number]]; beam: number; lamp: number; neon: number; hall: number; halo: number; bg: number }
const TOD: Record<Tod, TodPreset> = {
  // halo: the screen's glow on the wall is multiplicative, so it must fade as the room gets lighter
  // sun: the window light's direction and aim. At night it's the city glow thrown across the
  // door; by day a sun shaft across the desk and up the back wall (beam = visible shaft level)
  night:   { hemi: [0x303a78, 0x140e0a, 1.3], win: [0x6a80d0, 1.1], sun: [[3, -0.21, 0.72], [0, 1.2, 0.3]], beam: 0, lamp: 9, neon: 1.8, hall: 1, halo: 1, bg: 0x05060c },
  dawn:    { hemi: [0xa496c4, 0x3a2a34, 2.2], win: [0xffc4cc, 3.4], sun: [[1, -0.28, -0.42], [-0.3, 0.95, -0.35]], beam: 0.08, lamp: 4, neon: 0.8, hall: 0.5, halo: 0.08, bg: 0x2a2430 },
  day:     { hemi: [0xa8c4f0, 0x6a6050, 3.0], win: [0xfff2dc, 7.5], sun: [[1, -0.6, -0.5], [-0.3, 0.85, -0.35]], beam: 0.12, lamp: 0, neon: 0, hall: 0.25, halo: 0.03, bg: 0x8a949e },
  evening: { hemi: [0x8a6a9a, 0x3a2418, 1.8], win: [0xff9040, 2.6], sun: [[1, -0.22, -0.5], [-0.3, 0.95, -0.35]], beam: 0.08, lamp: 5, neon: 1.6, hall: 0.8, halo: 0.1, bg: 0x2a1a2a },
};
export function setTimeOfDay(R: NightRoom, scene: THREE.Scene, tod: Tod): void {
  const p = TOD[tod] || TOD.night; R.state.tod = tod;
  R.hemi.color.set(p.hemi[0]); R.hemi.groundColor.set(p.hemi[1]); R.hemi.intensity = p.hemi[2];
  R.windowLight.color.set(p.win[0]); R.windowLight.intensity = p.win[1];
  const dir = new THREE.Vector3(...p.sun[0]).normalize();
  R.windowLight.target.position.set(...p.sun[1]); R.windowLight.position.copy(R.windowLight.target.position).addScaledVector(dir, -3);
  R.windowLight.target.updateMatrixWorld();
  R.sunBeam.aim(dir, 2.2, p.win[0], p.beam);
  R.lamp.intensity = p.lamp; R.lampBulb.material.color.set(p.lamp ? 0xffe2a0 : 0x8a8270);
  R.neonBase = p.neon; R.city.rain = tod === 'night' || tod === 'dawn';
  R.hallBase = 0.35 * p.hall;
  R.screenHalo.setLevel(p.halo);
  R.doorGap.material.uniforms.level!.value = 3.2 * p.hall; R.doorSpill.material.uniforms.level!.value = 2.0 * p.hall;
  scene.background = new THREE.Color(p.bg);
}

export function updateRoom(R: NightRoom, t: number, dt: number, clockDate: Date | null): void {
  R.city.update(t, dt, R.state.tod);
  R.neonLight.intensity = (R.neonBase ?? 2.4) * (R.city.neon ? 1 : 0.1);
  R.screenSpill.color.copy(R.screenLight.color);
  R.screenHalo.userData.color.copy(R.screenLight.color);
  const neon = (R.neonBase ?? 1.8) / 1.8 * (R.city.neon ? 1 : 0.1);
  R.neonWash.setLevel(neon); R.revealMat.emissiveIntensity = 0.06 * neon;
  R.glassRain.on = R.city.rain; R.glassRain.update(dt);
  R.smoke.update(t, dt);
  updateFeet(R, t);
  const f = R.feet.value;
  R.hallLight.intensity = (R.hallBase ?? 0.35) * (1 - 0.25 * Math.max(f.z, f.w));
  const puff = 0.5 + 0.5 * Math.sin(t * 3.1) * Math.sin(t * 1.7);
  R.ember.material.color.setHSL(0.07 + 0.03 * puff, 1, 0.55 + 0.12 * puff);
  R.emberGlow.material.opacity = 0.55 + 0.35 * puff;
  R.routerLed.material.color.set(Math.sin(t * 9) * Math.sin(t * 5.3) > 0.2 ? 0x3aff6a : 0x0a3a1a);
  if (clockDate) {
    const day = pageKey(clockDate);
    if (day !== R.calendarDay) { R.calendarDay = day; drawCalendar(R.calendar.userData.ctx as CanvasRenderingContext2D, calendarPage(clockDate)); R.calendar.needsUpdate = true; }
    const h = clockDate.getHours() % 12, m = clockDate.getMinutes() + clockDate.getSeconds() / 60;
    R.minHand.rotation.z = -m / 60 * Math.PI * 2;
    R.hourHand.rotation.z = -(h + m / 60) / 12 * Math.PI * 2;
  }
}
