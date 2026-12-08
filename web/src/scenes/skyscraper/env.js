// The skyscraper's environment maps at run time: the atlases tools/bake-env.ts made, copied back into
// the PMREM cube the materials sample. index.js calls these; bake-env.js is the source they were baked from.
import * as THREE from 'three';
import envNight from '../../../assets/env/skyscraper-night.png';
import envDawn from '../../../assets/env/skyscraper-dawn.png';
import envDay from '../../../assets/env/skyscraper-day.png';
import envEvening from '../../../assets/env/skyscraper-evening.png';

// the environment the room's glossy surfaces reflect, one per time of day: baked by tools/bake-env.ts
// (from bake-env.js) as an atlas of the PMREM cube's faces and levels, so a build loads an image and
// copies it into a cube (6 faces × 6 levels of small draws) instead of capturing a scene and blurring it.
const ENV_ATLAS = { night: envNight, dawn: envDawn, day: envDay, evening: envEvening };
const ENV_SIZE = 256, ENV_SCALE = 2;   // the bake's cube size, and its values are stored halved
let atlases = null;
export function loadAtlases() {
  return atlases || (atlases = Promise.all(Object.entries(ENV_ATLAS).map(async ([tod, url]) => {
    const img = new Image(); img.src = url; await img.decode();
    const t = new THREE.Texture(img);
    t.colorSpace = THREE.SRGBColorSpace; t.flipY = false; t.generateMipmaps = false;
    t.minFilter = t.magFilter = THREE.NearestFilter; t.needsUpdate = true;
    return [tod, t];
  })).then(Object.fromEntries).catch((e) => { atlases = null; throw e; }));
}
// the program that copies an atlas into the cube: one per renderer, kept (a program made, used and thrown away on each
// bake was compiled on its first use inside the room's build: a freeze of seconds on a slow GPU)
const bakers = new WeakMap();
function baker(renderer) {
  let b = bakers.get(renderer); if (b) return b;
  const mat = new THREE.ShaderMaterial({
    uniforms: { atlas: { value: null }, org: { value: new THREE.Vector2() }, k: { value: ENV_SCALE } },
    vertexShader: 'void main() { gl_Position = vec4(position.xy, 0.0, 1.0); }',
    fragmentShader: 'uniform sampler2D atlas; uniform vec2 org; uniform float k; void main() { gl_FragColor = vec4(texelFetch(atlas, ivec2(org + floor(gl_FragCoord.xy)), 0).rgb * k, 1.0); }',
    depthTest: false, depthWrite: false,
  });
  const quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), mat); quad.frustumCulled = false;
  const scene = new THREE.Scene(), cam = new THREE.Camera(); scene.add(quad);
  bakers.set(renderer, b = { mat, scene, cam });
  return b;
}
/** The bake's program compiled ahead, waited for without blocking the page (`done`: the driver has finished it). */
export async function warmEnvBake(renderer, done) {
  const b = baker(renderer), rt = new THREE.WebGLCubeRenderTarget(4, { type: THREE.HalfFloatType, depthBuffer: false }), prev = renderer.getRenderTarget();
  renderer.setRenderTarget(rt); try { renderer.compile(b.scene, b.cam); } finally { renderer.setRenderTarget(prev); }
  await done(); rt.dispose();
}
// the cube, rebuilt from the atlas once per renderer and time of day (the PMREM generator's own layout)
const envCubes = new WeakMap();
export function envMap(renderer, tod, atlas) {
  let cache = envCubes.get(renderer); if (!cache) envCubes.set(renderer, cache = {});
  if (cache[tod]) return cache[tod];
  const rt = new THREE.WebGLCubeRenderTarget(ENV_SIZE, { type: THREE.HalfFloatType, minFilter: THREE.LinearMipmapLinearFilter, generateMipmaps: false, colorSpace: THREE.LinearSRGBColorSpace, depthBuffer: false });
  for (let l = 0, y = 0; y < atlas.image.height; y += ENV_SIZE >> l, l++) rt.texture.mipmaps.push({ width: ENV_SIZE >> l, height: ENV_SIZE >> l });
  rt.texture.name = 'PMREM'; rt.texture.isPMREMTexture = true;
  const { mat, scene, cam } = baker(renderer); mat.uniforms.atlas.value = atlas;
  const prev = renderer.getRenderTarget(), prevFace = renderer.getActiveCubeFace(), prevLevel = renderer.getActiveMipmapLevel();
  for (let l = 0, y = 0; l < rt.texture.mipmaps.length; y += ENV_SIZE >> l, l++) {
    const s = ENV_SIZE >> l; rt.viewport.set(0, 0, s, s); rt.scissor.set(0, 0, s, s);
    for (let f = 0; f < 6; f++) { mat.uniforms.org.value.set(f * s, y); renderer.setRenderTarget(rt, f, l); renderer.render(scene, cam); }
  }
  rt.viewport.set(0, 0, ENV_SIZE, ENV_SIZE); rt.scissor.set(0, 0, ENV_SIZE, ENV_SIZE);
  renderer.setRenderTarget(prev, prevFace, prevLevel);
  mat.uniforms.atlas.value = null;
  return (cache[tod] = rt.texture);
}
