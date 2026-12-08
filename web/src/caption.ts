// A caption's frame: the small label beside it (a line not said aloud reads as a thought), and which lines play where.
// The words themselves (delivery cues gone, swears by the swearing setting) come from swearing.ts renderLine.

/** The small label beside a caption: "thinking" for a line not said aloud; nothing otherwise (never a delivery cue). */
export const captionLabel = (unspoken: boolean): string => (unspoken ? 'thinking' : '');

/** A line the dev doesn't say aloud: a written thought always; in a voiced session, any line without a clip. */
export const isUnspoken = (line: { audio?: string | null; thought?: boolean }, voicedSession: boolean): boolean => !!line.thought || (voicedSession && !line.audio);

/** A line written for one room and light (a live line about the room) plays only there; any other line plays anywhere. */
export const roomFits = (line: { scene?: string; tod?: string }, scene: string | undefined, tod: string | undefined): boolean =>
  !line.scene || (line.scene === scene && (!line.tod || line.tod === tod));
