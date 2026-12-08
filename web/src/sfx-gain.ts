// How loud each one-shot effect plays: a gain on its recording, on the Effects bus. The effect files are levelled
// like the voice lines (about -18.5 LUFS each), so every effect is turned down here until its loudest recording
// sits clearly under the dev's voice: a room event, the boss's ping or a test result about 6 dB under a typical
// line at its loudest moment, small foley (a creak, a click, a can) further under. Pure data: tests read it.
/** Every effect not named below. */
export const DEFAULT_SFX_GAIN = 0.45;
export const SFX_GAIN: Readonly<Record<string, number>> = {
  knock: 0.6, error: 0.55, ping: 0.5, success: 0.5,                     // the cues the dev (and the viewer) answer
  creak: 0.5, can_open: 0.5, can_crush: 0.5, lighter: 0.45, exhale: 0.45, // foley at the desk
  click: 0.45,
};
export const sfxGain = (name: string): number => SFX_GAIN[name] ?? DEFAULT_SFX_GAIN;
/** A scene's own sounds (a station chime, a robot rolling by) carry gains set on a scale where 0.8 was an ordinary
 *  effect: they play at that gain times this, so they sit with everything else. */
export const ROOM_SFX_SCALE = DEFAULT_SFX_GAIN / 0.8;
/** A scene plays one of its own sounds at its own gain (on ROOM_SFX_SCALE). */
export const roomGain = (gain: number): number => gain * ROOM_SFX_SCALE;
/** A steady recording played as pulses (a phone on a desk buzzes bzz-bzz… bzz-bzz, never one drone): the seconds of it
 *  that are heard, and when it plays again for the second pair (from the first's start). */
export const PULSE: Readonly<Record<string, { gates: ReadonlyArray<readonly [number, number]>; again: number }>> = {
  phone_buzz: { gates: [[0, 0.28], [0.42, 0.28]], again: 1.25 },
};
/** The short fade at each pulse's edges (no click). */
export const PULSE_EDGE = 0.012;
