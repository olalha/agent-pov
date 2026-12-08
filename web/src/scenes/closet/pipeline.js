// Server closet: a 1-bit amber phosphor pipeline.
//
//  1. the set renders small (2 css px per pixel, 1 on phones) with depth
//  2. quantise: luminance → tone curve → 8x8 Bayer threshold → one bit per pixel.
//     Edges (depth steps, depth creases) draw in the opposite ink: amber lines in the dark,
//     black lines in the light, dotted for creases (Obra Dinn style).
//  3. phosphor: each bit decays instead of switching off (persistence)
//  4. bloom: the bits blurred at 1/2 and 1/8 size (phosphor glow + halation)
//  5. composite at display resolution: hard pixels, scanlines on whole pixel rows,
//     slight barrel curve, the laptop desktop sampled sharp where the mask says screen
//     (re-mapped to the amber ramp), vignette, eyelids, a slow refresh roll.
import * as THREE from 'three';
import { SCREEN_LAYER } from '../../pixel.ts';

const FS_VERT = /* glsl */`
varying vec2 vUv;
void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }`;

const QUANT_FRAG = /* glsl */`
precision highp float;
uniform sampler2D tColor;
uniform sampler2D tDepth;
uniform vec2 res;
uniform float creaseK;     // curvature threshold for crease lines
uniform float exposure;
uniform float gamma;
uniform float lo;
uniform float hi;
uniform float outline;      // silhouette strength 0..1
uniform float crease;       // crease (normal) line density 0..1, dithered
uniform float cameraNear;
uniform float cameraFar;
varying vec2 vUv;
float b2(vec2 a) { a = floor(a); return fract(dot(a, vec2(0.5, a.y * 0.75))); }
float b4(vec2 a) { return b2(0.5 * a) * 0.25 + b2(a); }
float b8(vec2 a) { return b4(0.5 * a) * 0.25 + b2(a); }
float linDepth(vec2 uv) {
  float z = texture2D(tDepth, uv).x * 2.0 - 1.0;
  return (2.0 * cameraNear * cameraFar) / (cameraFar + cameraNear - z * (cameraFar - cameraNear));
}
void main() {
  vec3 lin = texture2D(tColor, vUv).rgb;
  float l = dot(lin, vec3(0.2126, 0.7152, 0.0722)) * exposure;
  float v = pow(clamp(l, 0.0, 1.0), 1.0 / gamma);
  v = clamp((v - lo) / (hi - lo), 0.0, 1.0);
  float th = b8(gl_FragCoord.xy);
  float bit = v > th + 0.5 / 64.0 ? 1.0 : 0.0;
  if (outline > 0.0) {
    // silhouettes: a depth step (nearer side only, so 1 px lines);
    // creases: where depth stops being planar (a plane's 1/z is linear on screen,
    // so z''/z - 2 (z'/z)^2 is zero on it and spikes at a fold)
    vec2 px = 1.0 / res;
    float d0 = linDepth(vUv);
    float dl = linDepth(vUv - vec2(px.x, 0.0)), dr = linDepth(vUv + vec2(px.x, 0.0));
    float dd = linDepth(vUv - vec2(0.0, px.y)), du = linDepth(vUv + vec2(0.0, px.y));
    float sil = 0.0;
    if (dl - d0 > 0.05 * d0 || dr - d0 > 0.05 * d0 || dd - d0 > 0.05 * d0 || du - d0 > 0.05 * d0) sil = 1.0;
    float sx = (dr - dl) * 0.5 / d0, sy = (du - dd) * 0.5 / d0;
    float cx = abs((dr + dl - 2.0 * d0) / d0 - 2.0 * sx * sx);
    float cy = abs((du + dd - 2.0 * d0) / d0 - 2.0 * sy * sy);
    float cr = (max(cx, cy) > creaseK && sil < 0.5) ? 1.0 : 0.0;
    float far = smoothstep(9.0, 4.0, d0);
    float lineOn = max(sil * outline, cr * step(th, crease)) * far;
    float ink = v < 0.42 ? 1.0 : 0.0;
    bit = mix(bit, ink, lineOn);
  }
  gl_FragColor = vec4(bit, v, 0.0, 1.0);
}`;

const PERSIST_FRAG = /* glsl */`
precision highp float;
uniform sampler2D tCur;
uniform sampler2D tPrev;
uniform float decay;
varying vec2 vUv;
void main() {
  float c = texture2D(tCur, vUv).r;
  float p = texture2D(tPrev, vUv).r;
  gl_FragColor = vec4(max(c, p * decay), 0.0, 0.0, 1.0);
}`;

const COPY_FRAG = /* glsl */`
precision highp float;
uniform sampler2D tSrc;
varying vec2 vUv;
void main() { gl_FragColor = vec4(texture2D(tSrc, vUv).r, 0.0, 0.0, 1.0); }`;

const BLUR_FRAG = /* glsl */`
precision highp float;
uniform sampler2D tSrc;
uniform vec2 dir;
varying vec2 vUv;
void main() {
  float s = texture2D(tSrc, vUv).r * 0.227027;
  s += (texture2D(tSrc, vUv + dir).r + texture2D(tSrc, vUv - dir).r) * 0.1945946;
  s += (texture2D(tSrc, vUv + dir * 2.0).r + texture2D(tSrc, vUv - dir * 2.0).r) * 0.1216216;
  s += (texture2D(tSrc, vUv + dir * 3.0).r + texture2D(tSrc, vUv - dir * 3.0).r) * 0.054054;
  s += (texture2D(tSrc, vUv + dir * 4.0).r + texture2D(tSrc, vUv - dir * 4.0).r) * 0.016216;
  gl_FragColor = vec4(s, 0.0, 0.0, 1.0);
}`;

const COMPOSITE_FRAG = /* glsl */`
precision highp float;
uniform sampler2D tLow;
uniform sampler2D tBloomA;
uniform sampler2D tBloomB;
uniform sampler2D tMask;
uniform sampler2D tScreen;
uniform vec2 lowRes;
uniform float cell;           // drawing-buffer px per low-res px (integer)
uniform vec3 ink;             // the phosphor
uniform vec3 hot;             // overdriven core
uniform vec3 halo;            // bloom colour
uniform vec3 black;           // unlit glass
uniform float bloomA;
uniform float bloomB;
uniform float scan;
uniform float curve;
uniform float vignette;
uniform float blink;
uniform float time;
uniform float roll;
uniform float screenMono;
uniform float screenBright;
uniform vec3 alarm;           // error ink on the screen
varying vec2 vUv;
float hash(vec2 p) { return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }
void main() {
  // barrel curve: the whole view sits behind old glass
  vec2 c = vUv * 2.0 - 1.0;
  c *= 1.0 + curve * dot(c, c);
  vec2 uv = c * 0.5 + 0.5;
  vec2 q = abs(c);
  float corner = 1.0 - smoothstep(-0.012, 0.0, length(max(q - vec2(1.0 - 0.06), 0.0)) - 0.06);
  if (uv.x < 0.0 || uv.x > 1.0 || uv.y < 0.0 || uv.y > 1.0) corner = 0.0;
  // hard pixels
  vec2 lp = uv * lowRes;
  vec2 lc = (floor(lp) + 0.5) / lowRes;
  float v = texture2D(tLow, lc).r;
  vec3 col = mix(black, ink, v);
  col = mix(col, hot, v * v * 0.18);
  // scanlines: the last drawing row of every pixel row is darker
  float sub = floor(fract(lp.y) * cell + 0.001);
  float sl = (cell >= 2.0 && sub >= cell - 1.0) ? 1.0 - scan : 1.0;
  col *= sl;
  // glow
  float g = texture2D(tBloomA, uv).r * bloomA + texture2D(tBloomB, uv).r * bloomB;
  col += halo * g;
  // the laptop screen: sharp at display resolution
  vec4 m = texture2D(tMask, uv);
  if (m.a > 0.5) {
    vec2 suv = m.rg;
    vec3 s = texture2D(tScreen, suv).rgb;
    float L = dot(s, vec3(0.299, 0.587, 0.114));
    float red = clamp((s.r - max(s.g, s.b) * 1.25 - 0.25) * 3.0, 0.0, 1.0);
    vec3 amb = mix(black * 1.4, ink, smoothstep(0.03, 0.62, L));
    amb = mix(amb, hot, smoothstep(0.62, 1.0, L) * 0.55);
    amb = mix(amb, alarm * (0.45 + 0.75 * L), red * 0.85);
    s = mix(s, amb, screenMono);
    vec2 e = min(suv, 1.0 - suv);
    float edge = smoothstep(0.0, 0.03, min(e.x, e.y * 1.6));
    s *= screenBright * mix(0.7, 1.0, edge);
    s *= 0.96 + 0.04 * sin(suv.y * 900.0);
    col = s + halo * g * 0.25;
  }
  // slow refresh roll + flicker
  float band = fract(uv.y * 0.5 - time * 0.11);
  col *= 1.0 + roll * smoothstep(0.0, 0.08, band) * smoothstep(0.2, 0.08, band);
  // vignette, glass corners, eyelids
  col *= 1.0 - vignette * dot(c, c) * 0.5;
  col *= corner;
  float lid = blink * 0.5;
  float top = smoothstep(1.0 - lid - 0.02, 1.0 - lid, vUv.y);
  float bot = 1.0 - smoothstep(lid, lid + 0.02, vUv.y);
  col *= 1.0 - max(top, bot);
  col += (hash(floor(vUv * lowRes * cell) + floor(time * 24.0)) - 0.5) * 0.012;
  gl_FragColor = vec4(max(col, 0.0), 1.0);
}`;

const MASK_VERT = /* glsl */`
varying vec2 vUv;
void main() {
  vUv = uv;
  vec3 transformed = position;
  vec4 mv = vec4(transformed, 1.0);
  #ifdef USE_INSTANCING
    mv = instanceMatrix * mv;
  #endif
  gl_Position = projectionMatrix * modelViewMatrix * mv;
}`;
const MASK_FRAG = /* glsl */`
varying vec2 vUv;
void main() { gl_FragColor = vec4(vUv, 0.0, 1.0); }`;

const rgb = (hex) => new THREE.Vector3(((hex >> 16) & 255) / 255, ((hex >> 8) & 255) / 255, (hex & 255) / 255);

export class PhosphorPipeline {
  constructor(renderer, opts = {}) {
    this.renderer = renderer;
    this.opts = Object.assign({
      cssCell: 2, cssCellPhone: 1.0,
      cssCellLow: 3, cssCellPhoneLow: 1.5,   // low quality: bigger art pixels
      exposure: 1.0, gamma: 2.0, lo: 0.14, hi: 0.9, outline: 1.0, crease: 0.5, creaseK: 0.004,
      persistence: 0.035, bloomA: 0.38, bloomB: 0.32, scan: 0.32, curve: 0.035, vignette: 0.7, roll: 0.025,
      ink: 0xffb000, hot: 0xffe6a8, halo: 0xff6a00, black: 0x0b0602, alarm: 0xff3b1a,
      screenMono: 1.0, screenBright: 1.0,
    }, opts);
    this.hidden = [];           // objects (sprites, particles) left out of the normal + mask passes
    this.fsCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
    this.quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2));
    this.fsScene = new THREE.Scene(); this.fsScene.add(this.quad);
    const mat = (frag, uniforms) => new THREE.ShaderMaterial({ vertexShader: FS_VERT, fragmentShader: frag, uniforms, depthTest: false, depthWrite: false });
    const o = this.opts;
    this.quantMat = mat(QUANT_FRAG, {
      tColor: { value: null }, tDepth: { value: null }, res: { value: new THREE.Vector2() }, creaseK: { value: o.creaseK },
      exposure: { value: o.exposure }, gamma: { value: o.gamma }, lo: { value: o.lo }, hi: { value: o.hi },
      outline: { value: o.outline }, crease: { value: o.crease }, cameraNear: { value: 0.05 }, cameraFar: { value: 20 },
    });
    this.persistMat = mat(PERSIST_FRAG, { tCur: { value: null }, tPrev: { value: null }, decay: { value: 0.5 } });
    this.copyMat = mat(COPY_FRAG, { tSrc: { value: null } });
    this.blurMat = mat(BLUR_FRAG, { tSrc: { value: null }, dir: { value: new THREE.Vector2() } });
    this.compMat = mat(COMPOSITE_FRAG, {
      tLow: { value: null }, tBloomA: { value: null }, tBloomB: { value: null }, tMask: { value: null }, tScreen: { value: null },
      lowRes: { value: new THREE.Vector2() }, cell: { value: 2 },
      ink: { value: rgb(o.ink) }, hot: { value: rgb(o.hot) }, halo: { value: rgb(o.halo) }, black: { value: rgb(o.black) }, alarm: { value: rgb(o.alarm) },
      bloomA: { value: o.bloomA }, bloomB: { value: o.bloomB }, scan: { value: o.scan }, curve: { value: o.curve },
      vignette: { value: o.vignette }, blink: { value: 0 }, time: { value: 0 }, roll: { value: o.roll },
      screenMono: { value: o.screenMono }, screenBright: { value: o.screenBright },
    });
    this.inkBase = rgb(o.ink); this.haloBase = rgb(o.halo);
    this.blackMat = new THREE.ShaderMaterial({ vertexShader: MASK_VERT, fragmentShader: 'void main() { gl_FragColor = vec4(0.0); }' });
    this.maskMat = new THREE.ShaderMaterial({ vertexShader: MASK_VERT, fragmentShader: MASK_FRAG, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -8 });
    this.overrides = [this.blackMat, this.maskMat]; // drawn over the room's meshes: the stage compiles them ahead (stage.ts compileSet)
    this.lastT = null; this.ping = 0;
    this.occluderLayer = null; // set: only this layer occludes the screen in the mask pass (null = everything)
  }

  // tint the phosphor (alarm red on errors, a pale flash on success): k 0..1 toward `hex`
  setInk(hex, k) {
    const to = rgb(hex), u = this.compMat.uniforms;
    u.ink.value.copy(this.inkBase).lerp(to, k);
    u.halo.value.copy(this.haloBase).lerp(to, k * 0.7);
  }

  // quality: low draws bigger art pixels (the stage calls setSize again right after)
  setQuality(level) { this.quality = level; }
  renderSize() { return [this.lw, this.lh]; }
  // css px per art pixel, when whole: the page sizes the stage to a multiple of it (crisp pixels)
  pixelSnap() { const s = this.cell / this.renderer.getPixelRatio(); return Number.isInteger(s) ? s : 0; }

  setSize(cssW, cssH) {
    const pr = this.renderer.getPixelRatio(), o = this.opts, low = this.quality === 'low';
    const W = Math.round(cssW * pr), H = Math.round(cssH * pr);
    const cell = Math.max(1, Math.round((cssW < 600 ? (low ? o.cssCellPhoneLow : o.cssCellPhone) : (low ? o.cssCellLow : o.cssCell)) * pr));
    const lw = Math.ceil(W / cell), lh = Math.ceil(H / cell);
    this.cell = cell;
    if (this.rtMask) this.rtMask.dispose();
    this.rtMask = new THREE.WebGLRenderTarget(W, H, { type: THREE.HalfFloatType });
    if (lw === this.lw && lh === this.lh) return;
    this.lw = lw; this.lh = lh;
    const near = { minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter };
    const lin = { minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter };
    [this.rtColor, this.rtQuant, this.rtP0, this.rtP1, this.rtA0, this.rtA1, this.rtB0, this.rtB1].forEach(rt => rt && rt.dispose());
    this.rtColor = new THREE.WebGLRenderTarget(lw, lh, { ...near, type: THREE.HalfFloatType });
    this.rtColor.depthTexture = new THREE.DepthTexture(lw, lh); this.rtColor.depthTexture.type = THREE.UnsignedIntType;
    this.rtQuant = new THREE.WebGLRenderTarget(lw, lh, near);
    this.rtP0 = new THREE.WebGLRenderTarget(lw, lh, lin); this.rtP1 = new THREE.WebGLRenderTarget(lw, lh, lin);
    const aw = Math.max(8, Math.ceil(lw / 2)), ah = Math.max(8, Math.ceil(lh / 2));
    const bw = Math.max(4, Math.ceil(lw / 8)), bh = Math.max(4, Math.ceil(lh / 8));
    this.rtA0 = new THREE.WebGLRenderTarget(aw, ah, lin); this.rtA1 = new THREE.WebGLRenderTarget(aw, ah, lin);
    this.rtB0 = new THREE.WebGLRenderTarget(bw, bh, lin); this.rtB1 = new THREE.WebGLRenderTarget(bw, bh, lin);
    this.quantMat.uniforms.res.value.set(lw, lh);
    this.compMat.uniforms.lowRes.value.set(lw, lh);
    this.lastT = null;
  }

  pass(material, target) { this.quad.material = material; this.renderer.setRenderTarget(target); this.renderer.render(this.fsScene, this.fsCam); }

  blur(src, tmp, w, h, spread) {
    const u = this.blurMat.uniforms;
    u.tSrc.value = src.texture; u.dir.value.set(spread / w, 0); this.pass(this.blurMat, tmp);
    u.tSrc.value = tmp.texture; u.dir.value.set(0, spread / h); this.pass(this.blurMat, src);
  }

  render(scene, camera, screenTexture, t, blink = 0) {
    const r = this.renderer;
    this.compMat.uniforms.cell.value = this.cell;
    // 1. colour + depth
    r.setRenderTarget(this.rtColor); r.setClearColor(0x000000, 1); r.clear(); r.render(scene, camera);
    // 2. screen mask at display resolution (particles left out)
    const hid = this.hidden.filter(o => o.visible); hid.forEach(o => { o.visible = false; });
    this.renderMask(scene, camera, this.rtMask);
    hid.forEach(o => { o.visible = true; });
    // 3. one bit per pixel
    const qu = this.quantMat.uniforms;
    qu.tColor.value = this.rtColor.texture; qu.tDepth.value = this.rtColor.depthTexture;
    qu.cameraNear.value = camera.near; qu.cameraFar.value = camera.far;
    this.pass(this.quantMat, this.rtQuant);
    // 4. phosphor persistence (ping-pong)
    const dt = this.lastT == null ? 1 : Math.max(0, Math.min(0.2, t - this.lastT)); this.lastT = t;
    const src = this.ping ? this.rtP1 : this.rtP0, dst = this.ping ? this.rtP0 : this.rtP1; this.ping ^= 1;
    const pu = this.persistMat.uniforms;
    pu.tCur.value = this.rtQuant.texture; pu.tPrev.value = src.texture; pu.decay.value = dt > 0 ? Math.exp(-dt / this.opts.persistence) : 1;
    this.pass(this.persistMat, dst);
    // 5. glow: 1/2 and 1/8 size, separable blur
    this.copyMat.uniforms.tSrc.value = dst.texture; this.pass(this.copyMat, this.rtA0);
    this.blur(this.rtA0, this.rtA1, this.rtA0.width, this.rtA0.height, 1.0);
    this.copyMat.uniforms.tSrc.value = this.rtA0.texture; this.pass(this.copyMat, this.rtB0);
    this.blur(this.rtB0, this.rtB1, this.rtB0.width, this.rtB0.height, 1.5);
    // 6. composite
    const cu = this.compMat.uniforms;
    cu.tLow.value = dst.texture; cu.tBloomA.value = this.rtA0.texture; cu.tBloomB.value = this.rtB0.texture;
    cu.tMask.value = this.rtMask.texture; cu.tScreen.value = screenTexture;
    cu.time.value = t; cu.blink.value = blink;
    this.pass(this.compMat, null);
  }

  renderMask(scene, camera, rt) {
    const r = this.renderer, bg = scene.background;
    scene.background = null;
    r.setRenderTarget(rt); r.setClearColor(0x000000, 0); r.clear();
    scene.overrideMaterial = this.blackMat;
    const mask = camera.layers.mask;
    if (this.occluderLayer != null) camera.layers.set(this.occluderLayer); // only what can stand in front of the screen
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
