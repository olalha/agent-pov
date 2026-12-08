// The director's prompt: a static, cacheable prefix (bible + tools + rules + examples) and a small
// per-call tail (state + the chunk).
import { readFileSync, existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { BossPronoun, Persona, PersonaMeta } from '../types/persona.ts';
import type { DirectorState } from '../types/director.ts';
import { shapeReading, soundReading, targetReading } from './shapes.ts';
import { roomSays } from '../shared/room-facts.ts';
import { DEFAULT_PERSONA, personaId } from '../shared/persona-id.ts';
import { SCREEN_TOOLS, REPERTOIRE_RULES, EXAMPLES_REPERTOIRE, LIVE_LAPTOP, IMPROV_RULES, HOW_IT_SOUNDS, DELIVERY_PLAIN, DELIVERY_TAGS, OUTPUT_LIVE, OUTPUT_REPLAY, EXAMPLES_IMPROV, EXAMPLES_IMPROV_CLEAN } from './prompt-text.ts';

/** The rooms a viewer can watch in (src/config/rooms.json): what the dev may mention when the room is given. */
export const ROOM_INFO: Record<string, { name: string; about: string }> = JSON.parse(readFileSync(new URL('../config/rooms.json', import.meta.url), 'utf8'));
const LIGHT: Record<string, string> = { dawn: 'dawn, first light', day: 'daytime', evening: 'evening', night: 'night, dark outside' };
/** The room the viewers see, as a state line (live Improv only; '' when unknown or the viewers' rooms differ). */
export function roomSeen(room: { scene: string; tod: string } | null | undefined): string {
  const r = room ? ROOM_INFO[room.scene] : null;
  if (!r) return '';
  return `the room the viewer sees: ${r.name} (${r.about}); the light: ${LIGHT[room!.tod] ?? room!.tod}. Mention it only where it fits, a few times a watch; that line carries "room": true\n`;
}

export const PERSONAS_DIR = fileURLToPath(new URL('./personas/', import.meta.url));
export { DEFAULT_PERSONA, personaId };

/** The personas on disk, by id (a file name of lower-case letters). */
export function personaIds(dir = PERSONAS_DIR): string[] {
  try { return readdirSync(dir).filter(f => /^[a-z]+\.md$/.test(f)).map(f => f.slice(0, -3)).sort(); } catch { return []; }
}
export const personaOk = (id: unknown, dir = PERSONAS_DIR): id is string => typeof id === 'string' && /^[a-z]+$/.test(id) && existsSync(join(dir, `${personaId(id)}.md`));

/**
 * Front matter: voice, speechRate, swearing, speech (share of the runtime), maxLines, figures, and
 * frame/tone (the opening's "a comedy" / "Funny and a bit bleak" for personas that aren't).
 */
export function parsePersona(id: string, raw: string): Persona {
  const m = raw.match(/^---\n([\s\S]*?)\n---/);
  const meta: Record<string, unknown> = { speech: 0.3, maxLines: 26, swearing: 'on', voice: null };
  for (const line of (m ? m[1]!.split('\n') : [])) {
    const kv = line.replace(/#.*$/, '').match(/^(\w+):\s*(.+?)\s*$/); if (!kv) continue;
    meta[kv[1]!] = /^[\d.]+$/.test(kv[2]!) ? Number(kv[2]) : kv[2];
  }
  return { id, meta: meta as unknown as PersonaMeta, bible: raw.replace(/^---[\s\S]*?---\n/, '') };
}

export function loadPersona(id = DEFAULT_PERSONA, dir = PERSONAS_DIR): Persona {
  id = personaId(id);
  const p = join(dir, `${id}.md`);
  if (!existsSync(p)) throw new Error(`unknown persona ${id}`);
  return parsePersona(id, readFileSync(p, 'utf8'));
}
export function personaMeta(id = DEFAULT_PERSONA, dir = PERSONAS_DIR): PersonaMeta {
  try { return loadPersona(id, dir).meta; } catch { return { speech: 0.3, maxLines: 26, swearing: 'on', voice: null }; }
}

export const DEFAULT_BOSS: BossPronoun = 'the boss';
const BOSS_RULE: Record<BossPronoun, string> = {
  he: 'Refer to the boss as "he" ("him", "his") or as "the boss".',
  she: 'Refer to the boss as "she" ("her") or as "the boss".',
  they: 'Refer to the boss as "they" ("them", "their") or as "the boss"; never "he" or "she".',
  'the boss': 'Refer to the boss as "the boss", or use no pronoun at all; never "he", "she" or "they".',
};
/** The boss's pronoun as a prompt rule. It overrides the bible's and the examples' wording. */
export function bossRule(boss: BossPronoun = DEFAULT_BOSS): string {
  return `\n## The boss\n- ${BOSS_RULE[boss] ?? BOSS_RULE[DEFAULT_BOSS]} This overrides any pronoun the bible or the examples use for the boss.\n`;
}

/** Repertoire: only prepared, reviewed lines (Improv off). Improv: the narrator may also write new lines. */
export type LineMode = 'repertoire' | 'improv';
/** The share of spoken lines written live, per speech step (the middle steps' live-line budget refills at this rate). */
export const LIVE_SHARE: Record<string, number> = { repertoire: 0, 'mostly-repertoire': 0.3, 'mostly-improv': 0.67, improv: 1 };
/** How the lines mix when the narrator may write (the speech source's middle steps); said in its brief. */
export const SPEECH_MIX: Record<string, string> = {
  'mostly-repertoire': `\n## Where your lines come from\nMostly your repertoire (the recorded lines in the state): take one whenever it fits the moment, as\n{"on": <#n>, "say": {"phrase": "<id>"}}. When you write a line, add the closest recording as "alt"\n({"say": {"text": "…", "alt": "<id>"}}): it plays instead when no live line is left. A line of your own costs a live voice: the state says how many you have ("live lines available"). Spend one only where no recording\nfits and the moment deserves it: a specific event, a callback, a big reaction. Never on what a recording already\nsays, never on a hum or an "okay" (the repertoire has those).\n`,
  'mostly-improv': `\n## Where your lines come from\nMostly your own words, written for this moment; about one line in three is a recording from your repertoire,\n{"on": <#n>, "say": {"phrase": "<id>"}} (the state's "live lines available" says when it is a recording's turn: at 0,\nuse one, or stay silent). Every line you write carries the closest recording as "alt" ({"say": {"text": "…",\n"alt": "<id>"}}): when no live line is left, it plays instead. Plan the mix so it reads as ONE person: a recording is a\nquick stock reaction (a groan at red, a small yes at green, a sigh at another change, a crash-out at the peak), so\nspend recordings on exactly those moments and keep your live lines for what only words about THIS moment can do (a\nname, the boss's words, a callback, the thread). Never a recording that changes the subject of the line before it,\nnever two lines on one moment.\n`,
  improv: '',
};

/** The bible's character sections only (who, the arc, the set): in the Repertoire nobody writes lines, so the
 *  writing advice (how they talk, tags, example lines) stays out. */
export function characterOf(bible: string): string {
  const parts = bible.split(/(?=^## )/m);
  return parts.filter((x, i) => i === 0 || /^## (Who|The comic engine|The episode arc|The set)/.test(x)).join('').trimEnd() + '\n';
}
/** The bible for a narrator that writes: its audio-tag section only when the voice reads tags. */
export function bibleFor(bible: string, tags: boolean): string {
  return tags ? bible : bible.split(/(?=^## )/m).filter(x => !/^## Audio tags/.test(x)).join('');
}

export interface PrefixOptions {
  boss?: BossPronoun; mode?: LineMode;
  /** The speech source when the narrator may write (its middle steps say how the lines mix). */
  mix?: string;
  /** The voice's model performs [audio tags] (voice.ts performsCues); otherwise the delivery is carried by words and punctuation. */
  tags?: boolean;
  /** Live: the laptop shows every move by itself and the narrator only voices; offline it also directs the screen. */
  live?: boolean;
}

export function prefix(persona: string | Persona = DEFAULT_PERSONA, { boss = DEFAULT_BOSS, mode = 'improv', mix = '', tags = false, live = false }: PrefixOptions = {}): string {
  const p = typeof persona === 'string' ? loadPersona(persona) : persona;
  const meta = p.meta;
  // Repertoire (Improv off): its own prompt, written as one piece (prompt-text.ts REPERTOIRE_RULES)
  if (mode === 'repertoire') return `You direct ${meta.frame || 'a comedy'}: a coding agent's real work session, seen through the eyes of a developer at
a laptop (the character below). You receive the session in small chunks of events (each with an id, #n) and decide what
the laptop shows, which line the developer says and exactly when, and what happens in the room. Every line is a recording
made for this character: you choose from "your repertoire" in the state and never write words of your own.
${meta.tone || 'Funny and a bit bleak; never a tutorial.'}

${characterOf(p.bible)}${bossRule(boss)}
${SCREEN_TOOLS}
${REPERTOIRE_RULES}
${EXAMPLES_REPERTOIRE}`;
  const step = mix && mix !== 'improv' ? 'mixed' : 'improv';
  return `You are the voice of ${meta.frame || 'a comedy'}: a coding agent's real work session, shown as a developer at a laptop (the
character in the bible below). You receive the session as it happens, in small chunks of events (each with an id, #n),
and decide whether the dev says something about it, and what. ${meta.tone || 'Funny and a bit bleak; never a tutorial.'}

${bibleFor(p.bible, tags)}${bossRule(boss)}
${live ? LIVE_LAPTOP : `\n${SCREEN_TOOLS}\n`}
${IMPROV_RULES}${SPEECH_MIX[mix] ?? ''}${HOW_IT_SOUNDS[step]}${tags ? DELIVERY_TAGS : DELIVERY_PLAIN}${live ? OUTPUT_LIVE : OUTPUT_REPLAY}
${meta.swearing === 'off' ? EXAMPLES_IMPROV_CLEAN : EXAMPLES_IMPROV}`;
}

/** The viewer's time of day, when known: context for the mood, never a fact to state. */
const timeOfDay = (state: DirectorState): string => state.timeOfDay ? `viewer's time of day: ${state.timeOfDay} (mood only: lines never name a time or a time of day)\n` : '';

export interface ChunkInfo { i: number | string; duration: number; waitAfter: number; maxLines: number; /** About how many lines a whole ~5-minute episode has (the persona's budget). */ episodeLines?: number; /** Where this chunk sits in a whole recorded session (offline), e.g. "40 % in". */ progress?: string; /** What is in flight, what just happened, the time, the mood (situation.ts). */ situation?: string; /** Repertoire: the state laid out for choosing prepared lines. */ mode?: LineMode; /** Session seconds at the end of the chunk (for the room's times). */ now?: number; /** The real moments of this watch (situation.ts momentsLog), for callbacks. */ moments?: string[]; /** The middle speech steps: written lines the narrator may still spend now (null: no budget). */ liveBudget?: number | null; /** Seconds since the watch started. */ watching?: number; /** Setups, visible repeats and the long-stretch reading (material.ts), pre-rendered. */ material?: string; /** The room the viewers see (roomSeen), pre-rendered. */ room?: string }

/** The reviewed lines the narrator may choose (src/shared/phrases.ts catalogue), as a state section. */
const reviewedLines = (reviewed: string, state?: DirectorState): string => reviewed
  ? `your repertoire (say {"phrase": "<id>"} to use one; • to ••• is how big a line is):\n${markSaid(reviewed, state?.said, state?.maxUses ?? 2)}\nsaid lately (don't use these again yet; silence beats a repeat): ${state?.said?.length ? state.said.slice(-20).map(id => (state?.uses?.[id] ?? 1) > 1 ? `${id} (×${state!.uses![id]})` : id).join(', ') : '(nothing yet)'}\nlines so far: ${Object.values(state?.uses ?? {}).reduce((a, b) => a + b, 0)}\n`
  : '';

/** The lines used lately, marked where the narrator reads its repertoire (more noticeable than a list of ids). */
const markSaid = (reviewed: string, said: string[] = [], maxUses = 2): string => {
  const recent = new Set(said.slice(-20)), count = new Map<string, number>();
  for (const id of said) count.set(id, (count.get(id) ?? 0) + 1);
  if (!count.size) return reviewed;
  // a category line is "<title>: <entry> | <entry> | …"; an entry starts with its id
  return reviewed.split('\n').map(line => {
    const at = line.indexOf(': '); if (at < 0) return line;
    const entries = line.slice(at + 2).split(' | ').filter(e => (count.get(/^([a-z]\d+-\d+c?) /.exec(e)?.[1] ?? '') ?? 0) < maxUses)
      .map(e => { const id = /^([a-z]\d+-\d+c?) /.exec(e)?.[1] ?? ''; return count.has(id) ? e.replace(id, `${id} (used ${count.get(id)}×${recent.has(id) ? ', lately' : ''})`) : e; });
    return entries.length ? `${line.slice(0, at)}: ${entries.join(' | ')}` : `${line.slice(0, at)}: (all used: say nothing rather than repeat)`;
  }).join('\n');
};

/** When the room last changed (a can, a smoke, a room event), as a line for the state. */
const roomTimes = (state: DirectorState, now?: number): string => {
  if (now == null) return '';
  const ks = Object.entries(state.roomAt ?? {});
  return `room events you caused: ${ks.length ? ks.map(([k, t]) => `${roomSays(k)}${roomSays(k) !== k ? ` (${k})` : ''} ${Math.max(0, Math.round((now - t) / 60))} min ago`).join(', ') : 'none yet'} (minutes apart, never a tic)\n`;
};

const ago = (s: number) => (s < 90 ? `${Math.max(0, Math.round(s))} s ago` : `${Math.round(s / 60)} min ago`);
/** The narrator's own memory of this watch: when it last spoke, how much, its lines (with how long ago), the thread
 *  and its running jokes, and the real moments a callback may use. */
function memory(state: DirectorState, now: number | undefined, c: { moments?: string[]; liveBudget?: number | null; watching?: number }): string {
  const recent = state.recent ?? [];
  const last = now != null && state.lastLineAt != null ? ago(now - state.lastLineAt) : 'none yet';
  const ten = now != null ? recent.filter(l => now - l.t <= 600).length : recent.length;
  const lines = recent.slice(-8).map(l => `${now != null ? `(${ago(now - l.t)}) ` : ''}"${l.text}"`).join(' ');
  // a reading of the pace, not a rule: long quiet while things happen, or a lot of talk
  const quietFor = now != null ? now - (state.lastLineAt ?? (recent[0]?.t ?? now - (c.watching ?? 0))) : 0;
  const sinceLast = now != null && state.lastLineAt != null ? now - state.lastLineAt : Infinity;
  const pace = sinceLast < 20 ? ` (you spoke ${Math.round(sinceLast)} s ago: let it breathe unless this is BIG)` : ten >= 20 ? ' (that is a lot of talk: only big moments now)'
    : quietFor >= 120 && (c.watching ?? 0) >= 60 ? ' (quiet for a while: the viewer is waiting for the dev; find the joke in what is here now)' : '';
  const budget = c.liveBudget == null ? '' : c.liveBudget > 0 ? ` · live lines available: ${c.liveBudget}` : ' · live lines available: 0 (now a recording from your repertoire, {"phrase": "<id>"}, or silence: a written line would be dropped)';
  return `your last line: ${last} · lines in the last 10 min: ${ten}${pace}${budget}
earlier in this watch (real moments, for callbacks): ${c.moments?.length ? c.moments.join('; ') : '(nothing yet)'}
thread: ${state.thread || '(none yet)'}${state.plan?.length ? `\nplanned bits (build each one up a notch when its moment comes, pay it off at its payoff, drop one that no longer fits; never forced): ${state.plan.join('; ')}` : ''}
bits: ${bitsNow(state.bits)}
story so far: ${state.summary || '(start of the watch)'}
the boss's current ask: ${state.ask || '(none yet)'}
your last lines (never again, nor their idea, shape or opener): ${lines || '(none yet)'}
${leanedOn(recent.map(l => l.text))}${now != null ? shapeReading(state, now) : ''}${soundReading(recent.map(l => l.text))}${targetReading(state)}`;
}

/** The running jokes, the retired ones (landed three times: "×3" or more in the narrator's own counts) apart. */
function bitsNow(bits: string[] | undefined): string {
  if (!bits?.length) return '(none yet)';
  const used = (b: string) => Number(/×\s*(\d+)/.exec(b)?.[1] ?? 0);
  const live = bits.filter(b => used(b) < 3), done = bits.filter(b => used(b) >= 3);
  return `${live.length ? live.join('; ') : '(none live)'}${done.length ? ` · RETIRED (landed three times, done for this watch): ${done.map(b => b.replace(/\s*×\s*\d+/, '')).join('; ')}` : ''}`;
}

/** Words the last lines lean on (said in two or more of them): a reading of the narrator's habits, to vary. */
const SMALL = new Set(['the', 'a', 'an', 'and', 'or', 'but', 'of', 'to', 'in', 'on', 'it', 'its', 'is', 'that', 'this', 'for', 'with', 'my', 'me', 'you', 'we', 'they', 'i', 'im', 'be', 'was', 'are', 'just', 'not', 'no', 'so', 'at', 'as', 'all', 'one', 'now', 'its', 'dont', 'thats', 'what', 'out', 'up', 'yet', 'if', 'too', 'how', 'our', 'us', 'your', 'got', 'get', 'boss']);
function leanedOn(lines: string[]): string {
  const n = new Map<string, number>();
  for (const l of lines.slice(-10)) for (const w of new Set(l.toLowerCase().replace(/[’']/g, '').split(/[^a-z]+/).filter(w => w.length > 2 && !SMALL.has(w)))) n.set(w, (n.get(w) ?? 0) + 1);
  const top = [...n.entries()].filter(([, c]) => c >= 3).sort((a, b) => b[1] - a[1]).slice(0, 4);
  // the first and the last word of the last six lines: a tic shows there first ("Oh…", "… lovely.")
  const edge = (pick: (ws: string[]) => string | undefined) => { const c = new Map<string, number>(); for (const l of lines.slice(-6)) { const w = pick(l.toLowerCase().replace(/[’']/g, '').split(/[^a-z]+/).filter(Boolean)); if (w) c.set(w, (c.get(w) ?? 0) + 1); } return [...c.entries()].filter(([, k]) => k >= 2).map(([w, k]) => `${w} ×${k}`); };
  const starts = edge(ws => ws[0]), ends = edge(ws => ws.at(-1));
  return `${top.length ? `words your last lines lean on (find others): ${top.map(([w, c]) => `${w} ×${c}`).join(', ')}\n` : ''}${starts.length || ends.length ? `a tic in your last lines (vary it): ${[...starts.map(x => `starts with ${x}`), ...ends.map(x => `ends with ${x}`)].join(', ')}\n` : ''}`;
}

export function tail(state: DirectorState, chunkText: string, chunkInfo: ChunkInfo, reviewed = ''): string {
  if (chunkInfo.mode === 'repertoire') return tailRepertoire(state, chunkText, chunkInfo, reviewed);
  const c = chunkInfo;
  return `## State
${c.situation ?? ''}${c.room ? c.room : timeOfDay(state)}${memory(state, c.now, c)}${c.material ?? ''}${reviewedLines(reviewed, state)}
## Now: chunk ${c.i} (${c.duration.toFixed(1)} s of real time${c.waitAfter ? `; then ${c.waitAfter.toFixed(0)} s of WAITING` : ''})
${chunkText}

A line about one of these events (with "on"), or silence. JSON only.`;
}

/** A wait as it stands: when it is (session seconds, for the room's times) and what the dev already said in it. */
export interface WaitSoFar { now?: number; said?: string[]; moments?: string[]; /** Setups, visible repeats (material.ts), pre-rendered. */ material?: string; /** The room the viewers see (roomSeen), pre-rendered. */ room?: string }
/** What the dev already said in this wait: the narrator says something new, or nothing. */
const saidInWait = (w: WaitSoFar): string => w.said?.length
  ? `already said in this wait: ${w.said.map(l => `"${l}"`).join(' ')} (none of these again, nor their topic: something new, or no line at all)\n`
  : '';

export const IDLE_TASK = (state: DirectorState, seconds: number, reviewed = '', mode: LineMode = 'improv', sit = '', wait = '', w: WaitSoFar = {}): string => mode === 'repertoire' ? IDLE_REPERTOIRE(state, seconds, reviewed, sit, wait, w) : `## State
${sit}${w.room ? w.room : timeOfDay(state)}${state.room ? `in the room lately (not on screen): ${state.room}
` : ''}${roomTimes(state, w.now)}${memory(state, w.now, { moments: w.moments })}${w.material ?? ''}${saidInWait(w)}${reviewedLines(reviewed, state)}
## A wait: the dev is WAITING for ${seconds.toFixed(0)} s: ${wait || "the boss hasn't answered yet"}.
The agent's turn is over; the dev leans back. A person here stews on the boss's silence, the job, the thread, their
life, or reacts to the room; or says nothing. At most ONE line, about something new. You may make one room event
happen ("event": "knock" | "sneeze" | "mosquito" | "phone" | "coffee") if none of its kind happened for several
minutes, and react to it a beat later. A knock means someone IS there. "at" is seconds from the start of the wait.
JSON only: {"note": "…", "beats": [{"at": …, "say": {"text": "…", "p": 1|2|3}} | {"at": …, "event": "…"}]}.`;

/** Quiet at work: nothing new on screen for a while (a long run, the agent thinking): a hum, a run-up, or nothing. */
export const STILL_TASK = (state: DirectorState, seconds: number, sit = '', what = '', w: WaitSoFar = {}): string => `## State
${sit}${w.room ? w.room : timeOfDay(state)}${memory(state, w.now, { moments: w.moments })}${w.material ?? ''}${saidInWait(w)}
## Quiet at work: nothing new on screen for ${seconds.toFixed(0)} s while ${what || 'the agent thinks'}.
The dev is still at it, eyes on the laptop. Only with a real hook: what is running and how long it has taken, or the
thread you are on. A person here might mutter at the wait or hope at it, in a few words; or say nothing (often).
Never a vague "still thinking", never a report.
JSON only: {"note": "…", "beats": [{"at": 0, "say": {"text": "…", "p": 1}}]} or {"note": "…", "beats": []}.`;

/** A wait, in Repertoire: the room and the eyes carry it; a line or an event only now and then. */
const IDLE_REPERTOIRE = (state: DirectorState, seconds: number, reviewed: string, sit = '', wait = '', w: WaitSoFar = {}): string => `## State
${sit}${timeOfDay(state)}story so far: ${state.summary}
boss's current ask: ${state.ask}
stress ${state.stress.toFixed(2)}, fatigue ${state.fatigue.toFixed(2)}
${state.room ? `in the room lately (not on screen): ${state.room}
` : ''}${roomTimes(state, w.now)}${saidInWait(w)}${reviewedLines(reviewed, state)}
## Idle: the dev is WAITING for ${seconds.toFixed(0)} s: ${wait || "the boss hasn't answered yet"}.
The dev never leaves the desk; the room and the looking around carry the wait. Make 1–3 beats across those seconds:
lean back, look somewhere. Most waits pass in silence: AT MOST one line, and only if it fits this wait and this point
in the session (no tiredness early on; an unused line, never a repeat). A room event only if none of its kind happened
for several minutes, then maybe its reaction a beat later. A knock means someone IS there. "at" is seconds from the
start of the wait. JSON only: {"beats":[...]}.`;

/** The state in the Repertoire, each call: what is going on, the story, the room, the lines, then the chunk. */
function tailRepertoire(state: DirectorState, chunkText: string, c: ChunkInfo, reviewed: string): string {
  const quiet = state.lastLineAt != null && c.now != null ? Math.round((c.now - state.lastLineAt) / 60 * 10) / 10 : null;
  const ten = c.now != null ? (state.recent ?? []).filter(l => c.now! - l.t <= 600).length : null;
  return `## State
${c.situation ?? ''}${quiet != null ? `your last line was ${quiet} min ago${ten != null ? `; lines in the last 10 min: ${ten}` : ''}\n` : ''}${state.thoughtAt != null && c.now != null ? `your last written thought: ${Math.round((c.now - state.thoughtAt) / 60 * 10) / 10} min ago\n` : ''}${timeOfDay(state)}story so far: ${state.summary || '(start of the episode)'}
the boss's current ask: ${state.ask || '(none yet)'}
${c.moments?.length ? `earlier in this watch: ${c.moments.join('; ')}\n` : ''}${state.gags.length ? `running gags: ${state.gags.join('; ')}\n` : ''}${state.room ? `in the room lately (not on screen): ${state.room}\n` : ''}${roomTimes(state, c.now)}${reviewedLines(reviewed, state)}
## Chunk ${c.i} (${c.duration.toFixed(1)} s of real time${c.progress ? `; ${c.progress} the session` : ''}${c.waitAfter ? `; then ${c.waitAfter.toFixed(0)} s of WAITING` : ''})
${chunkText}

Direct this chunk: at most ${c.maxLines} line(s)${c.episodeLines ? ` (this whole recording has about ${c.episodeLines}; you have used ${state.said?.length ?? 0}; most chunks have none)` : ' (in a busy stretch about one every 30–60 s when one fits; in waits mostly none)'}.${state.said?.length ? ` Not one of these again yet: ${state.said.slice(-20).join(', ')}.` : ''} JSON only.`;
}
