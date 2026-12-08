// Material for the long stretches of work, all of it real and on screen (no invented events):
//   - setups: the dev plants a stake about something the viewer can see ("that test will fail again"); the code
//     watches the session for its payoff, a closed set of events it can detect, and offers the payoff to the next
//     call ("you said X at 3:10; now the tests passed"); unresolved setups expire quietly;
//   - tallies: counts of visible repeats (the same file edited again, the same command run again, test runs, the
//     boss's asks, apologies in the replies, room events), the raw material of a running bit;
//   - a long-stretch reading: work going on for a while without a light line, with the freshest real material.
// The narrator decides what to do with it (prompt-text.ts IMPROV_RULES "Setups and running bits"); code only keeps
// the facts honest (a setup must name something shown; a payoff is an event that really happened).
import type { Event } from '../types/events.ts';
import type { DirectorState, Setup, SetupTrigger } from '../types/director.ts';
import { isTest } from './situation.ts';
import { inside } from './chunk.ts';
import { roomSays } from '../shared/room-facts.ts';

export const SETUP_TRIGGERS: readonly SetupTrigger[] = ['tests.run', 'tests.pass', 'tests.fail', 'file.again', 'command.done', 'boss.reply', 'agent.done', 'colleague.back', 'minutes'];
/** A planted setup waits this long for its payoff (session seconds), then goes quietly. */
export const SETUP_TTL_S = 600;
/** A payoff is offered to this many calls, then goes. */
export const PAYOFF_OFFERS = 2;
/** At most this many setups wait at once (the oldest goes). */
export const SETUPS_MAX = 3;
/** Work this long without a light line: the state offers the freshest material. */
export const LONG_STRETCH_S = 90;

const clip = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);
const mmss = (s: number) => `${Math.floor(Math.max(0, s) / 60)}:${String(Math.floor(Math.max(0, s) % 60)).padStart(2, '0')}`;
const base = (p: string) => p.split('/').pop() || p;
const words = (s: string) => s.toLowerCase().replace(/[’']/g, '').split(/[^a-z0-9_.]+/).filter(w => w.length >= 4);

/**
 * A setup from a line the narrator wrote: {"about": the visible thing it is about, "bet": the dev's stake, "until":
 * one of SETUP_TRIGGERS, "minutes": for "minutes"}. Null when malformed, or when "about" names nothing the narrator
 * was shown (`seen`: the chunk and state text): a setup is about the screen, never invented.
 */
export function parseSetup(raw: unknown, line: string, t: number, n: number, seen: string): Setup | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  const about = typeof r.about === 'string' ? r.about.trim().slice(0, 80) : '';
  const bet = typeof r.bet === 'string' ? r.bet.trim().slice(0, 100) : '';
  const until = String(r.until ?? '').trim() as SetupTrigger;
  if (!about || !bet || !SETUP_TRIGGERS.includes(until)) return null;
  if (!grounded(about, seen)) return null;
  const minutes = until === 'minutes' ? Math.max(1, Math.min(10, Math.round(Number(r.minutes) || 3))) : undefined;
  return { about, bet, until, ...(minutes ? { minutes } : {}), line: line.slice(0, 160), t, n };
}

/** Does `about` name something in `seen`? A quoted bit, or a word of four letters or more, found in it. */
export function grounded(about: string, seen: string): boolean {
  const s = seen.toLowerCase();
  const quoted = [...about.matchAll(/['"“‘`]([^'"”’`]{3,})['"”’`]/g)].map(m => m[1]!.toLowerCase());
  if (quoted.some(q => s.includes(q))) return true;
  return words(about).some(w => s.includes(w));
}

/**
 * Watch the events after each setup for its payoff (mutates: sets `paid`). Events are the session so far; a setup
 * looks only at events after the one it was planted on (`n`). Returns the setups still worth keeping: unpaid ones
 * within their time, paid ones not yet offered PAYOFF_OFFERS times.
 */
export function watchSetups(setups: Setup[], events: Event[], now: number): Setup[] {
  const calls = new Map<string, Event>();
  for (const e of events) if (e.kind === 'tool_call') calls.set(e.id, e);
  for (const s of setups) {
    if (s.paid) continue;
    if (s.until === 'minutes' && now - s.t >= (s.minutes ?? 3) * 60) { s.paid = { what: `${s.minutes} minutes have passed`, t: now }; continue; }
    for (let i = 0; i < events.length; i++) {
      const e = events[i]!, n = (e as { n?: number }).n ?? i;
      if (n <= s.n || e.t > now) continue;
      const what = hit(s, e, calls);
      if (what) { s.paid = { what, t: e.t, n }; break; }
    }
  }
  return setups.filter(s => (s.paid ? (s.offered ?? 0) < PAYOFF_OFFERS : now - s.t < SETUP_TTL_S));
}

function hit(s: Setup, e: Event, calls: Map<string, Event>): string | null {
  const call = e.kind === 'tool_result' ? calls.get(e.id) : undefined;
  switch (s.until) {
    case 'tests.run': return e.kind === 'tool_call' && isTest(e) ? 'the tests started' : null;
    case 'tests.pass': return e.kind === 'tool_result' && isTest(call, e) && e.ok ? 'the tests passed' : null;
    case 'tests.fail': return e.kind === 'tool_result' && isTest(call, e) && !e.ok ? 'the tests failed' : null;
    case 'command.done': return e.kind === 'tool_result' && call?.kind === 'tool_call' && call.toolKind === 'execute' ? `a command finished${e.ok ? '' : ' (it failed)'}: ${clip(call.desc || call.title, 50)}` : null;
    case 'file.again': {
      if (e.kind !== 'tool_call' || e.toolKind !== 'edit') return null;
      const name = base(e.diff?.path || e.title).toLowerCase();
      return name.length >= 3 && s.about.toLowerCase().includes(name.replace(/\.[a-z0-9]+$/, '')) ? `${base(e.diff?.path || e.title)} was edited again` : null;
    }
    case 'boss.reply': return e.kind === 'user_msg' ? `the boss wrote: "${clip(e.summary || e.text, 60)}"` : null;
    case 'agent.done': return e.kind === 'agent_final' ? 'the dev sent the boss a reply' : null;
    case 'colleague.back': return e.kind === 'subagent_end' ? 'the colleague reported back' : null;
    case 'mention': return mentioned(s.about, e, calls);
    default: return null;
  }
}

/** The setups as a state section: the ones waiting (with how long), and the payoffs ready now (marked offered). */
export function setupReading(state: DirectorState, now: number): string {
  const ss = state.setups ?? [];
  if (!ss.length) return '';
  const ready = ss.filter(s => s.paid), waiting = ss.filter(s => !s.paid && s.until !== 'mention');
  for (const s of ready) s.offered = (s.offered ?? 0) + 1;
  const line = (s: Setup) => s.until === 'mention'
    ? `A CALLBACK CHANCE: at ${mmss(s.t)} you said "${s.line}"; now ${s.paid!.what}${s.paid!.n != null ? ` (#${s.paid!.n})` : ''}. A callback to your own line if it is funny (it came back!), or nothing.\n`
    : `A SETUP PAID OFF: at ${mmss(s.t)} you said "${s.line}" (your bet: ${s.bet}); now ${s.paid!.what}${s.paid!.n != null ? ` (#${s.paid!.n})` : ''}. Your chance for the payoff line (glee, gloating, eating your words), or let it go.\n`;
  return `${ready.map(line).join('')}${waiting.length ? `your setups still waiting: ${waiting.map(s => `"${clip(s.bet, 60)}" (about ${clip(s.about, 40)}; waits for ${s.until === 'minutes' ? `${s.minutes} min` : s.until}; ${mmss(now - s.t)} ago)`).join('; ')}\n` : ''}`;
}

/**
 * A line the dev said that names something on screen (a file, or a quoted name that the events show) becomes a quiet
 * setup of its own: when that thing comes back (the file again, the tests naming it, a command or the boss naming it),
 * the next call gets a callback chance. Nothing to plant; nothing invented (the dev said it, the event is real).
 * `seen`: what the screen showed lately. Null when the line names nothing shown.
 */
export function implicitSetup(line: string, t: number, n: number, seen: string): Setup | null {
  const s = seen.toLowerCase();
  const files = [...line.matchAll(/[\w.-]+\.(?:ts|tsx|js|jsx|mjs|py|rs|go|rb|java|kt|swift|c|cc|cpp|h|cs|php|md|json|ya?ml|toml|css|scss|html|sql|sh)\b/gi)].map(m => m[0]);
  const quoted = [...line.matchAll(/['"“‘]([^'"”’]{4,40})['"”’]/g)].map(m => m[1]!);
  const name = [...files, ...quoted].find(x => s.includes(x.toLowerCase()));
  return name ? { about: name, bet: '', until: 'mention', line: line.slice(0, 160), t, n } : null;
}

/** Does this event bring `name` back (a file edited again, a command, a search or a test result naming it, the boss)? */
function mentioned(name: string, e: Event, calls: Map<string, Event>): string | null {
  const low = name.toLowerCase(), has = (x?: string | null) => !!x && x.toLowerCase().includes(low);
  if (e.kind === 'tool_call' && e.toolKind === 'edit' && has(e.diff?.path || e.title)) return `${name} is open again`;
  if (e.kind === 'tool_call' && (e.toolKind === 'execute' || e.toolKind === 'search') && (has(e.title) || has(e.desc) || has(e.command))) return `${name} came up again (${clip(e.desc || e.title, 50)})`;
  if (e.kind === 'tool_result' && has(e.excerpt)) { const call = calls.get(e.id); return isTest(call, e) ? `the test results name ${name} (${e.ok ? 'green' : 'red'})` : `${name} turned up in a command's output`; }
  if (e.kind === 'user_msg' && has(e.text)) return `the boss mentioned ${name}`;
  return null;
}

export interface Tally { key: string; label: string; n: number }
/**
 * Visible repeats in this watch (from `from`): the same file edited again, the same command run again, test runs,
 * apologies in the dev's replies to the boss, the boss's messages, and the room events the viewers' scenes played.
 * Only counts of two or more.
 */
export function tallies(events: Event[], now: number, from = 0, room: Record<string, number> = {}): Tally[] {
  const edits = new Map<string, number>(), cmds = new Map<string, number>(), calls = new Map<string, Event>();
  let tests = 0, red = 0, sorry = 0, boss = 0;
  for (const e of events) {
    if (e.t > now) break;
    if (e.kind === 'tool_call') calls.set(e.id, e);
    if (e.t < from) continue;
    if (e.kind === 'tool_call' && e.toolKind === 'edit') { const k = base(e.diff?.path || e.title); edits.set(k, (edits.get(k) ?? 0) + 1); }
    else if (e.kind === 'tool_call' && e.toolKind === 'execute' && !isTest(e)) { const k = clip(e.desc || e.title, 50); cmds.set(k, (cmds.get(k) ?? 0) + 1); }
    else if (e.kind === 'tool_result' && isTest(calls.get(e.id), e)) { tests++; if (!e.ok) red++; }
    else if (e.kind === 'agent_final' && /\b(sorry|apologi[sz]e|my mistake|my bad|you'?re right|good catch)\b/i.test(e.text)) sorry++;
    else if (e.kind === 'user_msg') boss++;
  }
  const out: Tally[] = [];
  for (const [k, n] of edits) if (n >= 2) out.push({ key: `edit:${k}`, label: `${k} edited ${n}×`, n });
  for (const [k, n] of cmds) if (n >= 2) out.push({ key: `cmd:${k}`, label: `"${k}" run ${n}×`, n });
  if (tests >= 2) out.push({ key: 'tests', label: `test runs: ${tests}${red ? ` (${red} red)` : ''}`, n: tests });
  if (sorry >= 2) out.push({ key: 'sorry', label: `the dev's replies apologised ${sorry}×`, n: sorry });
  if (boss >= 2) out.push({ key: 'boss', label: `the boss has written ${boss}×`, n: boss });
  for (const [k, n] of Object.entries(room)) if (n >= 2) out.push({ key: `room:${k}`, label: `in the room: ${roomSays(k)} ×${n}`, n });
  return out;
}

/** The tallies that moved since the last call (state.tallies holds the last call's counts). */
export const movedTallies = (state: DirectorState, list: Tally[]): Tally[] => list.filter(t => state.tallies?.[t.key] != null && state.tallies[t.key]! < t.n);
/** The tallies as a state line, the ones that moved since the last call marked (mutates state.tallies). */
export function tallyReading(state: DirectorState, list: Tally[]): string {
  const before = state.tallies ?? {};
  state.tallies = Object.fromEntries(list.map(t => [t.key, t.n]));
  if (!list.length) return '';
  const moved = (t: Tally) => (before[t.key] ?? 0) < t.n && before[t.key] != null;
  const fresh = (t: Tally) => before[t.key] == null;
  return `visible repeats (a running bit may name one; it retires after landing three times): ${list.map(t => `${t.label}${moved(t) ? ' (+1 just now)' : fresh(t) ? ' (new)' : ''}`).join('; ')}\n`;
}

/**
 * A long stretch of work without a light line (state.lightAt): the freshest real material, or '' (no stretch, or
 * nothing to offer). Material: a payoff ready, else a tally that just moved (`moved`: movedTallies, read before
 * tallyReading updates the counts), else what the latest edit holds (its comments and names), else the latest
 * command's own words.
 */
export function stretchReading(state: DirectorState, events: Event[], now: number, working: boolean, moved: Tally[]): string {
  const since = now - (state.lightAt ?? state.watchFrom ?? now);
  if (!working || since < LONG_STRETCH_S) return '';
  const offer: string[] = [];
  const paid = (state.setups ?? []).find(s => s.paid);
  if (paid) offer.push(`the setup that just paid off ("${clip(paid.bet, 50)}")`);
  const last = moved.at(-1);
  if (!paid && last) offer.push(last.label);
  for (let i = events.length - 1; i >= 0 && offer.length < 2; i--) {
    const e = events[i]!;
    if (e.t > now) continue;
    if (e.kind === 'tool_call' && e.toolKind === 'edit' && e.diff) { const what = inside(e.diff.new); if (what) { offer.push(`${base(e.diff.path)}${what}`); break; } }
    if (e.kind === 'tool_call' && e.toolKind === 'execute' && e.desc) { offer.push(`the command "${clip(e.desc, 60)}"`); break; }
  }
  if (!offer.length) return '';
  return `a long stretch: ${Math.round(since)} s of work without a light line. Real material here: ${offer.join('; ')}. One line about it if it is funny; silence if not (never a filler).\n`;
}
