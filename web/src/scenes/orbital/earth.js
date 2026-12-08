// Earth through the porthole: a low-poly globe (flat per-facet land and sea), a soft
// day/night terminator driven by the session clock, city lights on the night side,
// a faceted cloud shell, and an atmosphere halo that rings the planet when the sun
// is behind it. Plus a field of stars. All procedural, no textures.
import * as THREE from 'three';

const NOISE = /* glsl */`
float h3(vec3 p) { p = fract(p * 0.3183099 + 0.1); p *= 17.0; return fract(p.x * p.y * p.z * (p.x + p.y + p.z)); }
float vnoise(vec3 x) {
  vec3 i = floor(x), f = fract(x); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(mix(h3(i), h3(i + vec3(1,0,0)), f.x), mix(h3(i + vec3(0,1,0)), h3(i + vec3(1,1,0)), f.x), f.y),
             mix(mix(h3(i + vec3(0,0,1)), h3(i + vec3(1,0,1)), f.x), mix(h3(i + vec3(0,1,1)), h3(i + vec3(1,1,1)), f.x), f.y), f.z);
}
float fbm(vec3 p) { float s = 0.0, a = 0.5; for (int i = 0; i < 4; i++) { s += a * vnoise(p); p = p * 2.03 + 3.1; a *= 0.5; } return s; }
`;

const SURF_VERT = /* glsl */`
attribute vec3 aCenter;
uniform vec3 seed;
varying vec3 vBase;      // per-facet albedo
varying float vLand;
varying float vCity;
varying vec3 vNf;        // flat normal, world
varying vec3 vNs;        // smooth normal, world
varying vec3 vObj;
varying vec3 vWorld;
${NOISE}
void main() {
  vec3 c = normalize(aCenter);
  float n = fbm(c * 1.7 + seed);
  float land = step(0.53, n);
  float lat = abs(c.y);
  float m = fbm(c * 3.1 + seed.zxy);
  vec3 sea = mix(vec3(0.03, 0.12, 0.32), vec3(0.06, 0.26, 0.52), smoothstep(0.35, 0.52, n));
  vec3 green = mix(vec3(0.13, 0.33, 0.12), vec3(0.32, 0.42, 0.16), m);
  vec3 desert = vec3(0.62, 0.5, 0.3);
  vec3 ground = mix(green, desert, smoothstep(0.5, 0.62, m) * (1.0 - smoothstep(0.55, 0.75, lat)));
  vec3 col = mix(sea, ground, land);
  float ice = step(0.8 + 0.08 * (m - 0.5), lat);
  col = mix(col, vec3(0.85, 0.9, 0.95), ice);
  vBase = col; vLand = land * (1.0 - ice);
  vCity = vLand * step(lat, 0.72);
  vNf = normalize(mat3(modelMatrix) * c);
  vNs = normalize(mat3(modelMatrix) * normalize(position));
  vObj = normalize(position);
  vec4 w = modelMatrix * vec4(position, 1.0);
  vWorld = w.xyz;
  gl_Position = projectionMatrix * viewMatrix * w;
}`;

const SURF_FRAG = /* glsl */`
precision highp float;
uniform vec3 sunDir;
uniform vec3 atmoCol;
uniform float cityAmt;
uniform float flare;
varying vec3 vBase;
varying float vLand;
varying float vCity;
varying vec3 vNf;
varying vec3 vNs;
varying vec3 vObj;
varying vec3 vWorld;
float hh(vec3 p) { return fract(sin(dot(p, vec3(127.1, 311.7, 74.7))) * 43758.5453); }
void main() {
  vec3 V = normalize(cameraPosition - vWorld);
  float ds = dot(vNs, sunDir), df = dot(vNf, sunDir);
  float day = smoothstep(-0.1, 0.18, ds);
  float diff = mix(max(df, 0.0), day, 0.35);
  vec3 col = vBase * (0.02 + 1.25 * diff);
  // dusk band at the terminator
  col += vec3(0.9, 0.38, 0.15) * exp(-pow(ds / 0.12, 2.0)) * 0.22 * (0.4 + vLand);
  // sun glint on the sea
  vec3 R = reflect(-sunDir, vNs);
  col += vec3(1.4, 1.25, 1.0) * pow(max(dot(R, V), 0.0), 40.0) * (1.0 - vLand) * day * 1.6;
  // city lights: one jittered dot per cell, night side only
  vec3 g = vObj * 34.0; vec3 cell = floor(g);
  vec3 jp = cell + 0.5 + (vec3(hh(cell), hh(cell + 7.1), hh(cell + 3.3)) - 0.5) * 0.6;
  float dd = length(g - jp);
  float on = step(0.55, hh(cell + 11.0));
  float city = on * smoothstep(0.32, 0.0, dd) * vCity * (1.0 - smoothstep(-0.25, 0.05, ds));
  col += vec3(2.6, 1.5, 0.55) * city * cityAmt;
  // atmosphere haze over the limb
  float rim = pow(1.0 - max(dot(vNs, V), 0.0), 2.5);
  col += atmoCol * rim * (0.1 + 0.9 * smoothstep(-0.3, 0.6, ds));
  gl_FragColor = vec4(col, 1.0);
}`;

const CLOUD_VERT = /* glsl */`
attribute vec3 aCenter;
uniform vec3 seed;
varying float vCloud;
varying vec3 vNf;
varying vec3 vNs;
varying vec3 vWorld;
${NOISE}
void main() {
  vec3 c = normalize(aCenter);
  vWorld = (modelMatrix * vec4(position, 1.0)).xyz;
  vCloud = fbm(vec3(c.x * 2.2, c.y * 5.0, c.z * 2.2) + seed) + 0.1 * (1.0 - abs(c.y));
  vNf = normalize(mat3(modelMatrix) * c);
  vNs = normalize(mat3(modelMatrix) * normalize(position));
  gl_Position = projectionMatrix * viewMatrix * modelMatrix * vec4(position, 1.0);
}`;
const CLOUD_FRAG = /* glsl */`
precision highp float;
uniform vec3 sunDir;
uniform float cover;
uniform vec3 atmoCol;
varying float vCloud;
varying vec3 vNf;
varying vec3 vNs;
varying vec3 vWorld;
void main() {
  if (vCloud < cover) discard;
  vec3 V = normalize(cameraPosition - vWorld);
  float day = smoothstep(-0.08, 0.2, dot(vNs, sunDir));
  float diff = mix(max(dot(vNf, sunDir), 0.0), day, 0.4);
  vec3 col = vec3(0.92, 0.95, 1.0) * (0.004 + 1.15 * diff);
  col += vec3(0.9, 0.4, 0.2) * exp(-pow(dot(vNs, sunDir) / 0.1, 2.0)) * 0.2;
  float rim = pow(1.0 - max(dot(vNs, V), 0.0), 2.5);
  col += atmoCol * rim * (0.1 + 0.9 * smoothstep(-0.3, 0.6, dot(vNs, sunDir)));
  gl_FragColor = vec4(col, 1.0);
}`;

const ATMO_VERT = /* glsl */`
varying vec3 vN;
varying vec3 vWorld;
void main() {
  vN = normalize(mat3(modelMatrix) * normal);
  vec4 w = modelMatrix * vec4(position, 1.0); vWorld = w.xyz;
  gl_Position = projectionMatrix * viewMatrix * w;
}`;
const ATMO_FRAG = /* glsl */`
precision highp float;
uniform vec3 sunDir;
uniform vec3 atmoCol;
uniform vec3 duskCol;
uniform float shell;      // outer radius / earth radius
uniform float flare;
varying vec3 vN;
varying vec3 vWorld;
void main() {
  vec3 V = normalize(cameraPosition - vWorld);
  // back faces of a larger shell: 0 at the shell's silhouette, 1 at the earth's limb
  float x = clamp(-dot(vN, V), 0.0, 1.0);
  float limb = sqrt(max(0.0, 1.0 - 1.0 / (shell * shell)));
  float k = clamp(x / max(limb, 1e-3), 0.0, 1.0);
  float glow = pow(k, 3.0);
  float s = dot(-vN, sunDir);
  float lit = smoothstep(-0.35, 0.5, s);
  float behind = pow(max(dot(-V, sunDir), 0.0), 4.0);
  vec3 col = mix(duskCol, atmoCol, smoothstep(-0.1, 0.5, s));
  float a = glow * (0.12 + 0.9 * lit + 0.9 * behind) + flare * glow * 2.0;
  gl_FragColor = vec4(col * a, 1.0);
}`;

function facetGeometry(detail) {
  const g = new THREE.IcosahedronGeometry(1, detail); // non-indexed
  const p = g.attributes.position, n = p.count;
  const c = new Float32Array(n * 3);
  for (let i = 0; i < n; i += 3) {
    const x = (p.getX(i) + p.getX(i + 1) + p.getX(i + 2)) / 3, y = (p.getY(i) + p.getY(i + 1) + p.getY(i + 2)) / 3, z = (p.getZ(i) + p.getZ(i + 1) + p.getZ(i + 2)) / 3;
    for (let k = 0; k < 3; k++) c.set([x, y, z], (i + k) * 3);
  }
  g.setAttribute('aCenter', new THREE.BufferAttribute(c, 3));
  return g;
}

export class Earth {
  constructor(parent, { position, radius = 2.4, toward = new THREE.Vector3(0, 0, 1) }) {
    this.group = new THREE.Group(); this.group.position.copy(position); parent.add(this.group);
    this.radius = radius; this.toward = toward.clone().normalize();
    this.sunDir = new THREE.Vector3(0, 0, 1);
    const shared = { sunDir: { value: this.sunDir }, atmoCol: { value: new THREE.Color(0.35, 0.62, 1.25) }, flare: { value: 0 } };
    this.surface = new THREE.Mesh(facetGeometry(3), new THREE.ShaderMaterial({
      vertexShader: SURF_VERT, fragmentShader: SURF_FRAG,
      uniforms: { ...shared, seed: { value: new THREE.Vector3(4.2, 1.3, 7.7) }, cityAmt: { value: 1 } },
    }));
    this.surface.scale.setScalar(radius);
    // axial tilt on a parent, so the spin turns about the tilted axis
    this.tilt = new THREE.Group(); this.tilt.rotation.z = 0.41; this.tilt.rotation.x = 0.18; this.group.add(this.tilt);
    this.tilt.add(this.surface);
    this.clouds = new THREE.Mesh(facetGeometry(3), new THREE.ShaderMaterial({
      vertexShader: CLOUD_VERT, fragmentShader: CLOUD_FRAG,
      uniforms: { sunDir: shared.sunDir, atmoCol: shared.atmoCol, seed: { value: new THREE.Vector3(9.1, 2.2, 5.3) }, cover: { value: 0.58 } },
    }));
    this.clouds.scale.setScalar(radius * 1.018);
    this.tilt.add(this.clouds);
    const shell = 1.045;
    this.atmo = new THREE.Mesh(new THREE.SphereGeometry(1, 48, 32), new THREE.ShaderMaterial({
      vertexShader: ATMO_VERT, fragmentShader: ATMO_FRAG, side: THREE.BackSide, transparent: true,
      blending: THREE.AdditiveBlending, depthWrite: false,
      uniforms: { ...shared, duskCol: { value: new THREE.Color(0.7, 0.32, 0.2) }, shell: { value: shell } },
    }));
    this.atmo.scale.setScalar(radius * shell);
    this.group.add(this.atmo);
    this.uniforms = shared;
    this.lit = 0.5;
  }
  // sun direction from the local time on the session clock: noon = sun behind the
  // viewer (the face you see is in daylight), midnight = sun behind the planet.
  setClock(date) {
    const h = date.getHours() + date.getMinutes() / 60 + date.getSeconds() / 3600;
    const th = (h - 12) / 24 * Math.PI * 2;
    const start = new Date(date.getFullYear(), 0, 0);
    const doy = (date - start) / 864e5;
    const decl = THREE.MathUtils.degToRad(-23.44 * Math.cos(2 * Math.PI / 365 * (doy + 10)));
    // basis around the viewing direction (toward = from earth to the viewer)
    const f = this.toward, up = new THREE.Vector3(0, 1, 0);
    const right = new THREE.Vector3().crossVectors(up, f).normalize();
    const u2 = new THREE.Vector3().crossVectors(f, right);
    this.sunDir.copy(f).multiplyScalar(Math.cos(th) * Math.cos(decl))
      .addScaledVector(right, -Math.sin(th) * Math.cos(decl))
      .addScaledVector(u2, Math.sin(decl)).normalize();
    this.lit = (1 + this.sunDir.dot(f)) / 2;
  }
  update(t) {
    this.surface.rotation.y = t * 0.03;
    this.clouds.rotation.y = t * 0.042 + 1.3;
  }
}

// stars: a cone of points behind the porthole
export function starField(parent, { center, toward, count = 420, radius = 32, spread = 0.75, seed = 3 }) {
  let a = seed;
  const rnd = () => { a |= 0; a = a + 0x6D2B79F5 | 0; let t = Math.imul(a ^ a >>> 15, 1 | a); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; };
  const pos = new Float32Array(count * 3), col = new Float32Array(count * 3), size = new Float32Array(count);
  const f = toward.clone().normalize().negate();
  const right = new THREE.Vector3().crossVectors(new THREE.Vector3(0, 1, 0), f).normalize();
  const up = new THREE.Vector3().crossVectors(f, right);
  for (let i = 0; i < count; i++) {
    const r = Math.sqrt(rnd()) * spread, th = rnd() * Math.PI * 2;
    const d = f.clone().addScaledVector(right, Math.cos(th) * r).addScaledVector(up, Math.sin(th) * r).normalize();
    pos.set([center.x + d.x * radius, center.y + d.y * radius, center.z + d.z * radius], i * 3);
    const b = Math.pow(rnd(), 6) * 3.2 + 0.25, warm = rnd();
    col.set([b * (0.85 + warm * 0.25), b * 0.92, b * (1.15 - warm * 0.3)], i * 3);
    size[i] = 1.0 + Math.pow(rnd(), 4) * 2.2;
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.setAttribute('color', new THREE.BufferAttribute(col, 3));
  g.setAttribute('size', new THREE.BufferAttribute(size, 1));
  const m = new THREE.ShaderMaterial({
    uniforms: { scale: { value: 1 } },
    vertexShader: /* glsl */`attribute vec3 color; attribute float size; uniform float scale; varying vec3 vC;
      void main() { vC = color; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); gl_PointSize = size * scale; }`,
    fragmentShader: /* glsl */`precision highp float; varying vec3 vC;
      void main() { vec2 d = gl_PointCoord - 0.5; float a = smoothstep(0.5, 0.1, length(d)); gl_FragColor = vec4(vC * a, 1.0); }`,
    transparent: true, blending: THREE.AdditiveBlending, depthWrite: false,
  });
  const pts = new THREE.Points(g, m); pts.frustumCulled = false;
  parent.add(pts);
  return pts;
}
