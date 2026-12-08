// Zen's timeline (pure, tested): no session, two hours of waiting. A camera cue to start on the laptop, then a stretch
// every minute or so (55–84 s): each may pass the time the other way (a pastime or a look around) and brings one of
// the room's events; the first is quiet (no room event while the visit settles in on its opening pastime).
export interface ZenCue { t: number; type: string; [k: string]: unknown }
export const ZEN_LENGTH = 7200;
export function zenCues(length = ZEN_LENGTH): ZenCue[] {
  const cues: ZenCue[] = [{ t: 0, type: 'camera', shot: 'locked', snap: true }];
  for (let t = 1.5, i = 0; t < length; i++) { cues.push({ t: +t.toFixed(1), type: 'idle', realWait: 600, dur: 60, ...(i === 0 ? { quiet: true } : {}) }); t += 55 + ((i * 37) % 30); }
  cues.push({ t: length, type: 'end' });
  return cues;
}
