// Co-working: canvas textures. Drawn in plain colours; the print pass (riso.js) separates
// them into pink, blue and yellow, so keep values clear and lettering big and bold.
import * as THREE from 'three';

export function mulberry(a) { return () => { a |= 0; a = a + 0x6D2B79F5 | 0; let t = Math.imul(a ^ a >>> 15, 1 | a); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; }; }
const rnd = mulberry(2031);

export function canvasTex(w, h, draw, { repeat = null, mip = true } = {}) {
  const c = document.createElement('canvas'); c.width = w; c.height = h;
  const g = c.getContext('2d'); draw(g, w, h);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  if (!mip) { t.generateMipmaps = false; t.minFilter = THREE.LinearFilter; }
  if (repeat) { t.wrapS = t.wrapT = THREE.RepeatWrapping; t.repeat.set(...repeat); }
  t.userData.ctx = g; t.userData.canvas = c;
  return t;
}
export function redraw(t, draw) { const g = t.userData.ctx, c = t.userData.canvas; draw(g, c.width, c.height); t.needsUpdate = true; }

export const BOLD = '"Arial Black", "Helvetica Neue", "Nimbus Sans", "Liberation Sans", Arial, sans-serif';
export const HAND = '"Comic Neue", "Chalkboard SE", "Marker Felt", "URW Gothic", "Nimbus Sans Narrow", "Arial Narrow", sans-serif';
export const MARKER = { blue: '#1d3f9a', pink: '#e0247a', black: '#262338', green: '#1f7a46', red: '#d0342c' };

// hand lettering: each letter nudged a little
export function letter(g, text, x, y, size, { color = '#222', face = BOLD, weight = '900', jitter = 0.05, align = 'left', maxW = 0 } = {}) {
  g.save();
  g.font = `${weight} ${size}px ${face}`; g.fillStyle = color; g.textBaseline = 'alphabetic';
  let w = g.measureText(text).width;
  let s = 1; if (maxW && w > maxW) { s = maxW / w; w = maxW; }
  let cx = align === 'center' ? x - w / 2 : align === 'right' ? x - w : x;
  for (const ch of text) {
    const cw = g.measureText(ch).width * s;
    g.save(); g.translate(cx + cw / 2, y + (rnd() - 0.5) * size * jitter); g.rotate((rnd() - 0.5) * jitter * 1.4); g.scale(s, 1);
    g.fillText(ch, -cw / 2 / s, 0); g.restore();
    cx += cw;
  }
  g.restore();
}

// old London stock brick: warm, uneven, soot at the top, lime mortar
export function brickTex(seed = 3, paint = 0) {
  const r = mulberry(seed);
  return canvasTex(512, 512, (g, w, h) => {
    g.fillStyle = '#d9c7ae'; g.fillRect(0, 0, w, h);
    const bw = 64, bh = 24, jt = 4;
    for (let row = 0; row < h / bh; row++) for (let c = -1; c < w / bw + 1; c++) {
      const x = c * bw + (row % 2 ? bw / 2 : 0), y = row * bh;
      const k = r();
      const base = k < 0.15 ? [150, 70, 52] : k < 0.3 ? [196, 120, 78] : k < 0.38 ? [120, 70, 66] : [176, 86, 60];
      const v = 0.85 + r() * 0.25;
      g.fillStyle = `rgb(${base.map(q => Math.min(255, q * v | 0)).join(',')})`;
      g.fillRect(x + jt / 2, y + jt / 2, bw - jt, bh - jt);
      // pits and lime splashes
      for (let i = 0; i < 10; i++) { g.fillStyle = r() < 0.6 ? 'rgba(60,25,20,0.35)' : 'rgba(235,220,195,0.4)'; g.fillRect(x + 3 + r() * (bw - 8), y + 3 + r() * (bh - 8), 1 + r() * 3, 1 + r() * 2); }
      g.fillStyle = 'rgba(255,230,200,0.18)'; g.fillRect(x + jt / 2, y + jt / 2, bw - jt, 2);
    }
    // painted brick: a coat of white over everything, the joints still reading as shadow
    if (paint) {
      g.fillStyle = `rgba(246,242,234,${paint})`; g.fillRect(0, 0, w, h);
      for (let row = 0; row < h / bh; row++) { g.fillStyle = 'rgba(120,110,100,0.35)'; g.fillRect(0, row * bh, w, 3); for (let c = -1; c < w / bw + 1; c++) g.fillRect(c * bw + (row % 2 ? bw / 2 : 0), row * bh, 3, bh); }
    }
  }, { repeat: [1, 1] });
}

// polished concrete with a sealed sheen and a few rings from cups
export function concreteTex() {
  const r = mulberry(11);
  return canvasTex(256, 256, (g, w, h) => {
    g.fillStyle = '#9a958c'; g.fillRect(0, 0, w, h);
    for (let i = 0; i < 1400; i++) { const v = 120 + r() * 70 | 0; g.fillStyle = `rgba(${v},${v - 4},${v - 10},0.35)`; g.fillRect(r() * w, r() * h, 1 + r() * 3, 1 + r() * 3); }
    for (let i = 0; i < 6; i++) { g.strokeStyle = 'rgba(70,60,50,0.18)'; g.lineWidth = 3 + r() * 6; g.beginPath(); g.arc(r() * w, r() * h, 10 + r() * 40, 0, 7); g.stroke(); }
    // saw cuts
    g.strokeStyle = 'rgba(50,45,40,0.5)'; g.lineWidth = 2; g.beginPath(); g.moveTo(0, 1); g.lineTo(w, 1); g.moveTo(1, 0); g.lineTo(1, h); g.stroke();
  }, { repeat: [1, 1] });
}

// reclaimed scaffold boards: planks along x, knots, a cup ring
export function woodTex() {
  const r = mulberry(5);
  return canvasTex(512, 256, (g, w, h) => {
    const planks = 5, ph = h / planks;
    for (let p = 0; p < planks; p++) {
      const tone = [[186, 140, 92], [170, 122, 78], [196, 152, 104], [160, 116, 74], [180, 132, 86]][p];
      g.fillStyle = `rgb(${tone.join(',')})`; g.fillRect(0, p * ph, w, ph);
      for (let i = 0; i < 26; i++) {
        g.strokeStyle = `rgba(90,55,30,${0.12 + r() * 0.2})`; g.lineWidth = 1 + r() * 1.5;
        const y = p * ph + r() * ph; g.beginPath(); g.moveTo(0, y);
        for (let x = 0; x <= w; x += 32) g.lineTo(x, y + Math.sin(x * 0.02 + i) * 2 + (r() - 0.5) * 2);
        g.stroke();
      }
      for (let k = 0; k < 2; k++) { const x = r() * w, y = p * ph + ph * (0.3 + r() * 0.4); g.fillStyle = 'rgba(80,45,25,0.6)'; g.beginPath(); g.ellipse(x, y, 7, 4, 0, 0, 7); g.fill(); }
      g.fillStyle = 'rgba(60,35,20,0.7)'; g.fillRect(0, p * ph, w, 2);
    }
    g.strokeStyle = 'rgba(80,50,30,0.35)'; g.lineWidth = 3; g.beginPath(); g.arc(w * 0.72, h * 0.35, 18, 0.3, 5.9); g.stroke();
  }, { repeat: [1, 1] });
}

// the view through the steel windows: rooftops, a crane, a sky that follows the time of day
export function drawView(g, w, h, tod = 'night') {
  const r = mulberry(77);
  const sky = { night: ['#141d4a', '#2a2f6e'], dawn: ['#9fb6e6', '#ffc6a8'], day: ['#bfe0ff', '#eaf5ff'], evening: ['#3a3f8f', '#ff9a7a'] }[tod] || ['#141d4a', '#2a2f6e'];
  const gr = g.createLinearGradient(0, 0, 0, h); gr.addColorStop(0, sky[0]); gr.addColorStop(1, sky[1]);
  g.fillStyle = gr; g.fillRect(0, 0, w, h);
  const dark = tod === 'night' || tod === 'evening';
  if (tod === 'night') { g.fillStyle = '#fff6d8'; g.beginPath(); g.arc(w * 0.78, h * 0.18, 14, 0, 7); g.fill(); }
  // far blocks
  let x = 0;
  while (x < w) {
    const bw = 30 + r() * 70, bh = h * (0.25 + r() * 0.35);
    g.fillStyle = dark ? '#0d1233' : '#8aa0c8'; g.fillRect(x, h - bh, bw, bh);
    if (dark) for (let i = 0; i < bw * bh / 260; i++) { if (r() < 0.32) { g.fillStyle = r() < 0.7 ? '#ffd36a' : '#ff8fc0'; g.fillRect(x + 4 + Math.floor(r() * (bw - 8) / 7) * 7, h - bh + 6 + Math.floor(r() * (bh - 10) / 9) * 9, 4, 5); } }
    x += bw + 2;
  }
  // a crane, because there is always a crane
  g.strokeStyle = dark ? '#1b2050' : '#6d7fa8'; g.lineWidth = 4;
  g.beginPath(); g.moveTo(w * 0.22, h); g.lineTo(w * 0.22, h * 0.2); g.lineTo(w * 0.52, h * 0.2); g.moveTo(w * 0.14, h * 0.2); g.lineTo(w * 0.22, h * 0.2); g.stroke();
  if (dark) { g.fillStyle = '#ff4a5a'; g.beginPath(); g.arc(w * 0.52, h * 0.2, 4, 0, 7); g.fill(); }
  // near rooftops with water towers
  g.fillStyle = dark ? '#070a22' : '#5a6890';
  g.fillRect(0, h * 0.82, w, h * 0.18);
  for (const cx of [0.12, 0.66]) { g.fillRect(w * cx, h * 0.66, 36, 40); g.beginPath(); g.moveTo(w * cx - 4, h * 0.66); g.lineTo(w * cx + 18, h * 0.6); g.lineTo(w * cx + 40, h * 0.66); g.fill(); g.fillRect(w * cx + 4, h * 0.72, 3, h * 0.1); g.fillRect(w * cx + 29, h * 0.72, 3, h * 0.1); }
}
export function viewTex(tod) { return canvasTex(512, 512, (g, w, h) => drawView(g, w, h, tod), { mip: false }); }

// the mobile whiteboard: start-up scripture in three markers
export function whiteboardTex() {
  return canvasTex(1024, 640, (g, w, h) => {
    g.fillStyle = '#f7f5ef'; g.fillRect(0, 0, w, h);
    // ghosts of old meetings
    g.strokeStyle = 'rgba(120,130,160,0.18)'; g.lineWidth = 6;
    for (let i = 0; i < 5; i++) { g.beginPath(); g.moveTo(60 + rnd() * 800, 80 + rnd() * 480); g.bezierCurveTo(rnd() * w, rnd() * h, rnd() * w, rnd() * h, rnd() * w, rnd() * h); g.stroke(); }
    letter(g, 'MOVE FAST', 50, 110, 84, { color: MARKER.blue, face: HAND, weight: '700', jitter: 0.08 });
    letter(g, '& BREAK THINGS', 60, 190, 62, { color: MARKER.blue, face: HAND, weight: '700', jitter: 0.08 });
    g.strokeStyle = MARKER.red; g.lineWidth = 8; g.beginPath(); g.moveTo(52, 164); g.lineTo(560, 176); g.stroke();
    letter(g, '(not prod)', 600, 192, 44, { color: MARKER.red, face: HAND, weight: '700', jitter: 0.1 });
    letter(g, 'FAIL FORWARD', 60, 300, 70, { color: MARKER.pink, face: HAND, weight: '700', jitter: 0.08 });
    letter(g, 'SLEEP IS', 60, 400, 60, { color: MARKER.black, face: HAND, weight: '700', jitter: 0.08 });
    letter(g, 'A BUG', 60, 466, 60, { color: MARKER.black, face: HAND, weight: '700', jitter: 0.08 });
    letter(g, '10x', 400, 470, 120, { color: MARKER.pink, face: HAND, weight: '900', jitter: 0.06 });
    g.strokeStyle = MARKER.pink; g.lineWidth = 7; g.beginPath(); g.ellipse(470, 430, 110, 70, -0.1, 0, 7); g.stroke();
    // the hockey stick
    g.strokeStyle = MARKER.black; g.lineWidth = 5; g.beginPath(); g.moveTo(690, 300); g.lineTo(690, 560); g.lineTo(980, 560); g.stroke();
    g.strokeStyle = MARKER.green; g.lineWidth = 9; g.beginPath(); g.moveTo(700, 540); g.lineTo(820, 530); g.lineTo(880, 500); g.quadraticCurveTo(930, 460, 960, 300); g.stroke();
    g.fillStyle = MARKER.green; g.beginPath(); g.moveTo(960, 280); g.lineTo(940, 320); g.lineTo(978, 318); g.fill();
    letter(g, 'Q3?', 830, 370, 40, { color: MARKER.black, face: HAND, weight: '700', jitter: 0.1 });
    letter(g, 'DISRUPT ____', 610, 110, 56, { color: MARKER.black, face: HAND, weight: '700', jitter: 0.08 });
    letter(g, 'BE THE UNICORN', 560, 230, 50, { color: MARKER.blue, face: HAND, weight: '700', jitter: 0.08 });
    // a sticky note
    g.save(); g.translate(880, 130); g.rotate(0.12); g.fillStyle = '#ffe14a'; g.fillRect(-60, -10, 130, 120);
    letter(g, 'WHO ATE', -48, 30, 26, { color: MARKER.black, face: HAND, weight: '700' }); letter(g, 'MY OAT', -48, 62, 26, { color: MARKER.black, face: HAND, weight: '700' }); letter(g, 'MILK', -48, 94, 26, { color: MARKER.black, face: HAND, weight: '700' });
    g.restore();
    g.fillStyle = '#9aa0ae'; g.fillRect(0, 0, w, 10); g.fillRect(0, h - 10, w, 10); g.fillRect(0, 0, 10, h); g.fillRect(w - 10, 0, 10, h);
  }, { mip: true });
}

// table tent: the house rules
export function rulesTex() {
  return canvasTex(256, 200, (g, w, h) => {
    g.fillStyle = '#fbf6ea'; g.fillRect(0, 0, w, h);
    g.fillStyle = '#ff3d8b'; g.fillRect(0, 0, w, 46);
    letter(g, 'HOT DESK RULES', w / 2, 32, 24, { color: '#fff', align: 'center', jitter: 0.02 });
    const lines = ['1. clean desk by 7pm', '2. no calls at the table', '3. good vibes only', '4. no dogs on chairs', '5. hustle (kindly)'];
    lines.forEach((s, i) => letter(g, s, 14, 76 + i * 26, 19, { color: '#1d2f7a', face: BOLD, weight: '700', jitter: 0.02 }));
  });
}

// the kombucha font's chalk board
export function tapBoardTex() {
  return canvasTex(256, 192, (g, w, h) => {
    g.fillStyle = '#1e2a3a'; g.fillRect(0, 0, w, h);
    letter(g, 'ON TAP', w / 2, 40, 32, { color: '#fff3c8', face: HAND, weight: '700', align: 'center' });
    letter(g, 'ginger', 20, 86, 24, { color: '#ffe14a', face: HAND, weight: '700' });
    letter(g, 'yuzu', 20, 120, 24, { color: '#ff8fc8', face: HAND, weight: '700' });
    letter(g, '"series A"', 20, 158, 26, { color: '#9fe0ff', face: HAND, weight: '700' });
    letter(g, '£6', 200, 86, 22, { color: '#fff3c8', face: HAND, weight: '700' });
  });
}

// "CLOSED A DEAL? BANG IT"
export function gongSignTex() {
  return canvasTex(256, 128, (g, w, h) => {
    g.fillStyle = '#fbf6ea'; g.fillRect(0, 0, w, h);
    letter(g, 'CLOSED A DEAL?', w / 2, 46, 28, { color: '#1d2f7a', align: 'center', jitter: 0.03 });
    letter(g, 'BANG IT', w / 2, 96, 44, { color: '#ff2d84', align: 'center', jitter: 0.03 });
  });
}

// phone booth decal
export function boothTex() {
  return canvasTex(256, 128, (g, w, h) => {
    g.clearRect(0, 0, w, h);
    letter(g, 'BOOTH 2', w / 2, 52, 44, { color: '#ffffff', align: 'center', jitter: 0.02 });
    letter(g, 'calls only · 30 min', w / 2, 96, 22, { color: '#ffffff', face: BOLD, weight: '700', align: 'center', jitter: 0.02 });
  });
}

// the dog bed's name card
export function dogCardTex() {
  return canvasTex(256, 128, (g, w, h) => {
    g.fillStyle = '#fbf6ea'; g.fillRect(0, 0, w, h);
    letter(g, 'BISCUIT', w / 2, 56, 46, { color: '#ff2d84', align: 'center', jitter: 0.04 });
    letter(g, 'office dog · do not feed', w / 2, 100, 20, { color: '#1d2f7a', face: BOLD, weight: '700', align: 'center', jitter: 0.02 });
  });
}

// station clock face, redrawn once a minute from the scene clock
export function drawClock(g, w, h, date) {
  g.clearRect(0, 0, w, h);
  const cx = w / 2, cy = h / 2, R = w * 0.47;
  g.fillStyle = '#fbf6ea'; g.beginPath(); g.arc(cx, cy, R, 0, 7); g.fill();
  g.strokeStyle = '#1d2f7a'; g.lineWidth = w * 0.035; g.stroke();
  g.fillStyle = '#1d2f7a';
  for (let i = 0; i < 12; i++) { g.save(); g.translate(cx, cy); g.rotate(i * Math.PI / 6); g.fillRect(-w * 0.012, -R * 0.88, w * 0.024, R * (i % 3 ? 0.12 : 0.2)); g.restore(); }
  const hr = date ? date.getHours() % 12 + date.getMinutes() / 60 : 2.5, mn = date ? date.getMinutes() : 31;
  const hand = (a, len, wd, col) => { g.save(); g.translate(cx, cy); g.rotate(a); g.fillStyle = col; g.fillRect(-wd / 2, -len, wd, len + wd); g.restore(); };
  hand(hr / 12 * Math.PI * 2, R * 0.55, w * 0.075, '#1d2f7a');
  hand(mn / 60 * Math.PI * 2, R * 0.82, w * 0.05, '#e0247a');
  g.fillStyle = '#ff2d84'; g.beginPath(); g.arc(cx, cy, w * 0.04, 0, 7); g.fill();
}

// kombucha bottle label, flat white cup sleeve
export function labelTex(word, bg, fg) {
  return canvasTex(128, 64, (g, w, h) => {
    g.fillStyle = bg; g.fillRect(0, 0, w, h);
    letter(g, word, w / 2, 42, 26, { color: fg, align: 'center', jitter: 0.03 });
  });
}
export function latteTex() {
  return canvasTex(64, 64, (g, w, h) => {
    g.fillStyle = '#b07a4a'; g.fillRect(0, 0, w, h);
    g.fillStyle = '#f6ead4';
    g.beginPath(); g.moveTo(32, 50); g.bezierCurveTo(6, 34, 14, 12, 32, 24); g.bezierCurveTo(50, 12, 58, 34, 32, 50); g.fill();
  });
}

// pizza box lid
export function pizzaTex() {
  return canvasTex(256, 256, (g, w, h) => {
    g.fillStyle = '#e9d6b0'; g.fillRect(0, 0, w, h);
    g.strokeStyle = '#d0342c'; g.lineWidth = 10; g.strokeRect(14, 14, w - 28, h - 28);
    letter(g, 'PIZZA', w / 2, 120, 56, { color: '#d0342c', align: 'center' });
    letter(g, 'hot & fresh', w / 2, 170, 26, { color: '#d0342c', face: HAND, weight: '700', align: 'center' });
  });
}

// speech bubble: printed paper with a blue key line; text in blue, the stress in pink
export function bubbleTex(lines, { w = 512, h = 256, tail = 'left', size = 54 } = {}) {
  return canvasTex(w, h, (g) => drawBubble(g, w, h, lines, { tail, size }), { mip: false });
}
export function drawBubble(g, w, h, lines, { tail = 'left', size = 54 } = {}) {
  g.clearRect(0, 0, w, h);
  const bx = 16, by = 12, bw = w - 32, bh = h - 70, r = 40;
  g.fillStyle = '#ffffff'; g.strokeStyle = '#1d2f7a'; g.lineWidth = 9;
  g.beginPath();
  g.moveTo(bx + r, by); g.lineTo(bx + bw - r, by); g.quadraticCurveTo(bx + bw, by, bx + bw, by + r);
  g.lineTo(bx + bw, by + bh - r); g.quadraticCurveTo(bx + bw, by + bh, bx + bw - r, by + bh);
  const tx = tail === 'left' ? bx + bw * 0.22 : tail === 'right' ? bx + bw * 0.78 : bx + bw * 0.5;
  g.lineTo(tx + 34, by + bh); g.lineTo(tx + (tail === 'right' ? 30 : -20), h - 10); g.lineTo(tx - 6, by + bh);
  g.lineTo(bx + r, by + bh); g.quadraticCurveTo(bx, by + bh, bx, by + bh - r);
  g.lineTo(bx, by + r); g.quadraticCurveTo(bx, by, bx + r, by);
  g.closePath(); g.fill(); g.stroke();
  const n = lines.length, lh = size * 1.12, y0 = by + bh / 2 - (n - 1) * lh / 2 + size * 0.36;
  lines.forEach((s, i) => letter(g, s, w / 2, y0 + i * lh, i === 0 ? size : size * 0.78, { color: i === 0 ? '#1d2f7a' : '#e0247a', align: 'center', jitter: 0.03, maxW: bw - 40 }));
}

// the neon sign's back plate glow (a soft pink halo on the brick)
export function haloTex() {
  return canvasTex(128, 64, (g, w, h) => {
    const gr = g.createRadialGradient(w / 2, h / 2, 2, w / 2, h / 2, w / 2);
    gr.addColorStop(0, 'rgba(255,255,255,0.9)'); gr.addColorStop(0.4, 'rgba(255,255,255,0.35)'); gr.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = gr; g.fillRect(0, 0, w, h);
  }, { mip: false });
}
export function puffTex() {
  return canvasTex(64, 64, (g) => { const gr = g.createRadialGradient(32, 32, 0, 32, 32, 32); gr.addColorStop(0, 'rgba(255,255,255,0.95)'); gr.addColorStop(0.5, 'rgba(255,255,255,0.45)'); gr.addColorStop(1, 'rgba(255,255,255,0)'); g.fillStyle = gr; g.fillRect(0, 0, 64, 64); }, { mip: false });
}

// bar front: metro tiles in a deep teal
export function tileTex() {
  const r = mulberry(21);
  return canvasTex(256, 256, (g, w, h) => {
    g.fillStyle = '#e8e2d4'; g.fillRect(0, 0, w, h);
    const tw = 32, th = 16;
    for (let row = 0; row < h / th; row++) for (let c = -1; c < w / tw + 1; c++) {
      const x = c * tw + (row % 2 ? tw / 2 : 0), y = row * th, v = 0.9 + r() * 0.15;
      g.fillStyle = `rgb(${32 * v | 0},${128 * v | 0},${124 * v | 0})`; g.fillRect(x + 1.5, y + 1.5, tw - 3, th - 3);
      g.fillStyle = 'rgba(255,255,255,0.25)'; g.fillRect(x + 3, y + 3, tw - 8, 2);
    }
  }, { repeat: [3, 2] });
}

// neon: tube outlines of the word on black-transparent; the material colour lights it
export function neonTex(word, { size = 220, font = '900' } = {}) {
  const w = 1024, h = Math.round(size * 1.25);
  return canvasTex(w, h, (g) => {
    g.clearRect(0, 0, w, h);
    g.font = `${font} ${size}px ${BOLD}`; g.textAlign = 'center'; g.textBaseline = 'middle';
    let s = 1; const mw = g.measureText(word).width; if (mw > w - 60) s = (w - 60) / mw;
    g.save(); g.translate(w / 2, h / 2); g.scale(s, s);
    g.lineJoin = 'round'; g.lineCap = 'round';
    g.strokeStyle = 'rgba(255,255,255,0.35)'; g.lineWidth = size * 0.16; g.strokeText(word, 0, 0);
    g.strokeStyle = '#ffffff'; g.lineWidth = size * 0.07; g.strokeText(word, 0, 0);
    g.restore();
  }, { mip: true });
}

// the gong's face: hammered bronze rings, a boss in the middle
export function gongTex() {
  return canvasTex(256, 256, (g, w, h) => {
    const gr = g.createRadialGradient(w / 2, h / 2, 4, w / 2, h / 2, w / 2);
    gr.addColorStop(0, '#f2c66a'); gr.addColorStop(0.18, '#b8822e'); gr.addColorStop(0.22, '#e8b45a'); gr.addColorStop(0.85, '#c8913a'); gr.addColorStop(1, '#7a5220');
    g.fillStyle = gr; g.fillRect(0, 0, w, h);
    g.strokeStyle = 'rgba(90,55,20,0.35)';
    for (let r = 30; r < 128; r += 9) { g.lineWidth = 1.5; g.beginPath(); g.arc(w / 2, h / 2, r, 0, 7); g.stroke(); }
    g.fillStyle = '#7a5220'; g.beginPath(); g.arc(w / 2, h / 2, 22, 0, 7); g.fill();
  });
}

// lounge rug: bold stripes
export function rugTex() {
  return canvasTex(256, 192, (g, w, h) => {
    g.fillStyle = '#efe4cc'; g.fillRect(0, 0, w, h);
    const cols = ['#ff5aa0', '#f2c200', '#3a63c0'];
    for (let i = 0; i < 9; i++) { g.fillStyle = cols[i % 3]; g.fillRect(14 + i * 26, 12, 10, h - 24); }
    g.strokeStyle = '#2a2632'; g.lineWidth = 6; g.strokeRect(6, 6, w - 12, h - 12);
  });
}

// the corridor beyond the glass doors
export function corridorTex() {
  return canvasTex(128, 256, (g, w, h) => {
    const gr = g.createLinearGradient(0, 0, 0, h); gr.addColorStop(0, '#fff1d6'); gr.addColorStop(1, '#d8c2a0');
    g.fillStyle = gr; g.fillRect(0, 0, w, h);
    g.fillStyle = '#b89a78'; g.fillRect(0, h * 0.78, w, h * 0.22);
    g.fillStyle = '#ffffff'; g.fillRect(w * 0.3, 6, w * 0.4, 8);
  });
}
export function helloTex() {
  return canvasTex(512, 140, (g, w, h) => { g.clearRect(0, 0, w, h); letter(g, 'HELLO, BUILDERS', w / 2, 92, 64, { color: '#ff2d84', align: 'center', jitter: 0.03, maxW: w - 40 }); });
}
export function exitTex() {
  return canvasTex(256, 100, (g, w, h) => { g.fillStyle = '#1f9a5a'; g.fillRect(0, 0, w, h); letter(g, 'EXIT', w / 2, 72, 64, { color: '#ffffff', align: 'center', jitter: 0.0 }); });
}
