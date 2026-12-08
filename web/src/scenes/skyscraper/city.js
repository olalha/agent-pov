// The view from the 54th floor: its own scene at real scale (metres; our floor is y = 0, the
// street is ALT below). Everything is procedural and cheap per pixel: a sky dome, the street grid
// as one big plane (a carpet of lights at night, roofs and haze by day), ~420 instanced towers
// with a window-grid shader, three thin cloud sheets drifting below the floor, aircraft beacons,
// a plane, and a helicopter that passes now and then.
// Detail fades with distance by the metres each pixel covers (fwidth), so nothing shimmers.
import * as THREE from 'three';

export const ALT = 205;      // floor 54 × 3.8 m

function mulberry(a) { return () => { a |= 0; a = a + 0x6D2B79F5 | 0; let t = Math.imul(a ^ a >>> 15, 1 | a); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; }; }

// shared by every outside material: the time of day lives here
export function cityUniforms() {
  return {
    uTime: { value: 0 },
    uNight: { value: 1 },            // 0 day … 1 night: how much the city's own lights show
    uSunDir: { value: new THREE.Vector3(0.3, 0.4, -0.8).normalize() },
    uSunCol: { value: new THREE.Color(1, 1, 1) },
    uSunVis: { value: 0 },
    uMoonDir: { value: new THREE.Vector3(-0.5, 0.45, -0.75).normalize() },
    uMoonVis: { value: 1 },
    uSkyZen: { value: new THREE.Color() },
    uSkyHor: { value: new THREE.Color() },
    uSkyGlow: { value: new THREE.Color() },
    uGlowK: { value: 9 },
    uAmb: { value: new THREE.Color() },       // sky light on the city by day
    uFogCol: { value: new THREE.Color() },
    uFogDen: { value: 0.00012 },
    uFogLow: { value: new THREE.Color() },    // haze colour near the ground (light pollution / smog)
    uCloud: { value: 0.4 },                   // coverage 0..1
    uCloudTop: { value: new THREE.Color() },
    uCloudShade: { value: new THREE.Color() },
    uCloudGlow: { value: new THREE.Color() }, // the city lighting the cloud from below
    uSteady: { value: 1 },
    uLitK: { value: 1 },                      // office lights (fewer late at night)
    uSkyCloud: { value: 0.4 },                // high cloud in the sky
    uSkyCloudCol: { value: new THREE.Color() },
  };
}

const NOISE = /* glsl */`
float hash21(vec2 p) { p = fract(p * vec2(233.34, 851.73)); p += dot(p, p + 23.45); return fract(p.x * p.y); }
float hash31(vec3 p) { return hash21(p.xy + p.z * 17.17); }
float vnoise(vec2 p) {
  vec2 i = floor(p), f = fract(p); vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash21(i), hash21(i + vec2(1, 0)), u.x), mix(hash21(i + vec2(0, 1)), hash21(i + vec2(1, 1)), u.x), u.y);
}
float fbm(vec2 p) { float s = 0.0, a = 0.5; for (int i = 0; i < 4; i++) { s += a * vnoise(p); p = p * 2.03 + 17.1; a *= 0.5; } return s; }
float cloudField(vec2 xz, float layer, float t) {
  vec2 p = xz * 0.0022 + vec2(t * 0.0058, t * 0.0018) + layer * 3.7;
  return fbm(p) * 0.68 + fbm(p * 3.3 + 7.0) * 0.32;
}
`;

const FOG = /* glsl */`
uniform vec3 uFogCol; uniform float uFogDen; uniform vec3 uFogLow; uniform vec3 uSkyGlow;
vec3 applyFog(vec3 col, vec3 wp) {
  vec3 d = wp - cameraPosition; float dist = length(d);
  float f = 1.0 - exp(-dist * uFogDen);
  // haze is denser near the ground: the lower the point, the more of the low colour
  float low = clamp(-wp.y / ${ALT.toFixed(1)}, 0.0, 1.0);
  vec3 fc = mix(uFogCol, uFogLow, low * 0.8);
  return mix(col, fc, clamp(f * (0.75 + 0.5 * low), 0.0, 1.0));
}
`;

// ---------------------------------------------------------------- sky
const SKY_VERT = /* glsl */`
varying vec3 vDir;
void main() { vec4 w = modelMatrix * vec4(position, 1.0); vDir = w.xyz - cameraPosition; gl_Position = projectionMatrix * viewMatrix * w; }`;
const SKY_FRAG = /* glsl */`
precision highp float;
uniform vec3 uSkyZen, uSkyHor, uSkyGlow, uSunCol, uSunDir, uMoonDir;
uniform float uSunVis, uMoonVis, uGlowK, uNight, uTime, uSteady, uSkyCloud;
uniform vec3 uSkyCloudCol;
varying vec3 vDir;
${NOISE}
void main() {
  vec3 d = normalize(vDir);
  float h = d.y;
  vec3 col = mix(uSkyHor, uSkyZen, pow(clamp(h, 0.0, 1.0), 0.5));
  col += uSkyGlow * exp(-max(h, 0.0) * uGlowK);
  // the sun (a hot disc, a halo, a broad warm wash on its side of the sky)
  float sd = max(dot(d, uSunDir), 0.0);
  col += uSunCol * uSunVis * (smoothstep(0.9997, 0.99985, sd) * 60.0 + pow(sd, 64.0) * 1.2 + pow(sd, 6.0) * 0.18);
  // the moon: a pale disc with a faint halo
  float md = max(dot(d, uMoonDir), 0.0);
  col += vec3(0.85, 0.9, 1.0) * uMoonVis * (smoothstep(0.99975, 0.99988, md) * 1.1 + pow(md, 300.0) * 0.05);
  // stars: only high up (the city washes out the rest)
  if (uNight > 0.5 && h > 0.08) {
    vec2 sp = vec2(atan(d.z, d.x) * 180.0, asin(h) * 180.0);
    vec2 cell = floor(sp); float r = hash21(cell);
    if (r > 0.985) {
      vec2 f = fract(sp) - 0.5 - (vec2(hash21(cell + 3.1), hash21(cell + 7.7)) - 0.5) * 0.6;
      float s = smoothstep(0.16, 0.0, length(f)) * (r - 0.985) * 40.0 * smoothstep(0.08, 0.4, h);
      col += vec3(0.8, 0.86, 1.0) * s * (uNight - 0.5) * 2.0;
    }
  }
  // a high deck of cloud: streaks that catch the city's glow at night, the sun by day
  if (h > 0.0) {
    vec2 cp = d.xz / (h + 0.06) * 0.55 + vec2(uTime * 0.0011, uTime * 0.0004);
    float n = fbm(cp * vec2(1.0, 2.6)) * 0.7 + fbm(cp * 3.3 + 4.0) * 0.3;
    float cv = smoothstep(0.78 - uSkyCloud * 0.45, 1.05 - uSkyCloud * 0.3, n) * smoothstep(0.0, 0.12, h) * (1.0 - smoothstep(0.55, 0.95, h));
    vec3 cc = uSkyCloudCol * (0.55 + 0.6 * exp(-h * 5.0)) + uSunCol * uSunVis * pow(sd, 4.0) * 0.6;
    col = mix(col, cc, cv);
  }
  gl_FragColor = vec4(col, 1.0);
}`;

// ---------------------------------------------------------------- ground: the street grid
const GROUND_VERT = /* glsl */`
varying vec3 vW;
void main() { vec4 w = modelMatrix * vec4(position, 1.0); vW = w.xyz; gl_Position = projectionMatrix * viewMatrix * w; }`;
const GROUND_FRAG = /* glsl */`
precision highp float;
uniform float uTime, uNight, uSteady, uLitK, uCloud;
uniform vec3 uSunDir, uSunCol, uAmb;
uniform float uSunVis;
varying vec3 vW;
${NOISE}
${FOG}
vec2 rot(vec2 p, float a) { float c = cos(a), s = sin(a); return vec2(c * p.x - s * p.y, s * p.x + c * p.y); }
// coverage of lines every period metres, half width hw, antialiased by the pixel footprint
// a point light of radius r: never smaller than ~a pixel, dimmer as it's spread (same total light)
float splat(vec2 d, float r, float fw) {
  float re = max(r, fw * 0.9);
  return (r * r) / (re * re) * (1.0 - smoothstep(re * 0.35, re, length(d)));
}
float lines(float x, float period, float hw, float fw) {
  float d = abs(fract(x / period + 0.5) - 0.5) * period;
  return 1.0 - smoothstep(hw - fw, hw + fw, d);
}
void main() {
  vec2 p = vW.xz;
  vec2 q = rot(p, 0.36);
  float fw = max(max(fwidth(q.x), fwidth(q.y)), 0.01);   // metres per pixel
  float near = 1.0 - smoothstep(3.0, 16.0, fw);          // street-level detail
  float mid = 1.0 - smoothstep(16.0, 90.0, fw);          // block-level detail
  // the river: a lazy curve across the city, dark water
  float rv = q.y * 0.9 + sin(q.x * 0.00055) * 420.0 + sin(q.x * 0.0017 + 1.3) * 90.0 + 1650.0;
  float river = 1.0 - smoothstep(110.0 - fw, 130.0 + fw, abs(rv));
  float bank = 1.0 - smoothstep(130.0, 160.0 + fw, abs(rv));
  // avenues every 210 m, streets every 70 m, a diagonal boulevard
  float av = lines(q.x, 210.0, 12.0, fw), st = lines(q.y, 70.0, 6.0, fw);
  float diag = lines(q.x * 0.707 + q.y * 0.707, 1900.0, 14.0, fw);
  float road = max(max(av, st), diag);
  float roadAvg = 0.31;
  road = mix(roadAvg, road, mid);
  vec2 bid = floor(vec2(q.x / 210.0, q.y / 70.0));
  float bh = hash21(bid);
  float park = step(0.94, bh);
  // ---- day: roofs, parks, roads in haze-grey
  vec2 cell = floor(q / 14.0);
  float ch = hash21(cell + bid * 3.1);
  vec3 roof = mix(vec3(0.27, 0.27, 0.27), vec3(0.42, 0.40, 0.37), bh);
  roof *= mix(1.0, 0.72 + 0.56 * ch, near * 0.8 + mid * 0.2);
  roof = mix(roof, vec3(0.19, 0.24, 0.18) * (0.8 + 0.4 * ch), park);
  vec3 day = mix(roof, vec3(0.16, 0.165, 0.17), road * (1.0 - park));
  vec3 water = vec3(0.07, 0.09, 0.11) + uAmb * 0.25;
  day = mix(day, water, river);
  day = mix(day, vec3(0.3, 0.31, 0.3), (bank - river) * 0.6);
  float sunK = max(uSunDir.y, 0.0);
  // the clouds' shadows: the middle sheet's field, offset along the sun
  float shd = 1.0;
  if (uSunVis > 0.5 && uCloud > 0.2) {
    vec2 sp = vW.xz + uSunDir.xz / max(uSunDir.y, 0.15) * (${ALT.toFixed(1)} - 84.0);
    shd = 1.0 - 0.75 * smoothstep(mix(0.75, 0.3, uCloud), mix(0.75, 0.3, uCloud) + 0.12, cloudField(sp, 1.0, uTime));
  }
  vec3 lit = day * (uAmb + uSunCol * sunK * uSunVis * 0.9 * shd);
  // ---- night: point lights as energy-conserving splats: each lamp keeps its total light as it
  // shrinks below a pixel, so the city glitters up close and becomes a glow far away, no shimmer
  vec3 sodium = vec3(1.0, 0.52, 0.18), led = vec3(0.78, 0.86, 1.0);
  vec3 night = vec3(0.0);
  // lit asphalt: the faint glow of the street surface itself
  night += sodium * road * 0.035 * (1.0 - park);
  // street lamps, both kerbs, every 32 m along the streets and 28 m along the avenues
  float ly = (fract(q.y / 70.0 + 0.5) - 0.5) * 70.0, lx = (fract(q.x / 210.0 + 0.5) - 0.5) * 210.0;
  vec2 dS = vec2((fract(q.x / 32.0 + 0.5) - 0.5) * 32.0, abs(abs(ly) - 5.0));
  // avenue lamps: staggered kerb to kerb, every 36 m; each avenue its own brightness
  float stag = step(0.0, lx) * 0.5;
  vec2 dA = vec2(abs(abs(lx) - 10.5), (fract(q.y / 36.0 + 0.5 + stag) - 0.5) * 36.0);
  float avK = 0.45 + 0.55 * hash21(vec2(floor(q.x / 210.0 + 0.5), 7.0));
  float lampS = splat(dS, 1.3, fw), lampA = splat(dA, 1.5, fw);
  float lampFar = 0.035;
  float farK = smoothstep(5.0, 12.0, fw);
  night += sodium * mix(lampS * 5.5, lampFar * 0.55, farK) * (1.0 - river) * (1.0 - park * 0.7);
  night += led * mix(lampA * 3.2, lampFar * 0.25, farK) * avK * (1.0 - river);
  // traffic on the avenues: headlights one way, tail lights the other
  float side = step(0.0, lx);
  vec2 dW = vec2(abs(lx + 4.0), (fract((q.y + uTime * 11.0) / 23.0 + hash21(vec2(bid.x, 1.0))) - 0.5) * 23.0);
  vec2 dR = vec2(abs(lx - 4.0), (fract((q.y - uTime * 10.0) / 19.0 + hash21(vec2(bid.x, 2.0))) - 0.5) * 19.0);
  float carK = 1.0 - smoothstep(3.0, 9.0, fw);
  night += vec3(1.0, 0.95, 0.85) * splat(dW, 0.9, fw) * 10.0 * carK + vec3(1.0, 0.1, 0.06) * splat(dR, 0.8, fw) * 7.0 * carK;
  night += vec3(1.0, 0.75, 0.55) * 0.02 * (1.0 - carK) * av;
  // windows of the low buildings in each block: a sparse scatter of warm and cool points
  vec2 wc = floor(q / 7.0);
  float wh = hash21(wc + 91.0);
  vec2 wd = (fract(q / 7.0) - 0.5) * 7.0 - (vec2(hash21(wc + 1.7), hash21(wc + 9.3)) - 0.5) * 3.0;
  float wOn = step(1.0 - 0.16 * uLitK, wh) * (1.0 - road) * (1.0 - park) * (1.0 - river);
  vec3 wcol = mix(vec3(1.0, 0.7, 0.4), vec3(0.7, 0.82, 1.0), step(0.75, hash21(wc + 4.0)));
  night += wcol * mix(wOn * splat(wd, 0.9, fw) * 4.0, 0.02 * uLitK, farK);
  // a floodlit plaza or a sports pitch now and then
  vec2 pc = (vec2(fract(q.x / 210.0), fract(q.y / 70.0)) - 0.5) * vec2(210.0, 70.0);
  float plaza = step(0.985, hash21(bid + 31.0)) * splat(pc * vec2(0.6, 1.0), 14.0, fw);
  night += vec3(0.8, 0.92, 0.85) * plaza * 0.5;
  // the river mirrors the bank lights
  night = mix(night, sodium * 0.05 * (0.5 + 0.5 * vnoise(q * vec2(0.01, 0.3) + uTime * 0.1)), river);
  // far away the grid merges into one warm glow: brighter where it's denser (downtown is ahead)
  float density = 0.55 + 0.9 * fbm(q * 0.00035);
  night *= density;
  vec3 col = lit + night * uNight;
  col = applyFog(col, vW);
  gl_FragColor = vec4(col, 1.0);
}`;

// ---------------------------------------------------------------- towers
const TOWER_VERT = /* glsl */`
attribute vec4 aInfo;     // seed, style, lit fraction, crown light
varying vec3 vW; varying vec3 vL; varying vec3 vN; varying vec3 vWN; varying vec4 vInfo; varying vec3 vSize;
void main() {
  vec4 lp = vec4(position, 1.0);
  vWN = normalize(mat3(modelMatrix) * mat3(instanceMatrix) * normal);
  vec3 sx = vec3(instanceMatrix[0].xyz), sy = vec3(instanceMatrix[1].xyz), sz = vec3(instanceMatrix[2].xyz);
  vSize = vec3(length(sx), length(sy), length(sz));
  vL = position * vSize;                        // metres in the tower's frame (y from its base)
  vN = normal;
  vec4 w = modelMatrix * instanceMatrix * lp;
  vW = w.xyz; vInfo = aInfo;
  gl_Position = projectionMatrix * viewMatrix * w;
}`;
const TOWER_FRAG = /* glsl */`
precision highp float;
uniform float uTime, uNight, uLitK, uSunVis;
uniform vec3 uSunDir, uSunCol, uAmb, uSkyZen, uSkyHor;
varying vec3 vW; varying vec3 vL; varying vec3 vN; varying vec3 vWN; varying vec4 vInfo; varying vec3 vSize;
${NOISE}
${FOG}
void main() {
  float seed = vInfo.x, style = vInfo.y, litF = vInfo.z * uLitK, crown = vInfo.w;
  vec3 n = normalize(vN);
  vec3 wn = normalize(vWN);
  vec3 V = normalize(vW - cameraPosition);
  float roofF = step(0.5, n.y);
  float u = abs(n.x) > 0.5 ? vL.z : vL.x;
  float v = vL.y;
  float floorH = style > 1.5 ? 4.2 : 3.8, colW = style > 1.5 ? 3.0 : (style > 0.5 ? 2.2 : 1.6);
  vec2 g = vec2(u / colW, v / floorH);
  vec2 cell = floor(g), f = fract(g);
  float fwx = fwidth(g.x), fwy = fwidth(g.y);
  float detailX = 1.0 - smoothstep(0.35, 1.2, fwx), detailY = 1.0 - smoothstep(0.35, 1.2, fwy);
  float detail = detailX * detailY;
  // frame: mullions and the slab band between floors
  float mull = style > 1.5 ? 0.42 : (style > 0.5 ? 0.2 : 0.08);
  float slab = style > 1.5 ? 0.4 : 0.26;
  float gx = mix(1.0 - mull, step(mull * 0.5, f.x) * step(f.x, 1.0 - mull * 0.5), detailX);
  float gy = mix(1.0 - slab, step(slab, f.y), detailY);
  float glass = gx * gy;
  // ---- day: the curtain wall mirrors the sky, panel by panel a little off-true
  float tilt = (hash21(cell + seed * 13.0) - 0.5) * 0.12 * detail;
  vec3 r = reflect(V, normalize(wn + vec3(tilt, tilt * 0.5, 0.0)));
  float fres = 0.25 + 0.75 * pow(1.0 - max(dot(-V, wn), 0.0), 3.0);
  vec3 skyR = mix(uSkyHor, uSkyZen, clamp(r.y * 1.4, 0.0, 1.0)) * (0.55 + 0.45 * fres);
  vec3 groundR = uAmb * vec3(0.32, 0.34, 0.37) + uSkyHor * 0.12;
  skyR = mix(skyR, groundR, smoothstep(0.02, -0.12, r.y));
  float glint = pow(max(dot(r, uSunDir), 0.0), 220.0) * 8.0 * uSunVis;
  vec3 tint = style > 1.5 ? vec3(0.62, 0.6, 0.56) : (style > 0.5 ? vec3(0.55, 0.66, 0.7) : vec3(0.42, 0.52, 0.6));
  vec3 glassDay = skyR * tint + uSunCol * glint;
  float sunL = max(dot(wn, uSunDir), 0.0) * uSunVis;
  vec3 frameCol = (style > 1.5 ? vec3(0.55, 0.52, 0.48) : vec3(0.32, 0.34, 0.36));
  vec3 frameDay = frameCol * (uAmb * 0.9 + uSunCol * sunL);
  vec3 day = mix(frameDay, glassDay, glass);
  // ---- night: offices, a few whole floors lit (cleaners), the crown floodlit
  float fl = hash21(vec2(cell.y, seed * 7.0));
  float floorLit = step(0.93, fl);
  // offices light up in runs of windows (a team's area), with a few singles
  vec2 run = vec2(floor(cell.x / (3.0 + floor(hash21(vec2(cell.y, seed)) * 4.0))), cell.y);
  float on = max(step(1.0 - litF * 0.85, hash21(run + seed * 31.0)), step(1.0 - litF * 0.15, hash21(cell + seed * 17.0)));
  on = max(on, floorLit * step(0.25, hash21(cell + 5.0)));
  // columns too fine to resolve: each floor shows its average (a lit floor stays a lit band)
  on = mix(litF * 0.45 + floorLit * 0.7, on, detailX);
  float warm = step(0.55, hash21(vec2(cell.y * 0.37, seed)));
  vec3 wc = mix(vec3(0.78, 0.86, 1.0), vec3(1.0, 0.78, 0.52), warm) * (0.8 + 0.35 * hash21(run + 2.0));
  // inside: the light falls off from the ceiling
  float inside = mix(0.8, 0.55 + 0.7 * (1.0 - f.y), detailY);
  vec3 nightGlass = wc * on * inside * 1.25;
  // floors too fine to resolve: a dim, warm average
  nightGlass = mix(vec3(0.9, 0.8, 0.7) * (litF + 0.05) * 0.3, nightGlass, detailY);
  vec3 nightCol = nightGlass * glass + vec3(0.012, 0.014, 0.02) * (1.0 - glass);
  // crown: the top floors floodlit from below
  float top = vSize.y;
  // crown: uplit from its base, fading upward, broken into vertical fins of light
  float cr = crown * smoothstep(top - 9.5, top - 8.0, v) * (1.0 - 0.75 * smoothstep(top - 8.0, top, v)) * (1.0 - roofF);
  cr *= 0.25 + 0.75 * pow(abs(sin(u * 0.9 + seed)), 5.0);
  vec3 crc = mix(vec3(0.75, 0.85, 1.0), vec3(1.0, 0.8, 0.55), step(0.5, fract(seed * 0.37)));
  nightCol += crc * cr * 0.42;
  // roofs: dark, plant on them, a hint of light
  vec3 roofCol = vec3(0.16, 0.16, 0.17) * (uAmb + uSunCol * max(uSunDir.y, 0.0) * uSunVis) + vec3(0.02, 0.018, 0.015) * uNight;
  vec3 col = mix(day + nightCol * uNight, roofCol, roofF);
  // night glass still mirrors a little sky
  col += skyR * 0.12 * glass * uNight * (1.0 - roofF);
  col = applyFog(col, vW);
  gl_FragColor = vec4(col, 1.0);
}`;

// ---------------------------------------------------------------- clouds below
const CLOUD_FRAG = /* glsl */`
precision highp float;
uniform float uTime, uCloud, uNight, uSunVis;
uniform vec3 uCloudTop, uCloudShade, uCloudGlow, uSunDir;
uniform float uLayer;
varying vec3 vW;
${NOISE}
${FOG}
void main() {
  float n = cloudField(vW.xz, uLayer, uTime);
  float cov = mix(0.75, 0.3, uCloud);
  float a = smoothstep(cov, cov + 0.1, n);
  if (a < 0.01) discard;
  // thicker cores are brighter on top; the side away from the sun and the thin edges grey
  float thick = smoothstep(cov, cov + 0.32, n);
  // billows: lit where the field rises toward the sun, grey in the troughs and on thin edges
  float lee = cloudField(vW.xz + uSunDir.xz * 45.0, uLayer, uTime) - n;
  float lit = clamp(0.5 - lee * 6.0, 0.0, 1.0);
  float b = mix(0.25 + 0.5 * thick, 0.35 + 0.65 * lit, uSunVis) * (0.6 + 0.4 * thick);
  vec3 col = mix(uCloudShade, uCloudTop, b);
  col += uCloudGlow * (0.5 + 0.8 * (1.0 - thick)) * uNight;
  float dist = length(vW - cameraPosition);
  a *= mix(0.7, 0.95, thick) * (1.0 - smoothstep(9000.0, 16000.0, dist));
  col = applyFog(col, vW);
  gl_FragColor = vec4(col, a);
}`;

// ---------------------------------------------------------------- beacons (aircraft warning lights)
const BEACON_VERT = /* glsl */`
attribute float aPhase; attribute float aSize; attribute vec3 aColor;
uniform float uTime; uniform float uSteady; uniform float uPx; uniform float uNight;
varying vec3 vC; varying float vA;
void main() {
  vec4 mv = viewMatrix * modelMatrix * vec4(position, 1.0);
  gl_Position = projectionMatrix * mv;
  // a slow 1.5 s pulse, phase per tower; blinking off: steady
  float k = fract(uTime / 1.5 + aPhase);
  float pulse = uSteady > 0.5 ? 0.85 : smoothstep(0.0, 0.08, k) * (1.0 - smoothstep(0.4, 0.55, k));
  float dist = -mv.z;
  gl_PointSize = max(uPx * 1.6, aSize * uPx * 900.0 / dist);
  vC = aColor * mix(0.35, 1.0, uNight); vA = pulse;
}`;
const BEACON_FRAG = /* glsl */`
precision highp float;
varying vec3 vC; varying float vA;
void main() {
  vec2 d = gl_PointCoord - 0.5; float r = length(d);
  float core = smoothstep(0.5, 0.0, r);
  gl_FragColor = vec4(vC * core * core * vA * 6.0, 1.0);
}`;

function towerLayout(rnd) {
  const T = [];
  const add = (x, z, w, d, h, style, lit, crown = 0, rot = 0) => T.push({ x, z, w, d, h, style, lit, crown, rot });
  // the heroes across the way (front is -z, left is -x)
  add(70, -175, 42, 38, 268, 0, 0.16, 1, 0.12);        // a blue curtain wall taller than us: ahead, a little right
  add(-150, -250, 36, 44, 186, 2, 0.12, 0, -0.2);      // stone, punched windows: we look down on its roof
  add(-300, -60, 40, 40, 330, 1, 0.1, 1, 0.35);        // through the left window, a supertall with a spire
  add(240, -420, 50, 34, 230, 1, 0.14, 1, 0.05);
  add(-30, -520, 30, 30, 160, 0, 0.2, 0, 0.4);
  add(-420, -330, 46, 30, 210, 0, 0.12, 1, -0.1);
  add(380, -210, 30, 30, 120, 2, 0.15, 0, 0.3);
  add(-210, 140, 40, 40, 250, 0, 0.1, 1, 0.2);         // behind-left: only the side glass sees it
  add(120, -330, 26, 26, 96, 2, 0.22, 0, 0.0);
  // downtown ahead: denser, taller; the rest of the city thins out toward the horizon
  for (let i = 0; i < 420; i++) {
    const a = -Math.PI * 1.1 + rnd() * Math.PI * 1.25;   // mostly in front and to the left
    const dn = Math.pow(rnd(), 0.75);
    const dist = 380 + dn * 7200;
    const x = Math.cos(a) * dist, z = Math.sin(a) * dist;
    if (Math.hypot(x, z) < 330) continue;
    const towards = Math.max(0, -Math.sin(a));                  // ahead
    const dt = Math.exp(-Math.hypot(x + 400, z + 1400) / 1500);  // downtown core
    const h = 12 + rnd() * 45 + dt * (40 + rnd() * rnd() * 230) + towards * rnd() * 25;
    const w = 18 + rnd() * 34, d = 18 + rnd() * 34;
    add(x, z, w, d, h, rnd() < 0.55 ? 0 : rnd() < 0.6 ? 1 : 2, 0.04 + rnd() * 0.16, h > 150 && rnd() < 0.5 ? 1 : 0, rnd() * 1.5);
    // tall ones step back near the top
    if (h > 110 && rnd() < 0.6) add(x, z, w * 0.66, d * 0.66, h + 18 + rnd() * 40, 0, 0.12, 1, rnd() * 1.5);
  }
  return T;
}

export class City {
  constructor({ quality = 'high' } = {}) {
    const scene = this.scene = new THREE.Scene();
    const U = this.U = cityUniforms();
    const rnd = mulberry(54);
    const sm = (frag, vert, extra = {}) => new THREE.ShaderMaterial({ uniforms: U, vertexShader: vert, fragmentShader: frag, ...extra });

    // sky
    this.sky = new THREE.Mesh(new THREE.SphereGeometry(30000, 32, 16), sm(SKY_FRAG, SKY_VERT, { side: THREE.BackSide, depthWrite: false }));
    this.sky.renderOrder = -10; this.sky.frustumCulled = false; scene.add(this.sky);
    // ground
    const gg = new THREE.CircleGeometry(30000, 48); gg.rotateX(-Math.PI / 2);
    this.ground = new THREE.Mesh(gg, sm(GROUND_FRAG, GROUND_VERT));
    this.ground.position.y = -ALT; scene.add(this.ground);
    // towers
    const layout = this.layout = towerLayout(rnd);
    const box = new THREE.BoxGeometry(1, 1, 1); box.translate(0, 0.5, 0);
    const info = new Float32Array(layout.length * 4);
    const mesh = new THREE.InstancedMesh(box, sm(TOWER_FRAG, TOWER_VERT), layout.length);
    const m = new THREE.Matrix4(), q = new THREE.Quaternion(), s = new THREE.Vector3(), p = new THREE.Vector3(), Y = new THREE.Vector3(0, 1, 0);
    layout.forEach((b, i) => {
      m.compose(p.set(b.x, -ALT, b.z), q.setFromAxisAngle(Y, b.rot), s.set(b.w, b.h, b.d));
      mesh.setMatrixAt(i, m);
      info.set([rnd() * 100, b.style, b.lit, b.crown], i * 4);
    });
    box.setAttribute('aInfo', new THREE.InstancedBufferAttribute(info, 4));
    mesh.frustumCulled = false;
    scene.add(mesh); this.towers = mesh;
    // a spire on the supertall, and a crane on a tower going up
    {
      const sp = layout[2];
      const spire = new THREE.Mesh(new THREE.CylinderGeometry(0.4, 2.2, 60, 6), new THREE.MeshBasicMaterial({ color: 0x0b0e12 }));
      spire.position.set(sp.x, -ALT + sp.h + 30, sp.z); scene.add(spire);
      this.spireTop = new THREE.Vector3(sp.x, -ALT + sp.h + 60, sp.z);
    }
    // clouds: three thin sheets below the floor
    this.clouds = [];
    for (const [y, k] of [[-62, 0], [-84, 1], [-108, 2]]) {
      const cg = new THREE.PlaneGeometry(36000, 36000); cg.rotateX(-Math.PI / 2);
      const mat = new THREE.ShaderMaterial({ uniforms: { ...U, uLayer: { value: k } }, vertexShader: GROUND_VERT, fragmentShader: CLOUD_FRAG, transparent: true, depthWrite: false });
      const c = new THREE.Mesh(cg, mat); c.position.y = y; c.renderOrder = 2 - k; scene.add(c); this.clouds.push(c);
    }
    // beacons: on every tower over ~150 m, plus the spire
    {
      const pos = [], ph = [], size = [], col = [];
      layout.forEach((b) => {
        if (b.h < 150) return;
        const c = Math.cos(b.rot), sn = Math.sin(b.rot);
        for (const [cx, cz] of [[-0.45, -0.45], [0.45, 0.45]]) {
          const lx = cx * b.w, lz = cz * b.d;
          pos.push(b.x + c * lx + sn * lz, -ALT + b.h + 1.5, b.z - sn * lx + c * lz);
          ph.push(rnd()); size.push(1.4); col.push(1.0, 0.08, 0.04);
        }
      });
      pos.push(this.spireTop.x, this.spireTop.y, this.spireTop.z); ph.push(0.3); size.push(2.2); col.push(1.0, 0.1, 0.05);
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
      g.setAttribute('aPhase', new THREE.Float32BufferAttribute(ph, 1));
      g.setAttribute('aSize', new THREE.Float32BufferAttribute(size, 1));
      g.setAttribute('aColor', new THREE.Float32BufferAttribute(col, 3));
      this.beaconU = { ...U, uPx: { value: 2 } };
      const mat = new THREE.ShaderMaterial({ uniforms: this.beaconU, vertexShader: BEACON_VERT, fragmentShader: BEACON_FRAG, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending });
      this.beacons = new THREE.Points(g, mat); this.beacons.frustumCulled = false; this.beacons.renderOrder = 5; scene.add(this.beacons);
    }
    // a plane on approach: nav lights and a strobe, far out
    this.plane = this.makeLights([[0, 0, 0, 1, 1, 1, 2.5], [-6, 0, 0, 1, 0.1, 0.05, 1.6], [6, 0, 0, 0.1, 1, 0.3, 1.6]]);
    scene.add(this.plane.points);
    // the helicopter (built on demand, small)
    this.heli = this.makeHeli(); scene.add(this.heli.group);
    this.heliT = -999;
    // a hemisphere for the few lit meshes out here (the helicopter)
    this.hemi = new THREE.HemisphereLight(0x9aa8c0, 0x201a18, 0.6); scene.add(this.hemi);
  }

  makeLights(list) {
    const g = new THREE.BufferGeometry();
    const pos = new Float32Array(list.length * 3), col = new Float32Array(list.length * 3), size = new Float32Array(list.length), ph = new Float32Array(list.length);
    list.forEach(([x, y, z, r, gg, b, s], i) => { pos.set([x, y, z], i * 3); col.set([r, gg, b], i * 3); size[i] = s; ph[i] = i * 0.37; });
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3)); g.setAttribute('aColor', new THREE.BufferAttribute(col, 3));
    g.setAttribute('aSize', new THREE.BufferAttribute(size, 1)); g.setAttribute('aPhase', new THREE.BufferAttribute(ph, 1));
    const points = new THREE.Points(g, new THREE.ShaderMaterial({ uniforms: this.beaconU, vertexShader: BEACON_VERT, fragmentShader: BEACON_FRAG, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending }));
    points.frustumCulled = false; points.renderOrder = 6;
    return { points, base: Float32Array.from(pos) };
  }

  makeHeli() {
    const group = new THREE.Group(); group.visible = false;
    const dark = new THREE.MeshLambertMaterial({ color: 0x1b1f26 });
    const body = new THREE.Mesh(new THREE.SphereGeometry(1.6, 10, 8), dark); body.scale.set(1.0, 0.85, 2.0); group.add(body);
    const tail = new THREE.Mesh(new THREE.CylinderGeometry(0.18, 0.4, 6, 6), dark); tail.rotation.x = Math.PI / 2; tail.position.set(0, 0.35, 4.6); group.add(tail);
    const fin = new THREE.Mesh(new THREE.BoxGeometry(0.15, 1.4, 0.9), dark); fin.position.set(0, 1.0, 7.4); group.add(fin);
    for (const x of [-1.0, 1.0]) { const sk = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.12, 3.6), dark); sk.position.set(x, -1.55, 0.2); group.add(sk); }
    // the rotor: a faint disc (it's a blur at this distance)
    const rotor = new THREE.Mesh(new THREE.CircleGeometry(5.2, 24), new THREE.MeshBasicMaterial({ color: 0x8a96a8, transparent: true, opacity: 0.16, depthWrite: false, side: THREE.DoubleSide }));
    rotor.rotation.x = -Math.PI / 2; rotor.position.y = 1.45; group.add(rotor);
    // a searchlight cone pointing down and ahead
    const cg = new THREE.ConeGeometry(14, 120, 16, 1, true); cg.translate(0, -60, 0);
    const beam = new THREE.Mesh(cg, new THREE.ShaderMaterial({
      uniforms: { uA: { value: 0 } }, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide,
      vertexShader: 'varying float vY; void main(){ vY = -position.y / 120.0; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }',
      fragmentShader: 'precision highp float; uniform float uA; varying float vY; void main(){ gl_FragColor = vec4(vec3(1.0,0.96,0.88) * uA * (1.0 - vY) * 0.12, 1.0); }',
    }));
    beam.position.set(0, -1.6, -1.2); beam.rotation.x = 0.45; group.add(beam);
    const lights = this.makeLights([[0, -1.2, -2.6, 1, 0.97, 0.9, 2.6], [-1.4, 0, 0, 1, 0.08, 0.05, 1.6], [1.4, 0, 0, 0.1, 1, 0.3, 1.6], [0, 1.6, 7.4, 1, 1, 1, 1.6]]);
    group.add(lights.points);
    return { group, beam, rotor, lights };
  }

  // one time of day: the stage passes it from the scene clock
  setTod(p) {
    const U = this.U;
    U.uNight.value = p.night; U.uSunVis.value = p.sunVis; U.uMoonVis.value = p.moonVis ?? 0;
    U.uSunDir.value.set(...p.sunDir).normalize(); U.uSunCol.value.set(p.sunCol).multiplyScalar(p.sunK ?? 1);
    U.uSkyZen.value.set(p.zen); U.uSkyHor.value.set(p.hor); U.uSkyGlow.value.set(p.glow); U.uGlowK.value = p.glowK ?? 9;
    U.uAmb.value.set(p.amb); U.uFogCol.value.set(p.fog); U.uFogLow.value.set(p.fogLow); U.uFogDen.value = p.fogDen;
    U.uCloud.value = p.cloud; U.uCloudTop.value.set(p.cloudTop); U.uCloudShade.value.set(p.cloudShade); U.uCloudGlow.value.set(p.cloudGlow);
    U.uLitK.value = p.litK ?? 1;
    this.hemi.intensity = 0.15 + (1 - p.night) * 0.8;
    U.uSkyCloud.value = p.skyCloud ?? 0.3; U.uSkyCloudCol.value.set(p.skyCloudCol || p.cloudTop);
    this.cloudAmt = p.cloud; this.layers();
  }

  // thin weather and low quality draw one cloud sheet instead of three (the sheets are the
  // view's most expensive pixels)
  layers() { const n = this.low || (this.cloudAmt ?? 0.5) < 0.2 ? 1 : 3; this.clouds.forEach((c, i) => { c.visible = i === 1 || n === 3; }); }
  setQuality(level) { this.low = level === 'low'; this.layers(); }
  setSteady(on) { this.U.uSteady.value = on ? 1 : 0; }
  setPixelRatio(pr) { this.beaconU.uPx.value = pr; }

  heliPass(t) { this.heliT = t; }

  update(t, dt) {
    const U = this.U;
    U.uTime.value = t;
    // the plane: a long slow line high over the far left, every ~70 s (night and dusk only)
    {
      const k = ((t + 20) % 70) / 70, P = this.plane.points;
      P.visible = U.uNight.value > 0.3;
      if (P.visible) P.position.set(-5200 + k * 7000, 700 + k * 200, -6200 + k * 1500);
    }
    // the helicopter: ~28 s from the left window across to the front, a little below our floor,
    // searchlight on at night
    const H = this.heli, k = t - this.heliT;
    H.group.visible = k >= 0 && k < 28;
    if (H.group.visible) {
      const u = k / 28;
      const x = -420 + u * 390, z = -70 - u * 260 - Math.sin(u * Math.PI) * 40, y = -30 + Math.sin(u * Math.PI) * 8;
      H.group.position.set(x, y, z);
      // nose along the path (the model's nose is -z)
      H.group.rotation.set(0.06, Math.atan2(-390, 260 + 40 * Math.PI * Math.cos(u * Math.PI)), Math.sin(u * 6) * 0.03);
      H.beam.material.uniforms.uA.value = U.uNight.value;
      H.rotor.rotation.z = t * 30;
    }
  }
}
