// Bundled media by path: every sound, voice clip and thumbnail under web/assets goes through Vite, so a
// built page loads it from a content-hashed URL. A changed clip gets a new URL: no browser or CDN can
// keep playing the old one. Timelines and the sound manifest name files relative to web/assets/audio
// ("sfx/knock.mp3", "phrases/oliver/a1-01-oliver-1.mp3"); anything absolute (a live line's /api/voice?…)
// passes through unchanged.
const AUDIO = import.meta.glob('../assets/audio/**/*.mp3', { eager: true, query: '?url', import: 'default' }) as Record<string, string>;
const PREFIX = '../assets/audio/';

/** The URL of a bundled audio file, or the input itself when it is already a URL. Unknown names: null. */
export function audioUrl(file: string | null | undefined): string | null {
  if (!file) return null;
  if (/^(\/|https?:|data:|blob:)/.test(file)) return file;
  return AUDIO[PREFIX + file] ?? null;
}
