// After hours: a graphic-novel ink pipeline.
//
//  1. colour pass (internal res, linear HDR) and a normal+depth pass (same res)
//  2. edge pass (internal res): ink lines from depth/normal breaks, the width
//     varied by a slow noise ("brush pressure") and boiling at 8 fps
//  3. ink pass (display res): every pixel is reduced to two inks of a small
//     printed palette and a screen decides which one shows: Ben-Day dots for
//     colour tints, hatching for shadows on paper/greys, solid ink in the deeps.
//     Paper grain, a panel border and ink eyelids on top.
//  The laptop screen is composited sharp from its own canvas (as in pixel.ts).
import * as THREE from 'three';
import { setting } from '../../settings.ts';
import { SCREEN_LAYER } from '../../pixel.ts';

export const FX_LAYER = 6;     // colour pass only: no outlines, no occlusion (steam, glass shine)

// The inks. Order matters only for readability.
export const INKS = {
  ink: '#16131c',
  navy: '#1f2b47',
  blue: '#3f7cc0',
  ice: '#a9d3ee',
  sodium: '#e8782a',
  amber: '#f5c27a',
  paper: '#f1e8d4',
  red: '#d2382f',
};
const PAL = Object.values(INKS);
const N = PAL.length;
// which pairs may be mixed by a screen (both ways). Everything mixes with ink and paper;
// spot colours mix with their own tint and the night navy.
const PAIRS = [
  ['ink', '*'], ['paper', '*'],
  ['navy', 'blue'], ['navy', 'sodium'], ['blue', 'ice'], ['sodium', 'amber'], ['navy', 'red'], ['sodium', 'red'], ['navy', 'ice'],
];
const NOPAIRS = [['paper', 'navy'], ['ice', 'red'], ['ice', 'sodium']];
// pattern when ink is the darker of the pair: 1 = hatch lines, 0 = dots
const HATCH_WITH = { navy: 1, paper: 1, ice: 0, amber: 0, blue: 0, sodium: 0, red: 0 };

const FS_VERT = /* glsl */`
varying vec2 vUv;
void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }`;

const NOISE = /* glsl */`
float hash12(vec2 p) { vec3 p3 = fract(vec3(p.xyx) * 0.1031); p3 += dot(p3, p3.yzx + 33.33); return fract((p3.x + p3.y) * p3.z); }
float vnoise(vec2 p) {
  vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash12(i), hash12(i + vec2(1, 0)), f.x), mix(hash12(i + vec2(0, 1)), hash12(i + vec2(1, 1)), f.x), f.y);
}`;

// normal (view space) + linear depth, instancing-aware
const ND_VERT = /* glsl */`
#include <common>
varying vec3 vN; varying float vD;
void main() {
  #include <beginnormal_vertex>
  #include <defaultnormal_vertex>
  #include <begin_vertex>
  #include <project_vertex>
  vN = normalize(transformedNormal); vD = -mvPosition.z;
}`;
const ND_FRAG = /* glsl */`
varying vec3 vN; varying float vD;
void main() { vec3 n = normalize(vN); if (!gl_FrontFacing) n = -n; gl_FragColor = vec4(n * 0.5 + 0.5, vD); }`;

const EDGE_FRAG = /* glsl */`
precision highp float;
uniform sampler2D tND;
uniform vec2 res;
uniform float width;      // base line width in internal px
uniform float boil;       // changes ~8x a second
varying vec2 vUv;
${NOISE}
void main() {
  vec4 c = texture2D(tND, vUv);
  float d0 = c.a > 0.0 ? c.a : 1000.0;
  vec3 n0 = c.rgb * 2.0 - 1.0;
  // brush pressure: slow noise along the page, a little boil
  vec2 q = vUv * res / 90.0;
  float press = 0.55 + 0.9 * vnoise(q + boil * 0.37);
  float near = clamp(2.2 / d0, 0.75, 1.5);
  float w = width * press * near;
  float sil = 0.0, crease = 0.0;
  for (int i = 0; i < 8; i++) {
    float a = float(i) * 0.785398;
    vec2 dir = vec2(cos(a), sin(a));
    vec4 s = texture2D(tND, vUv + dir * w / res);
    float d1 = s.a > 0.0 ? s.a : 1000.0;
    // only the nearer side draws: lines hug the silhouette
    if (d1 - d0 > 0.035 * d0 + 0.02) sil = 1.0;
    vec4 s2 = texture2D(tND, vUv + dir * w * 0.55 / res);
    float d2 = s2.a > 0.0 ? s2.a : 1000.0;
    if (abs(d2 - d0) < 0.08 * d0 && dot(n0, s2.rgb * 2.0 - 1.0) < 0.6) crease = 1.0;
  }
  gl_FragColor = vec4(sil, crease, 0.0, 1.0);
}`;

const INK_FRAG = /* glsl */`
precision highp float;
uniform sampler2D tColor;
uniform sampler2D tEdge;
uniform sampler2D tMask;
uniform sampler2D tScreen;
uniform sampler2D tPaper;
uniform vec2 outRes;
uniform vec2 inRes;
uniform float pr;          // css px -> drawing px
uniform vec3 pal[${N}];
uniform vec3 palLab[${N}];
uniform float pairOK[${N * N}];
uniform float hatchWith[${N}];
uniform float exposure;
uniform float toneLo;
uniform float toneHi;
uniform float cell;        // halftone cell, css px
uniform float hatchGap;    // hatch period, css px
uniform float border;      // panel border, css px (0 = none)
uniform float blink;
uniform float time;
uniform float boil;
uniform float screenBright;
uniform sampler2D tCaption;
uniform vec4 capRect;      // css px: x, y (from top), w, h
uniform float capAlpha;
uniform vec3 screenTint;
varying vec2 vUv;
${NOISE}
vec3 oklab(vec3 c) {
  c = clamp(c, 0.0, 1.0);
  c = mix(c / 12.92, pow((c + 0.055) / 1.055, vec3(2.4)), step(0.04045, c));
  float l = 0.4122214708 * c.r + 0.5363325363 * c.g + 0.0514459929 * c.b;
  float m = 0.2119034982 * c.r + 0.6806995451 * c.g + 0.1073969566 * c.b;
  float s = 0.0883024619 * c.r + 0.2817188376 * c.g + 0.6299787005 * c.b;
  l = pow(l, 1.0/3.0); m = pow(m, 1.0/3.0); s = pow(s, 1.0/3.0);
  return vec3(0.2104542553*l + 0.7936177850*m - 0.0040720468*s,
              1.9779984951*l - 2.4285922050*m + 0.4505937099*s,
              0.0259040371*l + 0.7827717662*m - 0.8086757660*s);
}
vec2 rot(vec2 p, float a) { float c = cos(a), s = sin(a); return vec2(c * p.x - s * p.y, s * p.x + c * p.y); }
void main() {
  vec2 frag = gl_FragCoord.xy / pr;               // css px, stable across DPR
  // the colour layer sits a hair off the line layer, like a hand-coloured page
  vec2 wob = (vec2(vnoise(frag / 40.0 + 3.1), vnoise(frag / 40.0 + 7.7)) - 0.5) * 1.4 / outRes * pr;
  vec3 lin = texture2D(tColor, vUv + wob).rgb * exposure;
  vec3 c = mix(lin * 12.92, 1.055 * pow(max(lin, vec3(0.0)), vec3(1.0/2.4)) - 0.055, step(0.0031308, lin));
  vec3 lab = oklab(c);
  // inking is decisive: lights blow out to paper, the deeps fill to solid ink
  float L0 = palLab[0].x, L1 = palLab[${N - 2}].x;
  float ln = smoothstep(toneLo, toneHi, lab.x);
  lab.x = mix(L0, L1, ln);
  lab.yz *= mix(1.0, 1.25, ln * (1.0 - ln) * 4.0);
  // the best pair of inks: c ~ mix(A, B, t)
  float best = 1e9; int ia = 0, ib = 0; float tt = 0.0;
  for (int i = 0; i < ${N}; i++) {
    for (int j = 0; j < ${N}; j++) {
      if (j <= i) continue;
      if (pairOK[i * ${N} + j] < 0.5) continue;
      vec3 a = palLab[i], b = palLab[j];
      vec3 ab = b - a; vec3 w = vec3(1.7, 1.0, 1.0);
      float t = clamp(dot((lab - a) * w, ab * w) / max(1e-5, dot(ab * w, ab * w)), 0.0, 1.0);
      vec3 d = (lab - (a + ab * t)) * w;
      float e = dot(d, d) + 0.0004 * float(t > 0.02 && t < 0.98);   // a flat ink wins ties
      if (e < best) { best = e; ia = i; ib = j; tt = t; }
    }
  }
  // dark = the darker ink, cov = how much of it shows
  vec3 A = pal[0], B = pal[0]; float LA = 0.0, LB = 0.0; float hw = 0.0; bool inkPair = false;
  for (int k = 0; k < ${N}; k++) {
    if (k == ia) { A = pal[k]; LA = palLab[k].x; }
    if (k == ib) { B = pal[k]; LB = palLab[k].x; }
  }
  vec3 dark = LA < LB ? A : B, light = LA < LB ? B : A;
  float cov = LA < LB ? 1.0 - tt : tt;
  int il = LA < LB ? ib : ia, id = LA < LB ? ia : ib;
  for (int k = 0; k < ${N}; k++) if (k == il) hw = hatchWith[k];
  inkPair = id == 0;
  // posterise the coverage into printed tints (25/50/75 %) with wide flat ends:
  // most of the page is flat paper, flat ink or flat colour; screens only in between
  float covS = clamp((cov - 0.14) / 0.72, 0.0, 1.0);
  float covQ = floor(covS * 4.0 + 0.5) / 4.0;
  float on;
  if (inkPair && hw > 0.5) {
    // hatching: one family of lines, a second crossing family for the deeps; jittered by hand
    float g = hatchGap;
    vec2 p = frag + (vnoise(frag / 31.0 + boil * 0.21) - 0.5) * 1.4;
    float h1 = abs(fract((p.x + p.y) / (g * 1.414)) - 0.5) * 2.0;
    float h2 = abs(fract((p.x - p.y) / (g * 1.414) + 0.25) - 0.5) * 2.0;
    float aa = 1.2 / g;
    float w1 = covQ < 0.45 ? covQ * 1.1 : 1.0 - sqrt(max(0.0, 1.0 - covQ));
    on = 1.0 - smoothstep(w1 - aa, w1 + aa, h1);
    if (covQ >= 0.45) on = max(on, 1.0 - smoothstep(w1 * 0.9 - aa, w1 * 0.9 + aa, h2));
    if (covQ < 0.08) on = 0.0;
    if (covQ > 0.93) on = 1.0;
  } else {
    // Ben-Day dots on a 45-degree screen: dots of the dark ink that grow and merge
    vec2 g = rot(frag, 0.785398) / cell;
    vec2 f = fract(g) - 0.5;
    float r = length(f);
    float rad = sqrt(covQ / 3.14159);           // area-true dot radius (cell units)
    if (covQ > 0.5) {                           // past 50 %: light holes in a dark field
      float rr = sqrt((1.0 - covQ) / 3.14159);
      vec2 f2 = fract(g + 0.5) - 0.5;
      on = smoothstep(rr - 0.06, rr + 0.06, length(f2));
    } else {
      on = 1.0 - smoothstep(rad - 0.06, rad + 0.06, r);
    }
    if (covQ < 0.04) on = 0.0;
    if (covQ > 0.96) on = 1.0;
  }
  vec3 col = mix(light, dark, on);
  // ink lines (smooth upscale of the edge buffer, thresholded = crisp, antialiased)
  vec2 e = texture2D(tEdge, vUv).rg;
  float line = max(smoothstep(0.32, 0.62, e.r), 0.85 * smoothstep(0.4, 0.7, e.g));
  // the screen: sharp desktop canvas, no lines across it
  vec4 m = texture2D(tMask, vUv);
  if (m.a > 0.5) {
    vec2 suv = m.rg;
    vec3 s = texture2D(tScreen, suv).rgb;
    vec2 ed = min(suv, 1.0 - suv);
    float edge = smoothstep(0.0, 0.02, min(ed.x, ed.y * 1.6));
    s = s * screenBright * mix(0.7, 1.0, edge);
    col = mix(s, s * screenTint, 0.12);
    line = 0.0;
  }
  col = mix(col, pal[0], line);
  // paper: fibres and blotches lift the ink and dull the white a touch
  vec3 pp = texture2D(tPaper, gl_FragCoord.xy / pr / 256.0).rgb;
  col *= 0.9 + 0.1 * pp.r;
  col = mix(col, col + vec3(0.05, 0.045, 0.03), (1.0 - pp.g) * step(dot(col, vec3(0.33)), 0.25));
  // the narration caption box (top-left), faded out while leaned in
  if (capAlpha > 0.01) {
    vec2 cp = vec2(vUv.x, 1.0 - vUv.y) * outRes / pr;
    vec2 cuv = (cp - capRect.xy) / capRect.zw;
    if (cuv.x >= 0.0 && cuv.x <= 1.0 && cuv.y >= 0.0 && cuv.y <= 1.0) {
      vec4 cc = texture2D(tCaption, vec2(cuv.x, 1.0 - cuv.y));
      col = mix(col, cc.rgb, cc.a * capAlpha);
    }
  }
  // eyelids: two ink arcs closing
  vec2 uv = vUv;
  float lid = blink * 0.52;
  float curve = 0.08 * (uv.x - 0.5) * (uv.x - 0.5) * 4.0;
  float top = step(1.0 - lid + curve * lid * 2.0, uv.y);
  float bot = step(uv.y, lid - curve * lid * 2.0);
  col = mix(col, pal[0], max(top, bot) * step(0.001, blink));
  // panel border: a paper gutter and an inked frame
  if (border > 0.0) {
    vec2 px = vUv * outRes / pr;
    vec2 sz = outRes / pr;
    float dd = min(min(px.x, sz.x - px.x), min(px.y, sz.y - px.y));
    float wob2 = (vnoise(px / 30.0) - 0.5) * 0.8;
    if (dd < border * 0.45) col = pal[${N - 2}] * (0.94 + 0.06 * pp.r);
    else if (dd < border + wob2) col = pal[0];
  }
  gl_FragColor = vec4(col, 1.0);
}`;

const MASK_VERT = /* glsl */`
#include <common>
varying vec2 vUv;
void main() { vUv = uv;
  #include <begin_vertex>
  #include <project_vertex>
}`;
const MASK_FRAG = /* glsl */`
varying vec2 vUv;
void main() { gl_FragColor = vec4(vUv, 0.0, 1.0); }`;

function oklabJS(c) {
  const f = (v) => (v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4));
  const r = f(c.r), g = f(c.g), b = f(c.b);
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  return new THREE.Vector3(0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s, 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s, 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s);
}

function paperTexture() {
  // r: fibre/tooth (multiplies), g: blotches (lifts the blacks a touch)
  const S = 256, c = document.createElement('canvas'); c.width = c.height = S;
  const g = c.getContext('2d'); const img = g.createImageData(S, S);
  let seed = 11; const rnd = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
  const blot = new Float32Array(S * S);
  for (let k = 0; k < 40; k++) { // soft blotches, wrapped
    const cx = rnd() * S, cy = rnd() * S, rr = 10 + rnd() * 40, a = rnd() * 0.5;
    for (let y = -rr; y < rr; y++) for (let x = -rr; x < rr; x++) { const d = Math.hypot(x, y) / rr; if (d < 1) { const px = ((Math.floor(cx + x) % S) + S) % S, py = ((Math.floor(cy + y) % S) + S) % S; blot[py * S + px] += a * (1 - d) * (1 - d); } }
  }
  for (let i = 0; i < S * S; i++) {
    const fib = 0.75 + rnd() * 0.25;
    img.data[i * 4] = Math.round(255 * fib); img.data[i * 4 + 1] = Math.round(255 * (1 - Math.min(1, blot[i]))); img.data[i * 4 + 2] = 255; img.data[i * 4 + 3] = 255;
  }
  // a few long fibres
  for (let k = 0; k < 220; k++) { let x = rnd() * S, y = rnd() * S; const a = rnd() * Math.PI, len = 4 + rnd() * 14; for (let s = 0; s < len; s++) { const i = ((Math.floor(y) % S + S) % S) * S + ((Math.floor(x) % S + S) % S); img.data[i * 4] = Math.max(0, img.data[i * 4] - 40); x += Math.cos(a); y += Math.sin(a); } }
  g.putImageData(img, 0, 0);
  const t = new THREE.CanvasTexture(c); t.wrapS = t.wrapT = THREE.RepeatWrapping; t.colorSpace = THREE.NoColorSpace; t.generateMipmaps = false; t.minFilter = t.magFilter = THREE.NearestFilter;
  return t;
}

export class InkPipeline {
  constructor(renderer, opts = {}) {
    this.renderer = renderer;
    // (low quality: internalScaleLow / maxInternalLow; lines keep their css width)
    this.opts = Object.assign({ maxInternal: 1000, internalScale: 0.75, maxInternalLow: 720, internalScaleLow: 0.5, lineWidth: 1.6, exposure: 1.0, toneLo: 0.14, toneHi: 0.84, cell: 5.2, hatchGap: 4.2, border: 0, screenBright: 1.0 }, opts);
    this.fsCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
    const geo = new THREE.PlaneGeometry(2, 2);
    this.ndMat = new THREE.ShaderMaterial({ vertexShader: ND_VERT, fragmentShader: ND_FRAG, side: THREE.DoubleSide });
    this.blackMat = new THREE.ShaderMaterial({ vertexShader: MASK_VERT, fragmentShader: 'void main() { gl_FragColor = vec4(0.0); }' });
    this.maskMat = new THREE.ShaderMaterial({ vertexShader: MASK_VERT, fragmentShader: MASK_FRAG, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -8 });
    this.overrides = [this.ndMat, this.blackMat, this.maskMat]; // drawn over the room's meshes: the stage compiles them ahead (stage.ts compileSet)
    this.edgeMat = new THREE.ShaderMaterial({
      vertexShader: FS_VERT, fragmentShader: EDGE_FRAG, depthTest: false, depthWrite: false,
      uniforms: { tND: { value: null }, res: { value: new THREE.Vector2() }, width: { value: 1.5 }, boil: { value: 0 } },
    });
    const palC = PAL.map(h => new THREE.Color().setStyle(h, THREE.NoColorSpace));
    const names = Object.keys(INKS);
    const ok = new Array(N * N).fill(0);
    for (const [a, b] of PAIRS) for (let i = 0; i < N; i++) for (let j = 0; j < N; j++) {
      if (i === j) continue;
      const ni = names[i], nj = names[j];
      if ((ni === a && (b === '*' || nj === b)) || (nj === a && (b === '*' || ni === b))) ok[i * N + j] = 1;
    }
    for (const [a, b] of NOPAIRS) { const i = names.indexOf(a), j = names.indexOf(b); ok[i * N + j] = ok[j * N + i] = 0; }
    this.inkMat = new THREE.ShaderMaterial({
      vertexShader: FS_VERT, fragmentShader: INK_FRAG, depthTest: false, depthWrite: false,
      uniforms: {
        tColor: { value: null }, tEdge: { value: null }, tMask: { value: null }, tScreen: { value: null }, tPaper: { value: paperTexture() },
        outRes: { value: new THREE.Vector2() }, inRes: { value: new THREE.Vector2() }, pr: { value: 1 },
        pal: { value: palC }, palLab: { value: palC.map(oklabJS) }, pairOK: { value: ok },
        hatchWith: { value: names.map(n => HATCH_WITH[n] || 0) },
        exposure: { value: 1 }, toneLo: { value: 0.14 }, toneHi: { value: 0.84 }, cell: { value: 5 }, hatchGap: { value: 4 }, border: { value: 0 },
        blink: { value: 0 }, time: { value: 0 }, boil: { value: 0 }, screenBright: { value: 1 }, screenTint: { value: new THREE.Color(0xa9d3ee) },
        tCaption: { value: null }, capRect: { value: new THREE.Vector4(10, 10, 160, 30) }, capAlpha: { value: 0 },
      },
    });
    this.edgeQuad = new THREE.Mesh(geo, this.edgeMat); this.edgeScene = new THREE.Scene(); this.edgeScene.add(this.edgeQuad);
    this.inkQuad = new THREE.Mesh(geo, this.inkMat); this.inkScene = new THREE.Scene(); this.inkScene.add(this.inkQuad);
    this.applyOptions();
  }
  applyOptions(o = {}) {
    Object.assign(this.opts, o);
    const u = this.inkMat.uniforms, op = this.opts;
    u.exposure.value = op.exposure; u.toneLo.value = op.toneLo; u.toneHi.value = op.toneHi; u.cell.value = op.cell; u.hatchGap.value = op.hatchGap; u.border.value = op.border; u.screenBright.value = op.screenBright;
  }
  // quality: low renders the colour/normal/edge passes smaller (the stage calls setSize again right after)
  setQuality(level) { this.quality = level; }
  renderSize() { return this.inSize; }
  setSize(w, h) {
    this.cssSize = [w, h];
    const pr = this.renderer.getPixelRatio(), low = this.quality === 'low';
    const W = Math.round(w * pr), H = Math.round(h * pr);
    // internal resolution: a share of the drawing buffer, capped (phones stay cheap)
    let s = low ? this.opts.internalScaleLow : this.opts.internalScale;
    const cap = (low ? this.opts.maxInternalLow : this.opts.maxInternal) / Math.max(W, H);
    s = Math.min(s, cap);
    const iw = Math.max(200, Math.round(W * s)), ih = Math.max(150, Math.round(H * s));
    this.inSize = [iw, ih];
    [this.rtColor, this.rtND, this.rtEdge, this.rtMask].forEach(rt => rt && rt.dispose());
    const lin = { minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter, type: THREE.HalfFloatType };
    this.rtColor = new THREE.WebGLRenderTarget(iw, ih, { ...lin, samples: 0 });
    this.rtND = new THREE.WebGLRenderTarget(iw, ih, { minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter, type: THREE.HalfFloatType });
    this.rtEdge = new THREE.WebGLRenderTarget(iw, ih, { minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter });
    this.rtMask = new THREE.WebGLRenderTarget(W, H, { type: THREE.HalfFloatType });
    this.edgeMat.uniforms.res.value.set(iw, ih);
    // line width: css px -> internal px
    this.edgeMat.uniforms.width.value = this.opts.lineWidth * pr * s;
    const u = this.inkMat.uniforms;
    u.outRes.value.set(W, H); u.inRes.value.set(iw, ih); u.pr.value = pr;
  }
  // a comic caption box: a canvas texture drawn by the skin, placed in css px
  setCaption(tex, alpha, w, h) {
    const u = this.inkMat.uniforms; u.tCaption.value = tex; u.capAlpha.value = tex ? alpha : 0;
    const css = this.cssSize || [800, 600];
    const m = Math.round(Math.max(8, css[0] * 0.025));
    u.capRect.value.set(m, m, w, h);
  }
  render(scene, camera, screenTexture, t, blink = 0) {
    const r = this.renderer, bg = scene.background, mask = camera.layers.mask;
    // 1. colour (FX layer on)
    camera.layers.enable(FX_LAYER);
    r.setRenderTarget(this.rtColor); r.setClearColor(0x000000, 1); r.clear(); r.render(scene, camera);
    camera.layers.mask = mask; camera.layers.disable(FX_LAYER);
    // 2. normals + depth (no FX); background reads as "far"
    scene.overrideMaterial = this.ndMat; scene.background = null;
    r.setRenderTarget(this.rtND); r.setClearColor(0x8080ff, 0); r.clear(); r.render(scene, camera);
    // 3. screen mask at display res
    r.setRenderTarget(this.rtMask); r.setClearColor(0x000000, 0); r.clear();
    scene.overrideMaterial = this.blackMat; r.render(scene, camera);
    scene.overrideMaterial = this.maskMat; camera.layers.set(SCREEN_LAYER);
    const ac = r.autoClear; r.autoClear = false; r.render(scene, camera); r.autoClear = ac;
    camera.layers.mask = mask;
    scene.overrideMaterial = null; scene.background = bg; r.setClearColor(0x000000, 1);
    // 4. edges
    const boil = setting('reducedMotion') ? 0 : Math.floor(t * 8); // the line boil is part of the drawn style; it holds still under reduced motion
    this.edgeMat.uniforms.tND.value = this.rtND.texture; this.edgeMat.uniforms.boil.value = boil % 64;
    r.setRenderTarget(this.rtEdge); r.render(this.edgeScene, this.fsCam);
    // 5. ink
    const u = this.inkMat.uniforms;
    u.tColor.value = this.rtColor.texture; u.tEdge.value = this.rtEdge.texture; u.tMask.value = this.rtMask.texture; u.tScreen.value = screenTexture;
    u.blink.value = blink; u.time.value = t; u.boil.value = boil % 64;
    r.setRenderTarget(null); r.render(this.inkScene, this.fsCam);
  }
}
