// What the narrator knows about the moment besides the chunk itself, computed from the events so far, the
// same live and offline: what is in flight, what just happened (the big moments marked), the facts of this watch
// (streaks, repeats, the boss's asks), the mood they add up to, and the real moments of the watch a callback can
// use. It is state the narrator reads, never a rule: the narrator decides what to say.
//
// Everything counts from `from`, the moment the viewer started watching (live: the end of the history at the
// join; a replay: the start). What happened before only colours the mood a little and fades.
import type { Event, ToolCall, ToolResult } from '../types/events.ts';
import { appFor } from '../shared/screen.ts';

export const THANKS = /\b(thank(s| you)?|cheers|appreciate|great work|nice work|well done)\b/i;
/** Approval with no new request ("great, ship it"): it eases the mood like thanks. */
const APPROVAL = /\b(great|perfect|awesome|love it|looks good|lgtm|nice)\b/i;
const REQUEST = /\?|\b(can|could|would|please|change|move|make|revert|put|try|instead|actually|but|bigger|smaller|nudge|tweak)\b/i;
/** A change of mind or an undo stings more than a new ask. */
const UNDO = /\b(actually|revert|put it back|was fine|go back|undo|previous|before was better|changed my mind)\b/i;
/** The boss closing the job: ship it, merge it, good to go, that's it. */
export const SIGNOFF = /\b(ship it|ship|merge it|good to go|lgtm|that's it|all good|done for)\b/i;
/** The dev's own reply owning up to a mistake (a fact for the state, not a line). */
const OWN_UP = /\b(i was wrong|my mistake|my bad|i misread|i misquoted|i got (that|it) wrong|apologi[sz]e|sorry)\b/i;
/** Git doing something that matters (a commit, a push, a merge, a rebase). */
const GIT = /\bgit (commit|push|merge|rebase|pull|revert|reset)\b/i;
/** Messages from the boss this close together are one ask (a burst of notes is one nitpick, not three). */
const BURST_S = 60;

/** A test run as the laptop shows it (its tests view), not any command that mentions a test file. */
export const isTest = (e: Event | undefined, res?: Event): boolean => !!e && e.kind === 'tool_call' && appFor(e as ToolCall, res?.kind === 'tool_result' ? res as ToolResult : null) === 'tests';
const clip = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);
const ago = (s: number) => (s < 60 ? `${Math.round(s)} s ago` : `${Math.round(s / 60)} min ago`);
export const mmss = (s: number) => `${s < 0 ? '-' : ''}${Math.floor(Math.abs(s) / 60)}:${String(Math.floor(Math.abs(s) % 60)).padStart(2, '0')}`;
const bossText = (e: Event) => (e.kind === 'user_msg' ? e.text : '');
const isChange = (text: string) => !((THANKS.test(text) || APPROVAL.test(text)) && !REQUEST.test(text));

export interface Mood {
  /** 0 calm … 1 at breaking point. */
  level: number;
  trend: 'rising' | 'easing' | 'steady';
  /** The boss's asks in this watch (a burst counts once), and the changes since the last thanks. */
  asks: number; asksSinceThanks: number;
  /** Failed runs in a row (tests, builds, any command), now. */
  failStreak: number;
}

/** The facts of this watch the comic engines run on (streaks and repeats), at `now`. */
export interface Facts {
  /** Failed runs in a row, and how often the latest failing test or command has failed in this watch. */
  failStreak: number; sameFail: number; sameFailWhat: string | null;
  /** Test runs that passed in a row (after the last failure). */
  passStreak: number;
  /** Files written since the last command ran. */
  writesSinceRun: number;
  /** Failures and passes of test runs in this watch. */
  fails: number; passes: number;
}

/** What a failed result failed at: the failing test's name when the output says it, else the command. */
function failWhat(call: Event | undefined, excerpt: string): string {
  const m = /(?:✖|FAILED|FAIL|failing test:?)\s+([^\n(]{3,80})/.exec(excerpt);
  return clip((m?.[1] ?? (call?.kind === 'tool_call' ? call.title : 'a command')).trim(), 60);
}

/** The facts at `now`, counted from `from`. */
export function factsAt(events: Event[], now: number, from = 0): Facts {
  const calls = new Map<string, Event>();
  const f: Facts = { failStreak: 0, sameFail: 0, sameFailWhat: null, passStreak: 0, writesSinceRun: 0, fails: 0, passes: 0 };
  const failCount = new Map<string, number>();
  for (const e of events) {
    if (e.t > now) break;
    if (e.kind === 'tool_call') { calls.set(e.id, e); if (e.t >= from) { if (e.toolKind === 'edit') f.writesSinceRun++; else if (e.toolKind === 'execute') f.writesSinceRun = 0; } }
    if (e.kind !== 'tool_result' || e.t < from) continue;
    const call = calls.get(e.id);
    if (!call || call.kind !== 'tool_call' || call.toolKind !== 'execute') continue;
    if (!e.ok) {
      const what = failWhat(call, e.excerpt || '');
      failCount.set(what, (failCount.get(what) ?? 0) + 1);
      f.failStreak++; f.passStreak = 0; f.sameFailWhat = what; f.sameFail = failCount.get(what)!;
      if (isTest(call, e)) f.fails++;
    } else if (isTest(call, e)) { f.passStreak++; f.failStreak = 0; f.passes++; }
    else f.failStreak = 0;
  }
  return f;
}

/** The mood at `now`, counted from `from` (the history before it only fades in), and two minutes before (the trend). */
export function moodAt(events: Event[], now: number, from = 0): Mood {
  const calls = new Map<string, Event>();
  let level = 0.15, before = 0.15, asks = 0, sinceThanks = 0, changes = 0, failStreak = 0, lastT = 0, lastBoss = -1e9, lastThanks = -1e9;
  const decay = (to: number) => { level = Math.max(0.1, level - Math.max(0, to - lastT) / 60 * 0.02); lastT = to; }; // a quiet minute eases it
  for (const e of events) {
    if (e.t > now) break;
    if (e.t <= now - 120) before = level;
    decay(e.t);
    // before the watch: only the last ten minutes count, at half weight
    const w = e.t >= from ? 1 : e.t >= from - 600 ? 0.5 : 0;
    if (e.kind === 'tool_call') calls.set(e.id, e);
    if (!w) continue;
    if (e.kind === 'user_msg') {
      const text = bossText(e), burst = e.t - lastBoss < BURST_S;
      lastBoss = e.t;
      if (!isChange(text)) { level -= (THANKS.test(text) ? 0.3 : 0.15) * w; sinceThanks = 0; lastThanks = e.t; }
      else if (!burst) {
        if (e.t >= from) asks++;
        // the first ask is the job; each change after it stings more; one right after thanks is a relapse; an undo most
        if (asks > 1 || e.t < from) { sinceThanks++; changes++; level += w * (0.06 + 0.03 * Math.min(sinceThanks, 4) + (e.t - lastThanks < 90 ? 0.15 : 0) + (UNDO.test(text) ? 0.3 : 0)); }
      } else if (UNDO.test(text)) level += 0.2 * w; // a burst's own undo still stings
    }
    if (e.kind === 'tool_result') {
      const call = calls.get(e.id);
      const counts = !!call && call.kind === 'tool_call' && call.toolKind === 'execute';
      if (counts && !e.ok) { failStreak++; level += w * (0.06 + 0.05 * Math.min(failStreak - 1, 3)); }
      else if (counts && e.ok && isTest(call, e)) { level -= failStreak ? 0.15 * w : 0.02 * w; failStreak = 0; }
      else if (counts && e.ok) failStreak = 0;
    }
    level = Math.max(0, Math.min(1, level));
  }
  decay(now);
  const d = level - before;
  return { level: +level.toFixed(2), trend: d > 0.05 ? 'rising' : d < -0.05 ? 'easing' : 'steady', asks, asksSinceThanks: sinceThanks, failStreak };
}

/** The real moments of this watch, oldest first, with the watch's clock (m:ss): what a callback may pick up. */
export function momentsLog(events: Event[], now: number, from = 0, max = 8): string[] {
  const calls = new Map<string, Event>();
  const out: string[] = [];
  let failed = false, firstFailSeen = false;
  for (const e of events) {
    if (e.t > now) break;
    if (e.kind === 'tool_call') calls.set(e.id, e);
    if (e.t < from) continue;
    const at = mmss(e.t - from);
    if (e.kind === 'user_msg') out.push(`${at} the boss wrote: "${clip(e.summary || e.text, 70)}"`);
    else if (e.kind === 'tool_result') {
      const call = calls.get(e.id);
      if (!call || call.kind !== 'tool_call') continue;
      if (!e.ok && call.toolKind === 'execute') { out.push(`${at} ${firstFailSeen ? 'red again' : 'first red of the watch'}: ${failWhat(call, e.excerpt || '')}`); firstFailSeen = true; failed = true; }
      else if (e.ok && isTest(call, e) && failed) { out.push(`${at} green after the failures`); failed = false; }
      else if (e.ok && GIT.test(call.title)) out.push(`${at} ${clip(call.title, 40)}`);
      else if (e.ok && call.toolKind === 'execute' && e.t - call.t > 60) out.push(`${at} a long run finished (${Math.round((e.t - call.t) / 60)} min): ${clip(call.title, 40)}`);
    }
    else if (e.kind === 'subagent_start') out.push(`${at} a colleague got a task: ${clip(e.title, 50)}`);
    else if (e.kind === 'subagent_end') out.push(`${at} the colleague reported back`);
    else if (e.kind === 'agent_final' && OWN_UP.test(e.text)) out.push(`${at} the dev owned up to a mistake in a reply`);
  }
  return out.slice(-max);
}

export interface SituationOptions {
  /** The watch's start (session seconds): its clock, and what counts as this watch. */
  from?: number;
}

/**
 * The job's arc, from the boss's latest ask to now (this watch): what was asked and how small the boss made it sound,
 * how long ago, where the job stands now and how wide it has grown — all in words, no counts to recite. It is the
 * thread a long stretch hangs on (where the dev thought it was going against where it is). Null without an ask.
 */
export function jobArc(events: Event[], now: number, from = 0): string | null {
  const seen = events.filter(e => e.t <= now);
  let at = -1;
  for (let i = seen.length - 1; i >= 0; i--) { const e = seen[i]!; if (e.kind === 'user_msg' && !e.midTask) { at = i; break; } }
  if (at < 0) return null;
  const ask = seen[at] as Event & { kind: 'user_msg'; text: string; summary?: string };
  const since = seen.slice(at + 1).filter(e => e.t >= from || e.t >= ask.t);
  const calls = new Map<string, Event>();
  const files = new Set<string>();
  let reds = 0, greenAfterRed = false, lastTest: boolean | null = null, running = false, reads = 0, writes = 0, replied = false;
  for (const e of since) {
    if (e.kind === 'tool_call') {
      calls.set(e.id, e);
      if (e.toolKind === 'edit') { files.add(e.diff?.path || e.title); writes++; }
      else if (e.toolKind === 'read' || e.toolKind === 'search') reads++;
    } else if (e.kind === 'tool_result' && isTest(calls.get(e.id), e)) {
      if (!e.ok) { reds++; lastTest = false; } else { if (reds) greenAfterRed = true; lastTest = true; }
    } else if (e.kind === 'agent_final') replied = true;
  }
  const done = new Set(since.filter(e => e.kind === 'tool_result').map(e => (e as { id: string }).id));
  running = since.some(e => e.kind === 'tool_call' && isTest(e) && !done.has(e.id));
  const mins = (now - ask.t) / 60;
  const when = mins < 2 ? 'just now' : mins < 8 ? 'a few minutes ago' : mins < 20 ? 'a good while ago' : 'ages ago';
  const small = /\b(quick|just|small|tiny|simple|minor|easy|one thing|a sec|little)\b/i.test(ask.text);
  const phase = replied ? 'the reply has gone to the boss'
    : running ? 'the tests are running'
    : lastTest === false ? (reds >= 2 ? 'fixing after red, and not for the first time' : 'fixing after red')
    : greenAfterRed ? 'green, after the reds'
    : lastTest === true ? 'green so far'
    : writes >= 3 && writes >= reads ? 'building, file after file, nothing run yet'
    : reads > writes ? 'reading and looking around before touching anything'
    : 'getting started';
  const wide = files.size >= 8 ? 'and it has spread across a lot of files' : files.size >= 4 ? 'a handful of files in' : '';
  return `the job's arc: the boss asked "${clip(ask.summary || ask.text, 70)}" ${when}${small ? ' and made it sound small' : ''}; now: ${phase}${wide ? `, ${wide}` : ''}`;
}

/** The state section: the watch's clock, in flight, just happened (big moments marked), the facts, the mood. */
export function situation(events: Event[], now: number, { from = 0 }: SituationOptions = {}): string {
  const seen = events.filter(e => e.t <= now);
  const results = new Map(seen.filter(e => e.kind === 'tool_result').map(e => [(e as { id: string }).id, e]));
  const ended = new Set(seen.filter(e => e.kind === 'subagent_end').map(e => (e as { id: string | null }).id));
  const flight: string[] = [];
  for (const e of seen) {
    if (e.kind === 'tool_call' && !results.has(e.id) && now - e.t < 1800 && (e.toolKind === 'execute' || e.toolKind === 'fetch' || e.toolKind === 'search' || isTest(e))) flight.push(`${isTest(e) ? 'the tests are running' : `running: ${clip(e.desc || e.title, 40)}`} (#${e.n ?? '?'}, ${Math.round(now - e.t)} s so far)`);
    if (e.kind === 'subagent_start' && !ended.has(e.id)) flight.push(`a colleague is working on "${clip(e.title, 50)}" (#${e.n ?? '?'}, ${Math.round(now - e.t)} s so far)`);
  }
  const last = [...seen].reverse().find(e => e.kind !== 'turn_end' && e.kind !== 'agent_text');
  if (last && (last.kind === 'agent_final' || last.kind === 'question')) flight.push(`waiting on the boss (since ${ago(now - last.t).replace(' ago', '')})`);
  // no command runs, but the agent's turn goes on: it is at work (writing, reading or thinking), never "nothing"
  else if (!flight.length && last) flight.push('no command running; the agent is at work (writing, reading or thinking)');
  const facts = factsAt(events, now, from);
  const m = moodAt(events, now, from);
  const salient: string[] = [];
  const calls = new Map(seen.filter(e => e.kind === 'tool_call').map(e => [(e as { id: string }).id, e]));
  // which failure of the watch a result is (the first, or the same one again), counted as they come
  const failNo = new Map<number, { nth: number; same: number }>();
  { const c = new Map<string, number>(); let nth = 0;
    for (const e of seen) if (e.kind === 'tool_result' && e.t >= from && !e.ok) { const call = calls.get(e.id); if (!call || call.kind !== 'tool_call' || call.toolKind !== 'execute') continue; const w = failWhat(call, e.excerpt || ''); c.set(w, (c.get(w) ?? 0) + 1); failNo.set(e.n ?? -1, { nth: ++nth, same: c.get(w)! }); } }
  let passAfterFail = false;
  { let f = false; for (const e of seen) if (e.kind === 'tool_result' && e.t >= from) { const call = calls.get(e.id); if (!isTest(call, e)) continue; if (!e.ok) f = true; else if (f) { passAfterFail = e.n === [...seen].reverse().find(x => x.kind === 'tool_result' && isTest(calls.get((x as { id: string }).id), x))?.n; f = false; } } }
  let lastBossT = -1e9;
  for (const e of [...seen].reverse()) {
    if (salient.length >= 3 || now - e.t > 300) break;
    const fresh = now - e.t < 60;
    if (e.kind === 'user_msg') {
      const said = `"${clip(e.summary || e.text, 80)}" (#${e.n}, ${ago(now - e.t)})`;
      const big = !fresh || e.t < from ? '' : UNDO.test(e.text) && m.asks > 1 ? `BIG: the boss UNDID or reversed their own ask ${said}`
        : SIGNOFF.test(e.text) && !REQUEST.test(e.text) ? `BIG: the boss signed off ${said}: a closing line`
        : (THANKS.test(e.text) || APPROVAL.test(e.text)) && !REQUEST.test(e.text) ? `BIG: the boss thanked or praised the dev ${said}`
        : m.asksSinceThanks >= 2 && lastBossT < 0 ? `BIG: another change from the boss (${m.asksSinceThanks} since any thanks) ${said}` : '';
      salient.push(big || `the boss wrote ${said}`);
      lastBossT = e.t;
    }
    else if (e.kind === 'tool_result' && !e.ok && failNo.has(e.n ?? -1)) {
      const k = failNo.get(e.n ?? -1)!, what = failWhat(calls.get(e.id), e.excerpt || '');
      salient.push(fresh && k.nth === 1 ? `BIG: the first failure of the watch: ${what} (#${e.n}, ${ago(now - e.t)})`
        : fresh && k.same >= 2 ? `BIG: the SAME failure again (${k.same}× now): ${what} (#${e.n}, ${ago(now - e.t)})`
        : `${isTest(calls.get(e.id), e) ? 'tests FAILED' : 'a command FAILED'}: ${what} (#${e.n}, ${ago(now - e.t)})`);
    }
    else if (e.kind === 'tool_result' && isTest(calls.get(e.id), e)) salient.push(fresh && e.ok && passAfterFail ? `BIG: green after the failures (#${e.n}, ${ago(now - e.t)})` : `tests ${e.ok ? 'passed' : 'FAILED'} (#${e.n}, ${ago(now - e.t)})`);
    else if (e.kind === 'tool_result' && e.ok && GIT.test(String(calls.get(e.id)?.title ?? ''))) salient.push(`git: ${clip(String(calls.get(e.id)?.title), 50)} done (#${e.n}, ${ago(now - e.t)})`);
    else if (e.kind === 'tool_result' && e.ok && calls.get(e.id)?.toolKind === 'execute' && e.t - (calls.get(e.id)?.t ?? e.t) > 20) salient.push(`a long command finished: ${clip(String(calls.get(e.id)?.title), 50)} (#${e.n}, ${ago(now - e.t)})`);
    else if (e.kind === 'subagent_end') salient.push(`${fresh ? 'BIG: ' : ''}the colleague reported back (#${e.n}, ${ago(now - e.t)})`);
    else if (e.kind === 'agent_final') salient.push(fresh && OWN_UP.test(e.text) ? `BIG: the dev's reply owns up to a mistake (#${e.n}, ${ago(now - e.t)})` : `the dev replied to the boss (#${e.n}, ${ago(now - e.t)})`);
  }
  const word = m.level >= 0.75 ? 'at breaking point' : m.level >= 0.5 ? 'stretched thin' : m.level >= 0.3 ? 'strained' : 'calm';
  const f: string[] = [];
  // the facts in words, never counts: the dev feels a streak, and a number the screen doesn't show is a mismatch
  if (facts.failStreak >= 2) f.push('failing runs back to back');
  else if (facts.failStreak === 1) f.push('the last run failed');
  if (facts.sameFail >= 2) f.push(`"${facts.sameFailWhat}" failed earlier in this watch too${facts.sameFail >= 3 ? ', over and over' : ''}`);
  if (facts.passStreak >= 2) f.push(facts.passStreak >= 4 ? 'a long green streak since the last failure' : 'green again since the last failure');
  if (facts.writesSinceRun >= 4) f.push(facts.writesSinceRun >= 8 ? 'a big pile of files written and nothing run yet' : 'files written and nothing run yet');
  const job = jobArc(seen, now, from);
  if (job) f.push(job);
  f.push(m.asks === 0 ? 'no ask from the boss yet this watch' : m.asks === 1 ? 'one ask from the boss so far' : m.asks <= 3 ? 'a few asks from the boss' : 'ask after ask from the boss');
  if (m.asksSinceThanks >= 2) f.push('changes keep coming without a thanks');
  // what the arc means now, for the narrator to play (a reading of the state, not a rule)
  const arc = m.level >= 0.75 ? 'a PEAK: the next change, repeat or failure is the moment for the biggest line, then a come-down'
    : m.trend === 'rising' && m.level >= 0.45 ? 'building: each new nitpick or failure a notch sharper than the last'
    : m.trend === 'easing' ? 'easing: lighter, and more silence' : m.level < 0.3 ? 'calm' : 'steady';
  return `watching for ${mmss(Math.max(0, now - from))}
in flight: ${flight.length ? flight.join('; ') : 'nothing running'}
just happened: ${salient.length ? salient.join('; ') : 'nothing of note'}
facts: ${f.join('; ')}
mood: ${m.level.toFixed(2)} (${word}), ${m.trend}: ${arc}
`;
}

/** What runs at `now` (a call not back yet, a colleague at work), as words; null when nothing does. */
export function runningAt(events: Event[], now: number): string | null {
  const seen = events.filter(e => e.t <= now);
  const results = new Set(seen.filter(e => e.kind === 'tool_result').map(e => (e as { id: string }).id));
  const ended = new Set(seen.filter(e => e.kind === 'subagent_end').map(e => (e as { id: string | null }).id));
  for (const e of [...seen].reverse()) {
    if (e.kind === 'tool_call' && !results.has(e.id) && now - e.t < 1800) return isTest(e) ? 'the tests are running' : `running: ${clip(e.desc || e.title, 40)}`;
    if (e.kind === 'subagent_start' && !ended.has(e.id)) return `a colleague is working on "${clip(e.title, 50)}"`;
  }
  return null;
}

/** What a wait is, in words: something running, the boss to answer, or the agent thinking. */
export function waitOf(events: Event[], now: number): string {
  const runs = runningAt(events, now);
  if (runs) return runs;
  const last = [...events].reverse().find(e => e.t <= now && e.kind !== 'turn_end' && e.kind !== 'agent_text');
  return last && (last.kind === 'agent_final' || last.kind === 'question') ? "the boss hasn't answered yet" : 'the agent is thinking; nothing runs yet';
}
