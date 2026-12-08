// Open plan: the art style. "The office, drawn like its own careers page": a flat vector
// illustration with grain shading.
//
//  In the materials (flat(), below): the lighting is cut into a few flat tone bands (in stops),
//  and each step between bands is stippled with a fixed screen-space grain, like a grain brush
//  in a vector illustration. Shadows keep the sky's cool colour, sun keeps its warm one.
//
//  The pipeline:
//  1. the set renders once into an HDR target (MSAA at high) with a depth texture
//  2. bloom: half-res bright pass + a short dual-filter chain (gentle: window, neon, sky)
//  3. composite at display resolution: a soft shoulder (pastels don't go grey), the grade,
//     coloured silhouette lines from depth breaks (a darker, bluer take on the colour under
//     them, thinner and fainter with distance), the laptop screen sharp from its own canvas
//     (an analytic quad, depth-tested), a static paper tooth, a light vignette and eyelids.
import * as THREE from 'three';
import { SCREEN_LAYER } from '../../pixel.ts';

// shared by every flat() material (one program): grain cell size in render-target px,
// bands per stop, the grainy share of each step
export const GRAIN = { value: 1.5 };
const BANDS = { value: 1.15 };
const SOFT = { value: 0.3 };
const BAND_OFFSET = { value: 0.35 };

const FLAT_FUNCS = /* glsl */`
uniform float uGrain;
uniform float uBands;
uniform float uSoft;
uniform float uBandOffset;
float opHash(vec2 p) { vec3 p3 = fract(vec3(p.xyx) * 0.1031); p3 += dot(p3, p3.yzx + 33.33); return fract((p3.x + p3.y) * p3.z); }
vec3 flatBands(vec3 lit, vec3 alb) {
  float la = max(dot(alb, vec3(0.2126, 0.7152, 0.0722)), 0.03);
  float e = dot(lit, vec3(0.2126, 0.7152, 0.0722)) / la;
  if (e <= 1e-5) return lit;
  float q = log2(e * 3.14159) * uBands + uBandOffset;
  float fl = floor(q), fr = q - fl;
  float n = opHash(floor(gl_FragCoord.xy / uGrain));
  // the grainy fringe is ~3 grain cells wide on screen wherever the step falls (crisp bands, a thin
  // stippled edge), never wider than uSoft of a band
  float w = clamp(fwidth(q) * 1.6 * uGrain, 0.002, uSoft);
  float up = step(n, smoothstep(0.5 - w, 0.5 + w, fr));
  float eq = exp2((fl + up - uBandOffset) / uBands) / 3.14159;
  return lit * (eq / e);
}
`;

// a Lambert material whose light is cut into flat bands with grainy steps
export function flat(color = 0xffffff, extra = {}) {
  const m = new THREE.MeshLambertMaterial({ color, ...extra });
  m.onBeforeCompile = (sh) => {
    sh.uniforms.uGrain = GRAIN; sh.uniforms.uBands = BANDS; sh.uniforms.uSoft = SOFT; sh.uniforms.uBandOffset = BAND_OFFSET;
    sh.fragmentShader = sh.fragmentShader
      .replace('void main() {', FLAT_FUNCS + '\nvoid main() {')
      .replace('vec3 outgoingLight = reflectedLight.directDiffuse + reflectedLight.indirectDiffuse + totalEmissiveRadiance;',
        'vec3 outgoingLight = flatBands(reflectedLight.directDiffuse + reflectedLight.indirectDiffuse, diffuseColor.rgb) + totalEmissiveRadiance;');
  };
  m.customProgramCacheKey = () => 'openplan-flat';
  return m;
}

const FS_VERT = /* glsl */`
varying vec2 vUv;
void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }`;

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
  gl_FragColor = vec4(pre(min(m, vec3(30.0))), 1.0);
}`;

const DOWN_FRAG = /* glsl */`
precision highp float;
uniform sampler2D tSrc;
uniform vec2 texel;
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
uniform sampler2D tSrc;
uniform sampler2D tAdd;
uniform vec2 texel;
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
uniform vec2 sceneRes;     // render target px
uniform float cssPx;       // render target px per css px
uniform float bloomStrength;
uniform float exposure;
uniform vec3 lift;
uniform vec3 gain;
uniform float saturation;
uniform vec3 gradTop;
uniform vec3 gradBot;
uniform float vignette;
uniform vec3 vignetteCol;
uniform vec3 lineInk;
uniform float lineStrength;
uniform float lineFar;
uniform float blink;
uniform float pr;
uniform float sOn;
uniform vec3 sO;
uniform vec3 sU;
uniform vec3 sV;
uniform mat4 projInv;
uniform float camNear;
uniform float camFar;
uniform float screenBright;
uniform float screenBloom;
varying vec2 vUv;

float hash(vec2 p) { vec3 p3 = fract(vec3(p.xyx) * 0.1031); p3 += dot(p3, p3.yzx + 33.33); return fract((p3.x + p3.y) * p3.z); }
vec3 toSRGB(vec3 c) {
  c = max(c, vec3(0.0));
  return mix(c * 12.92, 1.055 * pow(c, vec3(1.0 / 2.4)) - 0.055, step(0.0031308, c));
}
// a soft shoulder: flat colours stay as painted up to ~0.8, highlights roll off without greying
vec3 shoulder(vec3 c) {
  float m = max(c.r, max(c.g, c.b));
  float k = 0.78;
  if (m <= k) return c;
  float mm = k + (1.0 - k) * (1.0 - exp(-(m - k) / (1.0 - k)));
  vec3 o = c * (mm / m);
  // what can't fit bleeds to white (sunlit paper, the sky), like an overexposed illustration
  return mix(o, vec3(mm), clamp((m - 1.0) * 0.35, 0.0, 0.6));
}
float viewZ(float d) {
  float z = d * 2.0 - 1.0;
  return (2.0 * camNear * camFar) / (camFar + camNear - z * (camFar - camNear));
}

void main() {
  vec3 hdr = texture2D(tScene, vUv).rgb;
  vec3 bloom = texture2D(tBloom, vUv).rgb;
  vec3 col = hdr * exposure + bloom * bloomStrength;
  col = shoulder(col);
  float l = dot(col, vec3(0.2126, 0.7152, 0.0722));
  col = mix(vec3(l), col, saturation);
  col *= mix(vec3(1.0), gain, smoothstep(0.3, 1.0, l));
  col = lift + col * (1.0 - lift);
  col = toSRGB(col);
  col *= mix(gradBot, gradTop, smoothstep(0.0, 1.0, vUv.y));

  // silhouette lines: the near side of a depth break, ~1 css px, fading with distance
  vec2 px = vec2(cssPx) / sceneRes;
  float d0 = viewZ(texture2D(tDepth, vUv).x);
  float edge = 0.0;
  for (int i = 0; i < 8; i++) {
    float a = float(i) * 0.785398;
    vec2 o = vec2(cos(a), sin(a)) * px;
    float d1 = viewZ(texture2D(tDepth, vUv + o).x);
    edge += step(0.06 * d0 + 0.025, d1 - d0);
  }
  float line = clamp(edge / 2.5, 0.0, 1.0) * lineStrength * (1.0 - smoothstep(lineFar * 0.45, lineFar, d0));
  vec3 inked = mix(col * vec3(0.42, 0.4, 0.62), lineInk, 0.45);
  col = mix(col, inked, line);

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
        float vis = step(-hit.z, d0 * 1.004 + 0.002);
        vec3 s = texture2D(tScreen, clamp(suv, 0.0, 1.0)).rgb;
        vec2 e = min(suv, 1.0 - suv);
        float rim = smoothstep(0.0, 0.02, min(e.x, e.y * 1.6));
        // daylight on glossy glass: a soft sheen band from the window side
        float sheen = smoothstep(0.6, 1.0, suv.y + (1.0 - suv.x) * 0.3) * 0.045;
        s = s * screenBright * mix(0.85, 1.0, rim) + sheen + bloom * screenBloom;
        col = mix(col, s, cover * vis);
      }
    }
  }

  // paper tooth: a static, very light grain in css px (the page, not the scene)
  vec2 cp = floor(gl_FragCoord.xy / max(pr, 1.0));
  col *= 0.985 + 0.03 * hash(cp * 0.731 + 17.0);

  vec2 c = vUv - 0.5;
  float v = smoothstep(0.2, 0.8, dot(c, c) * 2.0);
  col = mix(col, vignetteCol, v * vignette);
  float lid = blink * 0.5;
  float top = smoothstep(1.0 - lid - 0.05, 1.0 - lid + 0.01, vUv.y);
  float bot = 1.0 - smoothstep(lid - 0.01, lid + 0.05, vUv.y);
  col = mix(col, lineInk * 0.6, max(top, bot));
  gl_FragColor = vec4(col, 1.0);
}`;

export class FlatPipeline {
  constructor(renderer, opts = {}) {
    this.renderer = renderer;
    this.opts = Object.assign({
      maxPixels: 1.5e6, samples: 4, levels: 4,
      // low: a smaller frame, no MSAA, one bloom level fewer (lines and grain stay: they're cheap)
      lowPixelsPhone: 0.55e6, lowPixels: 0.8e6, lowLevels: 3,
      grainCss: 1.35,
      threshold: 0.95, knee: 0.4, bloom: 0.38, bloomAdd: 0.65,
      exposure: 1.0, saturation: 1.04, vignette: 0.16,
      lift: '#2a2648', gain: '#fff6ea', gradTop: '#fbfbff', gradBot: '#fff8ef', vignetteCol: '#3a3466',
      lineInk: '#2f2b5c', lineStrength: 0.85, lineFar: 16,
      screenBright: 1.0, screenBloom: 0.06,
    }, opts);
    this.fsCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
    this.quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2)); this.quad.frustumCulled = false;
    this.fsScene = new THREE.Scene(); this.fsScene.add(this.quad);
    const mat = (frag, uniforms) => new THREE.ShaderMaterial({ vertexShader: FS_VERT, fragmentShader: frag, uniforms, depthTest: false, depthWrite: false });
    this.preMat = mat(PREFILTER_FRAG, { tSrc: { value: null }, texel: { value: new THREE.Vector2() }, threshold: { value: 1 }, knee: { value: 0.5 } });
    this.downMat = mat(DOWN_FRAG, { tSrc: { value: null }, texel: { value: new THREE.Vector2() } });
    this.upMat = mat(UP_FRAG, { tSrc: { value: null }, tAdd: { value: null }, texel: { value: new THREE.Vector2() }, addAmt: { value: 0.6 } });
    this.compMat = mat(COMPOSITE_FRAG, {
      tScene: { value: null }, tDepth: { value: null }, tBloom: { value: null }, tScreen: { value: null },
      sceneRes: { value: new THREE.Vector2(1, 1) }, cssPx: { value: 1 }, pr: { value: 1 },
      bloomStrength: { value: 0.4 }, exposure: { value: 1 }, saturation: { value: 1 },
      lift: { value: new THREE.Color() }, gain: { value: new THREE.Color() },
      gradTop: { value: new THREE.Color() }, gradBot: { value: new THREE.Color() },
      vignette: { value: 0.2 }, vignetteCol: { value: new THREE.Color() },
      lineInk: { value: new THREE.Color() }, lineStrength: { value: 0.85 }, lineFar: { value: 16 },
      blink: { value: 0 },
      sOn: { value: 0 }, sO: { value: new THREE.Vector3() }, sU: { value: new THREE.Vector3() }, sV: { value: new THREE.Vector3() },
      projInv: { value: new THREE.Matrix4() }, camNear: { value: 0.03 }, camFar: { value: 40 },
      screenBright: { value: 1 }, screenBloom: { value: 0.06 },
    });
    this.compMat.extensions = { derivatives: true };
    this._v = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()];
    this.grade(this.opts);
  }

  // colour grade; the scene calls it per time of day / mood
  grade(o = {}) {
    Object.assign(this.opts, o);
    const op = this.opts, u = this.compMat.uniforms;
    u.exposure.value = op.exposure; u.saturation.value = op.saturation; u.bloomStrength.value = op.bloom;
    u.lift.value.set(op.lift).convertSRGBToLinear(); u.gain.value.set(op.gain);
    u.gradTop.value.set(op.gradTop); u.gradBot.value.set(op.gradBot);
    u.vignette.value = op.vignette; u.vignetteCol.value.set(op.vignetteCol);
    u.lineInk.value.set(op.lineInk); u.lineStrength.value = op.lineStrength; u.lineFar.value = op.lineFar;
    u.screenBright.value = op.screenBright; u.screenBloom.value = op.screenBloom;
    this.preMat.uniforms.threshold.value = op.threshold; this.preMat.uniforms.knee.value = op.knee;
    this.upMat.uniforms.addAmt.value = op.bloomAdd;
  }

  setQuality(level) { this.quality = level; this.size = null; }
  renderSize() { return this.size; }

  setSize(width, height) {
    const pr = this.renderer.getPixelRatio(), o = this.opts, low = this.quality === 'low';
    const W = Math.max(2, Math.round(width * pr)), H = Math.max(2, Math.round(height * pr));
    const k = Math.min(1, Math.sqrt((low ? (width < 600 ? o.lowPixelsPhone : o.lowPixels) : o.maxPixels) / (W * H)));
    const w = Math.max(2, Math.round(W * k)), h = Math.max(2, Math.round(H * k));
    const u = this.compMat.uniforms;
    u.pr.value = pr;
    const perCss = w / Math.max(1, width);           // render-target px per css px
    u.cssPx.value = Math.max(1, perCss);
    GRAIN.value = Math.max(1, perCss * o.grainCss);
    if (this.size && this.size[0] === w && this.size[1] === h) return;
    this.size = [w, h];
    u.sceneRes.value.set(w, h);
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
    r.setRenderTarget(this.rtScene); r.setClearColor(0x000000, 1); r.clear(); r.render(scene, camera);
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
    const cu = this.compMat.uniforms;
    cu.tScene.value = this.rtScene.texture; cu.tDepth.value = this.rtScene.depthTexture; cu.tBloom.value = src.texture;
    cu.tScreen.value = screenTexture; cu.blink.value = blink;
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
