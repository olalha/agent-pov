// Paid providers: the narrator's LLM and the voice. Every call is checked against the caps before it
// starts, written to the ledger with its follow's tag, and never started once its follow has stopped.

export type NarratorProviderId = 'openrouter' | 'anthropic' | 'openai';
/** The OpenAI-compatible endpoint's presets. */
export type CompatPresetId = 'openai' | 'tensorix' | 'scaleway' | 'custom';
/** What the user picks as the narrator: a provider, or a preset of the OpenAI-compatible one. */
export type NarratorChoice = 'openrouter' | 'anthropic' | CompatPresetId;

export interface LlmRequest {
  system: string;
  user: string;
  /** Ledger tag, e.g. "live-<follow>-c12". */
  tag: string;
  /** The follow this call belongs to (ledger), if any. */
  follow?: string;
  /** Overrides the provider's model for this call (chat summaries may use a cheaper one). */
  model?: string;
  temperature?: number;
  maxTokens?: number;
  /** Ask for a JSON object where the API supports it. */
  json?: boolean;
  /** Retries of a 429 / 5xx, with back-off. */
  retries?: number;
  /** Per attempt. */
  timeoutMs?: number;
  /** Checked right before every attempt: false → no new request is sent (the follow stopped or paused). */
  allowed?: () => boolean;
}

export interface LlmUsage {
  prompt?: number;
  cached?: number;
  completion?: number;
  reasoning?: number;
  /** US dollars: the provider's figure when it gives one, else priced from the token counts. */
  cost: number;
  costSource: 'provider' | 'priced';
  finish?: string;
}

export interface LlmResult { text: string; ms: number; model: string; usage: LlmUsage }

export interface Narrator {
  provider: NarratorProviderId;
  model: string;
  call(req: LlmRequest): Promise<LlmResult>;
}

export interface VoiceRequest {
  /** A provider voice id. */
  voice: string;
  text: string;
  model?: string;
  stability?: number;
  tag: string;
  follow?: string;
  timeoutMs?: number;
  allowed?: () => boolean;
  /** Character ranges [start, end) of `text` to time (its swear words): the result says where they are in the clip. */
  marks?: Array<[number, number]>;
}
export interface VoiceResult {
  audio: Buffer; credits: number; creditsSource: 'header' | 'estimate'; ms: number;
  /** Where each of the request's marks is in the clip, [start, end] seconds; absent when the service gave no timing. */
  spans?: Array<[number, number]>;
}

export interface VoiceProvider {
  provider: 'elevenlabs';
  tts(req: VoiceRequest): Promise<VoiceResult>;
}

/** Errors from a provider carry the HTTP status (0: network, 408: timeout, 402: no credit). */
export type ProviderError = Error & { status: number; fatal?: boolean };
