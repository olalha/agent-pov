// Session store: every followed session's normalised events (already redacted) and the directed
// timeline (cues + lines), saved as they stream, so a past session replays with no model calls.
// SQLite through Node's built-in node:sqlite, one file: <data>/sessions.db.
//
// Words: a SESSION is the agent's conversation; a VIEW is one watch of it (a follow, from the
// moment the viewer opens it until they leave; the code and the tables call it an episode). Every view is
// its own replay, with its own length: a session watched five times has five views, never one long one.
//
//   const store = openStore(dataDir);
//   const rec = store.begin({ id, harness, title, persona, voice, model, watch });  // one watch = one view
//   rec.events(evs); rec.cues(cues); rec.lines(lines);                             // as they stream
//   rec.close({ usd, credits });                                                   // the view ended, its cost
//   store.replay(id, { view }) → { meta, lines, cues }   (the timeline shape the player plays; the newest view by default)
//   store.episodes(id) → [{ n, started, ended, length, persona, voice, model, usd, credits }]
//
// ONE writer per session at a time: begin() refuses a second open view of the same session (two writers
// would collide on UNIQUE(session_id, seq)). A view goes on only for
// the same watch (`watch`, the page's id for it): a dropped connection or a hidden tab coming back; opening
// the session again is a new view. Events are kept once per session by key, so the events not in the store
// yet are exactly what happened while nobody watched ("Previously on…").
// Long quiet stretches (the agent waiting for minutes) are squeezed on replay, never stored squeezed.
// Older stores kept every view on one stacked timeline: opening one splits it (splitStacked), each view
// keeping its own cues, lines and cost. (The sessions table's `takes` column counts views: its old name.)
import { TIMELINE_PROTOCOL } from '../shared/timeline-check.ts';
import { squeezeCues } from '../shared/squeeze.ts';
import { personaId } from '../shared/persona-id.ts';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { randomBytes } from 'node:crypto';
import type { Event } from '../types/events.ts';
import type { Cue, Line, Timeline } from '../types/timeline.ts';

const SCHEMA = `
CREATE TABLE IF NOT EXISTS sessions (
  id TEXT PRIMARY KEY, harness TEXT, title TEXT, started TEXT, last_seen INTEGER,
  persona TEXT, voice TEXT, model TEXT, takes INTEGER DEFAULT 0, duration REAL DEFAULT 0, start_clock TEXT
);
CREATE TABLE IF NOT EXISTS events (session_id TEXT, seq INTEGER, key TEXT, json TEXT, PRIMARY KEY (session_id, key));
CREATE INDEX IF NOT EXISTS events_seq ON events (session_id, seq);
CREATE TABLE IF NOT EXISTS cues (session_id TEXT, seq INTEGER, json TEXT, PRIMARY KEY (session_id, seq));
CREATE TABLE IF NOT EXISTS lines (session_id TEXT, id TEXT, json TEXT, PRIMARY KEY (session_id, id));
DROP TABLE IF EXISTS renders; -- a table older stores had
CREATE TABLE IF NOT EXISTS episodes (session_id TEXT, n INTEGER, started INTEGER, ended INTEGER, persona TEXT, voice TEXT, model TEXT, usd REAL DEFAULT 0, credits INTEGER DEFAULT 0, PRIMARY KEY (session_id, n));
CREATE TABLE IF NOT EXISTS stars (session_id TEXT PRIMARY KEY, at INTEGER);
CREATE TABLE IF NOT EXISTS view_stars (session_id TEXT, view INTEGER, at INTEGER, PRIMARY KEY (session_id, view));
CREATE TABLE IF NOT EXISTS saved_clips (id TEXT PRIMARY KEY, session_id TEXT, name TEXT, start REAL, end REAL, created INTEGER);
`;
/** A view shorter than this (a click and straight back) is not kept. */
export const MIN_VIEWING_MS = 15e3;
/** Seconds between two parts of one view (a reconnect) on its timeline. */
const PART_GAP = 1;

export interface SessionRow {
  id: string; harness: string; title: string; started: string | null; last_seen: number;
  persona: string | null; voice: string | null; model: string | null; takes: number; duration: number; start_clock: string | null;
}
export type SessionInfo = SessionRow & { events: number; cues: number; lines: number };

/** A part of a view the viewer kept (the Library's Clips): a name and a time range on that view's replay. */
export interface SavedClip { id: string; session: string; view: number; name: string; start: number; end: number; created: number }
/** One view of a session: epoch ms; `ended` moves on while it plays (the last write); `length` its replay's
 *  length in seconds (real time, the waits kept). */
export interface Episode { n: number; started: number; ended: number; length: number; persona: string | null; voice: string | null; model: string | null; usd: number; credits: number }

export interface EpisodeWriter {
  /** This view's number (1, 2, …). */
  episode: number;
  /** Where this part starts on the view's timeline (0, or after the part before it: a reconnect). */
  offset: number;
  /** Another page watching along: its reconnects go on with this view too. */
  watch(w: string): void;
  events(evs: Event[]): void;
  /** An event that changed after it was saved (a message's chat summary arrived). */
  update(e: Event): void;
  cues(cs: Cue[]): void;
  lines(ls: Line[]): void;
  touch(): void;
  /** The follow ended: the session is free for its next view. The cost is this part's; `at` is when the viewer
   *  left (seconds on this part's clock): the view runs to then, the quiet end included. */
  close(cost?: { usd: number; credits: number }, at?: number): void;
}

export interface BeginOptions { id: string; harness: string; title?: string; started?: string | null; persona?: string | null; voice?: string | null; model?: string | null
  /** The page's id for this watch: the same one again (a reconnect, a hidden tab back) goes on with its view. */
  watch?: string | null;
}

export interface Store {
  db: DatabaseSync;
  begin(o: BeginOptions): EpisodeWriter;
  writing(id: string): boolean;
  episodes(id: string): Episode[];
  /** The newest episode, or null (never watched). */
  lastEpisode(id: string): Episode | null;
  /** The keys of every saved event of the session. */
  eventKeys(id: string): Set<string>;
  has(id: string): boolean;
  info(id: string): SessionInfo | null;
  list(limit?: number): SessionInfo[];
  events(id: string): Event[];
  /** One view's replay (the newest when `view` is left out), its times from 0. */
  replay(id: string, opts?: { squeeze?: boolean; view?: number }): Timeline | null;
  /** Where the personality or the voice changed in a view (its switch cues), on its own times. */
  switches(id: string, view: number): Array<{ t: number; persona: string; voice: string }>;
  /** The views the viewer starred (the Library's Starred), as "session#view". */
  starred(): Set<string>;
  star(id: string, view: number, on: boolean): void;
  /** The kept clips (of one session, or all), newest first. */
  savedClips(id?: string): SavedClip[];
  addClip(c: { session: string; view: number; name: string; start: number; end: number }): SavedClip;
  /** Rename or forget a kept clip; false when there is none by that id. */
  renameClip(cid: string, name: string): boolean;
  removeClip(cid: string): boolean;
  /** Forget a saved session: its events, cues, lines and views. Returns the clip ids they used. */
  remove(id: string): Set<string>;
  /** Forget one view (its cues, lines, star and clips); the session and its events stay. Returns the clip ids
   *  its lines used; null when there is no such view. */
  removeView(id: string, view: number): Set<string> | null;
  /** Every clip id a saved line still uses. */
  clipsInUse(): Set<string>;
  close(): void;
}

/** The clip ids a stored JSON (a line) refers to (/api/voice?id=…). */
const clipIds = (json: string, into = new Set<string>()): Set<string> => { for (const m of json.matchAll(/api\/voice\?id=([0-9a-f]{32})/g)) into.add(m[1]!); return into; };

/** A stored cue as splitStacked reads it. */
export interface StackedCue { seq: number; t: number; type: string; jump?: boolean; line?: string; dur?: number }
/** Where each view sits on an older store's stacked timeline. */
export interface StackedSplit { cue: Map<number, number>; line: Map<string, number>; views: Map<number, { t0: number; dur: number }> }
const PART = /^t(\d+)(?:r[0-9a-z]+)?-/;

/**
 * An older store's stacked timeline split into its views (pure). Each follow began with a camera jump at the
 * stacked end so far plus 2 s (a new view) or plus 1 s (a reconnect: the same view); the views are numbered
 * as the episodes rows are. Checked against the line ids (a view's lines carry "t<n>-", the first's none):
 * null when the starts or the lines don't add up (the caller keeps it as one view, nothing lost).
 */
export function splitStacked(cues: StackedCue[], lineIds: string[], views: number[]): StackedSplit | null {
  if (!cues.length || !views.length) return null;
  const sorted = [...cues].sort((a, b) => a.seq - b.seq), ns = [...views].sort((a, b) => a - b);
  const out: StackedSplit = { cue: new Map(), line: new Map(), views: new Map() };
  let k = 0, end = 0;
  for (const [i, c] of sorted.entries()) {
    if (i > 0 && c.type === 'camera' && c.jump === true) {
      const gap = c.t - end;
      if (Math.abs(gap - PART_GAP) >= 0.02 && gap >= 1.98) k++; // a reconnect (1 s) stays in its view
    }
    if (k >= ns.length) return null;
    const n = ns[k]!, v = out.views.get(n) ?? { t0: c.t, dur: 0 };
    out.views.set(n, v); out.cue.set(c.seq, n);
    end = Math.max(end, c.t + (c.type === 'say' ? Number(c.dur) || 0 : 0));
    v.dur = Math.max(v.dur, +(end - v.t0).toFixed(2));
  }
  if (out.views.size !== ns.length) return null;
  const lineView = (id: string): number => { const m = PART.exec(id); return m ? Number(m[1]) : ns[0]!; };
  for (const c of sorted) if (c.type === 'say' && c.line && lineView(c.line) !== out.cue.get(c.seq)) return null;
  for (const id of lineIds) out.line.set(id, lineView(id));
  return out;
}

export function openStore(dataDir: string, { file = 'sessions.db', minViewingMs = MIN_VIEWING_MS } = {}): Store {
  mkdirSync(dataDir, { recursive: true });
  const db = new DatabaseSync(join(dataDir, file));
  db.exec('PRAGMA journal_mode = WAL; PRAGMA synchronous = NORMAL;');
  db.exec(SCHEMA);
  // views (each watch its own replay): the columns older stores don't have yet
  const cols = (t: string) => new Set((db.prepare(`PRAGMA table_info(${t})`).all() as Array<{ name: string }>).map(r => r.name));
  for (const [t, c, type] of [['cues', 'view', 'INTEGER'], ['lines', 'view', 'INTEGER'], ['episodes', 't0', 'REAL DEFAULT 0'], ['episodes', 'dur', 'REAL DEFAULT 0'], ['episodes', 'watch', 'TEXT'], ['saved_clips', 'view', 'INTEGER']] as const)
    if (!cols(t).has(c)) db.exec(`ALTER TABLE ${t} ADD COLUMN ${c} ${type}`);
  db.exec('CREATE INDEX IF NOT EXISTS cues_view ON cues (session_id, view)');
  const q = {
    getSession: db.prepare('SELECT * FROM sessions WHERE id = ?'),
    upsert: db.prepare(`INSERT INTO sessions (id, harness, title, started, last_seen, persona, voice, model, takes, duration, start_clock)
      VALUES (@id, @harness, @title, @started, @last_seen, @persona, @voice, @model, 1, 0, @start_clock)
      ON CONFLICT(id) DO UPDATE SET title = excluded.title, last_seen = excluded.last_seen, takes = takes + 1,
        persona = COALESCE(sessions.persona, excluded.persona), voice = COALESCE(sessions.voice, excluded.voice), model = excluded.model,
        started = COALESCE(sessions.started, excluded.started), start_clock = COALESCE(sessions.start_clock, excluded.start_clock)`),
    touch: db.prepare('UPDATE sessions SET last_seen = ?, duration = ? WHERE id = ?'),
    maxSeq: db.prepare('SELECT COALESCE(MAX(seq), -1) AS n FROM events WHERE session_id = ?'),
    addEvent: db.prepare('INSERT OR IGNORE INTO events (session_id, seq, key, json) VALUES (?, ?, ?, ?)'),
    updEvent: db.prepare('UPDATE events SET json = ? WHERE session_id = ? AND key = ?'),
    maxCue: db.prepare('SELECT COALESCE(MAX(seq), -1) AS n FROM cues WHERE session_id = ?'),
    addCue: db.prepare('INSERT INTO cues (session_id, seq, json, view) VALUES (?, ?, ?, ?)'),
    addLine: db.prepare('INSERT OR REPLACE INTO lines (session_id, id, json, view) VALUES (?, ?, ?, ?)'),
    events: db.prepare('SELECT json FROM events WHERE session_id = ? ORDER BY seq'),
    cues: db.prepare('SELECT json FROM cues WHERE session_id = ? AND view = ? ORDER BY seq'),
    lines: db.prepare('SELECT json FROM lines WHERE session_id = ? AND view = ?'),
    counts: db.prepare('SELECT (SELECT COUNT(*) FROM events WHERE session_id = @id) AS events, (SELECT COUNT(*) FROM cues WHERE session_id = @id) AS cues, (SELECT COUNT(*) FROM lines WHERE session_id = @id) AS lines'),
    list: db.prepare('SELECT id, harness, title, started, last_seen, persona, voice, model, takes, duration, start_clock FROM sessions ORDER BY last_seen DESC LIMIT ?'),
    addEpisode: db.prepare('INSERT OR REPLACE INTO episodes (session_id, n, started, ended, persona, voice, model, t0, dur, watch) VALUES (?, ?, ?, ?, ?, ?, ?, 0, 0, ?)'),
    endEpisode: db.prepare('UPDATE episodes SET ended = ?, dur = ? WHERE session_id = ? AND n = ?'),
    costEpisode: db.prepare('UPDATE episodes SET ended = ?, dur = ?, usd = ?, credits = ? WHERE session_id = ? AND n = ?'),
    watchEpisode: db.prepare("UPDATE episodes SET watch = CASE WHEN watch IS NULL OR watch = '' THEN ? ELSE watch || ',' || ? END WHERE session_id = ? AND n = ?"),
    episodes: db.prepare('SELECT n, started, ended, dur AS length, persona, voice, model, usd, credits FROM episodes WHERE session_id = ? ORDER BY n'),
    lastEpisode: db.prepare('SELECT n, started, ended, dur AS length, persona, voice, model, usd, credits FROM episodes WHERE session_id = ? ORDER BY n DESC LIMIT 1'),
    lastView: db.prepare('SELECT n, t0, dur, watch FROM episodes WHERE session_id = ? ORDER BY n DESC LIMIT 1'),
    view: db.prepare('SELECT n, started, t0, dur, persona, voice, model FROM episodes WHERE session_id = ? AND n = ?'),
    maxN: db.prepare('SELECT COALESCE(MAX(n), 0) AS n FROM episodes WHERE session_id = ?'),
    untake: db.prepare('UPDATE sessions SET takes = takes - 1 WHERE id = ?'),
    dropCues: db.prepare('DELETE FROM cues WHERE session_id = ? AND view = ?'),
    dropLines: db.prepare('DELETE FROM lines WHERE session_id = ? AND view = ?'),
    dropEpisode: db.prepare('DELETE FROM episodes WHERE session_id = ? AND n = ?'),
    keys: db.prepare('SELECT key FROM events WHERE session_id = ?'),
  };
  const tx = <T>(fn: () => T): T => { db.exec('BEGIN'); try { const r = fn(); db.exec('COMMIT'); return r; } catch (e) { db.exec('ROLLBACK'); throw e; } };
  const counts = (id: string) => q.counts.get({ id }) as { events: number; cues: number; lines: number };
  const open = new Set<string>(); // sessions with a view being written right now

  // an older store: each session's stacked timeline split into its views, once (cues without a view)
  for (const { session_id: id } of db.prepare('SELECT DISTINCT session_id FROM cues WHERE view IS NULL').all() as Array<{ session_id: string }>) {
    const cues = (db.prepare('SELECT seq, json FROM cues WHERE session_id = ? AND view IS NULL').all(id) as Array<{ seq: number; json: string }>)
      .map(r => { const c = JSON.parse(r.json) as StackedCue; return { seq: r.seq, t: Number(c.t) || 0, type: c.type, jump: c.jump, line: c.line, dur: c.dur }; });
    const lineIds = (db.prepare('SELECT id FROM lines WHERE session_id = ? AND view IS NULL').all(id) as Array<{ id: string }>).map(r => r.id);
    const eps = (db.prepare('SELECT n, ended, usd, credits FROM episodes WHERE session_id = ? ORDER BY n').all(id) as Array<{ n: number; ended: number; usd: number; credits: number }>);
    const split = splitStacked(cues, lineIds, eps.map(e => e.n));
    tx(() => {
      if (split) {
        const setCue = db.prepare('UPDATE cues SET view = ? WHERE session_id = ? AND seq = ?'), setLine = db.prepare('UPDATE lines SET view = ? WHERE session_id = ? AND id = ?');
        for (const [seq, n] of split.cue) setCue.run(n, id, seq);
        for (const [lid, n] of split.line) setLine.run(n, id, lid);
        for (const [n, v] of split.views) db.prepare('UPDATE episodes SET t0 = ?, dur = ? WHERE session_id = ? AND n = ?').run(v.t0, v.dur, id, n);
      } else {
        // the starts don't add up: one view holds the whole timeline (its rows joined), nothing lost
        const first = eps[0]?.n ?? 1, last = eps.at(-1), end = cues.reduce((m, c) => Math.max(m, c.t + (c.type === 'say' ? Number(c.dur) || 0 : 0)), 0);
        db.prepare('UPDATE cues SET view = ? WHERE session_id = ? AND view IS NULL').run(first, id);
        db.prepare('UPDATE lines SET view = ? WHERE session_id = ? AND view IS NULL').run(first, id);
        if (eps.length) {
          db.prepare('UPDATE episodes SET t0 = 0, dur = ?, ended = ?, usd = ?, credits = ? WHERE session_id = ? AND n = ?').run(+end.toFixed(2), last!.ended, eps.reduce((a, e) => a + (e.usd || 0), 0), eps.reduce((a, e) => a + (e.credits || 0), 0), id, first);
          db.prepare('DELETE FROM episodes WHERE session_id = ? AND n > ?').run(id, first);
        } else db.prepare('INSERT INTO episodes (session_id, n, started, ended, t0, dur) VALUES (?, ?, ?, ?, 0, ?)').run(id, first, Date.now(), Date.now(), +end.toFixed(2));
      }
      // its kept clips move to the view they were cut from, their times on that view's own
      const vs = db.prepare('SELECT n, t0, dur FROM episodes WHERE session_id = ?').all(id) as Array<{ n: number; t0: number; dur: number }>;
      for (const c of db.prepare('SELECT id, start, end FROM saved_clips WHERE session_id = ? AND view IS NULL').all(id) as Array<{ id: string; start: number; end: number }>) {
        const v = vs.find(x => c.start >= x.t0 - 0.01 && c.start <= x.t0 + x.dur + 0.01) ?? vs.at(-1);
        if (v) db.prepare('UPDATE saved_clips SET view = ?, start = ?, end = ? WHERE id = ?').run(v.n, +Math.max(0, c.start - v.t0).toFixed(2), +Math.max(0, c.end - v.t0).toFixed(2), c.id);
      }
      // a starred session: its newest view starred
      const star = db.prepare('SELECT at FROM stars WHERE session_id = ?').get(id) as { at: number } | undefined;
      if (star && vs.length) db.prepare('INSERT OR REPLACE INTO view_stars (session_id, view, at) VALUES (?, ?, ?)').run(id, Math.max(...vs.map(v => v.n)), star.at);
      db.prepare('DELETE FROM stars WHERE session_id = ?').run(id);
    });
  }

  return {
    db,
    begin({ id, harness, title = '', started = null, persona = null, voice = null, model = null, watch = null }) {
      if (open.has(id)) throw Object.assign(new Error(`session ${id} already has a writer`), { code: 'BUSY' });
      const prev = q.getSession.get(id) as SessionRow | undefined;
      // the same watch again (a dropped connection, a hidden tab back): its view goes on; else a new view
      const last = prev ? q.lastView.get(id) as { n: number; t0: number; dur: number; watch: string | null } | undefined : undefined;
      const resume = !!last && !!watch && (last.watch || '').split(',').includes(watch);
      q.upsert.run({ id, harness, title, started, last_seen: Date.now(), persona, voice, model, start_clock: null }); // start_clock: older stores only (the room shows the viewer's time)
      open.add(id);
      if (resume) q.untake.run(id);
      const episode = resume ? last!.n : Math.max(prev?.takes || 0, (q.maxN.get(id) as { n: number }).n) + 1;
      // a view's times start at 0; a reconnect's part comes after the part before it
      const t0 = resume ? last!.t0 : 0, offset = resume ? +(last!.t0 + last!.dur + PART_GAP).toFixed(2) : 0;
      // line ids stay apart across the session's views (and a view's parts: each follower counts from l0)
      const prefix = resume ? `t${episode}r${Date.now().toString(36)}-` : episode > 1 ? `t${episode}-` : '';
      if (!resume) q.addEpisode.run(id, episode, Date.now(), Date.now(), persona, voice, model, watch || null);
      let seq = (q.maxSeq.get(id) as { n: number }).n + 1, cueSeq = (q.maxCue.get(id) as { n: number }).n + 1, end = offset, closed = false;
      const begunAt = Date.now(), len = () => +(end - t0).toFixed(2);
      const lineRef = (l: string) => (l ? prefix + l : l);
      const live = () => { if (closed) throw new Error(`view ${episode} of ${id} is closed`); };
      return {
        episode, offset,
        watch(w) { if (!closed && w && !(q.view.get(id, episode) as { watch?: string } | undefined)?.watch?.split(',').includes(w)) q.watchEpisode.run(w, w, id, episode); },
        events(evs) {
          if (!evs?.length) return; live();
          tx(() => { for (const e of evs) { if (!e?.key) continue; const r = q.addEvent.run(id, seq, e.key, JSON.stringify(e)); if (r.changes) seq++; } });
        },
        update(e) { live(); if (e?.key) q.updEvent.run(JSON.stringify(e), id, e.key); },
        cues(cs) {
          if (!cs?.length) return; live();
          tx(() => {
            for (const c of cs) {
              const t = +(Number(c.t || 0) + offset).toFixed(2);
              const out = { ...c, t } as Cue; if (out.type === 'say') out.line = lineRef(out.line);
              q.addCue.run(id, cueSeq++, JSON.stringify(out), episode);
              end = Math.max(end, t + (out.type === 'say' ? Number(out.dur) || 0 : 0));
            }
            q.touch.run(Date.now(), len(), id);
            q.endEpisode.run(Date.now(), len(), id, episode);
          });
        },
        lines(ls) {
          if (!ls?.length) return; live();
          tx(() => { for (const l of ls) q.addLine.run(id, lineRef(l.id), JSON.stringify({ ...l, id: lineRef(l.id) }), episode); });
        },
        touch() { if (!closed) { q.touch.run(Date.now(), len(), id); q.endEpisode.run(Date.now(), len(), id, episode); } },
        close(cost, at) {
          if (closed) return;
          try {
            // a view of a moment (a click and straight back) saves nothing: its cues, lines and record go
            if (!resume && Date.now() - begunAt < minViewingMs) {
              tx(() => { q.dropCues.run(id, episode); q.dropLines.run(id, episode); q.dropEpisode.run(id, episode); q.untake.run(id); });
              return;
            }
            const was = q.view.get(id, episode) as { n: number } | undefined;
            if (!was) return; // forgotten while it played
            // as long as it was watched: a still last stretch (the agent quiet) is part of the view
            const left = at != null && Number.isFinite(at) ? +(offset + at).toFixed(2) : null;
            if (left != null && left > end) { q.addCue.run(id, cueSeq++, JSON.stringify({ t: left, type: 'watched' }), episode); end = left; }
            const add = resume ? (q.episodes.all(id) as unknown as Episode[]).find(e => e.n === episode) : null;
            q.touch.run(Date.now(), len(), id);
            q.costEpisode.run(Date.now(), len(), +((add?.usd || 0) + (cost?.usd || 0)).toFixed(6), Math.round((add?.credits || 0) + (cost?.credits || 0)), id, episode);
          } finally { closed = true; open.delete(id); }
        },
      };
    },
    writing(id) { return open.has(id); },
    episodes(id) { return q.episodes.all(id) as unknown as Episode[]; },
    lastEpisode(id) { return (q.lastEpisode.get(id) as unknown as Episode | undefined) ?? null; },
    eventKeys(id) { return new Set((q.keys.all(id) as Array<{ key: string }>).map(r => r.key)); },
    has(id) { return !!q.getSession.get(id); },
    info(id) { const s = q.getSession.get(id) as SessionRow | undefined; return s ? { ...s, ...counts(id) } : null; },
    list(limit = 100) { return (q.list.all(limit) as unknown as SessionRow[]).map(s => ({ ...s, ...counts(s.id) })); },
    events(id) { return (q.events.all(id) as Array<{ json: string }>).map(r => JSON.parse(r.json)); },
    replay(id, { squeeze = true, view } = {}) {
      const s = q.getSession.get(id) as SessionRow | undefined;
      if (!s) return null;
      const n = view ?? (q.maxN.get(id) as { n: number }).n;
      const v = q.view.get(id, n) as { n: number; started: number; t0: number; dur: number; persona: string | null; voice: string | null; model: string | null } | undefined;
      if (!v) return null;
      // the view's own times, from 0
      const raw = (q.cues.all(id, n) as Array<{ json: string }>).map(r => { const c = JSON.parse(r.json) as Cue; return { ...c, t: +Math.max(0, c.t - v.t0).toFixed(2) } as Cue; }).sort((a, b) => a.t - b.t);
      const lines = (q.lines.all(id, n) as Array<{ json: string }>).map(r => JSON.parse(r.json) as Line);
      // a gap with nothing playing (no line) longer than QUIET plays as QUIET_TO seconds (src/shared/squeeze.ts)
      const { cues, duration } = squeezeCues(raw, lines, squeeze ? {} : { quiet: Infinity });
      return {
        meta: { protocol: TIMELINE_PROTOCOL, label: s.title, persona: personaId(v.persona || s.persona), voice: v.voice || s.voice || 'none', model: v.model || s.model || undefined, harness: s.harness, duration, replay: true, view: n, createdAt: new Date(v.started).toISOString() },
        lines, cues,
      };
    },
    switches(id, view) {
      const v = q.view.get(id, view) as { t0: number } | undefined;
      if (!v) return [];
      return (db.prepare(`SELECT json FROM cues WHERE session_id = ? AND view = ? AND json LIKE '%"type":"switch"%' ORDER BY seq`).all(id, view) as Array<{ json: string }>)
        .map(r => JSON.parse(r.json) as { t: number; persona: string; voice: string }).map(c => ({ t: +Math.max(0, c.t - v.t0).toFixed(2), persona: c.persona, voice: c.voice }));
    },
    starred() { return new Set((db.prepare('SELECT session_id, view FROM view_stars').all() as Array<{ session_id: string; view: number }>).map(r => `${r.session_id}#${r.view}`)); },
    star(id, view, on) { if (on) db.prepare('INSERT OR REPLACE INTO view_stars (session_id, view, at) VALUES (?, ?, ?)').run(id, view, Date.now()); else db.prepare('DELETE FROM view_stars WHERE session_id = ? AND view = ?').run(id, view); },
    savedClips(id) {
      const rows = (id ? db.prepare('SELECT * FROM saved_clips WHERE session_id = ? ORDER BY created DESC').all(id) : db.prepare('SELECT * FROM saved_clips ORDER BY created DESC').all()) as Array<{ id: string; session_id: string; view: number | null; name: string; start: number; end: number; created: number }>;
      return rows.map(r => ({ id: r.id, session: r.session_id, view: r.view ?? 1, name: r.name, start: r.start, end: r.end, created: r.created }));
    },
    addClip(c) {
      const clip: SavedClip = { id: randomBytes(8).toString('hex'), session: c.session, view: c.view, name: c.name, start: c.start, end: c.end, created: Date.now() };
      db.prepare('INSERT INTO saved_clips (id, session_id, view, name, start, end, created) VALUES (?, ?, ?, ?, ?, ?, ?)').run(clip.id, clip.session, clip.view, clip.name, clip.start, clip.end, clip.created);
      return clip;
    },
    renameClip(cid, name) { return Number(db.prepare('UPDATE saved_clips SET name = ? WHERE id = ?').run(name, cid).changes) > 0; },
    removeClip(cid) { return Number(db.prepare('DELETE FROM saved_clips WHERE id = ?').run(cid).changes) > 0; },
    remove(id) {
      const used = new Set<string>();
      for (const r of db.prepare('SELECT json FROM lines WHERE session_id = ?').all(id) as Array<{ json: string }>) clipIds(r.json, used);
      tx(() => {
        for (const t of ['events', 'cues', 'lines', 'episodes', 'stars', 'view_stars', 'saved_clips']) db.prepare(`DELETE FROM ${t} WHERE session_id = ?`).run(id);
        db.prepare('DELETE FROM sessions WHERE id = ?').run(id);
      });
      return used;
    },
    removeView(id, view) {
      if (!q.view.get(id, view)) return null;
      if (open.has(id) && (q.maxN.get(id) as { n: number }).n === view) throw Object.assign(new Error(`view ${view} of ${id} is being written`), { code: 'BUSY' });
      const used = new Set<string>();
      for (const r of q.lines.all(id, view) as Array<{ json: string }>) clipIds(r.json, used);
      tx(() => {
        q.dropCues.run(id, view); q.dropLines.run(id, view); q.dropEpisode.run(id, view);
        db.prepare('DELETE FROM view_stars WHERE session_id = ? AND view = ?').run(id, view);
        db.prepare('DELETE FROM saved_clips WHERE session_id = ? AND view = ?').run(id, view);
      });
      return used;
    },
    clipsInUse() {
      const used = new Set<string>();
      for (const r of db.prepare('SELECT json FROM lines').all() as Array<{ json: string }>) clipIds(r.json, used);
      return used;
    },
    close() { try { db.close(); } catch { /* closed */ } },
  };
}
