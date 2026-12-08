// The episode protocol: one format for a live episode, a saved replay and a frozen demo (the narrator's output,
// compiled). This header is its reference (version 1, below); checkTimeline holds a timeline to it, so a change to
// the format is a deliberate one (bump TIMELINE_PROTOCOL, update this header and the check).
//
//   meta   { protocol: 1, duration: s, persona?, voice?: <voice key> | 'none' | 'any', voiced?, label?, … }
//          voice 'any': voice-independent; its lines name prepared lines (phrase) and carry no recordings: the
//          page picks the viewer's voice's take at play time, else another line of the same category.
//   lines  [{ id, text, dur (s), speak?, audio?: file | null, parts?: [{ audio, dur, gap }], voice?, phrase?,
//            clean?: { text, audio, dur }, p? }]
//   cues   [{ t (s, sorted), type, … }], the last one { type: 'end' } at the end; a 'say' cue names a line by id.
//   Nothing of the session itself: no transcript and no harness markup, ids or temp paths in anything shown.
export const TIMELINE_PROTOCOL = 1;

const CUE_TYPES = new Set(['camera', 'sfx', 'room', 'event', 'idle', 'say', 'shot', 'chat.boss', 'chat.reply', 'chat.question', 'chat.answer', 'chat.typing', 'chat.seed', 'dm.typing',
  'notify', 'colleague.task', 'colleague.report', 'notes', 'popup', 'focus', 'think', 'switch', 'watched', 'end']);
/** Interface and laptop sounds: the player makes them on the frame they happen, so a timeline never carries them. */
export const INTERFACE_SFX = new Set(['success', 'error', 'msg_send', 'ping', 'click', 'whoosh']);
/** A harness's own id (a session, a call, a message, a part, a tool use, a task, a run, a request): its prefix, an
 *  underscore, then 12 or more letters and digits with a digit or a capital among them. A name in code (run_server,
 *  task_runner, msg_buffer) is not one. */
export const HARNESS_ID = /\b(?:ses|call|msg|prt|toolu|task|run|req)_(?=[A-Za-z0-9]*[0-9A-Z])[A-Za-z0-9]{12,}\b/;
/** Harness residue that must never reach what the laptop shows (or the repository): markup, ids, temp paths. */
export const SESSION_RESIDUE = new RegExp(`<\\/?task\\b|<\\/?task_result\\b|${HARNESS_ID.source}|\\/tmp\\/|\\/var\\/folders\\/`);

type Any = Record<string, unknown>;
const num = (x: unknown) => typeof x === 'number' && Number.isFinite(x);

/** Everything wrong with a timeline, as short messages (none: it follows the protocol). */
export function checkTimeline(tl: unknown, { frozen = false }: { frozen?: boolean } = {}): string[] {
  const out: string[] = [];
  const t = tl as { meta?: Any; lines?: Any[]; cues?: Any[] };
  if (!t || typeof t !== 'object') return ['not an object'];
  const m = t.meta ?? {};
  if (frozen && m.protocol !== TIMELINE_PROTOCOL) out.push(`meta.protocol: ${String(m.protocol)} (want ${TIMELINE_PROTOCOL})`);
  if (!num(m.duration) || (m.duration as number) <= 0) out.push('meta.duration: a positive number');
  if (!Array.isArray(t.lines)) out.push('lines: an array');
  if (!Array.isArray(t.cues)) out.push('cues: an array');
  if (out.length) return out;
  const ids = new Set<string>();
  for (const l of t.lines!) {
    if (typeof l.id !== 'string' || typeof l.text !== 'string' || !num(l.dur)) { out.push(`line ${String(l.id)}: id, text and dur`); continue; }
    ids.add(l.id);
    if (m.voice === 'any' && (l.audio || l.parts)) out.push(`line ${l.id}: a voice-independent timeline carries no recordings`);
    if (m.voice === 'any' && !l.phrase) out.push(`line ${l.id}: a voice-independent timeline names its prepared line (phrase)`);
  }
  let prev = -Infinity;
  t.cues!.forEach((c, i) => {
    if (!num(c.t) || (c.t as number) < prev - 1e-6) out.push(`cue ${i}: t missing or out of order`);
    prev = Math.max(prev, Number(c.t) || 0);
    if (!CUE_TYPES.has(String(c.type))) out.push(`cue ${i}: unknown type ${String(c.type)}`);
    if (c.type === 'say' && !ids.has(String(c.line))) out.push(`cue ${i}: say names no line (${String(c.line)})`);
    if (c.type === 'sfx' && INTERFACE_SFX.has(String((c as { name?: unknown }).name))) out.push(`cue ${i}: ${String((c as { name?: unknown }).name)} is an interface sound (the player makes it on its frame)`);
  });
  if (t.cues!.at(-1)?.type !== 'end') out.push('the last cue is not the end');
  if (frozen && SESSION_RESIDUE.test(JSON.stringify(t))) out.push('harness residue in what is shown (markup, ids or temp paths)');
  return out;
}
