// Canvas textures for the skyscraper set: print, signage, labels, clocks, materials.
import * as THREE from 'three';

function mulberry(a) { return () => { a |= 0; a = a + 0x6D2B79F5 | 0; let t = Math.imul(a ^ a >>> 15, 1 | a); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; }; }
const SANS = '"Helvetica Neue", Helvetica, Arial, "DejaVu Sans", sans-serif';
const SERIF = 'Georgia, "Times New Roman", "DejaVu Serif", serif';

export function canvasTex(w, h, draw, { srgb = true, repeat = null, mip = true } = {}) {
  const c = document.createElement('canvas'); c.width = w; c.height = h;
  const g = c.getContext('2d'); draw(g, w, h);
  const t = new THREE.CanvasTexture(c);
  if (srgb) t.colorSpace = THREE.SRGBColorSpace;
  if (repeat) { t.wrapS = t.wrapT = THREE.RepeatWrapping; t.repeat.set(...repeat); }
  if (!mip) { t.generateMipmaps = false; t.minFilter = THREE.LinearFilter; }
  t.userData.draw = draw; t.userData.g = g;
  return t;
}
export function redraw(tex, draw) { const g = tex.image.getContext('2d'); draw(g, tex.image.width, tex.image.height); tex.needsUpdate = true; }

// polished concrete: soft clouds, aggregate specks, a few hairline cracks
export function concreteTex() {
  const rnd = mulberry(3);
  return canvasTex(512, 512, (g, w, h) => {
    g.fillStyle = '#7d7f80'; g.fillRect(0, 0, w, h);
    for (let i = 0; i < 90; i++) {
      const x = rnd() * w, y = rnd() * h, r = 30 + rnd() * 110;
      const gr = g.createRadialGradient(x, y, 0, x, y, r);
      const v = rnd() < 0.5 ? 255 : 0;
      gr.addColorStop(0, `rgba(${v},${v},${v},${0.04 + rnd() * 0.05})`); gr.addColorStop(1, `rgba(${v},${v},${v},0)`);
      g.fillStyle = gr; g.fillRect(x - r, y - r, r * 2, r * 2);
    }
    for (let i = 0; i < 2600; i++) {
      const v = rnd() < 0.5 ? 40 + rnd() * 40 : 170 + rnd() * 60;
      g.fillStyle = `rgba(${v},${v},${v},${0.25 + rnd() * 0.4})`;
      const s = 0.6 + rnd() * 1.6; g.fillRect(rnd() * w, rnd() * h, s, s);
    }
    g.strokeStyle = 'rgba(40,40,40,0.18)'; g.lineWidth = 0.7;
    for (let i = 0; i < 3; i++) {
      let x = rnd() * w, y = rnd() * h; g.beginPath(); g.moveTo(x, y);
      for (let k = 0; k < 12; k++) { x += (rnd() - 0.3) * 30; y += (rnd() - 0.5) * 20; g.lineTo(x, y); }
      g.stroke();
    }
    // control joints every 1.2 m are drawn by the floor mesh's UVs (the texture tiles at 2.4 m)
    g.fillStyle = 'rgba(30,30,30,0.5)'; g.fillRect(0, 0, w, 2); g.fillRect(0, 0, 2, h);
    g.fillRect(0, h / 2, w, 1.5); g.fillRect(w / 2, 0, 1.5, h);
  }, { repeat: [1, 1] });
}

// dark walnut, quarter-sawn
export function walnutTex() {
  const rnd = mulberry(9);
  return canvasTex(1024, 256, (g, w, h) => {
    const base = g.createLinearGradient(0, 0, 0, h); base.addColorStop(0, '#4a3226'); base.addColorStop(0.5, '#563a2b'); base.addColorStop(1, '#46302a');
    g.fillStyle = base; g.fillRect(0, 0, w, h);
    for (let i = 0; i < 140; i++) {
      const y = rnd() * h, a = 0.04 + rnd() * 0.1, dark = rnd() < 0.6;
      g.strokeStyle = dark ? `rgba(20,10,6,${a})` : `rgba(140,96,66,${a * 0.7})`;
      g.lineWidth = 0.6 + rnd() * 2.2; g.beginPath();
      for (let x = 0; x <= w; x += 16) g.lineTo(x, y + Math.sin(x * 0.006 + i) * (3 + rnd() * 2) + Math.sin(x * 0.03 + i * 2) * 0.8);
      g.stroke();
    }
    // a couple of ray flecks
    for (let i = 0; i < 40; i++) { g.fillStyle = `rgba(150,108,76,${0.05 + rnd() * 0.07})`; g.fillRect(rnd() * w, rnd() * h, 6 + rnd() * 26, 1 + rnd() * 2); }
  });
}

// acoustic ceiling tile grid (600 mm), the light slots are meshes
export function ceilingTex() {
  return canvasTex(256, 256, (g, w, h) => {
    g.fillStyle = '#d9dadb'; g.fillRect(0, 0, w, h);
    const rnd = mulberry(5);
    for (let i = 0; i < 1800; i++) { g.fillStyle = `rgba(90,90,95,${0.05 + rnd() * 0.08})`; g.fillRect(rnd() * w, rnd() * h, 1, 1); }
    g.fillStyle = '#9a9c9f'; g.fillRect(0, 0, w, 3); g.fillRect(0, 0, 3, h);
  }, { repeat: [1, 1] });
}

export function keyboardTex() {
  return canvasTex(512, 192, (g, w, h) => {
    g.fillStyle = '#16181b'; g.fillRect(0, 0, w, h);
    const rows = [14, 14, 13, 12, 9];
    rows.forEach((n, r) => {
      const kw = (w - 20) / 14.5;
      for (let i = 0; i < n; i++) {
        const x = 10 + i * kw + (r === 4 ? kw * 2.2 : r * kw * 0.25), y = 8 + r * 36;
        const ww = r === 4 && i === 3 ? kw * 4.5 : kw - 5;
        if (r === 4 && i > 3) { g.fillStyle = '#26292e'; g.fillRect(x + kw * 3.5, y, kw - 5, 30); continue; }
        g.fillStyle = '#26292e'; g.fillRect(x, y, ww, 30);
        g.fillStyle = '#3a3e45'; g.fillRect(x, y, ww, 2);
      }
    });
  });
}

// THE PRINT. A moody photograph of a lightbulb on a pier at dusk; the word; the small print.
export function innovationTex() {
  return canvasTex(600, 800, (g, w, h) => {
    g.fillStyle = '#111316'; g.fillRect(0, 0, w, h);
    // the photo
    const px = 46, py = 46, pw = w - 92, ph = 520;
    const sky = g.createLinearGradient(0, py, 0, py + ph);
    sky.addColorStop(0, '#2a3442'); sky.addColorStop(0.55, '#7d7a7a'); sky.addColorStop(0.68, '#c9a27e'); sky.addColorStop(0.7, '#4b4f57'); sky.addColorStop(1, '#1c2128');
    g.fillStyle = sky; g.fillRect(px, py, pw, ph);
    // water ripples
    g.globalAlpha = 0.25; g.strokeStyle = '#d7b58f';
    for (let i = 0; i < 26; i++) { const y = py + ph * 0.71 + i * i * 0.28; g.lineWidth = 0.6 + i * 0.05; g.beginPath(); g.moveTo(px + pw * 0.3 - i * 3, y); g.lineTo(px + pw * 0.7 + i * 3, y); g.stroke(); }
    g.globalAlpha = 1;
    // the pier, in perspective
    g.fillStyle = '#15181d';
    g.beginPath(); g.moveTo(px + pw * 0.47, py + ph * 0.69); g.lineTo(px + pw * 0.53, py + ph * 0.69); g.lineTo(px + pw * 0.95, py + ph); g.lineTo(px + pw * 0.05, py + ph); g.fill();
    // the bulb, on the end of the pier, glowing
    const bx = px + pw * 0.5, by = py + ph * 0.6;
    const halo = g.createRadialGradient(bx, by, 0, bx, by, 120); halo.addColorStop(0, 'rgba(255,226,170,0.85)'); halo.addColorStop(0.15, 'rgba(255,210,150,0.35)'); halo.addColorStop(1, 'rgba(255,200,140,0)');
    g.fillStyle = halo; g.fillRect(bx - 130, by - 130, 260, 260);
    g.fillStyle = '#fff4dc'; g.beginPath(); g.arc(bx, by, 13, 0, 7); g.fill();
    g.fillStyle = '#3b3f46'; g.fillRect(bx - 6, by + 11, 12, 12);
    g.fillStyle = '#15181d'; g.fillRect(bx - 1, by + 23, 2, ph * 0.09);
    // mount
    g.strokeStyle = '#2c3036'; g.lineWidth = 2; g.strokeRect(px, py, pw, ph);
    // the word
    g.fillStyle = '#e9e6df'; g.textAlign = 'center';
    g.font = `600 64px ${SERIF}`;
    g.save(); g.translate(w / 2, 646);
    const word = 'INNOVATION'; let x = 0; const sp = 9;
    const tw = [...word].reduce((a, ch) => a + g.measureText(ch).width + sp, -sp);
    g.textAlign = 'left'; x = -tw / 2;
    for (const ch of word) { g.fillText(ch, x, 0); x += g.measureText(ch).width + sp; }
    g.restore();
    g.fillStyle = '#b4b8bf'; g.font = `italic 34px ${SERIF}`; g.textAlign = 'center';
    g.fillText('Every idea is welcome.', w / 2, 712);
    g.fillText('Changes need a ticket.', w / 2, 756);
  });
}

// hot-desk tent card: someone else's desk, booked
export function tentTex(name = 'B. HALVORSEN') {
  return canvasTex(512, 256, (g, w, h) => {
    g.fillStyle = '#f3f1ec'; g.fillRect(0, 0, w, h);
    g.fillStyle = '#1d2a33'; g.fillRect(0, 0, w, 52);
    g.fillStyle = '#e8edf0'; g.font = `700 26px ${SANS}`; g.textAlign = 'left'; g.fillText('HOT DESK  54-07', 22, 36);
    g.fillStyle = '#6cc3b8'; g.beginPath(); g.arc(w - 34, 26, 10, 0, 7); g.fill();
    g.fillStyle = '#5b636a'; g.font = `500 21px ${SANS}`; g.fillText('RESERVED TODAY', 22, 100);
    g.fillStyle = '#1b1f23'; g.font = `700 40px ${SANS}`; g.fillText(name, 22, 150);
    g.fillStyle = '#3d454c'; g.font = `500 26px ${SANS}`; g.fillText('09:00 – 17:30', 22, 196);
    g.fillStyle = '#8a9298'; g.font = `400 17px ${SANS}`; g.fillText('Clear desk policy applies. Book via the app.', 22, 234);
  });
}

// SUMMIT: water, for executives
export function bottleTex() {
  return canvasTex(512, 256, (g, w, h) => {
    g.clearRect(0, 0, w, h);
    g.fillStyle = 'rgba(240,244,246,0.92)'; g.fillRect(0, 40, w, 176);
    g.fillStyle = '#1e2a33'; g.textAlign = 'center';
    g.font = `300 58px ${SANS}`; g.fillText('S U M M I T', w / 4, 120);
    g.font = `400 18px ${SANS}`; g.fillStyle = '#5c6870'; g.fillText('still water from a glacier', w / 4, 156); g.fillText('you will never visit', w / 4, 180);
    // mountain line
    g.strokeStyle = '#1e2a33'; g.lineWidth = 2; g.beginPath(); g.moveTo(w / 4 - 60, 78); g.lineTo(w / 4 - 20, 54); g.lineTo(w / 4, 66); g.lineTo(w / 4 + 26, 48); g.lineTo(w / 4 + 60, 78); g.stroke();
    g.font = `400 16px ${SANS}`; g.fillStyle = '#5c6870'; g.fillText('750 ml  ·  €14', w * 0.75, 132);
  });
}

// the orchid's plastic care tag
export function careTagTex() {
  return canvasTex(128, 256, (g, w, h) => {
    g.fillStyle = '#ffffff'; g.beginPath(); g.moveTo(0, 0); g.lineTo(w, 0); g.lineTo(w, h * 0.72); g.lineTo(w / 2, h); g.lineTo(0, h * 0.72); g.fill();
    g.fillStyle = '#2c6e58'; g.fillRect(0, 0, w, 40);
    g.fillStyle = '#fff'; g.font = `700 17px ${SANS}`; g.textAlign = 'center'; g.fillText('FACILITIES', w / 2, 27);
    g.fillStyle = '#26302c'; g.font = `600 15px ${SANS}`;
    ['Phalaenopsis', 'Asset #00731', '', 'Do not water.', 'Do not NOT', 'water.'].forEach((l, i) => g.fillText(l, w / 2, 66 + i * 21));
  });
}

// world clocks: one face, drawn by hand each minute
export function clockFaceTex() { return canvasTex(256, 300, () => {}, { mip: true }); }
export function drawClockFace(g, w, h, date, label, steady = true) {
  g.clearRect(0, 0, w, h);
  const cx = w / 2, cy = 128, r = 116;
  g.fillStyle = '#f2f1ee'; g.beginPath(); g.arc(cx, cy, r, 0, 7); g.fill();
  g.strokeStyle = '#1b1d20'; g.lineWidth = 6; g.stroke();
  g.fillStyle = '#1b1d20';
  for (let i = 0; i < 12; i++) {
    const a = i / 12 * Math.PI * 2, l = i % 3 === 0 ? 20 : 10;
    g.save(); g.translate(cx, cy); g.rotate(a); g.fillRect(-2.2, -r + 10, 4.4, l); g.restore();
  }
  const hh = date.getHours() % 12, mm = date.getMinutes();
  const ah = (hh + mm / 60) / 12 * Math.PI * 2, am = mm / 60 * Math.PI * 2;
  const hand = (a, len, wd, col) => { g.save(); g.translate(cx, cy); g.rotate(a); g.fillStyle = col; g.fillRect(-wd / 2, -len, wd, len + 14); g.restore(); };
  hand(ah, 62, 9, '#1b1d20'); hand(am, 92, 6, '#1b1d20');
  g.fillStyle = '#c0392b'; g.beginPath(); g.arc(cx, cy, 6, 0, 7); g.fill();
  g.fillStyle = '#dfe3e6'; g.font = `700 30px ${SANS}`; g.textAlign = 'center'; g.fillText(label, cx, 285);
}

// FLOOR 54 sign on the column + the blinds' wall panel
export function columnSignTex() {
  return canvasTex(256, 512, (g, w, h) => {
    g.fillStyle = '#1a1d21'; g.fillRect(0, 0, w, h);
    g.fillStyle = '#e8e6e1'; g.font = `200 150px ${SANS}`; g.textAlign = 'center'; g.fillText('54', w / 2, 170);
    g.fillStyle = '#8b939a'; g.font = `500 22px ${SANS}`; g.fillText('LEVEL', w / 2, 210);
    g.fillStyle = '#5f676e'; g.fillRect(40, 250, w - 80, 1);
    g.fillStyle = '#b5bcc2'; g.font = `500 19px ${SANS}`;
    ['Fire assembly point:', 'Level 1', '(1,107 steps)'].forEach((l, i) => g.fillText(l, w / 2, 292 + i * 28));
    g.fillStyle = '#4b9a5c'; g.fillRect(w / 2 - 52, 400, 104, 36);
    g.fillStyle = '#fff'; g.font = `700 20px ${SANS}`; g.fillText('EXIT ←', w / 2, 425);
  });
}
export function blindPanelTex() {
  return canvasTex(128, 192, (g, w, h) => {
    g.fillStyle = '#eceeef'; g.fillRect(0, 0, w, h);
    g.fillStyle = '#c7ccd0'; g.fillRect(14, 20, w - 28, 54); g.fillRect(14, 86, w - 28, 54);
    g.fillStyle = '#4a5157';
    g.beginPath(); g.moveTo(w / 2, 32); g.lineTo(w / 2 + 16, 60); g.lineTo(w / 2 - 16, 60); g.fill();
    g.beginPath(); g.moveTo(w / 2, 128); g.lineTo(w / 2 + 16, 100); g.lineTo(w / 2 - 16, 100); g.fill();
    g.fillStyle = '#6a7177'; g.font = `600 14px ${SANS}`; g.textAlign = 'center'; g.fillText('BLINDS · AUTO', w / 2, 168);
  });
}

// crumpled printout
export function printoutTex(title = 'Q3 ROADMAP v14 FINAL (2)') {
  const rnd = mulberry(21);
  return canvasTex(256, 330, (g, w, h) => {
    g.fillStyle = '#f4f3f0'; g.fillRect(0, 0, w, h);
    g.fillStyle = '#1e2328'; g.font = `700 15px ${SANS}`; g.fillText(title, 18, 32);
    g.fillStyle = '#8d949a'; g.font = `400 10px ${SANS}`; g.fillText('CONFIDENTIAL · DRAFT · DO NOT PRINT', 18, 50);
    for (let i = 0; i < 16; i++) { g.fillStyle = '#c3c7cb'; g.fillRect(18, 70 + i * 13, 120 + rnd() * 100, 5); }
    // a hockey-stick chart
    g.strokeStyle = '#2f8f7f'; g.lineWidth = 3; g.beginPath(); g.moveTo(24, 300); g.lineTo(110, 296); g.lineTo(170, 288); g.lineTo(230, 236); g.stroke();
    g.strokeStyle = '#c33'; g.lineWidth = 2; g.beginPath(); g.arc(200, 262, 26, 0, 7); g.stroke();
    g.fillStyle = '#c33'; g.font = `italic 12px ${SANS}`; g.fillText('??', 226, 288);
  });
}

// the telescope's brass plaque
export function plaqueTex() {
  return canvasTex(256, 64, (g, w, h) => {
    const gr = g.createLinearGradient(0, 0, 0, h); gr.addColorStop(0, '#d8b46a'); gr.addColorStop(0.5, '#a7823e'); gr.addColorStop(1, '#c9a35a');
    g.fillStyle = gr; g.fillRect(0, 0, w, h);
    g.fillStyle = '#3a2a12'; g.font = `700 20px ${SERIF}`; g.textAlign = 'center';
    g.fillText('COMPETITIVE', w / 2, 27); g.fillText('INTELLIGENCE', w / 2, 51);
  });
}

// espresso machine's sticker
export function stickerTex() {
  return canvasTex(256, 96, (g, w, h) => {
    g.fillStyle = '#ffd84a'; g.fillRect(0, 0, w, h);
    g.fillStyle = '#2a2510'; g.font = `700 22px ${SANS}`; g.textAlign = 'center'; g.fillText('PLEASE DESCALE', w / 2, 40);
    g.font = `500 17px ${SANS}`; g.fillText('(we are begging you)', w / 2, 70);
  });
}

// the meeting room whiteboard
export function whiteboardTex() {
  return canvasTex(512, 256, (g, w, h) => {
    g.fillStyle = '#f5f6f6'; g.fillRect(0, 0, w, h);
    g.strokeStyle = '#2156a8'; g.lineWidth = 4; g.lineCap = 'round';
    g.font = `700 38px "Comic Sans MS", "Chalkboard", ${SANS}`; g.fillStyle = '#2156a8'; g.fillText('SYNERGY?', 30, 64);
    g.beginPath(); g.moveTo(30, 80); g.lineTo(250, 84); g.stroke();
    g.fillStyle = '#c0392b'; g.font = `600 26px "Comic Sans MS", ${SANS}`; g.fillText('→ circle back', 60, 130); g.fillText('→ take offline', 60, 170);
    g.strokeStyle = '#2a8a4a'; g.beginPath(); g.arc(390, 120, 60, 0, 7); g.stroke();
    g.fillStyle = '#2a8a4a'; g.font = `700 24px ${SANS}`; g.fillText('Q3', 372, 128);
    g.strokeStyle = 'rgba(0,0,0,0.08)'; g.lineWidth = 30; g.beginPath(); g.moveTo(280, 220); g.lineTo(500, 200); g.stroke();
  });
}

// lift floor indicator
export function liftIndicatorTex() { return canvasTex(128, 64, () => {}, { mip: false }); }
export function drawLiftIndicator(g, w, h, floor, arrow) {
  g.fillStyle = '#0b0c0d'; g.fillRect(0, 0, w, h);
  g.fillStyle = '#ffb547'; g.font = `600 40px ${SANS}`; g.textAlign = 'center'; g.fillText(String(floor), w / 2 + 12, 47);
  if (arrow) { g.beginPath(); g.moveTo(20, 46); g.lineTo(34, 18); g.lineTo(48, 46); g.fill(); }
}

// glass grime: faint smears and water spots that catch light at grazing angles; the squeegee's
// wet arcs are painted over it by the cleaner gag (alpha: how much the glass scatters)
export function grimeTex() {
  const rnd = mulberry(77);
  return canvasTex(512, 512, (g, w, h) => {
    g.clearRect(0, 0, w, h);
    for (let i = 0; i < 260; i++) {
      const x = rnd() * w, y = rnd() * h, r = 1 + rnd() * 3.5;
      g.fillStyle = `rgba(255,255,255,${0.05 + rnd() * 0.12})`; g.beginPath(); g.arc(x, y, r, 0, 7); g.fill();
    }
    g.lineCap = 'round';
    for (let i = 0; i < 9; i++) {
      g.strokeStyle = `rgba(255,255,255,${0.025 + rnd() * 0.03})`; g.lineWidth = 18 + rnd() * 30;
      const x = rnd() * w, y = rnd() * h; g.beginPath(); g.arc(x, y, 60 + rnd() * 120, rnd() * 3, rnd() * 3 + 1.4); g.stroke();
    }
  }, { srgb: false });
}

export function hiVisTex() {
  return canvasTex(64, 64, (g, w, h) => {
    g.fillStyle = '#d9ff3a'; g.fillRect(0, 0, w, h);
    g.fillStyle = '#e8ecef'; g.fillRect(0, 22, w, 8); g.fillRect(0, 42, w, 8);
  });
}
