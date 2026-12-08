// Narrator providers: OpenRouter, the Anthropic Messages API, and one OpenAI-compatible endpoint
// provider (chat completions) with presets (OpenAI, Tensorix, Scaleway) and a custom base URL.
// Every base URL is configurable, so tests point them at a local stub. Every attempt that reaches a
// provider is written to the ledger with its follow's tag, and allowed() is checked right before
// each attempt (including a retry), so nothing new starts once a follow has stopped or paused.
import type { Narrator, NarratorProviderId, NarratorChoice, CompatPresetId, LlmRequest, LlmResult, LlmUsage, ProviderError } from '../../types/providers.ts';
import type { Ledger } from '../ledger.ts';
import type { KeyName } from '../keys.ts';

const perr = (msg: string, status: number, extra: Record<string, unknown> = {}): ProviderError => Object.assign(new Error(msg), { status, ...extra });

// ---------------------------------------------------------------- prices
/** US dollars per million tokens: input, cached input, output. */
export interface Price { in: number; cached?: number; out: number }
/** List prices for direct APIs (OpenRouter reports its own cost). Unknown models are priced high on purpose, so the caps still bite. */
export const PRICES: Record<string, Price> = {
  // the Anthropic API's ids (claude-haiku-5-5) and OpenRouter's (anthropic/claude-haiku-5.5)
  'claude-haiku-5-5': { in: 0.10, cached: 0.01, out: 0.50 },
  'claude-haiku-5.5': { in: 0.10, cached: 0.01, out: 0.50 },
  'claude-sonnet-5-5': { in: 2.00, cached: 0.10, out: 10.00 },
  'claude-sonnet-5.5': { in: 2.00, cached: 0.10, out: 10.00 },
  'gpt-6-luna': { in: 0.10, cached: 0.025, out: 0.50 },
};
export const UNKNOWN_PRICE: Price = { in: 1.0, out: 5.0 };
export function priceTokens(model: string, u: { prompt?: number; cached?: number; completion?: number }, prices: Record<string, Price> = PRICES): number {
  const p = prices[model] || prices[model.replace(/^[\w-]+\//, '')] || UNKNOWN_PRICE;
  const cached = u.cached || 0, fresh = Math.max(0, (u.prompt || 0) - cached);
  return +((fresh * p.in + cached * (p.cached ?? p.in) + (u.completion || 0) * p.out) / 1e6).toFixed(8);
}

// ---------------------------------------------------------------- the shared HTTP loop
interface Attempt { url: string; headers: Record<string, string>; body: unknown }
interface Parsed { text: string; usage: Omit<LlmUsage, 'costSource' | 'cost'> & { cost?: number }; model?: string }

export interface ProviderOptions {
  key: string;
  model: string;
  baseUrl: string;
  ledger: Ledger;
  /** Back-off before a retry: base × 2^attempt, capped at 20 s (tests use a few ms). */
  backoffMs?: number;
  prices?: Record<string, Price>;
  fetchImpl?: typeof fetch;
}

async function run(provider: NarratorProviderId, o: ProviderOptions, req: LlmRequest, build: (model: string) => Attempt, parse: (data: any) => Parsed): Promise<LlmResult> {
  const model = req.model || o.model;
  const { retries = 1, timeoutMs = 30000 } = req;
  const fetchImpl = o.fetchImpl || fetch;
  const a = build(model);
  for (let attempt = 0; ; attempt++) {
    // nothing new starts once the follow has stopped or paused: not a first call, not a retry
    if (req.allowed && !req.allowed()) throw perr('stopped: no new call', 0, { stopped: true });
    const t0 = Date.now(), started = new Date(t0).toISOString();
    const row = { started, kind: 'llm' as const, provider, model, tag: req.tag, ...(req.follow ? { follow: req.follow } : {}) };
    let res: Response;
    try {
      res = await fetchImpl(a.url, { method: 'POST', headers: { 'Content-Type': 'application/json', ...a.headers }, body: JSON.stringify(a.body), signal: AbortSignal.timeout(timeoutMs) });
    } catch (e) {
      // a timeout or a dropped connection: the request may have reached the provider, so it is logged
      const timeout = (e as Error).name === 'TimeoutError';
      o.ledger.append({ ...row, ts: new Date().toISOString(), status: timeout ? 408 : 0, ms: Date.now() - t0, cost: 0, error: timeout ? 'timeout' : 'network' });
      throw perr(timeout ? `timeout after ${timeoutMs} ms` : `network: ${(e as Error).message}`, timeout ? 408 : 0);
    }
    const data: any = await res.json().catch(() => ({}));
    const ms = Date.now() - t0;
    if (!res.ok) {
      o.ledger.append({ ...row, ts: new Date().toISOString(), status: res.status, ms, cost: 0, error: String(data?.error?.message || data?.error || res.statusText).slice(0, 200) });
      // rate limits and blips: back off and retry (when the follow still allows it)
      if ((res.status === 429 || res.status >= 500) && attempt < retries) { await new Promise(r => setTimeout(r, Math.min(20000, (o.backoffMs ?? 3000) * 2 ** attempt))); continue; }
      throw perr(`${provider} ${res.status}`, res.status, { fatal: [401, 402, 403].includes(res.status) });
    }
    const p = parse(data);
    const cost = p.usage.cost != null ? Number(p.usage.cost) : priceTokens(model, p.usage, o.prices);
    const usage: LlmUsage = { ...p.usage, cost, costSource: p.usage.cost != null ? 'provider' : 'priced' };
    o.ledger.append({ ...row, ts: new Date().toISOString(), status: res.status, ms, prompt: usage.prompt, cached: usage.cached, completion: usage.completion, reasoning: usage.reasoning, cost, costSource: usage.costSource, finish: usage.finish });
    return { text: p.text, ms, model: p.model || model, usage };
  }
}

// ---------------------------------------------------------------- OpenRouter
/**
 * Per-model request extras. These models reason by default and the reasoning eats max_tokens
 * (truncated or empty JSON) and adds latency: off where the endpoint allows it, else the minimum.
 */
export const OPENROUTER_MODEL_OPTS: Record<string, Record<string, unknown>> = {
  'anthropic/claude-haiku-5.5': { reasoning: { enabled: false } },
  'deepseek/deepseek-v4.1-flash': { reasoning: { enabled: false } },
  'qwen/qwen3.8-flash': { reasoning: { enabled: false } },
  'google/gemini-3.8-flash': { reasoning: { effort: 'minimal' } }, // reasoning is mandatory here
  'z-ai/glm-5.3-flash': { reasoning: { effort: 'minimal' } },      // reasoning is mandatory here
  'openai/gpt-6-luna': { reasoning: { effort: 'minimal' } },
};

export function openRouter(o: ProviderOptions): Narrator {
  return {
    provider: 'openrouter', model: o.model,
    call: (req) => run('openrouter', o, req, (model) => {
      const isAnthropic = model.startsWith('anthropic/');
      const system = isAnthropic ? [{ type: 'text', text: req.system, cache_control: { type: 'ephemeral' } }] : req.system;
      return {
        url: `${o.baseUrl.replace(/\/$/, '')}/chat/completions`,
        headers: { Authorization: `Bearer ${o.key}`, 'X-Title': 'agent-pov' },
        body: {
          model, temperature: req.temperature ?? 0.8, max_tokens: req.maxTokens ?? 900,
          messages: [{ role: 'system', content: system }, { role: 'user', content: req.user }],
          usage: { include: true },
          // session content goes out: only providers that neither keep nor train on it
          provider: { data_collection: 'deny' },
          ...OPENROUTER_MODEL_OPTS[model],
          ...(!isAnthropic && req.json !== false ? { response_format: { type: 'json_object' } } : {}),
        },
      };
    }, (d) => ({
      text: d.choices?.[0]?.message?.content ?? '',
      model: d.model,
      usage: { prompt: d.usage?.prompt_tokens, cached: d.usage?.prompt_tokens_details?.cached_tokens, completion: d.usage?.completion_tokens, reasoning: d.usage?.completion_tokens_details?.reasoning_tokens, finish: d.choices?.[0]?.finish_reason, ...(d.usage?.cost != null ? { cost: d.usage.cost } : {}) },
    })),
  };
}

// ---------------------------------------------------------------- Anthropic Messages API
/**
 * Per-model request extras. Haiku 5.5 thinks by default and the thinking eats max_tokens and adds
 * latency: off, as through OpenRouter (allowed at its default effort). Newer models that can't turn
 * thinking off (Opus 5.5, Sonnet 5.5) are left at their defaults.
 */
export const ANTHROPIC_MODEL_OPTS: Record<string, Record<string, unknown>> = {
  'claude-haiku-5-5': { thinking: { type: 'disabled' } },
};

export function anthropic(o: ProviderOptions): Narrator {
  return {
    provider: 'anthropic', model: o.model,
    call: (req) => run('anthropic', o, req, (model) => ({
      url: `${o.baseUrl.replace(/\/$/, '')}/v1/messages`,
      headers: { 'x-api-key': o.key, 'anthropic-version': '2023-06-01' },
      body: {
        // no temperature/top_p/top_k (current Claude models refuse a non-default one) and no
        // assistant prefill (refused too): the request ends with the user's message
        model, max_tokens: req.maxTokens ?? 900,
        // the persona prefix is the same for every call of a follow: cached
        system: [{ type: 'text', text: req.system, cache_control: { type: 'ephemeral' } }],
        messages: [{ role: 'user', content: req.user }],
        ...ANTHROPIC_MODEL_OPTS[model],
      },
    }), (d) => {
      const u = d.usage || {};
      const cached = (u.cache_read_input_tokens || 0);
      return {
        text: (Array.isArray(d.content) ? d.content : []).filter((b: any) => b?.type === 'text').map((b: any) => b.text).join(''),
        model: d.model,
        usage: { prompt: (u.input_tokens || 0) + cached + (u.cache_creation_input_tokens || 0), cached, completion: u.output_tokens, finish: d.stop_reason },
      };
    }),
  };
}

// ---------------------------------------------------------------- OpenAI-compatible endpoints
export type { CompatPresetId, NarratorChoice };
export interface CompatPreset {
  label: string;
  /** Placeholder defaults; every one is configurable. custom has none: the user sets it. */
  baseUrl: string | null;
  keyName: KeyName;
  /** The default narrator model, or null: the user must pick one before the preset is used. */
  model: string | null;
  /** OpenAI's newer models take max_completion_tokens and no temperature. */
  maxTokensField: 'max_tokens' | 'max_completion_tokens';
  temperature: boolean;
  jsonMode: boolean;
  /** Extra request fields per model. */
  modelOpts?: Record<string, Record<string, unknown>>;
}
// Each preset's endpoint, key name and default model (null: the viewer names one); all are settings.
export const COMPAT_PRESETS: Record<CompatPresetId, CompatPreset> = {
  openai: { label: 'OpenAI', baseUrl: 'https://api.openai.com/v1', keyName: 'OPENAI_API_KEY', model: 'gpt-6-luna', maxTokensField: 'max_completion_tokens', temperature: false, jsonMode: true, modelOpts: { 'gpt-6-luna': { reasoning_effort: 'minimal' } } },
  tensorix: { label: 'Tensorix (EU, zero retention)', baseUrl: 'https://api.tensorix.ai/v1', keyName: 'TENSORIX_API_KEY', model: null, maxTokensField: 'max_tokens', temperature: true, jsonMode: true },
  scaleway: { label: 'Scaleway Generative APIs (Paris)', baseUrl: 'https://api.scaleway.ai/v1', keyName: 'SCALEWAY_API_KEY', model: null, maxTokensField: 'max_tokens', temperature: true, jsonMode: true },
  custom: { label: 'Custom OpenAI-compatible endpoint', baseUrl: null, keyName: 'CUSTOM_LLM_API_KEY', model: null, maxTokensField: 'max_tokens', temperature: true, jsonMode: false },
};

export function openAICompatible(o: ProviderOptions & { preset: CompatPresetId }): Narrator & { preset: CompatPresetId } {
  const p = COMPAT_PRESETS[o.preset];
  return {
    provider: 'openai', preset: o.preset, model: o.model,
    call: (req) => run('openai', o, req, (model) => ({
      url: `${o.baseUrl.replace(/\/$/, '')}/chat/completions`,
      headers: { Authorization: `Bearer ${o.key}` },
      body: {
        model,
        messages: [{ role: 'system', content: req.system }, { role: 'user', content: req.user }],
        [p.maxTokensField]: req.maxTokens ?? 900,
        ...(p.temperature ? { temperature: req.temperature ?? 0.8 } : {}),
        ...(p.jsonMode && req.json !== false ? { response_format: { type: 'json_object' } } : {}),
        ...p.modelOpts?.[model],
      },
    }), (d) => ({
      text: d.choices?.[0]?.message?.content ?? '',
      model: d.model,
      usage: { prompt: d.usage?.prompt_tokens, cached: d.usage?.prompt_tokens_details?.cached_tokens, completion: d.usage?.completion_tokens, reasoning: d.usage?.completion_tokens_details?.reasoning_tokens, finish: d.choices?.[0]?.finish_reason },
    })),
  };
}

// ---------------------------------------------------------------- choosing the narrator
/** The default order when several keys are set: OpenRouter carries data_collection deny. */
export const NARRATOR_ORDER: NarratorChoice[] = ['openrouter', 'anthropic', 'openai', 'tensorix', 'scaleway', 'custom'];

export interface NarratorConfig {
  /** The user's pick; otherwise the first in NARRATOR_ORDER with a key and a model. */
  choice?: NarratorChoice | null;
  /** The model per provider or preset (a setting). */
  models: Partial<Record<NarratorChoice, string | null>>;
  /** The base URL per provider or preset (a setting; tests point these at a stub). */
  baseUrls: Partial<Record<NarratorChoice, string | null>>;
  backoffMs?: number;
  prices?: Record<string, Price>;
  /** A provider whose key was refused when last checked: the choice passes it over (a working key behind it narrates). */
  refused?: (c: NarratorChoice) => boolean;
}
// The model each provider narrates with until one is picked in Settings. Tensorix, Scaleway and a custom
// endpoint have none: their model lists differ per account, so the viewer names one.
export const DEFAULT_MODELS: Record<NarratorChoice, string | null> = {
  openrouter: 'deepseek/deepseek-v4.1-flash',
  anthropic: 'claude-haiku-5-5',
  openai: COMPAT_PRESETS.openai.model,
  tensorix: null,
  scaleway: null,
  custom: null,
};
export const DEFAULT_BASE_URLS: Record<NarratorChoice, string | null> = {
  openrouter: 'https://openrouter.ai/api/v1',
  anthropic: 'https://api.anthropic.com',
  openai: COMPAT_PRESETS.openai.baseUrl,
  tensorix: COMPAT_PRESETS.tensorix.baseUrl,
  scaleway: COMPAT_PRESETS.scaleway.baseUrl,
  custom: null,
};
export const KEY_FOR: Record<NarratorChoice, KeyName> = {
  openrouter: 'OPENROUTER_API_KEY', anthropic: 'ANTHROPIC_API_KEY',
  openai: COMPAT_PRESETS.openai.keyName, tensorix: COMPAT_PRESETS.tensorix.keyName, scaleway: COMPAT_PRESETS.scaleway.keyName, custom: COMPAT_PRESETS.custom.keyName,
};

/** Why a provider can't narrate yet ('key', 'model', 'url'), or null when it can. */
export function missing(c: NarratorChoice, cfg: NarratorConfig, getKey: (n: KeyName) => string | null): 'key' | 'model' | 'url' | null {
  if (!getKey(KEY_FOR[c])) return 'key';
  if (!(cfg.models[c] ?? DEFAULT_MODELS[c])) return 'model';
  if (!(cfg.baseUrls[c] ?? DEFAULT_BASE_URLS[c])) return 'url';
  return null;
}

/** The narrator for the keys and settings in force, or null (the screen still plays, with no lines). A provider that
 *  can't narrate (no key, no model, its key refused when last checked) is passed over, the picked one included. */
export function makeNarrator(cfg: NarratorConfig, getKey: (n: KeyName) => string | null, ledger: Ledger): (Narrator & { choice: NarratorChoice }) | null {
  const usable = (x: NarratorChoice) => !missing(x, cfg, getKey) && !cfg.refused?.(x);
  const c = cfg.choice && usable(cfg.choice) ? cfg.choice : NARRATOR_ORDER.find(usable);
  if (!c) return null;
  const o: ProviderOptions = { key: getKey(KEY_FOR[c])!, model: (cfg.models[c] ?? DEFAULT_MODELS[c])!, baseUrl: (cfg.baseUrls[c] ?? DEFAULT_BASE_URLS[c])!, ledger, backoffMs: cfg.backoffMs, prices: cfg.prices };
  const n = c === 'openrouter' ? openRouter(o) : c === 'anthropic' ? anthropic(o) : openAICompatible({ ...o, preset: c });
  return Object.assign(n, { choice: c });
}
