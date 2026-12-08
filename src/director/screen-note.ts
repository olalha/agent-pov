// What the laptop shows for a command or a search, in a few words for the live narrator: the same shot model the
// laptop draws (src/shared/screen.ts shotFor), so the dev reacts to what the viewer sees there — the tests by name and
// the line that says why one failed, what a search looks for, an inline script in words, the files a command touches —
// not only the short output excerpt the narrator reads.
import type { Event } from '../types/events.ts';
import { shotFor } from '../shared/screen.ts';

const clip = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);

/** A " [on screen: …]" note for a command or a search (its call, and its result once it landed), or ''. */
export function screenNote(call: Event | undefined, result?: Event): string {
  if (!call || call.kind !== 'tool_call' || (call.toolKind !== 'execute' && call.toolKind !== 'search')) return '';
  let s;
  try { s = shotFor(call as never, result?.kind === 'tool_result' ? (result as never) : null); } catch { return ''; }
  if (!s) return '';
  const bits: string[] = [];
  // a search says what it looks for and where ("Looking for “previousPeriod” in src")
  if (s.app === 'search' && s.head && /^Looking for/i.test(s.head)) bits.push(s.head);
  if (result && s.tests?.length) {
    const red = s.tests.filter(([, st]) => st === 'fail').map(([n]) => clip(n, 50));
    const green = s.tests.filter(([, st]) => st === 'pass').map(([n]) => clip(n, 40));
    if (red.length) {
      // the line under the failing test says why (the laptop shows it dimmed beneath the red one)
      const at = s.lines.findIndex(([, kind]) => kind === 'bad'), why = at >= 0 && s.lines[at + 1]?.[1] === 'dim' ? s.lines[at + 1]![0] : '';
      bits.push(`red: ${red.slice(0, 3).join('; ')}${red.length > 3 ? ' and more' : ''}${why ? ` (why: ${clip(why.trim(), 70)})` : ''}`);
    }
    if (green.length) bits.push(`green, by name: ${green.slice(0, 3).join('; ')}${green.length > 3 ? ' and the rest' : ''}`);
  }
  // while it runs: an inline script in words ("python script · edits sea.rs · then cargo test") and what it touches
  if (!result && s.cmd && s.cmd.includes('·')) bits.push(clip(s.cmd.replace(/^\$\s*/, ''), 80));
  if (!result && s.touches?.length) bits.push(`touches ${s.touches.slice(0, 3).join(', ')}`);
  return bits.length ? ` [on screen: ${clip(bits.join(' · '), 220)}]` : '';
}
