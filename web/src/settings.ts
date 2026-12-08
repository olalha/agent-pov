// Per-browser settings (localStorage), shared by the player, the stage, the camera and the
// Settings panel. One place for every knob; modules subscribe instead of reading the DOM.
import { personaId } from '../../src/shared/persona-id.ts';
const KEY = 'agent-pov-settings-v1';

const reducedMotion = typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;

export type Fit = 'fill' | 'fit' | 'original';
export type QualityChoice = 'auto' | 'low' | 'high';
export type CameraLevel = 'calm' | 'normal' | 'lively';
export type Swear = 'on' | 'bleep' | 'off';
export type StillWatching = '5' | '10' | '15' | '30' | 'off';
/** Scenes: one always, a chosen few, or all; a few and all pick one per visit (a fresh page load), never on a timer. */
export type SceneMode = 'one' | 'some' | 'shuffle';

export interface Settings {
  scene: string;          // the scene now (mode 'one': the chosen one)
  sceneMode: SceneMode;
  sceneSet: string[];     // mode 'some': the scenes to pick from
  persona: string;
  voice: string;          // persona's own voice unless overridden
  liveVoice: string;      // live at Improv only: one of the viewer's own ElevenLabs voices ('custom:<id>', chosen in Pick the dev), or '' (the voice above)
  blinking: boolean;      // cursors, LEDs, signs, flicker: off by default (steady is calmer to watch)
  fit: Fit;
  quality: QualityChoice;
  volVoice: number; volSfx: number; volAmb: number; volMusic: number; volUi: number;
  subtitles: boolean;
  camera: CameraLevel;
  swear: Swear;
  gross: boolean;         // burps and farts in the idle life
  music: boolean;         // background music on
  musicMood: 'auto' | 'day' | 'night' | 'space' | 'cosy' | 'focus' | 'cafe' | 'synthwave' | 'electro' | 'dub' | 'all';
  clock: string;          // the room's time: 'real' (the viewer's own) or a fixed 'HH:MM'
  layers: 'ambience' | 'effects' | 'voice'; // sound as layers: the room, + its effects, + the dev's voice
  stillWatching: StillWatching; // live: minutes without a tap or key before "Still watching?"
  reducedMotion: boolean;
}
export type SettingName = keyof Settings;

export const DEFAULTS: Settings = {
  scene: 'nightshift',
  sceneMode: 'shuffle',
  sceneSet: [],
  persona: 'happy', // a first visit meets the happy one; a returning viewer keeps their last choice
  voice: 'default',
  liveVoice: '',
  blinking: false,
  fit: 'fill',
  quality: 'auto',
  volVoice: 1, volSfx: 0.9, volAmb: 0.8, volMusic: 0.5, volUi: 0.6,
  subtitles: true,
  camera: 'normal',
  swear: 'off', // until the server's default arrives (server-settings.ts adopts it), and on Pick the dev
  gross: false,
  music: true,
  musicMood: 'auto',
  clock: 'real',
  layers: 'voice',
  stillWatching: '10',
  reducedMotion,
};

let cache: Settings | null = null;
type Listener = <K extends SettingName>(name: K, value: Settings[K], all: Settings) => void;
const subs = new Set<Listener>();

/** Was this setting ever saved in this browser? (a first visit has none) */
export function isSaved(name: SettingName): boolean {
  try { return name in JSON.parse(globalThis.localStorage?.getItem(KEY) || '{}'); } catch { return false; }
}

export function getSettings(): Settings {
  if (!cache) {
    let saved: Partial<Settings> = {};
    try { saved = JSON.parse(globalThis.localStorage?.getItem(KEY) || '{}'); } catch { /* private mode: defaults */ }
    // only the settings this version has: one saved by an older version (a row since removed) is left out, and
    // dropped from storage at the next save
    const known = Object.fromEntries(Object.entries(saved ?? {}).filter(([k]) => k in DEFAULTS)) as Partial<Settings>;
    cache = { ...DEFAULTS, ...known };
    cache.persona = personaId(cache.persona); // a former id (sarcastic, calm) reads as its personality now
    if (reducedMotion) cache.blinking = false;
  }
  return cache;
}
export function setting<K extends SettingName>(name: K): Settings[K] { return getSettings()[name]; }
/** This server's default for a setting the viewer never chose in this browser (it isn't saved: their own choice still wins). */
export function adoptDefault<K extends SettingName>(name: K, value: Settings[K]): void {
  if (isSaved(name) || getSettings()[name] === value) return;
  cache![name] = value;
  for (const f of subs) f(name, value, cache!);
}
export function setSetting<K extends SettingName>(name: K, value: Settings[K]): void {
  const s = getSettings();
  if (s[name] === value) return;
  s[name] = value;
  try { const { reducedMotion: _, ...save } = s; globalThis.localStorage?.setItem(KEY, JSON.stringify(save)); } catch { /* not persisted */ }
  for (const fn of subs) fn(name, value, s);
}
/** Subscribe to changes: fn(name, value, all); returns an unsubscribe. */
export function onSettings(fn: (name: SettingName, value: Settings[SettingName], all: Settings) => void): () => void {
  const l = fn as Listener; subs.add(l); return () => { subs.delete(l); };
}
