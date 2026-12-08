// One voice per episode: every voiced line of an episode comes from the same voice, unless
// the line is marked as another character ("character"), who then keeps one voice of their own.
// Live episodes hold this by construction (a follower's voice is fixed for the follow, shared by every
// viewer); bundled clips are checked by a test, using the voice each clip was rendered with.

export interface VoicedLine { id: string; audio?: string | null; voice?: string | null; character?: string }
/** One character heard in more than one voice: line ids per voice. */
export interface VoiceMix { character: string; voices: Record<string, string[]> }

export function voiceMix(lines: VoicedLine[], voiceOf: (l: VoicedLine) => string | null | undefined = (l) => l.voice): { mixed: VoiceMix[]; unknown: string[] } {
  const by = new Map<string, Record<string, string[]>>();
  const unknown: string[] = [];
  for (const l of lines) {
    if (!l.audio) continue; // subtitles only: no voice to compare
    const v = voiceOf(l);
    if (!v) { unknown.push(l.id); continue; }
    const who = l.character || 'dev';
    const m = by.get(who) ?? {};
    (m[v] ??= []).push(l.id);
    by.set(who, m);
  }
  const mixed = [...by].filter(([, m]) => Object.keys(m).length > 1).map(([character, voices]) => ({ character, voices }));
  return { mixed, unknown };
}
