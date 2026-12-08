// How long a line takes to say, before a voice exists (subtitles, timing). Pure: safe in the browser.

const WORDS_PER_SECOND = 2.6; // tired mutter
const SECONDS_PER_TAG = 0.4;  // [sighs], [mutters], [laughs] ...
const MIN_SECONDS = 0.5;
const TAG = /\[[^\]]*\]/g;

/** Estimated spoken duration in seconds for a line that may hold audio tags. */
export function estimateDuration(text: string): number {
  const tags = (text.match(TAG) || []).length;
  const words = text.replace(TAG, ' ').split(/\s+/).filter((w) => /[\p{L}\p{N}]/u.test(w)).length;
  const seconds = words / WORDS_PER_SECOND + tags * SECONDS_PER_TAG;
  return Math.round(Math.max(MIN_SECONDS, seconds) * 100) / 100;
}
