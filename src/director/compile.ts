// Compiler: director beats + events → a self-contained timeline for the page.
// The page never sees event ids or calls an API: every cue carries its verbatim content.
//
// The timeline is elastic: real time inside a chunk, speech never overlaps, a working stretch plays
// at a few per cent of its length (workPace), a "running…" wait shows a few seconds (resultWait) and
// waits on the boss run 20–30 s (two passes keep the lines identical, see compile()), and must-show
// moments (boss messages, replies, questions, answers, failures, colleagues) are added if the
// director dropped them.
import { TIMELINE_PROTOCOL, HARNESS_ID } from '../shared/timeline-check.ts';
import { soundsEnd, END_HOLD, readTime } from '../shared/squeeze.ts';
export { readTime };
import type { Event, NEvent, ToolCall, ToolResult } from '../types/events.ts';
import type { Beat, Chunk, ChunkEvent, ScreenTool, Script } from '../types/director.ts';
import type { Cue, Line, Shot, Timeline } from '../types/timeline.ts';
import { chunk } from './chunk.ts';
import { THANKS, SIGNOFF } from './situation.ts';
import { estimateDuration } from '../shared/duration.ts';
import { lintLine, speakText } from './lint.ts';
import { isVocal } from '../shared/voice-channel.ts';
import { isRoomNeed, roomNeedHolds } from '../shared/room-facts.ts';
import { personaMeta, DEFAULT_PERSONA } from './prompt.ts';
import { shotFor, filesShot, writeShotFor, cueApp, fallbackSummary, shortOption, TERMINAL_APPS, FOCUS_APP, PACE, DWELL, WordMeter, planShot, planMessage, planNotify, wordCount, type Plan } from '../shared/screen.ts';
import { editHead } from '../readers/text.ts';

const TYPE_CPS = 160, OUT_LPS = 40, CHAT_CPS = 220;
const COOLDOWN: Record<string, number> = { lighter: 180, can_open: 150, can_crush: 150, exhale: 180, knock: 600, creak: 45, success: 4, error: 2 };
/** A room change (a can, a smoke) at most this often, per kind (seconds). */
const ROOM_COOLDOWN = 150;
/** The boss taking back their own ask (the dev's work undone). */
const UNDO = /\b(actually|revert|put it back|was fine|go back|undo|changed my mind)\b/i;
/** A call the dev is really waiting on has run at least this long (session seconds, or seconds on a live timeline): only
 *  then does a "still going…" or an idle mutter fit while the agent works. */
const LONG_RUN = 8;
/** Live: the most a chunk's real time span may move the timeline (its events have already happened). */
const LIVE_SPAN = 20;
/** About how long a replay is told in (a long session's waits shrink to fit): its line budget is that episode's. */
export const REPLAY_SECONDS = 450;
/** The least time between two room events of one kind: a knock is rare (someone is there), the rest a few minutes. */
const EVENT_GAP: Record<string, number> = { knock: 600 };
const EVENT_GAP_DEFAULT = 300;

/** What the laptop shows carries nothing of the harness: no tool markup, no session, task or call ids, no temp paths. */
const SHOWN_IDS = new RegExp(HARNESS_ID.source, 'g');
const TEMP_PATH = /(?:\/tmp|\/var\/folders|C:\\Users\\[^\\\s]+\\AppData\\Local\\Temp)[^\s"'`)\]]*/g;
function cleanShown<T>(v: T): T {
  if (typeof v === 'string') return v.replace(/<\/?[a-z_]+(?:\s[^>]*)?>/gi, ' ').replace(SHOWN_IDS, '').replace(TEMP_PATH, '…').replace(/[ \t]{2,}/g, ' ').trim() as T;
  if (Array.isArray(v)) return v.map(cleanShown) as T;
  if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, k === 'type' || k === 'line' ? x : cleanShown(x)])) as T;
  return v;
}
/** Colleagues' names, in the order they join: short, easy to tell apart, none of them gendered in use. */
const COLLEAGUE_NAMES = ['Sam', 'Robin', 'Kai', 'Alex', 'Jo', 'Rae', 'Ash', 'Max', 'Remy', 'Sky', 'Quinn', 'Noor', 'Rory', 'Jules', 'Tam', 'Ari', 'Lou', 'Kit', 'Drew', 'Cam', 'Bo', 'Pat', 'Jay', 'Ellis'];
/** A harness's own markup around a report (<task …>, <task_result>): gone, the words kept. */
const stripMarkup = (s: string) => s.replace(/<\/?[a-z_]+(?:\s[^>]*)?>/gi, ' ').replace(/\s+/g, ' ').trim();
const stripMd = (s: unknown) => String(s || '').replace(/\*\*(.+?)\*\*/g, '$1').replace(/`([^`]+)`/g, '$1').replace(/^#+\s*/gm, '');
const firstLine = (s: unknown, n = 90) => { const l = String(s || '').split('\n')[0]!; return l.length > n ? l.slice(0, n - 1) + '…' : (String(s).includes('\n') ? l + ' …' : l); };

/** Pre-rendered voice clips, keyed by the spoken text (speakText). */
export type VoiceMap = Record<string, { file: string; duration: number }>;

export interface TimelineOptions {
  voice?: VoiceMap;
  /** A reviewed line by id → its line (caption, bundled clip, voice), or null (unknown, or not in this voice). */
  phrase?: (id: string) => Line | null;
  lint?: boolean;
  figures?: boolean;
  speech?: number;
  maxLines?: number;
  speechRate?: number;
  keepVoiced?: boolean;
  /** A prepared line's moments (its library category's): a line about the boss's message needs one just before it,
   *  a line about waiting needs something running. Without it, no check (tests, written lines). */
  moments?: (phraseId: string) => string[] | undefined;
  /** A replay's wait on the boss, in seconds (the dev's idle): [shortest, longest]. Default 20–30. */
  bossWait?: [number, number];
  /** How often one prepared line may play in the episode (default 2; a short demo: 1). */
  maxUses?: number;
  /** Room events the repertoire has an answer for: they fire only when the narrator placed that answer too. */
  reactive?: Set<string>;
  /** A prepared line's checkable presuppositions (its note: prior-ask, prior-fail, own-change, unexpected, an-ask). */
  needs?: (phraseId: string) => string[] | undefined;
  /** A replay's working stretch: [share of its real length, at most s]. Default 6 %, at most 8 s. */
  workPace?: [number, number];
  /** A replay's longest "running… N s" before a command's result (default 3 s; a short demo: less). */
  resultWait?: number;
  /** The say beats to keep, by their order (a second pass keeps exactly the first pass's lines). */
  keepSays?: Set<number> | null;
  /** The knock beats to sound, by their order (replay picks them after pass 1). */
  keepKnocks?: Set<number> | null;
  /** Improv on: written lines play (voiced live); off (Repertoire): only prepared lines do, a written one is dropped. */
  improv?: boolean;
  /** Live: a written line longer than this (seconds spoken, estimated) plays only for a BIG moment; the next message
   *  would land over it. */
  maxLineS?: number;
  /** Live: is this prepared line a filler (a hum, an "Okay…")? One plays at most every FILLER_GAP seconds. */
  filler?: (phraseId: string) => boolean;
}

// internal: a screen cue before it is placed: [type, data, screen seconds, a write shot to show first]
type Data = Record<string, any>;
type ScreenSpec = [string, Data, number, (Shot | null)?];
type TEvent = NEvent;

export interface LiveTimeline {
  addEvents(evs: Event[]): void;
  addChunk(c: Chunk, beatsIn: Beat[], opts?: { startAt?: number; raw?: boolean; react?: boolean; work?: boolean }): number;
  addIdle(c: { t1: number; events?: ChunkEvent[] }, idleBeats: Beat[] | undefined, realWait: number, opts?: { startAt?: number; compress?: boolean }): number;
  hook(): void;
  end(): number;
  cues: Cue[];
  lines: Line[];
  byN: TEvent[];
  dropped: Array<{ t: number; reason: string; text: string }>;
  keptSays: Set<number>;
  knocks: Array<{ i: number; t: number; bossWait: boolean }>;
}

/** A written thought (Repertoire) at most this often (seconds): a few in a watch, never a commentary. */
export const THOUGHT_GAP = 90;
/** A prepared filler line (a hum, an "Okay…") at most this often in a live watch (seconds): fillers stay under one line in four. */
export const FILLER_GAP = 240;
/**
 * A timeline is the elastic cue list both modes share: replay feeds it a whole script, live mode
 * feeds it one directed chunk at a time as the session runs.
 */
export function createTimeline(initialEvents: Event[] = [], { voice = {}, phrase = undefined, lint = true, figures = true, speech = 0.3, maxLines = 999, speechRate = 1, keepVoiced = true, moments, needs, reactive, bossWait = [20, 30], workPace = [0.06, 8], resultWait = 3, maxUses = 2, keepSays = null, keepKnocks = null, improv = true, maxLineS = Infinity, filler }: TimelineOptions = {}): LiveTimeline {
  let lastFiller = -1e9;
  let sayIdx = -1; const keptSays = new Set<number>();
  let knockIdx = -1; const knocks: LiveTimeline['knocks'] = []; // every knock the director asked for
  let inBossWait = false;
  const dropped: LiveTimeline['dropped'] = [];
  const byN: TEvent[] = []; const resultFor = new Map<string, ToolResult & { n: number }>(); const callFor = new Map<string, ToolCall & { n: number }>();
  function addEvents(evs: Event[]) {
    for (const e0 of evs) {
      const e = { ...e0, n: byN.length } as TEvent; byN.push(e);
      if (e.kind === 'tool_result') resultFor.set(e.id, e); if (e.kind === 'tool_call') callFor.set(e.id, e);
    }
  }
  addEvents(initialEvents);
  const cues: Cue[] = []; const lines: Line[] = [];
  const push = (t: number, type: string, data: Data = {}): Cue => { const c = { t: +t.toFixed(2), type, ...cleanShown(data) } as unknown as Cue; cues.push(c); return c; };
  // no clock: the room always shows the viewer's own time (the page's clock), never a story time

  // ---- screen content from events ----
  // Messages show as short chat-style summaries (ev.summary from the summariser, else the first
  // sentence); tool calls as ONE condensed shot whose app comes from the event itself
  // (src/shared/screen.ts: tests, search, git, terminal, editor, browser, files).
  const msgText = (ev: TEvent): string => ev.summary || (ev.kind === 'question' ? fallbackSummary(ev.questions.map(q => q.question).join(' '))
    : ev.kind === 'answer' ? ev.answers.map(a => shortOption(a.a, 40)).join(' · ') : fallbackSummary((ev as { text?: string }).text));
  const callOf = (ev: TEvent | undefined | null): (ToolCall & { n: number }) | null => (ev?.kind === 'tool_call' ? ev : ev?.kind === 'tool_result' ? callFor.get(ev.id) ?? null : null);
  // screen time a tool view adds to its chunk: the diff's head, a page, a file, or the command typed and its last output lines
  function toolDur(call: ToolCall, res: ToolResult | undefined, app: string): number {
    if (app === 'editor') return editHead(String(call.diff!.new)).split('\n').slice(0, 14).length / 10 + 0.5;
    if (app === 'browser' && call.toolKind === 'fetch') return 1.2;
    if (app === 'files' && call.toolKind === 'read') return 1;
    return firstLine(call.command || call.title).length / TYPE_CPS + String(res?.excerpt || '').split('\n').filter(l => l.trim()).slice(-8).length / OUT_LPS + 0.3;
  }
  // each subagent a colleague of its own, named once in order and kept for the session (the team chat lists them)
  const colleagues = new Map<string, string>(); const openColleagues: string[] = [];
  /** A stable plain first name per colleague (a helper agent, or another agent the dev writes to). */
  function nameFor(key: string): string {
    let name = colleagues.get(key);
    if (!name) { name = COLLEAGUE_NAMES[colleagues.size % COLLEAGUE_NAMES.length]! + (colleagues.size >= COLLEAGUE_NAMES.length ? ` ${Math.floor(colleagues.size / COLLEAGUE_NAMES.length) + 1}` : ''); colleagues.set(key, name); }
    return name;
  }
  function colleagueFor(id: string | null | undefined, start: true): string;
  function colleagueFor(id: string | null | undefined, start: false): string | null;
  function colleagueFor(id: string | null | undefined, start: boolean): string | null {
    // a report from a colleague never seen leaving (no id, or an id no task went to) is the latest one still out's;
    // with none out it names no one
    const key = start ? id || `anon-${colleagues.size}` : id && colleagues.has(id) ? id : openColleagues[openColleagues.length - 1];
    if (!key) return null;
    const name = nameFor(key);
    if (start) openColleagues.push(key); else { const i = openColleagues.lastIndexOf(key); if (i >= 0) openColleagues.splice(i, 1); }
    return name;
  }
  function screenCue(tool: ScreenTool, ref: number | null): ScreenSpec | null {
    const ev = ref != null ? byN[ref] : undefined;
    switch (tool.tool) {
      case 'chat.boss': case 'notify':
        if (!ev || ev.kind !== 'user_msg') return null;
        return [tool.tool, { text: msgText(ev) }, 0.4];
      case 'chat.reply': {
        if (!ev || ev.kind !== 'agent_final') return null; // private notes never reach the chat
        return ['chat.reply', { text: msgText(ev) }, Math.min(6, stripMd(ev.text).length / CHAT_CPS + 0.3)];
      }
      case 'chat.question': {
        if (!ev || ev.kind !== 'question') return null;
        const q = ev.questions[0]; return ['chat.question', { text: msgText(ev), options: (q?.options || []).slice(0, 3).map(o => shortOption(o)) }, 1.2];
      }
      case 'chat.answer': {
        if (!ev || ev.kind !== 'answer') return null;
        // which of the choices on screen the boss picked (the first question's), so the chip can say so
        const q = byN.slice(0, ref!).reverse().find(e => e.kind === 'question' && e.id === ev.id) as (TEvent & { kind: 'question' }) | undefined;
        const picked = q ? q.questions[0]!.options.indexOf(ev.answers[0]?.a ?? '') : -1;
        // the answer quotes the choice it picked, like a messenger reply ("↳ picked 2: …")
        const quote = picked >= 0 ? `picked ${picked + 1}: ${shortOption(q!.questions[0]!.options[picked]).replace(/\s*★ recommended$/, '')}` : null;
        return ['chat.answer', { text: msgText(ev), ...(picked >= 0 ? { picked, quote } : {}) }, 0.5];
      }
      // the chat as it stood when the viewer joined: a message already there, without a sound or a change of window
      case 'chat.seed': {
        if (ev?.kind !== 'user_msg' && ev?.kind !== 'agent_final') return null;
        return ['chat.seed', { who: ev.kind === 'user_msg' ? 'boss' : 'me', text: msgText(ev) }, 0];
      }
      case 'chat.typing': return ['chat.typing', { who: tool.who === 'me' ? 'me' : 'boss', ...(tool.quiet ? { quiet: true } : {}) }, 0];
      // one tool for every action: the engine picks the window (the old names are aliases)
      case 'show': case 'term.run': case 'editor.diff': case 'browser.search': case 'read': {
        const call = callOf(ev); if (!call) return null;
        // its result only once the result's own moment has come (in the chunk being directed): before that the
        // command shows as running, as it does live, and the result lands with its own chunk
        const known = resultFor.get(call.id), res = known && (!curChunk || curChunk.has(known.n)) ? known : undefined;
        const shot = shotFor(call, res); if (!shot) return null;
        // replay: a tool that ran a while shows "running… N s" first (compressed); live shows results as they come
        const realWait = res ? res.t - call.t : 0;
        if (!liveRaw && realWait >= 1.2 && shot.app !== 'editor' && shot.app !== 'files') Object.assign(shot, { wait: +Math.min(resultWait, 0.8 + realWait * 0.25).toFixed(2), waitReal: Math.round(realWait) });
        // a command that wrote a file shows what it wrote first (one editor beat before its result)
        const pre = shot.app !== 'editor' ? writeShotFor(call) : null;
        return ['shot', shot, toolDur(call, res, shot.app), pre];
      }
      case 'speedread': {
        const ids = (tool.evs || []).map(Number).filter(n => byN[n]);
        const calls = ids.map(n => callOf(byN[n])).filter((e): e is ToolCall & { n: number } => !!e && e.kind === 'tool_call');
        // the files it read; a search is no file (a search over the folder would read as "the project")
        const files: Array<{ name: string; lines?: string[] }> = calls.filter(c => c.toolKind === 'read').map(c => ({ name: c.locations?.[0] || c.title, lines: String(resultFor.get(c.id)?.excerpt || '').split('\n') }));
        // a shell loop that cats many files is a read burst too: one card per file
        for (const c of calls.filter(c => c.toolKind === 'execute')) { const sh = shotFor(c, resultFor.get(c.id)); if (sh?.app === 'files' && sh.files) files.push(...sh.files); }
        if (!files.length) {
          // a burst of searches only: the last one, as a search
          const last = calls.filter(c => c.toolKind === 'search').pop();
          const sh = last ? shotFor(last, resultFor.get(last.id)) : null;
          return sh ? ['shot', sh, toolDur(last!, resultFor.get(last!.id), sh.app)] : null;
        }
        return ['shot', filesShot(files), Math.max(1, files.length * 0.12)];
      }
      case 'colleague.task':
        if (!ev || ev.kind !== 'subagent_start') return null;
        return ['colleague.task', { to: colleagueFor(ev.id, true), text: ev.summary || ev.title }, 0.6];
      case 'colleague.msg': {
        // a message the dev sends another agent: its first line, to a colleague's plain name (the address stays hidden)
        const m = ev?.kind === 'tool_call' ? ev.msg : undefined;
        if (!m) return null;
        return ['colleague.task', { to: colleagues.get(m.to) ?? nameFor(`msg:${m.to}`), text: m.text }, 0.6]; // a helper already on the team keeps its name
      }
      case 'colleague.report': {
        if (!ev || ev.kind !== 'subagent_end') return null;
        const from = colleagueFor(ev.id, false); if (!from) return null;
        return ['colleague.report', { from, text: ev.summary || (ev.excerpt ? fallbackSummary(stripMarkup(ev.excerpt)) : `✓ task ${ev.status || 'finished'}`) }, 0.6]; // real content only, never invented
      }
      case 'notes': return ['notes', { items: (tool.items || []).slice(0, 4).map(String) }, 0.3];
      case 'popup': return ['popup', { title: String(tool.title || '').slice(0, 40), text: String(tool.text || '').slice(0, 120), kind: tool.kind || 'info' }, 0.3];
      case 'focus': return ['focus', { app: tool.app }, 0];
      // live: the agent's turn goes on with no tool running and nothing new (it is thinking or writing its next
      // step): a "thinking…" strip over the window in front, its counter from the agent's last move (an overlay)
      case 'think': return ['think', { since: Math.max(0, Math.round(Number(tool.since) || 0)) }, 0];
      default: return null;
    }
  }
  // ---- screen pacing: the compiler plans every screen change with the laptop's own plans and word meter
  // (src/shared/screen.ts), so it knows when each screen has SETTLED. One focal change at a time, each held
  // until settled and read; the line about a screen starts ≥ 1 s after it settled, and the screen stays
  // put while the dev says it. Speech discipline decides on the nominal timeline (busyUntil), so pacing the
  // screen never changes WHICH lines play; only where they land moves (sayBusy: the placed lines' end).
  let screenFree = 0, focal: string | null = null, lastTerminal = 'term', lastShot: { t: number; notBefore: number } | null = null, sayBusy = 0, lineHold = 0, lastChange = 0, liveRaw = false;
  const seenApps = new Set<string>(), meter = new WordMeter();
  // Routine shots (a command that worked, an edit, a search, a read) are never dropped: when the screen is
  // busy they queue, and a newer one takes over a queued one that hasn't been shown yet (counted on its
  // title bar, "+2 commands") — same app, or any app once the queue runs > PACE.maxLag behind. The laptop does the same
  // with the cue's `replace` flag. Failures, test results and messages are never merged.
  let lastFocal: { ts: number; app: string; routine: boolean; n: number; mixed: boolean; alt: boolean; callId: string | null; write: boolean } | null = null;
  const writeShown = new Set<string | undefined>();
  const routine = (type: string, data: Data) => type === 'shot' && data.ok !== false && data.app !== 'tests';
  const NOUN: Record<string, string> = { term: 'command', editor: 'edit', search: 'search', files: 'read', git: 'git step', browser: 'page' };
  function place(t: number, sc: ScreenSpec, tools: ScreenTool[], tool: ScreenTool): number | null {
    const [type0, data] = sc;
    // a boss notification while the chat is in front lands in the chat (the laptop does the same)
    const type = type0 === 'notify' && focal === 'chat' ? 'chat.boss' : type0;
    let app = cueApp(type, data);
    if (type === 'focus') {
      if (app === 'terminal') app = lastTerminal;
      const nx = tools[tools.indexOf(tool) + 1], nsc = nx ? screenCue(nx, refOf(nx)) : null;
      if (app === focal || !seenApps.has(app!) || (nsc && cueApp(nsc[0], nsc[1]) === app)) return null; // nothing would change
    }
    const ts = Math.max(t, screenFree);
    const p = lastFocal;
    // the call this shot belongs to: a live command's running shot and its result are one action
    const callId = type === 'shot' ? callOf(byN[refOf(tool) ?? -1])?.id ?? null : null;
    const sameCall = !!callId && p?.callId === callId;
    // (research stays: a page or a search the dev read is never swallowed by the next app's shot)
    if (routine(type, data) && p?.routine && p.ts > t + 0.3 && (sameCall ? !p.write : (p.app === data.app || (ts - t > PACE.maxLag && p.app !== 'browser' && p.app !== 'search')))) {
      // the queued routine shot hasn't been shown yet: this newer one takes its slot (counting it, unless
      // it's the same action: a result replacing its own "running…")
      const n = sameCall ? p.n : p.n + 1, mixed = p.mixed || (!sameCall && p.app !== data.app), noun = mixed ? 'step' : NOUN[data.app] || 'step';
      // the count rides along as the window's counter ("+2 commands"), never as a line among the output
      const merged = { ...data, ...(n ? { more: `+${n} ${noun}${n > 1 ? 's' : ''}` } : {}), replace: true } as Shot;
      sc[1] = merged;
      meter.unbook(p.ts);
      const plan = planShot(merged, p.ts, p.alt, meter);
      Object.assign(p, { n, mixed, app: data.app, callId });
      focal = data.app; seenApps.add(focal!); if (TERMINAL_APPS.includes(focal!)) lastTerminal = focal!;
      screenFree = Math.max(plan.holdUntil, lineHold);
      lastShot = { t: p.ts, notBefore: plan.doneT + PACE.sayAfter };
      lastChange = Math.max(lastChange, plan.doneT);
      return p.ts;
    }
    const switched = !!app && app !== focal;
    let plan: Plan;
    if (type === 'notify') plan = planNotify(ts, data.text, meter);
    else if (type === 'popup') { meter.book(ts, wordCount(`${data.title} ${data.text}`), true); plan = { doneT: ts + 0.15, holdUntil: ts + DWELL.popup }; }
    else if (app) {
      meter.unbook(ts); // the laptop does this on every change of the window in front
      if (type === 'shot') plan = planShot(data as Shot, ts, switched, meter);
      else if (type === 'chat.typing' || type === 'dm.typing') plan = { doneT: ts, holdUntil: ts };
      else if (/^chat\.|^colleague\./.test(type)) plan = planMessage(type, data, ts, switched, meter);
      else if (type === 'notes') { meter.book(ts + 0.2, wordCount(data.items.join(' ')), true); plan = { doneT: ts + 0.2, holdUntil: ts + PACE.minHold }; }
      else plan = { doneT: ts + (switched ? PACE.lead.alt : PACE.lead.same), holdUntil: ts + DWELL.focus }; // focus
    } else plan = { doneT: ts, holdUntil: ts };
    if (app) { lastFocal = { ts, app, routine: routine(type, data), n: 0, mixed: false, alt: switched, callId, write: !!data.written }; focal = app; seenApps.add(app); if (TERMINAL_APPS.includes(app)) lastTerminal = app; }
    screenFree = Math.max(screenFree, plan.holdUntil);
    if (type !== 'chat.typing' && type !== 'dm.typing' && type !== 'think' && type !== 'chat.seed') lastShot = { t: ts, notBefore: plan.doneT + PACE.sayAfter };
    lastChange = Math.max(lastChange, plan.doneT ?? ts);
    return ts;
  }
  // a routine shot squeezed between a failure and the jump back to it is a detour: it would cut the
  // failure short and vanish half-read. Leave it out here (a later beat may still show it).
  function skipDetours(beats: Beat[]): Beat[] {
    const flat: ScreenTool[] = []; for (const b of beats) for (const tool of b.screen || []) flat.push(tool);
    const drop = new Set<ScreenTool>();
    for (let i = 1; i + 1 < flat.length; i++) {
      const prev = screenCue(flat[i - 1]!, refOf(flat[i - 1]!)), cur = screenCue(flat[i]!, refOf(flat[i]!)), nx = flat[i + 1]!;
      if (!prev || !cur || nx.tool !== 'focus' || prev[0] !== 'shot' || prev[1].ok !== false || (cur[0] === 'shot' && cur[1].ok === false)) continue;
      const back = FOCUS_APP[nx.app || ''] === 'terminal' ? TERMINAL_APPS.includes(prev[1].app) : (FOCUS_APP[nx.app || ''] || nx.app) === prev[1].app;
      if (back) { drop.add(flat[i]!); drop.add(nx); }
    }
    return drop.size ? beats.map(b => ({ ...b, screen: (b.screen || []).filter(x => !drop.has(x)) })) : beats;
  }
  const refOf = (tool: ScreenTool): number | null => tool.ev != null ? Number(tool.ev) : null;
  /** The other half of a tool call or result (#n of its result, or of its call), or null. */
  const pairOf = (e: TEvent | undefined): number | null => { const p = e?.kind === 'tool_call' ? resultFor.get(e.id) : e?.kind === 'tool_result' ? callFor.get(e.id) : null; return p ? p.n : null; };
  const liveRawOf = (raw: boolean, react: boolean) => raw || react;
  /** Has the result of this event landed on screen (a call: its result; a result: itself)? */
  const resultLanded = (n: number): boolean => { const e = byN[n]; if (e?.kind === 'tool_call') { const r = resultFor.get(e.id); return !!r && landAt.has(r.n); } return landAt.has(n); };
  const pairIn = (ref: number, set: Set<number>) => { const e = byN[ref], p = e?.kind === 'tool_call' ? resultFor.get(e.id) : e?.kind === 'tool_result' ? callFor.get(e.id) : null; return !!p && set.has(p.n); };

  // which events need to be visible no matter what
  const mustShow = (e: ChunkEvent) => e.kind === 'user_msg' || e.kind === 'agent_final' || e.kind === 'question' || e.kind === 'answer' || e.kind === 'subagent_start' || e.kind === 'subagent_end' || (e.kind === 'tool_result' && e.ok === false);
  const defaultTool = (e: ChunkEvent): ScreenTool | undefined => ({
    user_msg: { tool: e.kind === 'user_msg' && e.midTask ? 'notify' : 'chat.boss', ev: e.n }, agent_final: { tool: 'chat.reply', ev: e.n }, question: { tool: 'chat.question', ev: e.n },
    answer: { tool: 'chat.answer', ev: e.n }, subagent_start: { tool: 'colleague.task', ev: e.n }, subagent_end: { tool: 'colleague.report', ev: e.n },
    tool_result: { tool: 'show', ev: e.n },
  } as Record<string, ScreenTool>)[e.kind];

  let cursor = 0; let lineId = 0; let busyUntil = 0; // busyUntil: when the current line finishes
  const landAt = new Map<number, number>(); // event n → when its screen has landed and settled (a line about it may start)
  let curChunk: Set<number> | null = null; // the events of the chunk being directed (replay: a result shows in its own)
  const shownEvents = new Set<number>();
  // The camera is the page's attention module: it keeps the eyes on the laptop while the agent works and
  // decides when a glance or a wander happens. The timeline carries one camera cue of its own: the first boss
  // message snaps the eyes to the screen (the page glances at every message by itself). A beat's camera words are ignored.
  let eyesLocked = false;
  function lockEyes(t: number) {
    if (!eyesLocked) { push(t, 'camera', { shot: 'locked', snap: true }); eyesLocked = true; }
  }
  const lastFx: Record<string, number> = {};
  /** Calls and colleagues in flight (started, not back yet): when each was laid out on the timeline, and its session time. */
  const flight = new Map<string, { at: number; st: number }>();
  /** How long a call in flight has run by timeline time t: on the timeline so far, or (a replay knows the result) all told. */
  const ranFor = (key: string, f: { at: number; st: number }, t: number) => { const r = resultFor.get(key.slice(2)); return Math.max(t - f.at, r ? r.t - f.st : 0); };
  /** The agent is in a long run the dev is waiting on: one of its own calls (a helper the agent left running counts not). */
  const longRun = (t: number) => [...flight].some(([k, f]) => k.startsWith('t:') && ranFor(k, f, t) >= LONG_RUN);
  /** Lines kept in the wait being laid out (one at most: most waits pass in silence). */
  let idleSaid = 0;
  /** When the dev has seen and read the boss's latest message (a reaction to it comes after). */
  let bossReadAt = -1e9;
  /** The room events a wait's beats answer (a reactive event fires only with its answer). */
  let answered = new Set<string>();
  /** The boss's messages and the failures shown so far (for what a line presupposes). */
  let bossCount = 0, failCount = 0;
  /** Test runs that passed in a row, and files written since anything last ran (for what a line presupposes). */
  let passRun = 0, writeRun = 0;
  let lastSayEnd = -10, speechTotal = 0, lastThought = -1e9;
  /** The chunk being laid out is a quiet stretch at work (its lines are about the work, never idle mutters). */
  let atWork = false;

  function addBeat(t: number, b0: Beat, chunkEvents: Set<number> | null): number {
    // a reviewed line: its words and its recording, kept like any voiced line (it skips the lint: it was reviewed)
    const ph = b0.say?.phrase ? phrase?.(b0.say.phrase) ?? null : null;
    const b: Beat = b0.say?.phrase ? { ...b0, say: ph ? { text: ph.text, p: b0.say.p ?? 2 } : undefined } : !improv && b0.say && !b0.say.thought ? { ...b0, say: undefined } : { ...b0 };
    // a written thought (Repertoire) is a caption, never speech: at most one every THOUGHT_GAP seconds
    if (b.say?.thought && t - lastThought < THOUGHT_GAP) b.say = undefined;
    // a line anchored to an event: after it has landed on screen (plus a pause), or before it lands (the
    // screen then waits for the line: a run-up before its result)
    const on = b.on != null ? Number(b.on) : null, whenStart = b.when === 'start', pause = Math.max(0, Math.min(4, Number(b.pause ?? 0.8) || 0));
    if (on != null && b.say && !whenStart) { const land = landAt.get(on); if (land != null) t = Math.max(t, land + pause); }
    // a run-up's moment has passed once the RESULT has landed (live shows the call itself at once, as "running…")
    if (on != null && b.say && whenStart && resultLanded(on)) b.say = undefined; // never a run-up after the result
    // props and foley have cooldowns: one lighter, one can, not three in a row
    const sfxName = b.sfx ? String(b.sfx) : null;
    const roomKey = b.room && typeof b.room === 'object' ? Object.keys(b.room).sort().join(',') : null;
    if (sfxName === 'knock') { knockIdx++; knocks.push({ i: knockIdx, t, bossWait: inBossWait }); }
    const screenSfx = sfxName === 'error' || sfxName === 'success'; // a result's sound is the laptop's, with its result: never a cue
    // an answer to a room event plays only after that event really happened (a cause the room showed)
    if (sfxName && !screenSfx && (sfxName === 'knock' && keepKnocks ? keepKnocks.has(knockIdx) : t - (lastFx[sfxName] ?? -1e9) >= (COOLDOWN[sfxName] ?? 0))) { push(t, 'sfx', { name: sfxName, ...(isVocal(sfxName) ? { vocal: true } : {}) }); lastFx[sfxName] = t; }
    if (roomKey && inBossWait && t - (lastFx['room:' + roomKey] ?? -1e9) >= ROOM_COOLDOWN) { push(t, 'room', { ...b.room }); lastFx['room:' + roomKey] = t; }
    // a room event the narrator chose: at most one a minute, whatever it asked for
    if (b.event && inBossWait && (!reactive?.has(b.event) || answered.has(b.event)) && t - (lastFx['event'] ?? -1e9) >= 60 && t - (lastFx[`event:${b.event}`] ?? -1e9) >= (EVENT_GAP[b.event] ?? EVENT_GAP_DEFAULT)) { push(t, 'event', { name: b.event }); lastFx['event'] = t; lastFx[`event:${b.event}`] = t; }
    if (sfxName === 'knock' && lastFx['knock'] === t) lastFx['event:knock'] = t;
    let end = t;
    for (const tool of Array.isArray(b.screen) ? b.screen : []) {
      const ref = refOf(tool);
      // only events of this chunk (a call counts when its result is here, and back: live mode reads them in separate batches)
      if (ref != null && chunkEvents && !chunkEvents.has(ref) && !pairIn(ref, chunkEvents)) continue;
      if (ref != null && shownEvents.has(ref) && tool.tool !== 'focus') continue; // already on screen (call and result are one thing)
      const sc = screenCue(tool, ref);
      if (!sc) continue;
      if (ref != null) { shownEvents.add(ref); const e = byN[ref]; if (e?.kind === 'tool_call') { const r = resultFor.get(e.id); if (r && (!curChunk || curChunk.has(r.n))) shownEvents.add(r.n); } if (e?.kind === 'tool_result') { const c = callFor.get(e.id); if (c) shownEvents.add(c.n); } }
      for (const n of tool.evs || []) shownEvents.add(Number(n));
      // a quiet screen before my own long message: show me typing it (it's being written)
      const quiet = Math.max(t, screenFree) - lastChange, lead = quiet >= 8 ? 3.5 : 2.5;
      const at = Math.max(t, screenFree);
      if ((sc[0] === 'chat.reply' || sc[0] === 'chat.question' || sc[0] === 'colleague.task') && quiet >= 5 && at - screenFree >= 1.5) {
        const tc: ScreenSpec = [sc[0] === 'colleague.task' ? 'dm.typing' : 'chat.typing', { who: 'me' }, 0], tt = place(Math.max(screenFree, at - lead), tc, b.screen!, tool);
        if (tt != null) push(tt, tc[0], tc[1]);
      }
      // a command that wrote a file: its editor beat first, then the result
      const wid = sc[3] ? callOf(byN[ref ?? -1])?.id : null; // once per call (live shows a command at its call and again at its result)
      if (sc[3] && !writeShown.has(wid ?? undefined)) { writeShown.add(wid ?? undefined); const pc: ScreenSpec = ['shot', sc[3], 0], pt = place(t, pc, b.screen!, tool); if (pt != null) push(pt, 'shot', { ...pc[1], ...(ref != null ? { ev: ref } : {}) }); }
      const ts = place(t, sc, b.screen!, tool); if (ts == null) continue; // the screen changes one shot at a time
      push(ts, sc[0], { ...sc[1], ...(ref != null ? { ev: ref } : tool.evs ? { ev: Number(tool.evs[0]) } : {}) }); end = Math.max(end, t + sc[2]);
      if (sc[0] === 'chat.boss' || sc[0] === 'notify') { lastFx['boss'] = ts; bossCount++; { const bt = String((sc[1] as { text?: string }).text ?? ''); if (!THANKS.test(bt) && !SIGNOFF.test(bt)) lastFx['ask'] = ts; } bossReadAt = ts + readTime(String((sc[1] as { text?: string }).text ?? '')); if (UNDO.test(String((sc[1] as { text?: string }).text ?? ''))) lastFx['undo'] = ts; }
      if (sc[0] === 'shot' && (sc[1] as { app?: string }).app === 'editor') { lastFx['write'] = ts; writeRun++; }
      else if (sc[0] === 'shot' && ['term', 'tests', 'git'].includes(String((sc[1] as { app?: string }).app))) writeRun = 0;
      if (sc[0] === 'colleague.task' || sc[0] === 'colleague.report' || sc[0] === 'chat.reply') lastFx[sc[0]] = ts;
      // a pass is a test run's (a file written or a command that worked is no win to react to)
      { const okv = (sc[1] as { ok?: boolean }).ok; if (okv === false) { lastFx['fail'] = ts; failCount++; passRun = 0; } else if (okv === true && (sc[1] as { app?: string }).app === 'tests') { lastFx['pass'] = ts; passRun++; } }
      if (ref != null) { const land = lastShot ? lastShot.notBefore : ts + 1; landAt.set(ref, land); const pr = pairOf(byN[ref]); if (pr != null && (!curChunk || curChunk.has(pr))) landAt.set(pr, land); }
      // a boss message: a glance-to-screen (the page also does this on the message itself)
      if (sc[0] === 'notify' || sc[0] === 'chat.boss') lockEyes(t);
    }
    // the line's moments, from its category (a reaction to the boss's message waits until the dev has read it)
    const mo = ph?.phrase ? moments?.(ph.phrase) : undefined;
    if (b.say && mo?.some(m => m === 'boss.message' || m === 'thanks' || m === 'signoff' || m === 'undo') && t < bossReadAt && t > bossReadAt - 30) t = bossReadAt;
    const orphan = !!ph?.reacts && !(t - (lastFx[`event:${ph.reacts}`] ?? -1e9) <= 8); // counted, never kept: both passes count lines alike
    // causality, from the line's category: about the boss's message → one landed within 25 s; about waiting → something runs
    // a wait line only while the dev really waits: on the boss, or on a call of the agent's that has run a while
    const running = !inBossWait && longRun(t);
    // a line fits when one of its category's moments holds now (what the category is for, not only its mood)
    const since = (k: string, s: number) => t - (lastFx[k] ?? -1e9) <= s;
    // the room's events so far, as the room's facts name them (the narrator's events; a can opened)
    const roomSoFar = () => Object.entries(lastFx).flatMap(([k, at]) => (k.startsWith('event:') ? [{ name: k.slice(6), t: at }] : k.startsWith('room:') && k.slice(5).split(',').includes('cans') ? [{ name: 'can', t: at }] : []));
    const holds = (m: string): boolean => m === 'boss.message' || m === 'thanks' || m === 'signoff' ? since('boss', 25) : m === 'undo' ? since('undo', 25)
      : m === 'colleague.start' ? since('colleague.task', 20) : m === 'colleague.back' ? since('colleague.report', 20)
      : m === 'test.fail' || m === 'error' || m === 'test.fail.again' ? since('fail', 12)
      : m === 'test.pass' ? since('pass', 12) : m === 'test.fixed' ? since('pass', 12) && (lastFx['fail'] ?? -1e9) > (lastFx['boss'] ?? -1e9) : m === 'done' ? since('chat.reply', 12) || since('pass', 12)
      : m === 'running' ? running : m === 'wait' ? running || inBossWait : true; // a run-up, reading, starting, research, a reaction
    // what the line presupposes (its note): an earlier ask, an earlier failure, the dev's own change failing, a surprise
    const meets = (n: string): boolean => n === 'prior-ask' ? bossCount >= 2 : n === 'prior-fail' ? failCount >= 2
      : n === 'own-change' ? since('undo', 25) || (since('fail', 12) && (lastFx['write'] ?? -1e9) > (lastFx['boss'] ?? -1e9) && (lastFx['write'] ?? 0) < (lastFx['fail'] ?? 0)) // the dev's work undone: broken, or reverted by the boss
      : n === 'unexpected' ? since('fail', 10) || since('pass', 10) || since('colleague.report', 10)
      : n === 'an-ask' ? (lastFx['ask'] ?? -1e9) >= (lastFx['boss'] ?? -1e9) && since('boss', 25) // taking something on: the boss's latest message asks for it (not thanks or a sign-off)
      : n === 'same-fail' ? failCount >= 2 && since('fail', 12) // a failure again, just now
      : n === 'pass-streak' ? passRun >= 2 && since('pass', 12) // green again, just now
      : n === 'many-writes' ? writeRun >= 4 // several files written and nothing has run since
      : isRoomNeed(n) ? roomNeedHolds(n, roomSoFar(), t) // what the room just did (no "should drink some water" after a sip)
      : true;
    const nd = ph?.phrase ? needs?.(ph.phrase) : undefined;
    const offCue = (!!mo?.length && !mo.some(holds)) || (!!nd?.length && !nd.every(meets));
    // speech discipline, enforced whatever the model wrote: 4 s between lines (a boss
    // reaction may come sooner) and about 30 % of the runtime overall (droppable lines go first)
    const bossChunk = !!chunkEvents && [...chunkEvents].some(n => byN[n]?.kind === 'user_msg');
    const tooSoon = t - lastSayEnd < 4 && !bossChunk && (b.say?.p || 2) < 3; // a must-keep line waits its turn instead (never over another)
    // a reaction to the boss is a must-react: exempt from the share budget (not from the line cap)
    // a peak line (the biggest a personality has, or one marked must-keep) is what the budget is saved for: never cut by it
    const answer = !!ph?.reacts && !orphan; // the answer to a room event that just went off
    const peak = (ph?.strength ?? 0) >= 3 || (b.say?.p || 2) >= 3 || answer;
    const overBudget = !peak && !b.say?.thought && ((!bossChunk && speechTotal + 2 > speech * Math.max(t, 20)) || (!bossChunk && lines.length >= maxLines));
    // no running a word into the ground: a line reusing an unusual word (6+ letters)
    // from the last three lines is dropped (a callback needs some distance)
    const rare = (txt: string) => new Set(String(txt).replace(/\[[^\]]+\]/g, ' ').toLowerCase().match(/[a-z']{6,}/g) || []);
    // only for idle mutters (where a cheap model loops on one joke); scripted motifs and voiced lines are left alone
    const idleBeat = !!chunkEvents && chunkEvents.size === 0 && !atWork;
    const voicedLine = b.say?.text && voice[speakText(String(b.say.text).trim())];
    const repeatWord = b.say?.text && idleBeat && !voicedLine ? [...rare(b.say.text)].find(w => lines.slice(-3).some(l => rare(l.text).has(w))) : null;
    const tooLong = !!b.say?.text && !ph && !b.say.thought && (b.say.p || 2) < 3 && estimateDuration(String(b.say.text)) / speechRate > maxLineS;
    const lintReason = b.say?.text && lint && !ph ? (lintLine(b.say.text, { figures, props: !!b.say.scene }) || (repeatWord ? 'repeat' : null) || (tooLong ? 'long' : null)) : null;
    if (lintReason && !keepSays) dropped.push({ t: +t.toFixed(1), reason: lintReason, text: String(b.say!.text) });
    const vclip = ph ? { file: ph.audio!, duration: ph.dur * speechRate } : b.say?.text ? voice[speakText(String(b.say.text).trim())] : undefined; // clips are keyed by spoken text
    const voiced = keepVoiced && vclip;
    if (b.say?.text) sayIdx++;
    // a clip voiced in advance keeps its line; a prepared line (the Repertoire) is chosen per moment, so it obeys the budget and the spacing
    const spent = !!ph?.phrase && lines.filter(l => l.phrase === ph.phrase).length >= maxUses;
    const idleFull = inBossWait && idleSaid >= 1 && !ph?.reacts; // a reaction answers an event: not a mutter
    // a filler (a hum, an "Okay…") at most every FILLER_GAP seconds: silence beats the third "Okay…" in a row
    const fillerSoon = !!ph?.phrase && !!filler?.(ph.phrase) && t - lastFiller < FILLER_GAP;
    const keepSay = b.say?.text && !orphan && !offCue && !spent && !idleFull && !fillerSoon && (keepSays ? keepSays.has(sayIdx) : !lintReason && ((voiced && !ph) || (!tooSoon && !overBudget)));
    if (keepSay) {
      if (inBossWait && !ph?.reacts) idleSaid++;
      keptSays.add(sayIdx);
      const text = String(b.say!.text).trim();
      const id = `l${lineId++}`;
      const dur = +((vclip?.duration ?? estimateDuration(text)) / speechRate).toFixed(2);
      const st0 = Math.max(t, busyUntil + 0.25);
      const st = Math.max(st0, lastShot ? lastShot.notBefore : -1e9, sayBusy + 0.25); // after its screen, never over the last line
      lines.push(ph ? { ...ph, id, dur, p: b.say!.p || 2 } : { id, text, speak: speakText(text), dur, p: b.say!.p || 2, audio: b.say!.thought ? null : vclip?.file || null, ...(b.say!.thought ? { thought: true } : {}), ...(b.say!.scene ? { scene: b.say!.scene, ...(b.say!.tod ? { tod: b.say!.tod } : {}) } : {}) });
      if (b.say!.thought) lastThought = t;
      if (ph?.phrase && filler?.(ph.phrase)) lastFiller = t;
      // idle: a mutter in a wait (the page's camera may keep looking around); any other line is
      // about the screen and holds the eyes on it
      push(st, 'say', { line: id, dur, ...(idleBeat ? { idle: true } : {}) });
      if (on != null && whenStart) screenFree = Math.max(screenFree, st + dur + 0.3); // a run-up: the result waits for it
      busyUntil = st0 + dur; end = Math.max(end, busyUntil); lastSayEnd = busyUntil; if (!b.say!.thought) speechTotal += dur; sayBusy = st + dur;
      lineHold = Math.max(lineHold, st + Math.min(dur + 0.3, PACE.sayHold));
      screenFree = Math.max(screenFree, lineHold); // the screen stays put while the dev talks about it
    }
    return end;
  }

  // one directed chunk; startAt = earliest timeline time (live: "now")
  // raw: live screen actions that land "now", even mid-line (the laptop queues its own animations)
  // react: live director beats — land as soon as the model answers, only not over the last line
  function addChunk(c: Chunk, beatsIn: Beat[], { startAt = 0, raw = false, react = false, work = false } = {}): number {
    const evSet = new Set(c.events.map(e => e.n));
    atWork = work; // a line said while the agent works with nothing new on screen: about the work, not a wait
    curChunk = liveRawOf(raw, react) ? null : evSet;
    const start = raw ? startAt : react ? Math.max(startAt, busyUntil - 1.0) : Math.max(cursor, startAt, busyUntil - 1.0);
    for (const e of c.events) {
      const key = `${e.kind === 'tool_call' || e.kind === 'tool_result' ? 't' : 's'}:${(e as { id?: string | null }).id}`;
      // (live lays a chunk out twice, its screens at once and the narrator's beats after: the first time counts)
      if ((e.kind === 'tool_call' || e.kind === 'subagent_start') && !flight.has(key)) flight.set(key, { at: start, st: e.t });
      if (e.kind === 'tool_result' || e.kind === 'subagent_end') flight.delete(key);
      // the turn is over (a final reply): nothing of it still runs in the foreground; a helper left running is the boss's wait
      if (e.kind === 'turn_end' || e.kind === 'agent_final') flight.clear();
    }
    liveRaw = raw || react; // live screen actions show results as they come (no replayed waits)
    // live: the events are already here, so a chunk's real span (which an event read late from long ago can blow up
    // to days) never moves the timeline ahead of now by more than a moment
    const span = (dt: number) => (liveRaw ? Math.max(0, Math.min(dt, LIVE_SPAN)) : dt);
    let end = start + span(c.t1 - c.t0);
    let lastT = start;
    // a run-up (anchored to the start of an event) goes before the beat that shows that event
    const showsAt = new Map<number, number>();
    for (const b of beatsIn || []) for (const tool of b.screen ?? []) { const r = refOf(tool); if (r != null) { showsAt.set(r, Math.min(showsAt.get(r) ?? 1e9, +b.at || 0)); const pr = pairOf(byN[r]); if (pr != null) showsAt.set(pr, Math.min(showsAt.get(pr) ?? 1e9, +b.at || 0)); } }
    const order = (b: Beat) => (b.on != null && b.when === 'start' && showsAt.has(Number(b.on)) ? Math.min(+b.at || 0, showsAt.get(Number(b.on))! - 0.01) : +b.at || 0);
    const beats = skipDetours((beatsIn || []).slice().sort((a, b) => order(a) - order(b)));
    // a line anchored after an event that isn't on screen yet waits for the beats that show it
    const later: Beat[] = [];
    for (const b of beats) {
      if (b.on != null && b.when !== 'start' && !landAt.has(Number(b.on)) && !b.screen?.length) { later.push(b); continue; }
      const t = Math.max(lastT, start + Math.max(0, Math.min(+b.at || 0, span(c.t1 - c.t0) + 6)));
      end = Math.max(end, addBeat(t, b, evSet)); lastT = t + 0.12;
    }
    // safety net: must-show events the director skipped
    for (const e of c.events) {
      if (!mustShow(e) || shownEvents.has(e.n)) continue;
      const t = start + span(e.t - c.t0);
      const tool = defaultTool(e); if (!tool) continue;
      end = Math.max(end, addBeat(Math.max(t, lastT), { at: 0, screen: [tool], ...(e.kind === 'user_msg' ? { sfx: 'ping' } : e.kind === 'tool_result' ? { sfx: 'error' } : {}) }, evSet));
    }
    for (const b of later) {
      // its event landed (above), or never shows: then the event's own time in the chunk
      const e = byN[Number(b.on)], t = landAt.has(Number(b.on)) ? lastT : Math.max(lastT, start + (e ? span(Math.max(0, e.t - c.t0)) : +b.at || 0));
      end = Math.max(end, addBeat(t, b, evSet)); lastT = t + 0.12;
    }
    cursor = Math.max(cursor, end + 0.6);
    return end;
  }
  // a wait: idle beats squeezed into a few seconds (replay) or played as they come (live)
  function addIdle(c: { t1: number; events?: ChunkEvent[] }, idleBeats: Beat[] | undefined, realWait: number, { startAt = 0, compress = true } = {}): number {
    // the dev mirrors the agent. The agent at work (thinking, a tool, a colleague): the dev is at work too; a replay
    // compresses a long stretch (the screen shows the run), never into idling. The agent replied (or asked): the
    // dev waits for the boss, and that is the idle: the room, the looking around, maybe a mutter
    const lastKind = [...(c.events || [])].reverse().find(e => e.kind !== 'turn_end')?.kind;
    const onBoss = lastKind === 'agent_final' || lastKind === 'question';
    if (!onBoss) {
      if (compress && realWait > 2) cursor += Math.min(workPace[1], Math.max(1, realWait * workPace[0])); // a minute of work: a few seconds
      return cursor;
    }
    // replay: the wait on the boss plays 20–30 s even when the boss was quick (a beat to breathe); live: as long as it is
    const target = !compress ? realWait : Math.min(bossWait[1], Math.max(bossWait[0], realWait));
    if (!idleBeats?.length) {
      if (!compress && realWait <= 8) return cursor;
      const s0 = Math.max(cursor, startAt, busyUntil + 0.3);
      push(s0, 'idle', { realWait: Math.round(realWait), dur: +target.toFixed(1) });
      cursor = s0 + target + 0.5;
      return cursor;
    }
    const ib = idleBeats.slice().sort((a, b) => (+a.at || 0) - (+b.at || 0));
    const maxAt = Math.max(...ib.map(b => +b.at || 0), 1);
    const scale = Math.min(1, (target - 2) / maxAt);
    const s0 = Math.max(cursor, startAt, busyUntil + 0.3);
    push(s0, 'idle', { realWait: Math.round(realWait), dur: +target.toFixed(1) });
    let e2 = s0 + target;
    inBossWait = true; idleSaid = 0;
    answered = new Set(ib.map(b => (b.say?.phrase ? phrase?.(b.say.phrase)?.reacts : undefined)).filter((x): x is string => !!x));
    for (const b of ib) e2 = Math.max(e2, addBeat(s0 + (+b.at || 0) * scale, b, new Set()));
    inBossWait = false;
    cursor = e2 + 0.5;
    return cursor;
  }
  function hook() { push(0, 'camera', { shot: 'back', jump: true }); cursor = 2.5; }
  const end = () => Math.max(cursor, busyUntil, sayBusy, screenFree);
  return { addEvents, addChunk, addIdle, hook, end, cues, lines, byN, dropped, keptSays, knocks };
}

/** A persona's line budget (per ~5-minute episode) for a session of this many seconds: it grows with the square root (a long session talks less per minute). */
export const episodeLines = (perEpisode: number, seconds: number): number => Math.max(1, Math.round(perEpisode * (seconds < 300 ? Math.max(0.2, seconds / 300) : Math.sqrt(seconds / 300))));

/** A directed script + its events → a timeline the page plays (the demo and replays). */
export function compile(eventsDoc: { events: Event[] }, script: Script, { voice = {}, label = '', log = () => {}, phrase, improv = true, moments, needs, reactive, bossWait, workPace, resultWait, maxUses, replaySeconds = REPLAY_SECONDS }: { voice?: VoiceMap; /** Room events with an answer. */ reactive?: Set<string>; /** A line's presuppositions. */ needs?: (phraseId: string) => string[] | undefined; /** One line's plays per episode. */ maxUses?: number; /** A working stretch's compression (demo: tighter). */ workPace?: [number, number]; /** The longest "running…" before a result (demo: shorter). */ resultWait?: number; /** A prepared line's moments (causality). */ moments?: (phraseId: string) => string[] | undefined; /** The replay's waits on the boss (demo: shorter). */ bossWait?: [number, number]; /** The length the replay is told in (its line budget). */ replaySeconds?: number; /** Off: only prepared lines play (Repertoire). */ improv?: boolean; label?: string; log?: (m: string) => void; /** Reviewed lines by id (the phrase library). */ phrase?: TimelineOptions['phrase'] } = {}): Timeline & { dropped: LiveTimeline['dropped'] } {
  const events = eventsDoc.events;
  const pm = personaMeta(script.persona || DEFAULT_PERSONA);
  const speechRate = Object.keys(voice).length ? Number(pm.speechRate || 1) : 1;
  const chunks = chunk(events);
  const scriptChunks = new Map((script.chunks || []).map(c => [c.i, c]));
  const idles = new Map((script.idles || []).map(x => [x.after, x]));
  // pass 1 decides the lines on the short-wait clock (the speech budget and spacing the scripts
  // were directed for); pass 2 lays out long, calm waits on the boss and keeps exactly those lines
  // the persona's line budget is for a ~5-minute episode: a longer session gets proportionally more
  const maxLines = episodeLines(pm.maxLines, Math.min(chunks[chunks.length - 1]?.t1 ?? 0, replaySeconds));
  const run = (opts: TimelineOptions) => {
    const tl = createTimeline(events, { voice, phrase, improv, moments, needs, reactive, bossWait, workPace, resultWait, maxUses, speech: pm.speech, maxLines, figures: pm.figures !== 'off', speechRate, ...opts });
    tl.hook(); // the opening: the room, a beat before the first ping
    for (const c of chunks) {
      tl.addChunk(c, scriptChunks.get(c.i)?.beats || []);
      const next = chunks[c.i + 1];
      tl.addIdle(c, idles.get(c.i)?.beats, next ? next.t0 - c.t1 : 0);
    }
    return tl;
  };
  const first = run({});
  // knocks: only in a wait on the boss (the dev can turn to the door), at most one per COOLDOWN.knock,
  // and the ones a line answers within 4 s first ("Nobody knocks for me" needs its knock)
  const answered = (k: { t: number }) => first.cues.some(c => c.type === 'say' && c.t >= k.t && c.t < k.t + 4);
  const keepKnocks = new Set<number>();
  for (const k of first.knocks.filter(k => k.bossWait).sort((a, b) => (Number(answered(b)) - Number(answered(a))) || a.t - b.t)) {
    if (first.knocks.filter(x => keepKnocks.has(x.i)).every(x => Math.abs(x.t - k.t) >= COOLDOWN.knock!)) keepKnocks.add(k.i);
  }
  const tl = run({ keepSays: first.keptSays, keepKnocks });
  tl.dropped.push(...first.dropped);
  const cues = tl.cues.sort((a, b) => a.t - b.t);
  const dur = new Map(tl.lines.map(l => [l.id, l.dur || 0]));
  // a few quiet seconds after the last voice or sound has finished; then the page goes back to the menu
  const duration = +(Math.max(soundsEnd(cues, (c) => (c.type === 'say' ? (c.dur || dur.get(c.line) || 0) : 0)), (cues.at(-1)?.t ?? 0) + 2.5) + END_HOLD).toFixed(2);
  cues.push({ t: +(duration - 0.01).toFixed(2), type: 'end' });
  if (tl.dropped.length) log(`lint dropped ${tl.dropped.length}: ${tl.dropped.map(d => `[${d.reason}] ${d.text}`).join(' | ')}`);
  return { dropped: tl.dropped, meta: { protocol: TIMELINE_PROTOCOL, label, model: script.model, persona: script.persona || DEFAULT_PERSONA, speechRate, duration: +duration.toFixed(2), createdAt: new Date().toISOString() }, lines: tl.lines, cues };
}
