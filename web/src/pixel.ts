// Pixel-3D render pipeline.
//
//  1. the room renders into a small target (e.g. 480x270) with depth + normals
//  2. the screen mask (full res): which display pixels are laptop screen, and its uvs;
//     downsampled + blurred into a soft coverage map for the screen's glow
//  3. a quantise pass at low res: the screen glow is added as light, then a limited
//     palette with ordered (Bayer) dither *only inside smooth light falloffs* (flat
//     planes and toon bands stay flat), outlines from depth/normal edges
//  4. a composite pass at display resolution: the low-res image upscaled
//     nearest-neighbour, except where the laptop screen is: there the desktop
//     canvas is sampled sharply (or at low res for the "pixel screen" look),
//     with a faint LCD grid that fades out before it can moiré.
//
// FX_LAYER: objects on this layer (smoke) draw in the colour pass only — no outline,
// no occlusion of the screen.
import * as THREE from 'three';

const FS_VERT = /* glsl */`
varying vec2 vUv;
void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }`;

const QUANT_FRAG = /* glsl */`
precision highp float;
uniform sampler2D tColor;
uniform sampler2D tDepth;
uniform sampler2D tNormal;
uniform sampler2D tGlow;       // blurred screen coverage (r)
uniform sampler2D tGlowColor;  // 1x1 average screen colour (raw sRGB)
uniform vec2 res;
uniform vec3 palette[32];
uniform vec3 paletteLab[32];
uniform int paletteSize;
uniform float ditherAmt;      // max dither spread
uniform float shadowDither;   // extra max spread in dark areas
uniform float ditherWidth;    // dither seam width in pixels (spread = gradient * width)
uniform float glowAmt;        // screen bloom strength
uniform float outline;        // 0..1 outline strength
uniform vec3 outlineColor;
uniform float levels;         // >0: per-channel posterise instead of palette
uniform float cameraNear;
uniform float cameraFar;
uniform float gain;
varying vec2 vUv;

float bayer4(vec2 p) {
  int x = int(mod(p.x, 4.0)); int y = int(mod(p.y, 4.0));
  int i = x + y * 4;
  float m[16];
  m[0]=0.0; m[1]=8.0; m[2]=2.0; m[3]=10.0;
  m[4]=12.0; m[5]=4.0; m[6]=14.0; m[7]=6.0;
  m[8]=3.0; m[9]=11.0; m[10]=1.0; m[11]=9.0;
  m[12]=15.0; m[13]=7.0; m[14]=13.0; m[15]=5.0;
  for (int k = 0; k < 16; k++) { if (k == i) return (m[k] + 0.5) / 16.0 - 0.5; }
  return 0.0;
}
float linDepth(vec2 uv) {
  float z = texture2D(tDepth, uv).x * 2.0 - 1.0;
  return (2.0 * cameraNear * cameraFar) / (cameraFar + cameraNear - z * (cameraFar - cameraNear));
}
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
vec3 glowLin;
// scene colour (linear) + the screen's glow, encoded to sRGB
vec3 src(vec2 uv) {
  vec3 lin = texture2D(tColor, uv).rgb * gain;
  float g = texture2D(tGlow, uv).r;
  lin += glowLin * g * g;
  lin = max(lin, vec3(0.0));
  return mix(lin * 12.92, 1.055 * pow(lin, vec3(1.0/2.4)) - 0.055, step(0.0031308, lin));
}
void main() {
  vec2 px = 1.0 / res;
  // glow takes the screen's hue; a dark screen still bleeds a little backlight
  vec3 sa = pow(texture2D(tGlowColor, vec2(0.5)).rgb, vec3(2.2));
  float sl = dot(sa, vec3(0.2126, 0.7152, 0.0722));
  vec3 hue = mix(sa / max(sl, 1e-3), vec3(0.55, 0.8, 1.6), 0.45);   // biased to a cool backlight
  glowLin = hue * clamp(sl * 3.0 + 0.05, 0.05, 0.25) * glowAmt;
  vec3 c = src(vUv);
  // dither only where the light ramps smoothly: a monotonic change across the pixel
  // (one-sided differences agree in sign; take the smaller one). Edges, texture
  // detail and toon band steps have one big and one ~zero side, so they stay crisp.
  vec3 l = src(vUv - vec2(px.x, 0.0)), r = src(vUv + vec2(px.x, 0.0));
  vec3 d = src(vUv - vec2(0.0, px.y)), u = src(vUv + vec2(0.0, px.y));
  vec3 gx = step(0.0, (c - l) * (r - c)) * min(abs(c - l), abs(r - c));
  vec3 gy = step(0.0, (c - d) * (u - c)) * min(abs(c - d), abs(u - c));
  vec3 gm = max(gx, gy);
  float grad = max(gm.r, max(gm.g, gm.b));
  float lum = dot(c, vec3(0.299, 0.587, 0.114));
  float cap = ditherAmt + shadowDither * (1.0 - smoothstep(0.05, 0.3, lum));
  float spread = min(cap, grad * ditherWidth);
  vec3 cd = c + bayer4(gl_FragCoord.xy) * spread;
  vec3 q;
  if (levels > 0.5) {
    q = floor(cd * (levels - 1.0) + 0.5) / (levels - 1.0);
  } else {
    vec3 lab = oklab(cd);
    float best = 1e9; q = palette[0];
    for (int i = 0; i < 32; i++) {
      if (i >= paletteSize) break;
      vec3 dd = lab - paletteLab[i];
      float e = dd.x * dd.x * 1.6 + dd.y * dd.y + dd.z * dd.z;
      if (e < best) { best = e; q = palette[i]; }
    }
  }
  // outlines: depth + normal discontinuities (one pixel, outer side only)
  if (outline > 0.0) {
    float d0 = linDepth(vUv);
    vec3 n0 = texture2D(tNormal, vUv).rgb * 2.0 - 1.0;
    float edge = 0.0;
    vec2 offs[4];
    offs[0] = vec2(px.x, 0.0); offs[1] = vec2(-px.x, 0.0);
    offs[2] = vec2(0.0, px.y); offs[3] = vec2(0.0, -px.y);
    for (int i = 0; i < 4; i++) {
      float d1 = linDepth(vUv + offs[i]);
      vec3 n1 = texture2D(tNormal, vUv + offs[i]).rgb * 2.0 - 1.0;
      // only the nearer side draws the line, so lines stay 1px thick
      if (d1 - d0 > 0.06 * d0) edge = max(edge, 1.0);
      // creases: the line goes on the side that faces the camera more, so thin side
      // faces at grazing angles don't break it into dashes
      if (dot(n0, n1) < 0.55 && n0.z >= n1.z - 0.02 && d0 <= d1 + 0.03 * d0) edge = max(edge, 0.6);
    }
    q = mix(q, outlineColor, edge * outline);
  }
  gl_FragColor = vec4(q, 1.0);
}`;

// screen coverage, full-res mask -> small target (box filter)
const COV_FRAG = /* glsl */`
precision highp float;
uniform sampler2D tMask;
uniform vec2 srcPx;   // one texel of the destination, in uv
varying vec2 vUv;
void main() {
  float a = 0.0;
  for (int y = 0; y < 3; y++) for (int x = 0; x < 3; x++)
    a += texture2D(tMask, vUv + (vec2(float(x), float(y)) - 1.0) * srcPx * 0.33).a;
  gl_FragColor = vec4(a / 9.0, 0.0, 0.0, 1.0);
}`;
// separable blur, 9 taps
const BLUR_FRAG = /* glsl */`
precision highp float;
uniform sampler2D tSrc;
uniform vec2 dir;     // texel step in uv
varying vec2 vUv;
void main() {
  float w[5]; w[0] = 0.2; w[1] = 0.18; w[2] = 0.13; w[3] = 0.08; w[4] = 0.04;
  float a = texture2D(tSrc, vUv).r * w[0];
  for (int i = 1; i < 5; i++) {
    a += texture2D(tSrc, vUv + dir * float(i)).r * w[i];
    a += texture2D(tSrc, vUv - dir * float(i)).r * w[i];
  }
  gl_FragColor = vec4(a / 0.86, 0.0, 0.0, 1.0);
}`;
// average colour of the desktop canvas (8x5 taps) into a 1x1 target
const AVG_FRAG = /* glsl */`
precision highp float;
uniform sampler2D tScreen;
void main() {
  vec3 s = vec3(0.0);
  for (int y = 0; y < 5; y++) for (int x = 0; x < 8; x++)
    s += texture2D(tScreen, (vec2(float(x), float(y)) + 0.5) / vec2(8.0, 5.0)).rgb;
  gl_FragColor = vec4(s / 40.0, 1.0);
}`;

const COMPOSITE_FRAG = /* glsl */`
precision highp float;
uniform sampler2D tLow;
uniform sampler2D tMask;      // rg = screen uv, a = coverage
uniform sampler2D tMaskLow;
uniform sampler2D tScreen;    // the laptop desktop canvas
uniform vec2 lowRes;
uniform vec2 outRes;
uniform vec2 screenTexRes;
uniform float screenMode;     // 0 = crisp, 1 = pixel (low-res), 2 = lcd (crisp + stronger grid)
uniform float screenBright;
uniform float lcd;            // LCD grid strength (crisp modes)
uniform float vignette;
uniform float blink;          // 0..1 eyelids
uniform float time;
uniform float grain;
varying vec2 vUv;
float hash(vec2 p) { return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }
// faint panel grid: lines every 'cell' canvas texels, only once a cell is >= ~4 device px
float gridAt(vec2 t, vec2 dt, float cell) {
  vec2 f = fract(t / cell);
  vec2 w = dt / cell;                                   // one device px, in cells
  vec2 line = smoothstep(w * 1.5, w * 0.5, f) ;         // ~1 device px line at each cell edge
  float vis = smoothstep(3.0, 5.0, cell / max(dt.x, dt.y));
  return max(line.x, line.y) * vis;
}
void main() {
  // nearest-neighbour upscale of the low-res frame
  vec2 lp = (floor(vUv * lowRes) + 0.5) / lowRes;
  vec3 col = texture2D(tLow, lp).rgb;
  vec4 m = screenMode > 0.5 && screenMode < 1.5 ? texture2D(tMaskLow, lp) : texture2D(tMask, vUv);
  if (m.a > 0.5) {
    vec2 suv = m.rg;
    vec3 s = texture2D(tScreen, suv).rgb;
    if (screenMode > 0.5 && screenMode < 1.5) {
      // pixel screen: desktop sampled at the low-res grid
      s = floor(s * 12.0 + 0.5) / 12.0;
    } else {
      // LCD grid: two octaves blended so it never snaps; fades out when too fine
      vec2 t = suv * screenTexRes;
      vec2 dt = max(fwidth(t), vec2(1e-4));
      float k = max(0.0, log2(4.0 * max(dt.x, dt.y) / 3.0));
      float c0 = 3.0 * exp2(floor(k)), c1 = c0 * 2.0;
      float g = mix(gridAt(t, dt, c0), gridAt(t, dt, c1), fract(k));
      float amt = screenMode > 1.5 ? 0.22 : lcd;
      s *= 1.0 - amt * g;
    }
    // edge falloff so the panel sits in the bezel
    vec2 e = min(suv, 1.0 - suv);
    float edge = smoothstep(0.0, 0.02, min(e.x, e.y * 1.6));
    s = s * screenBright * mix(0.8, 1.0, edge);
    // faint scanline shimmer
    s *= 0.985 + 0.015 * sin(suv.y * screenTexRes.y * 3.14159 + time * 2.0);
    col = s;
  }
  // vignette + eyelids (blink)
  vec2 c = vUv - 0.5;
  col *= 1.0 - vignette * dot(c, c) * 1.6;
  float lid = blink * 0.5;
  float lidEdge = 0.02;
  float top = smoothstep(1.0 - lid - lidEdge, 1.0 - lid, vUv.y);
  float bot = 1.0 - smoothstep(lid, lid + lidEdge, vUv.y);
  col *= 1.0 - max(top, bot);
  // film grain, stepped on the low-res grid so it reads as pixels
  float n = hash(floor(vUv * lowRes) + floor(time * 12.0)) - 0.5;
  col += n * grain;
  gl_FragColor = vec4(col, 1.0);
}`;

const MASK_VERT = /* glsl */`
varying vec2 vUv;
void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`;
const MASK_FRAG = /* glsl */`
varying vec2 vUv;
void main() { gl_FragColor = vec4(vUv, 0.0, 1.0); }`;


export const SCREEN_LAYER = 5;
export const FX_LAYER = 6;

export interface PixelOptions {
  lowWidth: number; lowHeight: number;
  /** A fixed palette (hex colours, ≤ 32), or null with levels > 0 for per-channel posterise. */
  palette: string[] | null; levels: number;
  dither: number; shadowDither: number; ditherWidth: number;
  outline: number; outlineColor: string;
  /** 0 = crisp, 1 = pixel (low-res), 2 = lcd (crisp + stronger grid). */
  screenMode: number; screenBright: number; lcd: number;
  glow: number; vignette: number; grain: number; gain: number;
}

function oklabJS(c: THREE.Color): THREE.Vector3 {
  const f = (v: number) => (v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4));
  const r = f(c.r), g = f(c.g), b = f(c.b);
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  return new THREE.Vector3(0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s, 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s, 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s);
}

type Uniforms = Record<string, THREE.IUniform>;
const defined = <T extends object>(o: T): Partial<T> => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined)) as Partial<T>;

export class PixelPipeline {
  renderer: THREE.WebGLRenderer;
  opts: PixelOptions;
  fsCam: THREE.OrthographicCamera;
  quantMat: THREE.ShaderMaterial; covMat: THREE.ShaderMaterial; blurMat: THREE.ShaderMaterial; avgMat: THREE.ShaderMaterial; compMat: THREE.ShaderMaterial;
  quad: THREE.Mesh; fsScene: THREE.Scene;
  normalMat: THREE.MeshNormalMaterial; blackMat: THREE.ShaderMaterial; maskMat: THREE.ShaderMaterial;
  /** Drawn over the room's meshes (the normals and the screen mask): the stage compiles them ahead for each mesh (stage.ts compileSet). */
  overrides: THREE.Material[];
  rtAvg: THREE.WebGLRenderTarget;
  rtColor!: THREE.WebGLRenderTarget; rtNormal!: THREE.WebGLRenderTarget; rtQuant!: THREE.WebGLRenderTarget; rtMaskLow!: THREE.WebGLRenderTarget;
  rtGlowA!: THREE.WebGLRenderTarget; rtGlowB!: THREE.WebGLRenderTarget; rtMask: THREE.WebGLRenderTarget | null = null;
  glowSize = new THREE.Vector2();

  constructor(renderer: THREE.WebGLRenderer, opts: Partial<PixelOptions> = {}) {
    this.renderer = renderer;
    // drop undefined keys so a caller passing { ditherWidth: undefined } keeps the default
    this.opts = Object.assign({
      lowWidth: 480, lowHeight: 270, palette: null, levels: 0,
      dither: 0.04, shadowDither: 0.0, ditherWidth: 2.5, outline: 1, outlineColor: '#0b0a12',
      screenMode: 0, screenBright: 1.0, lcd: 0.07, glow: 1.6, vignette: 0.5, grain: 0.01, gain: 1.0,
    }, defined(opts));
    this.fsCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
    const geo = new THREE.PlaneGeometry(2, 2);
    const fs = (frag: string, uniforms: Uniforms) => new THREE.ShaderMaterial({ vertexShader: FS_VERT, fragmentShader: frag, uniforms, depthTest: false, depthWrite: false });

    this.quantMat = fs(QUANT_FRAG, {
      tColor: { value: null }, tDepth: { value: null }, tNormal: { value: null },
      tGlow: { value: null }, tGlowColor: { value: null },
      res: { value: new THREE.Vector2() },
      palette: { value: Array.from({ length: 32 }, () => new THREE.Color()) },
      paletteLab: { value: Array.from({ length: 32 }, () => new THREE.Vector3()) },
      paletteSize: { value: 0 }, ditherAmt: { value: 0 }, shadowDither: { value: 0 }, ditherWidth: { value: 2.5 },
      glowAmt: { value: 0 },
      outline: { value: 0 }, outlineColor: { value: new THREE.Color() },
      levels: { value: 0 }, cameraNear: { value: 0.05 }, cameraFar: { value: 20 }, gain: { value: 1 },
    });
    this.covMat = fs(COV_FRAG, { tMask: { value: null }, srcPx: { value: new THREE.Vector2() } });
    this.blurMat = fs(BLUR_FRAG, { tSrc: { value: null }, dir: { value: new THREE.Vector2() } });
    this.avgMat = fs(AVG_FRAG, { tScreen: { value: null } });
    this.compMat = fs(COMPOSITE_FRAG, {
      tLow: { value: null }, tMask: { value: null }, tMaskLow: { value: null }, tScreen: { value: null },
      lowRes: { value: new THREE.Vector2() }, outRes: { value: new THREE.Vector2() },
      screenTexRes: { value: new THREE.Vector2(1024, 640) },
      screenMode: { value: 0 }, screenBright: { value: 1 }, lcd: { value: 0.07 }, vignette: { value: 0.5 },
      blink: { value: 0 }, time: { value: 0 }, grain: { value: 0.02 },
    });
    this.quad = new THREE.Mesh(geo, this.quantMat);
    this.fsScene = new THREE.Scene(); this.fsScene.add(this.quad);

    this.normalMat = new THREE.MeshNormalMaterial();
    // occluders write depth and a transparent zero (alpha 0 = not screen)
    this.blackMat = new THREE.ShaderMaterial({ vertexShader: MASK_VERT, fragmentShader: 'void main() { gl_FragColor = vec4(0.0); }' });
    this.maskMat = new THREE.ShaderMaterial({ vertexShader: MASK_VERT, fragmentShader: MASK_FRAG, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -8 });
    this.overrides = [this.normalMat, this.blackMat, this.maskMat];
    this.rtAvg = new THREE.WebGLRenderTarget(1, 1, { minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter });
    this.applyOptions();
  }

  applyOptions(o: Partial<PixelOptions> = {}): void {
    Object.assign(this.opts, defined(o));
    const op = this.opts;
    const w = op.lowWidth, h = op.lowHeight;
    const mk = (depth: boolean) => {
      const rt = new THREE.WebGLRenderTarget(w, h, {
        minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter,
        type: THREE.HalfFloatType,
      });
      if (depth) { rt.depthTexture = new THREE.DepthTexture(w, h); rt.depthTexture.type = THREE.UnsignedIntType; }
      return rt;
    };
    [this.rtColor, this.rtNormal, this.rtQuant, this.rtMaskLow, this.rtGlowA, this.rtGlowB].forEach(rt => rt && rt.dispose());
    this.rtColor = mk(true);
    this.rtNormal = mk(false);
    this.rtQuant = new THREE.WebGLRenderTarget(w, h, { minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter });
    this.rtMaskLow = new THREE.WebGLRenderTarget(w, h, { minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter, type: THREE.HalfFloatType });
    // glow buffers at half the low resolution (smooth anyway), linear filtered
    const gw = Math.max(16, Math.round(w / 2)), gh = Math.max(16, Math.round(h / 2));
    const glowRT = () => new THREE.WebGLRenderTarget(gw, gh, { minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter, type: THREE.HalfFloatType });
    this.rtGlowA = glowRT(); this.rtGlowB = glowRT();
    this.glowSize = new THREE.Vector2(gw, gh);
    const u = this.quantMat.uniforms;
    u.res!.value.set(w, h);
    const pal = op.palette || [];
    pal.forEach((hex, i) => { if (i < 32) { u.palette!.value[i].setStyle(hex, THREE.NoColorSpace); u.paletteLab!.value[i].copy(oklabJS(u.palette!.value[i])); } });
    u.paletteSize!.value = Math.min(32, pal.length);
    u.levels!.value = op.levels;
    u.ditherAmt!.value = op.dither; u.shadowDither!.value = op.shadowDither; u.ditherWidth!.value = op.ditherWidth;
    u.glowAmt!.value = op.glow;
    u.outline!.value = op.outline; u.outlineColor!.value.set(op.outlineColor);
    u.gain!.value = op.gain;
    const c = this.compMat.uniforms;
    c.lowRes!.value.set(w, h);
    c.screenMode!.value = op.screenMode; c.screenBright!.value = op.screenBright; c.lcd!.value = op.lcd;
    c.vignette!.value = op.vignette; c.grain!.value = op.grain;
  }

  setSize(width: number, height: number): void {
    // mask target at the drawing-buffer size (sharp screen edges)
    const pr = this.renderer.getPixelRatio();
    const W = Math.round(width * pr), H = Math.round(height * pr);
    if (this.rtMask) this.rtMask.dispose();
    this.rtMask = new THREE.WebGLRenderTarget(W, H, { type: THREE.HalfFloatType });
    this.compMat.uniforms.outRes!.value.set(W, H);
  }

  dispose(): void {
    for (const rt of [this.rtColor, this.rtNormal, this.rtQuant, this.rtMaskLow, this.rtGlowA, this.rtGlowB, this.rtMask, this.rtAvg]) rt?.dispose();
    for (const m of [this.quantMat, this.covMat, this.blurMat, this.avgMat, this.compMat, this.normalMat, this.blackMat, this.maskMat]) m.dispose();
  }

  pass(mat: THREE.Material, target: THREE.WebGLRenderTarget | null): void {
    this.quad.material = mat;
    this.renderer.setRenderTarget(target); this.renderer.render(this.fsScene, this.fsCam);
  }

  render(scene: THREE.Scene, camera: THREE.Camera, screenTexture: THREE.Texture | null, t: number, blink = 0): void {
    const r = this.renderer;
    const bg = scene.background;
    const layers = camera.layers.mask;
    const rtMask = this.rtMask!;
    // 1. colour + depth (with the FX layer: smoke)
    camera.layers.enable(FX_LAYER);
    r.setRenderTarget(this.rtColor); r.clear(); r.render(scene, camera);
    camera.layers.disable(FX_LAYER);
    // 2. normals (for outlines)
    if (this.opts.outline > 0) {
      scene.overrideMaterial = this.normalMat; scene.background = null;
      r.setRenderTarget(this.rtNormal); r.setClearColor(0x8080ff, 1); r.clear(); r.render(scene, camera);
      scene.overrideMaterial = null; scene.background = bg; r.setClearColor(0x000000, 1);
    }
    // 3. screen mask: everything black (for occlusion), then the screen's uvs
    this.renderMask(scene, camera, rtMask);
    if (this.opts.screenMode === 1) this.renderMask(scene, camera, this.rtMaskLow);
    camera.layers.mask = layers;
    // 3b. glow: coverage -> blur, and the desktop's average colour
    const glowOn = this.opts.glow > 0 && !!screenTexture;
    if (glowOn) {
      this.covMat.uniforms.tMask!.value = rtMask.texture;
      this.covMat.uniforms.srcPx!.value.set(1 / this.glowSize.x, 1 / this.glowSize.y);
      this.pass(this.covMat, this.rtGlowA);
      const bu = this.blurMat.uniforms;
      bu.tSrc!.value = this.rtGlowA.texture; bu.dir!.value.set(1.6 / this.glowSize.x, 0); this.pass(this.blurMat, this.rtGlowB);
      bu.tSrc!.value = this.rtGlowB.texture; bu.dir!.value.set(0, 1.6 / this.glowSize.y); this.pass(this.blurMat, this.rtGlowA);
      this.avgMat.uniforms.tScreen!.value = screenTexture; this.pass(this.avgMat, this.rtAvg);
    }
    // 4. quantise at low res
    const qu = this.quantMat.uniforms;
    qu.tColor!.value = this.rtColor.texture; qu.tDepth!.value = this.rtColor.depthTexture;
    qu.tNormal!.value = this.rtNormal.texture;
    qu.tGlow!.value = this.rtGlowA.texture; qu.tGlowColor!.value = this.rtAvg.texture;
    qu.glowAmt!.value = glowOn ? this.opts.glow : 0;
    const pc = camera as THREE.PerspectiveCamera;
    qu.cameraNear!.value = pc.near; qu.cameraFar!.value = pc.far;
    this.pass(this.quantMat, this.rtQuant);
    // 5. composite to the canvas
    const cu = this.compMat.uniforms;
    cu.tLow!.value = this.rtQuant.texture; cu.tMask!.value = rtMask.texture;
    cu.tMaskLow!.value = this.rtMaskLow.texture; cu.tScreen!.value = screenTexture;
    const img = screenTexture?.image as { width: number; height: number } | undefined;
    if (img) cu.screenTexRes!.value.set(img.width, img.height);
    cu.time!.value = t; cu.blink!.value = blink;
    this.pass(this.compMat, null);
  }

  renderMask(scene: THREE.Scene, camera: THREE.Camera, rt: THREE.WebGLRenderTarget): void {
    const r = this.renderer;
    const bg = scene.background;
    scene.background = null;
    r.setRenderTarget(rt); r.setClearColor(0x000000, 0); r.clear();
    scene.overrideMaterial = this.blackMat;
    const mask = camera.layers.mask;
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

// The night shift's palette, hand-picked for a dingy night room: deep blue-violet shadows rising into
// cool screen-lit greys, warm nicotine walls, lamp ambers, screen cyans and one neon pink.
export const NIGHT_PALETTE: string[] = [
  '#07060b', '#110f1c', '#1b1829', '#27233a', '#36314d', '#4a4463', '#646489', '#8f93b8', // night → screen-lit greys
  '#2a2522', '#3d3530', '#564b42', '#75675a', '#9a8a78', '#c4b4a0', '#ece0c8',            // nicotine walls
  '#5c3417', '#8f531f', '#c47f2c', '#eab350', '#ffe39a',                                  // lamp amber
  '#3a1f18', '#6b3526',                                                                   // wood
  '#1f4f5c', '#2f7f8a', '#63b8c0', '#b9eef0',                                             // screen glow
  '#4a1a33', '#9c2f5c', '#ff5f8f',                                                        // neon
  '#55702e', '#a8302a', '#ffffff',
];

/** The night shift's look, as the pixel pipeline's options (pixelSize in css px): the 32-colour night palette,
 *  outlines, a crisp screen. Dither lives only in smooth light falloffs: spread = min(dither, gradient × ditherWidth px). */
export const NIGHT_LOOK = { pixelSize: 3, outline: 1, screenMode: 0, dither: 0.04, shadowDither: 0.0, ditherWidth: 2.5, glow: 1.6, lcd: 0.07, grain: 0.01, gain: 1.0 } as const;
