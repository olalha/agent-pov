// Redaction for anything that leaves the process: the narrator's model, the voice, the session
// store and the browser. Order matters: literal secret values first (a later pattern could rewrite
// part of a secret so the literal no longer matches and the rest leaks), then key=value secrets,
// then token patterns and machine identifiers (makeRedactor).
import { readFileSync, existsSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { hostname, userInfo } from 'node:os';
import type { Redact } from '../types/events.ts';

export interface RedactorOptions {
  /** A project path to hide, and what it reads as instead. */
  root?: string | null;
  rootAlias?: string;
  /**
   * Names of the tools or agents that relay messages into the session (an orchestrator, a chat
   * bridge). They never show by name: each reads as "the office". A name in capitals ("HQ")
   * matches only in capitals, so it never hits ordinary words or code.
   */
  relayNames?: string[];
  /**
   * The prefix a relaying tool puts in front of the messages it types into a session (a regular
   * expression's source, matched at the start of a message), removed so the narrator sees only the
   * message. None by default: set it for the relay you use (POV_RELAY_PREFIX).
   */
  relayPrefix?: string | null;
  /** Host names to hide (default: this machine's); each reads as "laptop". */
  hostnames?: string[];
  /** User names whose "name@host" (a shell prompt, an ssh target) reads as "dev@laptop" (default: the user running
   *  this). root@host reads as "root@laptop" whatever this says. */
  users?: string[];
}

/** The user running this process ('' when the system has no name for it, as in some containers). */
function currentUser(): string {
  try { return userInfo().username; } catch { return process.env.USER || process.env.USERNAME || ''; }
}

const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

type Rule = [RegExp, string | ((m: string, ...a: string[]) => string)];

/** Token patterns and machine identifiers (the last stage). */
export function makeRedactor(root: string | null = null, { rootAlias = '~/project', relayNames = [], relayPrefix = null, hostnames = [hostname()], users = [currentUser()] }: Omit<RedactorOptions, 'root'> = {}): Redact {
  const rules: Rule[] = [];
  if (root) rules.push([new RegExp(escapeRe(root), 'g'), rootAlias]);
  const names = relayNames.map(s => s.trim()).filter(Boolean);
  const nameRe = (n: string) => escapeRe(n).replace(/\\? /g, '[\\s-]+');
  const isCaps = (n: string) => n === n.toUpperCase() && /[A-Z]/.test(n);
  rules.push(
    [/\/tmp\/claude-\d+\/[^\s"')]+/g, '/tmp/…'],
    [/\/home\/[A-Za-z0-9_][A-Za-z0-9_.-]*/g, '~'],
    [/\/Users\/[A-Za-z0-9_.-]+/g, '~'],
    // Windows, with either slash and the doubled backslashes of JSON text; a user folder may hold spaces
    [/\b[A-Za-z]:[\\/]+Users[\\/]+[^\\/"'\n,;)\]]+/gi, '~'],
    [/\b(sk|pk|rk)-[A-Za-z0-9_-]{16,}/g, '«redacted»'],
    [/\b(ghp|gho|github_pat|glpat|xox[abp])[-_A-Za-z0-9]{16,}/g, '«redacted»'],
    // a long run of base64 or hex with a digit in it (a key, a token, a hash); a long path of plain words is no blob
    [/\b(?=[A-Za-z0-9+/]*\d)[A-Za-z0-9+/]{40,}={0,2}/g, '«blob»'],
    [/\b[\w.-]+@[\w-]+\.[\w.]+\b/g, '«email»'],
    [/\broot@[\w.-]+/g, 'root@laptop'],
    // Claude Code's note that a file is already in the agent's context
    [/\s*\(file state is current in your context[^)]*\)/g, ''],
    // another session's handle (`name:session_<id>`), as messages between sessions carry it
    [/\b[a-z]+:session_[A-Za-z0-9]+\b/g, '«session»'],
  );
  const people = users.map(s => String(s || '').trim()).filter(u => u.length >= 2 && u !== 'root');
  if (people.length) rules.push([new RegExp(`(?<![\\w.-])(?:${people.map(escapeRe).join('|')})@[\\w.-]+`, 'g'), 'dev@laptop']);
  // a relayed message: the configured relay prefix goes, at the start of the text or of any line
  if (relayPrefix) rules.unshift([new RegExp(`(^|\\n)(?:${relayPrefix.replace(/^\^/, '')})`, 'g'), '$1']);
  if (names.length) {
    const ci = names.filter(n => !isCaps(n)), cs = names.filter(isCaps);
    const alias = `(?:\\s*\\((?:${names.map(nameRe).join('|')})\\))?`;
    if (ci.length) rules.push([new RegExp(`\\b(?:${ci.map(nameRe).join('|')})\\b${alias}`, 'gi'), 'the office']);
    if (cs.length) rules.push([new RegExp(`(?<![\\w.])(?:${cs.map(nameRe).join('|')})\\b`, 'g'), 'the office']);
  }
  for (const h of hostnames.map(s => String(s || '').trim()).filter(h => h.length >= 4 && h !== 'localhost')) rules.push([new RegExp(`(?<![\\w.-])${escapeRe(h)}(?![\\w-])`, 'g'), 'laptop']);
  return (s: string) => {
    if (s == null) return s;
    let out = String(s);
    for (const [re, rep] of rules) out = out.replace(re, rep as string);
    return out;
  };
}

/** Values of KEY=value lines in env-style files (only values of 8+ characters), longest first. */
export function loadSecretValues(files: string[] = []): string[] {
  const vals = new Set<string>();
  for (const f of files) {
    if (!f || !existsSync(f)) continue;
    try {
      for (const line of readFileSync(f, 'utf8').split('\n')) {
        const m = line.match(/^\s*(?:export\s+)?[A-Za-z_][A-Za-z0-9_]*\s*=\s*["']?([^"'\n#]+?)["']?\s*$/);
        if (m && m[1]!.trim().length >= 8) vals.add(m[1]!.trim());
      }
    } catch { /* unreadable: skip */ }
  }
  // longest first, so a secret that contains another is removed whole
  return [...vals].sort((a, b) => b.length - a.length);
}

// "password = x", "api_token: x", "SECRET_KEY=x", "Authorization: Bearer x" → value hidden
const KEYED = /\b([A-Za-z0-9_.-]*(?:pass(?:word|wd|phrase)|secret|token|api[_-]?key|private[_-]?key|access[_-]?key|credential|auth(?:_?token|orization))[A-Za-z0-9_.-]*)(\s*[=:]\s*)(?:Bearer\s+)?(["']?)[^\s"',;]{4,}\3/gi;

/**
 * A container must never see the secrets it has to hide: it gets SHA-256 hashes of them instead,
 * and hides any token whose hash is on the list.
 */
export const sha256 = (v: string): string => createHash('sha256').update(v).digest('hex');
export function loadSecretHashes(file: string | null | undefined): Set<string> {
  if (!file || !existsSync(file)) return new Set();
  return new Set(readFileSync(file, 'utf8').split('\n').map(l => l.trim()).filter(l => /^[0-9a-f]{64}$/.test(l)));
}
const TOKEN = /[A-Za-z0-9_\-+/.~]{8,}/g;

export interface FullRedactorOptions extends RedactorOptions {
  /** Env-style files whose values are hidden. */
  secretFiles?: string[];
  /** Literal values to hide (the key store's keys, named env vars). Values under 8 characters are ignored. */
  literals?: Array<string | null | undefined>;
  /** A file of SHA-256 hashes of secrets (one per line). */
  hashFile?: string | null;
}
export type FullRedact = Redact & { secretCount: number };

export function makeFullRedactor({ secretFiles = [], literals = [], hashFile = null, root = null, ...rest }: FullRedactorOptions = {}): FullRedact {
  const all = new Set(loadSecretValues(secretFiles));
  for (const v of literals) if (v && v.length >= 8) all.add(v);
  const secrets = [...all].sort((a, b) => b.length - a.length);
  const hashes = loadSecretHashes(hashFile);
  const base = makeRedactor(root, rest);
  const fn = ((s: string) => {
    if (s == null) return s;
    let o = String(s);
    for (const v of secrets) o = o.split(v).join('«redacted»');
    if (hashes.size) o = o.replace(TOKEN, (tok) => (hashes.has(sha256(tok)) ? '«redacted»' : tok));
    o = o.replace(KEYED, (_m, k: string, sep: string) => `${k}${sep}«redacted»`);
    return base(o);
  }) as FullRedact;
  fn.secretCount = secrets.length + hashes.size;
  return fn;
}
