// The normalised, redacted event stream that every harness reader produces (Claude Code, Codex,
// OpenCode). No meaning is added here: that is the director's job. Shapes follow ACP's
// session/update loosely, so an ACP feed could replace a reader later.

/** What a tool call does, as the screen and the director see it. */
export type ToolKind = 'read' | 'edit' | 'execute' | 'search' | 'fetch' | 'think' | 'delegate' | 'ask' | 'other';

interface EventBase {
  /** Stable identity (row id + block), so a live follower sends each event once. */
  key: string;
  /** Seconds since the session's first boss message. */
  t: number;
  /** Index in the whole stream, set by the chunker and the timeline (the director refers to it). */
  n?: number;
  /** A short chat-style line for messages (from the summariser), when there is one. */
  summary?: string;
}

/** The boss (the human) writes. midTask: typed while the agent was working. */
export interface UserMsg extends EventBase { kind: 'user_msg'; text: string; midTask?: boolean }
/** The agent's own note between tool calls (never shown on screen). */
export interface AgentText extends EventBase { kind: 'agent_text'; text: string; full?: string }
/** The last note of a turn: the reply to the boss. */
export interface AgentFinal extends EventBase { kind: 'agent_final'; text: string }

/** An edit: the text it replaced and the text it put in (clipped). A whole file written: `old` is empty, `new` its start
 *  (longer than an edit's, so the screen can show its body past the imports), `lines` how long the file really is. */
export interface Diff { path: string; old: string; new: string; lines?: number }
export interface PlanItem { text: string; status?: string }

export interface ToolCall extends EventBase {
  kind: 'tool_call';
  id: string;
  tool: string;
  toolKind: ToolKind;
  title: string;
  locations?: string[];
  diff?: Diff;
  plan?: PlanItem[];
  command?: string;
  /** The agent's own one-line description of a command ("Check the app is healthy"), when the harness has one. */
  desc?: string;
  /** A browser action (Playwright, Claude in Chrome…) in plain words: never the text typed into a page. */
  browse?: Browse;
  /** A message to another agent: who (a key for a stable colleague name, never shown) and its first line. */
  msg?: { to: string; text: string };
}
export interface Browse {
  /** What the dev does, in words: "open", "click", "type into", "take a screenshot"… */
  act: string;
  /** What it acts on: a page, a button's description, a key, a size. */
  target?: string;
  /** The page the browser is on (host and path, never a query). */
  url?: string;
}
export interface ToolResult extends EventBase {
  kind: 'tool_result';
  id: string;
  tool?: string;
  toolKind?: ToolKind;
  ok: boolean;
  /** A short excerpt (≤ 200 characters, whole lines for a command): what the narrator reads. */
  excerpt: string;
  /** A longer one for the screen only (≤ 30 whole lines: real output to scroll by, a test run's tests), when the
   *  output is longer than the excerpt (src/readers/text.ts screenExcerpt). */
  screen?: string;
}
export interface QuestionItem { header?: string; question: string; options: string[] }
export interface Question extends EventBase { kind: 'question'; id: string; questions: QuestionItem[] }
export interface AnswerItem { q: string; a: string }
export interface Answer extends EventBase { kind: 'answer'; id: string; answers: AnswerItem[] }
/** The agent hands a colleague (a subagent) a task. */
export interface SubagentStart extends EventBase { kind: 'subagent_start'; id: string; title: string; excerpt: string }
/** A background colleague started. */
export interface SubagentAck extends EventBase { kind: 'subagent_ack'; id: string; excerpt: string }
export interface SubagentEnd extends EventBase { kind: 'subagent_end'; id: string | null; status?: string; excerpt: string }
export interface TurnEnd extends EventBase { kind: 'turn_end'; pendingSubagents?: number; aborted?: boolean }

export type Event =
  | UserMsg | AgentText | AgentFinal | ToolCall | ToolResult | Question | Answer
  | SubagentStart | SubagentAck | SubagentEnd | TurnEnd;

/** An event with its stream index (inside chunks and timelines). */
export type NEvent = Event & { n: number };

/** What a reader returns for one session: the events so far and when the session started. */
export interface Normalised { events: Event[]; startedAt: string | null }

/** Redaction applied to every text field a reader emits. */
export type Redact = (s: string) => string;

export type Harness = 'claude' | 'codex' | 'opencode';

/**
 * A Reader per harness turns one session on disk into events, incrementally, so a live follower
 * can poll it cheaply. read() never throws on bad rows (they are skipped and reported); it throws
 * an error with code 'GONE' when the session can't be read at all.
 */
export interface Reader {
  harness: Harness;
  path: string;
  read(): Normalised & { changed: boolean };
  /** What to watch for changes (fs.watch); a slow poll is the safety net. */
  watchPath: string;
  close(): void;
}

/** Omit that distributes over a union (a plain Omit of a union keeps only the shared keys). */
export type DistOmit<T, K extends PropertyKey> = T extends unknown ? Omit<T, K> : never;
/** An event before its key is assigned. */
export type UnkeyedEvent<E extends Event = Event> = DistOmit<E, 'key'>;
