// After hours: hand-drawn canvas textures. Everything is drawn in the printed
// inks (see ink.js) so the ink pass maps it cleanly: paper, ink, navy, blue/ice,
// sodium/amber and one red.
import * as THREE from 'three';

export const K = {
  ink: '#16131c', navy: '#1f2b47', blue: '#3f7cc0', ice: '#a9d3ee', sodium: '#e8782a', amber: '#f5c27a', paper: '#f1e8d4', red: '#d2382f',
  grey: '#8f8a80', lgrey: '#c9c2b4', dgrey: '#4a4750',
};

let seed = 1234;
export const rnd = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
export const reseed = (s) => { seed = s; };

export function canvasTex(w, h, draw, { repeat = null, nearest = false, mip = true, flipX = false } = {}) {
  const c = document.createElement('canvas'); c.width = w; c.height = h;
  const g = c.getContext('2d'); draw(g, w, h);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  if (nearest) { t.magFilter = THREE.NearestFilter; t.minFilter = THREE.NearestFilter; t.generateMipmaps = false; }
  else if (!mip) { t.generateMipmaps = false; t.minFilter = THREE.LinearFilter; }
  if (repeat || flipX) { t.wrapS = t.wrapT = THREE.RepeatWrapping; }
  if (repeat) t.repeat.set(...repeat);
  if (flipX) { t.repeat.x = -Math.abs(t.repeat.x || 1); }
  t.userData.canvas = c; t.userData.ctx = g;
  return t;
}

// comic lettering: caps, a bold face, every letter nudged by hand
const FACE = '"Arial Black", "Helvetica Neue", "Nimbus Sans", "Liberation Sans", Arial, sans-serif';
const HAND = '"Comic Neue", "Chalkboard SE", "Marker Felt", "URW Gothic", "Nimbus Sans Narrow", "Arial Narrow", sans-serif';
export function letter(g, text, x, y, size, { color = K.ink, face = FACE, weight = '900', jitter = 0.06, spacing = 0.02, align = 'left', stroke = null, strokeW = 0, maxW = 0 } = {}) {
  g.save();
  g.font = `${weight} ${size}px ${face}`;
  g.textBaseline = 'alphabetic';
  const chars = [...text];
  const widths = chars.map(ch => g.measureText(ch).width + size * spacing);
  let total = widths.reduce((a, b) => a + b, 0);
  let sx = 1;
  if (maxW && total > maxW) { sx = maxW / total; }
  let cx = align === 'center' ? x - total * sx / 2 : align === 'right' ? x - total * sx : x;
  chars.forEach((ch, i) => {
    g.save();
    g.translate(cx + widths[i] * sx / 2, y + (rnd() - 0.5) * size * jitter);
    g.rotate((rnd() - 0.5) * jitter * 1.6);
    g.scale(sx, 1);
    if (stroke) { g.lineWidth = strokeW; g.strokeStyle = stroke; g.lineJoin = 'round'; g.strokeText(ch, -widths[i] / 2, 0); }
    g.fillStyle = color; g.fillText(ch, -widths[i] / 2 + size * spacing / 2, 0);
    g.restore();
    cx += widths[i] * sx;
  });
  g.restore();
}

// a wobbly hand-drawn line
export function scrawl(g, pts, { color = K.ink, width = 3, wobble = 1.5 } = {}) {
  g.save(); g.strokeStyle = color; g.lineWidth = width; g.lineCap = 'round'; g.lineJoin = 'round';
  g.beginPath();
  pts.forEach(([x, y], i) => { const px = x + (rnd() - 0.5) * wobble, py = y + (rnd() - 0.5) * wobble; i ? g.lineTo(px, py) : g.moveTo(px, py); });
  g.stroke(); g.restore();
}
function marker(g, x0, y0, x1, y1, color, width) {
  // a marker stroke between two points, slightly bowed
  const mx = (x0 + x1) / 2 + (rnd() - 0.5) * 6, my = (y0 + y1) / 2 + (rnd() - 0.5) * 6;
  g.save(); g.strokeStyle = color; g.lineWidth = width; g.lineCap = 'round';
  g.beginPath(); g.moveTo(x0, y0); g.quadraticCurveTo(mx, my, x1, y1); g.stroke(); g.restore();
}

// ---------------------------------------------------------------- surfaces
export function carpetTex() {
  return canvasTex(128, 128, (g, w, h) => {
    g.fillStyle = '#3a4152'; g.fillRect(0, 0, w, h);
    for (let i = 0; i < 900; i++) { g.fillStyle = rnd() < 0.5 ? 'rgba(20,20,35,0.25)' : 'rgba(120,130,150,0.12)'; g.fillRect(rnd() * w, rnd() * h, 1, 1); }
    g.fillStyle = 'rgba(15,15,25,0.5)'; g.fillRect(0, 0, w, 2); g.fillRect(0, 0, 2, h); // tile seams
  }, { repeat: [18, 22] });
}
export function ceilingTex() {
  return canvasTex(64, 64, (g, w, h) => {
    g.fillStyle = '#cfc8b8'; g.fillRect(0, 0, w, h);
    for (let i = 0; i < 160; i++) { g.fillStyle = 'rgba(60,55,50,0.18)'; g.fillRect(rnd() * w, rnd() * h, 1, 1); } // fissured tile
    g.fillStyle = '#6d6a66'; g.fillRect(0, 0, w, 3); g.fillRect(0, 0, 3, h); // grid T-bar
  }, { repeat: [16, 19] });
}
export function wallTex() {
  return canvasTex(64, 64, (g, w, h) => {
    g.fillStyle = '#ddd5c4'; g.fillRect(0, 0, w, h);
    for (let i = 0; i < 80; i++) { g.fillStyle = 'rgba(70,60,50,0.06)'; g.fillRect(rnd() * w, rnd() * h, 2, 2); }
  }, { repeat: [6, 2] });
}
export function laminateTex() {
  return canvasTex(64, 32, (g, w, h) => {
    g.fillStyle = '#d9d2c3'; g.fillRect(0, 0, w, h);
    for (let i = 0; i < 14; i++) { g.fillStyle = 'rgba(90,80,70,0.08)'; g.fillRect(0, rnd() * h, w, 1); }
  });
}
// divider fabric: the way an inker draws cloth, with scattered tick marks
export function fabricTex() {
  reseed(31);
  return canvasTex(128, 64, (g, w, h) => {
    g.fillStyle = '#857f74'; g.fillRect(0, 0, w, h);
    g.strokeStyle = 'rgba(22,19,28,0.55)'; g.lineWidth = 2; g.lineCap = 'round';
    for (let i = 0; i < 26; i++) { const x = rnd() * w, y = rnd() * h; g.beginPath(); g.moveTo(x, y); g.lineTo(x + 3, y - 5); g.stroke(); }
    g.fillStyle = 'rgba(22,19,28,0.35)'; g.fillRect(0, h - 3, w, 3); // seam
  }, { repeat: [10, 1] });
}

// ---------------------------------------------------------------- the city
// One panorama on a cylinder segment outside the glass (see set.js for the
// mapping). Canvas x: ~0.05-0.48 shows through the left glass, ~0.48-0.82
// through the far glass, straight ahead is ~0.74. The horizon (eye level) is at
// mid-height; only ~0.25-0.72 of the height is ever seen. Flat graphic layers:
// haze-lit sky, a big moon, far towers, near towers with lit windows, our own
// company's billboard, and one office across the street where someone else is
// also still working.
export const CITY = { W: 3072, H: 896, moon: [0.6, 0.335], beacon: [0.5425, 0.3], other: [0.7, 0.5] };
export function cityTex(tod = 'night') {
  return canvasTex(CITY.W, CITY.H, (g) => drawCity(g, CITY.W, CITY.H, tod), { flipX: true, mip: true });
}
export function drawCity(g, W, H, tod = 'night') {
  reseed(77);
  const hz = H * 0.5;
  const skies = {
    night: ['#121a33', '#1f2b47', '#33405f', '#a04a3a', '#e8782a'],
    evening: ['#1f2b47', '#4a3a6a', '#8a4a5a', '#c4603a', '#f5c27a'],
    dawn: ['#3a4a78', '#6a6a98', '#a88aa0', '#e8a07a', '#f5d8a8'],
    day: ['#7fa8cc', '#9cc4e4', '#b8d8ee', '#d8e4ea', '#f1e8d4'],
  };
  const sk = skies[tod] || skies.night;
  const dark = tod === 'night' || tod === 'evening';
  const gr = g.createLinearGradient(0, H * 0.2, 0, hz + H * 0.04);
  [0, 0.35, 0.65, 0.88, 1].forEach((k, i) => gr.addColorStop(k, sk[i]));
  g.fillStyle = sk[0]; g.fillRect(0, 0, W, H * 0.2);
  g.fillStyle = gr; g.fillRect(0, H * 0.2, W, hz + H * 0.04 - H * 0.2);
  g.fillStyle = sk[4]; g.fillRect(0, hz + H * 0.04, W, H);
  // the moon, with a cloud across it
  if (dark) {
    const [mx, my] = [CITY.moon[0] * W, CITY.moon[1] * H];
    g.fillStyle = K.paper; g.beginPath(); g.arc(mx, my, 30, 0, Math.PI * 2); g.fill();
    g.fillStyle = 'rgba(31,43,71,0.3)'; [[8, -6, 7], [-11, 8, 5], [10, 12, 4], [-4, -13, 3]].forEach(([x, y, r]) => { g.beginPath(); g.arc(mx + x, my + y, r, 0, Math.PI * 2); g.fill(); });
    g.fillStyle = sk[1]; g.fillRect(mx - 80, my + 8, 130, 6); g.fillRect(mx - 30, my + 17, 120, 5); g.fillRect(mx + 20, my - 22, 90, 4);
  }
  // far towers: one flat tone, low on the horizon
  let x = 0;
  g.fillStyle = dark ? '#2f4168' : '#a8b6c4';
  while (x < W) { const bw = 40 + rnd() * 90, bh = H * (0.03 + rnd() * 0.09); g.fillRect(x, hz - bh, bw, H); if (rnd() < 0.3) g.fillRect(x + bw * 0.45, hz - bh - 26, 4, 26); x += bw + rnd() * 14; }
  // mid towers: navy, lit windows
  const tower = (x, bw, top, fill, winP, crown) => {
    g.fillStyle = fill; g.fillRect(x, top, bw, H);
    if (crown === 1) { g.fillRect(x + bw * 0.18, top - 22, bw * 0.64, 22); g.fillRect(x + bw * 0.4, top - 60, bw * 0.2, 40); }
    if (crown === 2) { g.beginPath(); g.moveTo(x, top); g.lineTo(x + bw / 2, top - bw * 0.5); g.lineTo(x + bw, top); g.fill(); }
    for (let wy = top + 10; wy < H * 0.8; wy += 13) for (let wx = x + 7; wx < x + bw - 10; wx += 12) {
      const r = rnd();
      if (dark && r < winP) { g.fillStyle = rnd() < 0.78 ? K.amber : K.ice; g.fillRect(wx, wy, 6, 7); }
      else if (!dark && r < 0.5) { g.fillStyle = 'rgba(30,40,60,0.3)'; g.fillRect(wx, wy, 6, 7); }
    }
  };
  x = -30;
  while (x < W) { const bw = 70 + rnd() * 120; tower(x, bw, hz - H * (0.03 + rnd() * 0.08), dark ? K.navy : '#8a98aa', 0.12, rnd() < 0.25 ? 1 : rnd() < 0.15 ? 2 : 0); x += bw + 10 + rnd() * 40; }
  // near towers: ink, the big shapes that frame the view
  const near = [[0.06, 0.07, 0.36], [0.2, 0.06, 0.42], [0.33, 0.05, 0.44], [0.52, 0.045, 0.32], [0.655, 0.03, 0.43], [0.79, 0.05, 0.4], [0.9, 0.06, 0.42]];
  near.forEach(([fx, fw, fy], i) => tower(fx * W, fw * W, fy * H, dark ? K.ink : '#5a5860', 0.1, i === 3 ? 0 : i % 3 === 0 ? 1 : 0));
  // the tallest one carries the aircraft beacon (a mesh in set.js) on a mast
  g.fillStyle = dark ? K.ink : '#5a5860'; g.fillRect(CITY.beacon[0] * W - 2, CITY.beacon[1] * H, 5, 0.32 * H - CITY.beacon[1] * H + 4);

  // our own company's billboard on a roof across the way
  const bx = 0.2 * W + 10, by = 0.42 * H - 92;
  g.fillStyle = dark ? K.ink : '#5a5860'; g.fillRect(bx + 20, by + 60, 6, 40); g.fillRect(bx + 150, by + 60, 6, 40);
  g.fillStyle = dark ? K.amber : K.paper; g.fillRect(bx, by, 180, 62);
  letter(g, 'SYNRGY', bx + 90, by + 30, 26, { align: 'center', color: K.ink, jitter: 0.02 });
  letter(g, "WE'RE HIRING!", bx + 90, by + 54, 17, { align: 'center', color: K.red, jitter: 0.03 });
  // the office across the street: one lit floor, someone hunched at a desk. same.
  const ox = CITY.other[0] * W, oy = CITY.other[1] * H, ow = 260;
  g.fillStyle = dark ? '#221d2c' : '#4a4750'; g.fillRect(ox, oy - 110, ow, H);
  for (let fy = oy - 100; fy < H; fy += 30) for (let fx = ox + 8; fx < ox + ow - 16; fx += 24) { g.fillStyle = dark ? '#2c2740' : '#6a6870'; g.fillRect(fx, fy, 18, 20); }
  if (dark) {
    const ly = oy - 12;
    g.fillStyle = K.ice; g.fillRect(ox + 8, ly, ow - 22, 22);
    g.fillStyle = '#221d2c'; for (let fx = ox + 8; fx < ox + ow - 16; fx += 24) g.fillRect(fx + 18, ly, 6, 22);
    const gx = ox + 128;
    g.fillStyle = K.ink; g.beginPath(); g.arc(gx, ly + 8, 4, 0, Math.PI * 2); g.fill();
    g.fillRect(gx - 5, ly + 11, 10, 11); g.fillRect(gx + 7, ly + 13, 14, 3);
    g.fillStyle = K.blue; g.fillRect(gx + 11, ly + 5, 8, 7);
  }
  // a crane, because there is always a crane
  g.strokeStyle = dark ? K.ink : '#4a4750'; g.lineWidth = 4;
  const cx = 0.6 * W + 140, cy = 0.36 * H;
  g.beginPath(); g.moveTo(cx, hz); g.lineTo(cx, cy); g.moveTo(cx - 70, cy + 4); g.lineTo(cx + 200, cy + 4); g.stroke();
  g.lineWidth = 2; for (let i = 0; i < 9; i++) { g.beginPath(); g.moveTo(cx - 5, cy + 18 + i * 19); g.lineTo(cx + 5, cy + 28 + i * 19); g.stroke(); }
  for (let i = 0; i < 9; i++) { g.beginPath(); g.moveTo(cx + 10 + i * 20, cy + 4); g.lineTo(cx + 20 + i * 20, cy - 6); g.stroke(); }
  g.beginPath(); g.moveTo(cx + 170, cy + 4); g.lineTo(cx + 170, cy + 70); g.stroke();
  g.fillStyle = dark ? K.ink : '#4a4750'; g.fillRect(cx + 160, cy + 70, 20, 12);
  // street level far below: sodium glow, lamps, a few cars
  if (dark) {
    const sg = g.createLinearGradient(0, H * 0.6, 0, H);
    sg.addColorStop(0, 'rgba(232,120,42,0)'); sg.addColorStop(1, 'rgba(232,120,42,0.85)');
    g.fillStyle = sg; g.fillRect(0, H * 0.6, W, H * 0.4);
    for (let i = 0; i < 160; i++) { g.fillStyle = rnd() < 0.75 ? K.amber : K.paper; g.fillRect(rnd() * W, H * 0.66 + rnd() * H * 0.3, 4, 3); }
  }
}

// ---------------------------------------------------------------- props
export function whiteboardTex() {
  reseed(5);
  return canvasTex(1024, 620, (g, w, h) => {
    g.fillStyle = '#f4efe2'; g.fillRect(0, 0, w, h);
    // ghosts of erased meetings: grey smears
    for (let i = 0; i < 9; i++) {
      g.save(); g.globalAlpha = 0.16 + rnd() * 0.12; g.strokeStyle = '#7a8090'; g.lineWidth = 26 + rnd() * 30; g.lineCap = 'round';
      const x = rnd() * w, y = 120 + rnd() * (h - 160);
      g.beginPath(); g.moveTo(x, y); g.bezierCurveTo(x + 60, y - 30, x + 120, y + 30, x + 200 + rnd() * 120, y - 10); g.stroke(); g.restore();
    }
    letter(g, 'Q3: AI EVERYTHING', 40, 92, 74, { color: K.blue, face: HAND, weight: '700', jitter: 0.1, maxW: 700 });
    marker(g, 36, 112, 700, 106, K.blue, 6);
    // the roadmap: boxes, arrows, a launch with a nervous tick
    const box = (x, y, bw, bh, label, col) => {
      g.save(); g.strokeStyle = col; g.lineWidth = 6; g.lineJoin = 'round';
      g.beginPath(); g.moveTo(x, y); g.lineTo(x + bw + 3, y - 2); g.lineTo(x + bw, y + bh + 2); g.lineTo(x - 2, y + bh); g.closePath(); g.stroke(); g.restore();
      letter(g, label, x + bw / 2, y + bh * 0.68, 38, { color: col, face: HAND, weight: '700', align: 'center', jitter: 0.12, maxW: bw - 16 });
    };
    const arrow = (x0, y0, x1, y1, col) => { marker(g, x0, y0, x1, y1, col, 5); const a = Math.atan2(y1 - y0, x1 - x0); marker(g, x1, y1, x1 - 22 * Math.cos(a - 0.5), y1 - 22 * Math.sin(a - 0.5), col, 5); marker(g, x1, y1, x1 - 22 * Math.cos(a + 0.5), y1 - 22 * Math.sin(a + 0.5), col, 5); };
    box(50, 190, 170, 80, 'MVP', K.ink);
    arrow(228, 230, 300, 230, K.ink);
    box(310, 190, 190, 80, 'BETA', K.ink);
    arrow(508, 230, 580, 232, K.ink);
    box(590, 180, 270, 96, 'LAUNCH', K.red);
    // the tick and the question mark
    scrawl(g, [[875, 210], [895, 238], [935, 168]], { color: K.red, width: 8, wobble: 2 });
    letter(g, '?', 945, 250, 70, { color: K.red, face: HAND, weight: '700' });
    // half-erased: a band wiped through the middle
    g.save(); g.globalAlpha = 0.85; g.fillStyle = '#f4efe2';
    g.beginPath(); g.moveTo(240, 300); g.bezierCurveTo(400, 270, 640, 330, 880, 300); g.lineTo(880, 420); g.bezierCurveTo(600, 440, 420, 400, 230, 430); g.closePath(); g.fill(); g.restore();
    g.save(); g.globalAlpha = 0.25; g.strokeStyle = '#7a8090'; g.lineWidth = 50; g.lineCap = 'round'; g.beginPath(); g.moveTo(260, 360); g.bezierCurveTo(450, 330, 650, 400, 860, 350); g.stroke(); g.restore();
    letter(g, 'synergy!!', 60, 360, 46, { color: K.blue, face: HAND, weight: '700', jitter: 0.14 });
    g.save(); g.strokeStyle = K.blue; g.lineWidth = 4; g.beginPath(); g.ellipse(160, 345, 120, 40, -0.05, 0, Math.PI * 2); g.stroke(); g.restore();
    letter(g, 'Q4: ???', 60, 470, 56, { color: K.ink, face: HAND, weight: '700', jitter: 0.12 });
    letter(g, '(hire 10x devs)', 300, 468, 34, { color: K.ink, face: HAND, weight: '700', jitter: 0.12 });
    scrawl(g, [[296, 455], [560, 452]], { color: K.red, width: 5 }); // crossed out
    letter(g, 'use AI', 600, 470, 38, { color: K.red, face: HAND, weight: '700', jitter: 0.12 });
    // a sad face and the corner warning
    g.save(); g.strokeStyle = K.ink; g.lineWidth = 4; g.beginPath(); g.arc(880, 520, 40, 0, Math.PI * 2); g.stroke();
    g.fillStyle = K.ink; g.fillRect(864, 506, 6, 8); g.fillRect(890, 506, 6, 8);
    g.beginPath(); g.arc(880, 548, 16, Math.PI * 1.15, Math.PI * 1.85); g.stroke(); g.restore();
    letter(g, 'DO NOT ERASE', 60, 585, 30, { color: K.red, face: HAND, weight: '700', jitter: 0.1 });
    // tray shadow
    g.fillStyle = 'rgba(40,40,50,0.25)'; g.fillRect(0, h - 10, w, 10);
  });
}

export function posterTex() {
  reseed(9);
  return canvasTex(540, 742, (g, w, h) => {
    g.fillStyle = K.ink; g.fillRect(0, 0, w, h);
    g.fillStyle = K.paper; g.fillRect(16, 16, w - 32, h - 32);
    // the stock photo: sunset over a summit, four silhouettes holding hands
    const px = 38, py = 38, pw = w - 76, ph = 420;
    g.fillStyle = K.amber; g.fillRect(px, py, pw, ph);
    g.fillStyle = K.sodium; g.beginPath(); g.arc(px + pw / 2, py + ph * 0.62, 100, Math.PI, 0); g.fill();
    for (let i = 0; i < 6; i++) { g.fillStyle = K.amber; g.fillRect(px, py + ph * 0.45 + i * 17, pw, 4 + i * 1.5); }
    g.fillStyle = K.ink;
    g.beginPath(); g.moveTo(px, py + ph); g.lineTo(px, py + ph * 0.8); g.lineTo(px + pw * 0.3, py + ph * 0.66); g.lineTo(px + pw * 0.55, py + ph * 0.6); g.lineTo(px + pw * 0.8, py + ph * 0.7); g.lineTo(px + pw, py + ph * 0.64); g.lineTo(px + pw, py + ph); g.fill();
    const base = py + ph * 0.6, xs = [0.36, 0.46, 0.56, 0.66];
    xs.forEach((f, i) => {
      const x = px + pw * f, y = base - 3;
      g.beginPath(); g.arc(x, y - 50, 9, 0, Math.PI * 2); g.fill();
      g.fillRect(x - 7, y - 41, 14, 30); g.fillRect(x - 7, y - 12, 6, 18); g.fillRect(x + 1, y - 12, 6, 18);
      if (i < xs.length - 1) { g.save(); g.lineWidth = 4; g.strokeStyle = K.ink; g.beginPath(); g.moveTo(x + 6, y - 36); g.lineTo(x + pw * 0.05, y - 54); g.lineTo(x + pw * 0.1 - 6, y - 36); g.stroke(); g.restore(); }
    });
    g.lineWidth = 6; g.strokeStyle = K.ink; g.strokeRect(px, py, pw, ph);
    letter(g, "WE'RE A", w / 2, 540, 64, { align: 'center', jitter: 0.04 });
    letter(g, 'FAMILY', w / 2, 624, 92, { align: 'center', jitter: 0.04, color: K.red });
    letter(g, '*not legally binding', w / 2, 668, 26, { align: 'center', jitter: 0.02, weight: '700' });
    letter(g, 'SYNRGY', w / 2, 704, 22, { align: 'center', jitter: 0, weight: '900', color: K.blue });
    // somebody's sticky note, slapped over the sunset
    g.save(); g.translate(352, 352); g.rotate(0.12);
    g.fillStyle = K.paper; g.fillRect(-4, -4, 176, 112); g.fillStyle = K.amber; g.fillRect(0, 0, 168, 104);
    g.fillStyle = 'rgba(0,0,0,0.12)'; g.fillRect(0, 0, 168, 12);
    letter(g, 'DYS-', 84, 50, 40, { align: 'center', face: HAND, weight: '700', jitter: 0.1 });
    letter(g, 'FUNCTIONAL', 84, 90, 30, { align: 'center', face: HAND, weight: '700', jitter: 0.1, maxW: 156 });
    g.restore();
  });
}

export function clockTex() {
  return canvasTex(256, 256, (g) => {
    g.fillStyle = K.paper; g.beginPath(); g.arc(128, 128, 126, 0, Math.PI * 2); g.fill();
    g.fillStyle = K.ink;
    for (let i = 0; i < 60; i++) {
      const a = i / 60 * Math.PI * 2, big = i % 5 === 0;
      g.save(); g.translate(128, 128); g.rotate(a); g.fillRect(-(big ? 4 : 1.5), -118, big ? 8 : 3, big ? 18 : 8); g.restore();
    }
    [['12', 0], ['3', 3], ['6', 6], ['9', 9]].forEach(([s, h]) => { const a = h / 12 * Math.PI * 2; letter(g, s, 128 + Math.sin(a) * 78, 128 - Math.cos(a) * 78 + 14, 40, { align: 'center', jitter: 0 }); });
    letter(g, 'SYNRGY', 128, 178, 14, { align: 'center', jitter: 0, color: K.blue });
  });
}

export function stickyTex(color, lines, size = 20) {
  return canvasTex(96, 96, (g) => {
    g.fillStyle = color; g.fillRect(0, 0, 96, 96);
    g.fillStyle = 'rgba(0,0,0,0.12)'; g.fillRect(0, 0, 96, 10);
    lines.forEach((l, i) => letter(g, l, 8, 30 + i * (size + 4), size, { face: HAND, weight: '700', jitter: 0.12, maxW: 82 }));
  });
}

export function pizzaTex(top = false) {
  reseed(top ? 21 : 22);
  return canvasTex(256, 256, (g, w, h) => {
    g.fillStyle = '#d9c09a'; g.fillRect(0, 0, w, h);
    g.strokeStyle = 'rgba(90,60,30,0.35)'; g.lineWidth = 3; g.strokeRect(10, 10, w - 20, h - 20);
    g.fillStyle = K.red; g.beginPath(); g.arc(w / 2, h / 2 - 10, 62, 0, Math.PI * 2); g.fill();
    g.fillStyle = K.paper; g.beginPath(); g.arc(w / 2, h / 2 - 10, 50, 0, Math.PI * 2); g.fill();
    // a moustached chef, two strokes
    g.fillStyle = K.ink; g.beginPath(); g.ellipse(w / 2 - 14, h / 2 - 2, 14, 5, 0.3, 0, Math.PI * 2); g.ellipse(w / 2 + 14, h / 2 - 2, 14, 5, -0.3, 0, Math.PI * 2); g.fill();
    g.fillRect(w / 2 - 14, h / 2 - 28, 5, 7); g.fillRect(w / 2 + 9, h / 2 - 28, 5, 7);
    letter(g, 'PIZZA', w / 2, h - 50, 40, { align: 'center', color: K.red, jitter: 0.03 });
    // grease
    g.fillStyle = 'rgba(140,90,30,0.4)'; g.beginPath(); g.arc(60, 200, 22, 0, Math.PI * 2); g.fill(); g.beginPath(); g.arc(200, 60, 14, 0, Math.PI * 2); g.fill();
  });
}

export function balloonTex() {
  reseed(3);
  return canvasTex(256, 128, (g, w, h) => {
    g.fillStyle = K.red; g.fillRect(0, 0, w, h);
    letter(g, 'HAPPY', w * 0.25, h * 0.48, 26, { align: 'center', color: K.paper, jitter: 0.08 });
    letter(g, 'B-DAY', w * 0.25, h * 0.7, 26, { align: 'center', color: K.paper, jitter: 0.08 });
    letter(g, 'GARY!', w * 0.75, h * 0.6, 28, { align: 'center', color: K.paper, jitter: 0.08 });
    g.fillStyle = 'rgba(255,255,255,0.5)'; g.beginPath(); g.ellipse(w * 0.62, h * 0.25, 10, 5, -0.5, 0, Math.PI * 2); g.fill();
  });
}

export function wetFloorTex() {
  return canvasTex(128, 192, (g, w, h) => {
    g.fillStyle = K.amber; g.fillRect(0, 0, w, h);
    g.fillStyle = K.ink; g.fillRect(0, 0, w, 6); g.fillRect(0, h - 6, w, 6);
    // the slipping man
    g.save(); g.translate(w / 2, 96); g.lineWidth = 7; g.strokeStyle = K.ink; g.lineCap = 'round';
    g.beginPath(); g.arc(-18, -38, 9, 0, Math.PI * 2); g.fillStyle = K.ink; g.fill();
    g.beginPath(); g.moveTo(-14, -26); g.lineTo(6, 2); g.lineTo(30, -6); g.moveTo(6, 2); g.lineTo(-6, 22); g.moveTo(-10, -14); g.lineTo(-34, -6); g.moveTo(-6, -18); g.lineTo(18, -30); g.stroke();
    g.restore();
    g.fillStyle = K.ink; g.fillRect(14, 124, 100, 4);
    letter(g, 'CAUTION', w / 2, 152, 24, { align: 'center', jitter: 0.03 });
    letter(g, 'WET FLOOR', w / 2, 176, 18, { align: 'center', jitter: 0.03 });
  });
}

export function cupTex() {
  return canvasTex(128, 64, (g, w, h) => {
    g.fillStyle = K.paper; g.fillRect(0, 0, w, h);
    g.fillStyle = K.blue; for (let x = 0; x < w; x += 16) { g.fillRect(x, 6, 10, 4); g.fillRect(x + 4, 52, 10, 4); }
    letter(g, 'WE ARE HAPPY', w / 2, 28, 11, { align: 'center', color: K.blue, jitter: 0.02 });
    letter(g, 'TO SERVE YOU', w / 2, 42, 11, { align: 'center', color: K.blue, jitter: 0.02 });
  });
}
export function canTex(base, stripe, text) {
  return canvasTex(64, 64, (g, w, h) => {
    g.fillStyle = base; g.fillRect(0, 0, w, h);
    g.fillStyle = stripe; g.fillRect(0, 20, w, 18);
    letter(g, text, w / 2, 35, 14, { align: 'center', color: K.paper, jitter: 0.02 });
    g.fillStyle = 'rgba(255,255,255,0.35)'; g.fillRect(8, 0, 4, h);
  });
}

// a printed memo: lines of [text, size, colour], spaced by their own size
export function memoTex(lines, { bg = K.paper, w = 512, h = 512, face = FACE, top = 0 } = {}) {
  return canvasTex(w, h, (g) => {
    g.fillStyle = bg; g.fillRect(0, 0, w, h);
    let y = top || 16;
    lines.forEach(([t, sz, c, f]) => { y += sz * 1.08; if (t) letter(g, t, w / 2, y, sz, { align: 'center', color: c || K.ink, face: f || face, weight: f ? '700' : '900', jitter: f ? 0.1 : 0.04, maxW: w - 30 }); y += sz * 0.18; });
  });
}

export function signTex(lines, { bg = K.paper, fg = K.ink, w = 256, h = 180, size = 26 } = {}) {
  return canvasTex(w, h, (g) => {
    g.fillStyle = bg; g.fillRect(0, 0, w, h);
    lines.forEach(([t, s, c], i) => letter(g, t, w / 2, 40 + i * (size + 10), s || size, { align: 'center', color: c || fg, jitter: 0.05, maxW: w - 20 }));
  });
}

// the narration caption: an amber box with an inked border and hand lettering
export function drawCaption(t, text) {
  t.colorSpace = THREE.NoColorSpace; // composited raw by the ink pass, like the palette
  const c = t.image, g = c.getContext('2d'), w = c.width, h = c.height;
  g.clearRect(0, 0, w, h);
  g.fillStyle = K.ink; g.fillRect(0, 0, w, h);
  g.fillStyle = K.amber; g.fillRect(5, 5, w - 10, h - 10);
  reseed(text.length * 13);
  letter(g, text, w / 2, h * 0.68, h * 0.5, { align: 'center', jitter: 0.05, maxW: w - 30 });
  t.needsUpdate = true;
}

// the frosted door: drawn per frame while somebody is behind it
export function doorGlassCanvas() {
  const c = document.createElement('canvas'); c.width = 256; c.height = 560;
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.generateMipmaps = false; t.minFilter = THREE.LinearFilter;
  return t;
}
// the door's company lettering
export function drawDoorGlass(t, { glow = '#f5c27a', who = null } = {}) {
  const c = t.image, g = c.getContext('2d'), w = c.width, h = c.height;
  g.fillStyle = glow; g.fillRect(0, 0, w, h);
  // frosting: brighter where the corridor light is, darker at the rim
  const gr = g.createRadialGradient(w / 2, h * 0.42, 30, w / 2, h * 0.42, h * 0.7);
  gr.addColorStop(0, 'rgba(255,240,210,0.3)'); gr.addColorStop(1, 'rgba(120,70,30,0.4)');
  g.fillStyle = gr; g.fillRect(0, 0, w, h);
  if (who) drawCleaner(g, who.x * w, h, who);
  // painted to read from inside (mirrored lettering, true to life, would look like a mistake)
  g.save();
  reseed(41);
  letter(g, 'SYNRGY', w / 2, 134, 46, { align: 'center', color: K.ink, jitter: 0.02 });
  letter(g, 'FLOOR 14', w / 2, 170, 22, { align: 'center', color: K.ink, jitter: 0.02 });
  g.restore();
  t.needsUpdate = true;
}

// The cleaner, in silhouette on the frosted glass, side on. Drawn with round-capped
// strokes for limbs so the shape reads as a person: cap with a brim, ponytail,
// tunic, a stride, and the tools: the cart with the mop in its bucket, the mop held
// upright while knocking, or the vacuum wand.
function drawCleaner(g, x, h, { pose = 'walk', phase = 0, dir = 1, tool = 'cart' }) {
  const u = h / 560;
  const walking = pose === 'walk';
  const s = walking ? Math.sin(phase) : 0;
  const bob = walking ? Math.abs(Math.cos(phase)) * 4 : 0;
  g.save(); g.translate(x, h - 6); g.scale(dir * u, u);
  const ink = 'rgba(22,19,28,0.93)';
  g.fillStyle = ink; g.strokeStyle = ink; g.lineCap = 'round'; g.lineJoin = 'round';
  const limb = (pts, wdt) => { g.lineWidth = wdt; g.beginPath(); pts.forEach(([px, py], i) => (i ? g.lineTo(px, py) : g.moveTo(px, py))); g.stroke(); };
  const disc = (px, py, r) => { g.beginPath(); g.arc(px, py, r, 0, Math.PI * 2); g.fill(); };
  // legs (back one first), knees bending with the stride, shoes pointing forward
  for (const k of [-1, 1]) {
    const f = k * s;
    const ax = f * 30, kx = 8 + f * 18;
    limb([[k * 7, -232 - bob], [kx, -120 - bob * 0.5], [ax, -16]], 40);
    g.beginPath(); g.ellipse(ax + 12, -10, 26, 12, 0, 0, Math.PI * 2); g.fill();
  }
  // tunic: shoulders to a slightly flared hem; a hunch in the back
  g.beginPath();
  g.moveTo(-32, -384 - bob); g.quadraticCurveTo(-52, -320 - bob, -50, -176 - bob);
  g.lineTo(54, -176 - bob); g.quadraticCurveTo(50, -300 - bob, 36, -382 - bob); g.closePath(); g.fill();
  // neck, head, cap with brim, ponytail
  limb([[2, -384 - bob], [6, -400 - bob]], 16);
  disc(6, -426 - bob, 25);
  g.beginPath(); g.ellipse(4, -440 - bob, 28, 16, 0, Math.PI, 0); g.fill();
  g.beginPath(); g.moveTo(22, -442 - bob); g.quadraticCurveTo(48, -440 - bob, 52, -432 - bob); g.lineTo(22, -432 - bob); g.fill();
  g.beginPath(); g.moveTo(-18, -432 - bob); g.quadraticCurveTo(-46, -414 - bob + s * 6, -40, -386 - bob + s * 6); g.quadraticCurveTo(-28, -404 - bob, -20, -418 - bob); g.fill();
  if (pose === 'tap') {
    // the mop, held upright in the back hand, its head splayed on the floor
    limb([[-26, -372], [-40, -300], [-28, -262]], 20);
    g.lineWidth = 8; g.beginPath(); g.moveTo(-34, -560); g.lineTo(-44, -40); g.stroke();
    g.lineWidth = 5; for (let i = -5; i <= 5; i++) { g.beginPath(); g.moveTo(-44, -46); g.quadraticCurveTo(-44 + i * 4, -24, -44 + i * 7 + Math.sin(i) * 3, -4); g.stroke(); }
    // the knocking arm: up, fist to the glass, knuckles tapping
    const tap = Math.sin(phase * 3) * 6;
    limb([[30, -372], [70, -340], [86 + tap * 0.3, -398 + tap]], 20);
    disc(90 + tap * 0.3, -404 + tap, 13);
    // the cart parked behind, handle towards her
    cart(g, -250, limb, disc);
  } else if (tool === 'vacuum') {
    limb([[28, -372], [62, -318], [92, -280]], 20);
    limb([[18, -370], [50, -322], [84, -288]], 18);
    g.lineWidth = 9; g.beginPath(); g.moveTo(92, -282); g.lineTo(212 + s * 20, -14); g.stroke();
    g.fillRect(196 + s * 20, -20, 70, 16);
    // canister on the floor behind, hose to the wand
    g.beginPath(); g.ellipse(-130, -42, 56, 40, 0, 0, Math.PI * 2); g.fill(); disc(-168, -10, 12); disc(-92, -10, 12);
    g.lineWidth = 8; g.beginPath(); g.moveTo(-84, -60); g.bezierCurveTo(-30, -120, 40, -150, 92, -278); g.stroke();
  } else {
    // pushing the cart: both arms forward to the handle
    limb([[24, -370], [56, -310], [86, -250]], 18);
    limb([[34, -374], [66, -312], [92, -246]], 20);
    cart(g, 92, limb, disc);
  }
  g.restore();
}
// the cart: handle, body, a bin bag bulging, the bucket with the mop standing in it
function cart(g, x0, limb, disc) {
  limb([[x0, -262], [x0, -120]], 8);
  g.fillRect(x0 + 4, -200, 150, 152);
  g.beginPath(); g.ellipse(x0 + 112, -206, 46, 28, 0, Math.PI, 0); g.fill();         // bin bag
  g.fillRect(x0 + 14, -228, 56, 30);                                                // bucket
  g.lineWidth = 7; g.beginPath(); g.moveTo(x0 + 42, -226); g.lineTo(x0 + 18, -500); g.stroke(); // mop handle
  g.fillRect(x0 + 120, -246, 14, 40); g.fillRect(x0 + 116, -256, 22, 12);            // spray bottle
  disc(x0 + 30, -22, 18); disc(x0 + 132, -22, 18);
}
