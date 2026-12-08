// Sentence shapes: what a line can repeat even when its words change (no sentence pattern more than ~3 times an
// hour). One definition for the narrator (its state reads the shapes it already used this watch, and a backstop
// drops a written line that would push one past that limit) and for the scorecard (tools/scorecard.ts).
import type { Beat, DirectorState } from '../types/director.ts';

export const words = (s: string): string[] => s.replace(/\[[^\]]*\]/g, ' ').toLowerCase().replace(/[^a-z0-9'’\- ]+/g, ' ').split(/\s+/).map(w => w.replace(/^[-'’]+|[-'’]+$/g, '')).filter(Boolean);

/**
 * Per line: its opening (the first two words, lines of 3+ words), a short closing verdict ("…. Lovely."), its rhythm
 * (fragment / short / long sentences, for lines of 3+ sentences) and every three-word phrase in it (stop words alone
 * don't count).
 */
const STOP = new Set(['the', 'a', 'an', 'and', 'or', 'of', 'to', 'in', 'on', 'it', 'is', 'that', 'this', 'i', 'you', 'we', 'for', 'with', 'be', 'my', 'me', 'just', 'so', 'at', 'as', 'its', "it's", 'was', 'are', 'not', 'no', 'all', 'one', 'now']);
export function patternKeys(text: string): string[] {
  const plain = text.replace(/\[[^\]]*\]/g, ' ').replace(/\s+/g, ' ').trim();
  const sentences = plain.split(/(?<=[.!?…])\s+|\s+[—–]\s+/).map(s => s.trim()).filter(s => words(s).length);
  const w = words(plain), keys: string[] = [];
  if (w.length >= 3) keys.push(`opens "${w.slice(0, 2).join(' ')} …"`);
  const last = sentences.at(-1);
  if (sentences.length >= 2 && last && words(last).length <= 2) keys.push(`ends "… ${words(last).join(' ')}."`);
  if (sentences.length >= 3) keys.push(`rhythm ${sentences.map(s => { const n = words(s).length; return n <= 3 ? 'F' : n <= 9 ? 'S' : 'L'; }).join('.')}`);
  for (let i = 0; i + 3 <= w.length; i++) { const g = w.slice(i, i + 3); if (g.some(x => !STOP.has(x))) keys.push(`phrase "${g.join(' ')}"`); }
  return [...new Set(keys)];
}

/** SPEECH TEXTURE (what makes a written line sound spoken): hums and non-words, trailing off, self-interruptions. */
export function texture(text: string): { hum: boolean; trails: boolean; interrupts: boolean } {
  const w = words(text);
  return {
    // what is heard: a delivery tag ([sighs]) is not a hum (and a live voice without tags never says it)
    hum: w.some(x => /^(h?m+|mhm|mm-hm|ooh+|oh+|huh|ah+|uh+|um+|ugh|pfft|heh|ha|tsk|oof|whew|phew)$/.test(x)),
    trails: /(…|\.\.\.)\s*(\[[^\]]*\]\s*)?$|(…|\.\.\.)\s+[a-z]/.test(text.trim()),
    interrupts: /\w[—–]\s*\w|\w-\s+\w+|\s[—–]\s|\b(no wait|wait, no|actually, no|hang on)\b/i.test(text),
  };
}

/** The shapes the narrator itself is held to: the sentence patterns, and a line that opens by quoting the screen
 *  (quote, then a verdict: the formula a cheap model falls into on file after file). */
export function narratorKeys(text: string): string[] {
  return [...patternKeys(text), ...(/^\s*['"‘“]/.test(text) ? ['opens with a quote'] : [])];
}

/** How long a shape counts (the limit is per hour), and how often a shape may come before it is spent: a phrase or a
 *  closing verdict twice, an opening or a rhythm three times. */
export const SHAPE_WINDOW_S = 3600;
export const shapeLimit = (key: string): number => (key.startsWith('phrase ') || key.startsWith('ends ') ? 2 : 3);

/** Remember a line's shapes (session seconds), for the whole watch. */
export function rememberShapes(state: DirectorState, text: string, t: number): void {
  const m = state.shapes ??= {};
  for (const k of narratorKeys(text)) m[k] = [...(m[k] ?? []).filter(x => t - x < SHAPE_WINDOW_S), t];
}
const used = (state: DirectorState, key: string, now: number): number => (state.shapes?.[key] ?? []).filter(x => now - x < SHAPE_WINDOW_S).length;

/** The shapes this watch already leans on (used twice or more), for the narrator's state; '' when none. */
export function shapeReading(state: DirectorState, now: number): string {
  const top = Object.keys(state.shapes ?? {}).map(k => [k, used(state, k, now)] as const).filter(([, n]) => n >= 2)
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).slice(0, 6);
  return top.length ? `shapes you already used this watch (a new line takes none of them): ${top.map(([k, n]) => `${k} ×${n}${n >= shapeLimit(k) ? ' (spent)' : ''}`).join(', ')}\n` : '';
}

/** The backstop: a written line that would use a spent shape is dropped (a reviewed line has its own rules). */
export function guardShapes(beats: Beat[], state: DirectorState, now: number): { beats: Beat[]; dropped: string[] } {
  const dropped: string[] = [];
  const out = beats.map(b => {
    if (!b.say?.text || b.say.phrase) return b;
    const spent = narratorKeys(b.say.text).filter(k => used(state, k, now) >= shapeLimit(k));
    if (!spent.length) return b;
    dropped.push(`"${b.say.text.slice(0, 60)}" (${spent.slice(0, 2).join(', ')})`);
    const { say: _say, ...rest } = b; return rest;
  });
  return { beats: out, dropped };
}

/**
 * How the dev's last lines sound, as a reading for the state: their length (Improv wants mostly a few words) and their
 * texture (a sound, a trail-off, a self-interruption). '' while they are fine or there are too few to tell.
 */
export function soundReading(lines: string[]): string {
  const last = lines.slice(-6);
  if (last.length < 3) return '';
  const n = last.map(l => words(l).length).sort((a, b) => a - b), median = n[Math.floor(n.length / 2)]!;
  const textured = last.filter(l => { const x = texture(l); return x.hum || x.trails || x.interrupts; }).length;
  const out: string[] = [];
  if (median > 10) out.push(`your last lines run long (about ${median} words each): make the next one SHORT — two to eight words, a half-sentence, or just a sound`);
  if (!textured) out.push('none of your last lines was a sound, a trail-off or a self-interruption: a real person has those');
  return out.length ? `how you sound lately: ${out.join('; ')}\n` : '';
}

/** What a line reacting to an event is aimed at, by the event's kind (the boss, the tests, the code…). */
export function targetOf(e: { kind: string; toolKind?: string; ok?: boolean } | undefined, isTestRun = false): string {
  if (!e) return 'nothing on screen';
  if (e.kind === 'user_msg' || e.kind === 'answer') return 'the boss';
  if (e.kind === 'agent_final' || e.kind === 'question') return 'your own reply';
  if (e.kind === 'subagent_start' || e.kind === 'subagent_end') return 'a colleague';
  if (isTestRun) return 'the tests';
  if (e.kind === 'tool_result') return e.ok === false ? 'a failure' : 'the commands';
  if (e.kind === 'tool_call') return e.toolKind === 'execute' ? 'the commands' : 'the code';
  return 'the work';
}
/** When the last lines all aimed at one thing: a reading to aim elsewhere ('' otherwise). */
export function targetReading(state: DirectorState): string {
  const t = (state.targets ?? []).slice(-5);
  if (t.length < 4) return '';
  const top = [...new Set(t)].map(x => [x, t.filter(y => y === x).length] as const).sort((a, b) => b[1] - a[1])[0]!;
  return top[1] >= 4 ? `your last lines were nearly all aimed at ${top[0]}: aim the next one elsewhere when it fits (the boss's ask, the job's arc, yourself, a colleague)\n` : '';
}
