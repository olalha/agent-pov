// A level correction per bundled recording, in dB (audio-trims.json, by path under web/assets/audio): the file
// stays as it is and plays this much louder or quieter. Used where one recording is off from its kind: a voice
// take a few dB under the other lines (a short, peaky take the levelling couldn't raise), an older effect file whose
// peaks go over full scale. Kept in a file of its own, apart from the sound manifest and the phrase list.
import data from './audio-trims.json' with { type: 'json' };

export const TRIMS: Readonly<Record<string, number>> = data;
export const trimDb = (file: string | null | undefined): number => (file ? TRIMS[file] ?? 0 : 0);
/** The trim as a gain (1: none). */
export const trimGain = (file: string | null | undefined): number => 10 ** (trimDb(file) / 20);
