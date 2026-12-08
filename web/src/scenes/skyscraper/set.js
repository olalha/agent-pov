// The skyscraper set: a corner desk on the 54th floor, floor-to-ceiling glass on two sides.
// Units are metres. The front glass is z = FZ, the left glass x = XL; the eye sits around
// z = 0.2–1.0. The laptop has the night-shift footprint, so the shared `locked` framing holds.
// To the right: an oak wall (the print, the world clocks, the credenza), then the glass meeting
// room, and beyond its far glass the lift lobby. Behind: the dark open floor and an EXIT sign,
// which show up in the glass at night.
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { SCREEN_LAYER } from '../../pixel.ts';
import * as T from './textures.js';
import { makeFigure, makePigeon } from './figures.js';

// a build without a yield point (tools, tests)
const noYield = () => Promise.resolve();

export const FZ = -0.78, XL = -1.35, XR = 1.55, YT = 2.85;
export const DESK_Y = 0.74;
export const MX = 4.3;          // the meeting room's far glass; the lobby beyond
export const LIFT_X = 6.2;
const FLOOR_X1 = 6.6, FLOOR_Z1 = 4.8;

function mulberry(a) { return () => { a |= 0; a = a + 0x6D2B79F5 | 0; let t = Math.imul(a ^ a >>> 15, 1 | a); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; }; }
const rnd = mulberry(54);

const std = (color, o = {}) => new THREE.MeshStandardMaterial({ color, roughness: 0.6, metalness: 0, ...o });
const glow = (color, k = 1) => new THREE.MeshBasicMaterial({ color: new THREE.Color(color).multiplyScalar(k) });
function add(parent, geo, mat, x = 0, y = 0, z = 0) { const m = new THREE.Mesh(geo, mat); m.position.set(x, y, z); parent.add(m); return m; }
const box = (p, w, h, d, mat, x, y, z) => add(p, new THREE.BoxGeometry(w, h, d), mat, x, y, z);
const cyl = (p, rt, rb, h, seg, mat, x, y, z) => add(p, new THREE.CylinderGeometry(rt, rb, h, seg), mat, x, y, z);
const plane = (p, w, h, mat, x, y, z) => add(p, new THREE.PlaneGeometry(w, h), mat, x, y, z);
function shadow(m, cast = true, recv = true) { m.traverse(o => { if (o.isMesh) { o.castShadow = cast; o.receiveShadow = recv; } }); return m; }
function tube(parent, pts, r, mat, seg = 6, tseg = 24) {
  const curve = new THREE.CatmullRomCurve3(pts.map(p => new THREE.Vector3(...p)));
  return add(parent, new THREE.TubeGeometry(curve, tseg, r, seg, false), mat);
}
// a bar from a to b
function bar(parent, a, b, r, mat, seg = 6) {
  a = new THREE.Vector3(...a); b = new THREE.Vector3(...b);
  const m = new THREE.Mesh(new THREE.CylinderGeometry(r, r, a.distanceTo(b), seg), mat);
  m.position.copy(a).add(b).multiplyScalar(0.5);
  m.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), b.clone().sub(a).normalize());
  parent.add(m); return m;
}

// ---------------------------------------------------------------- glass
const GLASS_VERT = /* glsl */`
varying vec3 vW; varying vec3 vN; varying vec2 vUv;
void main() { vUv = uv; vec4 w = modelMatrix * vec4(position, 1.0); vW = w.xyz; vN = normalize(mat3(modelMatrix) * normal); gl_Position = projectionMatrix * viewMatrix * w; }`;
const GLASS_FRAG = /* glsl */`
precision highp float;
uniform vec3 uRefl; uniform float uAbsorb; uniform sampler2D uGrime; uniform vec3 uGrimeCol;
uniform sampler2D uWet; uniform float uWetOn; uniform vec4 uWetRect;
varying vec3 vW; varying vec3 vN; varying vec2 vUv;
void main() {
  vec3 V = normalize(vW - cameraPosition);
  float c = abs(dot(V, normalize(vN)));
  float fres = 0.04 + 0.96 * pow(1.0 - c, 5.0);
  vec2 gp = vec2(vW.x + vW.z, vW.y) * 0.42;
  float grime = texture2D(uGrime, gp).a;
  // soap left by the squeegee (front pane only; its rect in world x/y)
  float wet = 0.0;
  if (uWetOn > 0.5) {
    vec2 wuv = (vec2(vW.x, vW.y) - uWetRect.xy) / uWetRect.zw;
    if (wuv.x > 0.0 && wuv.x < 1.0 && wuv.y > 0.0 && wuv.y < 1.0) wet = texture2D(uWet, wuv).a;
  }
  vec3 col = uRefl * fres + uGrimeCol * grime * (0.35 + 1.5 * fres) + vec3(0.8, 0.85, 0.9) * wet * 0.09;
  float a = clamp(uAbsorb + fres * 0.35 + grime * 0.1 + wet * 0.22, 0.0, 0.95);
  gl_FragColor = vec4(col, a);
}`;

function glassMaterial(grime, wet) {
  return new THREE.ShaderMaterial({
    uniforms: {
      uRefl: { value: new THREE.Color(0.1, 0.12, 0.14) }, uAbsorb: { value: 0.08 },
      uGrime: { value: grime }, uGrimeCol: { value: new THREE.Color(0.06, 0.06, 0.07) },
      uWet: { value: wet }, uWetOn: { value: 0 }, uWetRect: { value: new THREE.Vector4(-0.75, 0, 1.5, 2.85) },
    },
    vertexShader: GLASS_VERT, fragmentShader: GLASS_FRAG, transparent: true, depthWrite: false,
    blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor,
  });
}

// ---------------------------------------------------------------- build
export async function buildSet(scene, screenTexture, { renderer, portrait } = {}, y = noYield) {
  const R = { t: 0, state: { cans: 2, butts: 2, droop: 0, smoking: false, tod: 'night' }, reflect: [], slots: [] };
  const room = new THREE.Group(); scene.add(room); R.room = room;
  const aniso = renderer ? Math.min(8, renderer.capabilities.getMaxAnisotropy()) : 4;

  const M = {
    alu: std(0x8a9096, { metalness: 0.85, roughness: 0.35 }),
    aluDark: std(0x2c3036, { metalness: 0.7, roughness: 0.45 }),
    steel: std(0xb8bec4, { metalness: 0.9, roughness: 0.28 }),
    black: std(0x141618, { roughness: 0.5, metalness: 0.2 }),
    graphite: std(0x2a2d31, { roughness: 0.42, metalness: 0.1 }),
    white: std(0xeeeeec, { roughness: 0.3 }),
    oak: std(0x3c3530, { roughness: 0.55 }),
    plaster: std(0x6f7276, { roughness: 0.9 }),
    ceramic: std(0xdedcd8, { roughness: 0.18 }),
  };
  const conc = T.concreteTex(); conc.anisotropy = aniso;
  const ceil = T.ceilingTex(); ceil.anisotropy = aniso;
  const walnut = T.walnutTex(); walnut.anisotropy = aniso;

  // ---- floor: polished concrete, tiles of 2.4 m
  {
    const w = FLOOR_X1 - XL, d = FLOOR_Z1 - FZ;
    conc.repeat.set(w / 2.4, d / 2.4);
    const f = plane(room, w, d, std(0xffffff, { map: conc, roughness: 0.32, metalness: 0.0, envMapIntensity: 1.2 }), XL + w / 2, 0, FZ + d / 2);
    f.rotation.x = -Math.PI / 2; f.receiveShadow = true;
    // perimeter heating trench along the glass
    const grilleTex = T.canvasTex(64, 16, (g, W, H) => { g.fillStyle = '#16181a'; g.fillRect(0, 0, W, H); g.fillStyle = '#3b3f44'; for (let x = 0; x < W; x += 4) g.fillRect(x, 1, 2, H - 2); }, { repeat: [60, 1] });
    const gm = std(0xffffff, { map: grilleTex, metalness: 0.6, roughness: 0.5 });
    const gf = plane(room, MX - XL, 0.16, gm, (XL + MX) / 2, 0.002, FZ + 0.09); gf.rotation.x = -Math.PI / 2;
    const gl = plane(room, FLOOR_Z1 - FZ - 0.16, 0.16, gm.clone(), XL + 0.09, 0.002, (FZ + 0.16 + FLOOR_Z1) / 2); gl.rotation.x = -Math.PI / 2; gl.rotation.z = Math.PI / 2;
    gl.material.map = grilleTex.clone(); gl.material.map.repeat.set(30, 1); gl.material.map.needsUpdate = true;
  }
  await y();
  // ---- ceiling with linear light slots
  {
    const w = FLOOR_X1 - XL, d = FLOOR_Z1 - FZ;
    ceil.repeat.set(w / 0.6, d / 0.6);
    const c = plane(room, w, d, std(0xffffff, { map: ceil, roughness: 0.95 }), XL + w / 2, YT, FZ + d / 2);
    c.rotation.x = Math.PI / 2;
    // slots run along x; ours over the desk and behind, the meeting room's own
    const slot = (x0, x1, z, zone) => {
      box(room, x1 - x0 + 0.03, 0.02, 0.07, M.aluDark, (x0 + x1) / 2, YT - 0.008, z);
      const s = plane(room, x1 - x0, 0.045, glow(0xffffff, 1), (x0 + x1) / 2, YT - 0.019, z);
      s.rotation.x = Math.PI / 2; s.userData.reflect = 0.6; s.userData.zone = zone;
      R.slots.push(s); R.reflect.push(s);
      return s;
    };
    for (const z of [-0.32, 0.9, 2.1, 3.3, 4.4]) slot(XL + 0.3, XR - 0.25, z, z < 0 ? 'desk' : z < 2 ? 'near' : 'far');
    for (const z of [0.2, 1.4, 2.6]) slot(XR + 0.35, MX - 0.3, z, 'meeting');
    // a sprinkler or two, the smoke detector
    for (const [x, z] of [[-0.6, 0.3], [0.9, 1.6], [-0.4, 2.8]]) cyl(room, 0.018, 0.012, 0.03, 8, M.steel, x, YT - 0.015, z);
    cyl(room, 0.06, 0.06, 0.03, 16, M.white, 0.2, YT - 0.015, 1.4);
  }
  await y();
  // ---- the glass: front (z = FZ) and left (x = XL), mullions every 1.5 m, an exterior fin
  R.grime = T.grimeTex(); R.grime.wrapS = R.grime.wrapT = THREE.RepeatWrapping;
  R.wetTex = T.canvasTex(256, 512, (g) => g.clearRect(0, 0, 256, 512), { srgb: false, mip: false });
  R.glassMats = [];
  {
    const front = glassMaterial(R.grime, R.wetTex), left = glassMaterial(R.grime, R.wetTex);
    R.glassMats.push(front, left); R.frontGlass = front;
    const gf = plane(room, MX - XL, YT, front, (XL + MX) / 2, YT / 2, FZ); gf.renderOrder = 2;
    const gl = plane(room, FLOOR_Z1 - FZ, YT, left, XL, YT / 2, (FZ + FLOOR_Z1) / 2); gl.rotation.y = Math.PI / 2; gl.renderOrder = 2;
    R.glassF = gf; R.glassL = gl;
    // mullions (inside caps), head and sill channels
    const mulls = [];
    for (const x of [XL, -0.75, 0.75, 2.25, 3.75]) mulls.push(new THREE.BoxGeometry(0.05, YT, 0.1).translate(x, YT / 2, FZ + 0.02));
    for (const z of [0.72, 2.22, 3.72]) mulls.push(new THREE.BoxGeometry(0.14, YT, 0.06).translate(XL + 0.02, YT / 2, z));
    mulls.push(new THREE.BoxGeometry(MX - XL, 0.1, 0.16).translate((XL + MX) / 2, YT - 0.05, FZ + 0.02));
    mulls.push(new THREE.BoxGeometry(MX - XL, 0.05, 0.12).translate((XL + MX) / 2, 0.025, FZ + 0.02));
    mulls.push(new THREE.BoxGeometry(0.16, 0.1, FLOOR_Z1 - FZ).translate(XL + 0.02, YT - 0.05, (FZ + FLOOR_Z1) / 2));
    mulls.push(new THREE.BoxGeometry(0.12, 0.05, FLOOR_Z1 - FZ).translate(XL + 0.02, 0.025, (FZ + FLOOR_Z1) / 2));
    const mm = shadow(add(room, mergeGeometries(mulls), M.alu));
    mm.receiveShadow = false;
    // exterior: the fin at 0.6 m (a maintenance rail and sunshade) and the slab edge
    const fins = [];
    fins.push(new THREE.BoxGeometry(MX - XL + 0.3, 0.035, 0.26).translate((XL + MX) / 2 - 0.15, 0.6, FZ - 0.15));
    fins.push(new THREE.BoxGeometry(0.26, 0.035, FLOOR_Z1 - FZ + 0.3).translate(XL - 0.15, 0.6, (FZ + FLOOR_Z1) / 2 - 0.15));
    // outside mullion caps (the façade's vertical fins)
    for (const x of [XL, -0.75, 0.75, 2.25, 3.75]) { const dp = x === XL ? 0.08 : 0.14; fins.push(new THREE.BoxGeometry(0.05, YT + 1.2, dp).translate(x, YT / 2 - 0.6, FZ - 0.02 - dp / 2)); }
    for (const z of [0.72, 2.22, 3.72]) fins.push(new THREE.BoxGeometry(0.12, YT + 1.2, 0.04).translate(XL - 0.08, YT / 2 - 0.6, z));
    // the slab edge below and above, dark spandrel glass
    fins.push(new THREE.BoxGeometry(MX - XL + 0.3, 0.9, 0.04).translate((XL + MX) / 2 - 0.15, -0.45, FZ - 0.03));
    fins.push(new THREE.BoxGeometry(0.04, 0.9, FLOOR_Z1 - FZ + 0.3).translate(XL - 0.03, -0.45, (FZ + FLOOR_Z1) / 2 - 0.15));
    fins.push(new THREE.BoxGeometry(MX - XL + 0.3, 0.9, 0.04).translate((XL + MX) / 2 - 0.15, YT + 0.45, FZ - 0.03));
    fins.push(new THREE.BoxGeometry(0.04, 0.9, FLOOR_Z1 - FZ + 0.3).translate(XL - 0.03, YT + 0.45, (FZ + FLOOR_Z1) / 2 - 0.15));
    shadow(add(room, mergeGeometries(fins), std(0x3a4046, { metalness: 0.75, roughness: 0.4 })));
    // the floors below: a strip of their glass, some lit (seen only when the dev leans to the window)
    const below = T.canvasTex(256, 64, (g, w, h) => {
      g.fillStyle = '#05070a'; g.fillRect(0, 0, w, h);
      for (let i = 0; i < 40; i++) { if (rnd() < 0.3) { g.fillStyle = rnd() < 0.5 ? '#3a3326' : '#26303a'; g.fillRect(i * 6.4, 8, 5.6, 40); } }
    });
    const bl = plane(room, MX - XL, 3, new THREE.MeshBasicMaterial({ map: below, color: new THREE.Color(0.5, 0.5, 0.5) }), (XL + MX) / 2, -2.4, FZ - 0.05);
    R.belowMat = bl.material;
  }
  await y();
  // ---- roller blinds: one cassette, three shades (one per pane in our corner)
  R.blinds = [];
  {
    const fab = T.canvasTex(64, 64, (g, w, h) => { g.fillStyle = 'rgba(128,132,136,0.86)'; g.fillRect(0, 0, w, h); g.fillStyle = 'rgba(0,0,0,0.22)'; for (let y = 0; y < h; y += 2) g.fillRect(0, y, w, 1); for (let x = 0; x < w; x += 3) g.fillRect(x, 0, 1, h); }, { repeat: [8, 20] });
    box(room, XR - XL, 0.09, 0.1, M.aluDark, (XL + XR) / 2, YT - 0.14, FZ + 0.12);
    for (const [x0, x1] of [[XL + 0.04, -0.78], [-0.72, 0.72], [0.78, XR - 0.02]]) {
      const geo = new THREE.PlaneGeometry(x1 - x0, 1); geo.translate(0, -0.5, 0);
      const mat = new THREE.MeshStandardMaterial({ map: fab, transparent: true, roughness: 0.9, side: THREE.DoubleSide, depthWrite: false });
      const m = add(room, geo, mat, (x0 + x1) / 2, YT - 0.18, FZ + 0.13);
      const rail = box(room, x1 - x0, 0.025, 0.02, M.aluDark, (x0 + x1) / 2, YT - 0.18, FZ + 0.13);
      m.castShadow = true; m.scale.y = 0.001; m.renderOrder = 3;
      R.blinds.push({ m, rail, drop: 0 });
    }
  }
  await y();
  // ---- right: the oak wall (print, clocks, sign), then the meeting room's glass
  {
    const oakTex = T.canvasTex(256, 512, (g, w, h) => {
      g.fillStyle = '#3e3630'; g.fillRect(0, 0, w, h);
      for (let i = 0; i < 90; i++) { g.strokeStyle = `rgba(${rnd() < 0.5 ? '20,14,10' : '110,90,72'},${0.05 + rnd() * 0.08})`; g.lineWidth = 0.5 + rnd() * 1.5; const x = rnd() * w; g.beginPath(); g.moveTo(x, 0); g.bezierCurveTo(x + rnd() * 8 - 4, h / 3, x + rnd() * 8 - 4, h * 0.66, x + rnd() * 6 - 3, h); g.stroke(); }
      g.fillStyle = 'rgba(10,8,6,0.7)'; for (let x = 0; x < w; x += 64) g.fillRect(x, 0, 2, h);
    }, { repeat: [2, 1] });
    oakTex.anisotropy = aniso;
    const wl = plane(room, 0.35 - FZ, YT, std(0xffffff, { map: oakTex, roughness: 0.5 }), XR, YT / 2, (FZ + 0.35) / 2);
    wl.rotation.y = -Math.PI / 2; wl.receiveShadow = true;
    box(room, 0.06, YT, 0.08, M.aluDark, XR, YT / 2, 0.37);
    // the print
    const pr = new THREE.Group(); pr.position.set(XR - 0.02, 1.5, -0.24); pr.rotation.y = -Math.PI / 2; room.add(pr);
    const pt = T.innovationTex(); pt.anisotropy = aniso;
    box(pr, 0.52, 0.69, 0.025, M.black, 0, 0, -0.005);
    plane(pr, 0.48, 0.64, std(0xffffff, { map: pt, roughness: 0.25 }), 0, 0, 0.0085);
    // a glass front: a faint highlight
    const pg = plane(pr, 0.48, 0.64, new THREE.MeshStandardMaterial({ color: 0xffffff, transparent: true, opacity: 0.06, roughness: 0.05, metalness: 1 }), 0, 0, 0.0095);
    R.print = pr;
    // a brass picture light over the frame: its warm wash is painted on (no extra lamp to shade)
    const brass = std(0xb8913f, { metalness: 0.9, roughness: 0.3 });
    cyl(pr, 0.012, 0.012, 0.3, 10, brass, 0, 0.4, 0.07).rotation.z = Math.PI / 2;
    bar(pr, [0, 0.36, 0], [0, 0.4, 0.07], 0.005, brass);
    // a soft cone from the lamp: brightest just under it, fading down and out to the sides
    const washTex = T.canvasTex(128, 160, (g, w, h) => { g.save(); g.translate(w / 2, 0); g.scale(0.4, 1); const gr = g.createRadialGradient(0, 0, 4, 0, 6, h); gr.addColorStop(0, 'rgba(255,214,160,0.95)'); gr.addColorStop(0.4, 'rgba(255,200,140,0.4)'); gr.addColorStop(1, 'rgba(255,190,130,0)'); g.fillStyle = gr; g.fillRect(-w / 0.4, 0, 2 * w / 0.4, h); g.restore(); }, { srgb: false });
    R.wash = plane(pr, 0.62, 0.82, new THREE.MeshBasicMaterial({ map: washTex, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, color: new THREE.Color(0.3, 0.24, 0.17) }), 0, 0.0, 0.011);
    R.wash.renderOrder = 4;
    R.washBulb = plane(pr, 0.26, 0.012, glow(0xffd9a0, 2), 0, 0.392, 0.07); R.washBulb.rotation.x = Math.PI / 2;
    // world clocks
    R.clocks = [];
    const labels = [['LONDON', 0], ['NEW YORK', -5], ['TOKYO', 9], ['DEADLINE', 0]];
    labels.forEach(([label, off], i) => {
      const tex = T.clockFaceTex(); tex.anisotropy = aniso;
      const z = -0.64 + i * 0.27;
      const c = plane(room, 0.2, 0.234, new THREE.MeshStandardMaterial({ map: tex, transparent: true, roughness: 0.3 }), XR - 0.015, 2.28, z);
      c.rotation.y = -Math.PI / 2;
      cyl(room, 0.104, 0.104, 0.02, 24, M.black, XR - 0.01, 2.28 + 0.017, z).rotation.z = Math.PI / 2;
      c.position.x = XR - 0.022;
      R.clocks.push({ tex, label, off, shown: '' });
    });
    // FLOOR 54 sign and the blinds' wall panel
    const st = T.columnSignTex(); st.anisotropy = aniso;
    const sg = plane(room, 0.13, 0.26, std(0xffffff, { map: st, roughness: 0.4 }), XR - 0.012, 1.48, 0.2); sg.rotation.y = -Math.PI / 2;
    const bp = plane(room, 0.07, 0.105, std(0xffffff, { map: T.blindPanelTex(), roughness: 0.4 }), XR - 0.012, 1.12, 0.2); bp.rotation.y = -Math.PI / 2;
    R.blindLed = plane(room, 0.008, 0.008, glow(0x46ff8a, 2), XR - 0.0115, 1.07, 0.2); R.blindLed.rotation.y = -Math.PI / 2;
    // the credenza and the espresso machine
    const cr = shadow(box(room, 0.42, 0.6, 1.0, M.graphite, XR - 0.23, 0.32, -0.22));
    box(room, 0.42, 0.02, 1.0, std(0x1e2023, { roughness: 0.25 }), XR - 0.23, 0.63, -0.22);
    box(room, 0.4, 0.02, 0.98, M.black, XR - 0.23, 0.02, -0.22);
    for (const z of [-0.47, 0.03]) box(room, 0.005, 0.5, 0.004, M.alu, XR - 0.442, 0.34, z);
    const em = new THREE.Group(); em.position.set(XR - 0.24, 0.64, -0.5); em.rotation.y = -Math.PI / 2; room.add(em); shadow(em);
    box(em, 0.3, 0.34, 0.34, M.steel, 0, 0.17, 0);
    box(em, 0.3, 0.03, 0.34, M.black, 0, 0.355, 0);
    box(em, 0.26, 0.012, 0.12, M.black, 0, 0.012, 0.21);
    cyl(em, 0.03, 0.035, 0.05, 12, M.steel, -0.05, 0.25, 0.2);
    const handle = box(em, 0.02, 0.02, 0.12, M.black, -0.05, 0.22, 0.27); handle.rotation.y = 0.5;
    plane(em, 0.16, 0.06, std(0xffffff, { map: T.stickerTex(), roughness: 0.5 }), 0.07, 0.25, 0.1705).rotation.z = 0.08;
    R.machineLed = plane(em, 0.012, 0.012, glow(0x5ad1ff, 2), 0.1, 0.3, 0.1705);
    R.espresso = em;
    // a stack of cups on the credenza
    R.cupGeo = (() => {
      const pts = [[0, 0], [0.024, 0], [0.027, 0.004], [0.03, 0.03], [0.032, 0.05], [0.029, 0.05], [0.027, 0.03], [0.022, 0.006], [0, 0.006]].map(([x, y]) => new THREE.Vector2(x, y));
      return new THREE.LatheGeometry(pts, 16);
    })();
    for (let i = 0; i < 3; i++) add(room, R.cupGeo, M.ceramic, XR - 0.2, 0.64 + i * 0.044, -0.08);
  }
  await y();
  // ---- meeting room: partition glass with a frosted band, table, chairs, the starfish
  {
    const pm = glassMaterial(R.grime, R.wetTex); pm.uniforms.uAbsorb.value = 0.05; R.glassMats.push(pm);
    const pg = plane(room, 3.2 - 0.35, YT, pm, XR, YT / 2, (0.35 + 3.2) / 2); pg.rotation.y = -Math.PI / 2; pg.renderOrder = 2;
    const mg = glassMaterial(R.grime, R.wetTex); mg.uniforms.uAbsorb.value = 0.05; R.glassMats.push(mg);
    const fg = plane(room, 3.2 + 0.2, YT, mg, MX, YT / 2, (3.2 - 0.2) / 2); fg.rotation.y = -Math.PI / 2; fg.renderOrder = 2;
    const bands = T.canvasTex(512, 32, (g, w, h) => { g.clearRect(0, 0, w, h); g.fillStyle = 'rgba(235,240,242,0.55)'; for (let x = 4; x < w; x += 10) g.fillRect(x, 4, 6, h - 8); }, { repeat: [3, 1] });
    const band = plane(room, 3.2 - 0.35, 0.2, new THREE.MeshStandardMaterial({ map: bands, transparent: true, roughness: 0.8, depthWrite: false }), XR - 0.003, 1.08, (0.35 + 3.2) / 2);
    band.rotation.y = -Math.PI / 2; band.renderOrder = 3;
    const parts = [];
    for (const z of [1.3, 2.25]) parts.push(new THREE.BoxGeometry(0.05, YT, 0.05).translate(XR, YT / 2, z));
    parts.push(new THREE.BoxGeometry(0.05, 0.06, 3.2 - 0.35).translate(XR, YT - 0.03, (0.35 + 3.2) / 2));
    for (const z of [0.9, 2.1]) parts.push(new THREE.BoxGeometry(0.05, YT, 0.05).translate(MX, YT / 2, z));
    parts.push(new THREE.BoxGeometry(0.4, YT, 0.6).translate(MX + 0.2, YT / 2, -0.5));   // the core's corner
    add(room, mergeGeometries(parts), M.aluDark);
    // door handle bar
    bar(room, [XR - 0.03, 0.85, 2.4], [XR - 0.03, 1.45, 2.4], 0.012, M.steel);
    // the back wall of the meeting room, whiteboard on it
    plane(room, MX - XR, YT, M.plaster, (XR + MX) / 2, YT / 2, 3.2).rotation.y = Math.PI;
    const wb = plane(room, 1.6, 0.8, std(0xffffff, { map: T.whiteboardTex(), roughness: 0.2 }), (XR + MX) / 2, 1.45, 3.19); wb.rotation.y = Math.PI;
    // table
    const tbl = shadow(box(room, 1.1, 0.04, 2.5, std(0xd8d4cc, { roughness: 0.25 }), 2.95, 0.73, 1.45));
    R.reflect.push(tbl); tbl.userData.reflect = 0.06;
    for (const z of [0.5, 2.4]) box(room, 0.08, 0.7, 0.5, M.black, 2.95, 0.36, z);
    const sp = cyl(room, 0.11, 0.13, 0.025, 3, M.black, 2.95, 0.765, 1.45); sp.rotation.y = 0.3;
    // chairs: one merged geometry, instanced
    const chair = mergeGeometries([
      new THREE.BoxGeometry(0.48, 0.07, 0.46).translate(0, 0.46, 0),
      new THREE.BoxGeometry(0.46, 0.38, 0.06).translate(0, 0.7, 0.22),
      new THREE.CylinderGeometry(0.03, 0.03, 0.4, 6).translate(0, 0.24, 0),
      new THREE.CylinderGeometry(0.28, 0.28, 0.03, 5).translate(0, 0.03, 0),
    ]);
    const seats = [];
    for (let i = 0; i < 4; i++) { seats.push([2.25, 0.4 + i * 0.68, -Math.PI / 2 + (rnd() - 0.5) * 0.4]); seats.push([3.65, 0.4 + i * 0.68, Math.PI / 2 + (rnd() - 0.5) * 0.4]); }
    const ci = new THREE.InstancedMesh(chair, std(0x23272c, { roughness: 0.7 }), seats.length);
    const mm = new THREE.Matrix4(), q = new THREE.Quaternion(), Y = new THREE.Vector3(0, 1, 0);
    seats.forEach(([x, z, ry], i) => ci.setMatrixAt(i, mm.compose(new THREE.Vector3(x, 0, z), q.setFromAxisAngle(Y, ry), new THREE.Vector3(1, 1, 1))));
    room.add(ci); ci.castShadow = true;
    // a glass of water nobody drank
    cyl(room, 0.03, 0.026, 0.1, 10, new THREE.MeshStandardMaterial({ color: 0xcfe6f0, transparent: true, opacity: 0.35, roughness: 0.05 }), 2.7, 0.8, 0.9);
    // the executive (pacing on a call; hidden until the gag)
    R.exec = makeFigure({ cloth: 0x1c1f26, trousers: 0x1a1c22, skin: 0xa77e64, hair: 0x2a2420, shirt: 0xdfe2e4 });
    room.add(R.exec.g); R.exec.g.position.set(4.06, 0, 2.75); R.exec.g.visible = false;
    // the phone in his right hand
    box(R.exec.arms[1].hand, 0.012, 0.075, 0.036, M.black, -0.012, -0.05, 0.0);
    // the meeting room's own light
    R.meetLight = new THREE.PointLight(0xfff0e0, 0, 6, 2); R.meetLight.position.set(2.95, 2.5, 1.0); room.add(R.meetLight);
  }
  await y();
  // ---- lift lobby beyond the meeting room
  {
    // the lift wall, with two door openings (z 0.2–1.2 and 1.6–2.6, 2.2 m high)
    const lw = std(0x8c8478, { roughness: 0.8 });
    for (const [z0, z1, y0] of [[-0.2, 0.2, 0], [1.2, 1.6, 0], [2.6, 3.2, 0], [0.2, 1.2, 2.2], [1.6, 2.6, 2.2]]) {
      const w = plane(room, z1 - z0, YT - y0, lw, LIFT_X + 0.01, (YT + y0) / 2, (z0 + z1) / 2); w.rotation.y = -Math.PI / 2;
    }
    plane(room, LIFT_X - MX, YT, std(0x6e6a64, { roughness: 0.8 }), (MX + LIFT_X) / 2, YT / 2, -0.2);
    R.lifts = [];
    const steel = new THREE.MeshStandardMaterial({ color: 0xb4b8bb, metalness: 0.9, roughness: 0.3 });
    for (const z of [0.7, 2.1]) {
      const g = new THREE.Group(); g.position.set(LIFT_X - 0.01, 0, z); g.rotation.y = -Math.PI / 2; room.add(g);
      // a steel surround (jambs and header), the shaft behind it
      box(g, 0.12, 2.45, 0.05, M.black, -0.56, 1.225, 0.0); box(g, 0.12, 2.45, 0.05, M.black, 0.56, 1.225, 0.0); box(g, 1.24, 0.14, 0.05, M.black, 0, 2.31, 0.0);
      // the car, lit, behind the doors: a back wall and two side walls catching its light
      const car = plane(g, 1.0, 2.2, glow(0xfff4e0, 0.2), 0, 1.1, -0.9);
      const cw = new THREE.MeshStandardMaterial({ color: 0x8a8580, roughness: 0.5, emissive: 0x000000 });
      for (const sx of [-0.5, 0.5]) { const w = plane(g, 0.9, 2.2, cw, sx, 1.1, -0.45); w.rotation.y = sx < 0 ? Math.PI / 2 : -Math.PI / 2; }
      const cf = plane(g, 1.0, 0.9, cw, 0, 0.002, -0.45); cf.rotation.x = -Math.PI / 2;
      car.userData.reflect = 1; R.reflect.push(car);
      // the doors run just behind the wall face, so they slide away behind it
      const dl = box(g, 0.5, 2.2, 0.02, steel, -0.25, 1.1, -0.04);
      const dr = box(g, 0.5, 2.2, 0.02, steel, 0.25, 1.1, -0.04);
      const it = T.liftIndicatorTex();
      const ind = plane(g, 0.24, 0.12, new THREE.MeshBasicMaterial({ map: it, color: new THREE.Color(1.6, 1.6, 1.6) }), 0, 2.6, 0.003);
      R.lifts.push({ g, car, cw, dl, dr, it, ind, t: -99, shown: '' });
    }
    box(room, 0.06, 0.12, 0.08, M.steel, LIFT_X - 0.04, 1.1, 1.4);   // call buttons
    R.lobbyLight = new THREE.PointLight(0xffd9a8, 4, 6, 2); R.lobbyLight.position.set(5.3, 2.6, 1.4); room.add(R.lobbyLight);
    const dlGeo = new THREE.CircleGeometry(0.07, 16);
    for (const z of [0.4, 1.4, 2.4]) { const d = add(room, dlGeo, glow(0xffe2b0, 3), 5.3, YT - 0.005, z); d.rotation.x = Math.PI / 2; d.userData.reflect = 0.8; R.reflect.push(d); }
  }
  await y();
  // ---- behind: the dark floor, a few desks, the core wall with an EXIT sign
  {
    plane(room, FLOOR_X1 - XL, YT, std(0x34373b, { roughness: 0.9 }), (XL + FLOOR_X1) / 2, YT / 2, FLOOR_Z1).rotation.y = Math.PI;
    for (const [x, z] of [[-0.4, 2.6], [0.9, 2.6], [-0.4, 3.9], [0.9, 3.9]]) {
      box(room, 1.3, 0.03, 0.7, std(0x3a3a3a), x, 0.73, z);
      box(room, 0.5, 0.32, 0.02, M.black, x, 1.0, z - 0.2);
    }
    const ex = T.canvasTex(256, 96, (g, w, h) => { g.fillStyle = '#0f8f3c'; g.fillRect(0, 0, w, h); g.fillStyle = '#e9fff0'; g.font = '700 54px Helvetica, Arial, sans-serif'; g.textAlign = 'center'; g.fillText('EXIT', w / 2 + 20, 68); g.fillRect(28, 40, 40, 10); g.beginPath(); g.moveTo(20, 45); g.lineTo(40, 28); g.lineTo(40, 62); g.fill(); });
    const es = plane(room, 0.34, 0.13, new THREE.MeshBasicMaterial({ map: ex, color: new THREE.Color(2.2, 2.2, 2.2) }), 0.2, 2.4, FLOOR_Z1 - 0.01);
    es.rotation.y = Math.PI; es.userData.reflect = 1; R.reflect.push(es); R.exitSign = es;
  }

  await y();
  // ---- the desk: a walnut slab on black steel sleds
  {
    const top = shadow(box(room, 1.56, 0.035, 0.73, std(0xffffff, { map: walnut, roughness: 0.38, envMapIntensity: 0.9 }), 0, DESK_Y - 0.0175, -0.315));
    top.userData.reflect = 0.05; R.reflect.push(top);
    for (const x of [-0.7, 0.7]) {
      shadow(box(room, 0.04, DESK_Y - 0.035, 0.04, M.black, x, (DESK_Y - 0.035) / 2, -0.62));
      shadow(box(room, 0.04, DESK_Y - 0.035, 0.04, M.black, x, (DESK_Y - 0.035) / 2, 0.0));
      box(room, 0.04, 0.03, 0.66, M.black, x, 0.015, -0.31);
      box(room, 0.04, 0.03, 0.66, M.black, x, DESK_Y - 0.05, -0.31);
    }
    box(room, 1.36, 0.08, 0.14, M.black, 0, DESK_Y - 0.12, -0.55);   // cable tray
  }
  await y();
  // ---- laptop (the night-shift footprint): space grey
  {
    const lap = new THREE.Group(); lap.position.set(0, DESK_Y, -0.12); room.add(lap);
    const shell = std(0x5a5e64, { metalness: 0.75, roughness: 0.32 });
    shadow(box(lap, 0.34, 0.016, 0.23, shell, 0, 0.008, 0));
    const kt = T.keyboardTex(); kt.anisotropy = aniso;
    plane(lap, 0.29, 0.105, std(0xffffff, { map: kt, roughness: 0.6 }), 0, 0.0165, -0.03).rotation.x = -Math.PI / 2;
    plane(lap, 0.11, 0.065, std(0x4c5056, { metalness: 0.6, roughness: 0.25 }), 0, 0.0165, 0.07).rotation.x = -Math.PI / 2;
    const lid = new THREE.Group(); lid.position.set(0, 0.016, -0.115); lid.rotation.x = -0.24; lap.add(lid);
    shadow(box(lid, 0.34, 0.225, 0.007, shell, 0, 0.1125, -0.0035));
    box(lid, 0.336, 0.221, 0.001, M.black, 0, 0.1125, 0.0002);
    const sw = 0.31, sh = sw / 1.6;
    const screen = new THREE.Mesh(new THREE.PlaneGeometry(sw, sh), new THREE.MeshBasicMaterial({ map: screenTexture, toneMapped: false, color: new THREE.Color(1.3, 1.3, 1.3) }));
    screen.position.set(0, 0.114, 0.0008); screen.layers.enable(SCREEN_LAYER); lid.add(screen);
    R.screen = screen; R.lid = lid;
    // a soft spill of screen light on the desk in front of it
    const spill = T.canvasTex(64, 64, (g) => { const gr = g.createRadialGradient(32, 32, 0, 32, 32, 32); gr.addColorStop(0, 'rgba(255,255,255,0.5)'); gr.addColorStop(1, 'rgba(255,255,255,0)'); g.fillStyle = gr; g.fillRect(0, 0, 64, 64); }, { srgb: false });
    R.spill = plane(room, 0.6, 0.4, new THREE.MeshBasicMaterial({ map: spill, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, color: new THREE.Color(0.1, 0.12, 0.16) }), 0, DESK_Y + 0.001, 0.02);
    R.spill.rotation.x = -Math.PI / 2;
    // the charger cable dropping off the back of the desk
    tube(room, [[0.17, DESK_Y + 0.006, -0.18], [0.3, DESK_Y + 0.004, -0.42], [0.38, DESK_Y + 0.004, -0.6], [0.42, DESK_Y - 0.04, -0.69], [0.43, DESK_Y - 0.14, -0.62]], 0.003, M.black, 5, 30);
  }
  await y();
  // ---- the desk lamp: a slim black architect's lamp, back right
  {
    const L = new THREE.Group(); L.position.set(0.58, DESK_Y, -0.54); room.add(L);
    shadow(cyl(L, 0.075, 0.08, 0.018, 24, M.black, 0, 0.009, 0));
    const a1 = [0, 0.02, 0], a2 = [-0.06, 0.4, 0.06], a3 = [-0.26, 0.5, 0.2];
    shadow(bar(L, a1, a2, 0.006, M.black)); shadow(bar(L, a2, a3, 0.006, M.black));
    cyl(L, 0.012, 0.012, 0.02, 8, M.alu, ...a2).rotation.z = Math.PI / 2;
    const head = new THREE.Group(); head.position.set(...a3); L.add(head);
    head.rotation.set(-0.55, 0.0, 0.25);
    const shade = new THREE.Mesh(new THREE.CylinderGeometry(0.03, 0.055, 0.12, 20, 1, true), std(0x111214, { side: THREE.DoubleSide, roughness: 0.4 }));
    shade.rotation.x = 0; shade.position.y = -0.04; head.add(shade); shade.castShadow = true;
    const bulb = add(head, new THREE.CircleGeometry(0.05, 20), glow(0xffd9a0, 4), 0, -0.098, 0); bulb.rotation.x = Math.PI / 2;
    bulb.userData.reflect = 0.22; R.reflect.push(bulb); R.lampBulb = bulb;
    const spot = new THREE.SpotLight(0xffd2a0, 1.8, 3, 0.7, 0.7, 2);
    spot.position.copy(head.position).add(L.position);
    spot.target.position.set(0.35, DESK_Y, -0.28); room.add(spot.target);
    spot.castShadow = true; spot.shadow.mapSize.setScalar(1024); spot.shadow.bias = -0.0008; spot.shadow.camera.near = 0.05; spot.shadow.camera.far = 3;
    room.add(spot); R.lamp = spot;
  }
  await y();
  // ---- the orchid: Facilities' asset #00731
  {
    const O = new THREE.Group(); O.position.set(-0.56, DESK_Y, -0.48); room.add(O); R.orchid = O;
    shadow(box(O, 0.12, 0.11, 0.12, M.ceramic, 0, 0.055, 0));
    box(O, 0.105, 0.005, 0.105, std(0x4b3b2a, { roughness: 1 }), 0, 0.106, 0);
    // leaves: broad, glossy, arching out of the pot
    // Phalaenopsis leaves: broad, oblong, keeled along the midrib, arching out over the pot rim in
    // two opposite ranks (the younger pair smaller)
    const leafMat = std(0x2f5c2e, { roughness: 0.26, side: THREE.DoubleSide, envMapIntensity: 1.3 });
    const L = 0.175, W = 0.066;
    const leafGeo = new THREE.PlaneGeometry(1, 1, 6, 12);
    {
      const p = leafGeo.attributes.position;
      for (let i = 0; i < p.count; i++) {
        const sx = p.getX(i), t = p.getY(i) + 0.5;                       // across −0.5..0.5, base→tip 0..1
        const w = W * Math.pow(Math.sin(Math.PI * (0.12 + 0.88 * t)), 0.55) * (t < 0.08 ? 0.55 + t * 5 : 1);
        // local −z is the upper face once tilted: the tip arches down (+z), the edges cup up (−z)
        p.setXYZ(i, sx * w, t * L, t * t * L * 0.3 - Math.abs(sx) * w * 0.32);
      }
      leafGeo.computeVertexNormals();
    }
    R.leaves = [];
    [[0.95, 1.0, 1.0], [0.95 + Math.PI, 0.95, 0.95], [1.35, 0.8, 0.78], [1.35 + Math.PI, 0.76, 0.72]].forEach(([ry, rx, k]) => {
      const l = add(O, leafGeo, leafMat, 0, 0.112, 0); l.rotation.set(rx, ry, 0, 'YXZ'); l.scale.setScalar(k);
      l.castShadow = true; l.userData.rx = rx; R.leaves.push(l);
    });
    // the stake and the flower spike: a chain of segments so it can bow
    cyl(O, 0.002, 0.002, 0.42, 4, std(0x7a5a3a), 0.012, 0.32, 0.01);
    const stemMat = std(0x4b6a3a, { roughness: 0.6 });
    const petal = std(0xf7f2f4, { roughness: 0.45, side: THREE.DoubleSide });
    const lip = std(0xb0336a, { roughness: 0.5, side: THREE.DoubleSide });
    const segs = []; let parent = O, y0 = 0.11;
    for (let i = 0; i < 9; i++) {
      const s = new THREE.Group(); s.position.set(0, i === 0 ? y0 : 0.055, 0); parent.add(s);
      cyl(s, 0.0025, 0.003, 0.056, 5, stemMat, 0, 0.028, 0);
      s.userData.base = i < 6 ? 0.02 : 0.22 + (i - 6) * 0.12; s.rotation.z = -s.userData.base;
      segs.push(s); parent = s;
    }
    R.stem = segs;
    // flowers on the last segments
    R.flowers = [];
    const petGeo = new THREE.CircleGeometry(0.022, 10); petGeo.scale(1, 0.85, 1);
    // five petals, cupped, as one geometry
    const flowerGeo = mergeGeometries(Array.from({ length: 5 }, (_, j) => {
      const o = new THREE.Object3D(); o.rotation.set(0, 0, j / 5 * Math.PI * 2); o.translateY(0.018); o.rotation.x = 0.2; o.updateMatrix();
      return petGeo.clone().applyMatrix4(o.matrix);
    }));
    const fl = (seg, k) => {
      const f = new THREE.Group(); f.position.set(0.02, 0.04, 0.006 * k); seg.add(f);
      add(f, flowerGeo, petal, 0, 0, 0);
      add(f, new THREE.SphereGeometry(0.009, 6, 5), lip, 0, -0.008, 0.008);
      f.rotation.y = (k - 1.5) * 0.35; f.castShadow = true;
      R.flowers.push(f);
    };
    [5, 6, 7, 8].forEach((i, k) => fl(segs[i], k));
    // the care tag stuck in the pot
    const tag = plane(O, 0.026, 0.052, std(0xffffff, { map: T.careTagTex(), side: THREE.DoubleSide, roughness: 0.5 }), 0.035, 0.135, 0.062);
    tag.rotation.set(-0.15, -0.35, 0.08);
    // fallen petals (droop)
    R.fallen = [];
    for (let i = 0; i < 4; i++) { const p = add(room, petGeo, petal, -0.48 + rnd() * 0.12, DESK_Y + 0.002 + i * 0.0003, -0.38 + rnd() * 0.12); p.rotation.set(-Math.PI / 2, 0, rnd() * 6); p.visible = false; R.fallen.push(p); }
  }
  await y();
  // ---- the hot-desk card, the flat printout, the telescope
  {
    const tc = T.tentTex(); tc.anisotropy = aniso;
    const tg = new THREE.Group(); tg.position.set(-0.4, DESK_Y, -0.02); tg.rotation.y = 0.35; room.add(tg);
    const face = plane(tg, 0.12, 0.06, std(0xffffff, { map: tc, roughness: 0.6 }), 0, 0.028, 0.012); face.rotation.x = -0.38;
    const back = plane(tg, 0.12, 0.06, std(0xf3f1ec), 0, 0.028, -0.012); back.rotation.x = 0.38; back.rotation.y = Math.PI;
    shadow(tg);
    const pt = T.printoutTex(); pt.anisotropy = aniso;
    const po = plane(room, 0.21, 0.27, std(0xffffff, { map: pt, roughness: 0.8 }), -0.3, DESK_Y + 0.0015, -0.34); po.rotation.set(-Math.PI / 2, 0, 0.32); po.receiveShadow = true;
    // the telescope in the corner, aimed at the competition
    const S = new THREE.Group(); S.position.set(-1.07, 0, -0.38); room.add(S); R.telescope = S;
    const wood = std(0x6a4a2e, { roughness: 0.45 });
    for (let i = 0; i < 3; i++) { const a = i / 3 * Math.PI * 2 + 0.4; shadow(bar(S, [Math.cos(a) * 0.24, 0, Math.sin(a) * 0.24], [0, 1.05, 0], 0.014, wood)); }
    cyl(S, 0.05, 0.05, 0.05, 12, std(0xa8823e, { metalness: 0.9, roughness: 0.3 }), 0, 1.07, 0);
    const tb = new THREE.Group(); tb.position.set(0, 1.12, 0); S.add(tb);
    tb.rotation.set(0.12, -0.38, 0, 'YXZ');
    const brass = std(0xb8913f, { metalness: 0.95, roughness: 0.25 });
    shadow(cyl(tb, 0.04, 0.05, 0.75, 16, brass, 0, 0, -0.1)).rotation.x = Math.PI / 2;
    cyl(tb, 0.055, 0.055, 0.06, 16, M.black, 0, 0, -0.48).rotation.x = Math.PI / 2;
    cyl(tb, 0.016, 0.02, 0.12, 10, M.black, 0, 0, 0.32).rotation.x = Math.PI / 2;
    const pq = plane(S, 0.09, 0.0225, std(0xffffff, { map: T.plaqueTex(), metalness: 0.6, roughness: 0.35 }), 0, 1.04, 0.052);
    pq.rotation.y = 0.2;
  }
  await y();
  // ---- cups (cans), bottles, printout balls (butts)
  {
    const cupMat = M.ceramic;
    const saucerGeo = new THREE.CylinderGeometry(0.055, 0.045, 0.008, 20);
    const handleGeo = new THREE.TorusGeometry(0.012, 0.0035, 6, 10, Math.PI * 1.3);
    const coffee = new THREE.MeshStandardMaterial({ color: 0x2a160c, roughness: 0.15 });
    // saucer, cup and handle as one mesh (one draw call per cup)
    const handleG = handleGeo.clone().rotateZ(-0.65).translate(0.032, 0.035, 0);
    const china = mergeGeometries([saucerGeo.clone().translate(0, 0.004, 0), R.cupGeo.clone().toNonIndexed().translate(0, 0.008, 0), handleG].map(g => (g.index ? g.toNonIndexed() : g)).map(g => { for (const k of Object.keys(g.attributes)) if (!['position', 'normal', 'uv'].includes(k)) g.deleteAttribute(k); return g; }));
    const mkCup = (x, z, ry) => {
      const g = new THREE.Group(); g.position.set(x, DESK_Y, z); g.rotation.y = ry; room.add(g);
      add(g, china, cupMat, 0, 0, 0); g.userData.cup = true;
      const c = add(g, new THREE.CircleGeometry(0.024, 14), coffee, 0, 0.04, 0); c.rotation.x = -Math.PI / 2;
      shadow(g); g.visible = false; return g;
    };
    const bottleMat = new THREE.MeshPhysicalMaterial({ color: 0x6f94a0, roughness: 0.04, transparent: true, opacity: 0.32, metalness: 0.1, envMapIntensity: 1.8 });
    const bl = T.bottleTex(); bl.anisotropy = aniso;
    const labelMat = std(0xffffff, { map: bl, transparent: true, roughness: 0.5 });
    const mkBottle = (x, z, ry) => {
      const g = new THREE.Group(); g.position.set(x, DESK_Y, z); g.rotation.y = ry; room.add(g);
      const pts = [[0, 0], [0.034, 0], [0.036, 0.01], [0.036, 0.2], [0.03, 0.235], [0.013, 0.26], [0.013, 0.285], [0, 0.285]].map(([a, b]) => new THREE.Vector2(a, b));
      add(g, new THREE.LatheGeometry(pts, 20), bottleMat, 0, 0, 0);
      add(g, new THREE.CylinderGeometry(0.0365, 0.0365, 0.09, 20, 1, true), labelMat, 0, 0.12, 0);
      cyl(g, 0.0145, 0.0145, 0.02, 12, M.black, 0, 0.292, 0);
      g.visible = false; return g;
    };
    R.cups = [
      mkCup(0.3, -0.02, 0.4), mkCup(0.4, -0.2, 1.3), mkBottle(0.47, -0.38, 0.6), mkCup(0.25, -0.33, 2.2),
      mkCup(0.52, -0.08, -0.6), mkCup(0.36, 0.02, 2.8), mkBottle(-0.1, -0.58, 0.2), mkCup(0.62, -0.25, 0.2),
      mkCup(-0.66, -0.2, 1.0), mkCup(0.16, -0.44, -1.2), mkBottle(0.66, -0.4, 1.4), mkCup(-0.2, -0.06, 0.9),
    ];
    // crumpled printouts
    const paper = std(0xf0efea, { roughness: 0.85, flatShading: true });
    const mkBall = (x, y, z, s) => {
      const geo = new THREE.IcosahedronGeometry(0.035 * s, 1);
      const p = geo.attributes.position;
      for (let i = 0; i < p.count; i++) { const k = 0.72 + rnd() * 0.5; p.setXYZ(i, p.getX(i) * k, p.getY(i) * k, p.getZ(i) * k); }
      geo.computeVertexNormals();
      const m = add(room, geo, paper, x, y + 0.03 * s, z); m.rotation.set(rnd() * 6, rnd() * 6, rnd() * 6); m.castShadow = true; m.visible = false; return m;
    };
    R.balls = [
      mkBall(-0.6, DESK_Y, -0.18, 1), mkBall(-0.5, DESK_Y, -0.05, 0.9), mkBall(-0.95, 0, 0.25, 1.1), mkBall(-0.7, DESK_Y, -0.3, 0.85),
      mkBall(-0.8, 0, 0.5, 1), mkBall(-0.62, 0, 0.05, 1.05), mkBall(0.05, 0, 0.45, 0.95), mkBall(-1.05, 0, -0.05, 1),
    ];
    // steam over the newest cup
    const steamTex = T.canvasTex(64, 64, (g) => { const gr = g.createRadialGradient(32, 32, 0, 32, 32, 32); gr.addColorStop(0, 'rgba(255,255,255,0.7)'); gr.addColorStop(0.5, 'rgba(255,255,255,0.25)'); gr.addColorStop(1, 'rgba(255,255,255,0)'); g.fillStyle = gr; g.fillRect(0, 0, 64, 64); }, { srgb: false });
    R.steam = [];
    for (let i = 0; i < 8; i++) {
      const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: steamTex, transparent: true, opacity: 0, depthWrite: false, color: 0xe8eef2 }));
      s.renderOrder = 4; room.add(s); R.steam.push({ s, age: i * 0.5, life: 4 });
    }
  }

  await y();
  // ---- the gag actors outside: the pigeon, the window-cleaning cradle
  {
    const pg = makePigeon(); pg.g.scale.setScalar(1.15); pg.g.visible = false; room.add(pg.g);
    R.pigeon = pg.g; R.pig = pg;
  }
  {
    const C = new THREE.Group(); room.add(C); C.visible = false; R.cradle = C;
    const metal = std(0xa9b0b6, { metalness: 0.8, roughness: 0.4 }), yellow = std(0xe0b21e, { roughness: 0.5 });
    // platform 2.4 m wide, 0.7 deep; its local origin = the deck's inner edge, centred
    box(C, 2.4, 0.06, 0.7, metal, 0, 0, -0.35);
    box(C, 2.4, 0.15, 0.02, yellow, 0, 0.1, -0.69); box(C, 2.4, 0.15, 0.02, yellow, 0, 0.1, -0.01);
    for (const x of [-1.2, -0.4, 0.4, 1.2]) { bar(C, [x, 0, -0.68], [x, 1.1, -0.68], 0.018, metal); bar(C, [x, 0, -0.02], [x, 1.05, -0.02], 0.018, metal); }
    bar(C, [-1.2, 1.1, -0.68], [1.2, 1.1, -0.68], 0.02, metal); bar(C, [-1.2, 0.55, -0.68], [1.2, 0.55, -0.68], 0.015, metal);
    bar(C, [-1.2, 1.05, -0.02], [1.2, 1.05, -0.02], 0.02, metal); bar(C, [-1.2, 0.55, -0.02], [1.2, 0.55, -0.02], 0.015, metal);
    // the hoist cables, up out of sight
    for (const x of [-1.05, 1.05]) { cyl(C, 0.006, 0.006, 40, 4, M.black, x, 20, -0.35); box(C, 0.16, 0.3, 0.2, yellow, x, 1.25, -0.35); }
    // a work light on the rail
    box(C, 0.12, 0.09, 0.07, std(0x2a2c30), 0.62, 1.16, -0.7);
    const wl = add(C, new THREE.CircleGeometry(0.04, 14), glow(0xfff6e6, 0.2), 0.62, 1.16, -0.664); R.workLamp = wl;
    // the cleaner: coveralls, hi-vis vest, hard hat; he faces the glass (+z) and is seen against
    // the city, lit from behind by the cradle's own lamp
    const cl = makeFigure({ cloth: 0x252c36, trousers: 0x20262e, skin: 0x9a7460, vest: { map: T.hiVisTex() }, hat: 0xe8e8e4 });
    C.add(cl.g); cl.g.position.set(-0.15, 0.03, -0.5);
    R.cleaner = cl;
    shadow(C);
    // the squeegee lives in room space: its blade is placed on the glass each frame, its pole runs
    // back to his hand (aimArm puts the hand there)
    const sq = new THREE.Group(); room.add(sq); sq.visible = false;
    const pole = add(sq, new THREE.CylinderGeometry(0.011, 0.011, 1, 8).translate(0, 0.5, 0), std(0x2456a6, { roughness: 0.4 }));
    const blade = new THREE.Group(); sq.add(blade);
    box(blade, 0.3, 0.03, 0.03, std(0x1a1c1f, { roughness: 0.5 }), 0, 0, 0);
    box(blade, 0.3, 0.008, 0.012, std(0x0c0c0c, { roughness: 0.3 }), 0, 0, 0.019);
    R.squeegee = { g: sq, pole, blade };
    // its light lives in the room (always counted), so the gag never changes the light count
    R.cradleLight = new THREE.PointLight(0xfff2dd, 0, 5, 2); room.add(R.cradleLight);
  }

  await y();
  // ---- lights
  R.hemi = new THREE.HemisphereLight(0x9ab0c8, 0x1a1a1c, 0.3); scene.add(R.hemi);
  R.sun = new THREE.DirectionalLight(0xffffff, 0);
  R.sun.castShadow = true; R.sun.shadow.mapSize.setScalar(portrait ? 1024 : 2048);
  const sc = R.sun.shadow.camera; sc.left = -2.8; sc.right = 2.8; sc.top = 2.8; sc.bottom = -2.8; sc.near = 0.5; sc.far = 14;
  R.sun.shadow.bias = -0.0005; R.sun.shadow.normalBias = 0.02;
  R.sun.target.position.set(0, 0.6, 0.6); scene.add(R.sun, R.sun.target);
  R.fill = new THREE.DirectionalLight(0xb0c4dc, 0.3); R.fill.position.set(-0.4, 1.2, -3); R.fill.target.position.set(0.3, 0.6, 1.5); scene.add(R.fill, R.fill.target);
  R.screenLight = new THREE.PointLight(0x9fc4ff, 1.2, 2.4, 2); R.screenLight.position.set(0, 0.9, -0.1); room.add(R.screenLight);
  R.downLight = new THREE.PointLight(0xfff1de, 0.4, 4, 2); R.downLight.position.set(0.1, YT - 0.2, -0.2); room.add(R.downLight);

  await y();
  // ---- reflections in the glass: the room mirrored across each pane, its lights and a few lit
  // surfaces only, added on top of the view (the stronger the darker it is outside)
  R.mirrors = [];
  {
    const mF = new THREE.Matrix4().makeTranslation(0, 0, FZ).multiply(new THREE.Matrix4().makeScale(1, 1, -1)).multiply(new THREE.Matrix4().makeTranslation(0, 0, -FZ));
    const mL = new THREE.Matrix4().makeTranslation(XL, 0, 0).multiply(new THREE.Matrix4().makeScale(-1, 1, 1)).multiply(new THREE.Matrix4().makeTranslation(-XL, 0, 0));
    room.updateMatrixWorld(true);
    for (const mir of [mF, mL]) {
      const g = new THREE.Group(); g.matrixAutoUpdate = false; g.matrix.copy(mir); scene.add(g);
      const list = [];
      for (const src of R.reflect) {
        const mat = new THREE.MeshBasicMaterial({ color: 0x000000, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide, map: src.material.map || null, fog: false });
        const m = new THREE.Mesh(src.geometry, mat);
        m.matrixAutoUpdate = false; m.matrix.copy(src.matrixWorld); m.renderOrder = 1;
        g.add(m); list.push({ src, m });
      }
      R.mirrors.push({ g, list, front: mir === mF });
    }
  }
  return R;
}

// the reflection clones follow their originals' colour (lights switch, the lift opens)
const _c = new THREE.Color();
export function syncReflections(R, k) {
  for (const M of R.mirrors) {
    M.g.visible = k > 0.01;
    if (!M.g.visible) continue;
    for (const { src, m } of M.list) {
      const s = src.material;
      if (s.isMeshBasicMaterial) _c.copy(s.color); else _c.copy(s.color).multiplyScalar(0.25);
      m.material.color.copy(_c).multiplyScalar(k * (src.userData.reflect ?? 1) * (M.front ? 0.55 : 0.2));
      m.visible = src.visible && (src.parent?.visible ?? true);
      if (src.matrixWorldNeedsSync) m.matrix.copy(src.matrixWorld);
    }
  }
}

// Merge the static parts of the set into one mesh per look-alike opaque material: the boxes,
// legs, frames and fittings become a few dozen draw calls (shadow passes too). Anything listed in
// `keep` (and its children), anything the reflections copy, transparent or non-standard materials
// and instanced meshes stay as they are.
export function bakeStatic(room, keep) {
  room.updateMatrixWorld(true);
  const skip = new Set();
  for (const o of keep) if (o) o.traverse((c) => skip.add(c));
  const groups = new Map();
  room.traverse((o) => {
    if (!o.isMesh || o.isInstancedMesh || skip.has(o) || !o.visible || o.userData.reflect != null) return;
    const m = o.material;
    if (Array.isArray(m) || m.transparent || !m.isMeshStandardMaterial || m.isMeshPhysicalMaterial || o.layers.mask !== 1) return;
    for (let p = o.parent; p && p !== room; p = p.parent) if (!p.visible || skip.has(p)) return;
    const key = [m.color.getHex(), m.roughness, m.metalness, m.map?.uuid, m.side, m.flatShading, m.envMapIntensity, m.emissive.getHex(), o.castShadow, o.receiveShadow].join('|');
    if (!groups.has(key)) groups.set(key, { mat: m, list: [], cast: o.castShadow, recv: o.receiveShadow });
    groups.get(key).list.push(o);
  });
  const inv = new THREE.Matrix4().copy(room.matrixWorld).invert(), mw = new THREE.Matrix4();
  let n = 0;
  for (const g of groups.values()) {
    if (g.list.length < 2) continue;
    const geos = g.list.map((o) => {
      const geo = o.geometry.index ? o.geometry.toNonIndexed() : o.geometry.clone();
      for (const k of Object.keys(geo.attributes)) if (!['position', 'normal', 'uv'].includes(k)) geo.deleteAttribute(k);
      if (!geo.attributes.normal) geo.computeVertexNormals();
      if (!geo.attributes.uv) geo.setAttribute('uv', new THREE.Float32BufferAttribute(new Float32Array(geo.attributes.position.count * 2), 2));
      geo.clearGroups();
      geo.applyMatrix4(mw.multiplyMatrices(inv, o.matrixWorld));
      return geo;
    });
    const geo = mergeGeometries(geos, false);
    if (!geo) continue;
    const mesh = new THREE.Mesh(geo, g.mat); mesh.castShadow = g.cast; mesh.receiveShadow = g.recv;
    room.add(mesh);
    for (const o of g.list) o.parent.remove(o);
    n += g.list.length;
  }
  return n;
}
