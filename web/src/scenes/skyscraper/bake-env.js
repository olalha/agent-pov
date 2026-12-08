// The skyscraper's environment maps, the source for tools/bake-env.ts (never shipped: index.js loads
// the baked images from assets/env/). Each is the PMREM of a small room: two walls of window holding
// the sky's gradient, the ceiling slots. Baked as an atlas of the PMREM cube's faces and levels, linear
// values halved and stored as sRGB; the page copies it back into the same cube (index.js, envMap).
import * as THREE from 'three';

export const ENV_SIZE = 256, ENV_SCALE = 2;

export const ENV = {
  night: { top: '#06080d', hor: '#2a1c14', low: '#0a0a0c', wall: '#0b0c0e', ceil: '#1a1b1d', k: 1 },
  dawn: { top: '#4a5a80', hor: '#ffc0a0', low: '#a08aa0', wall: '#3a3840', ceil: '#6a6670', k: 1.1 },
  day: { top: '#86a2c4', hor: '#e8eef4', low: '#8a8e92', wall: '#6a6c70', ceil: '#c8cacc', k: 1.25 },
  evening: { top: '#3a4670', hor: '#ffb070', low: '#5a4648', wall: '#2a2428', ceil: '#4a4246', k: 1.1 },
};

// the environment the room's glossy surfaces reflect: two walls of window, the ceiling slots
export function envScene(e) {
  const s = new THREE.Scene();
  const k = e.k;
  const tex = (() => {
    const c = document.createElement('canvas'); c.width = 4; c.height = 128;
    const g = c.getContext('2d'); const gr = g.createLinearGradient(0, 0, 0, 128);
    gr.addColorStop(0, e.top); gr.addColorStop(0.5, e.hor); gr.addColorStop(0.62, e.low); gr.addColorStop(1, e.low);
    g.fillStyle = gr; g.fillRect(0, 0, 4, 128);
    const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; return t;
  })();
  const box = new THREE.Mesh(new THREE.BoxGeometry(9, 3, 9), new THREE.MeshBasicMaterial({ color: new THREE.Color(e.wall), side: THREE.BackSide }));
  box.position.set(1.6, 1.5, 3.0); s.add(box);
  const ceil = new THREE.Mesh(new THREE.PlaneGeometry(9, 9), new THREE.MeshBasicMaterial({ color: new THREE.Color(e.ceil) })); ceil.rotation.x = Math.PI / 2; ceil.position.set(1.6, 2.95, 3.0); s.add(ceil);
  const win = (w, h) => new THREE.Mesh(new THREE.PlaneGeometry(w, h), new THREE.MeshBasicMaterial({ map: tex, color: new THREE.Color(k, k, k) }));
  const f = win(5.6, 6); f.position.set(1.45, 1.4, -0.8); s.add(f);
  const l = win(5.6, 6); l.rotation.y = Math.PI / 2; l.position.set(-1.4, 1.4, 2.0); s.add(l);
  return s;
}

/**
 * Renders one time of day's environment (the PMREM cube, every face and level) into one atlas and
 * returns it as a PNG data URL: level l is a band s = SIZE >> l high (level 0 at the bottom), face f
 * at x = f * s, rows bottom-up as GL stores them; linear values halved, encoded as sRGB.
 */
export function bakeEnv(tod) {
  const renderer = new THREE.WebGLRenderer({ antialias: false });
  const pm = new THREE.PMREMGenerator(renderer);
  const rt = pm.fromScene(envScene(ENV[tod]), 0.02, 0.1, 30, { position: new THREE.Vector3(0.1, 1.2, 0.2), size: ENV_SIZE });
  const levels = rt.texture.mipmaps.length, w = 6 * ENV_SIZE;
  let h = 0; for (let l = 0; l < levels; l++) h += ENV_SIZE >> l;
  const out = new THREE.WebGLRenderTarget(w, h, { type: THREE.UnsignedByteType, depthBuffer: false });
  const mat = new THREE.ShaderMaterial({
    uniforms: { src: { value: rt.texture }, k: { value: 1 / ENV_SCALE } },
    vertexShader: 'void main() { gl_Position = vec4(position.xy, 0.0, 1.0); }',
    fragmentShader: `uniform samplerCube src; uniform float k;
      vec3 enc(vec3 c) { return mix(c * 12.92, 1.055 * pow(c, vec3(1.0 / 2.4)) - 0.055, step(0.0031308, c)); }
      // GL's cube face convention: (s, t) in -1..1 on face f to a direction
      vec3 dirOf(int f, vec2 c) {
        if (f == 0) return vec3(1.0, -c.y, -c.x);
        if (f == 1) return vec3(-1.0, -c.y, c.x);
        if (f == 2) return vec3(c.x, 1.0, c.y);
        if (f == 3) return vec3(c.x, -1.0, -c.y);
        if (f == 4) return vec3(c.x, -c.y, 1.0);
        return vec3(-c.x, -c.y, -1.0);
      }
      void main() {
        vec2 p = floor(gl_FragCoord.xy); float y0 = 0.0, s = ${ENV_SIZE.toFixed(1)}, lod = 0.0;
        for (int l = 1; l < ${levels}; l++) { if (p.y >= y0 + s) { y0 += s; s *= 0.5; lod += 1.0; } }
        int f = int(floor(p.x / s));
        if (f > 5) { gl_FragColor = vec4(0.0, 0.0, 0.0, 1.0); return; }
        vec2 st = (vec2(p.x - float(f) * s, p.y - y0) + 0.5) / s;
        vec3 c = textureLod(src, dirOf(f, st * 2.0 - 1.0), lod).rgb * k;
        gl_FragColor = vec4(enc(clamp(c, 0.0, 1.0)), 1.0);
      }`,
    depthTest: false, depthWrite: false,
  });
  const quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), mat); quad.frustumCulled = false;
  const s = new THREE.Scene(); s.add(quad);
  renderer.setRenderTarget(out); renderer.render(s, new THREE.Camera());
  const px = new Uint8Array(w * h * 4); renderer.readRenderTargetPixels(out, 0, 0, w, h, px);
  renderer.setRenderTarget(null);
  // image row 0 = GL row 0: the page uploads it with flipY off
  const c = document.createElement('canvas'); c.width = w; c.height = h;
  c.getContext('2d').putImageData(new ImageData(new Uint8ClampedArray(px.buffer), w, h), 0, 0);
  const url = c.toDataURL('image/png');
  rt.dispose(); out.dispose(); pm.dispose(); mat.dispose(); renderer.dispose();
  return url;
}
