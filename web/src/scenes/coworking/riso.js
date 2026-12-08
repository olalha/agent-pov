// Co-working: a three-drum risograph print.
//
//  1. the set renders small (a share of the drawing buffer, linear HDR) with depth
//  2. bloom: what's brighter than paper spills (1/4 size, blurred): light is bare paper
//  3. print (display res): the picture is separated into three spot inks by optical density
//     (fluorescent pink, blue, yellow on cream stock), each drum misregistered by a pixel or two,
//     each ink screened with its own grain (blue noise, turned per drum), a little ink starvation
//     from the rollers, a blue key line where depth breaks, paper fibre over everything.
//     Nothing moves: the grain is the paper's, so it holds still while the head turns.
//  The laptop screen is composited sharp from its own canvas wherever the mask says screen.
import * as THREE from 'three';
import { SCREEN_LAYER } from '../../pixel.ts';

export const FX_LAYER = 7;   // colour pass only: no key line, never occludes the screen (steam, bubbles)

// the stock and the drums (riso colour names)
export const INKS = {
  paper: '#f4ecdc',
  blue: '#2f5fb3',        // "Medium Blue": night, shadow, key line
  pink: '#ff4fa3',        // "Fluorescent Pink": neon, brick, warmth
  yellow: '#ffd800',      // "Yellow": bulbs, plants (with blue), brick (with pink)
};

const FS_VERT = /* glsl */`
varying vec2 vUv;
void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }`;

const BRIGHT_FRAG = /* glsl */`
precision highp float;
uniform sampler2D tSrc;
uniform float threshold;
uniform float exposure;
varying vec2 vUv;
void main() {
  vec3 c = texture2D(tSrc, vUv).rgb * exposure;
  float l = max(c.r, max(c.g, c.b));
  gl_FragColor = vec4(c * max(0.0, l - threshold) / max(l, 1e-4), 1.0);
}`;

const BLUR_FRAG = /* glsl */`
precision highp float;
uniform sampler2D tSrc;
uniform vec2 dir;
varying vec2 vUv;
void main() {
  vec3 s = texture2D(tSrc, vUv).rgb * 0.227027;
  s += (texture2D(tSrc, vUv + dir).rgb + texture2D(tSrc, vUv - dir).rgb) * 0.1945946;
  s += (texture2D(tSrc, vUv + dir * 2.0).rgb + texture2D(tSrc, vUv - dir * 2.0).rgb) * 0.1216216;
  s += (texture2D(tSrc, vUv + dir * 3.0).rgb + texture2D(tSrc, vUv - dir * 3.0).rgb) * 0.054054;
  s += (texture2D(tSrc, vUv + dir * 4.0).rgb + texture2D(tSrc, vUv - dir * 4.0).rgb) * 0.016216;
  gl_FragColor = vec4(s, 1.0);
}`;

const PRINT_FRAG = /* glsl */`
precision highp float;
uniform sampler2D tColor;
uniform sampler2D tDepth;
uniform sampler2D tBloom;
uniform sampler2D tMask;
uniform sampler2D tScreen;
uniform sampler2D tNoise;
uniform sampler2D tPaper;       // tiling smooth noise, four channels (cells of 4 px)
uniform vec2 lowRes;
uniform vec2 cssSize;
uniform float dpr;
uniform vec3 paper;            // linear
uniform vec3 ink0;             // linear: blue (key)
uniform vec3 ink1;             // pink
uniform vec3 ink2;             // yellow
uniform mat3 sep;              // optical density → ink amounts
uniform vec2 off0;             // misregistration per drum, css px
uniform vec2 off1;
uniform vec2 off2;
uniform float exposure;
uniform float bloomK;
uniform float grain;           // css px per grain cell
uniform float clump;           // white-noise share of the threshold (clumpier grain)
uniform float levels;          // posterise ink amounts (0 = off)
uniform float postMix;
uniform float starve;
uniform float keyLine;
uniform float lift;            // keep the deepest shadows from closing up entirely
uniform float spill;           // blue amount past which darkness spills into the other drums
uniform vec3 inkGain;          // per drum
uniform float screenPaper;     // how much the screen sits "in" the print (0 = untouched)
uniform float blink;
uniform float cameraNear;
uniform float cameraFar;
varying vec2 vUv;

float hash12(vec2 p) { vec3 p3 = fract(vec3(p.xyx) * 0.1031); p3 += dot(p3, p3.yzx + 33.33); return fract((p3.x + p3.y) * p3.z); }
float vnoise(vec2 p) {
  vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash12(i), hash12(i + vec2(1, 0)), f.x), mix(hash12(i + vec2(0, 1)), hash12(i + vec2(1, 1)), f.x), f.y);
}
float linDepth(vec2 uv) {
  float z = texture2D(tDepth, uv).x * 2.0 - 1.0;
  return (2.0 * cameraNear * cameraFar) / (cameraFar + cameraNear - z * (cameraFar - cameraNear));
}
// the picture at a point, as optical density over paper
float lumDensity(vec2 uv) {
  vec3 c = texture2D(tColor, uv).rgb * exposure + texture2D(tBloom, uv).rgb * bloomK;
  vec3 t = clamp((1.0 - exp(-c * 1.35)) / 0.74, lift, 1.0);
  return -log(max(dot(t, vec3(0.2126, 0.7152, 0.0722)), lift));
}
vec3 density(vec2 uv) {
  vec3 c = texture2D(tColor, uv).rgb * exposure + texture2D(tBloom, uv).rgb * bloomK;
  vec3 t = 1.0 - exp(-c * 1.35);                 // soft shoulder: light saturates to bare paper
  t = clamp(t / 0.74, lift, 1.0);
  return -log(t);
}
float post(float p) {
  if (levels <= 0.0) return p;
  float x = p * levels, f = fract(x);
  float q = (floor(x) + smoothstep(0.5 - postMix * 0.5, 0.5 + postMix * 0.5, f)) / levels;
  return clamp(q, 0.0, 1.0);
}
// smooth value noise, cells of 1 unit, from the tile (a texture fetch instead of four hashes)
vec4 pn(vec2 p) { return texture2D(tPaper, p / 32.0); }
float bn(vec2 px) { return texture2D(tNoise, (px + 0.5) / 64.0).r; }
// silhouette key line (nearer side only) from depth steps
float edgeAt(vec2 uv) {
  vec2 px = 1.0 / lowRes;
  float d0 = linDepth(uv);
  float dl = linDepth(uv - vec2(px.x, 0.0)), dr = linDepth(uv + vec2(px.x, 0.0));
  float dd = linDepth(uv - vec2(0.0, px.y)), du = linDepth(uv + vec2(0.0, px.y));
  float m = max(max(dl, dr), max(dd, du)) - d0;
  float far = smoothstep(14.0, 6.0, d0);
  return smoothstep(0.04, 0.09, m / d0) * far;
}
vec3 toSRGB(vec3 l) { l = max(l, 0.0); return mix(l * 12.92, 1.055 * pow(l, vec3(1.0 / 2.4)) - 0.055, step(0.0031308, l)); }

void main() {
  vec2 frag = vUv * cssSize;                    // css px
  vec2 d0 = off0 / cssSize, d1 = off1 / cssSize, d2 = off2 / cssSize;
  // each drum sees the picture from where it was registered
  float a0 = dot(sep[0], density(vUv + d0));
  float a1 = dot(sep[1], density(vUv + d1));
  float a2 = dot(sep[2], density(vUv + d2));
  // the blue drum alone can only reach mid-blue: darkness beyond it spills into pink (and a little
  // yellow), so the deepest darks print indigo instead of a pale blue
  a1 += max(0.0, lumDensity(vUv + d1) - spill) * 0.6;
  a2 += max(0.0, lumDensity(vUv + d2) - spill) * 0.15;
  float p0 = post(1.0 - exp(-max(a0, 0.0) * inkGain.x));
  float p1 = post(1.0 - exp(-max(a1, 0.0) * inkGain.y));
  float p2 = post(1.0 - exp(-max(a2, 0.0) * inkGain.z));
  // key line in the blue drum, only where it shows (light ground)
  float e = edgeAt(vUv + d0) * keyLine;
  p0 = max(p0, e * (1.0 - p0 * 0.5));
  // grain: one stencil pattern carried on each drum (it shifts with the misregistration). The
  // noise is read smooth and thresholded with a soft edge: blobs of ink, not square pixels.
  vec2 g0 = (frag - off0) / grain, g1 = (frag - off1) / grain + vec2(23.0, 41.0), g2 = (frag - off2) / grain + vec2(47.0, 11.0);
  float n0 = mix(bn(g0), pn(g0 * 0.7).r, clump);
  float n1 = mix(bn(g1), pn(g1 * 0.7 + 5.0).g, clump);
  float n2 = mix(bn(g2), pn(g2 * 0.7 + 9.0).b, clump);
  float aa = 0.07;
  float s0 = smoothstep(n0 - aa, n0 + aa, p0 * (1.0 + 2.0 * aa) - aa);
  float s1 = smoothstep(n1 - aa, n1 + aa, p1 * (1.0 + 2.0 * aa) - aa);
  float s2 = smoothstep(n2 - aa, n2 + aa, p2 * (1.0 + 2.0 * aa) - aa);
  // rollers starve a little, in soft bands, differently on each drum: thinner ink, not holes
  vec4 band = pn(vec2(frag.x / 90.0, frag.y / 14.0));
  float v0 = starve * band.a;
  float v1 = starve * pn(vec2(frag.x / 70.0 + 13.0, frag.y / 11.0 + 7.0)).a;
  float v2 = starve * band.b;
  float mottle = pn(frag / 5.0).g * 0.5 + pn(frag / 19.0).r * 0.5;
  vec3 col = paper * (1.0 - 0.05 * pn(frag * vec2(0.9, 0.18)).a - 0.03 * hash12(floor(frag * 0.75)));
  col *= mix(vec3(1.0), mix(ink0, vec3(1.0), v0 + 0.08 * mottle), s0);
  col *= mix(vec3(1.0), mix(ink1, vec3(1.0), v1 + 0.10 * (1.0 - mottle)), s1);
  col *= mix(vec3(1.0), mix(ink2, vec3(1.0), v2 + 0.06 * mottle), s2);
  // the laptop screen: sharp, its own light
  vec4 m = texture2D(tMask, vUv);
  if (m.a > 0.5) {
    vec2 suv = m.rg;
    vec3 s = texture2D(tScreen, suv).rgb;
    s = s * s;                                   // sRGB-ish canvas → linear-ish
    vec2 ed = min(suv, 1.0 - suv);
    s *= mix(0.78, 1.0, smoothstep(0.0, 0.025, min(ed.x, ed.y * 1.6)));
    col = mix(s, s * paper, screenPaper);
  }
  // eyelids: two bands of blue and pink overprint
  float lid = blink * 0.5;
  float top = smoothstep(1.0 - lid - 0.015, 1.0 - lid, vUv.y);
  float bot = 1.0 - smoothstep(lid, lid + 0.015, vUv.y);
  col *= mix(vec3(1.0), ink0 * ink1, max(top, bot));
  gl_FragColor = vec4(toSRGB(col), 1.0);
}`;

const MASK_VERT = /* glsl */`
varying vec2 vUv;
void main() {
  vUv = uv;
  vec4 mv = vec4(position, 1.0);
  #ifdef USE_INSTANCING
    mv = instanceMatrix * mv;
  #endif
  gl_Position = projectionMatrix * modelViewMatrix * mv;
}`;
const MASK_FRAG = /* glsl */`
varying vec2 vUv;
void main() { gl_FragColor = vec4(vUv, 0.0, 1.0); }`;

// the noise textures, made once per page (each takes a moment; a room built again reuses them)
const NOISE = { blue: null, paper: null };

// 64×64 blue noise (void and cluster), made once
function blueNoise(N = 64, sigma = 1.6, seed = 7) {
  const n = N * N, rank = new Int32Array(n).fill(-1), bits = new Uint8Array(n), E = new Float32Array(n);
  let s = seed >>> 0; const rnd = () => { s = (s + 0x6D2B79F5) >>> 0; let t = s; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  const K = new Float32Array(n);
  for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) { const dx = Math.min(x, N - x), dy = Math.min(y, N - y); K[y * N + x] = Math.exp(-(dx * dx + dy * dy) / (2 * sigma * sigma)); }
  const splat = (i, sgn) => { const ix = i % N, iy = (i / N) | 0; for (let y = 0; y < N; y++) { const ky = ((y - iy + N) % N) * N; const row = y * N; for (let x = 0; x < N; x++) E[row + x] += sgn * K[ky + ((x - ix + N) % N)]; } };
  const tightest = () => { let b = -1, v = -1; for (let i = 0; i < n; i++) if (bits[i] && E[i] > v) { v = E[i]; b = i; } return b; };
  const largestVoid = () => { let b = -1, v = 1e9; for (let i = 0; i < n; i++) if (!bits[i] && E[i] < v) { v = E[i]; b = i; } return b; };
  // initial pattern: ~10 %, relaxed
  const ones = Math.floor(n * 0.1);
  for (let k = 0; k < ones;) { const i = Math.floor(rnd() * n); if (!bits[i]) { bits[i] = 1; splat(i, 1); k++; } }
  for (let it = 0; it < n; it++) {
    const t = tightest(); bits[t] = 0; splat(t, -1);
    const v = largestVoid(); if (v === t) { bits[t] = 1; splat(t, 1); break; }
    bits[v] = 1; splat(v, 1);
  }
  const proto = bits.slice(), protoE = E.slice();
  // phase 1: rank the initial ones by removing the tightest clusters
  for (let r = ones - 1; r >= 0; r--) { const t = tightest(); bits[t] = 0; splat(t, -1); rank[t] = r; }
  bits.set(proto); E.set(protoE);
  // phase 2+3: fill the largest voids
  for (let r = ones; r < n; r++) { const v = largestVoid(); bits[v] = 1; splat(v, 1); rank[v] = r; }
  const data = new Uint8Array(n * 4);
  for (let i = 0; i < n; i++) { const v = Math.round(((rank[i] + 0.5) / n) * 255); data[i * 4] = data[i * 4 + 1] = data[i * 4 + 2] = v; data[i * 4 + 3] = 255; }
  const tex = new THREE.DataTexture(data, N, N, THREE.RGBAFormat);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping; tex.magFilter = tex.minFilter = THREE.LinearFilter; tex.needsUpdate = true;
  return tex;
}

// 128×128 tiling smooth value noise, four independent channels, cells of 4 px (32 per tile)
function paperNoise(N = 128, C = 32, seed = 99) {
  let s = seed >>> 0; const rnd = () => { s = (s + 0x6D2B79F5) >>> 0; let t = s; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  const grid = [0, 1, 2, 3].map(() => Float32Array.from({ length: C * C }, rnd));
  const data = new Uint8Array(N * N * 4), k = N / C, sm = (f) => f * f * (3 - 2 * f);
  for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
    const gx = x / k, gy = y / k, ix = Math.floor(gx), iy = Math.floor(gy), fx = sm(gx - ix), fy = sm(gy - iy);
    const x0 = ix % C, x1 = (ix + 1) % C, y0 = iy % C, y1 = (iy + 1) % C;
    for (let c = 0; c < 4; c++) {
      const g = grid[c];
      const v = (g[y0 * C + x0] * (1 - fx) + g[y0 * C + x1] * fx) * (1 - fy) + (g[y1 * C + x0] * (1 - fx) + g[y1 * C + x1] * fx) * fy;
      data[(y * N + x) * 4 + c] = Math.round(v * 255);
    }
  }
  const tex = new THREE.DataTexture(data, N, N, THREE.RGBAFormat);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping; tex.magFilter = tex.minFilter = THREE.LinearFilter; tex.needsUpdate = true;
  return tex;
}

const lin = (hex) => new THREE.Color(hex);   // THREE.Color is linear (colour management on)

export class RisoPipeline {
  constructor(renderer, opts = {}) {
    this.renderer = renderer;
    this.opts = Object.assign({
      scale: 0.75, maxPixels: 1.1e6, lowScale: 0.5, lowMaxPixels: 0.45e6,
      exposure: 1.0, bloomK: 0.45, bloomThreshold: 1.2,
      grain: 1.5, clump: 0.15, levels: 3, postMix: 0.4, starve: 0.14, keyLine: 0.8, lift: 0.004, spill: 3.3,
      inkGain: [1.25, 1.6, 1.5], screenPaper: 0.06,
      virtual: [[1.0, 0.93, 0.82], [0.02, 1.0, 0.42], [0.0, 0.14, 1.0]],
      // misregistration, css px: the blue drum is the key, the others drift
      off: [[0, 0], [1.4, -1.0], [-1.1, 0.8]],
    }, opts);
    this.fsCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
    this.quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2));
    this.fsScene = new THREE.Scene(); this.fsScene.add(this.quad);
    const mat = (frag, uniforms) => new THREE.ShaderMaterial({ vertexShader: FS_VERT, fragmentShader: frag, uniforms, depthTest: false, depthWrite: false });
    const o = this.opts;
    this.brightMat = mat(BRIGHT_FRAG, { tSrc: { value: null }, threshold: { value: o.bloomThreshold }, exposure: { value: o.exposure } });
    this.blurMat = mat(BLUR_FRAG, { tSrc: { value: null }, dir: { value: new THREE.Vector2() } });
    this.printMat = mat(PRINT_FRAG, {
      tColor: { value: null }, tDepth: { value: null }, tBloom: { value: null }, tMask: { value: null }, tScreen: { value: null }, tNoise: { value: (NOISE.blue ??= blueNoise()) }, tPaper: { value: (NOISE.paper ??= paperNoise()) },
      lowRes: { value: new THREE.Vector2() }, cssSize: { value: new THREE.Vector2(1, 1) }, dpr: { value: 1 },
      paper: { value: new THREE.Vector3() }, ink0: { value: new THREE.Vector3() }, ink1: { value: new THREE.Vector3() }, ink2: { value: new THREE.Vector3() },
      sep: { value: new THREE.Matrix3() },
      off0: { value: new THREE.Vector2() }, off1: { value: new THREE.Vector2() }, off2: { value: new THREE.Vector2() },
      exposure: { value: o.exposure }, bloomK: { value: o.bloomK }, grain: { value: o.grain }, clump: { value: o.clump },
      levels: { value: o.levels }, postMix: { value: o.postMix }, starve: { value: o.starve }, keyLine: { value: o.keyLine }, lift: { value: o.lift }, spill: { value: o.spill },
      inkGain: { value: new THREE.Vector3(...o.inkGain) }, screenPaper: { value: o.screenPaper },
      blink: { value: 0 }, cameraNear: { value: 0.05 }, cameraFar: { value: 40 },
    });
    this.setInks(INKS);
    this.blackMat = new THREE.ShaderMaterial({ vertexShader: MASK_VERT, fragmentShader: 'void main() { gl_FragColor = vec4(0.0); }' });
    this.maskMat = new THREE.ShaderMaterial({ vertexShader: MASK_VERT, fragmentShader: MASK_FRAG, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -8 });
    this.overrides = [this.blackMat, this.maskMat]; // drawn over the room's meshes: the stage compiles them ahead (stage.ts compileSet)
    this.occluderLayer = null;   // set: only this layer can stand in front of the screen
    this.hidden = [];            // left out of the mask pass (sprites)
  }

  // the stock and the three drums; the separation matrix follows from them
  setInks({ paper, blue, pink, yellow }) {
    const u = this.printMat.uniforms;
    const P = lin(paper), I = [lin(blue), lin(pink), lin(yellow)];
    u.paper.value.set(P.r, P.g, P.b);
    [u.ink0, u.ink1, u.ink2].forEach((x, k) => x.value.set(I[k].r, I[k].g, I[k].b));
    // the separation: what each drum takes out of the picture. Blue is the tone plate (it takes the
    // neutral darkness), pink takes green (reds, magentas), yellow takes blue (yellows, with blue: greens)
    const V = this.opts.virtual;
    const M = new THREE.Matrix3().set(
      V[0][0], V[1][0], V[2][0],
      V[0][1], V[1][1], V[2][1],
      V[0][2], V[1][2], V[2][2],
    );
    const inv = M.clone().invert();
    // GLSL mat3 is column-major: sep[k] (a column) must be row k of the inverse
    u.sep.value.copy(inv).transpose();
  }

  setQuality(level) { this.quality = level; this.size = null; }
  renderSize() { return this.size; }

  setSize(cssW, cssH) {
    const pr = this.renderer.getPixelRatio(), o = this.opts, low = this.quality === 'low';
    const W = Math.max(2, Math.round(cssW * pr)), H = Math.max(2, Math.round(cssH * pr));
    const u = this.printMat.uniforms;
    u.cssSize.value.set(cssW, cssH); u.dpr.value = pr;
    o.off.forEach(([x, y], k) => u['off' + k].value.set(x, -y));
    // finer grain on a phone: the print is seen smaller
    u.grain.value = o.grain * (cssW < 600 ? 0.8 : 1);
    if (!this.rtMask || this.rtMask.width !== W || this.rtMask.height !== H) {
      this.rtMask?.dispose();
      this.rtMask = new THREE.WebGLRenderTarget(W, H, { type: THREE.HalfFloatType });
    }
    const k = Math.min(low ? o.lowScale : o.scale, Math.sqrt((low ? o.lowMaxPixels : o.maxPixels) / (W * H)));
    const w = Math.max(2, Math.round(W * k)), h = Math.max(2, Math.round(H * k));
    if (this.size && this.size[0] === w && this.size[1] === h) return;
    this.size = [w, h];
    [this.rtColor, this.rtB0, this.rtB1].forEach(rt => rt && rt.dispose());
    const lf = { minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter };
    this.rtColor = new THREE.WebGLRenderTarget(w, h, { ...lf, type: THREE.HalfFloatType });
    this.rtColor.depthTexture = new THREE.DepthTexture(w, h); this.rtColor.depthTexture.type = THREE.UnsignedIntType;
    const bw = Math.max(4, Math.round(w / 4)), bh = Math.max(4, Math.round(h / 4));
    this.rtB0 = new THREE.WebGLRenderTarget(bw, bh, { ...lf, type: THREE.HalfFloatType, depthBuffer: false });
    this.rtB1 = new THREE.WebGLRenderTarget(bw, bh, { ...lf, type: THREE.HalfFloatType, depthBuffer: false });
    u.lowRes.value.set(w, h);
  }

  pass(material, target) { this.quad.material = material; this.renderer.setRenderTarget(target); this.renderer.render(this.fsScene, this.fsCam); }

  render(scene, camera, screenTexture, t, blink = 0) {
    const r = this.renderer, o = this.opts;
    // 1. colour + depth (FX layer included)
    camera.layers.enable(FX_LAYER);
    r.setRenderTarget(this.rtColor); r.setClearColor(0x000000, 1); r.clear(); r.render(scene, camera);
    camera.layers.disable(FX_LAYER);
    // 2. screen mask at display resolution
    const hid = this.hidden.filter(x => x.visible); hid.forEach(x => { x.visible = false; });
    this.renderMask(scene, camera, this.rtMask);
    hid.forEach(x => { x.visible = true; });
    // 3. bloom
    this.brightMat.uniforms.tSrc.value = this.rtColor.texture; this.brightMat.uniforms.exposure.value = o.exposure;
    this.pass(this.brightMat, this.rtB0);
    const bu = this.blurMat.uniforms, bw = this.rtB0.width, bh = this.rtB0.height;
    for (const s of [1.0, 2.0]) {
      bu.tSrc.value = this.rtB0.texture; bu.dir.value.set(s / bw, 0); this.pass(this.blurMat, this.rtB1);
      bu.tSrc.value = this.rtB1.texture; bu.dir.value.set(0, s / bh); this.pass(this.blurMat, this.rtB0);
    }
    // 4. print
    const u = this.printMat.uniforms;
    u.tColor.value = this.rtColor.texture; u.tDepth.value = this.rtColor.depthTexture; u.tBloom.value = this.rtB0.texture;
    u.tMask.value = this.rtMask.texture; u.tScreen.value = screenTexture;
    u.cameraNear.value = camera.near; u.cameraFar.value = camera.far;
    u.exposure.value = o.exposure; u.bloomK.value = o.bloomK;
    u.blink.value = blink;
    this.pass(this.printMat, null);
  }

  renderMask(scene, camera, rt) {
    const r = this.renderer, bg = scene.background;
    scene.background = null;
    r.setRenderTarget(rt); r.setClearColor(0x000000, 0); r.clear();
    scene.overrideMaterial = this.blackMat;
    const mask = camera.layers.mask;
    if (this.occluderLayer != null) camera.layers.set(this.occluderLayer);
    r.render(scene, camera);
    scene.overrideMaterial = this.maskMat;
    camera.layers.set(SCREEN_LAYER);
    const ac = r.autoClear; r.autoClear = false;
    r.render(scene, camera);
    r.autoClear = ac;
    camera.layers.mask = mask;
    scene.overrideMaterial = null; scene.background = bg;
    r.setClearColor(0x000000, 1);
  }
}
