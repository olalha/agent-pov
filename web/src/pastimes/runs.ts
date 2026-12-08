// Laptop pastimes as runs: each is played out once, when it starts, from a seed of its own (a fresh one each time,
// so no two games go the same way): what the screen shows at any moment, the sounds it makes, and when it is over.
// The play is a person's: late turns and near misses in snake, a paddle that guesses, thinking pauses and the odd
// wrong guess in mines, a typo now and then. Pure: the laptop draws a run at its elapsed time; tests play many seeds.
import { mulberry32 } from '../rng.ts';

const TICKS = ['type_tick_1', 'type_tick_2', 'type_tick_3', 'type_tick_4', 'type_tick_5'] as const;
export type PastimeSound = 'game_blip' | 'game_bounce' | 'game_over' | 'game_win' | 'game_boom' | 'order_chime' | 'click' | (typeof TICKS)[number];
export interface Sound { at: number; sound: PastimeSound }
/** How loud each pastime sound plays (on the Effects layer): the laptop's games and texts sit under the room. */
export const PASTIME_GAIN: Record<string, number> = { game_blip: 0.22, game_bounce: 0.18, game_over: 0.3, game_win: 0.3, game_boom: 0.3, order_chime: 0.32, click: 0.2, text_in: 0.26, msg_send: 0.26 };
export const pastimeGain = (name: string): number => PASTIME_GAIN[name] ?? (name.startsWith('type_tick') ? 0.14 : 0.3);
export interface RunBase {
  /** Seconds until the pastime is over (its last screen included). */ length: number; sounds: Sound[];
  /** A game played again after a loss ("one more go?"): which round, and the best score of the ones before. */
  round?: number; best?: number;
}
type Rng = () => number;
const pick = <T>(r: Rng, a: readonly T[]): T => a[Math.floor(r() * a.length)]!;
/** A pause a person takes: mostly short, now and then long (log-normal around `mid`). */
const pause = (r: Rng, mid: number, spread = 0.5) => mid * Math.exp(spread * (r() + r() + r() - 1.5) * 1.4);

// ------------------------------------------------------------------ snake
export interface SnakeRun extends RunBase {
  kind: 'snake'; cols: number; rows: number;
  /** One entry per move: when it happened, the body (cells, head first), the food, the score. */
  times: number[]; bodies: number[][]; foods: number[]; scores: number[]; crashAt: number; outcome: 'loss';
}
const DIRS = [[1, 0], [0, 1], [-1, 0], [0, -1]] as const;
export function playSnake(seed: number): SnakeRun {
  const r = mulberry32(seed), cols = 18, rows = 11, n = cols * rows;
  const tick = 0.11 + r() * 0.06, skill = 0.9 + r() * 0.08, patience = 22 + r() * 35, late = 0.15 + r() * 0.25;
  const at = (c: number) => [c % cols, Math.floor(c / cols)] as const, cell = (x: number, y: number) => y * cols + x;
  let dir = Math.floor(r() * 4);
  const hx = 4 + Math.floor(r() * (cols - 8)), hy = 3 + Math.floor(r() * (rows - 6));
  let body = [0, 1, 2].map(k => cell(hx - DIRS[dir]![0] * k, hy - DIRS[dir]![1] * k));
  const free = () => { const taken = new Set(body); const c: number[] = []; for (let i = 0; i < n; i++) if (!taken.has(i)) c.push(i); return c; };
  let food = pick(r, free()), score = 0, t = 0.5, delayed = false;
  const times = [t], bodies = [body.slice()], foods = [food], scores = [0], sounds: Sound[] = [];
  const next = (d: number) => { const [x, y] = at(body[0]!); return [x + DIRS[d]![0], y + DIRS[d]![1]] as const; };
  const deadly = (d: number) => { const [x, y] = next(d); if (x < 0 || y < 0 || x >= cols || y >= rows) return true; const c = cell(x, y), tail = body[body.length - 1]; return body.includes(c) && !(c === tail && c !== food); };
  const room = (d: number) => { // cells reachable from the next square: a good player avoids the small pockets
    const [x0, y0] = next(d); const seen = new Set(body), stack = [cell(x0, y0)]; let k = 0;
    while (stack.length && k < 120) { const c = stack.pop()!; if (seen.has(c)) continue; seen.add(c); k++; const [x, y] = at(c); for (const [dx, dy] of DIRS) { const nx = x + dx, ny = y + dy; if (nx >= 0 && ny >= 0 && nx < cols && ny < rows) stack.push(cell(nx, ny)); } }
    return k;
  };
  for (let step = 0; step < 900; step++) {
    t += tick;
    const [x, y] = at(body[0]!), [fx, fy] = at(food), dx = fx - x, dy = fy - y;
    // where a person steers: along the current line until level with the food, then turn (an L), now and then a beat late
    let want = dir;
    const horiz = dir % 2 === 0, along = horiz ? dx : dy, across = horiz ? dy : dx;
    if (along === 0 || Math.sign(along) !== (horiz ? DIRS[dir]![0] : DIRS[dir]![1])) {
      if (across !== 0) { const d = horiz ? (across > 0 ? 1 : 3) : (across > 0 ? 0 : 2); if (!delayed && r() < late) delayed = true; else { want = d; delayed = false; } }
      else if (along !== 0) want = horiz ? (r() < 0.5 ? 1 : 3) : (r() < 0.5 ? 0 : 2); // food behind: swing round
    }
    if (want === dir && r() < 0.025) want = (dir + (r() < 0.5 ? 1 : 3)) % 4; // fidgeting: a pointless turn
    if ((want + 2) % 4 === dir) want = dir;
    // danger ahead: noticed (a near miss) or not (the end); worse with time and length
    const tired = Math.max(0, (t - patience) / 25) * 0.5 + body.length * 0.0025 + (t > 75 ? 1 : 0);
    if (deadly(want)) {
      const safe = [0, 1, 2, 3].filter(d => (d + 2) % 4 !== dir && !deadly(d));
      if (safe.length && r() < skill - tired) want = r() < 0.6 ? safe.sort((a, b) => room(b) - room(a))[0]! : pick(r, safe);
    }
    dir = want;
    if (deadly(dir)) { // the crash: the game over screen shows for a moment
      const crashAt = t; sounds.push({ at: crashAt + 0.1, sound: 'game_over' });
      return { kind: 'snake', cols, rows, times, bodies, foods, scores, crashAt, outcome: 'loss', length: crashAt + 2.6, sounds };
    }
    const [nx, ny] = next(dir), head = cell(nx, ny);
    body = [head, ...body];
    if (head === food) { score++; sounds.push({ at: t, sound: 'game_blip' }); const f = free(); if (!f.length) break; food = pick(r, f); } else body.pop();
    times.push(t); bodies.push(body.slice()); foods.push(food); scores.push(score);
  }
  const crashAt = t; sounds.push({ at: crashAt + 0.1, sound: 'game_over' });
  return { kind: 'snake', cols, rows, times, bodies, foods, scores, crashAt, outcome: 'loss', length: crashAt + 2.6, sounds };
}

// ------------------------------------------------------------------ bricks
export interface BricksRun extends RunBase {
  kind: 'bricks'; cols: number; rows: number; fps: number;
  /** Per frame (fps): the ball's x and y and the paddle's x, in a field 1 wide and 0.72 high. */
  ball: Float32Array; paddle: Float32Array; breaks: Array<{ at: number; brick: number }>; misses: number[]; lives: number;
  endAt: number; outcome: 'win' | 'loss';
}
export const BRICKS = { w: 1, h: 0.72, top: 0.09, bh: 0.034, py: 0.66, pw: 0.17, br: 0.012 };
export function playBricks(seed: number): BricksRun {
  const r = mulberry32(seed), B = BRICKS, cols = 8, rows = 3 + Math.floor(r() * 2), dt = 1 / 60, fps = 30;
  const alive = new Array(cols * rows).fill(true);
  const patience = 12 + r() * 25, reaction = 0.18 + r() * 0.16, steady = 0.5 + r() * 0.55;
  let lives = 3, t = 0, bx = 0.5, by = B.py - 0.03, vx = 0, vy = 0, px = 0.5, target = 0.5, nextLook = 0, serveAt = 0.7, speed = 0.62 + r() * 0.1;
  const ball: number[] = [], paddle: number[] = [], breaks: Array<{ at: number; brick: number }> = [], misses: number[] = [], sounds: Sound[] = [];
  const landing = () => { // where the ball will come down, walls included (what a player reads off the screen)
    let x = bx, y = by, ux = vx, uy = vy; for (let k = 0; k < 400 && y < B.py; k++) { x += ux * 0.01; y += uy * 0.01; if (x < B.br || x > 1 - B.br) ux = -ux; if (y < B.br) uy = -uy; } return Math.max(0, Math.min(1, x));
  };
  let outcome: 'win' | 'loss' = 'loss', endAt = 0;
  for (let f = 0; f < 60 * 90; f++) {
    t += dt;
    if (serveAt && t >= serveAt) { const a = (r() < 0.5 ? -1 : 1) * (0.5 + r() * 0.5); vx = Math.sin(a) * speed; vy = -Math.cos(a) * speed; serveAt = 0; }
    if (serveAt) { bx = px; by = B.py - 0.03; }
    else {
      bx += vx * dt; by += vy * dt;
      if (bx < B.br) { bx = B.br; vx = Math.abs(vx); } if (bx > 1 - B.br) { bx = 1 - B.br; vx = -Math.abs(vx); } if (by < B.br) { by = B.br; vy = Math.abs(vy); }
      const bw = 1 / cols, c = Math.floor(bx / bw), rr = Math.floor((by - B.top) / B.bh);
      if (rr >= 0 && rr < rows && c >= 0 && c < cols && alive[rr * cols + c]) {
        alive[rr * cols + c] = false; breaks.push({ at: t, brick: rr * cols + c }); sounds.push({ at: t, sound: 'game_blip' }); vy = -vy; speed = Math.min(0.95, speed * 1.02);
        const k = speed / Math.hypot(vx, vy); vx *= k; vy *= k;
        if (alive.every(a => !a)) { outcome = 'win'; endAt = t; sounds.push({ at: t + 0.2, sound: 'game_win' }); break; }
      }
      if (vy > 0 && by >= B.py - B.br && by - vy * dt < B.py - B.br) {
        if (Math.abs(bx - px) <= B.pw / 2 + B.br) { // the paddle: the angle follows where it hit
          const off = (bx - px) / (B.pw / 2), a = off * 1.05; vx = Math.sin(a) * speed; vy = -Math.cos(a) * speed; by = B.py - B.br; sounds.push({ at: t, sound: 'game_bounce' });
        }
      }
      if (by > B.h + 0.02) { // missed
        lives--; misses.push(t);
        if (!lives) { endAt = t; sounds.push({ at: t + 0.1, sound: 'game_over' }); break; }
        serveAt = t + 1.1;
      }
    }
    // the player: looks every so often, guesses where it lands (worse when tired or fast), moves there
    if (t >= nextLook) {
      nextLook = t + reaction * (0.7 + r() * 0.6);
      const tired = Math.max(0, (t - patience) / 20) + (t > 80 ? 3 : 0), sigma = (0.03 + 0.06 * tired + 0.08 * (speed - 0.5)) / steady;
      const err = (r() + r() + r() - 1.5) * sigma * 2;
      target = vy > 0 ? landing() + err + (r() - 0.5) * 0.05 : px + (bx - px) * 0.3;
    }
    const maxV = 0.95 * dt; px += Math.max(-maxV, Math.min(maxV, (target - px) * 0.25)); px = Math.max(B.pw / 2, Math.min(1 - B.pw / 2, px));
    if (f % (60 / fps) === 0) { ball.push(bx, by); paddle.push(px); }
  }
  if (!endAt) { endAt = t; sounds.push({ at: t + 0.1, sound: 'game_over' }); }
  return { kind: 'bricks', cols, rows, fps, ball: Float32Array.from(ball), paddle: Float32Array.from(paddle), breaks, misses, lives, endAt, outcome, length: endAt + 2.6, sounds };
}

// ------------------------------------------------------------------ mines
export interface MinesRun extends RunBase {
  kind: 'mines'; cols: number; rows: number; mine: boolean[];
  opens: Array<{ at: number; cells: number[] }>; flags: Array<{ at: number; cell: number }>; boom: { at: number; cell: number } | null; endAt: number; outcome: 'win' | 'loss';
}
export function playMines(seed: number): MinesRun {
  const r = mulberry32(seed), cols = 14, rows = 8, n = cols * rows, density = 0.12 + r() * 0.04;
  const xy = (c: number) => [c % cols, Math.floor(c / cols)] as const;
  const around = (c: number) => { const [x, y] = xy(c), out: number[] = []; for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) { const nx = x + dx, ny = y + dy; if ((dx || dy) && nx >= 0 && ny >= 0 && nx < cols && ny < rows) out.push(ny * cols + nx); } return out; };
  const first = (2 + Math.floor(r() * (rows - 4))) * cols + 2 + Math.floor(r() * (cols - 4)), safeStart = new Set([first, ...around(first)]);
  const mine = new Array(n).fill(false), spots = [...Array(n).keys()].filter(c => !safeStart.has(c));
  for (let k = Math.round(n * density); k > 0 && spots.length; k--) mine[spots.splice(Math.floor(r() * spots.length), 1)[0]!] = true;
  const near = (c: number) => around(c).filter(a => mine[a]).length, open = new Set<number>(), flagged = new Set<number>();
  const reveal = (c: number) => { const got: number[] = [], st = [c]; while (st.length) { const k = st.pop()!; if (open.has(k) || mine[k]) continue; open.add(k); got.push(k); if (!near(k)) st.push(...around(k)); } return got; };
  const safeTotal = mine.filter(m => !m).length, lose = r() < 0.38, loseAt = 0.3 + r() * 0.6;
  const opens: Array<{ at: number; cells: number[] }> = [], flags: Array<{ at: number; cell: number }> = [], sounds: Sound[] = [];
  let t = 0.6 + r() * 0.6, last = first;
  opens.push({ at: t, cells: reveal(first) }); sounds.push({ at: t, sound: 'click' });
  for (let step = 0; step < 400; step++) {
    const frontier = [...Array(n).keys()].filter(c => !open.has(c) && around(c).some(a => open.has(a)));
    const danger = frontier.filter(c => mine[c] && !flagged.has(c));
    // a safe cell walled off by mines: only a guess reaches it (this one goes well)
    let safe = frontier.filter(c => !mine[c]);
    if (!safe.length) safe = [...Array(n).keys()].filter(c => !open.has(c) && !mine[c]);
    if (!safe.length) break;
    const quick = t > 45 ? 0.5 : 1;
    if (lose && opens.length >= 5 && open.size / safeTotal >= loseAt && danger.length) { // a guess that goes wrong, after a long look
      t += pause(r, 1.8, 0.4); const cell = pick(r, danger); sounds.push({ at: t, sound: 'click' }, { at: t + 0.05, sound: 'game_boom' });
      return { kind: 'mines', cols, rows, mine, opens, flags, boom: { at: t, cell }, endAt: t, outcome: 'loss', length: t + 3, sounds };
    }
    if (danger.length && r() < 0.16) { const c = pick(r, danger); t += pause(r, 0.6, 0.4) * quick; flagged.add(c); flags.push({ at: t, cell: c }); sounds.push({ at: t, sound: 'click' }); continue; }
    // the next click: near the last one (a person works a corner), sometimes after a long think
    const [lx, ly] = xy(last), w = safe.map(c => { const [x, y] = xy(c); return 1 / (1 + ((x - lx) ** 2 + (y - ly) ** 2)); });
    let k = r() * w.reduce((a, b) => a + b, 0), c = safe[0]!; for (let i = 0; i < safe.length; i++) { k -= w[i]!; if (k <= 0) { c = safe[i]!; break; } }
    t += (r() < 0.12 ? pause(r, 2.2, 0.3) : pause(r, 0.75, 0.5)) * quick;
    last = c; opens.push({ at: t, cells: reveal(c) }); sounds.push({ at: t, sound: 'click' });
  }
  sounds.push({ at: t + 0.25, sound: 'game_win' });
  return { kind: 'mines', cols, rows, mine, opens, flags, boom: null, endAt: t, outcome: 'win', length: t + 3, sounds };
}

// ------------------------------------------------------------------ feed, typing test, delivery tracker
/** A post: plain text, or a poll (its options and their shares), a reply to another account, or one with a small drawing. */
export interface Post { by: string; text: string; poll?: Array<[string, number]>; re?: string; pic?: string }
export interface FeedRun extends RunBase { kind: 'feed'; posts: Post[]; flicks: number[]; likes: Array<{ at: number; post: number }> }
/** A scroll through the posts, each looked at for a while (a quick skip, a long look at a good one or a poll), now and then a like. */
export function scrollFeed(seed: number, posts: Post[]): FeedRun {
  const r = mulberry32(seed), flicks: number[] = [], likes: Array<{ at: number; post: number }> = [], sounds: Sound[] = [];
  let t = 1.2 + r() * 1.5;
  for (let i = 0; i < posts.length - 1; i++) {
    const p = posts[i]!, words = p.text.split(' ').length + (p.poll ? 6 : 0);
    if (r() < 0.22) { const at = t - pause(r, 0.6, 0.3); likes.push({ at, post: i }); sounds.push({ at, sound: 'click' }); }
    flicks.push(t); t += r() < 0.15 ? 0.5 + r() * 0.4 : pause(r, 1.6 + words * 0.11, 0.4);
  }
  return { kind: 'feed', posts, flicks, likes, length: t + 1.5, sounds };
}
export interface TypingRun extends RunBase { kind: 'typing'; text: string; keys: Array<{ at: number; typed: string }>; endAt: number; wpm: number; accuracy: number; restarted: boolean }
const NEIGHBOUR = 'qwertyuiopasdfghjklzxcvbnm';
/** A typing test: a person's rhythm (faster inside words, a beat at the spaces), a typo now and then, noticed and fixed;
 *  now and then a bad start (a run of wrong keys, a pause, the lot cleared) and a second go. A clean run is rare. */
export function typeTest(seed: number, text: string): TypingRun {
  const r = mulberry32(seed), cps = 4.2 + r() * 3, slip = 0.03 + r() * 0.04, keys: Array<{ at: number; typed: string }> = [], sounds: Sound[] = [];
  let t = 1.4 + r(), typed = '', strokes = 0, wrong = 0;
  const key = (s: string) => { t += Math.max(0.04, (1 / cps) * (0.55 + r() * 0.9)); typed = s; strokes++; keys.push({ at: t, typed }); sounds.push({ at: t, sound: pick(r, TICKS) }); };
  const typo = (ch: string) => NEIGHBOUR[(NEIGHBOUR.indexOf(ch.toLowerCase()) + (r() < 0.5 ? 1 : 25)) % 26] || 'x';
  // a bad start: the fingers on the wrong keys for a word or three, a stare, then everything cleared and a second go
  const restarted = r() < 0.15;
  if (restarted) {
    const upto = Math.min(text.length - 1, 8 + Math.floor(r() * 14));
    for (let i = 0; i < upto; i++) { const ch = text[i]!; const bad = /[a-z]/i.test(ch) && r() < 0.35; if (bad) wrong++; key(typed + (bad ? typo(ch) : ch)); }
    t += pause(r, 1.1, 0.3); typed = ''; keys.push({ at: t, typed }); sounds.push({ at: t, sound: 'click' }); t += pause(r, 0.8, 0.3);
  }
  const startAt = t;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i]!;
    if (ch === ' ' && r() < 0.25) t += pause(r, 0.25, 0.4);
    if (/[a-z]/i.test(ch) && r() < slip) { // a typo: a key or two more before it's seen, then fixed
      wrong++;
      key(typed + typo(ch)); const more = Math.floor(r() * 2); for (let k = 0; k < more && i + 1 + k < text.length; k++) key(typed + text[i + 1 + k]);
      t += pause(r, 0.3, 0.3); for (let k = 0; k <= more; k++) { t += 0.09; typed = typed.slice(0, -1); keys.push({ at: t, typed }); sounds.push({ at: t, sound: pick(r, TICKS) }); }
    }
    key(typed + ch);
  }
  // the speed of the go that counted; the accuracy of every key pressed
  const endAt = t, first = keys.find(k => k.at > startAt)!, wpm = Math.round((text.length / 5) / ((endAt - first.at + 1 / cps) / 60)), accuracy = Math.round(100 * (1 - wrong / Math.max(1, strokes)));
  sounds.push({ at: endAt + 0.4, sound: wrong ? 'click' : 'game_win' });
  return { kind: 'typing', text, keys, endAt, wpm, accuracy, restarted, length: endAt + 3.5, sounds };
}
export interface Order { dish: string; place: string; driver: string }
/** One look at a delivery on its way (pick.ts keeps the trip between looks): where it is, what the app says, and on
 *  the last look the food reaching the door. */
export interface OrderCheck {
  order: Order;
  /** Minutes left as the look opens, and the whole trip's minutes (where the dot sits). */
  minutes: number; trip: number;
  /** The last look: it ends at the door. */
  final: boolean;
  /** What the app says on this look ({driver} already filled in), and on arrival. */
  notes: string[]; done: string;
}
export interface OrderRun extends RunBase {
  kind: 'order'; order: Order; minutes: Array<{ at: number; min: number }>; notes: Array<{ at: number; text: string }>;
  /** The driver's dot along the route (0–1), over time. */
  route: Array<{ at: number; p: number }>;
  /** The last look: "Arriving now", the room hears the door (arriveAt), then "Delivered". Null on the others. */
  arrivingAt: number | null; arriveAt: number | null; deliveredAt: number | null; done: string; seed: number;
}
/** Checking on a delivery: the minutes left tick down (or don't), the dot crawls, the app says something odd; the
 *  last look ends with the food at the door. */
export function trackOrder(seed: number, c: OrderCheck): OrderRun {
  const r = mulberry32(seed), sounds: Sound[] = [], minutes: Array<{ at: number; min: number }> = [], said: Array<{ at: number; text: string }> = [];
  const pAt = (min: number) => Math.max(0.04, Math.min(0.97, 1 - min / Math.max(c.trip, 1)));
  let min = Math.max(1, Math.round(c.minutes)), t = 0;
  const route = [{ at: 0, p: pAt(min) }]; minutes.push({ at: 0, min });
  let noteAt = 2 + r() * 2;
  for (const n of c.notes) { said.push({ at: noteAt, text: n }); sounds.push({ at: noteAt, sound: 'order_chime' }); noteAt += 6 + r() * 4; }
  if (!c.final) {
    // a look of a few seconds: the dot creeps, the minutes may tick down once (or, stuck, up)
    const look = Math.max(noteAt + 1, 16 + r() * 12);
    while (t < look - 3) {
      t += 4 + r() * 4;
      const before = min;
      if (r() < 0.25) min = r() < 0.3 ? min + 1 : Math.max(1, min - 1);
      route.push({ at: t, p: Math.max(route.at(-1)!.p, pAt(min) + (r() - 0.5) * 0.02) });
      if (min !== before) { minutes.push({ at: t, min }); sounds.push({ at: t, sound: 'order_chime' }); }
    }
    return { kind: 'order', order: c.order, minutes, notes: said, route, arrivingAt: null, arriveAt: null, deliveredAt: null, done: '', seed, length: look + 2, sounds };
  }
  // the last look: the minutes run out, "Arriving now", the door, "Delivered"
  min = Math.min(min, 3); minutes[0]!.min = min; route[0]!.p = pAt(min);
  t = Math.max(3, noteAt - 4);
  while (min > 1) { t += 3 + r() * 3; min--; minutes.push({ at: t, min }); route.push({ at: t, p: pAt(min) }); sounds.push({ at: t, sound: 'order_chime' }); }
  const arrivingAt = Math.max(t + 3 + r() * 3, noteAt - 2);
  minutes.push({ at: arrivingAt, min: 0 }); route.push({ at: arrivingAt, p: 1 }); sounds.push({ at: arrivingAt, sound: 'order_chime' });
  const arriveAt = arrivingAt + 2 + r() * 1.5, deliveredAt = arriveAt + 2.2 + r();
  sounds.push({ at: deliveredAt, sound: 'order_chime' });
  return { kind: 'order', order: c.order, minutes, notes: said.filter(n => n.at < arrivingAt), route, arrivingAt, arriveAt, deliveredAt, done: c.done, seed, length: deliveredAt + 3.5, sounds };
}

export type PastimeRun = SnakeRun | BricksRun | MinesRun | FeedRun | TypingRun | OrderRun;
/** What happens in a pastime that the dev may answer with a sound of their own: a game lost or won, as its end sounds
 *  (the crash's jingle, the boom, the win: a typing test without a slip wins too), and a post liked (it made the dev laugh). */
export type MomentKind = 'loss' | 'win' | 'funny';
export interface Moment { at: number; kind: MomentKind }
export function momentsOf(run: PastimeRun): Moment[] {
  const ends = run.sounds.filter(s => s.sound === 'game_over' || s.sound === 'game_boom' || s.sound === 'game_win').map((s): Moment => ({ at: s.at, kind: s.sound === 'game_win' ? 'win' : 'loss' }));
  return run.kind === 'feed' ? [...ends, ...run.likes.map((l): Moment => ({ at: l.at, kind: 'funny' }))] : ends;
}
/** A run's moments between two of its elapsed times (after e0, up to e1), in order. */
export const momentsBetween = (run: PastimeRun, e0: number, e1: number): MomentKind[] => momentsOf(run).filter(m => m.at > e0 && m.at <= e1).sort((a, b) => a.at - b.at).map(m => m.kind);
/** The sounds a run makes between two of its moments (elapsed seconds), in order. */
export const soundsBetween = (run: RunBase, e0: number, e1: number): PastimeSound[] => run.sounds.filter(s => s.at > e0 && s.at <= e1).sort((a, b) => a.at - b.at).map(s => s.sound);
