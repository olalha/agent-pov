// The director: normalised events → chunks → one stateless LLM call per chunk (cached prefix +
// rolling state) → beats. Replay directs a whole session at once (direct()); live mode directs one
// chunk at a time (src/server/follower.ts) with the same prompt, state and validation.
import { rememberShapes } from './shapes.ts';
import type { Event } from '../types/events.ts';
import type { Beat, DirectorState, Patch, Say, ScreenTool, Script } from '../types/director.ts';
import type { Narrator, LlmUsage } from '../types/providers.ts';
import type { BossPronoun } from '../types/persona.ts';
import { chunk, describeChunk } from './chunk.ts';
import { prefix, tail, IDLE_TASK, DEFAULT_PERSONA, personaMeta, type LineMode } from './prompt.ts';
import { episodeLines, REPLAY_SECONDS } from './compile.ts';
import { situation, momentsLog } from './situation.ts';

/** A model reply → its JSON object (fences and chatter around it are ignored). Throws when there is none. */
export function parseJSON(text: string): Record<string, unknown> {
  const s = String(text).trim().replace(/^```(?:json)?\s*/i, '').replace(/```\s*$/, '');
  const a = s.indexOf('{'), b = s.lastIndexOf('}');
  if (a < 0 || b < 0) throw new Error('no JSON object');
  const v = JSON.parse(s.slice(a, b + 1));
  if (!v || typeof v !== 'object' || Array.isArray(v)) throw new Error('not a JSON object');
  return v;
}

const obj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
const num = (v: unknown): number | undefined => (typeof v === 'number' && Number.isFinite(v) ? v : typeof v === 'string' && v.trim() && Number.isFinite(Number(v)) ? Number(v) : undefined);

function screenTool(v: unknown): ScreenTool | null {
  if (!obj(v) || typeof v.tool !== 'string' || !v.tool) return null;
  const t: ScreenTool = { tool: v.tool };
  const ev = num(v.ev); if (ev != null) t.ev = ev;
  if (Array.isArray(v.evs)) t.evs = v.evs.map(num).filter((x): x is number => x != null);
  if (Array.isArray(v.items)) t.items = v.items.map(String);
  for (const k of ['title', 'text', 'kind', 'app'] as const) if (typeof v[k] === 'string') t[k] = v[k] as string;
  if (v.who === 'me' || v.who === 'boss') t.who = v.who;
  if (v.quiet === true) t.quiet = true;
  return t;
}

/**
 * The director's beats, validated on arrival: a beat that isn't an object is dropped, bad fields are
 * dropped or coerced, never thrown. Only the shapes the compiler reads survive.
 */
export function validateBeats(raw: unknown): Beat[] {
  if (!Array.isArray(raw)) return [];
  const out: Beat[] = [];
  for (const b of raw) {
    if (!obj(b)) continue;
    const beat: Beat = { at: Math.max(0, num(b.at) ?? 0) };
    if (Array.isArray(b.screen)) { const s = b.screen.map(screenTool).filter((x): x is ScreenTool => !!x); if (s.length) beat.screen = s; }
    if (obj(b.say) && typeof b.say.phrase === 'string' && /^[a-z0-9-]{1,40}$/.test(b.say.phrase)) {
      const p = num(b.say.p);
      beat.say = { text: '', phrase: b.say.phrase, ...(p === 1 || p === 2 || p === 3 ? { p: p as Say['p'] } : {}) };
    } else if (obj(b.say) && typeof b.say.thought === 'string' && b.say.thought.trim()) {
      // a written thought (Repertoire): a caption the dev doesn't say aloud
      beat.say = { text: b.say.thought.trim().slice(0, 90), thought: true, p: 1 };
    } else if (obj(b.say) && typeof b.say.text === 'string' && b.say.text.trim()) {
      const p = num(b.say.p);
      const alt = typeof b.say.alt === 'string' && /^[a-z0-9-]{1,40}$/.test(b.say.alt) ? b.say.alt : null;
      beat.say = { text: b.say.text, ...(p === 1 || p === 2 || p === 3 ? { p: p as Say['p'] } : {}), ...(alt ? { alt } : {}), ...(b.say.room === true ? { room: true } : {}) };
    }
    if (beat.say?.text && obj(b.setup)) beat.setup = b.setup as Record<string, unknown>;
    if (typeof b.camera === 'string' && b.camera) beat.camera = b.camera;
    if (b.snap === true) beat.snap = true;
    if (typeof b.sfx === 'string' && b.sfx) beat.sfx = b.sfx;
    if (typeof b.event === 'string' && /^[a-z_]{1,24}$/.test(b.event)) beat.event = b.event;
    const on = num(b.on); if (on != null && on >= 0) beat.on = Math.round(on);
    if (b.when === 'start' || b.when === 'end') beat.when = b.when;
    const pause = num(b.pause); if (pause != null) beat.pause = Math.max(0, Math.min(4, pause));
    if (obj(b.room)) {
      const room: Record<string, number | boolean> = {};
      for (const [k, v] of Object.entries(b.room)) if (typeof v === 'number' || typeof v === 'boolean') room[k] = v;
      if (Object.keys(room).length) beat.room = room;
    }
    out.push(beat);
  }
  return out;
}

export function newState(init: Partial<DirectorState> = {}): DirectorState {
  return { summary: '', ask: '', stress: 0.25, fatigue: 0.6, gags: [], lines: [], ...init };
}

/** A line that really played, into the narrator's memory (its last lines, when it last spoke). */
export function rememberLine(state: DirectorState, text: string, t: number): void {
  const clean = String(text).replace(/\s+/g, ' ').trim(); if (!clean) return;
  state.recent = [...(state.recent ?? []), { t, text: clean }].slice(-12);
  state.lastLineAt = t;
  rememberShapes(state, clean, t);
}

/**
 * The model's patch and the lines it said, into the rolling state. `lines: false` when the caller records the lines
 * that really played itself (live: the timeline may drop or move a line).
 */
export function applyPatch(state: DirectorState, p: unknown, beats: Beat[], now?: number, { lines = true }: { lines?: boolean } = {}): void {
  if (obj(p)) {
    const q = p as Patch;
    if (typeof q.thread === 'string' && q.thread.trim()) state.thread = q.thread.trim().slice(0, 160);
    if (Array.isArray(q.bits)) state.bits = q.bits.map(String).map(b => b.slice(0, 80)).slice(-4);
    if (q.summary) state.summary = String(q.summary).slice(0, 600);
    if (q.ask) state.ask = String(q.ask).slice(0, 120);
    if (typeof q.stress === 'number') state.stress = Math.max(0, Math.min(1, q.stress));
    if (typeof q.fatigue === 'number') state.fatigue = Math.max(0, Math.min(1, q.fatigue));
    if (Array.isArray(q.gags)) state.gags = [...new Set([...state.gags, ...q.gags.map(String)])].slice(-5);
  }
  for (const b of beats || []) {
    if (b.say?.text) state.lines.push(String(b.say.text));
    if (b.say?.phrase) { state.said = [...(state.said ?? []), b.say.phrase].slice(-30); (state.uses ??= {})[b.say.phrase] = (state.uses[b.say.phrase] ?? 0) + 1; }
    if (lines && b.say?.text && now != null) rememberLine(state, b.say.text, now);
    else if (lines && b.say?.phrase && now != null) state.lastLineAt = now;
    if (now != null) {
      const at = (k: string) => { (state.roomAt ??= {})[k] = now; };
      if (b.room?.cans) at('a can'); if (b.room?.butts || b.room?.smoking === true) at('a smoke'); if (b.event) at(b.event); if (b.sfx === 'knock') at('a knock');
    }
  }
  state.lines = state.lines.slice(-20);
}

/** One line per chunk at most (the 30 % speech rule); the compiler enforces the rest. */
export function lineBudget(): number { return 1; }

export interface DirectOptions {
  limit?: number;
  idle?: boolean;
  persona?: string;
  /** How the narrator refers to the boss (default "the boss"). */
  boss?: BossPronoun;
  log?: (msg: string) => void;
  tag?: string;
  follow?: string;
  allowed?: () => boolean;
  /** Repertoire (Improv off): the narrator picks only prepared lines, from `reviewed` (the catalogue). */
  mode?: LineMode;
  /** The speech source when the narrator may write (its middle steps say how the lines mix). */
  mix?: string;
  reviewed?: string;
  /** The length the replay is told in: the narrator plans that episode's lines (default about 7.5 minutes). */
  replaySeconds?: number;
  /** How often one prepared line may play (the demo: once). */
  maxUses?: number;
}

/** Direct a whole session (the demo): every chunk, plus idle mutters in the waits on the boss. */
export async function direct(events: Event[], narrator: Narrator, { limit = Infinity, idle = true, persona = DEFAULT_PERSONA, boss, log = () => {}, tag = 'direct', follow, allowed, mode = 'improv', mix = '', reviewed = '', replaySeconds = REPLAY_SECONDS, maxUses }: DirectOptions = {}): Promise<Script & { calls: Array<LlmUsage & { tag: string; invalid?: boolean }>; finalState: DirectorState }> {
  const chunks = chunk(events).slice(0, limit);
  const total = Math.max(1, chunks[chunks.length - 1]?.t1 ?? 1); // the session's length (real time), for pacing
  const sys = prefix(persona, { boss, mode, mix });
  const state = newState();
  if (maxUses) state.maxUses = maxUses;
  const out = { model: narrator.model, persona, createdAt: new Date().toISOString(), chunks: [] as Script['chunks'], idles: [] as NonNullable<Script['idles']>, calls: [] as Array<LlmUsage & { tag: string; invalid?: boolean }>, cost: 0, finalState: state };
  for (let ci = 0; ci < chunks.length; ci++) {
    const c = chunks[ci]!;
    const next = chunks[ci + 1];
    const waitAfter = next ? next.t0 - c.t1 : 0;
    const user = tail(state, describeChunk(c), { i: c.i, duration: c.t1 - c.t0, waitAfter: waitAfter > 6 ? waitAfter : 0, maxLines: lineBudget(), episodeLines: episodeLines(personaMeta(persona).maxLines, Math.min(total, replaySeconds)), progress: `${Math.round(100 * c.t0 / total)} % into`, situation: situation(events, c.t1), moments: momentsLog(events, c.t1), now: c.t1, mode }, reviewed);
    let parsed: Record<string, unknown> | null = null, err: Error | null = null;
    for (let attempt = 0; attempt < 2 && !parsed; attempt++) {
      let usage: LlmUsage | null = null;
      try {
        const r = await narrator.call({ system: sys, user, tag: `${tag}-c${c.i}`, follow, allowed });
        usage = r.usage; parsed = parseJSON(r.text); out.calls.push({ ...usage, tag: `${tag}-c${c.i}` });
      } catch (e) { err = e as Error; if (usage) out.calls.push({ ...usage, tag: `${tag}-c${c.i}`, invalid: true }); }
    }
    if (!parsed) { log(`chunk ${c.i}: failed (${err?.message})`); out.chunks.push({ i: c.i, t0: c.t0, t1: c.t1, beats: [], error: String(err?.message) }); continue; }
    const beats = validateBeats(parsed.beats);
    out.chunks.push({ i: c.i, t0: c.t0, t1: c.t1, beats });
    applyPatch(state, parsed.patch, beats, c.t1);
    log(`chunk ${c.i} [${c.events.length} ev, ${(c.t1 - c.t0).toFixed(1)}s] ${beats.filter(b => b.say || b.event).map(b => b.event ? `<${b.event}>` : b.say!.phrase || b.say!.text).join(' | ')}`);
    // the dev idles only while waiting for the boss (the agent replied or asked); working stretches have no idle
    const lastKind = [...c.events].reverse().find(e => e.kind !== 'turn_end')?.kind;
    const runs = lastKind === 'agent_final' || lastKind === 'question' ? "the boss hasn't answered yet" : null;
    if (idle && waitAfter > 2 && runs) {
      try {
        const ir = await narrator.call({ system: sys, user: IDLE_TASK(state, waitAfter, reviewed, mode, situation(events, c.t1 + 1), runs), tag: `${tag}-idle${c.i}`, follow, allowed });
        let invalid = false;
        try {
          const ib = validateBeats(parseJSON(ir.text).beats);
          out.idles.push({ after: c.i, t0: c.t1, dur: waitAfter, beats: ib });
          applyPatch(state, null, ib, c.t1);
          log(`  idle ${waitAfter.toFixed(0)}s  ${ib.filter(b => b.say || b.event).map(b => b.event ? `<${b.event}>` : b.say!.phrase || b.say!.text).join(' | ')}`);
        } catch { invalid = true; log('  idle: invalid JSON'); }
        out.calls.push({ ...ir.usage, tag: `${tag}-idle${c.i}`, ...(invalid ? { invalid } : {}) });
      } catch { /* an idle mutter is optional */ }
    }
  }
  out.cost = out.calls.reduce((a, c) => a + (c.cost || 0), 0);
  return out;
}
