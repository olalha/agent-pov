// Open plan: canvas-drawn textures (flat vector illustration: clean fills, rounded shapes,
// a bold geometric sans). Everything is drawn here; no downloaded images.
import * as THREE from 'three';

// the palette: a careers-page office (warm whites, sage, coral, butter, periwinkle, indigo ink)
export const K = {
  ink: '#2f2b5c', indigo: '#4b46a8', peri: '#7d8cff', sky: '#bcd2ff', ice: '#e6efff',
  paper: '#fbf8f2', white: '#f6f2ea', oat: '#e9e1d3', sand: '#d9cdb8', birch: '#e3c99c',
  sage: '#9fc7a6', leaf: '#3f9b6b', moss: '#2f7d5b', mint: '#bfe8d2',
  coral: '#ff7f66', peach: '#ffb59a', butter: '#ffd36e', mustard: '#f2b33d',
  pink: '#ff4fa3', lilac: '#b7a6ff', plum: '#6a4c93', steel: '#b9bdc8', char: '#33354a',
};
export const FONT = '"Inter", "Helvetica Neue", "Arial", sans-serif';

let seed = 4242;
export const rnd = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
export const reseed = (s) => { seed = s; };

export function canvasTex(w, h, draw, { repeat = null, srgb = true, mip = true, nearest = false } = {}) {
  const c = document.createElement('canvas'); c.width = w; c.height = h;
  const g = c.getContext('2d');
  draw(g, w, h);
  const t = new THREE.CanvasTexture(c);
  if (srgb) t.colorSpace = THREE.SRGBColorSpace;
  if (repeat) { t.wrapS = t.wrapT = THREE.RepeatWrapping; t.repeat.set(repeat[0], repeat[1]); }
  if (!mip) { t.generateMipmaps = false; t.minFilter = THREE.LinearFilter; }
  if (nearest) { t.minFilter = t.magFilter = THREE.NearestFilter; t.generateMipmaps = false; }
  t.anisotropy = 4;
  t.userData = { canvas: c, ctx: g, draw };
  return t;
}
export function redraw(tex, draw) { const { ctx, canvas } = tex.userData; ctx.clearRect(0, 0, canvas.width, canvas.height); draw(ctx, canvas.width, canvas.height); tex.needsUpdate = true; }

export function rrect(g, x, y, w, h, r) {
  g.beginPath(); g.moveTo(x + r, y); g.arcTo(x + w, y, x + w, y + h, r); g.arcTo(x + w, y + h, x, y + h, r); g.arcTo(x, y + h, x, y, r); g.arcTo(x, y, x + w, y, r); g.closePath();
}
export function text(g, s, x, y, size, { color = K.ink, weight = 800, align = 'left', font = FONT, base = 'alphabetic', spacing = 0 } = {}) {
  g.font = `${weight} ${size}px ${font}`; g.fillStyle = color; g.textAlign = align; g.textBaseline = base;
  if (spacing && 'letterSpacing' in g) g.letterSpacing = `${spacing}px`;
  g.fillText(s, x, y);
  if (spacing && 'letterSpacing' in g) g.letterSpacing = '0px';
}

// ---------------------------------------------------------------- the view
// a wide strip behind the corner glass: sky, clouds, a skyline across the street, park trees
const TOD_SKY = {
  day: { top: '#5f97f5', mid: '#a9cbff', bot: '#ffeed6', far: '#a9b6e8', mid2: '#d4c6ee', near: ['#f2c4a4', '#b9cdf2', '#f6dca8', '#c8bdf0', '#a8dcc0'], win: '#7fa6e8', lit: 0, tree: ['#7cc49a', '#5cae84', '#9ad3ae'], cloud: 'rgba(255,255,255,0.92)', sun: null },
  evening: { top: '#5d4fa8', mid: '#e98aa0', bot: '#ffc27a', far: '#8e6fb3', mid2: '#b57ab0', near: ['#6b4f8f', '#7a5a96', '#5f4a85', '#84609a'], win: '#ffd08a', lit: 0.35, tree: ['#4f4f86', '#5a5a92', '#47477a'], cloud: 'rgba(255,190,170,0.75)', sun: ['#ffe0a0', 0.78, 0.66] },
  dawn: { top: '#7f8fd6', mid: '#d9c2e8', bot: '#ffd9c2', far: '#b4aed8', mid2: '#cbb8dd', near: ['#a89ccc', '#b2a6d4', '#9f94c6', '#bba9d6'], win: '#ffe6b8', lit: 0.15, tree: ['#7f8fb6', '#8a9ac0', '#7484ac'], cloud: 'rgba(255,225,215,0.8)', sun: ['#fff0c8', 0.18, 0.7] },
  night: { top: '#0f1433', mid: '#1c2350', bot: '#2c2c5e', far: '#1a1f45', mid2: '#20264f', near: ['#171b3d', '#1b2044', '#151937', '#1e2348'], win: '#ffcf7a', lit: 0.42, tree: ['#141a36', '#17203c', '#121731'], cloud: 'rgba(80,90,150,0.35)', sun: null },
};
export function drawSky(g, w, h, tod = 'day') {
  const p = TOD_SKY[tod] || TOD_SKY.day;
  reseed(77);
  const gr = g.createLinearGradient(0, 0, 0, h);
  gr.addColorStop(0, p.top); gr.addColorStop(0.55, p.mid); gr.addColorStop(1, p.bot);
  g.fillStyle = gr; g.fillRect(0, 0, w, h);
  if (p.sun) { const [c, fx, fy] = p.sun; const sg = g.createRadialGradient(w * fx, h * fy, 4, w * fx, h * fy, h * 0.5); sg.addColorStop(0, c); sg.addColorStop(0.08, c); sg.addColorStop(0.1, 'rgba(255,230,180,0.5)'); sg.addColorStop(1, 'rgba(255,220,180,0)'); g.fillStyle = sg; g.fillRect(0, 0, w, h); }
  if (tod === 'night') { // stars + the moon
    g.fillStyle = 'rgba(255,255,255,0.7)'; for (let i = 0; i < 70; i++) g.fillRect(rnd() * w, rnd() * h * 0.45, 2, 2);
    g.fillStyle = '#f4eed8'; g.beginPath(); g.arc(w * 0.72, h * 0.18, h * 0.045, 0, Math.PI * 2); g.fill();
    g.fillStyle = p.top; g.beginPath(); g.arc(w * 0.72 + h * 0.02, h * 0.18 - h * 0.012, h * 0.04, 0, Math.PI * 2); g.fill();
  }
  // clouds: flat, rounded, with a flat underside
  g.fillStyle = p.cloud;
  for (let i = 0; i < 7; i++) {
    const cx = rnd() * w, cy = h * (0.12 + rnd() * 0.25), s = h * (0.03 + rnd() * 0.035);
    g.beginPath(); for (let k = 0; k < 4; k++) g.arc(cx + (k - 1.5) * s * 1.1, cy - Math.sin(k * 1.3 + 0.4) * s * 0.5, s * (0.75 + 0.35 * Math.sin(k * 2.1)), 0, Math.PI * 2);
    g.fill(); g.fillRect(cx - s * 2.6, cy, s * 5.2, s * 0.6);
  }
  const horizon = h * 0.62;
  // far skyline
  g.fillStyle = p.far;
  for (let x = 0; x < w;) { const bw = 30 + rnd() * 70, bh = h * (0.08 + rnd() * 0.2); g.fillRect(x, horizon - bh, bw, bh + 2); if (rnd() < 0.2) g.fillRect(x + bw * 0.4, horizon - bh - h * 0.05, 4, h * 0.05); x += bw - 4; }
  g.fillStyle = p.mid2;
  for (let x = -20; x < w;) { const bw = 50 + rnd() * 90, bh = h * (0.05 + rnd() * 0.14); g.fillRect(x, horizon - bh + h * 0.03, bw, bh + 2); x += bw + 10 + rnd() * 40; }
  // near buildings across the street, with window grids
  for (let x = -30; x < w;) {
    const bw = 140 + rnd() * 180, bh = h * (0.3 + rnd() * 0.32), top = h * 0.98 - bh;
    const col = p.near[Math.floor(rnd() * p.near.length)];
    g.fillStyle = col; g.fillRect(x, top, bw, h - top);
    const cw = 16, chh = 20, gx = 12, gy = 14;
    for (let yy = top + 16; yy < h - 20; yy += chh + gy) for (let xx = x + 12; xx < x + bw - cw - 6; xx += cw + gx) {
      const lit = rnd() < p.lit;
      g.fillStyle = lit ? p.win : (tod === 'night' ? 'rgba(255,255,255,0.05)' : 'rgba(255,255,255,0.35)');
      g.fillRect(xx, yy, cw, chh);
    }
    if (tod !== 'night' && tod !== 'evening') { g.fillStyle = 'rgba(47,43,92,0.08)'; g.fillRect(x + bw * 0.7, top, bw * 0.3, h - top); }
    x += bw + 30 + rnd() * 60;
  }
  // park trees along the bottom
  for (let x = -20; x < w; x += 26 + rnd() * 30) {
    const r = 26 + rnd() * 30; g.fillStyle = p.tree[Math.floor(rnd() * p.tree.length)];
    g.beginPath(); g.arc(x, h - r * 0.5, r, 0, Math.PI * 2); g.fill();
  }
}
export function skyTex(tod) { return canvasTex(2048, 640, (g, w, h) => drawSky(g, w, h, tod), { mip: true }); }

// ---------------------------------------------------------------- surfaces
export function floorTex() {
  // polished concrete: soft mottling, aggregate specks, saw-cut joints every 1.5 m
  return canvasTex(512, 512, (g, w, h) => {
    reseed(3);
    g.fillStyle = '#d8d2c8'; g.fillRect(0, 0, w, h);
    for (let i = 0; i < 60; i++) { const x = rnd() * w, y = rnd() * h, r = 20 + rnd() * 70; const gr = g.createRadialGradient(x, y, 0, x, y, r); const a = rnd() < 0.5 ? 'rgba(255,255,255,0.10)' : 'rgba(120,110,100,0.07)'; gr.addColorStop(0, a); gr.addColorStop(1, 'rgba(0,0,0,0)'); g.fillStyle = gr; g.fillRect(x - r, y - r, r * 2, r * 2); }
    for (let i = 0; i < 900; i++) { g.fillStyle = rnd() < 0.5 ? 'rgba(90,85,80,0.18)' : 'rgba(255,255,255,0.3)'; g.fillRect(rnd() * w, rnd() * h, 1.5, 1.5); }
    g.fillStyle = 'rgba(70,64,90,0.35)'; g.fillRect(0, 0, w, 2); g.fillRect(0, 0, 2, h);
  }, { repeat: [1, 1] });
}
export function rugTex(a = K.mustard, b = K.paper) {
  return canvasTex(256, 256, (g, w, h) => {
    g.fillStyle = a; g.fillRect(0, 0, w, h);
    g.strokeStyle = b; g.lineWidth = 10; rrect(g, 18, 18, w - 36, h - 36, 20); g.stroke();
    g.fillStyle = b; for (let i = 0; i < 5; i++) { g.beginPath(); g.arc(w / 2, h / 2, 14 + i * 18, 0, Math.PI * 2); g.lineWidth = 5; g.strokeStyle = i % 2 ? b : K.coral; g.stroke(); }
  });
}
export function wallTex(base = K.white) {
  return canvasTex(64, 64, (g, w, h) => { g.fillStyle = base; g.fillRect(0, 0, w, h); for (let i = 0; i < 120; i++) { g.fillStyle = 'rgba(0,0,0,0.02)'; g.fillRect(Math.random() * w, Math.random() * h, 2, 2); } }, { repeat: [8, 3] });
}
// ---------------------------------------------------------------- signs
// MOVE FAST in pink neon tube: drawn as a glow on black; used as an additive emissive decal
export function neonTex(lines = ['MOVE', 'FAST'], color = '#ff4fa3') {
  return canvasTex(1024, 512, (g, w, h) => {
    g.fillStyle = '#000'; g.fillRect(0, 0, w, h);
    const draw = (blur, lw, col) => {
      g.save(); g.shadowColor = col; g.shadowBlur = blur; g.strokeStyle = col; g.lineWidth = lw; g.lineJoin = 'round'; g.lineCap = 'round';
      g.textAlign = 'center'; g.textBaseline = 'middle';
      g.font = `italic 800 196px ${FONT}`;
      lines.forEach((s, i) => g.strokeText(s, w / 2, h * (0.3 + i * 0.42)));
      g.restore();
    };
    draw(46, 18, color); draw(16, 10, color); draw(0, 4, '#ffe3f1');
  });
}
export function signTex(rows, { w = 512, h = 256, bg = K.paper, fg = K.ink, r = 18, pad = 0, border = null } = {}) {
  return canvasTex(w, h, (g) => {
    g.fillStyle = bg; rrect(g, pad, pad, w - pad * 2, h - pad * 2, r); g.fill();
    if (border) { g.strokeStyle = border; g.lineWidth = 8; rrect(g, pad + 6, pad + 6, w - pad * 2 - 12, h - pad * 2 - 12, r); g.stroke(); }
    rows.forEach(([s, y, size, o = {}]) => text(g, s, o.x ?? w / 2, y, size, { align: o.align || 'center', color: o.color || fg, weight: o.weight ?? 800, font: o.font }));
  });
}
const HAND = '"Comic Neue", "Marker Felt", "Segoe Print", "URW Gothic", sans-serif';
export function stickyTex(color, lines, size = 34) {
  return canvasTex(128, 128, (g, w, h) => {
    g.fillStyle = color; g.fillRect(0, 0, w, h);
    g.fillStyle = 'rgba(0,0,0,0.08)'; g.fillRect(0, 0, w, 16);
    lines.forEach((s, i) => text(g, s, w / 2, 46 + i * (size + 2), size, { align: 'center', weight: 700, font: HAND, color: K.ink }));
  });
}

// ---------------------------------------------------------------- screens
// the company dashboard on the big TV by the window: every line going up
export function dashTex() {
  return canvasTex(512, 300, (g, w, h) => {
    g.fillStyle = '#f7f6ff'; g.fillRect(0, 0, w, h);
    g.fillStyle = K.indigo; g.fillRect(0, 0, w, 40);
    text(g, 'Q4 NORTH STAR', 18, 28, 22, { color: '#fff' });
    text(g, '● LIVE', w - 18, 28, 18, { color: K.butter, align: 'right' });
    const card = (x, y, cw, ch, title, val, col) => { g.fillStyle = '#fff'; rrect(g, x, y, cw, ch, 10); g.fill(); text(g, title, x + 12, y + 26, 15, { color: '#8a87b8', weight: 700 }); text(g, val, x + 12, y + 66, 34, { color: col }); };
    card(14, 54, 150, 86, 'VIBES', '+212%', K.leaf); card(178, 54, 150, 86, 'SYNERGY', '11/10', K.coral); card(342, 54, 156, 86, 'BUGS', '"0"', K.indigo);
    g.fillStyle = '#fff'; rrect(g, 14, 154, w - 28, h - 168, 10); g.fill();
    g.strokeStyle = K.peri; g.lineWidth = 6; g.lineJoin = 'round'; g.beginPath();
    for (let i = 0; i <= 12; i++) { const x = 34 + i * ((w - 68) / 12), y = h - 30 - Math.pow(i / 12, 2.6) * (h - 220); i ? g.lineTo(x, y) : g.moveTo(x, y); }
    g.stroke();
    text(g, 'to the moon', w - 40, 186, 16, { color: K.coral, align: 'right', weight: 700 });
  });
}
// a colleague's monitor: an empty desk with a huddle ringing on it (state 0 idle, 1 ringing, 2 missed)
export function drawHuddle(g, w, h, state = 0, pulse = 0) {
  g.fillStyle = '#f7f6ff'; g.fillRect(0, 0, w, h);
  // the chat app behind it (light theme: it's daytime and they're a designer)
  g.fillStyle = '#4b46a8'; g.fillRect(0, 0, w * 0.22, h);
  for (let i = 0; i < 7; i++) { g.fillStyle = 'rgba(255,255,255,0.35)'; g.fillRect(12, 40 + i * 34, w * 0.22 - 30, 12); }
  for (let i = 0; i < 6; i++) { g.fillStyle = 'rgba(47,43,92,0.18)'; g.fillRect(w * 0.26, 30 + i * 44, w * (0.3 + (i % 3) * 0.15), 14); }
  if (state === 0) return;
  // the huddle card
  const cx = w * 0.62, cy = h * 0.52, cw = w * 0.62, ch = h * 0.64;
  g.fillStyle = state === 2 ? '#4a4470' : '#1fa86a'; rrect(g, cx - cw / 2, cy - ch / 2, cw, ch, 22); g.fill();
  text(g, state === 2 ? 'Missed huddle' : 'Huddle', cx, cy - ch / 2 + 50, 34, { color: '#fff', align: 'center' });
  text(g, '#growth-hacking', cx, cy - ch / 2 + 86, 22, { color: 'rgba(255,255,255,0.8)', align: 'center', weight: 700 });
  const cols = [K.coral, K.butter, K.lilac, K.peach];
  for (let i = 0; i < 4; i++) {
    const ax = cx - 96 + i * 64, ay = cy + 30, r = 26;
    if (state === 1) { g.fillStyle = `rgba(255,255,255,${0.35 * (1 - pulse)})`; g.beginPath(); g.arc(ax, ay, r + 6 + pulse * 14, 0, Math.PI * 2); g.fill(); }
    g.fillStyle = cols[i]; g.beginPath(); g.arc(ax, ay, r, 0, Math.PI * 2); g.fill();
    g.fillStyle = K.ink; g.beginPath(); g.arc(ax, ay - 6, 9, 0, Math.PI * 2); g.fill(); g.beginPath(); g.arc(ax, ay + 20, 15, Math.PI, 0); g.fill();
  }
  if (state === 1) text(g, '4 people · join?', cx, cy + ch / 2 - 22, 20, { color: '#fff', align: 'center', weight: 700 });
  else text(g, 'nobody joined', cx, cy + ch / 2 - 22, 20, { color: 'rgba(255,255,255,0.7)', align: 'center', weight: 700 });
}
// the lift's floor indicator: floor number + arrow (dir: 1 up, -1 down, 0 none)
export function drawLift(g, w, h, floor = 6, dir = 0, lit = 0) {
  g.fillStyle = '#16152a'; rrect(g, 0, 0, w, h, 14); g.fill();
  const c = lit ? '#ffcf5a' : '#8a6a30';
  text(g, String(floor), w * 0.62, h * 0.74, h * 0.62, { color: c, align: 'center', font: '"DejaVu Sans Mono", ui-monospace, monospace', weight: 700 });
  if (dir) { g.fillStyle = c; g.beginPath(); const x = w * 0.22, y = h * 0.5, s = h * 0.22 * dir; g.moveTo(x - h * 0.2, y + s); g.lineTo(x + h * 0.2, y + s); g.lineTo(x, y - s); g.closePath(); g.fill(); }
}
// world clocks: one city per face (hours from the scene clock + an offset)
export function drawClock(g, w, h, date, offset, label) {
  g.clearRect(0, 0, w, h);
  const cx = w / 2, cy = h * 0.42, r = w * 0.4;
  g.fillStyle = K.paper; g.beginPath(); g.arc(cx, cy, r, 0, Math.PI * 2); g.fill();
  g.strokeStyle = K.ink; g.lineWidth = w * 0.05; g.stroke();
  g.fillStyle = K.ink; for (let i = 0; i < 12; i++) { const a = i / 12 * Math.PI * 2; g.fillRect(cx + Math.sin(a) * r * 0.78 - 2, cy - Math.cos(a) * r * 0.78 - 2, 5, 5); }
  const hh = ((date.getHours() + offset) % 24 + 24) % 24, mm = date.getMinutes();
  const hand = (a, len, lw, col) => { g.strokeStyle = col; g.lineWidth = lw; g.lineCap = 'round'; g.beginPath(); g.moveTo(cx, cy); g.lineTo(cx + Math.sin(a) * len, cy - Math.cos(a) * len); g.stroke(); };
  hand(((hh % 12) + mm / 60) / 12 * Math.PI * 2, r * 0.5, w * 0.05, K.ink);
  hand(mm / 60 * Math.PI * 2, r * 0.72, w * 0.035, K.ink);
  g.fillStyle = K.coral; g.beginPath(); g.arc(cx, cy, w * 0.035, 0, Math.PI * 2); g.fill();
  text(g, label, cx, h * 0.97, h * 0.13, { color: K.ink, align: 'center' });
}
// the speech bubbles over colleagues' heads
export function bubbleTex(s, { w = 512, h = 220, bg = '#ffffff', fg = K.ink, size = 64 } = {}) {
  return canvasTex(w, h, (g) => {
    g.clearRect(0, 0, w, h);
    g.fillStyle = bg; g.strokeStyle = K.ink; g.lineWidth = 10;
    rrect(g, 10, 10, w - 20, h - 70, 56); g.fill(); g.stroke();
    g.beginPath(); g.moveTo(w * 0.32, h - 64); g.lineTo(w * 0.24, h - 12); g.lineTo(w * 0.46, h - 64); g.closePath(); g.fill(); g.stroke();
    g.fillStyle = bg; g.fillRect(w * 0.3, h - 72, w * 0.18, 14);
    text(g, s, w / 2, (h - 60) / 2 + size * 0.36, size, { color: fg, align: 'center' });
  }, { mip: true });
}
// stink lines (fish): a wavy stroke, soft at the ends
export function stinkTex() {
  return canvasTex(64, 256, (g, w, h) => {
    g.clearRect(0, 0, w, h);
    const gr = g.createLinearGradient(0, 0, 0, h); gr.addColorStop(0, 'rgba(150,200,90,0)'); gr.addColorStop(0.3, 'rgba(150,200,90,1)'); gr.addColorStop(0.8, 'rgba(150,200,90,1)'); gr.addColorStop(1, 'rgba(150,200,90,0)');
    g.strokeStyle = gr; g.lineWidth = 12; g.lineCap = 'round'; g.beginPath();
    for (let y = 8; y < h - 8; y += 4) { const x = w / 2 + Math.sin(y / 22) * 16; y === 8 ? g.moveTo(x, y) : g.lineTo(x, y); }
    g.stroke();
  });
}
export function steamTex() {
  return canvasTex(64, 160, (g, w, h) => {
    g.clearRect(0, 0, w, h); g.lineCap = 'round';
    const gr = g.createLinearGradient(0, h, 0, 0); gr.addColorStop(0, 'rgba(255,255,255,0)'); gr.addColorStop(0.25, 'rgba(255,255,255,0.95)'); gr.addColorStop(1, 'rgba(255,255,255,0)');
    g.strokeStyle = gr; g.lineWidth = 9; g.beginPath(); g.moveTo(32, 150); g.bezierCurveTo(10, 120, 54, 90, 32, 60); g.bezierCurveTo(16, 38, 44, 22, 30, 6); g.stroke();
  });
}
// the sheet cake: pink icing, piped border, a name that's been eaten
export function cakeTopTex() {
  return canvasTex(512, 320, (g, w, h) => {
    g.fillStyle = '#ffd1e3'; g.fillRect(0, 0, w, h);
    g.fillStyle = '#ffffff'; for (let x = 10; x < w; x += 26) { g.beginPath(); g.arc(x, 12, 11, 0, Math.PI * 2); g.fill(); g.beginPath(); g.arc(x, h - 12, 11, 0, Math.PI * 2); g.fill(); }
    for (let y = 10; y < h; y += 26) { g.beginPath(); g.arc(12, y, 11, 0, Math.PI * 2); g.fill(); g.beginPath(); g.arc(w - 12, y, 11, 0, Math.PI * 2); g.fill(); }
    text(g, 'HAPPY', w / 2, 120, 84, { color: '#e2457f', align: 'center', font: HAND, weight: 700 });
    text(g, 'B-DAY TEAM!', w / 2, 230, 72, { color: '#e2457f', align: 'center', font: HAND, weight: 700 });
  });
}
export function bottleTex(bg = K.indigo, fg = '#fff', word = 'HYDR8') {
  return canvasTex(256, 128, (g, w, h) => {
    g.fillStyle = bg; g.fillRect(0, 0, w, h);
    text(g, word, w / 2, h * 0.62, 46, { color: fg, align: 'center' });
    g.fillStyle = fg; g.fillRect(0, h * 0.82, w, 6);
  });
}
export function canTex(bg = '#1c1b2e', fg = K.butter, word = 'COLD BREW') {
  return canvasTex(256, 128, (g, w, h) => {
    g.fillStyle = bg; g.fillRect(0, 0, w, h);
    g.fillStyle = fg; g.beginPath(); g.arc(w * 0.5, h * 0.42, 26, 0, Math.PI * 2); g.fill();
    text(g, word, w / 2, h * 0.88, 22, { color: fg, align: 'center' });
  });
}
export function kanbanTex() {
  return canvasTex(512, 320, (g, w, h) => {
    reseed(21);
    g.fillStyle = 'rgba(255,255,255,0.0)'; g.clearRect(0, 0, w, h);
    g.fillStyle = 'rgba(240,246,255,0.65)'; g.fillRect(0, 0, w, h);
    const cols = ['TO DO', 'DOING', 'DONE?'];
    cols.forEach((c, i) => { text(g, c, 20 + i * 168 + 70, 36, 26, { align: 'center', color: K.ink }); g.fillStyle = 'rgba(47,43,92,0.25)'; if (i) g.fillRect(i * 168 + 4, 14, 3, h - 28); });
    const sc = [K.butter, K.peach, K.mint, K.lilac, K.sky];
    const counts = [7, 5, 1];
    counts.forEach((n, i) => { for (let k = 0; k < n; k++) { const x = 24 + i * 168 + (k % 2) * 70, y = 56 + Math.floor(k / 2) * 66; g.save(); g.translate(x + 30, y + 28); g.rotate((rnd() - 0.5) * 0.15); g.fillStyle = sc[Math.floor(rnd() * sc.length)]; g.fillRect(-30, -28, 60, 56); g.fillStyle = 'rgba(47,43,92,0.5)'; g.fillRect(-20, -12, 40, 4); g.fillRect(-20, -2, 28, 4); g.restore(); } });
  }, { mip: true });
}
export function posterTex() {
  // a framed print: "SHIP IT" in big stacked type
  return canvasTex(384, 512, (g, w, h) => {
    g.fillStyle = K.butter; g.fillRect(0, 0, w, h);
    g.fillStyle = K.coral; g.beginPath(); g.arc(w * 0.7, h * 0.3, 110, 0, Math.PI * 2); g.fill();
    text(g, 'SHIP', 30, 260, 120, { color: K.ink });
    text(g, 'IT.', 30, 380, 120, { color: K.ink });
    text(g, '(on fridays too)', 34, 450, 30, { color: K.ink, weight: 700 });
  });
}
export function robotFaceTex(mood = 0) {
  return canvasTex(128, 64, (g, w, h) => {
    g.fillStyle = '#1c1b2e'; rrect(g, 0, 0, w, h, 14); g.fill();
    g.fillStyle = '#7df0c0';
    if (mood === 1) { g.lineWidth = 7; g.strokeStyle = '#7df0c0'; g.lineCap = 'round'; for (const x of [40, 88]) { g.beginPath(); g.arc(x, 36, 12, Math.PI * 1.1, Math.PI * 1.9); g.stroke(); } }
    else for (const x of [40, 88]) { g.beginPath(); g.ellipse(x, 32, 9, 13, 0, 0, Math.PI * 2); g.fill(); }
  });
}
export function phoneTex(lit = 0, label = '') {
  return canvasTex(128, 256, (g, w, h) => {
    g.fillStyle = '#101020'; rrect(g, 0, 0, w, h, 18); g.fill();
    if (!lit) return;
    const gr = g.createLinearGradient(0, 0, 0, h); gr.addColorStop(0, '#6b6bd8'); gr.addColorStop(1, '#ff8fa8'); g.fillStyle = gr; rrect(g, 6, 6, w - 12, h - 12, 14); g.fill();
    g.fillStyle = 'rgba(255,255,255,0.9)'; rrect(g, 14, 90, w - 28, 50, 10); g.fill();
    text(g, label, w / 2, 122, 18, { color: K.ink, align: 'center' });
  });
}

// colleagues' monitors: a dark editor or a bright chat, at a glance
export function codeTex(kind = 0) {
  return canvasTex(256, 150, (g, w, h) => {
    reseed(31 + kind);
    if (kind === 0) {
      g.fillStyle = '#23224a'; g.fillRect(0, 0, w, h);
      const cs = ['#ff9ab8', '#9fe6c4', '#ffd36e', '#b7a6ff', 'rgba(255,255,255,0.55)'];
      for (let y = 10; y < h - 6; y += 10) { let x = 10 + Math.floor(rnd() * 3) * 12; while (x < w - 30 && rnd() < 0.85) { const l = 10 + rnd() * 40; g.fillStyle = cs[Math.floor(rnd() * cs.length)]; g.fillRect(x, y, l, 5); x += l + 6; } }
    } else {
      g.fillStyle = '#f7f6ff'; g.fillRect(0, 0, w, h); g.fillStyle = '#4b46a8'; g.fillRect(0, 0, 54, h);
      for (let i = 0; i < 5; i++) { g.fillStyle = ['#ffb59a', '#bfe8d2', '#ffd36e', '#b7a6ff', '#bcd2ff'][i]; g.beginPath(); g.arc(74, 18 + i * 27, 9, 0, Math.PI * 2); g.fill(); g.fillStyle = 'rgba(47,43,92,0.35)'; g.fillRect(90, 12 + i * 27, 60 + rnd() * 90, 6); g.fillRect(90, 22 + i * 27, 30 + rnd() * 60, 4); }
    }
  });
}
