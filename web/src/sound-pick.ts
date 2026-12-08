// Which recording a sound plays as (pure, tested). A sound's recordings are "fart" and every "fart~<take>" in the
// manifest. Sounds that answer the same cause (the boss's message, a test result, a sent message) keep one recording
// per scene, so the viewer learns them; the boss's ping is pinned per scene, so each room keeps the take its viewers
// know, and the texts' received sound (text_in) is a name of its own, never one of the boss's. Everything else varies.
import manifest from './audio-manifest.json' with { type: 'json' };
import { mulberry32 } from './rng.ts';

const SOUNDS = manifest as Record<string, unknown>;
export const VARIANTS: Record<string, string[]> = {};
for (const k of Object.keys(SOUNDS)) (VARIANTS[k.split('~')[0]!] ||= []).push(k);
export const STEADY = new Set(['ping', 'success', 'error', 'msg_send']);
const PINNED: Record<string, string> = {
  'nightshift/ping': 'ping', 'afterhours/ping': 'ping~c3-boss-ping-1', 'closet/ping': 'ping~c3-boss-ping-1', 'orbital/ping': 'ping~c3-boss-ping-2',
  'openplan/ping': 'ping~c3-boss-ping-2', 'skyscraper/ping': 'ping', 'coworking/ping': 'ping~c3-boss-ping-2',
};
const hash = (s: string): number => { let h = 2166136261; for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619); return h >>> 0; };
/** The recording `name` plays as in `scene`: a pinned take, a steady sound's per-scene take, else a random one. */
export function variantOf(name: string, scene: string, random: () => number = Math.random): string {
  const pin = PINNED[`${scene}/${name}`]; if (pin && SOUNDS[pin]) return pin;
  const v = VARIANTS[name]; if (!v) return name;
  return v[STEADY.has(name) ? hash(`${scene}/${name}`) % v.length : Math.floor(random() * v.length)]!;
}

/** How far a one-shot's level spreads from play to play (dB either way): a creak or a sip is never twice the same.
 *  The steady sounds (the laptop's signals) keep their level. */
export const SPREAD_DB = 1;
/** And its pitch (playback rate either way, the same for every one-shot). */
export const SPREAD_RATE = 0.04;

/**
 * The varied one-shots (a creak, the sip, the mug going down, a sneeze): each sound's takes come out of a shuffled
 * bag, so every take is heard before one comes round again and never the same one twice in a row; each play also gets
 * a small spread in level and pitch. Seeded per sound, so a page plays the same sequence each time it is loaded (a
 * replay sounds the same). The boss's ping, the results and the sent message are not varied (variantOf: one take per
 * room, at their own level).
 */
export class SoundVariety {
  private bags = new Map<string, { rng: () => number; bag: string[]; last: string | null }>();
  private readonly takes: Record<string, string[]>;
  constructor(takes: Record<string, string[]> = VARIANTS) { this.takes = takes; }
  private of(name: string) {
    let b = this.bags.get(name);
    if (!b) { b = { rng: mulberry32(hash(`take/${name}`)), bag: [], last: null }; this.bags.set(name, b); }
    return b;
  }
  /** The recording this play of `name` uses (`name` itself when it has no takes). */
  take(name: string, scene: string): string {
    if (STEADY.has(name) || PINNED[`${scene}/${name}`]) return variantOf(name, scene);
    const v = this.takes[name];
    if (!v || v.length < 2) return v?.[0] ?? name;
    const b = this.of(name);
    if (!b.bag.length) {
      const bag = v.slice();
      for (let i = bag.length - 1; i > 0; i--) { const j = Math.floor(b.rng() * (i + 1)); [bag[i], bag[j]] = [bag[j]!, bag[i]!]; }
      if (bag[bag.length - 1] === b.last) [bag[0], bag[bag.length - 1]] = [bag[bag.length - 1]!, bag[0]!]; // never the last one again first
      b.bag = bag;
    }
    return (b.last = b.bag.pop()!);
  }
  /** This play's gain (a factor) and rate: a small spread around 1, none in level for the steady sounds. */
  spread(name: string): { gain: number; rate: number } {
    const r = this.of(name).rng, g = STEADY.has(name) ? 0 : (r() * 2 - 1) * SPREAD_DB;
    return { gain: 10 ** (g / 20), rate: 1 + (r() * 2 - 1) * SPREAD_RATE };
  }
}
