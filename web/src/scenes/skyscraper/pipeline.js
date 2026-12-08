// Skyscraper render pipeline: a cool, cinematic glass-and-steel grade.
//
//  1. the view: the city (its own scene, real scale, far plane at 40 km) renders first into an
//     HDR target with MSAA; the depth is cleared and the interior renders on top, so the room
//     keeps the stage camera's depth precision and the towers keep real parallax.
//  2. bloom: bright pass to 1/2 res, a dual-Kawase down/up chain; an anamorphic streak (three
//     horizontal passes at 1/4 × 1/8 res) gives every city light a thin blue-white lens flare.
//  3. composite at display resolution: exposure, filmic curve, colour wheels (lift / gamma /
//     gain), split-tone (teal shadows, warm highlights), muted saturation, halation, a touch of
//     chromatic fringe at the frame edge, vignette, eyelids, a fine static grain.
//     The laptop screen is composited sharp from its own canvas: each pixel's view ray is
//     intersected with the screen plane (found by SCREEN_LAYER) and depth-tested against the
//     room, so nothing is resampled or graded.
import * as THREE from 'three';
import { SCREEN_LAYER } from '../../pixel.ts';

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
  // Karis weights: a single hot window light doesn't sparkle from frame to frame
  float wa = 1.0 / (1.0 + luma(a)), wb = 1.0 / (1.0 + luma(b)), wc = 1.0 / (1.0 + luma(c)), wd = 1.0 / (1.0 + luma(d));
  vec3 m = (a * wa + b * wb + c * wc + d * wd) / (wa + wb + wc + wd);
  gl_FragColor = vec4(pre(min(m, vec3(60.0))), 1.0);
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

// one pass of the anamorphic streak: a symmetric 7-tap row, spaced step texels
const STREAK_FRAG = /* glsl */`
precision highp float;
uniform sampler2D tSrc;
uniform vec2 texel;
uniform float stepPx;
uniform float gainIn;
varying vec2 vUv;
void main() {
  vec3 s = texture2D(tSrc, vUv).rgb;
  float w = 1.0;
  for (int i = 1; i <= 3; i++) {
    float k = float(i), wk = pow(0.62, k);
    vec2 o = vec2(texel.x * stepPx * k, 0.0);
    s += (texture2D(tSrc, vUv + o).rgb + texture2D(tSrc, vUv - o).rgb) * wk;
    w += 2.0 * wk;
  }
  gl_FragColor = vec4(s / w * gainIn, 1.0);
}`;

const COMPOSITE_FRAG = /* glsl */`
precision highp float;
uniform sampler2D tScene;
uniform sampler2D tDepth;
uniform sampler2D tBloom;
uniform sampler2D tStreak;
uniform sampler2D tScreen;
uniform vec2 sceneTexel;
uniform float bloomStrength;
uniform float streakStrength;
uniform vec3 streakTint;
uniform float halation;
uniform float exposure;
uniform float contrast;
uniform float saturation;
uniform vec3 lift;
uniform vec3 gammaW;
uniform vec3 gain;
uniform vec3 shadowTint;
uniform vec3 highTint;
uniform float splitAmt;
uniform float vignette;
uniform vec3 vignetteCol;
uniform float ca;
uniform float grain;
uniform float grainT;
uniform float blink;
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

float hash(vec2 p) { return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }
// a soft filmic shoulder (Hable-ish), less contrasty than ACES so the night keeps its shadows
vec3 filmic(vec3 x) {
  const float A = 0.22, B = 0.30, C = 0.10, D = 0.20, E = 0.01, F = 0.30;
  return ((x * (A * x + C * B) + D * E) / (x * (A * x + B) + D * F)) - E / F;
}
vec3 tonemap(vec3 c) { const float W = 9.0; return filmic(c * 2.0) / filmic(vec3(W)); }
vec3 toSRGB(vec3 c) {
  c = max(c, vec3(0.0));
  return mix(c * 12.92, 1.055 * pow(c, vec3(1.0 / 2.4)) - 0.055, step(0.0031308, c));
}
float viewZ(float d) {
  float z = d * 2.0 - 1.0;
  return (2.0 * camNear * camFar) / (camFar + camNear - z * (camFar - camNear));
}

void main() {
  vec2 c = vUv - 0.5;
  float r2 = dot(c, c);
  vec3 hdr;
  // a touch of lateral chromatic aberration toward the frame edge (a real lens, not a filter)
  if (ca > 0.0) {
    vec2 off = c * r2 * ca * 0.02;
    hdr = vec3(texture2D(tScene, vUv - off).r, texture2D(tScene, vUv).g, texture2D(tScene, vUv + off).b);
  } else hdr = texture2D(tScene, vUv).rgb;
  vec3 bloom = texture2D(tBloom, vUv).rgb;
  vec3 streak = texture2D(tStreak, vUv).rgb;
  float sl = dot(streak, vec3(0.3, 0.5, 0.2));
  // halation: the film's red layer glows around hot lights
  vec3 col = hdr * exposure + bloom * bloomStrength + bloom * vec3(1.0, 0.35, 0.18) * halation
           + mix(streak, vec3(sl), 0.7) * streakTint * streakStrength;
  col = tonemap(col);
  // colour wheels
  col = pow(max(col, 0.0), 1.0 / gammaW);
  col = col * gain + lift * (1.0 - col);
  float l = dot(col, vec3(0.2126, 0.7152, 0.0722));
  // split tone: shadows lean teal-steel, highlights warm (muted, never orange-and-teal poster)
  vec3 tint = mix(shadowTint, highTint, smoothstep(0.05, 0.6, l));
  col = mix(col, col * tint * 2.0, splitAmt);
  l = dot(col, vec3(0.2126, 0.7152, 0.0722));
  col = mix(vec3(l), col, saturation);
  col = mix(vec3(0.5), col, contrast);
  col = clamp(col, 0.0, 1.0);
  col = toSRGB(col);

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
        float sz = viewZ(texture2D(tDepth, vUv).x);
        float vis = step(-hit.z, sz * 1.004 + 0.002);
        vec3 s = texture2D(tScreen, clamp(suv, 0.0, 1.0)).rgb;
        vec2 e = min(suv, 1.0 - suv);
        float edge = smoothstep(0.0, 0.02, min(e.x, e.y * 1.6));
        // a glossy panel: the ceiling's light slides across its top third
        float sheen = smoothstep(0.62, 1.0, suv.y + suv.x * 0.18) * 0.035;
        s = s * screenBright * mix(0.84, 1.0, edge) + sheen + bloom * screenBloom;
        col = mix(col, s, cover * vis);
      }
    }
  }

  float v = smoothstep(0.16, 0.8, r2 * 2.1);
  col = mix(col, vignetteCol, v * vignette);
  float lid = blink * 0.5;
  float top = smoothstep(1.0 - lid - 0.05, 1.0 - lid + 0.01, vUv.y);
  float bot = 1.0 - smoothstep(lid - 0.01, lid + 0.05, vUv.y);
  col *= 1.0 - max(top, bot);
  // fine grain, strongest in the mid-tones; it moves only while blinking motion is allowed
  float gl = dot(col, vec3(0.333));
  float gm = 4.0 * gl * (1.0 - gl);
  col += (hash(floor(gl_FragCoord.xy) + grainT * 17.0) - 0.5) * grain * (0.35 + gm);
  gl_FragColor = vec4(col, 1.0);
}`;

export class SkyscraperPipeline {
  constructor(renderer, opts = {}) {
    this.renderer = renderer;
    this.opts = Object.assign({
      maxPixels: 1.4e6, samples: 4, levels: 5,
      lowPixelsPhone: 0.55e6, lowPixels: 0.75e6, lowLevels: 4,
      threshold: 1.0, knee: 0.6, bloom: 0.55, bloomAdd: 0.65, streak: 0.35, halation: 0.08,
      streakTint: '#9ab8ff',
      exposure: 1.0, contrast: 1.04, saturation: 0.82,
      lift: '#0b1218', gammaW: [1, 1, 1], gain: '#fff8f0',
      shadowTint: '#3f5866', highTint: '#ffd9b8', splitAmt: 0.22,
      vignette: 0.5, vignetteCol: '#020406', ca: 0.25, grain: 0.022,
      screenBright: 1.0, screenBloom: 0.1,
    }, opts);
    this.quality = 'high';
    this.fsCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
    this.quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2));
    this.quad.frustumCulled = false;
    this.fsScene = new THREE.Scene(); this.fsScene.add(this.quad);
    const mat = (frag, uniforms) => new THREE.ShaderMaterial({ vertexShader: FS_VERT, fragmentShader: frag, uniforms, depthTest: false, depthWrite: false });
    this.preMat = mat(PREFILTER_FRAG, { tSrc: { value: null }, texel: { value: new THREE.Vector2() }, threshold: { value: 1 }, knee: { value: 0.5 } });
    this.downMat = mat(DOWN_FRAG, { tSrc: { value: null }, texel: { value: new THREE.Vector2() } });
    this.upMat = mat(UP_FRAG, { tSrc: { value: null }, tAdd: { value: null }, texel: { value: new THREE.Vector2() }, addAmt: { value: 0.6 } });
    this.streakMat = mat(STREAK_FRAG, { tSrc: { value: null }, texel: { value: new THREE.Vector2() }, stepPx: { value: 1 }, gainIn: { value: 1 } });
    this.compMat = mat(COMPOSITE_FRAG, {
      tScene: { value: null }, tDepth: { value: null }, tBloom: { value: null }, tStreak: { value: null }, tScreen: { value: null },
      sceneTexel: { value: new THREE.Vector2() },
      bloomStrength: { value: 0.6 }, streakStrength: { value: 0.3 }, streakTint: { value: new THREE.Color() }, halation: { value: 0.1 },
      exposure: { value: 1 }, contrast: { value: 1 }, saturation: { value: 1 },
      lift: { value: new THREE.Color() }, gammaW: { value: new THREE.Vector3(1, 1, 1) }, gain: { value: new THREE.Color() },
      shadowTint: { value: new THREE.Color() }, highTint: { value: new THREE.Color() }, splitAmt: { value: 0.2 },
      vignette: { value: 0.5 }, vignetteCol: { value: new THREE.Color() }, ca: { value: 1 }, grain: { value: 0.02 }, grainT: { value: 0 },
      blink: { value: 0 },
      sOn: { value: 0 }, sO: { value: new THREE.Vector3() }, sU: { value: new THREE.Vector3() }, sV: { value: new THREE.Vector3() },
      projInv: { value: new THREE.Matrix4() }, camNear: { value: 0.03 }, camFar: { value: 40 },
      screenBright: { value: 1 }, screenBloom: { value: 0.1 },
    });
    this.outCam = new THREE.PerspectiveCamera(50, 1, 2, 40000);
    this._v = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()];
    this.steady = true;
    this.grade(this.opts);
  }

  // colour grade; the scene calls this per time of day
  grade(o = {}) {
    Object.assign(this.opts, o);
    const op = this.opts, u = this.compMat.uniforms;
    u.exposure.value = op.exposure; u.contrast.value = op.contrast; u.saturation.value = op.saturation;
    u.bloomStrength.value = op.bloom; u.streakStrength.value = op.streak; u.halation.value = op.halation;
    u.streakTint.value.set(op.streakTint);
    u.lift.value.set(op.lift); u.gain.value.set(op.gain); u.gammaW.value.set(...op.gammaW);
    u.shadowTint.value.set(op.shadowTint); u.highTint.value.set(op.highTint); u.splitAmt.value = op.splitAmt;
    u.vignette.value = op.vignette; u.vignetteCol.value.set(op.vignetteCol);
    u.screenBright.value = op.screenBright; u.screenBloom.value = op.screenBloom;
    this.preMat.uniforms.threshold.value = op.threshold; this.preMat.uniforms.knee.value = op.knee;
    this.upMat.uniforms.addAmt.value = op.bloomAdd;
    this.applyLevel();
  }
  applyLevel() {
    const low = this.quality === 'low', u = this.compMat.uniforms;
    u.ca.value = low ? 0 : this.opts.ca;
    u.grain.value = this.opts.grain * (low ? 0.8 : 1);
  }

  // quality: low = a smaller frame, no MSAA, one bloom level fewer, a two-pass streak, no fringe
  setQuality(level) { this.quality = level === 'low' ? 'low' : 'high'; this.size = null; this.applyLevel(); }
  renderSize() { return this.size; }

  setSize(width, height) {
    const pr = this.renderer.getPixelRatio(), o = this.opts, low = this.quality === 'low';
    const W = Math.max(2, Math.round(width * pr)), H = Math.max(2, Math.round(height * pr));
    const k = Math.min(1, Math.sqrt((low ? (width < 600 ? o.lowPixelsPhone : o.lowPixels) : o.maxPixels) / (W * H)));
    const w = Math.max(2, Math.round(W * k)), h = Math.max(2, Math.round(H * k));
    if (this.size && this.size[0] === w && this.size[1] === h) return;
    this.size = [w, h];
    [this.rtScene, ...(this.down || []), ...(this.up || []), ...(this.streakRT || [])].forEach(rt => rt && rt.dispose());
    const depthTexture = new THREE.DepthTexture(w, h); depthTexture.type = THREE.UnsignedIntType;
    this.rtScene = new THREE.WebGLRenderTarget(w, h, {
      type: THREE.HalfFloatType, samples: low ? 0 : o.samples, depthTexture,
      minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter,
    });
    const mk = (bw, bh) => new THREE.WebGLRenderTarget(Math.max(1, bw), Math.max(1, bh), { type: THREE.HalfFloatType, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter, depthBuffer: false });
    this.down = []; this.up = [];
    let bw = w, bh = h;
    const levels = low ? o.lowLevels : o.levels;
    for (let i = 0; i < levels; i++) {
      bw = Math.max(1, Math.round(bw / 2)); bh = Math.max(1, Math.round(bh / 2));
      this.down.push(mk(bw, bh)); this.up.push(i < levels - 1 ? mk(bw, bh) : null);
    }
    // the streak: quarter width, eighth height (it only ever spreads sideways)
    const sw = Math.round(w / 4), sh = Math.round(h / 8);
    this.streakRT = [mk(sw, sh), mk(sw, sh)];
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
    const outside = scene.userData.skyOutside;
    // 1. the view, then the room on top of it (depth cleared between)
    r.setRenderTarget(this.rtScene); r.setClearColor(0x000000, 1); r.clear();
    if (outside) {
      const oc = this.outCam;
      camera.updateMatrixWorld();
      oc.position.setFromMatrixPosition(camera.matrixWorld);
      oc.quaternion.setFromRotationMatrix(camera.matrixWorld);
      if (oc.fov !== camera.fov || oc.aspect !== camera.aspect || oc.zoom !== camera.zoom) {
        oc.fov = camera.fov; oc.aspect = camera.aspect; oc.zoom = camera.zoom; oc.updateProjectionMatrix();
      }
      oc.updateMatrixWorld();
      r.render(outside, oc);
      r.clearDepth();
    }
    const ac = r.autoClear; r.autoClear = false;
    r.render(scene, camera);
    r.autoClear = ac;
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
    // anamorphic streak from the half-res bright pass: 3 passes (2 at low), spacing 1, 4, 16 texels
    {
      const S = this.streakRT, su = this.streakMat.uniforms, steps = this.quality === 'low' ? [1.5, 8] : [1, 4, 16];
      let s = D[0];
      steps.forEach((st, i) => {
        su.tSrc.value = s.texture; su.texel.value.set(1 / S[0].width, 1 / S[0].height); su.stepPx.value = st; su.gainIn.value = i === 0 ? 1.0 : 1.0;
        this.pass(this.streakMat, S[i % 2]); s = S[i % 2];
      });
      this.compMat.uniforms.tStreak.value = s.texture;
    }
    // 3. composite, with the screen as an analytic quad in view space
    const cu = this.compMat.uniforms;
    cu.tScene.value = this.rtScene.texture; cu.tDepth.value = this.rtScene.depthTexture; cu.tBloom.value = src.texture;
    cu.sceneTexel.value.set(1 / this.size[0], 1 / this.size[1]);
    cu.tScreen.value = screenTexture; cu.blink.value = blink;
    cu.grainT.value = this.steady ? 0 : Math.floor(t * 12) % 64;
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
