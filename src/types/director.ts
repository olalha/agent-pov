// The director's contracts: chunks in, beats out, and the rolling state between calls.
import type { NEvent } from './events.ts';

/**
 * A moment of the session for one director call. A chunk closes on a quiet gap, on a salient
 * event, or at a cap. i is its index ('raw' for a live screen action placed at once).
 */
export interface Chunk {
  i: number | 'raw';
  t0: number;
  t1: number;
  events: ChunkEvent[];
}
/**
 * Live mode places a message only once its chat summary is ready; until then the chunk that shows
 * "typing…" holds a marker in its place (never on screen, never a must-show).
 */
export type PendingMsg = { kind: 'pending_msg'; key: string; t: number; n: number };
export type ChunkEvent = NEvent | PendingMsg;

/** One screen action the director asks for, by event id (#n). Unknown tools are ignored. */
export interface ScreenTool {
  tool: string;
  ev?: number;
  evs?: number[];
  items?: string[];
  title?: string;
  text?: string;
  kind?: string;
  app?: string;
  who?: 'me' | 'boss';
  quiet?: boolean;
  /** think: seconds the agent has been quiet already (the strip's counter starts there). */
  since?: number;
}
/** A line: written (`text`; audio tags such as [sighs] stay in it), or a reviewed one from the phrase library
 *  (`phrase`: its id; compile resolves it). p: 3 = must keep, 1 = droppable. */
export interface Say { text: string; p?: 1 | 2 | 3; phrase?: string; /** A written line's closest recording (the middle speech steps): it plays instead when no live line is left. */ alt?: string;
  /** A live line that mentions the room or its light (the narrator marks it): the room it was written for, so a replay
   *  in another room or light leaves it out. */
  room?: boolean; scene?: string; tod?: string;
  /** A written thought (Repertoire): a caption the dev doesn't say aloud, never voiced. */
  thought?: boolean }
export type RoomChange = Record<string, number | boolean>;
/** What a setup waits for (src/director/material.ts): events the code can detect, or minutes passing. */
export type SetupTrigger = 'tests.run' | 'tests.pass' | 'tests.fail' | 'file.again' | 'command.done' | 'boss.reply' | 'agent.done' | 'colleague.back' | 'minutes' | 'mention';
/** A stake the dev planted about something on screen, and (once it came) its payoff. */
export interface Setup { about: string; bet: string; until: SetupTrigger; minutes?: number; line: string; t: number; n: number; paid?: { what: string; t: number; n?: number }; offered?: number }

/** The director's output per moment: one screen change plus (optionally) a line about it. */
export interface Beat {
  /** Seconds from the chunk (or the wait) start. */
  at: number;
  screen?: ScreenTool[];
  say?: Say;
  camera?: string;
  snap?: boolean;
  sfx?: string;
  room?: RoomChange;
  /** A stake the line plants (Improv; material.ts parseSetup checks it), as the narrator wrote it. */
  setup?: Record<string, unknown>;
  /** A room event the narrator causes (Repertoire): a knock, a fart, the mosquito… The page plays it as the room's own. */
  event?: string;
  /** The event this beat's line answers (#n): the line is placed by that event, not by the clock. */
  on?: number;
  /** 'end' (default): after the event has landed on screen; 'start': before it lands (a run-up; its screen waits). */
  when?: 'start' | 'end';
  /** Seconds after (or the comic pause before) the line, 0–4; default 0.8. */
  pause?: number;
}

/** What a director reply may change in the rolling state. */
export interface Patch {
  /** What the dev is stewing on now. */
  thread?: string;
  /** Running jokes worth a callback (each with its count). */
  bits?: string[];
  summary?: string;
  stress?: number;
  fatigue?: number;
  ask?: string;
  gags?: string[];
}

/** The narrator's memory between stateless calls. */
export interface DirectorState {
  /** How often one prepared line may play in this episode (default 2; a short demo: 1). */
  maxUses?: number;
  /** When the narrator's last line played (session seconds): its presence over a long stretch. */
  lastLineAt?: number;
  summary: string;
  ask: string;
  stress: number;
  fatigue: number;
  gags: string[];
  lines: string[];
  /** The viewer's time of day (morning, afternoon, evening, night) when known: mood only, never a fact for a line (replays play at any hour). */
  timeOfDay?: string;
  /** What happened in the room lately (knocks, people passing, …) with counts and times; '' or absent: nothing. */
  room?: string;
  /** Prepared lines already used (ids, most recent last): the narrator avoids them for a while. */
  said?: string[];
  /** How often each prepared line has been used this session. */
  uses?: Record<string, number>;
  /** What the dev is stewing on now (the narrator keeps it up to date). */
  thread?: string;
  /** Running jokes worth a callback, each with how often used (the narrator's). */
  bits?: string[];
  /** The lines that really played lately (written and prepared), with when (session seconds), oldest first. */
  recent?: Array<{ t: number; text: string }>;
  /** The sentence shapes of the lines that played this watch (src/director/shapes.ts): shape → session seconds. */
  shapes?: Record<string, number[]>;
  /** The planner's running bits (experimental, off by default): each a bit with its build-up and payoff, for the writer to use or not. */
  plan?: string[];
  /** Setups the dev planted, waiting for (or just given) their payoff (material.ts). */
  setups?: Setup[];
  /** The visible repeats' counts at the last call (material.ts tallies), to mark the ones that moved. */
  tallies?: Record<string, number>;
  /** When the dev last said a light line (one the editor heard as a smile; any line without an editor). */
  lightAt?: number;
  /** When the dev last had a written thought (Repertoire; session seconds). */
  thoughtAt?: number;
  /** What the dev's last lines were aimed at (the kind of event each reacted to), newest last. */
  targets?: string[];
  /** When this watch began (session seconds). */
  watchFrom?: number;
  /** When the room last changed, by kind (a can, a smoke, a room event's name): session seconds. */
  roomAt?: Record<string, number>;
}

/** A directed session (offline): one entry per chunk, plus the idle mutters in the waits. */
export interface Script {
  model?: string;
  persona?: string;
  createdAt?: string;
  chunks: Array<{ i: number; t0?: number; t1?: number; beats: Beat[]; error?: string }>;
  idles?: Array<{ after: number; t0?: number; dur?: number; beats: Beat[] }>;
  cost?: number;
}
