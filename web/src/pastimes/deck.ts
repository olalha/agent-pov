// The pastimes' material (texts, posts, typing lines, orders) dealt like cards: shuffled once per page, each one
// used before any comes round again, so nothing repeats within a session. A deal may ask for a card that fits (the
// room the dev sits in, a story's next part): the ones that don't fit stay in the pack for later.
export class Deck<T> {
  private order: number[] = []; private at = 0;
  private items: readonly T[]; private rng: () => number;
  constructor(items: readonly T[], rng: () => number = Math.random) { this.items = items; this.rng = rng; }
  private shuffle(): void { this.order = [...this.items.keys()]; for (let i = this.order.length - 1; i > 0; i--) { const j = Math.floor(this.rng() * (i + 1)); [this.order[i], this.order[j]] = [this.order[j]!, this.order[i]!]; } this.at = 0; }
  /** The next one that fits; a fresh shuffle only once every fitting one was dealt; undefined (and the pack as it was)
   *  when none fits at all. */
  next(fits: (item: T) => boolean = () => true): T | undefined {
    const got = this.pick(fits);
    if (got !== undefined || !this.items.some(fits)) return got;
    this.shuffle();
    return this.pick(fits);
  }
  /** The next one not yet dealt that fits, or undefined: never a fresh shuffle (a preference, such as a story's next
   *  part, only ever deals a card still in the pack). */
  pick(fits: (item: T) => boolean): T | undefined {
    if (!this.order.length) this.shuffle();
    for (let i = this.at; i < this.order.length; i++) {
      const item = this.items[this.order[i]!]!;
      if (!fits(item)) continue;
      [this.order[i], this.order[this.at]] = [this.order[this.at]!, this.order[i]!];
      this.at++;
      return item;
    }
    return undefined;
  }
  /** The next n that fit, none repeated (n is capped at the deck's size). */
  take(n: number, fits?: (item: T) => boolean): T[] {
    const out: T[] = [];
    for (let k = 0; k < Math.min(n, this.items.length); k++) { const it = this.next(fits); if (it === undefined || out.includes(it)) break; out.push(it); }
    return out;
  }
}
