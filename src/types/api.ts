// Responses of the smaller API routes: hooks, pairing, consent, the setup checklist.
import type { PublicSession } from './protocol.ts';
import type { NarratorChoice } from './providers.ts';

/** GET /api/consent?id=… (and POST /api/consent {id}): may this session's content go to the narrator? */
export interface ConsentInfo {
  id: string;
  consented: boolean;
  /** The narrator in force (what the pop-up names), or null: no model key set, nothing would be sent. */
  provider: NarratorChoice | null;
  model: string | null;
  /** That provider's data policy, in plain words. */
  policy: string | null;
  /** What is sent, and that redaction isn't perfect. */
  note: string;
  /** The consent on record: when, for which provider, and how (the pop-up or a pairing). */
  given: { at: number; provider: NarratorChoice | null; model: string | null; via: 'click' | 'pair' } | null;
}

/** GET /api/hooks/snippet?cwd=…: what to paste into that project's agent settings (or OpenCode plugin file). */
export interface HookSnippet {
  cwd: string;
  /** Which agent it is for. */
  harness?: 'claude' | 'codex' | 'opencode';
  /** Where it goes: the project's own settings file (Claude Code, Codex) or plugin file (OpenCode). */
  file: string;
  /** Whether that folder's sessions are listed, i.e. not hidden (hooks only refine the state of listed or paired sessions). */
  allowed: boolean;
  /** The JSON to merge in ({ hooks: { SessionStart, UserPromptSubmit, Stop, … } }); null for OpenCode (a plugin file). */
  settings: { hooks: Record<string, Array<{ hooks: Array<{ type: 'command'; command: string; timeout: number }> }>> } | null;
  /** The same, as text to copy. */
  text: string;
  note: string;
}

/** POST /api/pair. */
export interface PairCode {
  /** "pov-7K3F" */
  code: string;
  /** Epoch ms. */
  expires: number;
  /** A one-line message to paste into the agent's chat. */
  message: string;
}
/** GET /api/pair/<code>. */
export interface PairStatus {
  status: 'waiting' | 'paired' | 'expired';
  expires: number;
  session?: PublicSession;
}

/** What the dev says, from the keys and Settings: free (no key: prepared lines now and then), repertoire (a narrator
 *  picks the prepared line for each moment), improv (and writes new lines, voiced on the fly with ElevenLabs). */
export type SetupMode = 'free' | 'repertoire' | 'improv';
/** One line of the Setup checklist: ok · missing (needed) · warn (works, but take care) · info (optional). */
export interface SetupItem {
  /** harness.claude · harness.codex · harness.opencode · node · token · keys · hooks · bind · listing */
  id: string;
  label: string;
  state: 'ok' | 'missing' | 'warn' | 'info';
  detail: string;
  /** What to do next, in plain words; null when nothing is needed. */
  next: string | null;
  data?: Record<string, unknown>;
}
/** GET /api/setup: the first-run checklist. */
export interface SetupResponse {
  /** At least one harness found and Node new enough. */
  ready: boolean;
  mode: SetupMode;
  items: SetupItem[];
  /** How many sessions are listed now (left out by a caller that doesn't know). */
  sessions?: number;
}
