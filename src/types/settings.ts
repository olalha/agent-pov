// The Settings contract: what the server keeps in settings.json, and what GET /api/settings
// returns. Keys are never in it: only whether each is set, where from, and its last four characters.
import type { BossPronoun } from './persona.ts';
import type { NarratorChoice } from './providers.ts';

/** Minutes without a tap or a key before "Still watching?". */
export type StillWatching = 5 | 10 | 15 | 30 | 'off';
/** 0–1 each. */
export interface Volumes { voice: number; effects: number; ambience: number; music: number }

export interface Settings {
  narrator: {
    /** null: the first provider with a key, in the order OpenRouter, Anthropic, OpenAI, Tensorix, Scaleway, custom. */
    provider: NarratorChoice | null;
    /** The model per provider; one not set uses the provider's default (Anthropic and the presets have none). */
    models: Partial<Record<NarratorChoice, string>>;
  };
  voice: {
    /** Off: subtitles only, whatever keys are set. */
    on: boolean;
    /** A voice per persona: a catalogue name, 'auto' (the persona's own) or 'none'. Not listed: 'auto'. */
    byPersona: Record<string, string>;
  };
  boss: BossPronoun;
  stillWatching: StillWatching;
  /** Per session (a follow reads them when it starts). The per-run totals are server options (environment). */
  caps: { narratorUsd: number; voiceCredits: number };
  /** Folders whose sessions are never listed (absolute paths). Every other local session is listed; a paired one always is. */
  hiddenFolders: string[];
  /** From an older settings file (the old opt-in): when not empty, only these folders are listed. Settings uses hiddenFolders. */
  allow: string[];
  blinking: boolean;
  volumes: Volumes;
  /** Where the dev's words come from: the prepared lines only (Repertoire), a mix either way, or new lines only (Improv:
   *  the narrator writes them, voiced live with the ElevenLabs key). */
  speech: SpeechSource;
  /** The ElevenLabs model for Improv (the live-written lines): a model id, or '' for the default (voices.json liveModelDefault).
   *  One this server doesn't know of (neither the catalogue nor the account's list) speaks as the default. */
  improvModel: string;
  /** Swearing for every viewer of this server (a viewer may change it in their browser): off by default. */
  swearing: 'on' | 'bleep' | 'off';
  /** Burps and farts in the room: off by default. */
  gross: boolean;
  /** Voices of the viewer's own ElevenLabs account (listed or added by id, checked there): live at Improv only. */
  customVoices: CustomVoice[];
}

/** A change: nested objects merge, `hiddenFolders`, `allow` and `customVoices` are replaced whole, null clears a model or a persona's voice. */
export interface SettingsPatch {
  narrator?: { provider?: NarratorChoice | null; models?: Partial<Record<NarratorChoice, string | null>> };
  voice?: { on?: boolean; byPersona?: Record<string, string | null> };
  boss?: BossPronoun;
  stillWatching?: StillWatching;
  caps?: Partial<Settings['caps']>;
  hiddenFolders?: string[];
  allow?: string[];
  blinking?: boolean;
  speech?: SpeechSource;
  /** A model id, or '' / null for the default. */
  improvModel?: string | null;
  /** The switch of an older settings file: true reads as 'mostly-repertoire', false as 'repertoire'. */
  improv?: boolean;
  swearing?: 'on' | 'bleep' | 'off';
  gross?: boolean;
  volumes?: Partial<Volumes>;
  customVoices?: CustomVoice[];
}

/** A key as the API names it: /api/keys/<id>. */
export type KeyId = NarratorChoice | 'elevenlabs';
/** A key's last live check on this server (on save, Test, or before a follow), kept until the key changes.
 *  refused: the provider said no (401, 403) or the key has no credit (402); a blip (no answer) is no verdict. */
export interface KeyCheck { ok: boolean; refused: boolean; status?: number; error?: string; at: number }
export interface KeyHint { set: boolean; hint: string | null; source: 'env' | 'file' | null; /** Its last check, or null (not checked since it was set or the server started). */ check?: KeyCheck | null }

export interface ProviderOption {
  id: NarratorChoice;
  label: string;
  key: KeyId;
  defaultModel: string | null;
  /** What it still needs before it can narrate, or null. */
  missing: 'key' | 'model' | 'url' | null;
  /** Its key was refused when last checked: the narrator's own choice passes it over. */
  refused?: boolean;
}

export interface SettingsResponse {
  settings: Settings;
  /** Fields the environment sets (dotted paths): shown, not editable here. */
  overridden: string[];
  keys: Record<KeyId, KeyHint>;
  /** The narrator these settings and keys give, or null (the screen still plays). */
  narrator: { provider: NarratorChoice; model: string } | null;
  options: {
    providers: ProviderOption[];
    /** Catalogue voices; `eleven` is the ElevenLabs id (personas name their own voice by it). */
    voices: Array<{ id: string; label: string; eleven?: string; gender?: string; library?: boolean }>;
    personas: Array<{ id: string; voice: string | null }>;
    pronouns: readonly BossPronoun[];
    stillWatching: readonly StillWatching[];
    /** Each key: what it unlocks and where to get one. */
    keyInfo: Record<KeyId, { label: string; unlocks: string; getAt: string | null }>;
  };
}

/** A model Settings offers for Improv: its name and one plain line (speed, credits, cues in words, never figures). */
export interface LiveModelOption { id: string; label: string; hint: string; /** Performs delivery cues such as [sighs]. */ cues: boolean }
/** GET /api/voice-models: the account's text-to-speech models (with the key), else the catalogue's short list. */
export interface LiveModelsResponse { models: LiveModelOption[]; source: 'account' | 'config'; default: string }

/** POST /api/keys/<id>/test: one tiny call to that provider. */
/** A key's check: ok, or a plain error; a note when it works with a limit worth knowing. */
export interface KeyTestResult { ok: boolean; ms?: number; model?: string; status?: number; error?: string; note?: string }
/** A voice on the ElevenLabs account (its library, its own, or one added to it), as listed or looked up: no speech. */
export interface AccountVoice { id: string; name: string; category: string; preview: string | null }
/** A voice of the viewer's own ElevenLabs account, added in Settings (live at Improv only). */
export interface CustomVoice { id: string; name: string; category?: string }

/** The speech source, in four steps: Repertoire only · Mostly repertoire · Mostly improv · Improv only. */
export type SpeechSource = 'repertoire' | 'mostly-repertoire' | 'mostly-improv' | 'improv';
export const SPEECH_SOURCES: SpeechSource[] = ['repertoire', 'mostly-repertoire', 'mostly-improv', 'improv'];
