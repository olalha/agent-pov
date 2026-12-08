// The playback timing check's arithmetic (tools/playback-timing.ts records, this judges): each line with its
// voice, its caption and its cause, the spread per kind of line, and the outliers.
/** Outlier limits (seconds). */
export const LIMITS = { voiceLate: 0.6, captionSkew: 0.2, beforeSettled: -0.05 };

export interface LineTiming { line: string | null; text: string; kind: string; cue: number; voice: number | null; shown: number | null; hidden: number | null; cause: number | null; faults: string[] }
/** Each line with its voice, its caption and its cause, from the page's log. Pure: tested without a browser. */
export function lineTimings(log: { says: Array<{ t: number; line: string | null; text: string; idle: boolean }>; plays: Array<{ t: number }>; caps: Array<{ t: number; text: string }>; shots: Array<{ app: string; ok: boolean | null; t0: number; done: number }>; boss: Array<{ t: number }> }, voiced = true): LineTiming[] {
  const out: LineTiming[] = [];
  log.says.forEach((s, i) => {
    const next = log.says[i + 1]?.t ?? Infinity;
    const voice = log.plays.find(p => p.t >= s.t - 0.05 && p.t < next)?.t ?? null;
    // its caption: the first caption change after the say that isn't a room label ("[knock]") or empty
    const shownC = log.caps.find(c => c.t >= s.t - 0.05 && c.t < next + 2 && c.text && !c.text.startsWith('['));
    const shown = shownC?.t ?? null;
    const hidden = shown != null ? log.caps.find(c => c.t > shown && (c.text === '' || c.text !== shownC!.text))?.t ?? null : null;
    // the cause: the latest screen planned before the line (its settled time), or a boss message just before
    const shot = [...log.shots].reverse().find(x => x.t0 <= s.t + 0.01);
    const boss = [...log.boss].reverse().find(b => b.t <= s.t && s.t - b.t < 20);
    const result = shot && (shot.ok === false || (shot.app === 'tests' && shot.ok === true));
    // a line with no id is the room's (a reaction to a room event, a mutter the page plays): not a reaction to the screen
    const kind = s.idle ? 'idle' : !s.line ? 'room' : boss && (!shot || boss.t >= shot.t0) ? 'boss' : result ? 'result' : shot ? 'screen' : 'other';
    const cause = kind === 'boss' ? boss!.t : kind === 'result' || kind === 'screen' ? shot!.done : null;
    const faults: string[] = [];
    if (voiced && voice == null && shown != null) faults.push('caption without its voice');
    if (voice != null && shown == null) faults.push('voice without its caption');
    if (voice != null && voice - s.t > LIMITS.voiceLate) faults.push(`voice ${(voice - s.t).toFixed(2)} s after its cue`);
    if (voice != null && shown != null && Math.abs(shown - voice) > LIMITS.captionSkew) faults.push(`caption ${(shown - voice).toFixed(2)} s off its voice`);
    if (kind === 'result' && cause != null && (voice ?? s.t) - cause < LIMITS.beforeSettled) faults.push(`${((voice ?? s.t) - cause).toFixed(2)} s before its result settled`);
    const prev = out.at(-1);
    if (prev && prev.voice != null && voice != null && prev.hidden != null && voice < prev.hidden - 0.65) faults.push('starts while the line before still plays');
    out.push({ line: s.line, text: s.text.slice(0, 60), kind, cue: +s.t.toFixed(2), voice: voice == null ? null : +voice.toFixed(2), shown: shown == null ? null : +shown.toFixed(2), hidden: hidden == null ? null : +hidden.toFixed(2), cause: cause == null ? null : +cause.toFixed(2), faults });
  });
  return out;
}
/** Spread per kind of line: the voice after its cue, and after its cause. */
export function spread(lines: LineTiming[]): Record<string, { n: number; voiceAfterCue: [number, number, number]; afterCause: [number, number, number] | null }> {
  const kinds = [...new Set(lines.map(l => l.kind))], r: ReturnType<typeof spread> = {};
  const mmm = (xs: number[]): [number, number, number] => { const s = [...xs].sort((a, b) => a - b); return [+s[0]!.toFixed(2), +s[Math.floor(s.length / 2)]!.toFixed(2), +s.at(-1)!.toFixed(2)]; };
  for (const k of kinds) {
    const ls = lines.filter(l => l.kind === k), vc = ls.filter(l => l.voice != null).map(l => l.voice! - l.cue), ac = ls.filter(l => l.cause != null).map(l => (l.voice ?? l.cue) - l.cause!);
    r[k] = { n: ls.length, voiceAfterCue: vc.length ? mmm(vc) : [0, 0, 0], afterCause: ac.length ? mmm(ac) : null };
  }
  return r;
}
