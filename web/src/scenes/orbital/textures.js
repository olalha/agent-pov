// Canvas textures for the orbital set: labels, signs, the photo, pouches, displays.
// Drawn once (displays redraw on change). Linear filtering + mipmaps: this style is smooth.
import * as THREE from 'three';

const SANS = '"Helvetica Neue", Arial, "DejaVu Sans", sans-serif';
const COND = '"Arial Narrow", "Roboto Condensed", "DejaVu Sans Condensed", Arial, sans-serif';
const MONO = 'ui-monospace, Menlo, "DejaVu Sans Mono", monospace';
const HAND = '"Comic Sans MS", "Segoe Print", "Chalkboard SE", "DejaVu Sans", sans-serif';

export function canvasTex(w, h, draw, { repeat = null, aniso = 4 } = {}) {
  const c = document.createElement('canvas'); c.width = w; c.height = h;
  const g = c.getContext('2d'); draw(g, w, h);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = aniso;
  if (repeat) { t.wrapS = t.wrapT = THREE.RepeatWrapping; t.repeat.set(...repeat); }
  t.userData.canvas = c; t.userData.g = g; t.userData.draw = draw;
  return t;
}
export function redraw(t, draw = t.userData.draw) {
  const c = t.userData.canvas; draw(t.userData.g, c.width, c.height); t.needsUpdate = true;
}

function rr(g, x, y, w, h, r) { g.beginPath(); g.roundRect(x, y, w, h, r); }

export function canTex(base, stripe, text, ink = '#ffffff') {
  return canvasTex(128, 64, (g, w, h) => {
    const gr = g.createLinearGradient(0, 0, w, 0);
    gr.addColorStop(0, base); gr.addColorStop(0.5, base); gr.addColorStop(1, base);
    g.fillStyle = gr; g.fillRect(0, 0, w, h);
    g.fillStyle = stripe; g.fillRect(0, 22, w, 20);
    g.fillStyle = ink; g.font = `bold 15px ${COND}`; g.textAlign = 'center';
    g.fillText(text, w * 0.25, 38); g.fillText(text, w * 0.75, 38);
    g.fillStyle = 'rgba(255,255,255,0.18)'; g.fillRect(0, 6, w, 2); g.fillRect(0, 56, w, 2);
  });
}

export function hazardTex() {
  return canvasTex(64, 64, (g, w, h) => {
    g.fillStyle = '#f2b52a'; g.fillRect(0, 0, w, h);
    g.fillStyle = '#1b1b22';
    for (let k = -2; k < 4; k++) { g.beginPath(); g.moveTo(k * 32, 0); g.lineTo(k * 32 + 16, 0); g.lineTo(k * 32 + 16 + 64, h); g.lineTo(k * 32 + 64, h); g.fill(); }
  }, { repeat: [1, 1] });
}

export function velcroTex() {
  return canvasTex(32, 32, (g, w, h) => {
    g.fillStyle = '#3b3f4a'; g.fillRect(0, 0, w, h);
    for (let i = 0; i < 260; i++) { const v = 40 + Math.random() * 40; g.fillStyle = `rgb(${v},${v + 3},${v + 10})`; g.fillRect(Math.random() * w, Math.random() * h, 1, 1); }
  });
}

// DAYS WITHOUT INCIDENT: the panel (the digit is a separate glowing plane)
export function signTex() {
  return canvasTex(256, 208, (g, w, h) => {
    rr(g, 0, 0, w, h, 14); g.fillStyle = '#f1eee6'; g.fill();
    g.save(); rr(g, 0, 0, w, h, 14); g.clip();
    for (let k = -2; k < 20; k++) { g.fillStyle = k % 2 ? '#1d1d24' : '#f2b52a'; g.beginPath(); g.moveTo(k * 16, 0); g.lineTo(k * 16 + 16, 0); g.lineTo(k * 16 + 4, 16); g.lineTo(k * 16 - 12, 16); g.fill(); }
    g.restore();
    g.fillStyle = '#16161c'; g.textAlign = 'center';
    g.font = `bold 33px ${COND}`; g.fillText('DAYS WITHOUT', w / 2, 52);
    g.font = `bold 33px ${COND}`; g.fillText('INCIDENT', w / 2, 84);
    rr(g, 70, 94, 116, 100, 8); g.fillStyle = '#121218'; g.fill();
    g.strokeStyle = '#8a8a92'; g.lineWidth = 3; g.stroke();
    // screws
    g.fillStyle = '#9a9aa2'; for (const [x, y] of [[14, 30], [w - 14, 30], [14, h - 14], [w - 14, h - 14]]) { g.beginPath(); g.arc(x, y, 5, 0, 7); g.fill(); }
  });
}

const SEG = { 0: 'abcdef', 1: 'bc', 2: 'abdeg', 3: 'abcdg', 4: 'bcfg', 5: 'acdfg', 6: 'acdefg', 7: 'abc', 8: 'abcdefg', 9: 'abcdfg' };
export function drawSeg(g, x, y, s, ch, on, off) {
  const L = s, T = s * 0.22;
  const segs = { a: [x + T, y, L, T], b: [x + L + T, y + T, T, L], c: [x + L + T, y + L + 2 * T, T, L], d: [x + T, y + 2 * L + 2 * T, L, T], e: [x, y + L + 2 * T, T, L], f: [x, y + T, T, L], g: [x + T, y + L + T, L, T] };
  for (const k of 'abcdefg') {
    g.fillStyle = (SEG[ch] || '').includes(k) ? on : off;
    const [sx, sy, sw, sh] = segs[k]; rr(g, sx + 1, sy + 1, sw - 2, sh - 2, T * 0.45); g.fill();
  }
}
export function digitTex(value = 0) {
  return canvasTex(96, 128, (g, w, h) => drawDigit(g, w, h, value, true));
}
// 7 segments: 2L + 3T tall, fits the 96x128 canvas with a margin
export function drawDigit(g, w, h, value, lit) {
  g.fillStyle = '#000'; g.fillRect(0, 0, w, h);
  if (value === null) return;
  drawSeg(g, 18, 8, 46, String(value), lit ? '#ff3b2e' : '#2a0b0b', '#160505');
}

export function commsTex() {
  return canvasTex(256, 192, (g, w, h) => {
    rr(g, 0, 0, w, h, 12); g.fillStyle = '#2b3040'; g.fill();
    rr(g, 6, 6, w - 12, h - 12, 9); g.fillStyle = '#323848'; g.fill();
    g.fillStyle = '#c9cede'; g.font = `bold 20px ${COND}`; g.textAlign = 'left'; g.fillText('COMMS', 18, 32);
    g.fillStyle = '#7d8498'; g.font = `bold 15px ${COND}`; g.fillText('S-BAND · GROUND', 92, 31);
    // speaker grille
    g.fillStyle = '#171a24';
    for (let r = 0; r < 4; r++) for (let c = 0; c < 9; c++) { g.beginPath(); g.arc(120 + c * 13, 140 + r * 11, 3.2, 0, 7); g.fill(); }
    // toggles
    for (let i = 0; i < 3; i++) { rr(g, 22 + i * 30, 120, 16, 44, 4); g.fillStyle = '#1b1e28'; g.fill(); g.fillStyle = '#b8bcc8'; g.fillRect(26 + i * 30, i === 1 ? 146 : 126, 8, 14); }
    g.fillStyle = '#7d8498'; g.font = `12px ${COND}`; g.fillText('PTT  VOX  MUTE', 18, 182);
    // display window
    rr(g, 16, 46, w - 32, 52, 6); g.fillStyle = '#0c0f16'; g.fill();
  });
}
export function commsDisplayTex() {
  return canvasTex(256, 64, (g, w, h) => drawComms(g, w, h, 0));
}
export function drawComms(g, w, h, mode) {
  g.fillStyle = '#000'; g.fillRect(0, 0, w, h);
  g.textAlign = 'center';
  if (mode) {
    g.fillStyle = '#ffb347'; g.font = `bold 23px ${MONO}`; g.fillText('INCOMING', w / 2, 27);
    g.fillText('TRANSMISSION', w / 2, 54);
  } else {
    g.fillStyle = '#2f6b52'; g.font = `bold 22px ${MONO}`; g.fillText('STANDBY', w / 2, 32);
    g.fillStyle = '#1e4436'; g.font = `15px ${MONO}`; g.fillText('LOS 00:00  AOS ✓', w / 2, 54);
  }
}

export function marqueeTex() {
  return canvasTex(768, 96, (g, w, h) => drawMarquee(g, w, h, 0));
}
export function drawMarquee(g, w, h, mode) {
  g.fillStyle = '#05070b'; g.fillRect(0, 0, w, h);
  // LED dot grid
  g.fillStyle = '#0d1118'; for (let y = 4; y < h; y += 8) for (let x = 4; x < w; x += 8) g.fillRect(x, y, 4, 4);
  g.textAlign = 'center'; g.textBaseline = 'middle';
  if (mode === 0) { g.fillStyle = '#1f5a4c'; g.font = `bold 40px ${MONO}`; g.fillText('· GROUND LINK OK ·', w / 2, h / 2 + 2); }
  else { g.fillStyle = mode === 2 ? '#ffd27a' : '#ff9a2a'; g.font = `bold 52px ${MONO}`; g.fillText('▶ INCOMING TRANSMISSION ◀', w / 2, h / 2 + 3); }
}

export function notebookTex() {
  return canvasTex(160, 208, (g, w, h) => {
    g.fillStyle = '#24324a'; g.fillRect(0, 0, w, h);
    g.fillStyle = '#f1ede2'; g.fillRect(14, 30, w - 28, 58);
    g.fillStyle = '#1c1c22'; g.font = `bold 20px ${COND}`; g.textAlign = 'center'; g.fillText('NOTES', w / 2, 54);
    g.font = `13px ${HAND}`; g.fillStyle = '#1a3fbf'; g.fillText('do not let float', w / 2, 76);
    g.fillStyle = '#e8c23a'; g.fillRect(w - 26, 0, 10, 40);
  });
}
export function drinkTex(label, col, sub) {
  return canvasTex(96, 136, (g, w, h) => {
    const f = g.createLinearGradient(0, 0, w, 0); f.addColorStop(0, '#d8dde3'); f.addColorStop(0.5, '#f3f5f7'); f.addColorStop(1, '#ccd2d9');
    g.fillStyle = f; g.fillRect(0, 0, w, h);
    g.fillStyle = col; g.fillRect(0, 34, w, 40);
    g.fillStyle = '#fff'; g.font = `bold 20px ${COND}`; g.textAlign = 'center'; g.fillText(label, w / 2, 60);
    g.fillStyle = '#3a3f48'; g.font = `12px ${SANS}`; g.fillText(sub, w / 2, 94);
    g.fillStyle = '#8a8f99'; g.fillRect(0, 0, w, 10);
  });
}
export function procTex() {
  return canvasTex(132, 180, (g, w, h) => {
    g.fillStyle = '#f7f4ea'; g.fillRect(0, 0, w, h);
    g.fillStyle = '#2d7fd0'; g.fillRect(0, 0, w, 24);
    g.fillStyle = '#fff'; g.font = `bold 13px ${COND}`; g.textAlign = 'left'; g.fillText('PROC 4.2.1  DEPLOY', 8, 17);
    g.fillStyle = '#1c1c22'; g.font = `11px ${MONO}`;
    ['1. run tests', '2. run tests', '3. pray', '4. git push', '5. do NOT', '   reboot'].forEach((s, i) => g.fillText(s, 8, 46 + i * 20));
  });
}

export function clockTex() {
  return canvasTex(512, 168, (g, w, h) => drawClock(g, w, h, new Date(2000, 0, 1, 2, 47), 0));
}
// the station runs on GMT; the crew day is 06:00-21:30 and the cabin lights follow it,
// unless the crew has been sleep-shifted (as real crews are for dockings)
const CYCLE = { night: 'CREW NIGHT', dawn: 'WAKE-UP', day: 'CREW DAY', evening: 'PRE-SLEEP' };
export function crewCycle(d, tod = 'night') {
  const m = d.getHours() * 60 + d.getMinutes();
  const crewDay = m >= 360 && m < 1290;
  const shifted = (tod === 'night') === crewDay;
  return { label: CYCLE[tod] || CYCLE.night, shifted };
}
export function drawClock(g, w, h, d, t, tod = 'night') {
  g.fillStyle = '#05080c'; g.fillRect(0, 0, w, h);
  const p = (n) => String(n).padStart(2, '0');
  g.textAlign = 'left';
  g.fillStyle = '#5fdcc0'; g.font = `bold 20px ${MONO}`; g.fillText('GMT', 22, 40);
  g.fillStyle = '#3c9c88'; g.font = `bold 15px ${MONO}`; g.fillText('D214', 20, 64);
  g.fillStyle = '#5fdcc0'; g.font = `bold 66px ${MONO}`; g.fillText(`${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`, 70, 82);
  // lighting schedule: which crew cycle the cabin lights are on
  const c = crewCycle(d, tod);
  g.font = `bold 19px ${MONO}`;
  g.fillStyle = c.shifted ? '#ffb347' : '#3c9c88';
  g.fillText(c.shifted ? `${c.label} · SLEEP-SHIFTED` : `LIGHTS: ${c.label}`, 22, 128);
  // a sunrise every ~92 minutes
  const left = Math.max(0, Math.floor(5520 - ((t + 1800) % 5520)));
  g.fillStyle = '#e8a04a'; g.textAlign = 'right';
  g.fillText(`SUNRISE -${p(Math.floor(left / 60) % 100)}:${p(left % 60)}`, w - 22, 128);
  g.textAlign = 'left';
  g.fillStyle = '#1b2c2a'; g.fillRect(22, 142, w - 44, 4);
  g.fillStyle = '#3c9c88'; g.fillRect(22, 142, (w - 44) * (1 - left / 5520), 4);
}

export function dogTex() {
  return canvasTex(192, 224, (g, w, h) => {
    g.fillStyle = '#f4f1ea'; g.fillRect(0, 0, w, h);
    // the photo: sky, lawn, a very good boy
    const sky = g.createLinearGradient(0, 12, 0, 150); sky.addColorStop(0, '#8cc5ef'); sky.addColorStop(1, '#d6ecf6');
    g.fillStyle = sky; g.fillRect(12, 12, w - 24, 150);
    g.fillStyle = '#6fae48'; g.fillRect(12, 118, w - 24, 44);
    g.fillStyle = '#5c9a3c'; for (let i = 0; i < 14; i++) g.fillRect(14 + i * 12, 120 + (i % 3) * 9, 6, 3);
    // body
    g.fillStyle = '#d99a4a'; g.beginPath(); g.ellipse(100, 140, 46, 26, 0, 0, 7); g.fill();
    // head
    g.beginPath(); g.ellipse(96, 92, 36, 33, 0, 0, 7); g.fill();
    // ears
    g.fillStyle = '#b5762f'; g.beginPath(); g.ellipse(64, 92, 13, 26, 0.35, 0, 7); g.fill(); g.beginPath(); g.ellipse(128, 92, 13, 26, -0.35, 0, 7); g.fill();
    // snout
    g.fillStyle = '#efc58a'; g.beginPath(); g.ellipse(96, 108, 20, 15, 0, 0, 7); g.fill();
    g.fillStyle = '#2a1c16'; g.beginPath(); g.ellipse(96, 100, 7, 5, 0, 0, 7); g.fill();
    // eyes
    g.beginPath(); g.arc(82, 84, 4.2, 0, 7); g.fill(); g.beginPath(); g.arc(110, 84, 4.2, 0, 7); g.fill();
    g.fillStyle = '#fff'; g.beginPath(); g.arc(83.5, 82.5, 1.4, 0, 7); g.fill(); g.beginPath(); g.arc(111.5, 82.5, 1.4, 0, 7); g.fill();
    // tongue
    g.fillStyle = '#ec6f87'; g.beginPath(); g.ellipse(98, 121, 6, 9, 0, 0, 7); g.fill();
    // caption
    g.fillStyle = '#2b3a8a'; g.font = `italic 21px ${HAND}`; g.textAlign = 'center';
    g.fillText('good boy. miss u', w / 2, 196);
    g.font = `14px ${HAND}`; g.fillText('♥ day 1', w / 2 + 50, 216);
  });
}

export function lasagneTex() {
  return canvasTex(256, 320, (g, w, h) => {
    // foil pouch
    const f = g.createLinearGradient(0, 0, w, h); f.addColorStop(0, '#c9ccd2'); f.addColorStop(0.45, '#eef0f4'); f.addColorStop(0.55, '#aeb3bc'); f.addColorStop(1, '#d6d9de');
    g.fillStyle = f; g.fillRect(0, 0, w, h);
    g.strokeStyle = 'rgba(80,85,95,0.25)'; g.lineWidth = 2;
    for (let i = 0; i < 8; i++) { g.beginPath(); g.moveTo(0, 30 + i * 40); g.lineTo(w, 10 + i * 43); g.stroke(); }
    // label
    rr(g, 18, 70, w - 36, 200, 8); g.fillStyle = '#fbfaf6'; g.fill();
    g.fillStyle = '#c0392b'; g.fillRect(18, 70, w - 36, 12);
    g.fillStyle = '#1c1c22'; g.textAlign = 'center';
    g.font = `bold 46px ${COND}`; g.fillText('LASAGNE', w / 2, 132);
    g.font = `italic 28px ${SANS}`; g.fillText('(rehydrate)', w / 2, 168);
    g.fillStyle = '#55555f'; g.font = `16px ${MONO}`;
    g.fillText('+150 ml H2O · 80°C', w / 2, 200); g.fillText('BB 03/2031', w / 2, 222);
    // barcode
    for (let i = 0; i < 34; i++) { g.fillStyle = i % 3 ? '#1c1c22' : '#fbfaf6'; g.fillRect(70 + i * 3.5, 232, (i * 7) % 3 ? 2 : 1.4, 26); }
    // a frowny face in marker, by a previous crew member
    g.strokeStyle = '#1a3fbf'; g.lineWidth = 4; g.beginPath(); g.arc(205, 38, 22, 0, 7); g.stroke();
    g.fillStyle = '#1a3fbf'; g.beginPath(); g.arc(197, 32, 3, 0, 7); g.fill(); g.beginPath(); g.arc(213, 32, 3, 0, 7); g.fill();
    g.beginPath(); g.arc(205, 54, 10, Math.PI * 1.15, Math.PI * 1.85); g.stroke();
    // valve area
    g.fillStyle = '#8a8f99'; g.fillRect(0, h - 22, w, 22);
  });
}

export function plantPouchTex() {
  return canvasTex(128, 160, (g, w, h) => {
    const f = g.createLinearGradient(0, 0, w, 0); f.addColorStop(0, '#d9e6e2'); f.addColorStop(0.5, '#f3f7f5'); f.addColorStop(1, '#cfded9');
    g.fillStyle = f; g.fillRect(0, 0, w, h);
    g.fillStyle = 'rgba(120,90,60,0.35)'; g.fillRect(0, h * 0.55, w, h * 0.45); // substrate showing through
    rr(g, 12, 18, w - 24, 50, 5); g.fillStyle = '#ffffff'; g.fill();
    g.fillStyle = '#2c6e3a'; g.font = `bold 15px ${COND}`; g.textAlign = 'center'; g.fillText('VEG-03', w / 2, 38);
    g.fillStyle = '#56606a'; g.font = `12px ${SANS}`; g.fillText('lettuce (?)', w / 2, 56);
    g.fillStyle = '#1a3fbf'; g.font = `bold 24px ${HAND}`; g.fillText('BARRY', w / 2, 104);
  });
}

export function labelTape(text, { bg = '#f4f1e4', ink = '#16161c', w = 512, h = 64, font = `bold 30px ${MONO}` } = {}) {
  return canvasTex(w, h, (g) => {
    g.fillStyle = bg; g.fillRect(0, 0, w, h);
    g.fillStyle = ink; g.font = font; g.textAlign = 'center'; g.textBaseline = 'middle';
    g.fillText(text, w / 2, h / 2 + 2);
  });
}

export function fireCardTex() {
  return canvasTex(192, 256, (g, w, h) => {
    rr(g, 0, 0, w, h, 10); g.fillStyle = '#fbf8ef'; g.fill();
    g.fillStyle = '#c0392b'; g.fillRect(0, 0, w, 44);
    g.fillStyle = '#fff'; g.font = `bold 22px ${COND}`; g.textAlign = 'center'; g.fillText('IN CASE OF FIRE', w / 2, 30);
    g.fillStyle = '#1c1c22'; g.font = `bold 21px ${MONO}`; g.textAlign = 'left';
    ['1. git commit', '2. git push', '3. leave', '   module'].forEach((s, i) => g.fillText(s, 16, 84 + i * 34));
    g.fillStyle = '#7a7a84'; g.font = `12px ${SANS}`; g.fillText('laminated · do not remove', 16, 238);
  });
}

export function hatchTex() {
  return canvasTex(256, 256, (g, w, h) => {
    g.fillStyle = '#c9cdd3'; g.fillRect(0, 0, w, h);
    g.fillStyle = 'rgba(0,0,0,0.06)'; for (let i = 0; i < 6; i++) g.fillRect(0, i * 44, w, 2);
    g.fillStyle = '#2b2f3a'; g.font = `bold 26px ${COND}`; g.textAlign = 'center';
    g.fillText('NODE 1  →', w * 0.66, 52);
    g.font = `bold 18px ${COND}`; g.fillText('HATCH 2 · KEEP CLEAR', w / 2, 230);
  });
}

export function keyboardTex() {
  return canvasTex(256, 96, (g, w, h) => {
    g.fillStyle = '#121318'; g.fillRect(0, 0, w, h);
    const rows = [14, 14, 13, 12, 9];
    rows.forEach((n, r) => {
      const kw = (w - 8) / 14.5;
      for (let i = 0; i < n; i++) { const x = 4 + i * kw + (14 - n) * kw / 2 * (r === 4 ? 0 : 1) * 0.5; g.fillStyle = '#272a33'; rr(g, x + 1, 4 + r * 18, kw - 2, 15, 2); g.fill(); }
    });
    g.fillStyle = '#272a33'; rr(g, 70, 4 + 4 * 18, 110, 15, 2); g.fill();
  });
}

export function wrapperTex(hue) {
  return canvasTex(64, 32, (g, w, h) => {
    const f = g.createLinearGradient(0, 0, w, h); f.addColorStop(0, '#d8dbe2'); f.addColorStop(0.5, '#9aa0ab'); f.addColorStop(1, '#e8eaee');
    g.fillStyle = f; g.fillRect(0, 0, w, h);
    g.fillStyle = hue; g.fillRect(0, 10, w, 12);
    g.fillStyle = '#fff'; g.font = `bold 9px ${COND}`; g.fillText('RATION', 6, 19);
  });
}

export function ctbTex(text) {
  return canvasTex(128, 96, (g, w, h) => {
    g.fillStyle = '#e7e1d2'; g.fillRect(0, 0, w, h);
    g.fillStyle = 'rgba(0,0,0,0.08)'; for (let i = 0; i < 12; i++) g.fillRect(0, i * 8, w, 1);
    rr(g, 14, 22, w - 28, 44, 4); g.fillStyle = '#fbfaf6'; g.fill();
    g.fillStyle = '#1c1c22'; g.font = `bold 13px ${COND}`; g.textAlign = 'center';
    g.fillText('CTB 1.0', w / 2, 38); g.font = `12px ${SANS}`; g.fillText(text, w / 2, 56);
  });
}
