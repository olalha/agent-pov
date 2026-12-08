// Canvas textures for the server closet. Only luminance survives the 1-bit pass,
// so everything is drawn in greys with strong value contrast; text is big and bold.
import * as THREE from 'three';

export function mulberry(a) { return () => { a |= 0; a = a + 0x6D2B79F5 | 0; let t = Math.imul(a ^ a >>> 15, 1 | a); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; }; }
const rnd = mulberry(1979);

export function canvasTex(w, h, draw, { repeat = null, nearest = false } = {}) {
  const c = document.createElement('canvas'); c.width = w; c.height = h;
  const g = c.getContext('2d'); draw(g, w, h);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  if (nearest) { t.magFilter = THREE.NearestFilter; t.minFilter = THREE.NearestFilter; t.generateMipmaps = false; }
  if (repeat) { t.wrapS = t.wrapT = THREE.RepeatWrapping; t.repeat.set(...repeat); }
  t.userData.ctx = g;
  return t;
}
const grey = (v, a = 1) => `rgba(${v},${v},${v},${a})`;

// cinder blocks: 4 x 8 blocks per tile, rough faces, deep mortar joints
export function blockTex() {
  return canvasTex(256, 256, (g, w, h) => {
    g.fillStyle = grey(70); g.fillRect(0, 0, w, h);
    const bw = 64, bh = 32;
    for (let r = 0; r < 8; r++) for (let c = -1; c < 5; c++) {
      const x = c * bw + (r % 2 ? bw / 2 : 0), y = r * bh;
      const v = 150 + rnd() * 40;
      g.fillStyle = grey(v | 0); g.fillRect(x + 3, y + 3, bw - 6, bh - 6);
      for (let i = 0; i < 40; i++) { g.fillStyle = grey(rnd() < 0.5 ? 100 : 200, 0.35); g.fillRect(x + 3 + rnd() * (bw - 8), y + 3 + rnd() * (bh - 8), 1 + rnd() * 2, 1 + rnd() * 2); }
      g.fillStyle = grey(255, 0.25); g.fillRect(x + 3, y + 3, bw - 6, 2);
    }
    // damp: a dark tide mark creeping up from the floor
    const gr = g.createLinearGradient(0, h, 0, h * 0.55); gr.addColorStop(0, grey(30, 0.6)); gr.addColorStop(1, grey(30, 0));
    g.fillStyle = gr; g.fillRect(0, 0, w, h);
  }, { repeat: [1, 1] });
}

export function concreteTex(base = 120, stains = true) {
  return canvasTex(128, 128, (g, w, h) => {
    g.fillStyle = grey(base); g.fillRect(0, 0, w, h);
    for (let i = 0; i < 500; i++) { g.fillStyle = grey(rnd() < 0.5 ? base - 40 : base + 30, 0.4); g.fillRect(rnd() * w, rnd() * h, 1, 1); }
    if (stains) for (let i = 0; i < 4; i++) {
      const x = rnd() * w, y = rnd() * h, r = 10 + rnd() * 24;
      const gr = g.createRadialGradient(x, y, 0, x, y, r); gr.addColorStop(0, grey(40, 0.45)); gr.addColorStop(1, grey(40, 0));
      g.fillStyle = gr; g.fillRect(0, 0, w, h);
    }
    g.strokeStyle = grey(40, 0.7); g.lineWidth = 1; g.beginPath(); let x = rnd() * w, y = 0; g.moveTo(x, y);
    while (y < h) { x += (rnd() - 0.5) * 10; y += 4 + rnd() * 6; g.lineTo(x, y); } g.stroke();
  }, { repeat: [3, 3] });
}

// server fronts: one texture per kind, drawn 256 px per 0.48 m of width
export function serverTex(kind, units, seed = 1) {
  const r = mulberry(seed);
  const H = 24 * units;
  return canvasTex(256, H, (g, w, h) => {
    g.fillStyle = grey(58); g.fillRect(0, 0, w, h);
    g.fillStyle = grey(130); g.fillRect(0, 0, w, 1); g.fillStyle = grey(18); g.fillRect(0, h - 2, w, 2);
    // rack ears + handles
    g.fillStyle = grey(160); g.fillRect(0, 0, 10, h); g.fillRect(w - 10, 0, 10, h);
    g.fillStyle = grey(25); g.fillRect(3, h / 2 - 2, 4, 4); g.fillRect(w - 7, h / 2 - 2, 4, 4);
    if (kind === 'drives') {
      const cols = 6, rows = Math.max(1, Math.floor(units / 1.5));
      const cw = (w - 40) / cols, rh = (h - 6) / rows;
      for (let a = 0; a < rows; a++) for (let b = 0; b < cols; b++) {
        const x = 16 + b * cw, y = 3 + a * rh;
        g.fillStyle = grey(30); g.fillRect(x, y, cw - 3, rh - 2);
        g.fillStyle = grey(150); g.fillRect(x + 2, y + 2, cw - 7, 3);
        for (let k = 0; k < (rh - 8) / 3; k++) { g.fillStyle = grey(70); g.fillRect(x + 3, y + 7 + k * 3, cw - 9, 1); }
      }
    } else if (kind === 'vents') {
      for (let y = 4; y < h - 4; y += 4) { g.fillStyle = grey(14); g.fillRect(18, y, w * 0.62, 2); }
      g.fillStyle = grey(200); g.fillRect(w * 0.72, 5, 44, 9); // asset label
      g.fillStyle = grey(20); g.font = 'bold 7px monospace'; g.fillText(`SRV-${String(seed).padStart(2, '0')}`, w * 0.72 + 3, 12);
    } else if (kind === 'blank') {
      g.fillStyle = grey(40); g.fillRect(10, 0, w - 20, h);
      for (let x = 20; x < w - 20; x += 6) for (let y = 4; y < h - 4; y += 6) { g.fillStyle = grey(12); g.fillRect(x, y, 3, 3); }
    } else if (kind === 'switch') {
      g.fillStyle = grey(35); g.fillRect(10, 0, w - 20, h);
      for (let a = 0; a < 2; a++) for (let b = 0; b < 12; b++) {
        const x = 22 + b * 15 + Math.floor(b / 6) * 8, y = 3 + a * 11;
        g.fillStyle = grey(10); g.fillRect(x, y, 12, 9); g.fillStyle = grey(70); g.fillRect(x + 3, y, 6, 2);
      }
      g.fillStyle = grey(190); g.font = 'bold 7px monospace'; g.fillText('CORE-SW', w - 58, 12);
    } else if (kind === 'patch') {
      g.fillStyle = grey(30); g.fillRect(10, 0, w - 20, h);
      for (let b = 0; b < 24; b++) { const x = 18 + b * 9.4; g.fillStyle = grey(8); g.fillRect(x, 8, 7, 8); g.fillStyle = grey(200); g.fillRect(x + 1, 3, 5, 3); }
    } else if (kind === 'ups') {
      g.fillStyle = grey(30); g.fillRect(10, 0, w - 20, h);
      for (let y = 6; y < h - 6; y += 5) { g.fillStyle = grey(12); g.fillRect(16, y, 70, 2); }
      g.fillStyle = grey(170); g.font = 'bold 11px sans-serif'; g.fillText('UPS 1500', w - 76, h - 8);
    }
    // a sticker or two
    if (kind !== 'blank' && r() < 0.5) { g.fillStyle = grey(225); g.fillRect(w * (0.15 + r() * 0.5), h * 0.25, 18, 8); }
  });
}

// "DO NOT UNPLUG" — paper taped above the power strip, marker, two kinds of panic
export function signTex() {
  return canvasTex(320, 220, (g, w, h) => {
    g.fillStyle = grey(244); g.fillRect(0, 0, w, h);
    g.fillStyle = grey(20); g.textAlign = 'center';
    g.font = 'bold 64px Impact, "Arial Black", sans-serif'; g.fillText('DO NOT', w / 2, 74);
    g.font = 'bold 66px Impact, "Arial Black", sans-serif'; g.fillText('UNPLUG', w / 2, 142);
    g.fillRect(34, 152, w - 68, 7);
    g.font = 'italic bold 28px "Comic Sans MS", "Marker Felt", sans-serif'; g.fillText('(not even you, Dave)', w / 2, 194);
    // tape strips
    g.fillStyle = grey(200, 0.9); g.save(); g.translate(18, 10); g.rotate(-0.5); g.fillRect(-20, -8, 56, 18); g.restore();
    g.save(); g.translate(w - 18, 10); g.rotate(0.5); g.fillRect(-36, -8, 56, 18); g.restore();
    // a coffee ring
    g.strokeStyle = grey(150, 0.7); g.lineWidth = 4; g.beginPath(); g.arc(w - 56, h - 44, 30, 0.3, 5.6); g.stroke();
  });
}

export function powerStripTex() {
  return canvasTex(256, 32, (g, w, h) => {
    g.fillStyle = grey(215); g.fillRect(0, 0, w, h);
    for (let i = 0; i < 6; i++) { const x = 34 + i * 36; g.fillStyle = grey(60); g.fillRect(x, 8, 22, 16); }
    g.fillStyle = grey(40); g.fillRect(6, 9, 16, 14); g.fillStyle = grey(240); g.fillRect(9, 12, 10, 8); // switch, lit
  });
}

export function canTex(dark, word) {
  return canvasTex(64, 64, (g, w, h) => {
    g.fillStyle = grey(dark ? 40 : 200); g.fillRect(0, 0, w, h);
    g.fillStyle = grey(dark ? 230 : 25); g.fillRect(0, 18, w, 22);
    g.fillStyle = grey(dark ? 25 : 230); g.font = 'bold 15px Impact, sans-serif'; g.fillText(word, 3, 35);
    g.fillStyle = grey(255, 0.5); g.fillRect(8, 0, 4, h);
  });
}

export function psuTex() {
  return canvasTex(128, 128, (g, w, h) => {
    g.fillStyle = grey(150); g.fillRect(0, 0, w, h);
    // fan grille
    g.strokeStyle = grey(30); g.lineWidth = 3;
    for (let r = 10; r < 54; r += 9) { g.beginPath(); g.arc(64, 64, r, 0, 7); g.stroke(); }
    g.beginPath(); g.moveTo(10, 64); g.lineTo(118, 64); g.moveTo(64, 10); g.lineTo(64, 118); g.stroke();
    // scorch
    const gr = g.createRadialGradient(92, 30, 0, 92, 30, 40); gr.addColorStop(0, grey(10, 0.9)); gr.addColorStop(1, grey(10, 0));
    g.fillStyle = gr; g.fillRect(0, 0, w, h);
  });
}
export function psuLabelTex() {
  return canvasTex(128, 64, (g, w, h) => {
    g.fillStyle = grey(235); g.fillRect(0, 0, w, h);
    g.fillStyle = grey(20); g.font = 'bold 20px Impact, sans-serif'; g.fillText('450W', 8, 26);
    g.font = 'bold 11px sans-serif'; g.fillText('(was 500W)', 8, 44);
    g.beginPath(); g.moveTo(98, 10); g.lineTo(120, 48); g.lineTo(76, 48); g.closePath(); g.fill();
    g.fillStyle = grey(235); g.font = 'bold 22px sans-serif'; g.fillText('!', 94, 45);
  });
}

// the steel door: painted plate, rivets, stencil, scuffed kick plate
export function doorTex() {
  return canvasTex(128, 256, (g, w, h) => {
    g.fillStyle = grey(150); g.fillRect(0, 0, w, h);
    for (let i = 0; i < 300; i++) { g.fillStyle = grey(rnd() < 0.5 ? 120 : 175, 0.5); g.fillRect(rnd() * w, rnd() * h, 2, 1); }
    g.strokeStyle = grey(90); g.lineWidth = 2; g.strokeRect(8, 8, w - 16, h - 16);
    for (let y = 14; y < h - 10; y += 30) { g.fillStyle = grey(80); g.fillRect(12, y, 3, 3); g.fillRect(w - 15, y, 3, 3); }
    g.fillStyle = grey(25); g.font = 'bold 20px Impact, monospace'; g.textAlign = 'center';
    g.fillText('ELEC.', w / 2, 70); g.fillText('0B-12', w / 2, 94);
    g.font = 'bold 10px sans-serif'; g.fillText('AUTHORISED', w / 2, 116); g.fillText('PERSONNEL ONLY', w / 2, 128);
    g.fillStyle = grey(110); g.fillRect(8, h - 48, w - 16, 40);
    for (let i = 0; i < 30; i++) { g.fillStyle = grey(60, 0.6); g.fillRect(10 + rnd() * (w - 30), h - 46 + rnd() * 36, 8 + rnd() * 14, 1); }
  });
}

export function extinguisherTagTex() {
  return canvasTex(160, 208, (g, w, h) => {
    g.fillStyle = grey(245); g.fillRect(0, 0, w, h);
    g.strokeStyle = grey(20); g.lineWidth = 3; g.strokeRect(5, 5, w - 10, h - 10);
    g.lineWidth = 2; g.beginPath(); g.arc(w / 2, 16, 6, 0, 7); g.stroke(); // the eyelet
    g.fillStyle = grey(15); g.textAlign = 'center';
    g.font = 'bold 21px "DejaVu Sans", Arial, sans-serif'; g.fillText('INSPECTED', w / 2, 50);
    g.font = 'bold 64px Impact, "Arial Black", sans-serif'; g.fillText('2009', w / 2, 118);
    g.font = 'bold 26px "DejaVu Sans", Arial, sans-serif'; g.fillText('NEXT:', w / 2, 152);
    g.font = 'bold 34px Impact, "Arial Black", sans-serif'; g.fillText('2010', w / 2, 190);
    g.fillRect(w / 2 - 44, 176, 88, 5); // struck through
  });
}
export function extinguisherBodyTex() {
  return canvasTex(64, 128, (g, w, h) => {
    g.fillStyle = grey(95); g.fillRect(0, 0, w, h);
    g.fillStyle = grey(235); g.fillRect(0, 46, w, 44);
    g.fillStyle = grey(20); g.font = 'bold 13px Impact, sans-serif'; g.fillText('FIRE', 6, 66); g.font = 'bold 8px sans-serif'; g.fillText('CO2 · 5kg', 6, 80);
    g.fillStyle = grey(255, 0.35); g.fillRect(16, 0, 5, h);
  });
}

export function stickyTex(lines, dark = false) {
  return canvasTex(64, 64, (g) => {
    g.fillStyle = grey(dark ? 150 : 236); g.fillRect(0, 0, 64, 64);
    g.fillStyle = grey(15); g.font = 'bold 13px "Comic Sans MS", "Marker Felt", sans-serif';
    lines.forEach((l, i) => g.fillText(l, 4, 18 + i * 16));
  });
}

// the basement window: a strip of pavement at eye level of the street, a lamp, and feet
export class StreetView {
  constructor() {
    this.w = 96; this.h = 48;
    this.tex = canvasTex(this.w, this.h, () => {}, { nearest: true });
    this.g = this.tex.userData.ctx;
    this.walker = null; this.next = 3; this.tod = 'night'; this.acc = 0;
  }
  walk(kind = null) {
    const kinds = ['boots', 'heels', 'sneakers', 'dog'];
    this.walker = { kind: kind || kinds[Math.floor(Math.random() * kinds.length)], x: -30, dir: 1, speed: 24 + Math.random() * 8 };
    if (Math.random() < 0.4) { this.walker.dir = -1; this.walker.x = this.w + 30; }
  }
  update(t, dt) {
    this.next -= dt;
    if (!this.walker && this.next <= 0) { this.walk(); this.next = 9 + Math.random() * 14; }
    this.acc += dt; if (this.acc < 1 / 15) return; const step = this.acc; this.acc = 0;
    const g = this.g, W = this.w, H = this.h, day = this.tod === 'day' || this.tod === 'dawn';
    const ground = 30;
    // sky / far side of the street
    g.fillStyle = day ? grey(235) : grey(120); g.fillRect(0, 0, W, ground);
    if (!day) { // a sodium lamp across the street lights the far wall: passers-by walk past as silhouettes
      const gr = g.createRadialGradient(62, 0, 0, 62, 0, 70); gr.addColorStop(0, grey(255)); gr.addColorStop(0.4, grey(200)); gr.addColorStop(1, grey(120, 0));
      g.fillStyle = gr; g.fillRect(0, 0, W, ground);
      g.fillStyle = grey(40); g.fillRect(84, 0, 3, ground); // the lamp post
    }
    // kerb + pavement
    g.fillStyle = day ? grey(170) : grey(120); g.fillRect(0, ground, W, H - ground);
    g.fillStyle = grey(60); for (let x = 0; x < W; x += 16) g.fillRect(x, ground, 1, H - ground);
    g.fillStyle = day ? grey(110) : grey(70); g.fillRect(0, ground, W, 2);
    // grime on the glass
    g.fillStyle = grey(10, 0.25); g.fillRect(0, H - 8, W, 8);
    const wk = this.walker;
    if (wk) {
      wk.x += wk.dir * wk.speed * step;
      const ph = Math.sin(wk.x * 0.35);
      g.fillStyle = grey(day ? 20 : 6);
      if (wk.kind === 'dog') {
        const y = ground - 16;
        g.fillRect(wk.x - 14, y, 28, 10); g.fillRect(wk.x + wk.dir * 13, y - 7, 9, 10); // body, head
        g.fillRect(wk.x + wk.dir * 20, y - 3, 4 * wk.dir, 4); // snout
        for (const o of [-11, -6, 6, 11]) g.fillRect(wk.x + o + ph * (o > 0 ? 2 : -2), y + 10, 3, 6);
        g.fillRect(wk.x - wk.dir * 18, y - 5 + ph * 2, 5, 3); // tail
      } else {
        for (const s of [-1, 1]) {
          const off = s * ph * 9, lx = wk.x + off;
          g.fillRect(lx - 5, 0, 11, ground - 6); // trouser leg from above the frame
          if (wk.kind === 'heels') { g.fillRect(lx - 4, ground - 7, 14 * wk.dir, 5); g.fillRect(lx - 4 + (wk.dir < 0 ? -1 : 0), ground - 3, 2, 5); }
          else if (wk.kind === 'boots') g.fillRect(lx - 6, ground - 12, 18 * wk.dir, 12);
          else { g.fillRect(lx - 6, ground - 7, 18 * wk.dir, 7); g.fillStyle = grey(day ? 200 : 170); g.fillRect(lx - 6, ground - 2, 18 * wk.dir, 2); g.fillStyle = grey(day ? 20 : 6); }
        }
      }
      if (wk.x < -40 || wk.x > W + 40) this.walker = null;
    }
    this.tex.needsUpdate = true;
  }
}

// The UPS display: the only clock in here. Time, load (follows the work), battery.
export class UpsLcd {
  constructor() {
    this.w = 160; this.h = 64;
    this.tex = canvasTex(this.w, this.h, () => {});
    this.g = this.tex.userData.ctx; this.key = '';
  }
  update(clock, load, onBattery, blinkOn, note = '') {
    const hh = clock ? String(clock.getHours()).padStart(2, '0') : '02', mm = clock ? String(clock.getMinutes()).padStart(2, '0') : '47';
    const key = `${hh}${mm}${Math.round(load * 20)}${onBattery}${blinkOn}${note}`;
    if (key === this.key) return; this.key = key;
    const g = this.g, W = this.w, H = this.h;
    g.fillStyle = grey(12); g.fillRect(0, 0, W, H);
    g.fillStyle = grey(255); g.textBaseline = 'top';
    g.font = 'bold 34px "DejaVu Sans Mono", Menlo, monospace';
    g.fillText(`${hh}${blinkOn ? ':' : ' '}${mm}`, 6, 4);
    g.font = 'bold 13px "DejaVu Sans Mono", Menlo, monospace';
    const bars = Math.round(load * 8);
    g.fillText('LOAD', 8, 44); for (let i = 0; i < 8; i++) { if (i < bars) g.fillRect(48 + i * 7, 45, 5, 11); else g.fillRect(48 + i * 7, 54, 5, 2); }
    g.fillText(note || (onBattery ? 'BATT' : ' AC '), 110, 44);
    this.tex.needsUpdate = true;
  }
}
