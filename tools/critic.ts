// The narrator's critic: scores a compiled timeline on these failure classes (it measures, it never
// edits). Lines are judged by their library category (src/config/phrases.json), events by their cues.
//   A timing     a run-up line after its result; a reaction with nothing to react to just before it; a result's
//                sound before its screen; a room event answered too fast or too late
//   B fit        a line whose category doesn't match what just happened (boss asides with no boss, waiting
//                lines with nothing running, a reaction to a room event that didn't happen, a big win with no
//                failure behind it)
//   C build-up   do reactions to the boss's messages grow with the nitpicks, and ease after thanks?
//   D repeats    distinct lines, the most-used one, the shortest gap between two uses of one line
//   E props      room props and foley per minute
//   F camera     camera moves per minute, glances back within 2 s, looks away at a key moment
//   G idle       the share of the runtime spent idling, and the lines said while idling
//   H moments    big moments with no line (thanks, an undo, the sign-off, a room event that has an answer),
//                room events of one kind too close together, the hold after the last thing; idle while the agent
//                works, and work on screen while the dev waits for the boss (the dev mirrors the agent)
//   node tools/critic.ts <timeline.json>... [--json]
import { readTime } from '../src/director/compile.ts';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import type { PhraseLibrary } from '../src/types/phrases.ts';
import { intensity } from '../src/shared/phrases.ts';
import { THANKS, SIGNOFF } from '../src/director/situation.ts';

const LIB = JSON.parse(readFileSync(fileURLToPath(new URL('../src/config/phrases.json', import.meta.url)), 'utf8')) as PhraseLibrary;
// the notes: what each line presupposes (merged as the server does)
try { const notes = JSON.parse(readFileSync(fileURLToPath(new URL('../src/config/phrase-notes.json', import.meta.url)), 'utf8')) as Record<string, { use?: string; needs?: string[] }>; for (const p of LIB.phrases) if (notes[p.id]?.needs) p.needs = notes[p.id]!.needs; } catch { /* none */ }
const byId = new Map(LIB.phrases.map(p => [p.id, p]));
type Cue = { t: number; type: string; [k: string]: unknown };
type Line = { id: string; text: string; phrase?: string; dur: number };
const UNDO = /\b(actually|revert|put it back|was fine|go back|undo|changed my mind)\b/i;
/** The least gap between two room events of one kind (as the compiler keeps them). */
const GAP: Record<string, number> = { knock: 600 };
const PROPS = new Set(['can_open', 'can_crush', 'creak', 'lighter', 'exhale', 'mug_down', 'sip']);

export function critique(tl: { meta: { duration: number }; cues: Cue[]; lines: Line[] }) {
  const cues = [...tl.cues].sort((a, b) => a.t - b.t), mins = Math.max(1, tl.meta.duration / 60);
  const lines = new Map(tl.lines.map(l => [l.id, l]));
  const says = cues.filter(c => c.type === 'say').map(c => ({ t: c.t, l: lines.get(String(c.line))! })).filter(x => x.l);
  const results = cues.filter(c => c.type === 'shot' && typeof c.ok === 'boolean' && ['tests', 'term', 'git'].includes(String(c.app))).map(c => ({ t: c.t, ok: !!c.ok }));
  const boss = cues.filter(c => c.type === 'chat.boss' || c.type === 'notify').map(c => ({ t: c.t, text: String(c.text ?? '') }));
  const events = cues.filter(c => c.type === 'event' || (c.type === 'sfx' && c.name === 'knock')).map(c => ({ t: c.t, name: String(c.name) }));
  const reports = cues.filter(c => c.type === 'colleague.report').map(c => c.t);
  const tasks = cues.filter(c => c.type === 'colleague.task').map(c => c.t);
  const edits = cues.filter(c => c.type === 'shot' && c.app === 'editor').map(c => c.t);
  const replies = cues.filter(c => c.type === 'chat.reply').map(c => ({ t: c.t }));
  const idles = cues.filter(c => c.type === 'idle').map(c => ({ t: c.t, until: c.t + Number(c.dur ?? Math.min(30, Number(c.realWait ?? 0))) }));
  // a colleague at work counts as something running, from its task to its report
  for (const c of cues.filter(c => c.type === 'colleague.task')) { const r = cues.find(x => x.type === 'colleague.report' && x.t > c.t); idles.push({ t: c.t, until: r ? r.t : c.t + 60 }); }
  // a line's category (src/config/phrases.json): A3 the boss's message, A4 waiting, A5 small wins, A6 big wins, A7 setbacks,
  // A9 crash-outs, A11 a hand-off, A12 a colleague back, A14 the tests' run-up, A15 asides about the boss, A18 room-event
  // reactions, A19 being thanked, A21 a tiny nitpick, A22 signing off
  const cat = (l: Line) => (l.phrase ? byId.get(l.phrase)?.category ?? '' : '');
  const before = <T extends { t: number }>(list: T[], t: number, within: number): T[] => list.filter(x => x.t <= t && t - x.t <= within);
  const A: string[] = [], B: string[] = [];
  for (const { t, l } of says) {
    const c = cat(l), why = `${t.toFixed(1)} ${l.phrase} "${l.text}"`;
    // A: a run-up line is said before its result, not just after one
    if (c === 'A14' && before(results, t, 8).length) A.push(`run-up after the result: ${why}`);
    // A/B: a reaction to a result needs a result just before it
    if (['A5', 'A6', 'A7', 'A9'].includes(c) && !before(results, t, 10).length && !before(boss, t, 8).length && !(c === 'A5' && before(replies, t, 8).length)) B.push(`reaction with no result or message before it: ${why}`);
    if (c === 'A6') { const last = before(results, t, 10).at(-1); const prevFail = last && results.some(r => r.t < last.t && !r.ok); if (last && (!last.ok || !prevFail)) B.push(`big win with no failure behind it: ${why}`); }
    if ((c === 'A3' && !before(boss, t, 12).length) || (c === 'A15' && !before(boss, t, 25).length)) B.push(`a boss line with no message from the boss: ${why}`);
    // a reaction to the boss only once the message has been read (arrival, the head turning, reading time)
    if (['A3', 'A15', 'A19', 'A21', 'A22'].includes(c) || (c === 'A9' && before(boss.filter(x => UNDO.test(x.text)), t, 25).length)) {
      const m = boss.filter(x => x.t <= t).at(-1);
      if (m && t - m.t < 25 && t < m.t + readTime(m.text) - 0.1) A.push(`reacted before reading the boss's message (${(t - m.t).toFixed(1)} s after it arrived, reading takes ${readTime(m.text).toFixed(1)} s): ${why}`);
    }
    if (c === 'A12' && !before(reports.map(r => ({ t: r })), t, 12).length) B.push(`a colleague's return with no report: ${why}`);
    if (c === 'A11' && !before(tasks.map(r => ({ t: r })), t, 20).length) B.push(`a hand-off with no task handed: ${why}`);
    // what the line presupposes (its note)
    for (const n of (l.phrase ? byId.get(l.phrase)?.needs : undefined) ?? []) {
      const ok = n === 'prior-ask' ? boss.filter(b => b.t < t).length >= 2 : n === 'prior-fail' ? results.filter(r => !r.ok && r.t <= t).length >= 2
        : n === 'own-change' ? before(boss.filter(b => UNDO.test(b.text)), t, 25).length > 0 || (() => { const f = before(results.filter(r => !r.ok), t, 12).at(-1), lb = boss.filter(b => b.t < t).at(-1)?.t ?? -1; return !!f && edits.some(e => e > lb && e < f.t); })()
        : n === 'unexpected' ? before(results, t, 10).length > 0 || before(reports.map(r => ({ t: r })), t, 10).length > 0
        : n === 'an-ask' ? (() => { const m = boss.filter(b => b.t <= t).at(-1); return !!m && t - m.t < 25 && !THANKS.test(m.text) && !SIGNOFF.test(m.text); })() : true;
      if (!ok) B.push(`presupposes ${n}, not so here: ${why}`);
    }
    if (c === 'A4' && !idles.some(w => t >= w.t - 1 && t <= w.until + 1) && !before(results, t + 30, 30).some(r => r.t > t)) B.push(`waiting with nothing running: ${why}`);
    if (c === 'A18') {
      const p = byId.get(l.phrase!); const ev = before(events, t, 8).filter(e => !p?.reacts || e.name === p.reacts || (p.reacts === 'knock' && e.name === 'knock')).at(-1);
      if (!ev) B.push(`a reaction to a room event that didn't happen: ${why}`);
      else if (t - ev.t < 0.8) A.push(`no pause after the ${ev.name} (${(t - ev.t).toFixed(2)} s): ${why}`);
      else if (t - ev.t > 6) A.push(`too late after the ${ev.name} (${(t - ev.t).toFixed(1)} s): ${why}`);
    }
  }
  // A: a result's sound comes with its screen, not before it
  const shots = cues.filter(c => c.type === 'shot').map(c => c.t);
  for (const s of cues.filter(c => c.type === 'sfx' && (c.name === 'error' || c.name === 'success') && !shots.some(t => Math.abs(t - c.t) < 0.5))) { // a sound landing with any screen is that screen's
    const next = results.find(r => r.t >= s.t - 0.3 && r.t - s.t < 20 && r.ok === (s.name === 'success'));
    if (next && next.t - s.t > 0.6) A.push(`${s.name} sound ${(next.t - s.t).toFixed(1)} s before its screen at ${s.t.toFixed(1)}`);
  }
  // C: the loudest line within 15 s of each boss message; does it rise with nitpicks and fall after thanks?
  const react = boss.map(b => ({ ...b, peak: Math.max(0, ...says.filter(s => s.t >= b.t && s.t - b.t <= 15).map(s => (s.l.phrase && byId.get(s.l.phrase) ? intensity(byId.get(s.l.phrase)!) : 0))) }));
  const nits = react.filter(r => !THANKS.test(r.text)), thanks = react.filter(r => THANKS.test(r.text));
  const half = Math.floor(nits.length / 2);
  const early = nits.slice(0, Math.max(1, half)), late = nits.slice(half);
  const avg = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : 0);
  const C = { peaks: react.map(r => `${THANKS.test(r.text) ? 'thanks' : 'ask'}:${r.peak}`).join(' '), rise: +(avg(late.map(r => r.peak)) - avg(early.map(r => r.peak))).toFixed(2),
    crashOut: says.some(s => cat(s.l) === 'A9'), afterThanks: thanks.length ? +avg(thanks.map(r => r.peak)).toFixed(2) : null,
    calmAfterThanks: thanks.length ? says.filter(s => s.t > thanks[0]!.t).length && avg(says.filter(s => s.t > thanks[0]!.t).map(s => s.l.phrase && byId.get(s.l.phrase) ? intensity(byId.get(s.l.phrase)!) : 1)) : null };
  // D: repeats
  const uses = new Map<string, number[]>(); for (const s of says) { const k = s.l.phrase ?? s.l.text; uses.set(k, [...(uses.get(k) ?? []), s.t]); }
  const gaps = [...uses.values()].flatMap(ts => ts.slice(1).map((t, i) => t - ts[i]!));
  const top = [...uses.entries()].sort((a, b) => b[1].length - a[1].length)[0];
  const D = { lines: says.length, distinct: uses.size, mostUsed: top ? `${top[0]}×${top[1].length}` : '', minGap: gaps.length ? +Math.min(...gaps).toFixed(1) : null };
  // E: props per minute
  const props = cues.filter(c => (c.type === 'sfx' && PROPS.has(String(c.name))) || c.type === 'room');
  const E = { props: props.length, perMin: +(props.length / mins).toFixed(2) };
  // F: the camera
  const cams = cues.filter(c => c.type === 'camera');
  let glances = 0; for (let i = 1; i < cams.length; i++) if (cams[i]!.shot === 'locked' && cams[i - 1]!.shot !== 'locked' && cams[i]!.t - cams[i - 1]!.t < 2) glances++;
  const keys = [...results.map(r => r.t), ...boss.map(b => b.t)];
  const awayAtKey = cams.filter(c => c.shot !== 'locked' && keys.some(k => Math.abs(c.t - k) < 2)).length;
  const F = { moves: cams.length, perMin: +(cams.length / mins).toFixed(2), glances, awayAtKey };
  // G: idling
  const idleSpans = cues.filter(c => c.type === 'idle').map(c => ({ t: c.t, until: c.t + Number(c.dur ?? 0) }));
  const idleSecs = idleSpans.reduce((a, w) => a + (w.until - w.t), 0);
  const G = { share: +(idleSecs / Math.max(1, tl.meta.duration)).toFixed(2), spans: idleSpans.length, linesInIdle: says.filter(x => idleSpans.some(w => x.t >= w.t && x.t <= w.until)).length };
  // H: big moments with no line within 15 s (a room event: 8 s, when the library has an answer for it)
  const H: string[] = [];
  const lineNear = (t: number, within: number) => says.some(x => x.t >= t && x.t - t <= within);
  for (const b of boss) {
    const kind = UNDO.test(b.text) ? 'an undo' : SIGNOFF.test(b.text) ? 'the sign-off' : THANKS.test(b.text) ? 'thanks' : null;
    if (kind && !lineNear(b.t, 15)) H.push(`${kind} with no line: ${b.t.toFixed(1)} "${b.text.slice(0, 40)}"`);
  }
  const answerable = new Set(LIB.phrases.filter(p => p.reacts).map(p => p.reacts!));
  for (const e of events) if (answerable.has(e.name) && !says.some(x => x.t >= e.t && x.t - e.t <= 8 && x.l.phrase && byId.get(x.l.phrase)?.reacts === e.name)) H.push(`${e.name} with no reaction: ${e.t.toFixed(1)}`);
  const lastOf = new Map<string, number>(); let close = 0;
  for (const e of events) { const p = lastOf.get(e.name); if (p != null && e.t - p < (GAP[e.name] ?? 300)) close++; lastOf.set(e.name, e.t); }
  const lastThing = Math.max(0, ...cues.filter(c => c.type !== 'end' && c.type !== 'idle' && c.type !== 'camera').map(c => c.t + (c.type === 'say' ? Number(lines.get(String(c.line))?.dur ?? 0) : 0)));
  // the dev mirrors the agent: idle only while waiting for the boss (after the agent's reply or question, until the
  // boss writes); work on screen only while the agent works
  const chat = cues.filter(c => c.type === 'chat.reply' || c.type === 'chat.question' || c.type === 'chat.boss').map(c => ({ t: c.t, boss: c.type === 'chat.boss' }));
  const waitingAt = (t: number) => { const last = chat.filter(c => c.t <= t + 0.5).at(-1); return !!last && !last.boss; };
  const idleWorking = idleSpans.filter(w => !waitingAt(w.t)).length;
  const WORK = new Set(['editor', 'term', 'tests', 'files', 'search', 'browser', 'git']);
  const workWaiting = cues.filter(c => c.type === 'shot' && WORK.has(String(c.app)) && waitingAt(c.t) && !chat.some(x => x.t > c.t - 3 && x.t <= c.t && !x.boss)).length;
  const Hs = { missing: H.length, eventsTooClose: close, endHold: +(tl.meta.duration - lastThing).toFixed(1), idleWhileWorking: idleWorking, workWhileWaiting: workWaiting };
  // presence: lines per 10 minutes and the share of the runtime spoken (live's aim: 1 to 2 lines a minute while work happens)
  const spoken = says.reduce((a, x) => a + (x.l.dur || 0), 0);
  const P = { per10: +(says.length / mins * 10).toFixed(1), share: +(spoken / Math.max(1, tl.meta.duration)).toFixed(3) };
  return { minutes: +mins.toFixed(1), P, A: A.length, B: B.length, C, D: { ...D, ratio: D.lines ? +(D.distinct / D.lines).toFixed(2) : null }, E, F, G, H: Hs, notes: { A: A.slice(0, 8), B: B.slice(0, 8), H: H.slice(0, 8) } };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const json = process.argv.includes('--json');
  for (const f of process.argv.slice(2).filter(a => !a.startsWith('--'))) {
    const r = critique(JSON.parse(readFileSync(f, 'utf8')));
    if (json) { console.log(JSON.stringify({ file: f, ...r })); continue; }
    console.log(`${f.split('/').pop()}: ${r.minutes} min · A timing ${r.A} · B fit ${r.B} · C rise ${r.C.rise}, crash-out ${r.C.crashOut ? 'yes' : 'no'}${r.C.afterThanks != null ? `, after thanks ${r.C.afterThanks}` : ''} (${r.C.peaks}) · D ${r.D.distinct}/${r.D.lines} distinct, top ${r.D.mostUsed}, min gap ${r.D.minGap} s · E ${r.E.perMin} props/min · F ${r.F.perMin} moves/min, ${r.F.glances} glances, ${r.F.awayAtKey} away at key moments`);
    console.log(`  P ${r.P.per10} lines per 10 min, ${(r.P.share * 100).toFixed(1)} % of the runtime spoken`);
    console.log(`  G idle ${Math.round(r.G.share * 100)} % of the runtime in ${r.G.spans} idles, ${r.G.linesInIdle} line(s) said idling · D ${r.D.distinct}/${r.D.lines} distinct (${r.D.ratio}) · H ${r.H.missing} big moment(s) with no line, ${r.H.eventsTooClose} room event(s) too close to one of its kind, end hold ${r.H.endHold} s · idle while the agent works ${r.H.idleWhileWorking}, work on screen while waiting for the boss ${r.H.workWhileWaiting}`);
    for (const n of [...r.notes.A.map(x => `  A ${x}`), ...r.notes.B.map(x => `  B ${x}`), ...r.notes.H.map(x => `  H ${x}`)].slice(0, 14)) console.log(n);
  }
}
