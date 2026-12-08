// A run as readable text: what the viewer saw and heard, by episode time (mm:ss), in the shape a person can
// judge without the code: screen changes (app — headline [badge]), the boss's messages, the agent's replies,
// colleagues, room events, notices, and ">>> SAYS: «…»" for every line. The judge's version adds line ids, the
// exact text an Improv line sends to the voice (after the voice text preparation), and what the agent really did.
import { prepareVoiceText, type VoiceChunk } from '../src/director/voice-text.ts';
import { personaMeta } from '../src/director/prompt.ts';
import { liveModel, performsCues, VOICES } from '../src/server/providers/voice.ts';
import { mmss, stateAt, type Run, type Cue, type Line } from './score-input.ts';

const short = (s: unknown, n = 110): string => { const x = String(s ?? '').replace(/\s+/g, ' ').trim(); return x.length <= n ? x : x.slice(0, n - 1) + '…'; };
const TAG = /\[[^\]]{1,30}\]/g;

/** What an Improv line becomes for the voice: the model's text per part, the pauses, the tags that don't reach it. */
export interface PrepView {
  model: string;
  chunks: VoiceChunk[];
  tagsWritten: string[];
  tagsSent: string[];
  /** Tokens a voice reads badly: file names, code, mixed digits and letters. */
  codeish: string[];
  /** Words in capitals (3+ letters): emphasis the voice will shout. */
  caps: string[];
}

/** A line is Improv when it was written for this moment (no prepared line from the Repertoire behind it). */
export const isImprov = (l: Line): boolean => !l.phrase;

export function voicePrep(text: string, persona: string, voice: string, model?: string): PrepView {
  const m = model ?? liveModel(VOICES[voice]?.id ?? voice, null);
  const prep = prepareVoiceText(text, { tags: performsCues(m), emphasis: personaMeta(persona).emphasis === 'calm' ? 'calm' : 'expressive' });
  const sent = prep.chunks.map(c => c.text).join(' ');
  const plain = sent.replace(TAG, ' ');
  return {
    model: m, chunks: prep.chunks,
    tagsWritten: [...text.matchAll(TAG)].map(x => x[0]),
    tagsSent: [...sent.matchAll(TAG)].map(x => x[0]),
    codeish: [...new Set([...plain.matchAll(/[A-Za-z0-9_]*[a-z][A-Za-z0-9]*\.[a-z]{1,5}\b|\b[a-z]+[A-Z][A-Za-z]+\b|\b\w*[_/\\`*#<>{}]\w*\b|\b(?=\w*\d)(?=\w*[A-Za-z])\w{3,}\b/g)].map(x => x[0]).filter(x => x.length > 2))],
    caps: [...new Set([...plain.matchAll(/\b[A-Z]{3,}\b/g)].map(x => x[0]))],
  };
}

export const prepText = (p: PrepView): string =>
  p.chunks.map((c, i) => `"${c.text}"${i < p.chunks.length - 1 ? ` ·${c.gap}s·` : ''}`).join(' ') + (p.tagsWritten.length > p.tagsSent.length ? `  | not voiced: ${p.tagsWritten.filter(t => !p.tagsSent.includes(t)).join(' ')}` : '');

export interface TextOptions {
  /** Title line. */
  title: string;
  /** The narrator's blind label, if any. */
  label?: string;
  /** Line ids (L0, L1…) for the judge to point at. */
  ids?: boolean;
  /** Only the measured window (and this many seconds of context before it). */
  window?: boolean; context?: number;
  /** For Improv lines, the parts the voice is sent. */
  prep?: boolean;
  /** Bursts of screen changes (more than 3 within 3 s) as one line. */
  compress?: boolean;
  /** The agent's state at each line (working / waiting). */
  state?: boolean;
}

/** The said lines in the window, in order, with their judge ids. */
export function saidLines(run: Run): Array<{ id: string; t: number; cue: Cue; line: Line }> {
  return run.cues.filter(c => c.type === 'say' && c.t >= run.start && c.t <= run.end && run.lines.has(String(c.line)))
    .map((c, i) => ({ id: `L${i}`, t: c.t, cue: c, line: run.lines.get(String(c.line))! }));
}

export function runText(run: Run, o: TextOptions): string {
  const out: Array<[number, number, string]> = []; // [t, order, text]
  const from = o.window ? run.start - (o.context ?? 60) : -Infinity, to = o.window ? run.end : Infinity;
  const said = new Map(saidLines(run).map(s => [s.cue, s.id]));
  let lastShot = '', n = 0;
  const push = (t: number, text: string) => { if (t >= from && t <= to) out.push([t, n++, text]); };
  const screens: Array<[number, string]> = [];
  for (const c of run.cues) {
    const t = c.t, ty = c.type;
    if (ty === 'say') {
      const l = run.lines.get(String(c.line));
      const txt = l ? String((l as { caption?: string }).caption ?? l.text) : '?';
      const id = said.get(c);
      let s = `>>> SAYS${o.ids && id ? ` [${id}]` : ''}: «${txt}»`;
      if (o.state) s += `  (agent ${({ work: 'working', run: 'waiting on a long step', boss: 'waiting for the boss' } as const)[stateAt(run, t)]})`;
      if (o.prep && l && isImprov(l)) s += `\n        voice gets: ${prepText(voicePrep(l.text, run.persona, run.voice))}`;
      push(t, s);
    } else if (ty === 'shot') {
      const key = `${c.app}|${c.head}`;
      if (key === lastShot) continue;
      lastShot = key;
      const s = `screen: ${c.app} — ${short(c.head, 90)}${c.badge ? `  [${c.badge}]` : ''}`;
      if (o.compress && t >= from && t <= to) screens.push([t, s]); else push(t, s);
    } else if (ty === 'chat.boss') push(t, `BOSS writes: ${short(c.text, 200)}`);
    else if (ty === 'notify') push(t, `notification: ${short(c.text, 160)}`);
    else if (ty === 'chat.reply') push(t, `agent replies to boss: ${short(c.text, 160)}`);
    else if (ty === 'chat.question' || ty === 'chat.answer') push(t, `${ty.split('.')[1]}: ${short(c.text ?? c.q, 160)}`);
    else if (ty.startsWith('colleague.')) push(t, `helper agent ${ty.split('.')[1]}: ${short(`${c.to ?? c.from ?? ''}: ${c.text ?? ''}`, 160)}`);
    else if (ty === 'event') push(t, `room event: ${String(c.name ?? '')}`);
    else if (ty === 'room') push(t, `room: ${short(Object.entries(c).filter(([k]) => !['t', 'type', 'arrived', 'ev'].includes(k)).map(([k, v]) => `${k} ${typeof v === 'object' ? JSON.stringify(v) : v}`).join(', '), 80)}`);
    else if (ty === 'idle') push(t, `the dev waits and looks around (${Math.round(Number(c.dur ?? c.realWait ?? 0))} s)`);
    else if (ty === 'sfx' && !['whoosh', 'ping', 'tick', 'click', 'msg_send'].includes(String(c.name))) push(t, `sound: ${String(c.name)}`);
  }
  if (o.compress) {
    // a burst of screens in a few seconds reads as one moment
    for (let i = 0; i < screens.length;) {
      let j = i; while (j + 1 < screens.length && screens[j + 1]![0] - screens[i]![0] <= 3) j++;
      const group = screens.slice(i, j + 1);
      if (group.length > 3) push(group[0]![0], `screen: ${group.length} quick changes — ${group.slice(0, 3).map(g => g[1].replace(/^screen: /, '')).join(' · ')} …`);
      else for (const g of group) push(g[0], g[1]);
      i = j + 1;
    }
  }
  if (run.kind === 'live') {
    for (const s of run.stages) if (s.stage !== 'reading') push(s.t, `[state: ${s.stage}]`);
    for (const x of run.notices) push(x.t, `[notice: ${x.text}]`);
  }
  if (o.window) { push(run.start, '[measurement starts: narration possible from here]'); push(run.end, '[measurement ends]'); }
  out.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const head = [`# ${o.title}`, '', `[viewer joins] personality: ${run.persona}${o.label ? `  (narrator: blind label ${o.label})` : ''}`];
  if (run.recap.length) head.push(`[recap card] ${run.recap.join(' / ')}`);
  return [...head, ...out.map(([t, , s]) => `${mmss(t)}  ${s}`)].join('\n') + '\n';
}

/** What the agent really did in the window (its own session file), compactly: the ground truth, not on screen. */
export function actionsText(run: Run, max = 160): string {
  if (!run.actions) return '';
  const rows: string[] = [];
  const acts = run.actions.filter(a => a.t >= run.start - 60 && a.t <= run.end);
  const col = acts.filter(a => a.who === 'colleague' && a.kind === 'tool').length;
  for (const a of acts.filter(a => a.who === 'main')) {
    if (a.kind === 'prompt') rows.push(`${mmss(a.t)}  message to the agent: ${short(a.text, 160)}`);
    else if (a.kind === 'tool') rows.push(`${mmss(a.t)}  tool ${a.name}: ${short(a.desc, 120)}`);
    else if (a.kind === 'result' && a.failed) rows.push(`${mmss(a.t)}    ↳ failed (${a.why}): ${short(a.text, 120)}`);
    else if (a.kind === 'text') rows.push(`${mmss(a.t)}  agent says: ${short(a.text, 140)}`);
    else if (a.kind === 'end') { if (!/turn ends$/.test(rows.at(-1) ?? '')) rows.push(`${mmss(a.t)}  the agent's turn ends`); }
  }
  const cut = rows.length > max ? [...rows.slice(0, max), `… ${rows.length - max} more`] : rows;
  return cut.join('\n') + (col ? `\n(helper agents made ${col} tool calls of their own in this time)` : '') + '\n';
}
