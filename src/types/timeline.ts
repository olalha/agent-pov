// The timeline: the same shape for the demo, a replay and live mode (live appends to it).
// The page never sees event ids or calls an API: every cue carries its verbatim content.

/** A spoken line. text keeps the tags for subtitles; speak is what the voice reads. */
export interface Line {
  id: string;
  text: string;
  speak: string;
  /** Seconds, at the persona's speech rate. */
  dur: number;
  p?: number;
  /** A clip URL or file, or null for subtitles only (with parts: the first part's). */
  audio?: string | null;
  /** Split delivery: the line's thoughts as separate clips, each followed by its silence (seconds). A live clip of a
   *  line that swears carries `bleep`: where its swear words are, [start, end] seconds in that clip (a recorded take's
   *  spans are in the phrase library). */
  parts?: Array<{ audio: string; dur: number; gap: number; bleep?: Array<[number, number]> }>;
  /** Bundled clips: the voice that rendered the clip (provenance; one voice per episode, src/shared/voice-mix.ts). */
  voice?: string;
  /** A prepared line (the Repertoire): its library id, so another voice or personality can swap in its own recording. */
  phrase?: string;
  /** A prepared line that answers a room event (a knock, a fart…): it plays only after that event. */
  reacts?: string;
  /** How big a prepared line is, 1–3 (src/shared/phrases.ts intensity): a peak line (3) is what the budget is saved for. */
  strength?: number;
  /** Spoken by another character than the dev (a caller, a voice through the wall): that character keeps a voice of their own. */
  character?: string;
  /** A live line that mentions the room or its light: written for this scene and light, left out in any other. */
  scene?: string; tod?: string;
  /** A written thought (Repertoire): shown as a caption the dev doesn't say aloud, never voiced. */
  thought?: boolean;
  /** A reviewed line that swears: its clean twin (words and recording), for viewers with swearing off. */
  clean?: { text: string; audio: string; dur: number; gainDb?: number };
  /** A prepared line plays this much louder or quieter than its recording (dB): a crash-out above a sigh. */
  gainDb?: number;
}

/** A body line of a shot: [text, kind, extra] (kinds: cmd out bad good add del ctx dim hit file gitM gitA gitD gitU link site). */
export type ShotLine = [string, string] | [string, string, string];

export type AppName = 'chat' | 'term' | 'tests' | 'search' | 'git' | 'editor' | 'browser' | 'files' | 'dm' | 'notes' | 'game' | 'texts' | 'feed' | 'typing' | 'order';

export interface ShotFile { name: string; label?: string; lines: string[] }

/** One condensed view of a tool action: one headline plus a few stylised lines. */
export interface Shot {
  app: AppName;
  head: string;
  ctx?: string;
  /** A command's step in the agent's own words: the window's title (the terminal's headline is these words). */
  title?: string;
  badge?: string | null;
  ok?: boolean | null;
  lines: ShotLine[];
  files?: ShotFile[];
  counts?: { passed: number; failed: number; errors: number; skipped: number; total: number; dots: string };
  url?: string;
  isNew?: boolean;
  plus?: number;
  minus?: number;
  /** A command that wrote a file shows what it wrote first. */
  written?: boolean;
  /** Replay: a tool that ran a while shows "running…" first (compressed seconds, and the real ones). */
  wait?: number;
  waitReal?: number;
  /** Live: a newer routine shot takes over a queued one (its window counts the steps it took over). */
  replace?: boolean;
  /** Steps folded into this shot ("+2 commands"): a counter in the window's title bar, not a line of output. */
  more?: string;
  /** A command while it runs: itself, or in words for an inline script ("python script · edits sea.rs"). */
  cmd?: string;
  /** The files the command names (what it works on), shown while it runs. */
  touches?: string[];
  /** The command's real output, a few dozen lines at most: it scrolls by as the result lands, before the summary. */
  out?: string[];
  /** A test run's tests as the runner listed them ([name, 'pass' | 'fail' | 'skip']): they tick in as the result lands. */
  tests?: Array<[string, string]>;
  /** A file written whole: how long it really is, in lines. */
  fileLines?: number;
  /** A search: the words searched for (highlighted in its hits), and whether case was ignored. */
  match?: string[];
  nocase?: boolean;
  /** A browser step drawn on a page: what was done, to which element, and the page's title once known. */
  page?: { act: string; target?: string; title?: string };
}

interface CueBase { t: number; ev?: number }
export type ScreenCue =
  | (CueBase & Shot & { type: 'shot' })
  | (CueBase & { type: 'chat.boss' | 'notify' | 'chat.reply'; text: string })
  | (CueBase & { type: 'chat.question'; text: string; options: string[] })
  | (CueBase & { type: 'chat.answer'; text: string; picked?: number; quote?: string | null })
  | (CueBase & { type: 'chat.typing' | 'dm.typing'; who: 'me' | 'boss'; quiet?: boolean })
  /** Live, on joining: a message the chat already held (the boss's last ask, the reply after it), there without a sound,
   *  a notification or a change of window. */
  | (CueBase & { type: 'chat.seed'; who: 'me' | 'boss'; text: string })
  | (CueBase & { type: 'colleague.task'; to: string; text: string })
  | (CueBase & { type: 'colleague.report'; from: string; text: string })
  | (CueBase & { type: 'notes'; items: string[] })
  | (CueBase & { type: 'popup'; title: string; text: string; kind: string })
  | (CueBase & { type: 'focus'; app: string })
  /** Live: the agent's turn goes on with nothing running and nothing new: a "thinking…" strip over the window in front,
   *  counting from the agent's last move (`since` seconds before this cue) until the next screen. */
  | (CueBase & { type: 'think'; since: number });

export type OtherCue =
  | (CueBase & { type: 'camera'; shot: string; snap?: boolean; jump?: boolean })
  /** vocal: a voice-like sound; it shares the one voice channel with speech (src/shared/voice-channel.ts). */
  | (CueBase & { type: 'sfx'; name: string; vocal?: boolean })
  /** A room event the narrator caused (a knock, a fart…): the page plays it as the room's own, without its automatic reaction. */
  | (CueBase & { type: 'event'; name: string })
  | (CueBase & { type: 'room' } & Record<string, unknown>)
  /** A line starts; dur is how long it holds the voice channel. */
  | (CueBase & { type: 'say'; line: string; dur: number; idle?: boolean })
  | (CueBase & { type: 'idle'; realWait: number; /** How long the wait plays here (seconds). */ dur?: number })
  /** The personality or the voice changed here (a viewer switched, live or in the demo): the page says so as the
   *  next line plays. Optional: older episodes and the demo files have none. */
  | (CueBase & { type: 'switch'; persona: string; voice: string })
  /** A saved view's last moment: the viewer was still watching here. Nothing plays; the replay runs to it. */
  | (CueBase & { type: 'watched' })
  | (CueBase & { type: 'end' });

export type Cue = ScreenCue | OtherCue;

export interface TimelineMeta {
  /** The episode protocol's version (src/shared/timeline-check.ts). */
  protocol?: number;
  label?: string;
  model?: string;
  persona: string;
  voice?: string;
  harness?: string;
  speechRate?: number;
  /** Older timelines only, unused: the room always shows the viewer's own time. */
  startClock?: string;
  duration: number;
  replay?: boolean;
  /** A saved view's number in its session (each watch is its own replay). */
  view?: number;
  createdAt: string;
}

export interface Timeline { meta: TimelineMeta; lines: Line[]; cues: Cue[] }
