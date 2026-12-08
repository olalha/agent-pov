// Text helpers shared by the readers: excerpts, test-runner output, unparseable lines.
import type { Browse, Redact } from '../types/events.ts';

export const EXCERPT = 200;

export const clip = (s: unknown, n = EXCERPT): string => {
  const t = String(s ?? '').replace(/\s+\n/g, '\n').trim();
  return t.length > n ? t.slice(0, n - 1) + '…' : t;
};

/** A test runner's count line: "31 passed" (pytest, jest), "ℹ fail 1" (node:test's spec reporter). */
export const COUNT_LINE = /\b\d+ (passed|failed|errors?)\b|^\s*ℹ (pass|fail) \d+\s*$/;
// node:test names a failing test "✖ name (2.1ms)" and repeats the list under "✖ failing tests:"
const NODE_FAILING = /^✖ (?!failing tests)/;
// cargo prints one "test result:" line per suite (each crate, its integration tests, its doc-tests)
const CARGO_SUITE = /^test result: \w+\. \d+ passed/;
const NONZERO = /\b[1-9]\d* (passed|failed|errors?)\b|ℹ (pass|fail) [1-9]/;

// the line that names a hard error: the exception after a traceback, a compiler error, a panic, git's fatal
const HARD_ERROR_LINE = /^(\w+\.)*\w*(Error|Exception)(: |$)|^error(\[E\d+\])?: |^thread '[^']*' panicked at|^fatal: /;

const EXCERPT_HEAD = { lines: 3, chars: 100 }, EXCERPT_TAIL = { lines: 6, chars: 240 };
/** One output line in an excerpt: an over-long line is cut at its end, never its start. */
const EXCERPT_LINE = 120;
const cutLine = (l: string) => (l.length > EXCERPT_LINE ? l.slice(0, EXCERPT_LINE - 1).trimEnd() + '…' : l);

/**
 * Head and tail of command output, in whole lines (never a line that starts mid-word): its first lines, its
 * last lines (the counts and the error are at the end), and, from the middle, what a test run printed before a
 * report followed it (the first failing test, every non-empty cargo suite, the last counts) and the last hard
 * error. Skipped stretches read "…".
 */
export const headTail = (s: unknown): string => {
  const t = String(s ?? '').trim();
  if (t.length <= EXCERPT) return t;
  const ls = t.split('\n').map(l => l.trimEnd());
  const keep = new Set<number>();
  const take = (order: number[], max: { lines: number; chars: number }) => {
    let chars = 0, n = 0;
    for (const i of order) {
      const l = ls[i]!; if (!l.trim()) continue;
      const len = Math.min(l.length, EXCERPT_LINE);
      if (n && (n >= max.lines || chars + len > max.chars)) break;
      keep.add(i); chars += len; n++;
    }
  };
  const idx = ls.map((_, i) => i);
  take(idx, EXCERPT_HEAD);
  take([...idx].reverse(), EXCERPT_TAIL);
  const where = (re: RegExp) => idx.filter(i => re.test(ls[i]!));
  const counts = where(COUNT_LINE);
  for (const i of [...where(NODE_FAILING).slice(0, 1), ...where(CARGO_SUITE).filter(i => NONZERO.test(ls[i]!)).slice(-8), ...counts.slice(-3), ...where(HARD_ERROR_LINE).slice(-1)]) keep.add(i);
  const out: string[] = [];
  let prev = -1;
  for (const i of [...keep].sort((a, b) => a - b)) {
    if (prev >= 0 && ls.slice(prev + 1, i).some(l => l.trim())) out.push('…');
    out.push(cutLine(ls[i]!)); prev = i;
  }
  if (ls.slice(prev + 1).some(l => l.trim())) out.push('…');
  return out.join('\n');
};

// a test runner's line for one test, or the line that starts a failure's report (node:test, jest/vitest, Playwright,
// pytest -v, cargo, go test, PASS/FAIL per file), and the lines that say why a test failed
const TEST_ROW = /^\s*(?:[✓✔✗✘✕×✖]\s|(?:PASS|FAIL)\s+\S|ok\s+\d+\s|not ok\s+\d+\s|--- (?:PASS|FAIL):|test \S+ \.\.\. (?:ok|FAILED|ignored)|\S+::\S+ (?:PASSED|FAILED|ERROR|SKIPPED)|(?:FAILED|ERROR)\s+\S+::|\d+\) .*›|● .+ › )/;
const WHY_LINE = /^\s*(?:Expected|Received|expected|received|Error:|AssertionError|assert|E\s{2,}|thread '[^']*' panicked|left:|right:|\+\s+Received|-\s+Expected|Timeout|TypeError|ReferenceError|at\s+\S+:\d+)/;
const SUMMARY = /\b\d+ (passed|failed|skipped|errors?)\b|^\s*ℹ (?:pass|fail|tests|suites|skipped) \d+|^\s*Tests?:\s+\d|^\s*Test Files\s|^test result:|^(?:ok|FAIL)\s+\S+\s+[\d.]+s$/;

/** What the laptop may show of a command's output, kept apart from the narrator's short excerpt. */
export const SCREEN = { lines: 30, chars: 2400 } as const;
/**
 * A command's output for the screen: up to SCREEN.lines whole lines, so its real output can scroll by when it lands
 * and a test run can list its tests. A longer output keeps what a viewer looks for: every failing test with the first
 * lines that say why, the summaries and counts, the last hard error, the per-test lines, then its first and last lines.
 * Skipped stretches read "…". Empty when the narrator's excerpt already holds the whole output.
 */
export function screenExcerpt(s: unknown): string {
  const t = String(s ?? '').trim();
  if (t.length <= EXCERPT) return '';
  const ls = t.split('\n').map(l => cutLine(l.trimEnd()));
  const idx = ls.map((_, i) => i).filter(i => ls[i]!.trim());
  const keep = new Set<number>();
  let chars = 0;
  const add = (i: number) => {
    if (keep.has(i) || keep.size >= SCREEN.lines || chars + ls[i]!.length > SCREEN.chars) return false;
    keep.add(i); chars += ls[i]!.length + 1; return true;
  };
  const where = (re: RegExp) => idx.filter(i => re.test(ls[i]!));
  const failing = where(/^\s*(?:[✗✘✕×✖]\s|FAIL\s|not ok\s|--- FAIL:|test \S+ \.\.\. FAILED|\S+::\S+ (?:FAILED|ERROR)|(?:FAILED|ERROR)\s+\S+::|\d+\) .*›|● .+ › )/);
  // each failure with the first two lines that say why (Expected / Received, an assertion, a panic)
  for (const i of failing.slice(0, 6)) { add(i); let n = 0; for (const j of idx) if (j > i && n < 2 && j <= i + 8 && WHY_LINE.test(ls[j]!)) { add(j); n++; } }
  for (const i of [...where(SUMMARY), ...where(HARD_ERROR_LINE).slice(-1)]) add(i);
  for (const i of where(TEST_ROW).slice(0, 16)) add(i);
  for (const i of idx.slice(0, 4)) add(i);
  for (const i of idx.slice(-10).reverse()) add(i);
  for (const i of idx) if (!add(i) && keep.size >= SCREEN.lines) break; // room left: the rest in order
  const out: string[] = [];
  let prev = -1;
  for (const i of [...keep].sort((a, b) => a - b)) {
    if (prev >= 0 && ls.slice(prev + 1, i).some(l => l.trim())) out.push('…');
    out.push(ls[i]!); prev = i;
  }
  if (ls.slice(prev + 1).some(l => l.trim())) out.push('…');
  const text = out.join('\n');
  return text === headTail(t) ? '' : text;
}

/** How much of a file written whole the screen keeps (an edit keeps 600 characters a side). */
export const WRITE_CHARS = 1500;
/** An edit's new text as the narrator reads it (and the timeline times it): its first 600 characters, also for a file
 *  written whole, whose longer start is for the screen only. */
export const editHead = (s: string): string => (s.length > 600 ? s.slice(0, 599) + '…' : s);
/** A whole file written: its start (enough to reach its body past the imports) and its real length in lines. */
export function writeDiff(path: string, content: string): { path: string; old: string; new: string; lines: number } {
  const lines = content.replace(/\n$/, '').split('\n').length;
  return { path, old: '', new: clip(content, WRITE_CHARS), lines: content.trim() ? lines : 0 };
}

/**
 * Claude Code's own notes to the model inside a tool's result: never output a viewer should read. A note that
 * says something (a command left running in the background) becomes plain words.
 */
export function stripHarnessNotes(s: unknown): string {
  return String(s ?? '')
    .replace(/<system-reminder>[\s\S]*?<\/system-reminder>/g, '')
    .replace(/^Exit code \d+\n?/, '') // the result's own failure flag says it
    .replace(/^\(Bash completed with no output\)\s*$/gm, '')
    .replace(/^\[This command modified \d+ files? you've previously read:[\s\S]*?Call Read before editing\.\]\s*$/gm, '')
    .replace(/^Shell cwd was reset to .*$/gm, '')
    .replace(/^Command running in background with ID: .*$/gm, 'running in the background')
    // a long output saved to a file: its preview stays, the wrapper goes
    .replace(/^<\/?persisted-output>\s*$/gm, '').replace(/^Output too large \([^)]*\)\. Full output saved to: .*$/gm, '').replace(/^Preview \(first [^)]*\):\s*$/gm, '')
    .replace(/\n{3,}/g, '\n\n').trim();
}

/**
 * A long command for the screen: its start and its end (the step that checks the work often comes last:
 * "… && cargo test"), in whole lines where it has them.
 */
export function clipCommand(cmd: unknown, n = 400): string {
  const t = String(cmd ?? '').trim();
  if (t.length <= n) return t;
  const headMax = Math.round(n * 0.7), tailMax = n - headMax - 3;
  const ls = t.split('\n');
  let h = 0, k = ls.length, used = 0;
  while (h < ls.length && used + ls[h]!.length + 1 <= headMax) used += ls[h++]!.length + 1; // whole lines from the start
  used = 0;
  while (k > h + 1 && used + ls[k - 1]!.length + 1 <= tailMax) used += ls[--k]!.length + 1; // whole lines from the end
  // a first line too long for the head is cut at its end; a last line too long for the tail keeps its end
  const head = h ? ls.slice(0, h) : [ls[0]!.slice(0, headMax - 1) + '…'];
  const tail = k < ls.length ? ls.slice(k) : ['…' + ls[ls.length - 1]!.slice(-(tailMax - 1))];
  return [...head, '…', ...tail].join('\n');
}

/**
 * A crash or a compile error in a command's output: a Python traceback, a Rust compile error, a panic. It fails
 * the step whatever test counts follow it (a script that crashed, then `; cargo test` that passed: the exit code
 * is the tests', the step still failed).
 */
export const HARD_ERROR = /^Traceback \(most recent call last\):|^error(\[E\d+\])?: |^thread '[^']*' panicked at/m;
export const hardError = (out: unknown): boolean => HARD_ERROR.test(String(out ?? ''));

/**
 * Did a shell command fail, judged from its output (Claude Code's Bash results carry no exit code when it is 0,
 * and a chain's exit code is its last command's)? A hard error decides; then node:test's last "ℹ fail N";
 * otherwise failure words, but not code that merely mentions Error (`throw new Error(…)` in a diff or a file
 * being shown), and not a test run that says "0 failed".
 */
export function bashFailed(raw: unknown): boolean {
  const s = String(raw);
  if (hardError(s)) return true;
  const counts = [...s.matchAll(/^\s*ℹ fail (\d+)\s*$/gm)].map(m => Number(m[1]));
  if (counts.length) return counts[counts.length - 1]! > 0;
  return /\b(FAILED|Traceback|failed)\b|(?<!new )\bError\b(?!\s*\()/.test(s) && !/\b0 failed\b/.test(s);
}

export function stripReminders(text: unknown): string {
  return String(text).replace(/<system-reminder>[\s\S]*?<\/system-reminder>/g, '').trim();
}

/** Raw harness rows are untyped JSON: readers check every field they use. */
export type Row = any;

/**
 * JSONL text → rows. Unparseable lines (a partial last line while the file is being written, an
 * unknown schema) are skipped and reported, never fatal.
 */
export function parseRows(text: string, onError: (msg: string) => void = () => {}): Row[] {
  const rows: Row[] = [];
  for (const l of text.split('\n')) {
    if (!l.trim()) continue;
    try { rows.push(JSON.parse(l)); } catch (e) { onError((e as Error).message); }
  }
  return rows;
}

// ---- browser actions and messages to other agents: what a viewer can follow, never what was typed

/** A page address for the address bar: host and path only (a query or a fragment can hold a token). */
export function pageUrl(u: unknown): string {
  const s = String(u ?? '').trim();
  try {
    const x = new URL(s);
    if (x.protocol === 'about:' || x.protocol === 'data:') return x.protocol.replace(':', '');
    return clip(`${x.host}${x.pathname === '/' ? '' : x.pathname}`, 80);
  } catch { return clip(s.replace(/[?#].*$/, ''), 80); }
}

// Playwright MCP (mcp__playwright__browser_click, OpenCode's playwright_browser_click) and Claude in Chrome
const BROWSER_TOOL = /(?:^|_)browser_([a-z_]+)$|^mcp__claude-in-chrome__([a-z_]+)$/;
const ACTS: Record<string, string> = {
  navigate: 'open', navigate_back: 'go back', click: 'click', type: 'type into', fill_form: 'fill in a form',
  press_key: 'press', take_screenshot: 'take a screenshot', screenshot: 'take a screenshot', snapshot: 'read the page',
  evaluate: 'run a script in the page', run_code: 'run a script in the page', run_code_unsafe: 'run a script in the page',
  javascript_tool: 'run a script in the page', wait_for: 'wait for', resize: 'resize the window', console_messages: 'read the console',
  read_console_messages: 'read the console', network_requests: 'check the network', close: 'close the browser', hover: 'point at',
  select_option: 'pick an option', drag: 'drag', drop: 'drop', file_upload: 'upload a file', handle_dialog: 'answer a dialog',
  tabs: 'switch tabs', find: 'find', emulate_media: 'switch the colour scheme', read_page: 'read the page', get_page_text: 'read the page',
  form_input: 'fill in a form',
};
// Claude in Chrome's one "computer" tool: its action says what it does
const COMPUTER: Record<string, string> = { screenshot: 'take a screenshot', left_click: 'click', right_click: 'right-click', double_click: 'double-click', type: 'type', key: 'press', scroll: 'scroll', mouse_move: 'point at', left_click_drag: 'drag', wait: 'wait' };

/** True for a browser tool's name. */
export const isBrowserTool = (name: string): boolean => BROWSER_TOOL.test(name);

/**
 * A browser action in plain words, from the tool's name and a few safe inputs: the page, the element's own
 * description, a key, a size. Never the text typed into a page (it can be a password). `page` is the page the
 * browser is on (the reader keeps it from the last "open").
 */
export function browserAction(name: string, i: Row, R: Redact, page?: string): Browse | null {
  const m = BROWSER_TOOL.exec(name); if (!m) return null;
  const op = m[1] || m[2] || '';
  const act = op === 'computer' ? COMPUTER[String(i?.action || '')] || 'use the page' : ACTS[op] || op.replace(/_/g, ' ');
  const words = (v: unknown, n = 60) => R(clip(String(v ?? '').replace(/\s+/g, ' ').trim(), n));
  let target: string | undefined;
  if (op === 'navigate') target = i?.url ? R(pageUrl(i.url)) : undefined;
  else if (['click', 'hover', 'type', 'select_option', 'drag', 'file_upload', 'find'].includes(op)) target = words(i?.element || i?.ref_description || i?.query || i?.startElement);
  else if (op === 'press_key') target = words(i?.key, 20);
  else if (op === 'wait_for') target = i?.text ? `“${words(i.text, 40)}”` : i?.time ? `${Number(i.time)} s` : undefined;
  else if (op === 'resize' && i?.width && i?.height) target = `${Number(i.width)}×${Number(i.height)}`;
  else if (op === 'computer' && i?.action === 'key') target = words(i?.text, 20);
  return { act, ...(target ? { target } : {}), ...(page ? { url: page } : {}) };
}

/** A message one agent sends another (Claude Code's SendMessage): its first line, which says what it is about. */
export function agentMessage(name: string, i: Row, R: Redact): { to: string; text: string } | null {
  if (name !== 'SendMessage' || !i?.to) return null;
  const first = String(i.message || i.summary || '').split('\n').map(l => l.trim()).find(Boolean) || '';
  if (!first) return null;
  return { to: String(i.to).slice(0, 120), text: R(clip(first, 140)) };
}
