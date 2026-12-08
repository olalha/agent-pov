// The mix's levels (pure, tested): how the volume sliders and the data's trims become bus gains. audio.ts applies them.
import music from './music.json' with { type: 'json' };

/** dB as a gain factor. */
export const dbGain = (db: number): number => 10 ** (db / 20);
/** The music slider (0–1) as a gain: linear up to the middle (the default, 0.5), then steeper, to 1.6 at the top (the
 *  master's compressor keeps it from clipping). */
export const musicGain = (v: number): number => (v <= 0.5 ? v : 0.5 + (v - 0.5) * 2.2);
/** The music's own level on its bus (music.json `levelDb`): data, so it reaches every browser, saved volumes included. */
export const MUSIC_LEVEL_DB = Number((music as { levelDb?: number }).levelDb ?? 0);
/** The music bus's gain for a slider position. */
export const musicBusGain = (v: number): number => musicGain(v) * dbGain(MUSIC_LEVEL_DB);

/** Where nobody talks (the menu, Zen), the room and the music come up this much (dB): a volume set for the dev then
 *  suits them too (with the voice, the room sits well under it; without one, the page would just play quieter).
 *  The effects come up with them, so the room keeps its own balance; the voice and the interface stay. */
export const ROOM_LIFT_DB = 4;
/** The lift's gain: up where nobody talks, at 1 while the dev talks (an episode) or while a voice is heard (a voice
 *  preview in the menu plays over the room as it would in an episode). */
export const liftGain = (quietMode: boolean, voiceHeard: boolean): number => (quietMode && !voiceHeard ? dbGain(ROOM_LIFT_DB) : 1);
