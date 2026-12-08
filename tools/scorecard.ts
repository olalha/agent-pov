// The scorecard: the measured checks of six qualities (funny, original, natural, smooth, engaging, logical),
// per run, as JSON and a readable table; with a judge's verdicts merged in when there are any (tools/judge.ts),
// and a before/after comparison. It measures, never edits; it calls no model.
//   node tools/scorecard.ts --runs runs.json [name…] [--judge <dir>] [--out <prefix>] [--material <dir>]
//   node tools/scorecard.ts --compare before.json after.json [--out <file.md>]
// runs.json: an array of RunSpec (tools/score-input.ts). Speech steps (the `speech` setting): improv first, then
// mostly-improv, mostly-repertoire and the repertoire.
import { readFileSync, writeFileSync, mkdirSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { critique } from './critic.ts';
import { loadRun, stateAt, mmss, PHRASES, LIB, type Run, type RunSpec, type Cue, type Line, type State } from './score-input.ts';
import { saidLines, voicePrep, isImprov, runText } from './score-text.ts';
import { readTime } from '../src/shared/squeeze.ts';
import { patternKeys, texture } from '../src/director/shapes.ts';
import { FILLER_CATEGORIES } from '../src/shared/phrases.ts';
import type { SpeechSource } from '../src/types/settings.ts';

// ---------------------------------------------------------------- the thresholds each quality is held to (sharpen them here)
export const BAR = {
  /** FUNNY: a smile at least every ~2 min of work (the judge marks the lines). */
  jokeGapWorkS: 120,
  /** FUNNY: at most 1 line in 4 is filler (see FILLER). */
  fillerShare: 0.25,
  /** ORIGINAL: a line said twice in one watch must be at least this far apart. */
  repeatGapS: 1800,
  /** ORIGINAL: no sentence pattern more than this often in any hour. */
  patternPerHour: 3,
  /** NATURAL: at least one callback per this many minutes of a long run (from this many minutes on). */
  callbackEveryMin: 10, callbackFromMin: 8,
  /** SMOOTH: the screen never stands still longer than this while the agent works. */
  screenStillS: 15,
  /** ENGAGING: the longest stretch with no line, screen change or room event, while working and while waiting. */
  deadWorkS: 45, deadWaitS: 90,
  /** Every judge score (1–5) at least this. */
  judgeMin: 4,
  /** Speech steps: the share of spoken lines written and voiced live (the rest are the Repertoire's clips). */
  liveShare: { repertoire: [0, 0], 'mostly-repertoire': [0.25, 0.34], 'mostly-improv': [0.6, 0.75], improv: [0.95, 1] } as Record<SpeechSource, [number, number]>,
} as const;
export const STEPS: SpeechSource[] = ['improv', 'mostly-improv', 'mostly-repertoire', 'repertoire'];
export const QUALITIES = ['funny', 'original', 'natural', 'smooth', 'engaging', 'logical'] as const;
export type Quality = typeof QUALITIES[number];

// ---------------------------------------------------------------- definitions
/**
 * FILLER: a line with no content of its own. (a) A Repertoire line from the Thinking (A1) or Non-word sounds (A17)
 * categories; or (b) any line whose every word is a generic interjection or stock reaction (okay, hmm, nice, yes,
 * come on, here we go…). A short line that says something ("Again???", "Why…") is not filler; whether it is funny
 * is the judge's call.
 */
export const GENERIC = new Set(['hmm', 'hm', 'hmmm', 'mm', 'mmm', 'mhm', 'mm-hm', 'huh', 'okay', 'ok', 'right', 'so', 'well', 'ugh', 'oof', 'pfft', 'heh', 'ha', 'hah', 'haha', 'uh', 'um', 'ah', 'oh', 'ooh', 'hhh', 'haaah', 'phew', 'whew', 'interesting', 'nice', 'yes', 'yeah', 'yep', 'nope', 'no', 'cool', 'great', 'good', 'fine', 'sure', 'wow', 'whoa', 'alright', 'come', 'on', 'wait', 'hang', 'hold', 'let', 'me', 'see', 'there', 'we', 'go', 'here', 'uh-huh', 'hmm-hmm-hmm', 'mm-hm', 'it', 'a', 'second', 'moment', 'just', 'now', 'then', 'and']);
const words = (s: string): string[] => s.replace(/\[[^\]]*\]/g, ' ').toLowerCase().replace(/[^a-z0-9'’\- ]+/g, ' ').split(/\s+/).map(w => w.replace(/^[-'’]+|[-'’]+$/g, '')).filter(Boolean);
export const caption = (l: Line): string => String((l as { caption?: string }).caption ?? l.text ?? '');
export function isFiller(l: Line): boolean {
  const cat = l.phrase ? PHRASES.get(l.phrase)?.category : undefined;
  if (cat && FILLER_CATEGORIES.has(cat)) return true;
  const w = words(caption(l));
  return w.length > 0 && w.every(x => GENERIC.has(x));
}

/** A line as text to compare (no tags, no punctuation, lower case). */
export const norm = (s: string): string => words(s).join(' ');
const CLIP_TEXTS = new Map<string, string>();
for (const p of LIB.phrases) for (const t of [p.caption, p.text, (p as { clean?: { text?: string } }).clean?.text]) if (t && norm(t)) CLIP_TEXTS.set(norm(t), p.id);
/** A live line that is plainly a clip's twin (the same words, or one word apart in a line of 3+ words): a clip would have done. */
export function clipTwin(text: string): string | null {
  const n = norm(text);
  if (!n) return null;
  if (CLIP_TEXTS.has(n)) return CLIP_TEXTS.get(n)!;
  const w = n.split(' ');
  if (w.length < 3) return null;
  for (const [k, id] of CLIP_TEXTS) {
    const v = k.split(' ');
    if (Math.abs(v.length - w.length) > 1 || v.length < 3) continue;
    if (wordDistance(w, v) <= 1) return id;
  }
  return null;
}
function wordDistance(a: string[], b: string[]): number {
  const d = Array.from({ length: a.length + 1 }, (_, i) => [i, ...Array(b.length).fill(0)] as number[]);
  for (let j = 1; j <= b.length; j++) d[0]![j] = j;
  for (let i = 1; i <= a.length; i++) for (let j = 1; j <= b.length; j++) d[i]![j] = Math.min(d[i - 1]![j]! + 1, d[i]![j - 1]! + 1, d[i - 1]![j - 1]! + (a[i - 1] === b[j - 1] ? 0 : 1));
  return d[a.length]![b.length]!;
}

/** SENTENCE PATTERNS: one definition with the narrator's (src/director/shapes.ts). */
export { patternKeys };

/** SPEECH TEXTURE: one definition with the narrator's (src/director/shapes.ts). */
export { texture };

// ---------------------------------------------------------------- the judge's verdicts (tools/judge.ts)
export interface JudgeLine { id: string; verdict: 'smile' | 'flat' | 'annoying'; why: string; stock?: boolean; slip?: string | null; prep?: 'ok' | 'problem' | null; prepWhy?: string | null }
export interface JudgeResult {
  run: string; model: string; usd: number;
  lines: JudgeLine[];
  scores: Record<Quality, { score: number; reason: string; moments?: Array<{ t: string; note: string }> }>;
  callbacks: Array<{ id: string; refersTo: string; what: string }>;
  drops: Array<{ t: string; why: string }>;
  contradictions: Array<{ t: string; what: string }>;
}
export const judgeFile = (dir: string, name: string): string => join(dir, `${name.replace(/[^A-Za-z0-9_-]+/g, '_')}.json`);
const secs = (mm: string): number => { const m = String(mm).match(/(\d+):(\d+)/); return m ? Number(m[1]) * 60 + Number(m[2]) : NaN; };

// ---------------------------------------------------------------- a check
export interface Check { value: number | string | null; limit?: string; pass: boolean | null; note?: string }
const check = (value: number | string | null, pass: boolean | null, limit?: string, note?: string): Check => ({ value, pass, ...(limit ? { limit } : {}), ...(note ? { note } : {}) });
const r1 = (x: number) => +x.toFixed(1), r2 = (x: number) => +x.toFixed(2);

export interface Moment { t: number; quality: Quality | 'voice'; what: string; weight: number }
export interface RunScore {
  name: string; session: string; narrator: string; step: SpeechSource; kind: string; persona: string; model: string; note?: string;
  window: { start: number; end: number; minutes: number; workMin: number; waitMin: number };
  counts: { lines: number; live: number; clips: number; perTenWork: number; perTenWait: number; byState: Record<State, number> };
  checks: Record<Quality | 'voice', Record<string, Check>>;
  judge: { model: string; usd: number; scores: Record<Quality, number | null>; reasons: Record<Quality, string>; smile: number; flat: number; annoying: number } | null;
  critic: ReturnType<typeof critique>;
  artefacts: { futureCues: number; stageFlaps: number; linesAfterEnd: number };
  worst: Moment[];
  lines: Array<{ id: string; t: number; state: State; text: string; live: boolean; filler: boolean; twin?: string | null; verdict?: string; why?: string; voiceParts?: string[] }>;
}

const RESULT_APPS = new Set(['tests', 'term', 'git']);
const WORK_APPS = new Set(['editor', 'term', 'tests', 'files', 'search', 'browser', 'git']);
const LAPTOP = /^(shot|chat\.|colleague\.|dm\.|notify$|focus$|popup$|notes$|think$)/;
const UI_SFX = new Set(['whoosh', 'ping', 'tick', 'click', 'msg_send', 'typing', 'typing_run', 'success', 'error', 'pass', 'fail', 'notify']);
const isRoom = (c: Cue) => c.type === 'event' || c.type === 'room' || (c.type === 'sfx' && !UI_SFX.has(String(c.name)));

/** Seconds of each state between two times. */
function stateSeconds(run: Run, a: number, b: number, which: State[]): number {
  return run.states.reduce((s, x) => s + (which.includes(x.state) ? Math.max(0, Math.min(b, x.to) - Math.max(a, x.from)) : 0), 0);
}

export function stepOf(spec: RunSpec, live: number, total: number): SpeechSource {
  if (spec.mode && (STEPS as string[]).includes(spec.mode)) return spec.mode as SpeechSource;
  return total && live === total ? 'improv' : live ? 'mostly-repertoire' : 'repertoire';
}

// ---------------------------------------------------------------- score one run
export function scoreRun(run: Run, judge: JudgeResult | null = null): RunScore {
  const { start, end } = run;
  const win = (t: number) => t >= start && t <= end;
  const cues = run.cues.filter(c => win(c.t) && c.type !== 'end');
  const said = saidLines(run);
  const workMin = stateSeconds(run, start, end, ['work']) / 60, waitMin = stateSeconds(run, start, end, ['run', 'boss']) / 60;
  const minutes = (end - start) / 60;
  const byState: Record<State, number> = { work: 0, run: 0, boss: 0 };
  for (const s of said) byState[stateAt(run, s.t)]++;
  const live = said.filter(s => isImprov(s.line)), clips = said.length - live.length;
  const step = stepOf(run.spec, live.length, said.length);
  const jl = new Map((judge?.lines ?? []).map(l => [l.id, l]));
  const worst: Moment[] = [];
  const at = (t: number, quality: Moment['quality'], what: string, weight: number) => worst.push({ t: r1(t), quality, what, weight });

  // results on screen and in reality
  const results = cues.filter(c => c.type === 'shot' && typeof c.ok === 'boolean' && RESULT_APPS.has(String(c.app)));
  const boss = cues.filter(c => c.type === 'chat.boss' || c.type === 'notify');
  const reports = cues.filter(c => c.type === 'colleague.report'), tasks = cues.filter(c => c.type === 'colleague.task');
  const events = cues.filter(c => c.type === 'event' || (c.type === 'sfx' && c.name === 'knock'));
  const within = (list: Cue[], a: number, b: number) => list.filter(c => c.t >= a && c.t <= b);

  // ---- FUNNY
  const filler = said.filter(s => isFiller(s.line));
  const smiles = said.filter(s => jl.get(s.id)?.verdict === 'smile').map(s => s.t);
  let jokeGap: number | null = null;
  if (judge) {
    const marks = [start, ...smiles, end];
    jokeGap = 0;
    for (let i = 1; i < marks.length; i++) { const g = stateSeconds(run, marks[i - 1]!, marks[i]!, ['work']); if (g > jokeGap) { jokeGap = g; } if (g > BAR.jokeGapWorkS) at(marks[i - 1]!, 'funny', `${Math.round(g)} s of work with no line that lands`, 1); }
  }
  // ---- ORIGINAL
  const uses = new Map<string, number[]>();
  for (const s of said) { const k = s.line.phrase ?? norm(caption(s.line)); uses.set(k, [...(uses.get(k) ?? []), s.t]); }
  let repeats = 0, minGap: number | null = null;
  for (const [k, ts] of uses) for (let i = 1; i < ts.length; i++) {
    const g = ts[i]! - ts[i - 1]!; minGap = minGap == null ? g : Math.min(minGap, g);
    if (g < BAR.repeatGapS) { repeats++; at(ts[i]!, 'original', `said again after ${Math.round(g)} s: "${k}"`, 2); }
  }
  const pat = new Map<string, number[]>();
  for (const s of said) for (const k of patternKeys(caption(s.line))) pat.set(k, [...(pat.get(k) ?? []), s.t]);
  const patMax = [...pat.entries()].map(([k, ts]) => ({ k, n: Math.max(...ts.map(t => ts.filter(x => x >= t && x < t + 3600).length)) })).filter(p => p.n >= 2).sort((a, b) => b.n - a.n);
  for (const p of patMax.filter(p => p.n > BAR.patternPerHour)) at(pat.get(p.k)!.at(-1)!, 'original', `pattern ${p.k} ×${p.n}`, 1);
  const stock = judge ? said.filter(s => jl.get(s.id)?.stock).length : null;

  // ---- NATURAL: cause before effect
  const slips: Array<{ t: number; what: string }> = [];
  const slip = (t: number, what: string) => { slips.push({ t: r1(t), what }); at(t, 'natural', what, 3); };
  for (const s of said) {
    const l = s.line, t = s.t, cat = l.phrase ? PHRASES.get(l.phrase)?.category ?? '' : '', txt = `"${caption(l).slice(0, 60)}"`;
    const pass = (c: Cue) => c.ok === true, fail = (c: Cue) => c.ok === false;
    if (cat === 'A14' && within(results, t - 8, t).length) slip(t, `a run-up line after its result: ${txt}`);
    const reaction = (['A5', 'A6'].includes(cat) ? pass : ['A7', 'A8', 'A9'].includes(cat) ? fail : null);
    if (reaction && !within(results, t - 10, t).some(reaction) && within(results, t + 0.01, t + 8).some(reaction)) slip(t, `reacts to a result before it shows: ${txt}`);
    if (['A3', 'A15', 'A19', 'A21', 'A22'].includes(cat)) {
      const m = within(boss, t - 25, t).at(-1);
      if (m && t < m.t + readTime(String(m.text ?? '')) - 0.1) slip(t, `reacts to the boss's message before reading it (${r1(t - m.t)} s after it arrived): ${txt}`);
      else if (!m && within(boss, t + 0.01, t + 10).length) slip(t, `reacts to the boss before the message arrives: ${txt}`);
    }
    if (cat === 'A12' && !within(reports, t - 12, t).length && within(reports, t + 0.01, t + 10).length) slip(t, `a colleague's return before the report: ${txt}`);
    if (cat === 'A11' && !within(tasks, t - 20, t).length && within(tasks, t + 0.01, t + 10).length) slip(t, `a hand-off before the task is handed: ${txt}`);
    if (cat === 'A18') {
      const ev = within(events, t - 8, t).at(-1);
      if (!ev && within(events, t + 0.01, t + 5).length) slip(t, `reacts to a room event before it happens: ${txt}`);
      else if (ev && t - ev.t < 0.8) slip(t, `no pause after the ${ev.name} (${r2(t - ev.t)} s): ${txt}`);
    }
    // a written line naming something that only shows later (the narrator saw it before the viewer did)
    if (isImprov(l)) for (const tok of distinctive(caption(l))) {
      const first = firstShown(run, tok);
      if (first != null && first > t + 1 && first - t <= 60) { slip(t, `names "${tok}" ${Math.round(first - t)} s before it shows: ${txt}`); break; }
    }
  }
  // a result's sound before its screen
  const shotTimes = cues.filter(c => c.type === 'shot').map(c => c.t);
  for (const sfx of cues.filter(c => c.type === 'sfx' && (c.name === 'error' || c.name === 'success') && !shotTimes.some(t => Math.abs(t - c.t) < 0.5))) {
    const next = results.find(r => r.t >= sfx.t - 0.3 && r.t - sfx.t < 20 && r.ok === (sfx.name === 'success'));
    if (next && next.t - sfx.t > 0.6) slip(sfx.t, `${sfx.name} sound ${r1(next.t - sfx.t)} s before its screen`);
  }
  // ---- NATURAL: the dev mirrors the agent
  const mism: Array<{ t: number; what: string }> = [];
  const mis = (t: number, what: string) => { mism.push({ t: r1(t), what }); at(t, 'natural', what, 2); };
  for (const c of cues.filter(c => c.type === 'idle')) {
    // a look-around ends early when the boss's message (or a new screen) arrives: the head turns back to it
    const next = cues.find(x => x.t > c.t && (x.type === 'chat.boss' || x.type === 'shot'));
    const a = c.t, b = Math.min(c.t + Number(c.dur ?? c.realWait ?? 0), next?.t ?? Infinity), w = stateSeconds(run, a, b, ['work']);
    if (w > 3) mis(a, `looks around for ${Math.round(w)} s while the agent works`);
  }
  for (const c of cues.filter(c => c.type === 'shot' && WORK_APPS.has(String(c.app)))) if (stateAt(run, c.t) === 'boss' && stateAt(run, c.t - 2) === 'boss') mis(c.t, `work on screen (${c.app}) while the agent waits for the boss`);
  for (const s of said) if ((s.cue.idle === true || ['A4', 'A16'].includes(PHRASES.get(s.line.phrase ?? '')?.category ?? '')) && stateAt(run, s.t) === 'work' && run.actions) mis(s.t, `a waiting line while the agent works: "${caption(s.line).slice(0, 50)}"`);
  if (run.kind === 'live' && run.actions) {
    const waiting = run.stages.filter(s => win(s.t));
    for (let i = 0; i < waiting.length; i++) {
      if (waiting[i]!.stage !== 'waiting') continue;
      const until = waiting.slice(i + 1).find(s => s.stage !== 'waiting')?.t ?? end, w = stateSeconds(run, waiting[i]!.t, until, ['work']);
      if (w > 5) mis(waiting[i]!.t, `the app shows "waiting" for ${Math.round(w)} s while the agent works`);
    }
  }
  const callbacks = judge ? judge.callbacks.length : null;
  const cbNeeded = minutes >= BAR.callbackFromMin;
  const cbRate = callbacks != null && minutes ? callbacks / minutes * BAR.callbackEveryMin : null;

  // ---- SMOOTH / ENGAGING: the timeline sampled every quarter second
  const dt = 0.25;
  const speaking = said.map(s => [s.t, s.t + (s.line.dur || Number(s.cue.dur) || 1)] as [number, number]);
  const laptop = cues.filter(c => LAPTOP.test(c.type)).map(c => c.t);
  // a "thinking…" strip ticks every second until the next screen: the laptop is not standing still (it still counts
  // as one point for the dead stretches, not as continuous action)
  const thinking = cues.filter(c => c.type === 'think').map(c => [c.t, laptop.find(t => t > c.t + 0.01) ?? end] as [number, number]);
  const room = cues.filter(isRoom).map(c => c.t);
  const points = [...laptop, ...room].sort((a, b) => a - b);
  let dead = { work: 0, wait: 0, workAt: start, waitAt: start }, still = { max: 0, at: start, over: 0 };
  let runDead = 0, runKind: 'work' | 'wait' | null = null, runFrom = start, runStill = 0, stillFrom = start, pi = 0, li = 0;
  for (let t = start; t <= end; t += dt) {
    while (pi < points.length && points[pi]! < t - dt) pi++;
    const point = pi < points.length && Math.abs(points[pi]! - t) <= dt;
    const talk = speaking.some(([a, b]) => t >= a && t <= b);
    const st = stateAt(run, t), kind = st === 'work' ? 'work' : 'wait';
    if (!point && !talk && kind === runKind) runDead += dt;
    else { if (runKind) { if (runDead > dead[runKind]) { dead[runKind] = runDead; dead[`${runKind}At`] = runFrom; } } runDead = point || talk ? 0 : dt; runKind = kind; runFrom = t; }
    // the laptop standing still while the agent works
    while (li < laptop.length && laptop[li]! < t - dt) li++;
    const changed = (li < laptop.length && Math.abs(laptop[li]! - t) <= dt) || thinking.some(([a, b]) => t >= a && t < b);
    if (st === 'work' && !changed) { if (!runStill) stillFrom = t; runStill += dt; }
    else { if (runStill > BAR.screenStillS) { still.over++; at(stillFrom, 'smooth', `the screen stands still ${Math.round(runStill)} s while the agent works`, 1); } if (runStill > still.max) { still.max = runStill; still.at = stillFrom; } runStill = 0; }
  }
  if (runKind && runDead > dead[runKind]) { dead[runKind] = runDead; dead[`${runKind}At`] = runFrom; }
  if (runStill > still.max) { still.max = runStill; still.at = stillFrom; }
  if (runStill > BAR.screenStillS) still.over++;
  if (dead.work > BAR.deadWorkS) at(dead.workAt, 'engaging', `${Math.round(dead.work)} s with nothing happening while the agent works`, 2);
  if (dead.wait > BAR.deadWaitS) at(dead.waitAt, 'engaging', `${Math.round(dead.wait)} s with nothing happening while waiting`, 2);
  const late = said.filter(s => s.cue.arrived != null && s.cue.arrived > s.t + 0.5);
  for (const s of late) at(s.t, 'smooth', `a line arrived ${r1(s.cue.arrived! - s.t)} s late and was skipped: "${caption(s.line).slice(0, 50)}"`, 2);
  const breaks = run.notices.filter(n => win(n.t) && /break|narrator-off|budget/.test(n.kind));
  for (const n of breaks) at(n.t, 'smooth', `notice: ${n.text}`, 1);
  const stageFlaps = run.stages.filter((s, i) => i && win(s.t) && s.t - run.stages[i - 1]!.t < 2).length;

  // ---- LOGICAL: the screen against what really happened
  const mismatch = screenVsReality(run, results);
  for (const m of mismatch.severe) at(m.t, 'logical', m.what, 3);
  const internal = results.filter(c => (c.ok === true && (Number((c.counts as { failed?: number } | undefined)?.failed ?? 0) > 0 || /\b[1-9]\d* failed\b|\berror\b/i.test(String(c.head)))) || (c.ok === false && /\bcommitted\b|\bpushed\b|^\d+ passed$/i.test(String(c.head))));
  for (const c of internal) at(c.t, 'logical', `the screen contradicts itself: "${c.head}" shown as ${c.ok ? 'a pass' : 'a failure'}`, 2);
  const crit = critique({ meta: { duration: end }, cues: cues as never, lines: [...run.lines.values()] as never });
  const contradictions = judge ? judge.contradictions.length : null;
  for (const c of judge?.contradictions ?? []) at(secs(c.t), 'logical', `contradiction: ${c.what}`, 3);
  for (const d of judge?.drops ?? []) at(secs(d.t), 'engaging', `attention drops: ${d.why}`, 1);
  for (const s of said) { const v = jl.get(s.id); if (v?.verdict === 'annoying') at(s.t, 'funny', `annoying: "${caption(s.line).slice(0, 50)}" — ${v.why}`, 2); }

  // ---- VOICE: the live lines (what goes to the voice, the share, clip twins, texture)
  const preps = live.map(s => ({ s, p: voicePrep(s.line.text, run.persona, run.voice) }));
  const tagsWritten = preps.reduce((a, x) => a + x.p.tagsWritten.length, 0), tagsSent = preps.reduce((a, x) => a + x.p.tagsSent.length, 0);
  const parts = preps.flatMap(x => x.p.chunks.map(c => c.text.replace(/\[[^\]]*\]/g, ' ').trim()));
  const oneWord = parts.filter(p => words(p).length === 1).length, longParts = parts.filter(p => words(p).length > 20).length;
  const codeish = preps.flatMap(x => x.p.codeish);
  const twins = live.map(s => ({ s, id: clipTwin(caption(s.line)) })).filter(x => x.id);
  for (const x of twins) at(x.s.t, 'voice', `a live line that is a clip's twin (${x.id}): "${caption(x.s.line).slice(0, 50)}"`, 1);
  const prepProblems = judge ? live.filter(s => jl.get(s.id)?.prep === 'problem').length : null;
  for (const s of live) { const v = jl.get(s.id); if (v?.prep === 'problem') at(s.t, 'voice', `voice text: ${v.prepWhy ?? ''} — "${caption(s.line).slice(0, 40)}"`, 1); }
  const tex = live.map(s => texture(s.line.text));
  const share = said.length ? live.length / said.length : null;
  const [lo, hi] = BAR.liveShare[step];

  const J = judge ? {
    model: judge.model, usd: judge.usd,
    scores: Object.fromEntries(QUALITIES.map(q => [q, judge.scores?.[q]?.score ?? null])) as Record<Quality, number | null>,
    reasons: Object.fromEntries(QUALITIES.map(q => [q, judge.scores?.[q]?.reason ?? ''])) as Record<Quality, string>,
    smile: judge.lines.filter(l => l.verdict === 'smile').length, flat: judge.lines.filter(l => l.verdict === 'flat').length, annoying: judge.lines.filter(l => l.verdict === 'annoying').length,
  } : null;
  const js = (q: Quality) => check(J?.scores[q] ?? null, J?.scores[q] == null ? null : J.scores[q]! >= BAR.judgeMin, `≥ ${BAR.judgeMin}`, J?.reasons[q]);

  const checks: RunScore['checks'] = {
    funny: {
      jokeGapWork: check(jokeGap == null ? null : Math.round(jokeGap), jokeGap == null ? null : jokeGap <= BAR.jokeGapWorkS, `≤ ${BAR.jokeGapWorkS} s`, 'longest stretch of work with no line the judge marks as a smile'),
      fillerShare: check(said.length ? r2(filler.length / said.length) : null, said.length ? filler.length / said.length <= BAR.fillerShare : null, `≤ ${BAR.fillerShare}`),
      judge: js('funny'),
    },
    original: {
      repeats: check(repeats, repeats === 0, `0 within ${BAR.repeatGapS / 60} min`, minGap != null ? `shortest gap ${Math.round(minGap)} s` : undefined),
      patternMax: check(patMax[0]?.n ?? 0, (patMax[0]?.n ?? 0) <= BAR.patternPerHour, `≤ ${BAR.patternPerHour} an hour`, patMax.slice(0, 3).map(p => `${p.k} ×${p.n}`).join('; ') || undefined),
      stock: check(stock, stock == null ? null : stock === 0, '0', 'lines the judge has heard a hundred times'),
      judge: js('original'),
    },
    natural: {
      slips: check(slips.length, slips.length === 0, '0', slips.slice(0, 3).map(s => `${mmss(s.t)} ${s.what}`).join('; ') || undefined),
      stateMismatch: check(mism.length, mism.length === 0, '0', mism.slice(0, 3).map(s => `${mmss(s.t)} ${s.what}`).join('; ') || undefined),
      callbacksPer10: check(cbRate == null ? null : r1(cbRate), cbRate == null ? null : cbNeeded ? cbRate >= 1 : null, `≥ 1 per ${BAR.callbackEveryMin} min (runs ≥ ${BAR.callbackFromMin} min)`, callbacks != null ? `${callbacks} found` : undefined),
      judge: js('natural'),
    },
    smooth: {
      screenStill: check(Math.round(still.max), still.max <= BAR.screenStillS, `≤ ${BAR.screenStillS} s`, `${still.over} stretch(es) over; longest from ${mmss(still.at)}`),
      lateLines: check(late.length, late.length === 0, '0', 'lines that arrived after their moment (the page skips them)'),
      narratorBreaks: check(breaks.length, breaks.length === 0, '0'),
      playback: check(run.playback ? run.playback.faults.length : null, run.playback ? run.playback.faults.length === 0 : null, '0', run.playback ? `voice up to ${run.playback.maxVoiceDelay} s after its cue` : 'frames, stalls and audio need a browser run (playback-timing, glance-log)'),
      judge: js('smooth'),
    },
    engaging: {
      deadWork: check(Math.round(dead.work), dead.work <= BAR.deadWorkS, `≤ ${BAR.deadWorkS} s`, `from ${mmss(dead.workAt)}`),
      deadWait: check(Math.round(dead.wait), waitMin ? dead.wait <= BAR.deadWaitS : null, `≤ ${BAR.deadWaitS} s`, waitMin ? `from ${mmss(dead.waitAt)}` : 'no waiting in this run'),
      judge: js('engaging'),
    },
    logical: {
      screenMismatch: check(run.actions ? mismatch.severe.length : null, run.actions ? mismatch.severe.length === 0 : null, '0', run.actions ? `${mismatch.checked} result screens checked against the agent's own output; ${mismatch.counts.length} with other counts; ${mismatch.unmatched} unmatched` : 'no agent session file'),
      selfContradiction: check(internal.length, internal.length === 0, '0', 'a result screen whose own headline says otherwise'),
      fit: check(crit.B, crit.B === 0, '0', crit.notes.B.slice(0, 2).join('; ') || 'lines that presuppose something that did not happen (tools/critic.ts B)'),
      contradictions: check(contradictions, contradictions == null ? null : contradictions === 0, '0'),
      judge: js('logical'),
    },
    voice: {
      liveShare: check(share == null ? null : r2(share), share == null ? null : share >= lo - 1e-9 && share <= hi + 1e-9, `${lo}–${hi} (${step})`, `${live.length} live, ${clips} clips`),
      clipTwins: check(live.length ? twins.length : null, live.length ? twins.length === 0 : null, '0', 'live lines a clip already says'),
      tagsNotVoiced: check(live.length ? tagsWritten - tagsSent : null, live.length ? tagsWritten === tagsSent : null, '0', live.length ? `${tagsWritten} tags written; the live voice model ${preps[0]?.p.model ?? ''} reads ${tagsSent}` : undefined),
      partsOneWord: check(live.length ? oneWord : null, null, undefined, live.length ? `${parts.length} parts; ${longParts} longer than 20 words` : undefined),
      codeWords: check(live.length ? codeish.length : null, live.length ? codeish.length === 0 : null, '0', [...new Set(codeish)].slice(0, 5).join(', ') || undefined),
      texture: check(live.length ? `${tex.filter(x => x.hum).length}/${tex.filter(x => x.trails).length}/${tex.filter(x => x.interrupts).length}` : null, null, undefined, live.length ? 'lines with a hum or non-word / trailing off / a self-interruption' : undefined),
      prepProblems: check(prepProblems, prepProblems == null ? null : prepProblems === 0, '0', 'the judge on the text the voice gets'),
    },
  };
  worst.sort((a, b) => b.weight - a.weight || a.t - b.t);
  return {
    name: run.spec.name, session: run.spec.session ?? '', narrator: run.spec.narrator ?? '', step, kind: run.kind, persona: run.persona, model: run.model, ...(run.spec.note ? { note: run.spec.note } : {}),
    window: { start: r1(start), end: r1(end), minutes: r1(minutes), workMin: r1(workMin), waitMin: r1(waitMin) },
    counts: { lines: said.length, live: live.length, clips, perTenWork: workMin ? r1(byState.work / workMin * 10) : 0, perTenWait: waitMin ? r1((byState.run + byState.boss) / waitMin * 10) : 0, byState },
    checks, judge: J, critic: crit, artefacts: { futureCues: run.futureCues, stageFlaps, linesAfterEnd: run.cues.filter(c => c.type === 'say' && c.t > end).length }, worst,
    lines: said.map(s => {
      const v = jl.get(s.id), lv = isImprov(s.line);
      return { id: s.id, t: r1(s.t), state: stateAt(run, s.t), text: caption(s.line), live: lv, filler: isFiller(s.line), ...(lv ? { twin: clipTwin(caption(s.line)), voiceParts: voicePrep(s.line.text, run.persona, run.voice).chunks.map(c => c.text) } : {}), ...(v ? { verdict: v.verdict, why: v.why } : {}) };
    }),
  };
}

/** Distinctive words of a line: names of files and code, and numbers (what a viewer could check on screen). */
export function distinctive(text: string): string[] {
  const plain = text.replace(/\[[^\]]*\]/g, ' ');
  return [...new Set([...plain.matchAll(/[A-Za-z0-9_]*[a-z][A-Za-z0-9]*\.[a-z]{1,5}\b|\b[a-z]+[A-Z][A-Za-z]+\b|\b[a-z]+_[a-z_]+\b|\b\d{2,}\b/g)].map(m => m[0]))];
}
/** When a word first showed on the laptop (screen headlines and lines, chat, colleagues) in this run, if ever. */
function firstShown(run: Run, token: string): number | null {
  const re = new RegExp(`\\b${token.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`, 'i');
  if (run.recap.some(r => re.test(r))) return -Infinity;
  for (const c of run.cues) {
    if (!LAPTOP.test(c.type)) continue;
    const text = [c.head, c.text, c.ctx, c.to, c.from, ...(Array.isArray(c.lines) ? (c.lines as unknown[][]).map(l => l[0]) : []), ...(Array.isArray(c.files) ? (c.files as Array<{ name?: string; lines?: string[] }>).flatMap(f => [f.name, ...(f.lines ?? [])]) : [])].filter(Boolean).join(' ');
    if (re.test(text)) return c.t;
  }
  return null;
}

/** Result screens against the agent's own output: a failure shown as a pass (or the reverse), other counts. */
export function screenVsReality(run: Run, results: Cue[]) {
  const out = { checked: 0, unmatched: 0, severe: [] as Array<{ t: number; what: string }>, counts: [] as Array<{ t: number; what: string }> };
  if (!run.actions) return out;
  const res = run.actions.filter(a => a.kind === 'result');
  const tools = new Map(run.actions.filter(a => a.kind === 'tool').map(a => [a.id, a]));
  const used = new Set<number>();
  // matched only when sure: a command by its description, a test run by its counts, git by its command
  for (const c of results) {
    const head = String(c.head ?? '').replace(/…$/, '').trim().toLowerCase().slice(0, 20);
    const desc = (a: { id?: string }) => String(tools.get(a.id)?.desc ?? '').toLowerCase();
    const cand = res.map((a, i) => ({ a, i })).filter(x => !used.has(x.i));
    let near: typeof cand;
    if (c.app === 'term') near = cand.filter(x => x.a.t <= c.t + 2 && c.t - x.a.t <= 30 && head.length >= 4 && desc(x.a).startsWith(head));
    else if (c.app === 'tests') near = cand.filter(x => x.a.t <= c.t + 1 && c.t - x.a.t <= 4 && (x.a.counts?.passed != null || x.a.counts?.failed != null || /traceback/i.test(x.a.why ?? '')));
    else near = cand.filter(x => x.a.t <= c.t + 1 && c.t - x.a.t <= 4 && /\bgit\b/.test(desc(x.a)));
    if (!near.length) { out.unmatched++; continue; }
    const sc0 = c.counts as { passed?: number; failed?: number } | undefined;
    const pick = (c.app === 'tests' && near.find(x => x.a.counts?.passed === (sc0?.passed ?? null) && (x.a.counts?.failed ?? 0) === (sc0?.failed ?? 0)))
      || near.reduce((b, x) => (Math.abs(x.a.t - c.t) < Math.abs(b.a.t - c.t) ? x : b));
    used.add(pick.i); out.checked++;
    const a = pick.a, what = `${mmss(c.t)} ${c.app} "${String(c.head).slice(0, 40)}"`;
    if (c.ok === true && a.failed) out.severe.push({ t: c.t, what: `a failure shown as a pass: ${what} (really: ${a.why})` });
    else if (c.ok === false && !a.failed && !a.isError) out.severe.push({ t: c.t, what: `a pass shown as a failure: ${what}` });
    const sc = c.counts as { passed?: number; failed?: number } | undefined;
    if (sc && a.counts) {
      const bad = (shown: number | undefined, real: number | null) => real != null && shown != null && shown !== real;
      if (bad(sc.passed, a.counts.passed) || bad(sc.failed, a.counts.failed)) out.counts.push({ t: c.t, what: `${what}: shows ${sc.passed ?? 0} passed / ${sc.failed ?? 0} failed, the output says ${a.counts.passed ?? '?'} / ${a.counts.failed ?? '?'}` });
    }
  }
  return out;
}

// ---------------------------------------------------------------- the readable report
const mark = (c: Check | undefined): string => (!c || c.value == null ? '–' : `${c.value}${c.pass === false ? ' ✗' : ''}`);
const order = (a: RunScore, b: RunScore) => STEPS.indexOf(a.step) - STEPS.indexOf(b.step) || a.session.localeCompare(b.session) || a.narrator.localeCompare(b.narrator) || a.name.localeCompare(b.name);

export function renderMarkdown(scores: RunScore[], title = 'Scorecard'): string {
  const rows = [...scores].sort(order);
  const L: string[] = [`# ${title}`, '', `Thresholds (tools/scorecard.ts BAR): smile every ${BAR.jokeGapWorkS} s of work · filler ≤ ${BAR.fillerShare} · no repeat within ${BAR.repeatGapS / 60} min · pattern ≤ ${BAR.patternPerHour}/h · 0 slips · 0 state mismatches · callback per ${BAR.callbackEveryMin} min · screen still ≤ ${BAR.screenStillS} s · dead ≤ ${BAR.deadWorkS} s work / ${BAR.deadWaitS} s waiting · 0 screen mismatches · judge ≥ ${BAR.judgeMin}. ✗ = misses its threshold, – = not measured, ⚠ = setup artefact (cues timed far ahead of their arrival: see the run's notes).`, ''];
  L.push('| run | step | min (work/wait) | lines (live) | /10 min work · wait | live share | filler | joke gap s | repeats | pattern max | slips | state | callbacks /10 | dead work · wait s | screen still s | late | screen ≠ real | fit | twins | tags lost | judge F O N S E L | smile/flat/annoy |');
  L.push('|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|');
  for (const r of rows) {
    const c = r.checks, j = r.judge;
    L.push(`| ${r.name}${r.artefacts.futureCues > 20 ? ' ⚠' : ''} | ${r.step} | ${r.window.minutes} (${r.window.workMin}/${r.window.waitMin}) | ${r.counts.lines} (${r.counts.live}) | ${r.counts.perTenWork} · ${r.counts.perTenWait} | ${mark(c.voice.liveShare)} | ${mark(c.funny.fillerShare)} | ${mark(c.funny.jokeGapWork)} | ${mark(c.original.repeats)} | ${mark(c.original.patternMax)} | ${mark(c.natural.slips)} | ${mark(c.natural.stateMismatch)} | ${mark(c.natural.callbacksPer10)} | ${mark(c.engaging.deadWork)} · ${mark(c.engaging.deadWait)} | ${mark(c.smooth.screenStill)} | ${mark(c.smooth.lateLines)} | ${mark(c.logical.screenMismatch)} | ${mark(c.logical.fit)} | ${mark(c.voice.clipTwins)} | ${mark(c.voice.tagsNotVoiced)} | ${j ? QUALITIES.map(q => j.scores[q] ?? '–').join(' ') : '–'} | ${j ? `${j.smile}/${j.flat}/${j.annoying}` : '–'} |`);
  }
  L.push('', ...naturalLadder(rows), '', '## Worst moments', '');
  for (const r of rows) {
    if (!r.worst.length) continue;
    L.push(`**${r.name}** (${r.step}, ${r.persona}${r.note ? `; ${r.note}` : ''})`);
    for (const w of r.worst.slice(0, 6)) L.push(`- ${mmss(w.t)} [${w.quality}] ${w.what}`);
    L.push('');
  }
  L.push('## Per run: the judge\'s reasons and the measured notes', '');
  for (const r of rows) {
    L.push(`### ${r.name} — ${r.step}, ${r.persona}, ${r.model}; window ${mmss(r.window.start)}–${mmss(r.window.end)}`);
    if (r.artefacts.futureCues) L.push(`- setup artefact: ${r.artefacts.futureCues} cue(s) arrived over 30 s before their time (session rows with future timestamps)`);
    if (r.artefacts.linesAfterEnd) L.push(`- ${r.artefacts.linesAfterEnd} line(s) were scheduled after the measured window (never heard in it)`);
    for (const q of [...QUALITIES, 'voice'] as const) {
      const notes = Object.entries(r.checks[q]).filter(([, c]) => c.note && (c.pass === false || c.value != null)).map(([k, c]) => `${k} ${c.value ?? '–'}${c.pass === false ? ' ✗' : ''}: ${c.note}`);
      if (notes.length) L.push(`- **${q}**: ${notes.join(' · ')}`);
    }
    L.push('');
  }
  return L.join('\n') + '\n';
}

/** Improv should be the most natural step: per session, flag it when another step's run scores higher. */
export function naturalLadder(rows: RunScore[]): string[] {
  const bySession = new Map<string, RunScore[]>();
  for (const r of rows) { const k = (r.session.match(/^[A-Z]/)?.[0]) ?? r.session; bySession.set(k, [...(bySession.get(k) ?? []), r]); }
  const out = ['## Natural by speech step (improv should score highest)', ''];
  for (const [k, rs] of bySession) {
    const best = (step: SpeechSource) => Math.max(-1, ...rs.filter(r => r.step === step).map(r => r.judge?.scores.natural ?? -1));
    const parts = STEPS.map(s => ({ s, n: best(s) })).filter(x => x.n >= 0);
    if (!parts.length) continue;
    const imp = best('improv'), others = Math.max(-1, ...parts.filter(p => p.s !== 'improv').map(p => p.n));
    out.push(`- ${k}: ${parts.map(p => `${p.s} ${p.n}`).join(' · ')}${imp >= 0 && others > imp ? '  ⚑ improv is not the most natural' : ''}`);
  }
  return out;
}

// ---------------------------------------------------------------- before / after
export function compare(before: RunScore[], after: RunScore[], title = 'Before → after'): string {
  const keys: Array<[string, (r: RunScore) => Check | number | null, 'down' | 'up']> = [
    ['slips', r => r.checks.natural.slips!, 'down'], ['state', r => r.checks.natural.stateMismatch!, 'down'], ['screen≠real', r => r.checks.logical.screenMismatch!, 'down'],
    ['repeats', r => r.checks.original.repeats!, 'down'], ['pattern', r => r.checks.original.patternMax!, 'down'], ['filler', r => r.checks.funny.fillerShare!, 'down'],
    ['joke gap', r => r.checks.funny.jokeGapWork!, 'down'], ['dead work', r => r.checks.engaging.deadWork!, 'down'], ['dead wait', r => r.checks.engaging.deadWait!, 'down'],
    ['still', r => r.checks.smooth.screenStill!, 'down'], ['twins', r => r.checks.voice.clipTwins!, 'down'], ['tags lost', r => r.checks.voice.tagsNotVoiced!, 'down'],
    ...QUALITIES.map(q => [`judge ${q}`, (r: RunScore) => r.judge?.scores[q] ?? null, 'up'] as [string, (r: RunScore) => number | null, 'up']),
  ];
  const val = (x: Check | number | null) => (x == null ? null : typeof x === 'number' ? x : typeof x.value === 'number' ? x.value : null);
  const L = [`# ${title}`, '', `| run | ${keys.map(k => k[0]).join(' | ')} |`, `|---|${keys.map(() => '---').join('|')}|`];
  const A = new Map(before.map(r => [r.name, r]));
  for (const b of [...after].sort(order)) {
    const a = A.get(b.name);
    L.push(`| ${b.name} | ${keys.map(([, f, dir]) => {
      const x = a ? val(f(a)) : null, y = val(f(b));
      if (y == null) return '–';
      if (x == null || x === y) return String(y);
      const better = dir === 'down' ? y < x : y > x;
      return `${x}→${y} ${better ? '▲' : '▼'}`;
    }).join(' | ')} |`);
  }
  const passes = (rs: RunScore[]) => rs.reduce((n, r) => n + Object.values(r.checks).flatMap(g => Object.values(g)).filter(c => c.pass === true).length, 0);
  const fails = (rs: RunScore[]) => rs.reduce((n, r) => n + Object.values(r.checks).flatMap(g => Object.values(g)).filter(c => c.pass === false).length, 0);
  L.push('', `Checks passed ${passes(before)} → ${passes(after)}; missed ${fails(before)} → ${fails(after)} (▲ better, ▼ worse).`);
  return L.join('\n') + '\n';
}

// ---------------------------------------------------------------- the command line
function arg(name: string): string | undefined { const i = process.argv.indexOf(name); return i > 0 ? process.argv[i + 1] : undefined; }
if (import.meta.url === `file://${process.argv[1]}`) {
  const cmp = process.argv.indexOf('--compare');
  if (cmp > 0) {
    const [b, a] = [process.argv[cmp + 1]!, process.argv[cmp + 2]!];
    const md = compare((JSON.parse(readFileSync(b, 'utf8')) as { runs: RunScore[] }).runs, (JSON.parse(readFileSync(a, 'utf8')) as { runs: RunScore[] }).runs, `Before → after: ${b.split('/').pop()} → ${a.split('/').pop()}`);
    const out = arg('--out'); if (out) writeFileSync(out, md); process.stdout.write(md);
  } else {
    const specs = JSON.parse(readFileSync(arg('--runs')!, 'utf8')) as RunSpec[];
    const flags = new Set(['--runs', '--judge', '--out', '--material', '--title']);
    const names = process.argv.slice(2).filter((a, i, all) => !a.startsWith('--') && !flags.has(all[i - 1] ?? ''));
    const pick = names.length ? specs.filter(s => names.includes(s.name) || names.includes(s.session ?? '')) : specs;
    const jdir = arg('--judge'), out = arg('--out'), material = arg('--material');
    const scores: RunScore[] = [];
    for (const spec of pick) {
      const run = loadRun(spec);
      if (material) { mkdirSync(material, { recursive: true }); writeFileSync(join(material, `${spec.name.replace(/[^A-Za-z0-9_-]+/g, '_')}.timeline.txt`), runText(run, { title: `${spec.session || spec.name}${spec.narrator && spec.narrator !== 'demo' ? `, narrator ${spec.narrator}` : ''} — what the viewer saw (screen changes, boss chat) and what the dev said, by episode time`, label: spec.narrator && spec.narrator !== 'demo' ? spec.narrator : undefined })); }
      const jf = jdir ? judgeFile(jdir, spec.name) : null;
      scores.push(scoreRun(run, jf && existsSync(jf) ? (JSON.parse(readFileSync(jf, 'utf8')) as JudgeResult) : null));
    }
    const title = arg('--title') ?? 'Scorecard';
    const md = renderMarkdown(scores, title);
    if (out) { mkdirSync(dirname(out), { recursive: true }); writeFileSync(`${out}.json`, JSON.stringify({ title, bar: BAR, runs: scores }, null, 1)); writeFileSync(`${out}.md`, md); }
    process.stdout.write(md);
  }
}
