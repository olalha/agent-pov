// Orbital render pipeline: clean low-poly with bloom and soft gradient grading.
//
//  1. the set renders at (near) full resolution into an HDR target with MSAA + depth
//  2. bloom: bright pass to 1/2 res, dual-Kawase down/up chain (5 levels, ~13 taps a pass)
//  3. composite at display resolution: exposure, ACES, lift/gain split-tone, a vertical
//     gradient wash, vignette, eyelids, a whisper of dither against gradient banding.
//     The laptop screen is composited sharp from its own canvas: each pixel's view ray is
//     intersected with the screen plane (found by SCREEN_LAYER) and depth-tested against
//     the scene, so a can floating in front still occludes it. No extra scene passes.
import * as THREE from 'three';
import { SCREEN_LAYER } from '../../pixel.ts';

const FS_VERT = /* glsl */`
varying vec2 vUv;
void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }`;

// bright pass + 4-tap box down to half res; Karis weights keep tiny LEDs from flickering
const PREFILTER_FRAG = /* glsl */`
precision highp float;
uniform sampler2D tSrc;
uniform vec2 texel;
uniform float threshold;
uniform float knee;
varying vec2 vUv;
float luma(vec3 c) { return dot(c, vec3(0.2126, 0.7152, 0.0722)); }
vec3 pre(vec3 c) {
  float br = max(c.r, max(c.g, c.b));
  float soft = clamp(br - threshold + knee, 0.0, 2.0 * knee);
  soft = soft * soft / (4.0 * knee + 1e-4);
  return c * max(soft, br - threshold) / max(br, 1e-4);
}
void main() {
  vec3 a = texture2D(tSrc, vUv + texel * vec2(-1.0, -1.0)).rgb;
  vec3 b = texture2D(tSrc, vUv + texel * vec2( 1.0, -1.0)).rgb;
  vec3 c = texture2D(tSrc, vUv + texel * vec2(-1.0,  1.0)).rgb;
  vec3 d = texture2D(tSrc, vUv + texel * vec2( 1.0,  1.0)).rgb;
  float wa = 1.0 / (1.0 + luma(a)), wb = 1.0 / (1.0 + luma(b)), wc = 1.0 / (1.0 + luma(c)), wd = 1.0 / (1.0 + luma(d));
  vec3 m = (a * wa + b * wb + c * wc + d * wd) / (wa + wb + wc + wd);
  gl_FragColor = vec4(pre(min(m, vec3(40.0))), 1.0);
}`;

const DOWN_FRAG = /* glsl */`
precision highp float;
uniform sampler2D tSrc;
uniform vec2 texel;   // of the source
varying vec2 vUv;
void main() {
  vec3 s = texture2D(tSrc, vUv).rgb * 4.0;
  s += texture2D(tSrc, vUv + texel * vec2(-1.0, -1.0)).rgb;
  s += texture2D(tSrc, vUv + texel * vec2( 1.0, -1.0)).rgb;
  s += texture2D(tSrc, vUv + texel * vec2(-1.0,  1.0)).rgb;
  s += texture2D(tSrc, vUv + texel * vec2( 1.0,  1.0)).rgb;
  gl_FragColor = vec4(s / 8.0, 1.0);
}`;

const UP_FRAG = /* glsl */`
precision highp float;
uniform sampler2D tSrc;   // the smaller level
uniform sampler2D tAdd;   // this level's down sample
uniform vec2 texel;       // of the source
uniform float addAmt;
varying vec2 vUv;
void main() {
  vec2 h = texel;
  vec3 s = texture2D(tSrc, vUv + vec2(-h.x * 2.0, 0.0)).rgb;
  s += texture2D(tSrc, vUv + vec2(-h.x, h.y)).rgb * 2.0;
  s += texture2D(tSrc, vUv + vec2(0.0, h.y * 2.0)).rgb;
  s += texture2D(tSrc, vUv + vec2(h.x, h.y)).rgb * 2.0;
  s += texture2D(tSrc, vUv + vec2(h.x * 2.0, 0.0)).rgb;
  s += texture2D(tSrc, vUv + vec2(h.x, -h.y)).rgb * 2.0;
  s += texture2D(tSrc, vUv + vec2(0.0, -h.y * 2.0)).rgb;
  s += texture2D(tSrc, vUv + vec2(-h.x, -h.y)).rgb * 2.0;
  gl_FragColor = vec4(s / 12.0 + texture2D(tAdd, vUv).rgb * addAmt, 1.0);
}`;

const COMPOSITE_FRAG = /* glsl */`
precision highp float;
uniform sampler2D tScene;
uniform sampler2D tDepth;
uniform sampler2D tBloom;
uniform sampler2D tScreen;
uniform float bloomStrength;
uniform float exposure;
uniform vec3 lift;        // shadows are lifted toward this colour (no pure black)
uniform vec3 gain;        // highlight tint
uniform float saturation;
uniform vec3 gradTop;     // vertical wash, multiplied in display space
uniform vec3 gradBot;
uniform float vignette;
uniform vec3 vignetteCol;
uniform float blink;
uniform float time;
// laptop screen, analytic
uniform float sOn;
uniform vec3 sO;          // bottom-left corner, view space
uniform vec3 sU;          // width edge, view space
uniform vec3 sV;          // height edge, view space
uniform mat4 projInv;
uniform float camNear;
uniform float camFar;
uniform float useDepth;
uniform float screenBright;
uniform float screenBloom;
varying vec2 vUv;

float hash(vec2 p) { return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }
vec3 aces(vec3 x) {
  const float a = 2.51, b = 0.03, c = 2.43, d = 0.59, e = 0.14;
  return clamp((x * (a * x + b)) / (x * (c * x + d) + e), 0.0, 1.0);
}
vec3 toSRGB(vec3 c) {
  c = max(c, vec3(0.0));
  return mix(c * 12.92, 1.055 * pow(c, vec3(1.0 / 2.4)) - 0.055, step(0.0031308, c));
}
float viewZ(float d) {
  float z = d * 2.0 - 1.0;
  return (2.0 * camNear * camFar) / (camFar + camNear - z * (camFar - camNear));
}

void main() {
  vec3 hdr = texture2D(tScene, vUv).rgb;
  vec3 bloom = texture2D(tBloom, vUv).rgb;
  vec3 col = hdr * exposure + bloom * bloomStrength;
  col = aces(col);
  float l = dot(col, vec3(0.2126, 0.7152, 0.0722));
  col = mix(vec3(l), col, saturation);
  col *= mix(vec3(1.0), gain, smoothstep(0.25, 1.0, l));
  col = lift + col * (1.0 - lift);
  col = toSRGB(col);
  col *= mix(gradBot, gradTop, smoothstep(0.0, 1.0, vUv.y));

  // the laptop screen: sharp, straight from the desktop canvas
  if (sOn > 0.5) {
    vec4 p = projInv * vec4(vUv * 2.0 - 1.0, 1.0, 1.0);
    vec3 dir = p.xyz / p.w;
    vec3 n = cross(sU, sV);
    float dn = dot(dir, n);
    if (abs(dn) > 1e-6) {
      float t = dot(sO, n) / dn;
      vec3 hit = dir * t;
      vec3 q = hit - sO;
      vec2 suv = vec2(dot(q, sU) / dot(sU, sU), dot(q, sV) / dot(sV, sV));
      vec2 fw = max(fwidth(suv), vec2(1e-5));
      vec2 e2 = min(suv, 1.0 - suv) / fw;
      float cover = clamp(min(e2.x, e2.y) + 0.5, 0.0, 1.0);
      if (t > 0.0 && cover > 0.0) {
        float vis = 1.0;
        if (useDepth > 0.5) {
          float sz = viewZ(texture2D(tDepth, vUv).x);
          vis = step(-hit.z, sz * 1.004 + 0.002);
        }
        vec3 s = texture2D(tScreen, clamp(suv, 0.0, 1.0)).rgb;
        // a clean panel: slight falloff to the bezel and a soft glass sheen from the top
        vec2 e = min(suv, 1.0 - suv);
        float edge = smoothstep(0.0, 0.02, min(e.x, e.y * 1.6));
        float sheen = smoothstep(0.55, 1.0, suv.y + suv.x * 0.25) * 0.05;
        s = s * screenBright * mix(0.82, 1.0, edge) + sheen + bloom * screenBloom;
        col = mix(col, s, cover * vis);
      }
    }
  }

  vec2 c = vUv - 0.5;
  float v = smoothstep(0.18, 0.75, dot(c, c) * 2.2);
  col = mix(col, vignetteCol, v * vignette);
  float lid = blink * 0.5;
  float top = smoothstep(1.0 - lid - 0.05, 1.0 - lid + 0.01, vUv.y);
  float bot = 1.0 - smoothstep(lid - 0.01, lid + 0.05, vUv.y);
  col *= 1.0 - max(top, bot);
  col += (hash(vUv * 731.0 + fract(time * 7.13)) - 0.5) * (1.6 / 255.0);
  gl_FragColor = vec4(col, 1.0);
}`;

export class OrbitalPipeline {
  constructor(renderer, opts = {}) {
    this.renderer = renderer;
    this.opts = Object.assign({
      maxPixels: 1.35e6, samples: 4, levels: 5,
      // low quality: a smaller frame (phones / desktop), no MSAA, one bloom level fewer
      lowPixelsPhone: 0.5e6, lowPixels: 0.7e6, lowLevels: 4,
      threshold: 0.85, knee: 0.45, bloom: 0.75, bloomAdd: 0.6,
      exposure: 1.0, saturation: 1.05, vignette: 0.55,
      lift: '#0e1426', gain: '#fff1e0', gradTop: '#e4ecff', gradBot: '#fff0e4', vignetteCol: '#04060e',
      screenBright: 1.0, screenBloom: 0.12,
    }, opts);
    this.fsCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
    this.quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2));
    this.quad.frustumCulled = false;
    this.fsScene = new THREE.Scene(); this.fsScene.add(this.quad);
    const mat = (frag, uniforms) => new THREE.ShaderMaterial({ vertexShader: FS_VERT, fragmentShader: frag, uniforms, depthTest: false, depthWrite: false });
    this.preMat = mat(PREFILTER_FRAG, { tSrc: { value: null }, texel: { value: new THREE.Vector2() }, threshold: { value: 1 }, knee: { value: 0.5 } });
    this.downMat = mat(DOWN_FRAG, { tSrc: { value: null }, texel: { value: new THREE.Vector2() } });
    this.upMat = mat(UP_FRAG, { tSrc: { value: null }, tAdd: { value: null }, texel: { value: new THREE.Vector2() }, addAmt: { value: 0.6 } });
    this.compMat = mat(COMPOSITE_FRAG, {
      tScene: { value: null }, tDepth: { value: null }, tBloom: { value: null }, tScreen: { value: null },
      bloomStrength: { value: 0.7 }, exposure: { value: 1 }, saturation: { value: 1 },
      lift: { value: new THREE.Color() }, gain: { value: new THREE.Color() },
      gradTop: { value: new THREE.Color() }, gradBot: { value: new THREE.Color() },
      vignette: { value: 0.5 }, vignetteCol: { value: new THREE.Color() },
      blink: { value: 0 }, time: { value: 0 },
      sOn: { value: 0 }, sO: { value: new THREE.Vector3() }, sU: { value: new THREE.Vector3() }, sV: { value: new THREE.Vector3() },
      projInv: { value: new THREE.Matrix4() }, camNear: { value: 0.03 }, camFar: { value: 40 }, useDepth: { value: 1 },
      screenBright: { value: 1 }, screenBloom: { value: 0.1 },
    });
    this._v = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()];
    this.grade(this.opts);
  }

  // colour grading; the scene calls this per time of day / mood
  grade(o = {}) {
    Object.assign(this.opts, o);
    const op = this.opts, u = this.compMat.uniforms;
    u.exposure.value = op.exposure; u.saturation.value = op.saturation; u.bloomStrength.value = op.bloom;
    u.lift.value.set(op.lift).convertSRGBToLinear(); u.gain.value.set(op.gain);
    u.gradTop.value.set(op.gradTop); u.gradBot.value.set(op.gradBot);
    u.vignette.value = op.vignette; u.vignetteCol.value.set(op.vignetteCol);
    u.screenBright.value = op.screenBright; u.screenBloom.value = op.screenBloom;
    this.preMat.uniforms.threshold.value = op.threshold; this.preMat.uniforms.knee.value = op.knee;
    this.upMat.uniforms.addAmt.value = op.bloomAdd;
  }

  // quality: low = lowPixels*, no MSAA, lowLevels (the stage calls setSize again right after)
  setQuality(level) { this.quality = level; this.size = null; }
  renderSize() { return this.size; }

  setSize(width, height) {
    const pr = this.renderer.getPixelRatio(), o = this.opts, low = this.quality === 'low';
    const W = Math.max(2, Math.round(width * pr)), H = Math.max(2, Math.round(height * pr));
    const k = Math.min(1, Math.sqrt((low ? (width < 600 ? o.lowPixelsPhone : o.lowPixels) : o.maxPixels) / (W * H)));
    const w = Math.max(2, Math.round(W * k)), h = Math.max(2, Math.round(H * k));
    if (this.size && this.size[0] === w && this.size[1] === h) return;
    this.size = [w, h];
    [this.rtScene, ...(this.down || []), ...(this.up || [])].forEach(rt => rt && rt.dispose());
    const depthTexture = new THREE.DepthTexture(w, h); depthTexture.type = THREE.UnsignedIntType;
    this.rtScene = new THREE.WebGLRenderTarget(w, h, {
      type: THREE.HalfFloatType, samples: low ? 0 : o.samples, depthTexture,
      minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter,
    });
    this.down = []; this.up = [];
    let bw = w, bh = h;
    const levels = low ? o.lowLevels : o.levels;
    for (let i = 0; i < levels; i++) {
      bw = Math.max(1, Math.round(bw / 2)); bh = Math.max(1, Math.round(bh / 2));
      const mk = () => new THREE.WebGLRenderTarget(bw, bh, { type: THREE.HalfFloatType, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter, depthBuffer: false });
      this.down.push(mk()); this.up.push(i < levels - 1 ? mk() : null);
    }
  }

  pass(material, target) {
    this.quad.material = material;
    this.renderer.setRenderTarget(target);
    this.renderer.render(this.fsScene, this.fsCam);
  }

  findScreen(scene) {
    if (this.screen && this.screen.parent) return this.screen;
    this.screen = null;
    scene.traverse(o => { if (!this.screen && o.isMesh && o.layers.isEnabled(SCREEN_LAYER)) this.screen = o; });
    return this.screen;
  }

  render(scene, camera, screenTexture, t, blink = 0) {
    const r = this.renderer;
    // 1. the set, HDR + MSAA + depth
    r.setRenderTarget(this.rtScene); r.setClearColor(0x000000, 1); r.clear(); r.render(scene, camera);
    // 2. bloom chain
    const D = this.down, U = this.up, n = D.length;
    const pu = this.preMat.uniforms;
    pu.tSrc.value = this.rtScene.texture; pu.texel.value.set(1 / this.size[0], 1 / this.size[1]);
    this.pass(this.preMat, D[0]);
    for (let i = 1; i < n; i++) {
      this.downMat.uniforms.tSrc.value = D[i - 1].texture;
      this.downMat.uniforms.texel.value.set(1 / D[i - 1].width, 1 / D[i - 1].height);
      this.pass(this.downMat, D[i]);
    }
    let src = D[n - 1];
    for (let i = n - 2; i >= 0; i--) {
      const uu = this.upMat.uniforms;
      uu.tSrc.value = src.texture; uu.tAdd.value = D[i].texture; uu.texel.value.set(1 / src.width, 1 / src.height);
      this.pass(this.upMat, U[i]);
      src = U[i];
    }
    // 3. composite, with the screen as an analytic quad in view space
    const cu = this.compMat.uniforms;
    cu.tScene.value = this.rtScene.texture; cu.tDepth.value = this.rtScene.depthTexture; cu.tBloom.value = src.texture;
    cu.tScreen.value = screenTexture; cu.time.value = t; cu.blink.value = blink;
    cu.projInv.value.copy(camera.projectionMatrixInverse); cu.camNear.value = camera.near; cu.camFar.value = camera.far;
    const s = this.findScreen(scene);
    cu.sOn.value = 0;
    if (s && s.visible && screenTexture) {
      const p = s.geometry.parameters || { width: 1, height: 1 };
      const [a, b, c] = this._v;
      a.set(-p.width / 2, -p.height / 2, 0).applyMatrix4(s.matrixWorld).applyMatrix4(camera.matrixWorldInverse);
      b.set(p.width / 2, -p.height / 2, 0).applyMatrix4(s.matrixWorld).applyMatrix4(camera.matrixWorldInverse);
      c.set(-p.width / 2, p.height / 2, 0).applyMatrix4(s.matrixWorld).applyMatrix4(camera.matrixWorldInverse);
      cu.sO.value.copy(a); cu.sU.value.copy(b).sub(a); cu.sV.value.copy(c).sub(a);
      cu.sOn.value = 1;
    }
    this.pass(this.compMat, null);
  }
}
