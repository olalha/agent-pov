// One voice channel: speech and every voice-like sound (a sigh, a throat clear, a murmur through
// glass) share it, so two never sound at once. Speech wins; a vocal sound that would overlap a line is
// skipped or waits. The cues carry what the player needs to enforce it: a say cue and its line have a
// duration, and an sfx cue whose sound is vocal says so (vocal: true). The player enforces the rule.

/** Sound effects that are voice-like (a throat, a breath, a voice through a wall). */
export const VOCAL_SFX: ReadonlySet<string> = new Set(['exhale', 'throat_clear', 'muffled_voice', 'muffled_pitch', 'standup_murmur', 'burp']);
export const isVocal = (name: string): boolean => VOCAL_SFX.has(name);

