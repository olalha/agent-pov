// The scorecard's input: one run (a live watch, a saved replay or a demo timeline) as the viewer met it, plus,
// for a live watch, what the agent really did (its own session file) and the agent's state over time.
//   - a live watch is read from the viewer's event log (every SSE message with its arrival time): cues as they
//     played (episode time), the lines, the stages, notices; the measured window starts when narration became
//     possible (consent) and ends when the viewer left, or a while after the agent's last action when the session
//     simply stopped (a replayed session has no future)
//   - a timeline (a demo file or a saved replay) is read as it plays, from 0 to its duration
//   - the agent's own actions come from its Claude Code session file (rows with a timestamp; the subagents' files
//     beside it); other harnesses are not read here (their runs score without the ground-truth checks)
// Measures, never edits. Nothing here calls a model.
import { readFileSync, existsSync, readdirSync } from 'node:fs';
import { join, dirname, basename } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { PhraseLibrary } from '../src/types/phrases.ts';
import type { SpeechSource } from '../src/types/settings.ts';

export type Cue = { t: number; type: string; arrived?: number; [k: string]: unknown };
export type Line = { id: string; text: string; speak?: string; dur: number; phrase?: string; strength?: number; audio?: string | null; voice?: string; [k: string]: unknown };
/** The agent's state: working, waiting on a long-running tool (a command, a colleague), or waiting for the boss. */
export type State = 'work' | 'run' | 'boss';

export interface RunSpec {
  /** A short name, e.g. "A:Z" (session A, narrator Z). */
  name: string;
  /** The session's name, the narrator's blind label, the speech step (the `speech` setting) it ran with. */
  session?: string; narrator?: string; mode?: SpeechSource;
  /** The viewer's event log (a live watch). */
  events?: string;
  /** A timeline file (a demo or a saved replay); for a live watch only its meta is used. */
  timeline?: string;
  /** The agent's session file (Claude Code JSONL) as it was fed. */
  agent?: string;
  /** A playback-timing measurement of this timeline (the demo): voice and caption faults. */
  playback?: string;
  /** Which personality of a playback file (it holds both). */
  persona?: string;
  /** Free text shown in the report (setup notes). */
  note?: string;
}

export interface AgentAction {
  t: number;
  kind: 'prompt' | 'tool' | 'result' | 'text' | 'end';
  /** Which file: the main agent or a colleague (a subagent). */
  who: 'main' | 'colleague';
  name?: string; desc?: string; id?: string;
  isError?: boolean; failed?: boolean; why?: string;
  text?: string;
  counts?: { passed: number | null; failed: number | null };
}

export interface Run {
  spec: RunSpec;
  kind: 'live' | 'timeline';
  persona: string; model: string; voice: string;
  /** The measured window, episode seconds. */
  start: number; end: number;
  cues: Cue[];
  lines: Map<string, Line>;
  recap: string[];
  notices: Array<{ t: number; text: string; kind: string }>;
  stages: Array<{ t: number; stage: string }>;
  /** Cues that arrived more than FUTURE_S before their time: impossible in a real session (a replay artefact). */
  futureCues: number;
  actions: AgentAction[] | null;
  /** The agent's state by time (from its actions; from the cues when there are none). */
  states: Array<{ from: number; to: number; state: State }>;
  playback: { faults: Array<{ t: number; what: string }>; maxVoiceDelay: number | null } | null;
}

/** A cue scheduled this far ahead of its arrival can only come from a session file with future timestamps. */
export const FUTURE_S = 30;
/** After the agent's last action the run ends this much later at most (a fed session stops; a real one goes on). */
export const TAIL_S = 60;
/** A tool call open this long is a wait (the dev may look around), not work. */
export const RUN_MIN_S = 10;

const ROOT = fileURLToPath(new URL('..', import.meta.url));
export const LIB = JSON.parse(readFileSync(join(ROOT, 'src/config/phrases.json'), 'utf8')) as PhraseLibrary;
export const PHRASES = new Map(LIB.phrases.map(p => [p.id, p]));

const num = (x: unknown, d = 0): number => (typeof x === 'number' && Number.isFinite(x) ? x : d);
const str = (x: unknown): string => (typeof x === 'string' ? x : x == null ? '' : String(x));

// ---------------------------------------------------------------- a live watch from its event log
interface LogRow { s: number; e: string; d: Record<string, unknown> }

export function readEventLog(file: string): LogRow[] {
  return readFileSync(file, 'utf8').split('\n').filter(Boolean).map(l => { try { return JSON.parse(l) as LogRow; } catch { return null; } }).filter((r): r is LogRow => !!r);
}

/** Cues as the page plays them: each once (a reconnect sends them again), with the episode time it arrived. */
export function liveFromLog(rows: LogRow[]) {
  const hello = rows.find(r => r.e === 'hello');
  if (!hello) throw new Error('no hello in the event log');
  const at = num(hello.d.at), s0 = hello.s;
  const ep = (s: number) => +(at + s - s0).toFixed(2);
  const seen = new Set<string>(), cues: Cue[] = [], lines = new Map<string, Line>();
  const recap: string[] = [], notices: Run['notices'] = [], stages: Run['stages'] = [];
  let consent: number | null = hello.d.consent === true ? at : null, left: number | null = null;
  for (const r of rows) {
    if (r.s < s0 && r.e !== 'hello') continue;
    if (r.e === 'cues') {
      for (const l of (r.d.lines as Line[] | undefined) ?? []) lines.set(l.id, { ...lines.get(l.id), ...l });
      for (const c of (r.d.cues as Cue[] | undefined) ?? []) {
        const k = JSON.stringify(c);
        if (seen.has(k)) continue;
        seen.add(k); cues.push({ ...c, arrived: ep(r.s) });
      }
    } else if (r.e === 'consent' && r.d.consent === true && consent == null) consent = ep(r.s);
    else if (r.e === 'stage') stages.push({ t: ep(r.s), stage: str(r.d.stage) });
    else if (r.e === 'status') notices.push({ t: ep(r.s), text: str(r.d.text), kind: str(r.d.kind) });
    else if (r.e === 'recap') recap.splice(0, recap.length, ...(((r.d.lines as string[] | undefined) ?? [str(r.d.text)]).map(str)));
    else if (r.e === 'left') left = ep(r.s);
  }
  cues.sort((a, b) => a.t - b.t);
  const narr = (hello.d.narrator ?? {}) as Record<string, unknown>;
  return {
    hello: hello.d, serverTime: num(hello.d.serverTime), at, cues, lines, recap, notices, stages, consent, left,
    persona: str(hello.d.persona), voice: str(hello.d.voiceKey || hello.d.voice), model: str(narr.model),
    session: (hello.d.session ?? {}) as Record<string, unknown>,
  };
}

// ---------------------------------------------------------------- the agent's own session file (Claude Code)
/** A test run's counts as the output says them (the sum over the output's summary lines). */
export function outputCounts(text: string): { passed: number | null; failed: number | null } {
  let p: number | null = null, f: number | null = null;
  const add = (cur: number | null, n: number) => (cur ?? 0) + n;
  for (const m of text.matchAll(/(\d+) (passed|passing)\b/gi)) p = add(p, Number(m[1]));
  for (const m of text.matchAll(/(\d+) (failed|failing)\b/gi)) f = add(f, Number(m[1]));
  for (const m of text.matchAll(/^# (pass|fail) (\d+)$/gm)) { if (m[1] === 'pass') p = add(p, Number(m[2])); else f = add(f, Number(m[2])); }
  return { passed: p, failed: f };
}

/** Did a tool's output fail, whatever its exit status? (a traceback, failed tests, a panic, a refused command) */
export function failureIn(text: string, isError: boolean): string | null {
  if (isError) return 'the tool reported an error';
  if (/Traceback \(most recent call last\)/.test(text)) return 'a traceback';
  const m = text.match(/\b([1-9]\d*) (failed|failing)\b/i);
  if (m) return `${m[1]} ${m[2]}`;
  if (/^FAILED\b|test result: FAILED|\bpanicked at\b|npm ERR!|^Error: /m.test(text)) return 'an error in the output';
  if (/^Exit code [1-9]/m.test(text)) return 'a non-zero exit code';
  return null;
}

const flat = (c: unknown): string => typeof c === 'string' ? c : Array.isArray(c) ? c.map(b => (b && typeof b === 'object' ? str((b as { text?: unknown }).text ?? (b as { content?: unknown }).content ?? '') : str(b))).join('\n') : '';

/**
 * The agent's actions by episode time from a Claude Code session file (and its subagents' files beside it).
 * t0: the server's clock (ms) at episode time `at`. Rows before `from` (episode seconds) are skipped unread.
 */
export function readClaudeSession(file: string, t0ms: number, at = 0, from = -3600): AgentAction[] {
  const files: Array<[string, AgentAction['who']]> = [[file, 'main']];
  const sub = join(dirname(file), basename(file, '.jsonl'), 'subagents');
  if (existsSync(sub)) for (const n of readdirSync(sub).filter(n => n.endsWith('.jsonl')).sort()) files.push([join(sub, n), 'colleague']);
  const out: AgentAction[] = [];
  for (const [f, who] of files) {
    for (const line of readFileSync(f, 'utf8').split('\n')) {
      // a cheap look first (a session file can be large): skip rows whose times are all before the window
      const ep = (iso: string) => +(at + (Date.parse(iso) - t0ms) / 1000).toFixed(2);
      if (![...line.matchAll(/"timestamp":\s*"([^"]+)"/g)].some(m => ep(m[1]!) >= from)) continue;
      let r: Record<string, any>; try { r = JSON.parse(line); } catch { continue; }
      const t = ep(str(r.timestamp));
      if (!Number.isFinite(t) || t < from) continue;
      if (r.type === 'system' && r.subtype === 'turn_duration' && who === 'main') { out.push({ t, kind: 'end', who }); continue; }
      const msg = r.message ?? {}, c = msg.content;
      if (r.type === 'user') {
        // a message from the person, or from another agent (a peer's message is meta, with a prompt id)
        if (typeof c === 'string') { if ((!r.isMeta || r.promptId) && who === 'main') out.push({ t, kind: 'prompt', who, text: c.slice(0, 400) }); continue; }
        if (!Array.isArray(c)) continue;
        let prompt = '';
        for (const b of c) {
          if (b?.type === 'tool_result') {
            const text = flat(b.content).slice(0, 20000), isError = b.is_error === true, why = failureIn(text, isError);
            out.push({ t, kind: 'result', who, id: str(b.tool_use_id), isError, failed: !!why, ...(why ? { why } : {}), text: text.slice(0, 600), counts: outputCounts(text) });
          } else if (b?.type === 'text') prompt += str(b.text);
        }
        if (prompt && !r.isMeta && who === 'main' && !c.some((b: { type?: string }) => b?.type === 'tool_result')) out.push({ t, kind: 'prompt', who, text: prompt.slice(0, 400) });
      } else if (r.type === 'assistant' && Array.isArray(c)) {
        for (const b of c) {
          if (b?.type === 'text' && str(b.text).trim()) out.push({ t, kind: 'text', who, text: str(b.text).slice(0, 400) });
          else if (b?.type === 'tool_use') {
            const i = (b.input ?? {}) as Record<string, unknown>;
            out.push({ t, kind: 'tool', who, id: str(b.id), name: str(b.name), desc: str(i.description || i.command || i.file_path || i.pattern || i.url || i.prompt || '').slice(0, 200) });
          }
        }
        if (msg.stop_reason === 'end_turn' && who === 'main') out.push({ t, kind: 'end', who });
      }
    }
  }
  return out.sort((a, b) => a.t - b.t);
}

/** The agent's state over [from, to] from its actions: the boss's turn after an end, a wait while a tool runs long. */
export function statesFromActions(acts: AgentAction[], from: number, to: number): Run['states'] {
  const main = acts.filter(a => a.who === 'main');
  // waiting for the boss: from a turn's end to the next prompt
  const boss: Array<[number, number]> = [];
  let open: number | null = null;
  for (const a of main) {
    if (a.kind === 'end' && open == null) open = a.t;
    else if ((a.kind === 'prompt' || a.kind === 'tool') && open != null) { boss.push([open, a.t]); open = null; }
  }
  if (open != null) boss.push([open, Infinity]);
  // a tool call that ran long (a command, a colleague at work): a wait. A tool runs once the agent's whole message
  // is written (calls in one message run together), so its run starts at the agent's last row before the result
  const runs: Array<[number, number]> = [];
  const said = main.filter(a => a.kind === 'tool' || a.kind === 'text');
  for (const a of main.filter(a => a.kind === 'result')) {
    const began = said.filter(x => x.t <= a.t).at(-1)?.t;
    if (began != null && a.t - began >= RUN_MIN_S) runs.push([began, a.t]);
  }
  // a tool still open at the end (its result never came): running from the agent's last row
  const answered = new Set(main.filter(a => a.kind === 'result').map(a => a.id));
  const pending = main.filter(a => a.kind === 'tool' && !answered.has(a.id)).at(-1);
  if (pending) { const last = Math.max(...main.map(a => a.t)); if (last === pending.t) runs.push([pending.t, Infinity]); }
  return piecewise(from, to, (t) => (boss.some(([a, b]) => t >= a && t < b) ? 'boss' : runs.some(([a, b]) => t >= a && t < b) ? 'run' : 'work'), [...boss.flat(), ...runs.flat()]);
}

/** The agent's state from the cues alone (a demo): the boss's turn from a reply to the next boss message; a
 *  "running…" screen up to its result. */
export function statesFromCues(cues: Cue[], from: number, to: number): Run['states'] {
  const boss: Array<[number, number]> = [], runs: Array<[number, number]> = [];
  let open: number | null = null;
  for (const c of cues) {
    if ((c.type === 'chat.reply' || c.type === 'chat.question') && open == null) open = c.t;
    if ((c.type === 'chat.boss' || c.type === 'chat.answer') && open != null) { boss.push([open, c.t]); open = null; }
  }
  if (open != null) boss.push([open, Infinity]);
  const shots = cues.filter(c => c.type === 'shot' && (c.app === 'tests' || c.app === 'term'));
  shots.forEach((c, i) => {
    if (c.ok != null) return;
    const done = shots.slice(i + 1).find(x => typeof x.ok === 'boolean');
    if (done && done.t - c.t >= RUN_MIN_S) runs.push([c.t, done.t]);
  });
  // a wait the timeline plays (an idle cue) outside the boss's turn: the agent is busy elsewhere
  for (const c of cues.filter(c => c.type === 'idle')) if (!boss.some(([a, b]) => c.t >= a && c.t < b)) runs.push([c.t, c.t + num(c.dur, num(c.realWait))]);
  return piecewise(from, to, (t) => (boss.some(([a, b]) => t >= a && t < b) ? 'boss' : runs.some(([a, b]) => t >= a && t < b) ? 'run' : 'work'), [...boss.flat(), ...runs.flat()]);
}

function piecewise(from: number, to: number, at: (t: number) => State, edges: number[]): Run['states'] {
  const cuts = [...new Set([from, to, ...edges.filter(e => Number.isFinite(e) && e > from && e < to)])].sort((a, b) => a - b);
  const out: Run['states'] = [];
  for (let i = 0; i < cuts.length - 1; i++) {
    const s = at((cuts[i]! + cuts[i + 1]!) / 2);
    const last = out.at(-1);
    if (last && last.state === s) last.to = cuts[i + 1]!; else out.push({ from: cuts[i]!, to: cuts[i + 1]!, state: s });
  }
  return out;
}

export function stateAt(run: Pick<Run, 'states'>, t: number): State {
  return run.states.find(s => t >= s.from && t < s.to)?.state ?? run.states.at(-1)?.state ?? 'work';
}

// ---------------------------------------------------------------- a run
export function loadRun(spec: RunSpec): Run {
  const meta = spec.timeline ? (JSON.parse(readFileSync(spec.timeline, 'utf8')) as { meta: Record<string, unknown>; lines: Line[]; cues: Cue[] }) : null;
  const playback = spec.playback ? readPlayback(spec.playback, spec.persona ?? str(meta?.meta.persona)) : null;
  if (spec.events) {
    const L = liveFromLog(readEventLog(spec.events));
    const start = L.consent ?? L.at;
    let actions: AgentAction[] | null = null;
    if (spec.agent && existsSync(spec.agent)) actions = readClaudeSession(spec.agent, L.serverTime, L.at, start - 3600);
    const lastAct = actions?.length ? Math.max(...actions.map(a => a.t)) : null;
    const lastCue = L.cues.length ? L.cues.at(-1)!.t : start;
    let end = L.left ?? lastCue;
    if (lastAct != null) end = Math.min(end, Math.max(start + 1, lastAct + TAIL_S));
    const futureCues = L.cues.filter(c => c.arrived != null && c.t - c.arrived > FUTURE_S && c.t >= start && c.t <= end).length;
    const states = actions ? statesFromActions(actions, start, end) : statesFromCues(L.cues, start, end);
    return { spec, kind: 'live', persona: L.persona, model: L.model || str(meta?.meta.model), voice: L.voice || str(meta?.meta.voice), start, end, cues: L.cues, lines: L.lines, recap: L.recap, notices: L.notices, stages: L.stages, futureCues, actions, states, playback };
  }
  if (!meta) throw new Error(`${spec.name}: needs an event log or a timeline`);
  const cues = [...meta.cues].sort((a, b) => a.t - b.t);
  const end = num(meta.meta.duration, cues.at(-1)?.t ?? 0);
  return {
    spec, kind: 'timeline', persona: str(meta.meta.persona), model: str(meta.meta.model), voice: str(meta.meta.voice), start: 0, end, cues,
    lines: new Map(meta.lines.map(l => [l.id, l])), recap: [], notices: [], stages: [], futureCues: 0, actions: null, states: statesFromCues(cues, 0, end), playback,
  };
}

/** A playback-timing file (both personalities of the demo): each line's voice delay and faults. */
function readPlayback(file: string, persona: string): Run['playback'] {
  try {
    const all = JSON.parse(readFileSync(file, 'utf8')) as Record<string, { lines?: Array<{ cue: number; voice: number | null; faults?: string[]; text?: string }> }>;
    const p = all[persona];
    if (!p?.lines) return null;
    const faults = p.lines.flatMap(l => (l.faults ?? []).map(f => ({ t: l.cue, what: `${f}: "${str(l.text).slice(0, 40)}"` })));
    const delays = p.lines.filter(l => typeof l.voice === 'number').map(l => (l.voice as number) - l.cue);
    return { faults, maxVoiceDelay: delays.length ? +Math.max(...delays).toFixed(2) : null };
  } catch { return null; }
}

export const mmss = (t: number): string => { const s = Math.max(0, Math.round(t)); return `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`; };
