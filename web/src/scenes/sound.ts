// A scene's own sounds (a station chime, a robot rolling by, a drip into a bucket): played through the stage's audio
// engine at the scene's own gain (sfx-gain.ts roomGain), now or `when` seconds from now. Silent until the engine is
// there (watch.ts gives the stage its audio).
import { roomGain } from '../sfx-gain.ts';
import type { Stage } from '../stage.ts';

export function playSfx(stage: Pick<Stage, 'audio'> | null | undefined, name: string, gain = 0.9, when = 0): void {
  try { stage?.audio?.play(name, { gain: roomGain(gain), when }); } catch { /* no audio yet */ }
}
