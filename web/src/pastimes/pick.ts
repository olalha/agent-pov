// Which pastime comes next, and its material. The kind: a weighted pick that never repeats the last two kinds (texts
// and the feed most often, a game now and then); the food on its way is looked at again every few minutes until it
// arrives. The material is dealt from decks (no repeats in a session), and only what fits the room the dev sits in
// (no "I'm in the next room" on a space station). Small stories run across a visit in order, minutes apart: a thread's
// or a post's next part waits for the one before (Flat 3's parcel, the boiler, an account's updates), and a thread
// can wait for something that happened (the food at the door).
import CONTENT from './content.json' with { type: 'json' };
import { Deck } from './deck.ts';
import { playSnake, playBricks, playMines, scrollFeed, typeTest, trackOrder, type PastimeRun, type Post, type Order } from './runs.ts';

export type PastimeKind = 'texts' | 'feed' | 'snake' | 'bricks' | 'mines' | 'typing' | 'order';
export const KINDS: PastimeKind[] = ['texts', 'feed', 'snake', 'bricks', 'mines', 'typing', 'order'];
const WEIGHT: Record<PastimeKind, number> = { texts: 3, feed: 2.5, snake: 1.5, bricks: 1.4, mines: 1.4, typing: 1, order: 0.8 };
/** The games: a lost one may get another round. */
export const GAMES = new Set<PastimeKind>(['snake', 'bricks', 'mines']);
/** What the narrator hears about it (a room event). */
export const SAYS: Record<Exclude<PastimeKind, 'texts'>, string> = { feed: 'scrolling a pointless feed', snake: 'a game of snake on the laptop', bricks: 'a game of bricks on the laptop', mines: 'a game of mines on the laptop', typing: 'a typing test, for fun', order: 'checking on a food delivery' };

/** Where the dev sits: each scene says (scenes/types.ts `place`). */
export type Place = 'home' | 'office' | 'orbit';
/** Where an item fits: one place, 'earth' (home or an office: street life, weather), or anywhere (no tag). */
export const fits = (at: string | undefined, place: Place): boolean => !at || at === place || (at === 'earth' && place !== 'orbit');

/** An item's part in a small story (`arc`, `part` from 1), the place it needs (`at`), what it comes after (`after`). */
export interface Story { arc?: string; part?: number; at?: string; after?: string }
export interface Thread extends Story { with: string; look: { av: string; color: string }; messages: Array<{ who: 'me' | 'them'; text: string }> }
export interface FeedPost extends Post, Story {}
interface Note { text: string; at?: string }

type RawThread = { with: string; m: string[]; at?: string; arc?: string; part?: number; after?: string };
type RawPost = string | { by: string; text?: string; poll?: Array<Array<string | number>>; re?: string; pic?: string; at?: string; arc?: string; part?: number };
type RawNote = string | { text: string; at?: string };

const contacts = CONTENT.contacts as Record<string, { av: string; color: string }>;
export const THREADS: Thread[] = (CONTENT.threads as RawThread[]).map(t => ({ with: t.with, look: contacts[t.with] ?? { av: t.with[0]!, color: '#555' }, messages: t.m.map(m => ({ who: m[0] === '>' ? 'me' as const : 'them' as const, text: m.slice(1) })), at: t.at, arc: t.arc, part: t.part, after: t.after }));
export const POSTS: FeedPost[] = (CONTENT.posts as RawPost[]).map((p) => {
  if (typeof p === 'string') { const [by, ...rest] = p.split('|'); return { by: by!, text: rest.join('|') }; }
  return { by: p.by, text: p.text ?? '', poll: p.poll?.map(o => [String(o[0]), Number(o[1])] as [string, number]), re: p.re, pic: p.pic, at: p.at, arc: p.arc, part: p.part };
});
export const ORDERS: Order[] = CONTENT.orders.map(o => { const [dish, place, driver] = o.split('|'); return { dish: dish!, place: place!, driver: driver! }; });
const notesOf = (list: RawNote[]): Note[] => list.map(n => (typeof n === 'string' ? { text: n } : n));
export const ORDER_NOTES: Note[] = notesOf(CONTENT.orderNotes as RawNote[]);
export const ORDER_DONE: Note[] = notesOf(CONTENT.orderDone as RawNote[]);

/** A story's next part comes at least this long after the one before (seconds of watching). */
export const THREAD_GAP = 480, POST_GAP = 300;
/** A new order at most this long after the last one arrived; the food takes 9–15 minutes. */
export const ORDER_EVERY = 1500;
/** A thread that comes after something (the food at the door) is dealt first for this long after it. */
const AFTER_FRESH = 600;
/** The chance a thread or a scroll begins a new story (when fewer than two are under way). */
const STORY_START = 0.35;

/** Where each small story is up to: the last part dealt and when. */
export class Stories {
  private shown = new Map<string, { part: number; t: number }>();
  private parts = new Map<string, number>();
  constructor(items: Story[]) { for (const it of items) if (it.arc) this.parts.set(it.arc, Math.max(this.parts.get(it.arc) ?? 0, it.part ?? 1)); }
  /** Dealable now: no story, a story's first part (when that story isn't under way), or its next part once the gap passed. */
  ready(it: Story, t: number, gap: number): boolean {
    if (!it.arc) return true;
    const s = this.shown.get(it.arc), part = it.part ?? 1;
    if (part === 1) return !s || s.part >= this.parts.get(it.arc)!;
    return !!s && s.part === part - 1 && t - s.t >= gap;
  }
  /** A story's next part, due now: dealt before anything else. */
  due(it: Story, t: number, gap: number): boolean { return !!it.arc && (it.part ?? 1) > 1 && this.ready(it, t, gap); }
  dealt(it: Story, t: number): void { if (it.arc) this.shown.set(it.arc, { part: it.part ?? 1, t }); }
  /** The part a story is up to (0: not begun). */
  at(arc: string): number { return this.shown.get(arc)?.part ?? 0; }
  /** How many stories are under way (begun, not finished). */
  going(): number { let n = 0; for (const [arc, s] of this.shown) if (s.part < this.parts.get(arc)!) n++; return n; }
}

export class Pastimes {
  threads: Deck<Thread>; posts: Deck<FeedPost>; lines: Deck<string>; orders: Deck<Order>; notes: Deck<Note>; done: Deck<Note>;
  recent: PastimeKind[] = [];
  place: Place;
  stories: Stories;
  /** Things that happened (the food at the door) and when: threads that come after them. */
  events = new Map<string, number>();
  /** The food on its way: what, when it was ordered, the whole trip in minutes, how many looks, when the next. */
  trip: { order: Order; from: number; minutes: number; looks: number; nextAt: number } | null = null;
  lastDelivery = -Infinity;
  /** The best typing test so far (words a minute). */
  bestWpm: number | null = null;
  rng: () => number;
  constructor(rng: () => number = Math.random, place: Place = 'home') {
    this.rng = rng; this.place = place;
    this.threads = new Deck(THREADS, rng); this.posts = new Deck(POSTS, rng); this.lines = new Deck(CONTENT.typing, rng); this.orders = new Deck(ORDERS, rng);
    this.notes = new Deck(ORDER_NOTES, rng); this.done = new Deck(ORDER_DONE, rng);
    this.stories = new Stories([...THREADS, ...POSTS]);
  }
  /** The next kind: the food on its way when it's time to look again; otherwise weighted, never one of the last two,
   *  a new order at most once in a while. t: seconds of watching (a clock that only moves forward). */
  nextKind(t: number): PastimeKind {
    if (this.trip && t >= this.trip.nextAt) return this.chose('order');
    const ok = KINDS.filter(k => !this.recent.includes(k) && (k !== 'order' || (!this.trip && t - this.lastDelivery > ORDER_EVERY)));
    let r = this.rng() * ok.reduce((a, k) => a + WEIGHT[k], 0), kind = ok[0]!;
    for (const k of ok) { r -= WEIGHT[k]; if (r <= 0) { kind = k; break; } }
    return this.chose(kind);
  }
  private chose(kind: PastimeKind): PastimeKind { this.recent = [...this.recent, kind].slice(-2); return kind; }
  /** Something happened (the food arrived): a thread waiting for it can come now. */
  happened(name: string, t: number): void { this.events.set(name, t); }
  /** A laptop-run pastime of that kind, from a fresh seed; a game's round after a loss carries the best score so far
   *  (the second round goes worse, more often than not). */
  run(kind: Exclude<PastimeKind, 'texts'>, t: number, o: { seed?: number; round?: number; best?: number } = {}): PastimeRun {
    const seed = o.seed ?? Math.floor(this.rng() * 2 ** 31), round = o.round ?? 1;
    const tag = <R extends PastimeRun>(r: R): R => (round > 1 ? Object.assign(r, { round, best: o.best }) : r);
    if (kind === 'snake') {
      let run = playSnake(seed);
      for (let k = 1; round === 2 && o.best != null && run.scores.at(-1)! >= o.best && k < 5; k++) run = playSnake(seed + k * 7919);
      return tag(run);
    }
    if (kind === 'bricks') return tag(playBricks(seed));
    if (kind === 'mines') return tag(playMines(seed));
    if (kind === 'feed') return scrollFeed(seed, this.feed(t, 7 + Math.floor(this.rng() * 6)));
    if (kind === 'typing') { // against this visit's best so far
      const r = typeTest(seed, this.lines.next()!);
      if (this.bestWpm != null) r.best = this.bestWpm;
      this.bestWpm = Math.max(this.bestWpm ?? 0, r.wpm);
      return r;
    }
    return this.look(t, seed);
  }
  /** The next text thread: a story's next part when due, one after something that just happened, now and then a new
   *  story's start (two at most under way), else the next that fits. */
  thread(t: number): Thread {
    const ok = (th: Thread) => fits(th.at, this.place) && this.stories.ready(th, t, THREAD_GAP) && (!th.after || this.events.has(th.after));
    const fresh = (th: Thread) => ok(th) && (this.stories.due(th, t, THREAD_GAP) || (!!th.after && t - this.events.get(th.after)! < AFTER_FRESH));
    const begin = (th: Thread) => ok(th) && !!th.arc && (th.part ?? 1) === 1;
    const th = this.threads.pick(fresh) ?? (this.stories.going() < 2 && this.rng() < STORY_START ? this.threads.pick(begin) : undefined) ?? this.threads.next(ok) ?? this.threads.next()!;
    this.stories.dealt(th, t);
    return th;
  }
  /** A scroll of n posts that fit: a recurring account's next update (when due) somewhere among them. */
  feed(t: number, n: number): FeedPost[] {
    const ok = (p: FeedPost) => fits(p.at, this.place) && this.stories.ready(p, t, POST_GAP);
    const out: FeedPost[] = [];
    const due = this.posts.pick(p => ok(p) && this.stories.due(p, t, POST_GAP))
      ?? (this.stories.going() < 2 && this.rng() < STORY_START ? this.posts.pick(p => ok(p) && !!p.arc && (p.part ?? 1) === 1) : undefined);
    while (out.length < n - (due ? 1 : 0)) { const p = this.posts.next(x => ok(x) && !out.includes(x) && x !== due); if (!p) break; out.push(p); this.stories.dealt(p, t); }
    if (due) { out.splice(1 + Math.floor(this.rng() * Math.max(1, out.length - 1)), 0, due); this.stories.dealt(due, t); }
    return out;
  }
  /** A look at the food: a new order (none on its way), or the one on its way, minutes later; the last look ends at the door. */
  private look(t: number, seed: number) {
    const T = this.trip ??= { order: this.orders.next()!, from: t, minutes: 9 + this.rng() * 6, looks: 0, nextAt: t };
    const left = T.minutes - (t - T.from) / 60, final = left <= 3.5;
    const fill = (s: string) => s.replace(/\{driver\}/g, T.order.driver);
    const here = (n: Note) => fits(n.at, this.place);
    const notes = this.notes.take(final ? 1 + Math.floor(this.rng() * 2) : 2 + Math.floor(this.rng() * 2), here).map(n => fill(n.text));
    T.looks++;
    // the next look: a few minutes on, and never after the food is due
    T.nextAt = t + Math.max(60, Math.min(150 + this.rng() * 150, (left - 2.5) * 60));
    if (final) { this.trip = null; this.lastDelivery = t; }
    return trackOrder(seed, { order: T.order, minutes: Math.max(1, Math.ceil(left)), trip: T.minutes, final, notes, done: fill(this.done.next(here)?.text ?? 'Delivered.') });
  }
}
