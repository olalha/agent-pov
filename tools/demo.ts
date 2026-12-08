// Build a demo the page can play, from a recorded session: nothing is recorded here and no voice service
// is called. The session file is read and redacted as a live follow would; it is directed in Repertoire (every
// line a prepared one, recorded in this voice for this personality) by one of:
//   --narrator <openrouter model>   the narrator, as it directs a live session (OPENROUTER_API_KEY from the
//                                   environment; its calls go to the ledger file given by --ledger)
//   --script <script.json>          a hand-written script (beats per chunk, {"say": {"phrase": "a5-01"}})
//   neither                         the phrase library alone (src/director/library-direct.ts)
// then compiled into the page's format. Every line plays a bundled recording from the library.
//
//   node tools/demo.ts <session file> --name <name> [--narrator <model>] [--script s.json] [--persona grumpy]
//                      [--voice oliver] [--root <the project folder to hide>] [--out web/assets/demo/<name>.json]
//                      [--script-out directed.json] [--ledger calls.jsonl] [--squeeze quiet:to (8:3)] [--dry]
//                      [--length seconds (450): the replay its line budget is planned for] [--boss-wait min:max (20:30)]
//                      [--work-pace share:max (0.06:8): a working stretch's length in the replay] [--max-uses n (2)]
//                      [--result-wait s (3): the longest "running… N s" before a command's result]
//   (--label <title>: the replay's title, as a saved view has its session's: a video of it is saved under it)
//   node tools/demo.ts --retime web/assets/demo/<name>.json [--squeeze quiet:to] [--label <title>] [--out f]
//                      a built demo timed again, nothing else changed: each screen at the moment the laptop shows it
//                      (what follows it moves with it), and with --squeeze its long quiet gaps shortened again
//
// The demo is a replay: the same episode protocol and the same meta as a saved view's (meta.replay), played by the
// same engine; it only ships one telling per personality, voice-independent.
// The session file: a Claude Code session (.jsonl), a Codex rollout (.jsonl) or an OpenCode export (.json).
import { summariseEvents } from '../src/director/summarise.ts';
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { normaliseClaude } from '../src/readers/claude.ts';
import { normaliseCodex } from '../src/readers/codex.ts';
import { normaliseOpenCode } from '../src/readers/opencode.ts';
import { makeRedactor } from '../src/director/redact.ts';
import { compile } from '../src/director/compile.ts';
import { directFromLibrary } from '../src/director/library-direct.ts';
import { direct } from '../src/director/direct.ts';
import { openRouter } from '../src/server/providers/narrator.ts';
import { openLedger } from '../src/server/ledger.ts';
import { pickPhrase, phraseLineWithTwin, catalogue, longestTake, intensity, momentsFor, needsFor, reactiveEvents } from '../src/shared/phrases.ts';
import { TIMELINE_PROTOCOL } from '../src/shared/timeline-check.ts';
import { loadPhrases } from '../src/server/phrases.ts';
import { VOICES } from '../src/server/providers/voice.ts';
import { personaId } from '../src/shared/persona-id.ts';
import { squeezeCues } from '../src/shared/squeeze.ts';
import type { Script } from '../src/types/director.ts';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const args = process.argv.slice(2);
const opt = (k: string, d?: string) => (args.includes(`--${k}`) ? args[args.indexOf(`--${k}`) + 1] : d);
if (opt('retime')) {
  const src = opt('retime')!, tl = JSON.parse(readFileSync(src, 'utf8')) as { meta: Record<string, unknown> & { duration: number }; lines: Parameters<typeof squeezeCues>[1]; cues: Parameters<typeof squeezeCues>[0] };
  const [quiet, to] = opt('squeeze') ? opt('squeeze')!.split(':').map(Number) : [Infinity, 0];
  const was = tl.meta.duration, sq = squeezeCues(tl.cues, tl.lines, { quiet: quiet!, to: to! });
  Object.assign(tl, { cues: sq.cues }); Object.assign(tl.meta, { duration: sq.duration, replay: true, ...(opt('label') ? { label: opt('label') } : {}) });
  const out = opt('out', src)!;
  writeFileSync(out, JSON.stringify(tl) + '\n');
  console.log(`${src}: ${was} s → ${sq.duration} s → ${out}`);
  process.exit(0);
}
const file = args.find(a => !a.startsWith('--') && !args[args.indexOf(a) - 1]?.startsWith('--'));
const name = opt('name');
if (!file || !name || !/^[a-z0-9-]{1,40}$/.test(name)) { console.error('usage: node tools/demo.ts <session file> --name <name> [--script s.json] [--persona p] [--voice v] [--root dir] [--out f] [--dry]'); process.exit(2); }
const persona = personaId(opt('persona', 'grumpy')), voice = opt('voice', 'any')!;
// --voice any (the default): one timeline for every voice, naming its prepared lines by id; the page picks the
// viewer's voice's take at play time (else another line from the same category). It uses lines every recorded voice
// has: the catalogue's voices (src/config/voices.json) with takes in the phrase library.
const lib = loadPhrases();
const RECORDED = Object.keys(VOICES).filter(v => lib.phrases.some(p => p.takes.some(t => t.voice === v)));
const anyVoice = voice === 'any', voices = anyVoice ? RECORDED : [voice];

// read and redact, as a live follow would
const redact = makeRedactor(opt('root') ?? null);
const raw = readFileSync(file, 'utf8');
// normalised events already (a synthetic session, tools/synthetic-session.ts), or a harness's own file
const parsed = file.endsWith('.json') ? JSON.parse(raw) : null;
const norm = parsed && Array.isArray(parsed.events) ? parsed : file.endsWith('.json') ? normaliseOpenCode(parsed, { redact })
  : (() => { const rows = raw.split('\n').filter(Boolean).map(l => JSON.parse(l) as Record<string, unknown>); return rows.some(r => r.type === 'session_meta') ? normaliseCodex(rows, { redact }) : normaliseClaude(rows, { redact }); })();
const events = norm.events;
// the demo's own shape (demo-only): the length it is told in (its line budget) and its waits on the boss
const demoLength = Number(opt('length') ?? 450);
const demoBossWait = (opt('boss-wait') ?? '20:30').split(':').map(Number) as [number, number];
const demoWorkPace = (opt('work-pace') ?? '0.06:8').split(':').map(Number) as [number, number];
const demoResultWait = opt('result-wait') ? Number(opt('result-wait')) : undefined;
const demoMaxUses = Number(opt('max-uses') ?? 2);

// the script: the narrator in Repertoire, a hand-written one, or the library alone
let script: Script;
// the chat shows each message's meaning in a line, not the agent's own words (no time words, no session talk);
// short messages stay as written (no call). With a key only: without one, the laptop shows trimmed messages
if (process.env.OPENROUTER_API_KEY && !args.includes('--no-summaries')) {
  const summariser = openRouter({ key: process.env.OPENROUTER_API_KEY, model: opt('summary-model') ?? opt('narrator') ?? 'deepseek/deepseek-v4.1-flash', baseUrl: 'https://openrouter.ai/api/v1', ledger: openLedger(opt('ledger') ?? null) });
  const sm = await summariseEvents(events, { narrator: summariser, log: (m) => console.error(m) });
  console.error(`summaries: $${sm.cost.toFixed(4)}`);
}
if (opt('narrator')) {
  const key = process.env.OPENROUTER_API_KEY;
  if (!key) { console.error('--narrator needs OPENROUTER_API_KEY in the environment'); process.exit(2); }
  const narrator = openRouter({ key, model: opt('narrator')!, baseUrl: 'https://openrouter.ai/api/v1', ledger: openLedger(opt('ledger') ?? null) });
  script = await direct(events, narrator, { maxUses: demoMaxUses, replaySeconds: demoLength, persona, mode: 'repertoire', reviewed: catalogue(lib, persona, voices), tag: `demo-${name}`, log: (m) => console.error(m) });
  console.error(`narrator ${opt('narrator')}: $${(script.cost ?? 0).toFixed(4)}`);
  if (opt('script-out')) writeFileSync(opt('script-out')!, JSON.stringify(script, null, 1) + '\n');
} else script = opt('script') ? JSON.parse(readFileSync(opt('script')!, 'utf8')) as Script : directFromLibrary(events, lib, { persona, voice: voices[0]! }) // voice-independent: chosen from lines the first voice has (the timeline names them by id);
script.persona ??= persona;
const phrase = (id: string) => {
  if (!anyVoice) { const p = pickPhrase(lib, { ids: [id], persona, voice }); return p ? phraseLineWithTwin(lib, p, id, persona, voice) : null; }
  const p = lib.phrases.find(x => x.id === id), dur = p ? longestTake(p, persona, voices) : 0;
  if (!p || !dur) return null;
  const twin = p.swear && p.clean ? lib.phrases.find(x => x.id === p.clean) : null;
  return { id, text: p.caption, speak: p.caption, dur: +dur.toFixed(2), phrase: id, strength: intensity(p), ...(p.reacts ? { reacts: p.reacts } : {}), ...(twin ? { clean: { text: twin.caption, audio: '', dur: +longestTake(twin, persona, voices).toFixed(2) } } : {}) };
};
const tl = compile({ events }, script, { label: opt('label', name), phrase, improv: false, moments: momentsFor(lib), needs: needsFor(lib), reactive: reactiveEvents(lib), bossWait: demoBossWait, workPace: demoWorkPace, resultWait: demoResultWait, maxUses: demoMaxUses, replaySeconds: demoLength, log: (m) => console.error(m) });
Object.assign(tl.meta, { protocol: TIMELINE_PROTOCOL, persona, voice, voiced: anyVoice || tl.lines.some(l => l.audio), replay: true });
const { dropped, ...timeline } = tl;
// long quiet stretches (the agent thinking) play shorter, as a saved session's replay does
const [quiet, to] = (opt('squeeze', '8:3')!).split(':').map(Number); // a demo is about five minutes: tighter than a replay
const sq = squeezeCues(timeline.cues, timeline.lines, { quiet: quiet!, to: to! });
timeline.cues = sq.cues; timeline.meta.duration = sq.duration;

const out = opt('out', join(ROOT, 'web/assets/demo', `${name}.json`))!;
const said = timeline.lines.length, unknown = (script.chunks.flatMap(c => c.beats).filter(b => b.say?.phrase && !lib.phrases.some(p => p.id === b.say!.phrase))).length;
console.log(`${name}: ${events.length} events, ${timeline.meta.duration.toFixed(0)} s, ${said} line(s) from the library${unknown ? `, ${unknown} unknown phrase id(s) skipped` : ''}${dropped.length ? `, ${dropped.length} dropped` : ''}`);
if (!args.includes('--dry')) { writeFileSync(out, JSON.stringify(timeline) + '\n'); console.log(`→ ${out}`); }
