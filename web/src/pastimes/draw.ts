// Drawing the laptop's pastimes at a moment of their run (runs.ts): snake, bricks, mines, the feed, a typing test
// and a delivery tracker, in the laptop's own flat style. Called by the laptop inside an app window's body.
import type { SnakeRun, BricksRun, MinesRun, FeedRun, TypingRun, OrderRun } from './runs.ts';
import { BRICKS } from './runs.ts';
import { mulberry32 } from '../rng.ts';

type G = CanvasRenderingContext2D;
export interface Look { text: string; dim: string; red: string; green: string; yellow: string; accent: string; pink: string; font: string }
const rr = (g: G, x: number, y: number, w: number, h: number, r: number) => { r = Math.min(r, w / 2, h / 2); g.beginPath(); g.moveTo(x + r, y); g.arcTo(x + w, y, x + w, y + h, r); g.arcTo(x + w, y + h, x, y + h, r); g.arcTo(x, y + h, x, y, r); g.arcTo(x, y, x + w, y, r); g.closePath(); };
const fit = (g: G, s: string, w: number) => { if (g.measureText(s).width <= w) return s; let lo = 0, hi = s.length; while (lo < hi) { const m = (lo + hi + 1) >> 1; if (g.measureText(s.slice(0, m) + '…').width <= w) lo = m; else hi = m - 1; } return s.slice(0, lo) + '…'; };
const wrap = (g: G, s: string, w: number, max = 2) => { const out: string[] = []; let line = ''; for (const word of s.split(' ')) { const t = line ? line + ' ' + word : word; if (g.measureText(t).width > w && line) { out.push(line); line = word; } else line = t; } if (line) out.push(line); return out.length > max ? [...out.slice(0, max - 1), fit(g, out.slice(max - 1).join(' '), w)] : out; };
const ease = (k: number) => (k <= 0 ? 0 : k >= 1 ? 1 : k * k * (3 - 2 * k));
/** The index of the last entry whose time is at or before e. */
const upTo = (times: ArrayLike<number>, e: number) => { let lo = 0, hi = times.length - 1; if (hi < 0 || times[0]! > e) return -1; while (lo < hi) { const m = (lo + hi + 1) >> 1; if (times[m]! <= e) lo = m; else hi = m - 1; } return lo; };
function banner(g: G, L: Look, x: number, y: number, w: number, h: number, title: string, sub: string, color: string) {
  g.fillStyle = 'rgba(10,12,18,0.78)'; g.fillRect(x, y + h / 2 - 26, w, 52);
  g.textAlign = 'center'; g.textBaseline = 'middle';
  g.fillStyle = color; g.font = `bold 17px ${L.font}`; g.fillText(title, x + w / 2, y + h / 2 - 8);
  g.fillStyle = L.text; g.font = `11px ${L.font}`; g.fillText(sub, x + w / 2, y + h / 2 + 12); g.textAlign = 'left';
}
function scoreBar(g: G, L: Look, x: number, y: number, w: number, left: string, right: string) {
  g.font = `bold 10.5px ${L.font}`; g.textBaseline = 'middle'; g.fillStyle = L.dim; g.fillText(left, x + 10, y + 10);
  g.textAlign = 'right'; g.fillText(right, x + w - 10, y + 10); g.textAlign = 'left';
}

/** A game paused by hand (the dev looks away): its screen dimmed, the pause sign, the way back in. */
export function drawPaused(g: G, L: Look, x: number, y: number, w: number, h: number) {
  g.fillStyle = 'rgba(10,12,18,0.45)'; g.fillRect(x, y, w, h);
  const bw = 7, bh = 24, cx = x + w / 2, cy = y + h / 2 - 44;
  g.fillStyle = L.text; rr(g, cx - bw - 4, cy - bh / 2, bw, bh, 2); g.fill(); rr(g, cx + 4, cy - bh / 2, bw, bh, 2); g.fill();
  banner(g, L, x, y, w, h, 'PAUSED', 'press P to resume', L.yellow);
}

export function drawSnake(g: G, L: Look, x: number, y: number, w: number, h: number, R: SnakeRun, e: number) {
  const k = Math.max(0, upTo(R.times, e)), body = R.bodies[k]!, food = R.foods[k]!, over = e >= R.crashAt;
  scoreBar(g, L, x, y, w, `Score ${R.scores[k]}`, over ? 'game over' : R.round ? `round ${R.round}` : '');
  const top = y + 20, cs = Math.min((w - 16) / R.cols, (h - 28) / R.rows), ox = x + (w - cs * R.cols) / 2, oy = top + (h - 24 - cs * R.rows) / 2;
  g.fillStyle = '#0f1218'; g.fillRect(ox, oy, cs * R.cols, cs * R.rows);
  g.strokeStyle = 'rgba(255,255,255,0.12)'; g.lineWidth = 1; g.strokeRect(ox + 0.5, oy + 0.5, cs * R.cols - 1, cs * R.rows - 1);
  const at = (c: number) => [ox + (c % R.cols) * cs, oy + Math.floor(c / R.cols) * cs] as const;
  const [fx, fy] = at(food); g.fillStyle = L.red; g.beginPath(); g.arc(fx + cs / 2, fy + cs / 2, cs * 0.32, 0, 7); g.fill();
  body.forEach((c, i) => { const [bx, by] = at(c); g.fillStyle = i === 0 ? (over && Math.floor(e * 6) % 2 ? L.red : '#8af0a0') : i % 2 ? '#4fc46a' : '#45b660'; rr(g, bx + 1, by + 1, cs - 2, cs - 2, cs * 0.25); g.fill(); });
  // another round shows how it went against the best so far
  const score = R.scores[k]!, best = R.best;
  const sub = best == null ? `score ${score} · one more go?` : score > best ? `score ${score} · new best!` : score === best ? `score ${score} · equal best` : `score ${score} · best ${best}`;
  if (over && e >= R.crashAt + 0.5) banner(g, L, x, y, w, h, 'GAME OVER', sub, L.red);
}

export function drawBricks(g: G, L: Look, x: number, y: number, w: number, h: number, R: BricksRun, e: number) {
  const B = BRICKS, lost = R.misses.filter(t => t <= e).length;
  scoreBar(g, L, x, y, w, `Bricks ${R.breaks.filter(b => b.at <= e).length}/${R.cols * R.rows}${R.round ? ` · round ${R.round}` : ''}`, '● '.repeat(Math.max(0, 3 - lost)).trim());
  const top = y + 20, s = Math.min((w - 16) / B.w, (h - 28) / B.h), ox = x + (w - s * B.w) / 2, oy = top + (h - 24 - s * B.h) / 2;
  g.fillStyle = '#0f1218'; g.fillRect(ox, oy, s * B.w, s * B.h);
  const gone = new Set(R.breaks.filter(b => b.at <= e).map(b => b.brick)), bw = s / R.cols, pal = ['#ff6b6b', '#ffb84d', '#ffd166', '#6be38a', '#7fb0ff'];
  for (let i = 0; i < R.cols * R.rows; i++) { if (gone.has(i)) continue; const c = i % R.cols, r = Math.floor(i / R.cols); g.fillStyle = pal[r % pal.length]!; g.fillRect(ox + c * bw + 1.5, oy + (B.top + r * B.bh) * s + 1.5, bw - 3, B.bh * s - 3); }
  const f = Math.min(R.paddle.length - 1, Math.max(0, Math.floor(e * R.fps)));
  g.fillStyle = L.text; rr(g, ox + (R.paddle[f]! - B.pw / 2) * s, oy + B.py * s, B.pw * s, 0.018 * s, 3); g.fill();
  const bx = R.ball[f * 2]!, by = R.ball[f * 2 + 1]!;
  if (by < B.h) { g.fillStyle = '#fff'; g.beginPath(); g.arc(ox + bx * s, oy + by * s, Math.max(2.5, B.br * s), 0, 7); g.fill(); }
  if (e >= R.endAt + 0.4) banner(g, L, x, y, w, h, R.outcome === 'win' ? 'YOU WIN' : 'GAME OVER', R.outcome === 'win' ? 'every brick, gone' : `${R.breaks.length} bricks · so close`, R.outcome === 'win' ? L.green : L.red);
}

export function drawMines(g: G, L: Look, x: number, y: number, w: number, h: number, R: MinesRun, e: number) {
  const open = new Set(R.opens.filter(o => o.at <= e).flatMap(o => o.cells)), flags = new Set(R.flags.filter(f => f.at <= e).map(f => f.cell)), boom = R.boom && R.boom.at <= e ? R.boom : null;
  scoreBar(g, L, x, y, w, `⚑ ${flags.size}${R.round ? ` · round ${R.round}` : ''}`, `${Math.floor(Math.min(e, R.endAt))} s`);
  const cs = Math.min((w - 16) / R.cols, (h - 30) / R.rows), ox = x + (w - cs * R.cols) / 2, oy = y + 22 + (h - 28 - cs * R.rows) / 2;
  const near = (i: number) => { const cx = i % R.cols, cy = Math.floor(i / R.cols); let n = 0; for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) { const nx = cx + dx, ny = cy + dy; if ((dx || dy) && nx >= 0 && ny >= 0 && nx < R.cols && ny < R.rows && R.mine[ny * R.cols + nx]) n++; } return n; };
  const COL = ['', '#7fb0ff', '#6be38a', '#ff6b6b', '#c08bff', '#ffd166', '#6ee0e0', '#fff', '#aaa'];
  for (let i = 0; i < R.cols * R.rows; i++) {
    const cx = ox + (i % R.cols) * cs, cy = oy + Math.floor(i / R.cols) * cs;
    if (open.has(i)) {
      g.fillStyle = '#20242f'; g.fillRect(cx + 0.5, cy + 0.5, cs - 1, cs - 1);
      const n = near(i); if (n) { g.fillStyle = COL[n] || '#fff'; g.font = `bold ${Math.round(cs * 0.62)}px ${L.font}`; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText(String(n), cx + cs / 2, cy + cs / 2 + 0.5); g.textAlign = 'left'; }
    } else if (boom && R.mine[i]) {
      g.fillStyle = i === boom.cell ? L.red : '#3a4156'; g.fillRect(cx + 0.5, cy + 0.5, cs - 1, cs - 1);
      g.fillStyle = '#111'; g.beginPath(); g.arc(cx + cs / 2, cy + cs / 2, cs * 0.26, 0, 7); g.fill();
    } else {
      g.fillStyle = '#3a4156'; g.fillRect(cx + 0.5, cy + 0.5, cs - 1, cs - 1); g.fillStyle = '#4a5270'; g.fillRect(cx + 0.5, cy + 0.5, cs - 1, 1.2);
      if (flags.has(i)) { g.fillStyle = L.red; g.beginPath(); g.moveTo(cx + cs * 0.4, cy + cs * 0.25); g.lineTo(cx + cs * 0.72, cy + cs * 0.4); g.lineTo(cx + cs * 0.4, cy + cs * 0.55); g.fill(); g.fillStyle = L.text; g.fillRect(cx + cs * 0.38, cy + cs * 0.25, 1.2, cs * 0.5); }
    }
  }
  if (e >= R.endAt + 0.6) banner(g, L, x, y, w, h, R.outcome === 'win' ? 'CLEARED' : 'BOOM', R.outcome === 'win' ? `in ${Math.round(R.endAt)} s` : 'it was a guess, ok', R.outcome === 'win' ? L.green : L.red);
}

/** A post's small drawing (a few posts ask for one: the sourdough jar, the lasagne crisp, the nephew's picture…), in the
 *  laptop's flat style, inside a w×h box. */
export function drawPic(g: G, L: Look, name: string, x: number, y: number, w: number, h: number) {
  const bg: Record<string, string> = { jar: '#3a3224', crisp: '#3b2a22', scream: '#f2efe6', pigeon: '#2a3340', plant: '#24342a', sofa: '#33293a', glove: '#2c3138', wardrobe: '#30282a' };
  g.fillStyle = bg[name] ?? '#2a2733'; rr(g, x, y, w, h, 6); g.fill();
  const cx = x + w / 2, by = y + h - 8;
  g.save(); g.beginPath(); g.rect(x, y, w, h); g.clip(); g.lineCap = 'round'; g.lineJoin = 'round';
  if (name === 'jar') { // a jar of starter, risen over the rim, with a small briefcase beside it
    g.fillStyle = '#d9cfa8'; rr(g, cx - 14, by - 34, 28, 34, 5); g.fill();
    g.fillStyle = '#efe6c4'; g.beginPath(); g.ellipse(cx, by - 35, 17, 7, 0, 0, 7); g.fill();
    g.fillStyle = '#8a7a52'; for (const [dx, dy, r] of [[-6, -16, 2], [4, -22, 1.6], [7, -10, 1.3], [-3, -27, 1.2]] as const) { g.beginPath(); g.arc(cx + dx, by + dy, r, 0, 7); g.fill(); }
    g.fillStyle = '#4a3020'; rr(g, cx + 24, by - 12, 16, 12, 2); g.fill(); g.strokeStyle = '#4a3020'; g.lineWidth = 2; g.beginPath(); g.moveTo(cx + 29, by - 12); g.lineTo(cx + 29, by - 15); g.lineTo(cx + 35, by - 15); g.lineTo(cx + 35, by - 12); g.stroke();
  } else if (name === 'crisp') { // a lasagne pressed flat into one wavy sheet
    g.fillStyle = '#c8742e'; g.beginPath(); g.moveTo(cx - 34, by - 10); for (let i = 0; i <= 8; i++) g.lineTo(cx - 34 + i * 8.5, by - 18 - (i % 2) * 4); g.lineTo(cx + 34, by - 4); g.lineTo(cx - 34, by - 4); g.closePath(); g.fill();
    g.strokeStyle = '#8a3a1a'; g.lineWidth = 1.5; for (const k of [0, 1]) { g.beginPath(); g.moveTo(cx - 30, by - 9 - k * 4); for (let i = 1; i <= 7; i++) g.lineTo(cx - 30 + i * 8.5, by - 11 - k * 4 - (i % 2) * 2); g.stroke(); }
  } else if (name === 'scream') { // a child's drawing: a person, mouth wide open, at a rectangle
    g.strokeStyle = '#3a6ad8'; g.lineWidth = 2; g.strokeRect(cx + 4, by - 34, 30, 22); g.beginPath(); g.moveTo(cx + 19, by - 12); g.lineTo(cx + 19, by - 4); g.stroke();
    g.strokeStyle = '#e04a3a'; g.beginPath(); g.arc(cx - 20, by - 30, 8, 0, 7); g.stroke();
    g.beginPath(); g.moveTo(cx - 20, by - 22); g.lineTo(cx - 20, by - 8); g.moveTo(cx - 20, by - 8); g.lineTo(cx - 26, by); g.moveTo(cx - 20, by - 8); g.lineTo(cx - 14, by); g.moveTo(cx - 30, by - 24); g.lineTo(cx - 20, by - 17); g.lineTo(cx - 10, by - 24); g.stroke();
    g.fillStyle = '#1a1a1a'; g.beginPath(); g.ellipse(cx - 20, by - 28, 2.4, 3.4, 0, 0, 7); g.fill();
    g.strokeStyle = '#1a1a1a'; g.lineWidth = 1.2; for (const k of [0, 1, 2]) { g.beginPath(); g.moveTo(cx - 9 + k * 3, by - 33 + k * 2); g.lineTo(cx - 4 + k * 3, by - 35 + k * 2); g.stroke(); }
  } else if (name === 'pigeon') { // a pigeon proudly on its nest: one twig and a crisp packet
    g.fillStyle = '#e0b030'; g.save(); g.translate(cx + 10, by - 6); g.rotate(-0.15); rr(g, -12, -6, 24, 9, 2); g.fill(); g.restore();
    g.strokeStyle = '#7a5a3a'; g.lineWidth = 2; g.beginPath(); g.moveTo(cx - 26, by - 3); g.lineTo(cx + 2, by - 5); g.stroke();
    g.fillStyle = '#9aa3b4'; g.beginPath(); g.ellipse(cx - 10, by - 16, 15, 10, -0.2, 0, 7); g.fill();
    g.fillStyle = '#b8c0cc'; g.beginPath(); g.arc(cx + 4, by - 28, 6.5, 0, 7); g.fill();
    g.fillStyle = '#5e8a74'; g.beginPath(); g.arc(cx + 2, by - 22, 4, 0, 7); g.fill();
    g.fillStyle = '#e08a3a'; g.beginPath(); g.moveTo(cx + 10, by - 29); g.lineTo(cx + 15, by - 27); g.lineTo(cx + 10, by - 26); g.fill();
    g.fillStyle = '#111'; g.beginPath(); g.arc(cx + 6, by - 30, 1.2, 0, 7); g.fill();
  } else if (name === 'plant') { // a plant that thrives on neglect, not thriving
    g.fillStyle = '#b8643a'; g.beginPath(); g.moveTo(cx - 12, by - 16); g.lineTo(cx + 12, by - 16); g.lineTo(cx + 9, by); g.lineTo(cx - 9, by); g.closePath(); g.fill();
    g.strokeStyle = '#7a8a3a'; g.lineWidth = 2.5; for (const [dx, cy2, ex, ey] of [[-2, -32, -22, -12], [1, -36, 20, -14], [0, -30, 6, -6]] as const) { g.beginPath(); g.moveTo(cx, by - 16); g.quadraticCurveTo(cx + dx, by + cy2, cx + ex, by + ey); g.stroke(); }
    g.fillStyle = '#8a6a3a'; g.beginPath(); g.ellipse(cx - 22, by - 11, 4, 2, 0.6, 0, 7); g.fill(); g.beginPath(); g.ellipse(cx + 20, by - 13, 4, 2, -0.6, 0, 7); g.fill();
  } else if (name === 'sofa') { // a sofa wedged on a staircase
    const sw = (w - 16) / 5; g.fillStyle = '#4a4252'; for (let i = 0; i < 5; i++) g.fillRect(x + 8 + i * sw, by - 8 * (i + 1), sw + 1, 8 * (i + 1) + 8);
    g.save(); g.translate(cx, by - 26); g.rotate(-0.5); g.fillStyle = '#b04a5a'; rr(g, -26, -8, 52, 16, 4); g.fill(); g.fillStyle = '#c85a6a'; rr(g, -26, -16, 52, 9, 4); g.fill(); g.restore();
  } else if (name === 'glove') { // a lost glove on a post, waving
    g.strokeStyle = '#7a7f88'; g.lineWidth = 3; g.beginPath(); g.moveTo(cx, by); g.lineTo(cx, by - 22); g.stroke();
    g.fillStyle = '#d84a4a'; rr(g, cx - 8, by - 36, 16, 16, 4); g.fill();
    for (let k = 0; k < 4; k++) { rr(g, cx - 8 + k * 4.2, by - 46 + Math.abs(k - 1.5) * 2, 3.4, 12, 1.6); g.fill(); }
    g.save(); g.translate(cx - 9, by - 28); g.rotate(-0.8); rr(g, -2, -9, 4, 10, 2); g.fill(); g.restore();
  } else if (name === 'wardrobe') { // a wardrobe, leaning
    g.save(); g.translate(cx, by); g.rotate(0.16); g.fillStyle = '#a07a52'; g.fillRect(-14, -40, 28, 40); g.strokeStyle = '#5a4030'; g.lineWidth = 1.5; g.beginPath(); g.moveTo(0, -38); g.lineTo(0, -2); g.stroke();
    g.fillStyle = '#e0c080'; g.beginPath(); g.arc(-3, -20, 1.4, 0, 7); g.arc(3, -20, 1.4, 0, 7); g.fill(); g.restore();
    g.fillStyle = '#ccc'; g.beginPath(); g.arc(cx + 26, by - 3, 2, 0, 7); g.fill();
  }
  g.restore();
}

/** One card's height for a post: its name, up to four lines of text, a poll's bars or a drawing, its counts. */
const PIC_H = 58, POLL_ROW = 17;
function cardOf(g: G, L: Look, p: FeedRun['posts'][number], tw: number) {
  g.font = `10.5px ${L.font}`;
  const lines = p.text ? wrap(g, p.text, tw, 4) : [];
  const extra = p.poll ? p.poll.length * POLL_ROW + 4 : p.pic ? PIC_H + 6 : 0;
  return { lines, h: 26 + lines.length * 13 + extra + 20 };
}

export function drawFeed(g: G, L: Look, x: number, y: number, w: number, h: number, R: FeedRun, e: number) {
  const gap = 10, cw = Math.min(w - 32, 320), cx = x + (w - cw) / 2, tw = cw - 20;
  // each card sized to what it holds, so three or four posts show at once
  const cards = R.posts.map(p => cardOf(g, L, p, tw)), tops: number[] = [];
  let acc = 0; for (const c of cards) { tops.push(acc); acc += c.h + gap; }
  // flick k moves from post k to post k+1
  const k = upTo(R.flicks, e), off = k < 0 ? 0 : tops[k]! + ease((e - R.flicks[k]!) / 0.35) * (cards[k]!.h + gap);
  const liked = new Set(R.likes.filter(l => l.at <= e).map(l => l.post));
  g.save(); g.beginPath(); g.rect(x, y, w, h); g.clip();
  R.posts.forEach((p, i) => {
    const c = cards[i]!, top = y + 10 + tops[i]! - off; if (top > y + h || top + c.h < y) return;
    g.fillStyle = '#211d27'; rr(g, cx, top, cw, c.h, 8); g.fill();
    g.textBaseline = 'middle';
    g.fillStyle = L.dim; g.font = `bold 9.5px ${L.font}`; g.fillText(fit(g, '@' + p.by + (p.re ? `  ↳ replying to @${p.re}` : ''), tw), cx + 10, top + 13);
    g.fillStyle = L.text; g.font = `10.5px ${L.font}`; c.lines.forEach((l, j) => g.fillText(l, cx + 10, top + 30 + j * 13));
    let yy = top + 24 + c.lines.length * 13 + 2;
    if (p.poll) { // a poll, already voted: each option's share as a bar
      const shownAt = i === 0 ? 0 : R.flicks[i - 1] ?? 0, grow = ease((e - shownAt - 0.3) / 0.8), top1 = Math.max(...p.poll.map(o => o[1]));
      for (const [label, share] of p.poll) {
        g.fillStyle = 'rgba(255,255,255,0.08)'; rr(g, cx + 10, yy, tw, POLL_ROW - 3, 4); g.fill();
        g.fillStyle = share === top1 ? 'rgba(127,176,255,0.45)' : 'rgba(255,255,255,0.16)'; rr(g, cx + 10, yy, Math.max(6, tw * share / 100 * grow), POLL_ROW - 3, 4); g.fill();
        g.fillStyle = L.text; g.font = `9.5px ${L.font}`; g.fillText(fit(g, label, tw - 40), cx + 15, yy + (POLL_ROW - 3) / 2);
        g.textAlign = 'right'; g.fillText(`${Math.round(share * grow)}%`, cx + 10 + tw - 5, yy + (POLL_ROW - 3) / 2); g.textAlign = 'left';
        yy += POLL_ROW;
      }
    } else if (p.pic) drawPic(g, L, p.pic, cx + 10, yy + 2, tw, PIC_H);
    g.textBaseline = 'middle';
    g.fillStyle = liked.has(i) ? L.pink : L.dim; g.font = `9px ${L.font}`; g.fillText(`${liked.has(i) ? '♥' : '♡'} ${37 + (i * 53 + p.text.length * 7) % 900}   ↻ ${(i * 17 + p.text.length) % 90}`, cx + 10, top + c.h - 11);
  });
  // the end of the feed
  const end = y + 10 + acc - off;
  if (end < y + h) { g.fillStyle = L.dim; g.font = `11px ${L.font}`; g.textAlign = 'center'; g.fillText("✓ You're all caught up", x + w / 2, end + 14); g.textAlign = 'left'; }
  g.restore();
}

export function drawTyping(g: G, L: Look, x: number, y: number, w: number, h: number, R: TypingRun, e: number) {
  const k = upTo(R.keys.map(q => q.at), e), typed = k >= 0 ? R.keys[k]!.typed : '', done = e >= R.endAt;
  const secs = Math.max(0.5, Math.min(e, R.endAt) - (R.keys[0]?.at ?? 0)), live = Math.round((typed.length / 5) / (secs / 60));
  scoreBar(g, L, x, y, w, done ? '' : 'Type this:', done ? '' : `${k >= 0 ? live : 0} wpm`);
  const fs = 14; g.font = `${fs}px ${L.font}`; g.textBaseline = 'middle';
  // the line to type, wrapped; what's typed drawn over it (right in white, wrong in red), a caret where it's up to
  const words = R.text.split(' '), lines: string[] = []; let line = '';
  for (const wd of words) { const t = line ? line + ' ' + wd : wd; if (g.measureText(t).width > w - 40 && line) { lines.push(line + ' '); line = wd; } else line = t; }
  lines.push(line);
  let idx = 0; const ly0 = y + 40;
  lines.forEach((ln, li) => {
    const ly = ly0 + li * (fs + 10); let lx = x + 20;
    for (const ch of ln) {
      const t = typed[idx]; g.fillStyle = t === undefined ? 'rgba(215,218,227,0.35)' : t === ch ? L.text : L.red;
      if (t !== undefined && t !== ch) { g.fillStyle = 'rgba(255,107,107,0.25)'; g.fillRect(lx, ly - fs / 2 - 1, g.measureText(ch).width, fs + 2); g.fillStyle = L.red; }
      g.fillText(t !== undefined && t !== ch && ch === ' ' ? '·' : ch, lx, ly);
      if (idx === typed.length && !done && Math.floor(e * 2.4) % 2 === 0) { g.fillStyle = L.accent; g.fillRect(lx - 1, ly - fs / 2, 1.5, fs); }
      lx += g.measureText(ch).width; idx++;
    }
  });
  // the result against the best so far (this visit's), else a word for a clean or a fast one
  const vs = R.best == null ? (R.accuracy === 100 ? ' · flawless' : R.wpm > 65 ? ' · fast fingers' : '') : R.wpm > R.best ? ' · new best!' : ` · best ${R.best}`;
  if (done) banner(g, L, x, y, w, h, `${R.wpm} wpm`, `${R.accuracy}% accuracy${vs}`, R.best != null && R.wpm > R.best ? L.green : R.restarted ? L.yellow : L.green);
}

export function drawOrder(g: G, L: Look, x: number, y: number, w: number, h: number, R: OrderRun, e: number) {
  const mk = upTo(R.minutes.map(m => m.at), e), min = R.minutes[Math.max(0, mk)]!.min, arriving = R.arrivingAt != null && e >= R.arrivingAt;
  const delivered = R.deliveredAt != null && e >= R.deliveredAt;
  g.textBaseline = 'middle';
  g.fillStyle = L.text; g.font = `bold 12px ${L.font}`; g.fillText(fit(g, R.order.dish, w - 24), x + 12, y + 16);
  g.fillStyle = L.dim; g.font = `10px ${L.font}`; g.fillText(fit(g, `${R.order.place} · on its way with ${R.order.driver}`, w - 24), x + 12, y + 32);
  // the map: blocks, a route from the restaurant to home, the driver's dot along it
  const mx = x + 12, my = y + 46, mw = w - 24, mh = h - 104, r = mulberry32(R.seed);
  g.fillStyle = '#1b2230'; rr(g, mx, my, mw, mh, 8); g.fill();
  g.fillStyle = '#222b3b'; for (let i = 0; i < 14; i++) { g.fillRect(mx + r() * (mw - 40), my + r() * (mh - 30), 20 + r() * 40, 12 + r() * 26); }
  const pts: Array<[number, number]> = [[mx + 24, my + mh - 20]]; let px = mx + 24, py = my + mh - 20;
  for (let i = 0; i < 5; i++) { if (i % 2 === 0) px += (mw - 48) / 3 * (0.6 + r() * 0.5); else py -= (mh - 40) / 3 * (0.6 + r() * 0.5); pts.push([Math.min(px, mx + mw - 24), Math.max(py, my + 20)]); }
  pts.push([mx + mw - 24, my + 20]);
  g.strokeStyle = 'rgba(127,176,255,0.55)'; g.lineWidth = 4; g.lineJoin = 'round'; g.beginPath(); pts.forEach(([a, b], i) => (i ? g.lineTo(a, b) : g.moveTo(a, b))); g.stroke();
  const seg = pts.slice(1).map((p, i) => Math.hypot(p[0] - pts[i]![0], p[1] - pts[i]![1])), total = seg.reduce((a, b) => a + b, 0);
  const rk = upTo(R.route.map(q => q.at), e), a0 = R.route[Math.max(0, rk)]!, a1 = R.route[Math.min(R.route.length - 1, rk + 1)]!;
  const p = a1.at > a0.at ? a0.p + (a1.p - a0.p) * ease((e - a0.at) / (a1.at - a0.at)) : a0.p;
  let d = p * total, i = 0; while (i < seg.length - 1 && d > seg[i]!) { d -= seg[i]!; i++; }
  const [x0, y0] = pts[i]!, [x1, y1] = pts[i + 1]!, q = seg[i] ? d / seg[i]! : 0;
  g.fillStyle = L.yellow; g.beginPath(); g.arc(pts[0]![0], pts[0]![1], 5, 0, 7); g.fill();
  g.fillStyle = L.green; g.beginPath(); g.arc(pts.at(-1)![0], pts.at(-1)![1], 6, 0, 7); g.fill();
  g.fillStyle = '#fff'; g.beginPath(); g.arc(x0 + (x1 - x0) * q, y0 + (y1 - y0) * q, 6 + Math.sin(e * 5) * 0.8, 0, 7); g.fill();
  g.fillStyle = L.accent; g.beginPath(); g.arc(x0 + (x1 - x0) * q, y0 + (y1 - y0) * q, 3.5, 0, 7); g.fill();
  // the time left, and whatever the app last said
  g.fillStyle = arriving ? L.green : L.text; g.font = `bold 15px ${L.font}`; g.fillText(delivered ? 'Delivered ✓' : arriving ? 'Arriving now' : `${min} min away`, x + 12, y + h - 44);
  const note = delivered ? { text: R.done } : [...R.notes].reverse().find(n => n.at <= e);
  if (note) { g.fillStyle = L.dim; g.font = `10.5px ${L.font}`; wrap(g, note.text, w - 24).forEach((l, j) => g.fillText(l, x + 12, y + h - 24 + j * 13)); }
}
