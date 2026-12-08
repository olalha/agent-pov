// The laptop's screen model, shared by the compiler (src/director/compile.ts, on the server) and the
// laptop (the web client): which app shows an event, the condensed view of it (ONE headline + a few
// stylised lines), and the pacing both sides agree on.
// Pure functions and numbers: no DOM, no I/O.
import type { ToolCall, ToolResult } from '../types/events.ts';
import type { AppName, Shot, ShotFile, ShotLine } from '../types/timeline.ts';

// ---------- the legibility budget ----------
export const PACE = {
  wps: 6,          // ≤ 6 new words per second on the whole screen (one meter for shots, chat, notifications)
  burst: 4,        // … with bursts of ≤ 4 words; headlines and messages land on time but use the budget up
  lineMin: 0.15,   // ≥ 0.15 s between two revealed lines
  codeLine: 0.3,   // diff lines are texture: typed in at one line per 0.3 s
  headChars: 36,   // a one-line headline: ≤ ~6 words / 36 characters (longer ones wrap to two lines)
  maxLines: 6,     // ≤ 6 body lines per shot; the rest is condensed away
  editorLines: 4,  // a diff shows ≤ 4 lines (context, removed, added)
  lead: { alt: 0.35, same: 0.15 }, // a shot's headline lands this long after the change (alt-tab / same app)
  sayAfter: 1.0,   // a line starts ≥ 1 s after its screen has SETTLED (typing and reveals done)
  sayHold: 5.0,    // … and the screen stays put for the whole line (up to 5 s)
  minHold: 1.2,    // a shot holds ≥ 1.2 s, and until it has settled and been read (~5 words/s)
  failExtra: 0.8,  // a failure is held 0.8 s longer
  maxLag: 3.0,     // a queued routine shot more than 3 s behind is merged into by the next one, whatever its app
  typeCps: 36,     // my own chat messages type at ~6 words/s
};
// minimum holds for things that don't plan their own reading time (s)
export const DWELL = { notify: 1.0, popup: 0.6, focus: 1.0, typing: 0 };
// when a shot's meaning lands after its headline: the test bar fills, output streams, the boss types
export const PAYOFF: Record<string, number> = { tests: 0.6, term: 0.45, chat: 0.6, dm: 0.4, browser: 0.5, files: 0.4, search: 0.3, git: 0.3, editor: 0.3, notify: 0.25, notes: 0.2, focus: 0, popup: 0.15, typing: 0 };
export const APP_NAMES: Record<AppName, string> = { chat: 'Messages', term: 'Terminal', tests: 'Tests', search: 'Search', git: 'Git', editor: 'Editor', browser: 'Browser', files: 'Files', dm: 'DMs', notes: 'Notes', game: 'Games', texts: 'Texts', feed: 'Feed', typing: 'Typing test', order: 'Delivery' };
// the director's focus names → apps ("terminal" = whichever shell-like app was last in front)
export const TERMINAL_APPS: string[] = ['term', 'tests', 'git', 'search'];
export const FOCUS_APP: Record<string, string> = { chat: 'chat', terminal: 'terminal', editor: 'editor', browser: 'browser', colleagues: 'dm', notes: 'notes', files: 'files', tests: 'tests', git: 'git', search: 'search' };

export const wordCount = (s: unknown): number => (String(s ?? '').match(/\S+/g) || []).length;
// cut at a word boundary: "ECB euro foreign exchange…"
export const wordClip = (s: unknown, n: number): string => { const t = String(s ?? '').trim(); if (t.length <= n) return t; const cut = t.slice(0, n).replace(/\s+\S*$/, ''); return (cut || t.slice(0, n)) + '…'; };
export const clip = (s: unknown, n: number): string => { const t = String(s ?? ''); return t.length > n ? t.slice(0, n - 1).trimEnd() + '…' : t; };
const stripMd = (s: unknown) => String(s || '').replace(/\*\*(.+?)\*\*/g, '$1').replace(/`([^`]+)`/g, '$1').replace(/^#+\s*/gm, '').replace(/^\s*[-*]\s+/gm, '');
export const projRel = (p: unknown): string => String(p || '').replace(/^~\/[^/]+\//, '').replace(/^\/(?:home|Users)\/[^/]+\/(?:projects\/)?[^/]+\//, '');
const baseName = (p: unknown) => projRel(p).split('/').pop() || '';
const dirName = (p: unknown) => { const r = projRel(p).split('/'); r.pop(); return r.join('/'); };
// halve the indentation (phones have ~46 columns) and drop the Read tool's line-number gutter
const tidy = (l: unknown) => String(l).replace(/^\s*\d+\t/, '').replace(/\t/g, '  ').replace(/^( {4})+/, (m) => '  '.repeat(m.length / 4)).replace(/\s+$/, '');

// ---------- messages: short chat-style summaries ----------
/** Deterministic fallback when no LLM summary exists: the first sentence, trimmed to ~15 words. */
export function fallbackSummary(text: unknown, max = 15): string {
  const s = stripMd(text).replace(/\s+/g, ' ').trim();
  const first = (s.match(/^.{12,}?[.!?](?=\s|$)/) || [s])[0];
  const w = first.split(' ');
  return w.length > max ? w.slice(0, max).join(' ').replace(/[,;:–-]+$/, '') + '…' : first;
}
/** A choice chip: "Round only the monthly total (Recommended)" → "Round only the monthly total ★ recommended". */
export const shortOption = (o: unknown, n = 60): string => { const rec = /\(recommended\)/i.test(String(o)); const s = String(o).replace(/\s*\(recommended\)\s*/i, '').trim(); return clip(s, n) + (rec ? ' ★ recommended' : ''); };

// ---------- which app shows a tool call ----------
const TEST_CMD = /\b(pytest|py\.test|jest|vitest|mocha|playwright\s+test|cargo\s+test|go\s+test|rspec|phpunit|tox|nox|unittest|ctest|node\s+--test|(?:npm|pnpm|yarn|bun)\s+(?:run\s+)?test)\b/;
const TEST_START = /^(?:\S*\/)?(?:(?:npx|bunx|pnpm\s+(?:exec|dlx)|yarn)\s+)?(?:pytest|py\.test|jest|vitest|mocha|playwright\s+test|cargo\s+test|go\s+test|rspec|phpunit|tox|nox|ctest|node\s+--test|(?:npm|pnpm|yarn|bun)\s+(?:run\s+)?test|python\d?\s+-m\s+(?:pytest|unittest))\b/;
// node:test's spec reporter: "ℹ pass 10" / "ℹ fail 4", failing tests as "✖ name (2.1ms)"
const NODE_COUNT = /^\s*ℹ (pass|fail) \d+\s*$/;
const TEST_OUT = /\b\d+ (passed|failed)\b|^Tests?:\s+\d|^test result:|^(ok|FAIL)\s+\S+\s+[\d.]+s$|^\s*ℹ (pass|fail) \d+\s*$/m;
// a wrapper in front of the command that does the work: timeout 60 …, nohup …, setsid …, env …, time …
const WRAPPER = /^(?:(?:timeout(?:\s+--?[\w-]+(?:=\S+)?)*\s+\d+(?:\.\d+)?[smhd]?|nohup|setsid|env|time)\s+)+/;
/**
 * A command split at the shell's control operators (; && || and, with `pipes`, |; with `lines`, new lines), never
 * inside quotes or after a backslash: `grep "a\|b" src` is one step with its pattern whole.
 */
export function splitTop(cmd: string, { pipes = true, lines = false } = {}): string[] {
  const out: string[] = []; let cur = '', q = '';
  for (let i = 0; i < cmd.length; i++) {
    const c = cmd[i]!;
    if (c === '\\' && q !== "'") { cur += c + (cmd[i + 1] ?? ''); i++; continue; }
    if (q) { if (c === q) q = ''; cur += c; continue; }
    if (c === '"' || c === "'") { q = c; cur += c; continue; }
    if ((c === '&' || c === '|') && cmd[i + 1] === c) { out.push(cur); cur = ''; i++; continue; }
    if (c === ';' || (pipes && c === '|') || (lines && c === '\n')) { out.push(cur); cur = ''; continue; }
    cur += c;
  }
  out.push(cur);
  return out;
}
/** A command's words as the shell reads them (quotes taken off, a backslash keeps the next character). */
export function argv(seg: string): string[] {
  const out: string[] = []; let cur = '', q = '', any = false;
  for (let i = 0; i < seg.length; i++) {
    const c = seg[i]!;
    if (q) { if (c === q) q = ''; else if (c === '\\' && q === '"' && /["\\$`]/.test(seg[i + 1] ?? '')) cur += seg[++i]; else cur += c; continue; }
    if (c === '"' || c === "'") { q = c; any = true; continue; }
    if (c === '\\') { cur += seg[++i] ?? ''; any = true; continue; }
    if (/\s/.test(c)) { if (cur || any) out.push(cur); cur = ''; any = false; continue; }
    cur += c;
  }
  if (cur || any) out.push(cur);
  return out;
}
const cleanSeg = (x: string) => x.trim().replace(/^\(+/, '').replace(/\)+$/, '').replace(/^(\w+=\S+\s+)+/, '').replace(WRAPPER, '').trim();
const segments = (cmd: unknown) => splitTop(String(cmd || '').split('\n')[0]!).map(cleanSeg).filter(Boolean);
/** Plumbing that is never the headline: a sourced env file (". x.env"), cd, export, sleep… */
const PLUMBING = /^(?:\.\s|(?:cd|export|set|unset|source|true|sleep)\b|ls\s+\.venv\b)/;
const mainSeg = (cmd: unknown) => segments(cmd).find(x => !PLUMBING.test(x)) || '';

/** The parts of a tool call the screen reads (a ToolCall, or a hand-made one in tests). */
export type CallLike = Pick<ToolCall, 'toolKind'> & Partial<Pick<ToolCall, 'tool' | 'title' | 'command' | 'diff' | 'locations' | 'id' | 'desc' | 'browse'>>;
export type ResultLike = Partial<Pick<ToolResult, 'ok' | 'excerpt' | 'screen'>>;

export function appFor(call: CallLike | null | undefined, result?: ResultLike | null): AppName | null {
  if (!call) return null;
  const k = call.toolKind, out = String(result?.excerpt || '');
  if (k === 'edit') return call.diff ? 'editor' : 'term';
  if (k === 'read') return 'files';
  if (k === 'search') return 'search';
  if (k === 'fetch' || call.browse) return 'browser';
  if (k !== 'execute') return null;
  const cmd = String(call.command || call.title || ''), seg = mainSeg(cmd);
  if (TEST_CMD.test(cmd) || TEST_OUT.test(out)) {
    // the test view shows a test run's outcome: tests that ran and decided the step. A step that failed with no
    // test failing (a script that crashed before the tests, a check after them) is not a green run, and a run
    // that counted nothing has only its output to show: both go where the command's other parts would
    if (!result) return 'tests';
    const c = testCounts(out);
    if (c.total > 0 && (result.ok !== false || c.failed + c.errors > 0)) return 'tests';
  }
  if (/^for\s+\w+\s+in\b[\s\S]*\b(cat|head)\b/.test(cmd) && !/\s>\s?[^&]/.test(seg)) return 'files';
  // a command of several steps that do different kinds of work ("grep … package.json; cat > log.ts <<EOF …;
  // npm run typecheck") is not the search its first word says: the terminal, under the agent's words for it
  // (reading a file and searching it are one kind: looking around)
  if (!/^\s*(for|while|until|if)\b/.test(cmd)) {
    const kinds = new Set(steps(cmd).map(segApp).map(a => a === 'files' ? 'search' : a));
    if (kinds.size > 1) return 'term';
  }
  return segApp(seg);
}
/** The app one step of a command belongs to, by the program that does the work. */
function segApp(seg: string): AppName {
  if (/^git\s+(ls-files|grep)\b|^(ls|find|tree|fd|grep|rg|ag|ack)\b/.test(seg)) return 'search';
  if (/^(git|gh)\s/.test(seg)) return 'git';
  if (/^(cat|head|tail|less|bat|sed\s+-n)\b/.test(seg) && !/\s>\s?[^&]/.test(seg)) return 'files';
  // the rest is a command, a request from the shell too (its method, path and status), not a web page: its answer is data
  return 'term';
}
/** The steps of a command (split at ; && || and new lines, heredoc bodies left out), each by its working part: a pipe's filters and the plumbing don't count. */
function steps(cmd: string): string[] {
  return splitTop(withoutHeredocs(cmd), { pipes: false, lines: true }).map(step => mainSeg(step)).filter(Boolean);
}
/** A command with its heredoc bodies left out ("cat > x <<EOF … EOF" → "cat > x <<EOF"). */
const withoutHeredocs = (cmd: string) => cmd.replace(/<<-?\s*['"]?(\w+)['"]?[^\n]*\n[\s\S]*?(?:\n\s*\1\s*(?=\n|$)|$)/g, '<<$1');

/** What a search looks for, from a search tool's call or the shell command: the words, the folder or file, a file pattern. */
export function searchOf(call: CallLike): { terms: string[]; where?: string; file?: string; glob?: string; list: boolean; nocase: boolean } {
  const none = { terms: [] as string[], list: false, nocase: false };
  const cmd = String(call.command || '');
  if (call.toolKind === 'search' && !cmd) {
    // a search tool: "grep <pattern>[ <path>]" (the path is its location), "glob <pattern>", "ls <path>"
    const title = String(call.title || ''), loc = call.locations?.[0];
    if (/^grep /.test(title)) { const pat = title.slice(5, loc && title.endsWith(` ${loc}`) ? -(loc.length + 1) : undefined); return { ...none, terms: termsOf(pat, true), ...whereOf(loc ? [loc] : []) }; }
    if (/^glob /.test(title)) return { ...none, glob: title.slice(5) };
    if (/^ls\b/.test(title)) return { ...none, list: true, ...whereOf([title.slice(3).trim()]) };
    return none;
  }
  const seg = steps(cmd).find(x => /^(?:git\s+grep|grep|egrep|fgrep|rg|ag|ack|find|fd|ls|tree|git\s+ls-files)\b/.test(x)) || mainSeg(cmd);
  const a = argv(seg), prog = a[0] === 'git' ? `git ${a[1]}` : a[0] || '';
  if (/^(ls|tree|git ls-files)$/.test(prog)) return { ...none, list: true, ...whereOf(a.slice(prog.startsWith('git') ? 2 : 1).filter(x => !x.startsWith('-'))) };
  if (prog === 'find') {
    const ni = a.findIndex(x => /^-i?(name|path)$/.test(x));
    return { ...none, list: ni < 0, ...(ni >= 0 ? { glob: a[ni + 1] } : {}), ...whereOf(a.slice(1).filter((x, i, all) => !x.startsWith('-') && !/^-/.test(all[i - 1] || '') && !/[()!]/.test(x)).slice(0, 1)) };
  }
  const VALUED = /^(-[fABCmgtTjdM]|--(?:file|max-count|glob|type|type-not|threads|max-depth|context|after-context|before-context|max-columns|colou?r|include|exclude|exclude-dir))$/;
  const pats: string[] = [], pos: string[] = [];
  let nocase = false, fixed = /^fgrep$/.test(prog), ext = /^(rg|ag|egrep)$/.test(prog);
  for (let i = prog.startsWith('git') ? 2 : 1; i < a.length; i++) {
    const x = a[i]!;
    if (x === '--') { pos.push(...a.slice(i + 1)); break; }
    if (x === '-e' || x === '--regexp') { pats.push(a[++i] ?? ''); continue; }
    if (x.startsWith('--regexp=')) { pats.push(x.slice(9)); continue; }
    if (VALUED.test(x)) { i++; continue; }
    if (x.startsWith('--')) { if (x === '--ignore-case') nocase = true; if (x === '--fixed-strings') fixed = true; continue; }
    if (x.startsWith('-') && x.length > 1) { const f = x.slice(1); if (/i/.test(f)) nocase = true; if (/F/.test(f)) fixed = true; if (/[EP]/.test(f)) ext = true; continue; }
    pos.push(x);
  }
  if (prog === 'fd') return { ...none, ...(pos[0] ? { glob: pos[0] } : { list: true }), ...whereOf(pos.slice(1)) };
  const pat = pats[0] ?? pos.shift() ?? '';
  const file = pos.length === 1 && /\.\w{1,6}$/.test(pos[0]!) ? projRel(pos[0]) : undefined;
  return { terms: termsOf(pat, fixed ? null : ext), ...whereOf(pos), ...(file ? { file } : {}), list: false, nocase };
}
/** A pattern in plain words: each alternative of a regex, its escapes and anchors taken off (ext: | alternates, not \|). */
function termsOf(pat: string, ext: boolean | null): string[] {
  if (ext === null) return pat ? [pat] : [];
  const alts = ext ? pat.split(/(?<!\\)\|/) : pat.split(/\\\|/);
  return [...new Set(alts.map(t => t.replace(/\\[bBAZz<>]|^\^|\$$/g, '').replace(/\(\?[:=!][^)]*\)/g, '').replace(/\.[*+]\??|\\[wsdS]+[*+?]?|\[[^\]]*\][*+?]?/g, '…').replace(/\\(.)/g, '$1').replace(/(?:…\s*)+/g, '…').replace(/^…|…$/g, '').trim()).filter(Boolean))];
}
/** The folder a search runs in, for its headline ("in server/src"): one path, or the first and how many more. */
function whereOf(paths: string[]): { where?: string } {
  const ps = paths.map(p => projRel(p).replace(/\/+$/, '')).filter(p => p && p !== '.' && p !== './' && !/^~\/[^/]+$/.test(p));
  return ps.length ? { where: ps[0] + (ps.length > 1 ? ` +${ps.length - 1}` : '') } : {};
}
/**
 * A browser tool's result, as a viewer reads it: the page's title (the page drawn on screen carries it), and a value the
 * step returned. Never code (a fenced block goes whole: the script that ran, the page's snapshot) nor the tool's notes.
 */
function pageOf(out: string): { title?: string; lines: ShotLine[] } {
  const text = out.replace(/```[\s\S]*?(?:```|$)/g, '');
  const title = text.match(/Page Title:\s*(.+)/)?.[1]?.trim();
  const result = text.match(/###\s*Result\s*\n([\s\S]*?)(?=\n###|$)/)?.[1] ?? (title ? '' : text);
  const body = result.split('\n').filter(l => l.trim() && !/^\s*(#{1,4}\s|await |-\s*Page (URL|Title)|\[Ran|-\s*\w+ \[ref=)/.test(l));
  return { ...(title ? { title: clip(title, 70) } : {}), lines: condense(body.join('\n'), 1).map(([t]) => [clip(prettify(t), 70), 'out'] as ShotLine) };
}
/** A JSON answer in a line: its keys, or how many items a list holds ("{ id, file, x, y }", "a list of 3"). */
export function jsonSummary(text: string): string | null {
  const t = text.trim(); if (!/^[[{]/.test(t)) return null;
  let v: unknown;
  try { v = JSON.parse(t); } catch {
    // cut short by the excerpt: the keys it shows
    const keys = [...new Set([...t.slice(0, 600).matchAll(/"([\w.-]{1,24})"\s*:/g)].map(m => m[1]!))];
    return keys.length ? `{ ${keys.slice(0, 5).join(', ')}${keys.length > 5 ? ', …' : ''} }` : null;
  }
  if (Array.isArray(v)) { const f = v[0]; return `a list of ${v.length}${f && typeof f === 'object' && !Array.isArray(f) ? `: { ${Object.keys(f).slice(0, 4).join(', ')}${Object.keys(f).length > 4 ? ', …' : ''} }` : ''}`; }
  if (v && typeof v === 'object') { const k = Object.keys(v); return k.length ? `{ ${k.slice(0, 5).join(', ')}${k.length > 5 ? ', …' : ''} }` : '{ }'; }
  return null;
}

/** A command as a headline: the segment that does the work, no env, no venv paths, no plumbing. */
export function shortCmd(cmd: unknown, n = PACE.headChars, prefer: RegExp | null = null): string {
  const raw = String(cmd || '');
  const segs = segments(raw.replace(/<<-?\s*['"]?(\w+)['"]?[\s\S]*$/, '<<$1'));
  // the preferred step may come on a later line, after a script's heredoc ("cat > x <<EOF … EOF\ncargo test")
  const later = prefer ? raw.replace(/<<-?\s*['"]?(\w+)['"]?[^\n]*\n[\s\S]*?\n\s*\1\s*(?=\n|$)/g, '<<$1').split('\n').flatMap(l => segments(l)) : [];
  let seg = (prefer && (segs.find(s => prefer.test(s)) || later.find(s => prefer.test(s)))) || segs.find(x => !PLUMBING.test(x) && !/^(tail|head)\s+-?n?\s*-?\d+$/.test(x)) || segs[0] || raw;
  seg = seg.replace(/(^|\s)(?:\.{0,2}\/)?(?:[\w.-]+\/)*\.?venv\/bin\//g, '$1').replace(/\s*\d?>&\d|\s*[12]?>\s*\/dev\/null/g, '').replace(/\s+/g, ' ').trim();
  if ((seg.match(/"/g) || []).length % 2) seg = seg.slice(0, seg.indexOf('"')).trim() + ' "…"';
  const more = segs.length > 1 || raw.includes('\n');
  return clip(seg + (more && !seg.endsWith('…') ? ' …' : ''), n);
}

const ERR = /^(\w+\.)*\w*(Error|Exception)\b(:|$)|^(error|fatal|panic)[:\s]/i;
/**
 * A command in plain words where the shell form says nothing ("$ python3 - <<EOF …"): an inline script by its language,
 * what it does to which files and the step it ends with ("python script · edits sea.rs · then cargo test"); a
 * heredoc write by its file; a request by its method and path. Any other command as itself ("$ npm run build").
 */
export function describeCmd(cmd: unknown, out = ''): string {
  const raw = String(cmd || '');
  const then = (after: string | null) => (after ? ` · then ${after}` : '');
  const w = raw.match(/^\s*cat\s*>\s*(\S+)\s*<</);
  if (w) return `write ${baseName(w[1])}${then(lastStep(raw, 0)) || (/Traceback|python/i.test(out) ? ' · then run python' : '')}`;
  const sc = inlineScript(raw);
  if (sc) { const t = touchedBy(sc.body); return `${sc.lang} ${sc.one ? 'one-liner' : 'script'}${t ? ` · ${t}` : ''}${then(lastStep(raw, sc.step))}`; }
  const rq = request(mainSeg(raw), out);
  if (rq) return rq;
  return '$ ' + shortCmd(raw);
}
const LANG: Record<string, string> = { python: 'python', node: 'node', deno: 'node', bun: 'node', tsx: 'node', 'ts-node': 'node', ruby: 'ruby', perl: 'perl', bash: 'shell', sh: 'shell', zsh: 'shell' };
const SCRIPT = /^(?:\S*\/)?(python\d?(?:\.\d+)?|node|deno|bun|tsx|ts-node|ruby|perl|bash|sh|zsh)\b/;
/** An inline script in a command (python3 - <<EOF …, node -e "…", python -c "…"): its language, its text and its step. */
export function inlineScript(cmd: string): { lang: string; body: string; one: boolean; step: number } | null {
  const all = steps(cmd), step = all.findIndex(s => SCRIPT.test(s) && (/<</.test(s) || /\s-[ce]\s/.test(` ${s} `)));
  if (step < 0) return null;
  const prog = all[step]!.match(SCRIPT)![1]!, lang = LANG[prog.replace(/\d.*$/, '')] || prog;
  const at = (re: RegExp) => cmd.match(re);
  const h = at(/(?:^|[;&|(\n]\s*)(?:\S*\/)?(?:python\d?(?:\.\d+)?|node|deno|bun|tsx|ts-node|ruby|perl|bash|sh|zsh)\b[^\n]*?<<-?\s*['"]?(\w+)['"]?[^\n]*\n([\s\S]*?)(?:\n\s*\1\s*(?=\n|$)|$)/);
  if (h) return { lang, body: h[2]!, one: false, step };
  const c = at(/(?:python\d?(?:\.\d+)?|node|deno|bun|ruby|perl|bash|sh|zsh)\s+(?:-\S+\s+)*-[ce]\s+(['"])([\s\S]*?)(?<!\\)\1/);
  return c ? { lang, body: c[2]!, one: true, step } : null;
}
// a file a script names: a quoted path with a file's extension
const FILE_EXT = 'py|pyi|js|mjs|cjs|ts|tsx|jsx|json|jsonl|md|txt|csv|tsv|toml|ya?ml|ini|cfg|rs|go|rb|java|kt|swift|c|h|cc|cpp|hpp|cs|php|css|scss|html?|svg|sql|sh|lock|xml|vue|svelte|lua|dart|ex|exs|log';
const PATH_LIT = new RegExp(`(['"\`])((?:[\\w.~@-]+/)*[\\w.@-]+\\.(?:${FILE_EXT}))\\1`, 'g');
const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&');
/** What a script does to the files it names, in words: "edits sea.rs", "reads data.json · writes out.csv". */
export function touchedBy(body: string): string {
  const by = new Map<string, string[]>();
  const seen = new Set<string>();
  for (const m of body.matchAll(PATH_LIT)) {
    const lit = m[0], path = m[2]!;
    if (seen.has(path)) continue; seen.add(path);
    // the names that hold it: p = 'x.rs', p = Path('x.rs'), p = ROOT / 'x.rs'
    const names = [...body.matchAll(new RegExp(`^\\s*(\\w+)\\s*=[^\\n=]*${esc(lit)}`, 'gm'))].map(x => x[1]!);
    const ref = `(?:${[esc(lit), ...names.map(n => `\\b${n}\\b`)].join('|')})`;
    const writes = new RegExp(`open\\(\\s*${ref}\\s*,\\s*['"][wax]|${ref}\\)?\\.write_(?:text|bytes)\\(|write(?:File(?:Sync)?|_text)\\(\\s*${ref}|\\.to_(?:csv|json)\\(\\s*${ref}|json\\.dump\\([^\\n]*${ref}`).test(body);
    const reads = new RegExp(`open\\(\\s*${ref}\\s*(?:\\)|,\\s*['"]r)|${ref}\\)?\\.read_(?:text|bytes)\\(|read(?:File(?:Sync)?|_csv|_json)\\(\\s*${ref}|json\\.load\\([^\\n]*${ref}`).test(body);
    const verb = writes && reads ? 'edits' : writes ? 'writes' : reads ? 'reads' : 'touches';
    by.set(verb, [...(by.get(verb) || []), baseName(path)]);
  }
  const parts = ['edits', 'writes', 'reads', 'touches'].filter(v => by.has(v)).slice(0, 2).map(v => {
    const ns = by.get(v)!; return `${v} ${ns.slice(0, 2).join(', ')}${ns.length > 2 ? ` +${ns.length - 2}` : ''}`;
  });
  return parts.join(' · ');
}
/** The steps a command goes on with after its step `from`, by name (the check after a script: "cargo test"; "npm run
 *  build, …, git commit"), or null. */
function lastStep(cmd: string, from: number): string | null {
  const names = [...new Set(steps(cmd).slice(from + 1).filter(s => !/^(echo|printf|true|wait)\b|^cat\s*$/.test(s)).map(stepName).filter(Boolean))];
  if (!names.length) return null;
  return names.length <= 2 ? names.join(', ') : `${names[0]}, …, ${names[names.length - 1]}`;
}
/** A step by its program and what it was asked to do ("cargo test", "npm run build", "git commit"), never its arguments. */
function stepName(seg: string): string {
  const a = argv(seg), p = (a[0] || '').replace(/^.*\//, '');
  if (/^(npm|pnpm|yarn|bun)$/.test(p) && a[1] === 'run' && a[2]) return `${p} run ${a[2]}`;
  if (/^python\d?(\.\d+)?$/.test(p) && a[1] === '-m' && a[2]) return `${p} -m ${a[2]}`;
  if (/^(npm|pnpm|yarn|bun|git|cargo|go|docker|kubectl|gh|uv|pip\d?|poetry|make|npx|bunx|deno|dotnet|mvn|gradle)$/.test(p) && a[1] && !a[1].startsWith('-')) return `${p} ${a[1]}`;
  return p;
}
/** A request made from the shell (curl, wget, http, xh): its method and path, and the status when the output says it. */
export function request(seg: string, out = ''): string | null {
  const a = argv(seg); if (!/^(curl|wget|http|xh)$/.test(a[0] || '')) return null;
  const url = a.find(x => /^https?:\/\/|^(localhost|127\.0\.0\.1|\[::1\])[:/]/.test(x)); if (!url) return null;
  const xi = a.findIndex(x => x === '-X' || x === '--request'), inline = a.find(x => /^-X[A-Z]+$|^--request=/.test(x));
  const method = (xi >= 0 ? a[xi + 1] : inline?.replace(/^-X|^--request=/, '')) || (a.some(x => /^(-d|--data(-\w+)?|--json|-F|--form)$|^--data/.test(x)) ? 'POST' : a[0] === 'http' || a[0] === 'xh' ? (a.find(x => /^(GET|POST|PUT|PATCH|DELETE|HEAD)$/.test(x)) || 'GET') : 'GET');
  let path = url.replace(/^https?:\/\//, '').replace(/^[^/]*/, '').replace(/[?#].*$/, '') || '/';
  if (path.length > 40) path = '…' + path.slice(-39);
  const status = out.match(/^HTTP\/[\d.]+ (\d{3})/m)?.[1] || (/-w\s*\S*http_code/.test(seg) ? out.trim().match(/(?:^|\n|\D)([1-5]\d\d)\s*$/)?.[1] : undefined);
  return `${method.toUpperCase()} ${path}${status ? ` → ${status}` : ''}`;
}
/** The files a command names (its arguments with a file's extension, or what an inline script touches), for the working view. */
export function filesNamed(cmd: string): string[] {
  const sc = inlineScript(cmd);
  const names = sc ? [...sc.body.matchAll(PATH_LIT)].map(m => m[2]!)
    : steps(cmd).flatMap(s => argv(s).slice(1)).filter(t => !t.startsWith('-') && new RegExp(`^[\\w./~@-]+\\.(?:${FILE_EXT})$`).test(t) && !/^\/dev\//.test(t));
  return [...new Set(names.map(n => projRel(n)))].slice(0, 6);
}
/** Python reprs read as plain values: {'2026-03': Decimal('1449.82')} → 2026-03: 1449.82 */
export const prettify = (l: unknown): string => String(l).replace(/Decimal\('([^']*)'\)/g, '$1').replace(/^\s*\{(.*)\}\s*$/, '$1').replace(/'([^']*)':\s*/g, '$1: ').replace(/'([^']*)'/g, '$1');

// the interesting lines of some output: errors first, then counts, then the tail
const dropCutFragments = (ls: string[]) => ls.filter((l, i) => !(l.trim().length < 12 && (ls[i - 1]?.trim() === '…' || ls[i + 1]?.trim() === '…')));
export function condense(text: unknown, n = 4): ShotLine[] {
  const ls = dropCutFragments(String(text || '').split('\n').map(tidy)).filter(l => l.trim() && l.trim() !== '…' && !/^[=\-_ ]{4,}$/.test(l.trim()) && !/^[.FEsx]{3,}(\s+\[\s*\d+%\])?$/.test(l.trim()));
  const uniq: string[] = []; for (const l of ls) if (!uniq.includes(l)) uniq.push(l);
  const score = (l: string) => /^\s*(\w+\.)*\w*(Error|Exception)\b|Error:|FAILED|fatal:|✗|panic:|^E\s/.test(l) ? 3
    : /\b\d+ (passed|failed|errors?|skipped)\b|\btotal\b/i.test(l) ? 2
    : /^\s*(File ".*", line|Traceback|at\s+\S+\s+\()/.test(l) ? -1 : 0;
  const keep = new Set<number>();
  for (const s of [3, 2]) for (let i = 0; i < uniq.length && keep.size < n; i++) if (score(uniq[i]!) === s) keep.add(i);
  for (let i = uniq.length - 1; i >= 0 && keep.size < n; i--) if (score(uniq[i]!) === 0) keep.add(i);
  return [...keep].sort((a, b) => a - b).map(i => {
    const u = uniq[i]!;
    return [clip(u.replace(/(\S) {3,}/g, '$1  '), 90), score(u) === 3 ? 'bad' : score(u) === 2 ? (/\bfailed|errors?\b/.test(u) && !/\b0 failed/.test(u) ? 'bad' : 'good') : 'out'] as ShotLine;
  });
}

/** One test as its runner reported it: its name, how it went, and for a failure the first line that says why. */
export interface TestRow { name: string; state: 'pass' | 'fail' | 'skip'; why?: string }
const T_MS = String.raw`(?:\s+\(?\d+(?:\.\d+)?\s*m?s\)?)?\s*$`;
// one test per line, per runner: node:test and jest/vitest ticks, Playwright's list, pytest -v, cargo, go test, TAP
const ROWS: Array<[RegExp, (m: RegExpMatchArray) => [string, TestRow['state']] | null]> = [
  [new RegExp(String.raw`^\s*([✓✔✘✗✕×✖])\s+\d+\s+(?:\[[^\]]+\]\s+›\s+)?\S+:\d+:\d+\s+›\s+(.+?)` + T_MS), m => [m[2]!.replace(/\s+›\s+/g, ' › '), /[✓✔]/.test(m[1]!) ? 'pass' : 'fail']], // Playwright list
  [new RegExp(String.raw`^\s*([✓✔])\s+(?!.*\(\d+ tests?)(.+?)` + T_MS), m => [m[2]!, 'pass']],
  [new RegExp(String.raw`^\s*([✘✗✕×✖])\s+(?!failing tests)(?!.*\(\d+ tests?)(.+?)` + T_MS), m => [m[2]!, 'fail']],
  [/^\s*[-↓]\s+(.+?)\s+\((?:skipped|todo)\)\s*$|^\s*﹣\s+(.+?)\s*$/, m => [m[1] || m[2]!, 'skip']],
  [/^(\S+?)::(\S+)\s+(PASSED|FAILED|ERROR|SKIPPED|XFAIL|XPASS)\b/, m => [`${baseName(m[1])} › ${m[2]}`, /PASSED|XPASS/.test(m[3]!) ? 'pass' : /SKIPPED|XFAIL/.test(m[3]!) ? 'skip' : 'fail']],
  [/^test (\S+) \.\.\. (ok|FAILED|ignored)\s*$/, m => [m[1]!, m[2] === 'ok' ? 'pass' : m[2] === 'FAILED' ? 'fail' : 'skip']],
  [/^\s*--- (PASS|FAIL|SKIP): (\S+)/, m => [m[2]!, m[1] === 'PASS' ? 'pass' : m[1] === 'FAIL' ? 'fail' : 'skip']],
  [/^(ok|not ok) \d+ (?:- )?(.+?)(?:\s+#\s*(SKIP|TODO).*)?$/, m => [m[2]!, m[3] ? 'skip' : m[1] === 'ok' ? 'pass' : 'fail']],
];
// where a failure's report starts (to find why it failed): Playwright's "1) … › title", jest's "● Suite › name",
// pytest's "___ test_name ___", cargo's "---- name stdout ----"
const FAIL_HEAD = /^\s*\d+\) .*›\s*(.+?)\s*[─-]*\s*$|^\s*● (.+?)\s*$|^_{3,} (\S+?) _{3,}$|^---- (\S+) stdout ----$/;
const WHY = /^\s*(?:E\s+)?((?:Expected|Received|expected|received|AssertionError|assert(?:ion)?\b|Error:|TypeError|ReferenceError|ValueError|KeyError|thread '[^']*' panicked|left:|right:|Timeout|Timed out|panic:).*)$/;
// a test file with its count (vitest "✓ src/a.test.ts (6 tests) 12ms", jest "PASS src/a.test.js")
const FILE_ROW = /^\s*(?:([✓✔❯×✗✘])\s+(\S+\.\w+)\s+\((\d+) tests?(?:\s*\|\s*(\d+) failed)?\)|(PASS|FAIL)\s+(\S+\.\w+)\s*(?:\([\d.]+\s*m?s\))?\s*$)/;
/** Why a failure failed, in one line, from the report lines after it: an expected/received pair, an assertion, a panic. */
function whyFrom(ls: string[], from: number, to: number): string | undefined {
  for (let j = from; j < Math.min(ls.length, to); j++) {
    const w = ls[j]!.match(WHY); if (!w) continue;
    let why = w[1]!.trim().replace(/\s{2,}/g, ' ').replace(/^AssertionError(?: \[\w+\])?:\s*/, '');
    const next = () => { for (let k = j + 1; k < Math.min(ls.length, j + 4); k++) if (ls[k]!.trim()) return ls[k]!.trim().replace(/^E\s+/, ''); return ''; };
    // a line that only introduces the next one ("…strictly equal:", "panicked at src/x.rs:10:5:"), and an
    // expected value whose received one follows: one line
    if (/panicked at/.test(why)) why = next() || why;
    else if (/:$/.test(why) && next().length < 70) why = `${why} ${next()}`;
    else if (/^expected/i.test(why) && /^received/i.test(next())) why = `${why} · ${next()}`;
    else if (/^Error: expect\(/.test(why)) { const ex = ls.slice(j + 1, j + 6).map(l => l.trim()).filter(l => /^(Expected|Received)/.test(l)); if (ex.length) why = ex.join(' · '); }
    return clip(why.replace(/\s{2,}/g, ' '), 90);
  }
  return undefined;
}
/**
 * The tests a run's output lists, in order, as the common runners print them (node:test, jest, vitest, Playwright,
 * pytest -v and its short summary, cargo, go test, TAP), each failure with the first line that says why. A runner
 * that lists only its files (vitest, jest without --verbose) gives one row per file.
 */
export function testRows(text: unknown): TestRow[] {
  const ls = String(text || '').split('\n');
  const rows: TestRow[] = [], at = new Map<TestRow, number>(), byName = new Map<string, TestRow>(), files: TestRow[] = [];
  const put = (name0: string, state: TestRow['state'], i: number, why?: string) => {
    const name = name0.trim().replace(/\s+/g, ' '), had = byName.get(name);
    if (had) { if (state === 'fail') had.state = 'fail'; if (why && !had.why) had.why = why; return; } // node:test lists its failures again
    const row: TestRow = { name: clip(name, 80), state, ...(why ? { why } : {}) }; rows.push(row); byName.set(name, row); at.set(row, i);
  };
  ls.forEach((l, i) => {
    if (/^\s*(?:ℹ|Tests?:|Test (?:Files|Suites):|test result:)/.test(l)) return;
    const f = l.match(FILE_ROW);
    if (f) { const n = f[3] ? ` · ${f[3]} tests` : ''; files.push({ name: clip(`${baseName(f[2] || f[6])}${n}`, 80), state: f[4] || /[❯×✗✘]/.test(f[1] || '') || f[5] === 'FAIL' ? 'fail' : 'pass' }); return; }
    for (const [re, fn] of ROWS) { const m = l.match(re); if (!m) continue; const r = fn(m); if (r) put(r[0], r[1], i); return; }
    // pytest's short summary: "FAILED tests/x.py::name - why"
    const ps = l.match(/^(?:FAILED|ERROR)\s+(\S+?)::(\S+)(?:\s+-\s+(.*))?$/);
    if (ps) put(`${baseName(ps[1])} › ${ps[2]}`, 'fail', i, ps[3] ? clip(ps[3], 90) : undefined);
  });
  for (const row of rows.filter(r => r.state === 'fail' && !r.why)) {
    // its report block (Playwright, jest, pytest, cargo), else the lines right after its own row (node:test), else go's
    // log lines just before its "--- FAIL" (written between "=== RUN" and the verdict)
    const title = row.name.split(' › ').pop()!;
    const h = ls.findIndex(l => { const m = l.match(FAIL_HEAD); const t = m && (m[1] || m[2] || m[3] || m[4] || '').trim(); return !!t && (t === row.name || t.endsWith(title) || row.name.endsWith(t)); });
    const end = (from: number) => { const k = ls.findIndex((l, j) => j > from && (FAIL_HEAD.test(l) || ROWS.some(([re]) => re.test(l)))); return k < 0 ? from + 14 : k; };
    if (h >= 0) row.why = whyFrom(ls, h + 1, end(h));
    const own = at.get(row)!;
    if (!row.why) row.why = whyFrom(ls, own + 1, end(own));
    if (!row.why && /^\s*--- FAIL/.test(ls[own]!)) { const run = ls.slice(0, own).findLastIndex(l => /^=== RUN/.test(l)); const log = ls.slice(run + 1, own).map(l => l.match(/^\s+\S+\.go:\d+: (.+)$/)?.[1]).find(Boolean); if (log) row.why = clip(log, 90); }
  }
  return rows.length ? rows : files;
}

export interface TestCounts { passed: number; failed: number; errors: number; skipped: number; total: number; dots: string }
export function testCounts(text: unknown): TestCounts {
  const t = String(text || '');
  // cargo prints a "test result:" line per suite (each crate, its integration tests, its doc-tests): the run is
  // their sum, not the last one (often the doc-tests' "0 passed")
  const suites = [...t.matchAll(/^test result: \w+\. (\d+) passed; (\d+) failed(?:; (\d+) ignored)?/gm)];
  if (suites.length) {
    const sum = (k: number) => suites.reduce((a, m) => a + Number(m[k] || 0), 0);
    const passed = sum(1), failed = sum(2), skipped = sum(3);
    return { passed, failed, errors: 0, skipped, total: passed + failed + skipped, dots: '' };
  }
  const last = (re: string) => { let m: RegExpExecArray | null, v: number | null = null; const g = new RegExp(re, 'gm'); while ((m = g.exec(t))) v = Number(m[1]); return v; };
  const passed = last('(\\d+) passed') ?? last('^\\s*ℹ pass (\\d+)\\s*$') ?? 0, failed = last('(\\d+) failed') ?? last('^\\s*ℹ fail (\\d+)\\s*$') ?? 0;
  const errors = last('(\\d+) errors?\\b') ?? 0, skipped = last('(\\d+) skipped') ?? last('^\\s*ℹ skipped (\\d+)\\s*$') ?? 0;
  const dots = (t.split('\n').find(l => /^[.FEsx]{3,}(\s+\[\s*\d+%\])?$/.test(l.trim())) || '').trim().split(/\s/)[0] || '';
  if (!(passed + failed + errors + skipped) && /^\s*--- (?:PASS|FAIL):/m.test(t)) {
    // go test prints no counts: its verdict lines are the count
    const rs = testRows(t).filter(r => !/ · \d+ tests$/.test(r.name)), n = (s: string) => rs.filter(r => r.state === s).length;
    return { passed: n('pass'), failed: n('fail'), errors: 0, skipped: n('skip'), total: rs.length, dots: '' };
  }
  return { passed, failed, errors, skipped, total: passed + failed + errors + skipped, dots };
}

// ---------- shots ----------
// shot = { app, head, ctx?, badge?, ok?, lines: [[text, kind]], ...app extras }
// line kinds: cmd out bad good add del ctx dim hit file gitM gitA gitD gitU link site
/** The agent's own words for a command ("Fix the last lint note; rerun the tests"): up to two headline rows. */
const DESC_CHARS = 80;
/** The windows a command shows in while it runs (its working view: planShot below). */
const COMMAND_APPS = new Set<string>(['term', 'tests', 'git', 'search']);
/** At most this many lines of real output scroll by as a result lands. */
export const SCROLL_LINES = 30;
/** A command's real output as the screen scrolls it: whole lines, tidied; none when it is too short to scroll. */
function outLines(result: ResultLike): string[] {
  const ls = String(result.screen || result.excerpt || '').split('\n').map(tidy).filter(l => l.trim()).map(l => clip(l.replace(/(\S) {3,}/g, '$1  '), 100));
  return ls.length >= 4 ? ls.slice(0, SCROLL_LINES) : [];
}
export function shotFor(call: CallLike, result?: ResultLike | null): Shot | null {
  const shot = shotOf(call, result);
  if (!shot || call.toolKind !== 'execute') return shot;
  // every command screen carries the agent's words for it: the terminal's headline, the title of the others
  if (call.desc) shot.title = wordClip(call.desc.replace(/\.$/, ''), DESC_CHARS);
  if (COMMAND_APPS.has(shot.app)) {
    // while it runs: the command itself (an inline script in words) and the files it names; when it lands: its real
    // output scrolls by (a test run's tests tick in instead; a search and a git step list what they printed already)
    const cmd = String(call.command || call.title || '');
    shot.cmd = shot.app === 'tests' && !inlineScript(cmd) ? `$ ${shortCmd(cmd, 48, TEST_START)}` : describeCmd(cmd, String(result?.excerpt || ''));
    const files = filesNamed(cmd); if (files.length) shot.touches = files;
    if (result && (shot.app === 'term' || shot.app === 'tests') && !shot.tests?.length) { const out = outLines(result); if (out.length) shot.out = out; }
  }
  return shot;
}
function shotOf(call: CallLike, result?: ResultLike | null): Shot | null {
  const app = appFor(call, result);
  if (!app) return null;
  const out = String(result?.excerpt || '');
  const ok = result ? result.ok !== false : null;
  const cmd = String(call.command || call.title || '');
  switch (app) {
    case 'tests': {
      // the screen's longer excerpt when there is one: every count line and the tests the runner listed
      const text = String(result?.screen || out);
      const c = testCounts(text);
      const failed = c.failed + c.errors;
      const head = !result ? 'running…' : c.total ? (failed ? `${failed} failed · ${c.passed} passed` : `${c.passed} passed`) : ok ? 'passed' : 'failed';
      const rows = result ? testRows(text) : [];
      const lines: ShotLine[] = [];
      // a failure: the failing tests by name, each with the first line that says why
      const bad = failed ? rows.filter(r => r.state === 'fail') : [];
      for (const r of bad.slice(0, 2)) { lines.push([`✗ ${r.name}`, 'bad']); if (r.why) lines.push([r.why, 'dim']); }
      if (bad.length > 2) lines.push([`+${bad.length - 2} more failing`, 'dim']);
      // a pass: at most one line, labelled — the first row the program printed after the tests
      if (!failed) {
        const ls = out.split('\n'), after = ls.slice(ls.findLastIndex(l => /\b\d+ (passed|failed)\b/.test(l) || NODE_COUNT.test(l)) + 1).map(l => l.trim());
        // (not the runner's own footer: when it started, how long it took)
        const prints = after.filter(l => /\d/.test(l) && l.split(/\s{2,}/).length >= 2 && !/^\s?[MADRU?]{1,2}\s/.test(l) && l.length > 10 && !/^(Start at|Duration|Time|Snapshots|Ran all|Test Suites|Tests?|Test Files)\b/i.test(l));
        if (prints.length) lines.push([`prints  ${prints[0]!.split(/\s{2,}/).join(' · ')}${prints.length > 1 ? `   +${prints.length - 1} more` : ''}`, 'out']);
        // a warning the build printed on the way (an unused function): green, with a note
        const warn = ls.map(l => l.trim()).find(l => /^warning: /.test(l) && !/generated \d+ warnings?/.test(l));
        if (warn) lines.push([clip(warn, 90), 'dim']);
        // the tests (or test files) that passed, the last few as the list ended, under the squares
        const ok = rows.filter(r => r.state === 'pass'), room = Math.min(4, PACE.maxLines - lines.length);
        if (ok.length > room) lines.push([`+${ok.length - room + 1} more`, 'dim']);
        for (const r of ok.slice(-(ok.length > room ? room - 1 : room))) lines.push([`✓ ${r.name}`, 'good']);
      }
      return { app, head, ok: result ? (failed ? false : ok) : null, ctx: shortCmd(cmd, 40, TEST_START), counts: c, lines, ...(rows.length >= 2 ? { tests: rows.slice(0, SCROLL_LINES).map(r => [r.name, r.state] as [string, string]) } : {}) };
    }
    case 'term': {
      const what = describeCmd(cmd, out);
      // the agent's own words for it, when it gave some ("Check the app is healthy"): the headline a viewer reads
      const said = call.desc ? wordClip(call.desc.replace(/\.$/, ''), DESC_CHARS) : null;
      if (ok === false) {
        // a failure reads as its error, in words; what it was for (or the command that ran) sits underneath
        const err = dropCutFragments(out.split('\n')).map(tidy).reverse().find(l => ERR.test(l.trim()));
        const m = err?.trim().match(/^((?:\w+\.)*\w*(?:Error|Exception))(?::\s*(.*))?$/);
        // tests that ran in the same step and passed are said, dimmed: they didn't save it
        const c = testCounts(out), ran: ShotLine[] = c.passed ? [[`${c.passed} ${c.passed === 1 ? 'test' : 'tests'} passed`, 'dim']] : [];
        return { app, head: m ? (m[2] || m[1]!) : err ? err.trim().replace(/^(error|fatal):\s*/i, '') : 'it failed', ok, badge: 'error', lines: [[said || what, 'dim'], ...ran] };
      }
      // success: what ran, and the one or two lines of output that mean something (a request's answer: what it holds)
      const json = request(mainSeg(cmd)) ? jsonSummary(out) : null;
      const lines = json ? [[json, 'out'] as ShotLine] : condense(out, 1).filter(l => l[1] !== 'bad').map(([t, k]) => [prettify(t), k] as ShotLine);
      return { app, head: said || what, ok, badge: result ? 'ok' : null, lines: said ? [[what, 'dim'], ...lines] : lines };
    }
    case 'git': {
      const seg = mainSeg(cmd).replace(/^git\s+/, '');
      const sub = seg.split(/\s+/)[0] || 'git';
      const lines: ShotLine[] = [];
      for (const l of out.split('\n')) {
        const m = l.match(/^\s?([MADRU?]{1,2})\s+(\S.*)$/);
        if (m && lines.length < PACE.maxLines) lines.push([`${projRel(m[2])}`, m[1] === '??' ? 'gitU' : m[1]!.includes('D') ? 'gitD' : m[1]!.includes('A') ? 'gitA' : 'gitM']);
      }
      const commit = out.match(/^\[(\S+)\s+([0-9a-f]{6,})\]\s+(.*)$/m);
      if (commit) return { app, head: `committed ${commit[2]!.slice(0, 7)}`, ctx: commit[1], ok, lines: [[clip(commit[3], 80), 'out'], ...condense(out.replace(commit[0], ''), 3)] };
      return { app, head: `git ${sub}` + (lines.length ? ` · ${lines.length} changed` : ''), ok, lines: lines.length ? lines : condense(out, PACE.maxLines) };
    }
    case 'search': {
      const q = searchOf(call);
      const rows = dropCutFragments(String(result?.screen || out).split('\n')).map(l => l.trim()).filter(l => l && l !== '…' && l !== '--' && !/^No (files|matches)/.test(l));
      const hits: ShotLine[] = [], extra: ShotLine[] = [];
      for (const r of rows) {
        // file:line:text; a search in one file prints line:text (its file is the command's); file names alone (-l, a listing)
        const m = r.match(/^(\S+?):(\d+):(.*)$/) || (q.file ? r.match(/^()(\d+):(.*)$/) : null);
        const f = !m && (r.match(/^\s*\d+\s+(\S+\.\w+)$/) || r.match(/^(\S+\.\w+|\S+\/\S*)$/));
        if (/^\d+\s+total$/.test(r)) extra.push([`${r.split(/\s+/)[0]} lines of code in all`, 'dim']);
        else if (m) hits.push([`${q.file ? baseName(q.file) : projRel(m[1]).replace(/^\.\//, '')}:${m[2]}`, 'hit', tidy(m[3]).trim()]);
        else if (f) hits.push([projRel(f[1]).replace(/^\.\//, ''), 'file']);
      }
      const list = q.list && !q.terms.length;
      const quoted = q.terms.slice(0, 2).map(t => `“${clip(t, 24)}”`).join(' or ') + (q.terms.length > 2 ? ` +${q.terms.length - 2}` : '');
      const where = q.file ? ` in ${baseName(q.file)}` : q.where ? ` in ${clip(q.where, 28)}` : '';
      const head = q.terms.length ? `Looking for ${quoted}${where}` : q.glob ? `Files named “${clip(q.glob, 24)}”${where}` : list ? `Files in ${q.where ? clip(q.where, 28) : 'the project'}` : shortCmd(cmd);
      const lines = [...hits.slice(0, PACE.maxLines - (extra.length ? 1 : 0) - (hits.length > PACE.maxLines ? 1 : 0))];
      if (hits.length > lines.length) lines.push([`+${hits.length - lines.length} more`, 'dim']);
      lines.push(...extra.slice(0, 1));
      const cut = /…/.test(String(result?.screen || out)) || rows.length >= SCROLL_LINES;
      const n = `${hits.length}${cut ? '+' : ''}`, names = hits.every(h => h[1] === 'file');
      return { app, head, ok, badge: hits.length && !list ? (names ? `${n} ${hits.length === 1 && !cut ? 'file' : 'files'}` : `${n} ${hits.length === 1 && !cut ? 'hit' : 'hits'}`) : null, lines, ...(q.terms.length ? { match: q.terms.flatMap(t => t.split('…')).filter(t => t.trim().length >= 2) } : {}), ...(q.nocase ? { nocase: true } : {}) };
    }
    case 'browser': {
      if (call.browse) {
        // drawn as a page: what was done to which element; the page's title once the result names it
        const b = call.browse, head = b.target ? `${b.act} ${b.target}` : b.act, pg = result && ok !== false ? pageOf(out) : { lines: [] as ShotLine[] };
        return { app, head: wordClip(head.charAt(0).toUpperCase() + head.slice(1), PACE.headChars), url: b.url || 'browser', ok, page: { act: b.act, ...(b.target ? { target: b.target } : {}), ...(pg.title ? { title: pg.title } : {}) }, lines: ok === false ? condense(out, 1) : pg.lines };
      }
      const title = String(call.title || '');
      if (call.tool === 'WebSearch' || /^search:/.test(title)) {
        const query = title.replace(/^search:\s*/, '');
        // a title cut off by the excerpt ends on whole words ("…rates as of 2 Oc…" → "…rates…")
        const titles = [...out.matchAll(/"title":"([^"]{3,})/g)].map(m => /…$/.test(m[1]!) ? m[1]!.replace(/…$/, '').split(' ').slice(0, -1).join(' ').replace(/(\s+(as|of|the|a|an|in|on|to|for|and|\d+))+$/i, '') + '…' : m[1]!);
        const sites = [...out.matchAll(/"url":"https?:\/\/([^"/]+)/g)].map(m => m[1]!.replace(/^www\./, ''));
        let lines: ShotLine[] = titles.slice(0, 3).flatMap((t, i): ShotLine[] => [[clip(t, 70), 'link'], ...(sites[i] ? [[sites[i]!, 'site'] as ShotLine] : [])]);
        if (!lines.length) lines = out.replace(/^Web search results for query:[^\n]*\n?/, '').split('\n').map(l => l.replace(/^Links:\s*\[?\{?"?title"?:?"?/, '').trim()).filter(l => l && l !== '…').slice(0, 3).map(l => [clip(l, 70), 'link'] as ShotLine);
        return { app, head: wordClip(query, 64), url: 'web search', ok, lines };
      }
      const url = title.replace(/^fetch\s+/, '').replace(/^(curl|wget)\s+(-\S+\s+)*/, '');
      const host = (url.match(/https?:\/\/([^/\s]+)/) || [null, url])[1]!;
      return { app, head: clip(host, 40), url: host, ok, lines: condense(out, 3).map(([t]) => [prettify(t), 'out'] as ShotLine) };
    }
    case 'files': {
      if (call.toolKind === 'read') {
        const name = projRel(call.locations?.[0] || String(call.title || '').replace(/^Read\s+/, ''));
        return filesShot([{ name, lines: previewLines(out) }]);
      }
      // the files it names: any path with a short extension, or the file a cat/head/tail/sed -n reads
      // ("sed -n 1,47p src/chat/ChatEntry.tsx", "cat bin/run"); a shell loop that cats many: one card per file
      const arg = mainSeg(cmd).match(/^(?:cat|head|tail|less|bat|nl|sed\s+-n)\b.*\s([^\s|;&<>'"-][^\s|;&<>'"]*)\s*$/)?.[1];
      const names = [...new Set([...cmd.split('\n')[0]!.split(/\s+/).map(t => t.replace(/[;"')]+$/, '')).filter(t => /^[\w./*~-]+\.[A-Za-z]\w{0,5}$/.test(t) && !/^\d/.test(t)), ...(arg ? [arg] : [])])];
      const split = (n: string) => out.includes(`=== ${n}`) ? (out.split(`=== ${n}`)[1] || '').split('\n=== ')[0] : '';
      // one file: the whole output is its page; never the command as a file's name
      const files = names.length === 1 ? [{ name: names[0]!, lines: previewLines(split(names[0]!) || out) }] : names.map(n => ({ name: n, lines: previewLines(split(n)) }));
      return filesShot(files.length ? files : [{ name: 'a file', lines: previewLines(out) }]);
    }
    case 'editor': {
      const d = call.diff!;
      const a = d.old ? d.old.split('\n') : [], b = String(d.new || '').split('\n');
      let p = 0; while (p < a.length && p < b.length && a[p] === b[p]) p++;
      let s = 0; while (s < a.length - p && s < b.length - p && a[a.length - 1 - s] === b[b.length - 1 - s]) s++;
      // the lines where the logic changed: docstrings and comments only when nothing else changed
      const code = /\.(py|m?js|tsx?|jsx|sh|rb|go|rs|java|c|h|cpp|toml|ya?ml|ini|cfg)$/.test(d.path);
      const da = code ? docMask(a) : a.map(() => false), db = code ? docMask(b) : b.map(() => false);
      const delAll = a.slice(p, a.length - s).map((l, i) => [l, da[p + i]] as const).filter(([l]) => l.trim());
      const addAll = b.slice(p, b.length - s).map((l, i) => [l, db[p + i]] as const).filter(([l]) => l.trim());
      const logic = delAll.some(x => !x[1]) || addAll.some(x => !x[1]);
      const del = delAll.filter(x => !logic || !x[1]).map(x => x[0]), add = addAll.filter(x => !logic || !x[1]).map(x => x[0]);
      const lines: ShotLine[] = [];
      // one line of context: the nearest code line above the change (a def, a class, a key)
      const ctxLine = a.slice(0, p).map((l, i) => [l, da[i]] as const).reverse().find(([l, dm]) => l.trim() && !dm);
      if (ctxLine) lines.push([tidy(ctxLine[0]), 'ctx']);
      const room = PACE.editorLines - lines.length;
      const nDel = Math.min(del.length, a.length ? Math.max(1, Math.floor(room / 3)) : 0);
      for (const l of del.slice(0, nDel)) lines.push([tidy(l), 'del']);
      // a new file opens on its body (its first function), not on the imports every file starts with
      const shown = !a.length && code ? fromBody(b, db).filter(l => l.trim()) : add;
      for (const l of shown.slice(0, PACE.editorLines - lines.length)) lines.push([tidy(l), 'add']);
      return { app, head: baseName(d.path), ctx: dirName(d.path), isNew: !d.old, plus: add.length, minus: del.length, ok, lines, ...(!d.old && d.lines ? { fileLines: d.lines } : {}) };
    }
  }
  return null;
}
// the lines every file starts with: imports, includes, a package line, a shebang, a "use strict"
const HEADER = /^\s*(?:import\b|export\s+(?:type\s+)?(?:\*|\{[^}]*\}?)\s*(?:as\s+\w+\s+)?from\b|export\s+\{\s*$|from\s+\S+\s+import\b|(?:const|let|var)\s+(?:\w+|\{[^}]*\})\s*=\s*require\(|require\(|use\s+[\w:{}, *]+;|#include\b|#!|package\s+[\w.]+;?\s*$|using\s+[\w.]+;|['"]use (?:strict|client|server)['"];?\s*$|mod\s+\w+;|extern\s+crate\b|@import\b|<\?php|\/\/\/\s*<reference)/;
/** A new file's lines from its body on: past the imports (an import over several lines too), blank and comment lines;
 *  the whole file when its body has fewer than two lines of code. */
function fromBody(ls: string[], doc: boolean[]): string[] {
  let i = 0;
  while (i < ls.length) {
    const l = ls[i]!;
    if (!l.trim() || doc[i]) { i++; continue; }
    if (!HEADER.test(l)) break;
    let depth = 0;
    for (;;) { depth += (ls[i]!.match(/[{(]/g) || []).length - (ls[i]!.match(/[})]/g) || []).length; i++; if (depth <= 0 || i >= ls.length) break; }
  }
  const body = ls.slice(i);
  return body.filter((l, k) => l.trim() && !doc[i + k]).length >= 2 ? body.filter((_, k) => !doc[i + k]) : ls;
}
// which lines of a snippet are docstring or comment lines (Python/JS/shell style)
function docMask(ls: string[]): boolean[] {
  let inDoc = false;
  return ls.map(l => {
    const t = l.trim(), q = (t.match(/"""|'''/g) || []).length;
    const doc = inDoc || q > 0 || /^(#|\/\/|\/\*|\*)/.test(t);
    if (q % 2) inDoc = !inDoc;
    return doc;
  });
}
/**
 * A command that WRITES a file (cat/tee heredoc, a python script rewriting a file) first shows what it
 * wrote, in the editor: real text taken from the command itself (often cut short by the excerpt).
 */
export function writeShotFor(call: CallLike | null | undefined): Shot | null {
  if (!call || call.toolKind !== 'execute') return null;
  const cmd = String(call.command || '');
  let path: string | null = null, body: string | null = null, old: string | null = null, isNew = false, m: RegExpMatchArray | null;
  // the write may be any step of the command ("grep x package.json; cat > src/log.ts <<'EOF' …"), not only the first
  if ((m = cmd.match(/(?:^|[;&|]|\n)\s*((?:cat|tee)\s*(?:-a\s+)?)>?\s*([\w./~-]+\.\w+)\s*(?:>\s*\/dev\/null\s*)?<<-?\s*['"]?(\w+)['"]?[^\n]*\n([\s\S]*)/))) { path = m[2]!; body = m[4]!.split(new RegExp(`\\n${m[3]}\\b`))[0]!; isNew = !/^tee\s+-a/.test(m[1]!); }
  else if ((m = cmd.match(/(?:^|[;&|]|\n)\s*cat\s*<<-?\s*['"]?(\w+)['"]?\s*>\s*([\w./~-]+\.\w+)[^\n]*\n([\s\S]*)/))) { path = m[2]!; body = m[3]!.split(new RegExp(`\\n${m[1]}\\b`))[0]!; isNew = true; }
  else if (/^\s*(\S*\/)?python\d?\s+-\s*<</.test(cmd) && /open\(|write_text|read_text/.test(cmd)) {
    // a python script editing a file: the path it opens, the new code it splices in ('''…''' / """…""")
    const pm = cmd.match(/['"]([\w./-]+\.(?:py|js|ts|mjs|toml|md|json|ya?ml|cfg|ini|txt|csv))['"]/);
    const bm = cmd.match(/(?:'''|""")\n?([\s\S]*?)(?:'''|"""|$)/);
    // s.replace("""old""", """new"""): the second block is what it writes, the first what it takes out
    const bs = [...cmd.matchAll(/(?:'''|""")\n?([\s\S]*?)(?:'''|""")/g)];
    const pair = bs.length >= 2 && /replace\(\s*$/.test(cmd.slice(0, bs[0]!.index)) && /^\s*,\s*$/.test(cmd.slice(bs[0]!.index! + bs[0]![0].length, bs[1]!.index));
    if (pm && bm) { path = pm[1]!; body = pair ? bs[1]![1]! : bm[1]!; old = pair ? bs[0]![1]! : null; }
  }
  if (!path || !body) return null;
  const ls = body.split('\n').map(tidy).filter(l => l.trim() && l.trim() !== '…');
  if (!ls.length) return null;
  // the code it wrote; docstrings and comments only when that's all there is
  const dm = docMask(ls), code = ls.filter((_, i) => !dm[i]);
  const line = (l: string, kind: string): ShotLine => [clip(l.replace(/…$/, '').trimEnd() + (l.endsWith('…') ? ' …' : ''), 200), kind];
  if (old != null) {
    // a replace: the lines it took out, then the lines it put in (only those that changed)
    const was = String(old).split('\n').map(tidy).filter(l => l.trim()), same = (a: string, b: string) => a.trim() === b.trim();
    const del = was.filter(l => !ls.some(x => same(x, l))), add = ls.filter(l => !was.some(x => same(x, l)));
    const show = [...del.map(l => line(l, 'del')), ...add.map(l => line(l, 'add'))].slice(0, PACE.editorLines);
    return { app: 'editor', head: baseName(path), ctx: dirName(path), isNew: false, plus: add.length, minus: del.length, ok: true, written: true, lines: show };
  }
  const show = (code.length >= 2 ? code : ls).slice(0, PACE.editorLines).map(l => line(l, 'add'));
  return { app: 'editor', head: baseName(path), ctx: dirName(path), isNew, plus: ls.length, minus: 0, ok: true, written: true, lines: show };
}
function previewLines(text: unknown): string[] { return String(text || '').split('\n').map(tidy).filter(l => l.trim() && l !== '…' && !/^\s*\d+\s*$/.test(l)).slice(0, 8).map(l => clip(l, 44)); }
/**
 * The shot a tool window draws at time t: a new step's window has nothing of its own until its headline is
 * due (headT), so until then it keeps the app's last, finished shot rather than sitting blank.
 */
export function shotOnScreen<T extends { headT: number }>(cur: T | undefined, last: T | undefined, t: number): T | undefined {
  return cur && last && t < cur.headT ? last : cur;
}
export function filesShot(files: Array<{ name: string; lines?: string[] }>): Shot {
  // the project's own folder (a search over it) reads "the project"; one entry per label
  const seen = new Set<string>();
  const fs: ShotFile[] = files.slice(0, 30).map(f => {
    const name = projRel(f.name), g = name.match(/^(?:(.*)\/)?\*\.(\w+)$/);
    const root = !name || name === '.' || name === './' || /^~\/[^/]+\/?$/.test(name);
    return { name, label: g ? `every .${g[2]} in ${(g[1] || '.').split('/').pop()}/` : root ? 'the project' : baseName(name), lines: previewLines((f.lines || []).join('\n')) };
  }).filter(f => (seen.has(f.label) ? false : (seen.add(f.label), true)));
  const globs = fs.some(f => /\*/.test(f.name));
  return { app: 'files', head: globs ? 'reading the codebase' : fs.length > 1 ? `reading ${fs.length} files` : `reading ${fs[0]?.label}`, files: fs, lines: [] };
}

// ---------- the timing contract ----------
/** The app a cue brings to the front (null: an overlay such as a notification or a pop-up). */
export function cueApp(type: string, data: { quiet?: boolean; app?: string } = {}): string | null {
  switch (type) {
    case 'chat.boss': case 'chat.reply': case 'chat.question': case 'chat.answer': return 'chat';
    case 'chat.typing': return data.quiet ? null : 'chat';
    case 'dm.typing': return 'dm';
    case 'colleague.task': case 'colleague.report': return 'dm';
    case 'shot': return data.app ?? null;
    case 'notes': return 'notes';
    case 'focus': return FOCUS_APP[data.app || ''] || data.app || null;
    case 'term': return 'term'; case 'editor': return 'editor'; case 'speedread': return 'files'; case 'browser': return 'browser';
    default: return null;
  }
}
// ---------- the word meter and the plans (the laptop plays them, the compiler plans with them) ----------
export const CODE = new Set(['add', 'del', 'ctx']);                              // code is texture: typed by line
export const WORDWISE = new Set(['out', 'bad', 'good', 'dim', 'link', 'site', 'cmd']); // readable lines: two words at a time
export const tokens = (text: unknown): string[] => String(text).trim().match(/\S+\s*/g) || [];      // words with their trailing space
const readFor = (words: number) => Math.min(2.2, Math.max(0.9, words / 5));       // reading what just settled, ~5 words/s

/**
 * ONE meter for everything that appears: ≤ PACE.wps new words/s, bursts ≤ PACE.burst (a GCRA meter).
 * Headlines and messages are forced (they land on time) but use the budget up, so the lines after them wait.
 */
export class WordMeter {
  tat = 0;
  booked: Array<[number, number]> = [];
  book(t: number, words: number, force = false): number {
    const tau = PACE.burst / PACE.wps;
    const at = force ? t : Math.max(t, this.tat - tau);
    this.tat = Math.max(this.tat, at) + words / PACE.wps;
    this.booked.push([at, words]);
    return at;
  }
  /** The window in front changed at t0: what the old one hadn't shown yet never will; give its words back. */
  unbook(t0: number): void {
    const keep = this.booked.filter(b => b[0] <= t0 + 1e-6).slice(-40);
    this.booked = keep; this.tat = 0;
    for (const [t, w] of keep) this.tat = Math.max(this.tat, t) + w / PACE.wps;
  }
}

export interface Plan { doneT: number; holdUntil: number }

/**
 * A tool shot coming to the front at t0: when its headline, result, lines and files land (doneT =
 * settled) and how long it holds the screen (settled + read; a failure longer).
 */
export function planShot(shot: Shot, t0: number, alt: boolean, meter: WordMeter): Plan & { t0: number; headT: number; revealT: number; payT: number; lineT: number[]; wordT: number[][]; fileT?: number[] } {
  const headT = t0 + (alt ? PACE.lead.alt : PACE.lead.same);
  // a tool that ran for a while shows its working view first (shot.wait: replay's compressed real wait; live: until its
  // result comes); then the result lands: its real output scrolls by (its tests tick in) and the summary follows
  const revealT = headT + (shot.wait || 0);
  const payT = revealT + Math.max(PAYOFF[shot.app] ?? 0.3, revealFor(shot));
  meter.book(headT, wordCount(shot.head), true);
  if (shot.app === 'tests') meter.book(payT, 2, true); // the result headline replaces "running…"
  let t = shot.app === 'tests' || shot.app === 'term' || shot.app === 'browser' || shot.wait ? payT : headT + 0.2;
  let words = wordCount(shot.head);
  const wordT: number[][] = [];
  const lineT = (shot.lines || []).map(([text, kind, extra], i) => {
    if (CODE.has(kind)) { const at = meter.book(t, 0); t = at + PACE.codeLine; return at; }
    if (!WORDWISE.has(kind)) { const n = wordCount(text + ' ' + (extra || '')); words += n; const at = meter.book(t, n); t = at + PACE.lineMin; return at; }
    const w = tokens(text), times: number[] = []; words += w.length;
    for (let k = 0; k < w.length; k += 2) { const at = meter.book(t, Math.min(2, w.length - k)); times.push(at, at); t = at; }
    wordT[i] = times.slice(0, w.length); t += PACE.lineMin; return times[0] ?? t;
  });
  let fileT: number[] | undefined;
  if (shot.app === 'files' && shot.files) { // the speed-read: names tick past, one word each
    const n = shot.files.length, per = Math.min(0.2, Math.max(0.08, 1.2 / n));
    let ft = headT + 0.15; fileT = shot.files.map(() => { const at = meter.book(ft, 1); ft = at + per; return at; }); t = ft;
  }
  const doneT = Math.max(t, payT);
  const holdUntil = Math.max(t0 + PACE.minHold, doneT + readFor(words) + (shot.ok === false ? PACE.failExtra : 0));
  return { t0, headT, revealT, payT, wordT, lineT, ...(fileT ? { fileT } : {}), doneT, holdUntil };
}
/** How long a result's real output takes to scroll by (its tests to tick in): steady, about 20 lines a second, at most 1.6 s. */
export function revealFor(shot: Pick<Shot, 'ok' | 'out' | 'tests'>): number {
  const n = shot.ok == null ? 0 : shot.tests?.length || shot.out?.length || 0;
  return n ? Math.min(1.6, 0.3 + 0.045 * n) : 0;
}
/** A chat or DM message: mine are typed (and a question's choices pop in after), theirs land whole after "typing…". */
export function planMessage(type: string, data: { text?: string; options?: string[]; quote?: string | null }, t0: number, alt: boolean, meter: WordMeter): Plan & { at: number; msgT: number; optT?: number[] } {
  const at = t0 + (alt ? PACE.lead.alt : PACE.lead.same), text = String(data.text || '');
  if (type === 'chat.reply' || type === 'chat.question' || type === 'colleague.task') {
    const w = text.split(' '); let off = 0;
    for (let i = 0; i < w.length; i += 3) { meter.book(at + off / PACE.typeCps, Math.min(3, w.length - i), true); off += w.slice(i, i + 3).join(' ').length + 1; }
    let doneT = at + text.length / PACE.typeCps;
    const optT = (data.options || []).map(o => { const a = meter.book(doneT, wordCount(o)); doneT = a + 0.3; return a; });
    return { at, msgT: at, optT, doneT, holdUntil: Math.max(t0 + PACE.minHold, doneT + readFor(wordCount(text) * 0.4)) };
  }
  const msgT = at + (type === 'colleague.report' ? PAYOFF.dm! : PAYOFF.chat!), words = wordCount(text) + wordCount(data.quote || '');
  meter.book(msgT, words, true);
  return { at, msgT, doneT: msgT, holdUntil: Math.max(t0 + PACE.minHold, msgT + readFor(words)) };
}
/** A notification over the window in front. */
export function planNotify(t: number, text: string, meter: WordMeter): Plan {
  const at = t + PAYOFF.notify!; meter.book(at, wordCount(text), true); return { doneT: at, holdUntil: t + DWELL.notify };
}
