// ONE voice channel: the dev's speech and every voice-like sound (a sigh, a throat clear, a murmur through the
// glass) never sound at once. Speech wins: a vocal sound that would overlap is skipped; one already
// playing fades out when a line starts. The log keeps the last 400 voice/vocal intervals (audio-context
// seconds) so a check can prove there is no overlap: the rule is 0.
// Pure bookkeeping (no Web Audio): audio.ts drives it, tests exercise it.
export { VOCAL_SFX as VOCAL, isVocal } from '../../src/shared/voice-channel.ts';

export interface VoiceRec { kind: 'voice' | 'vocal' | 'skip'; name?: string; src?: string; start: number; end: number | null }
/** How long a vocal sound cut by a line takes to fade out (seconds). */
export const CUT_FADE = 0.05;
interface Vocal { name: string; start: number; end: number; rec: VoiceRec; stop?: (at: number) => void }

export class VoiceChannel {
  /** The channel is the dev's until then (a line playing, or about to: the clip may still be loading). */
  voiceUntil = 0;
  vocal: Vocal | null = null;
  vlog: VoiceRec[] = [];
  skipped = 0;
  /** The line playing now, once its clip has really started. */
  voiceRec: VoiceRec | null = null;
  /** Speech is heard (true) or has stopped (false): the room and the music dip under it (audio.ts). */
  onSpeech: ((on: boolean) => void) | null = null;

  note(rec: VoiceRec): VoiceRec { this.vlog.push(rec); if (this.vlog.length > 400) this.vlog.shift(); return rec; }
  /** Is the channel free from start to end? (speech playing or about to, or another vocal sound) */
  free(start: number, end: number, speaking = false): boolean {
    if (speaking || start < this.voiceUntil) return false;
    return !(this.vocal && start < this.vocal.end && end > this.vocal.start);
  }
  /** A vocal sound asks for [start, end): its record, or null when skipped (it would overlap). */
  tryVocal(name: string, start: number, end: number, speaking = false, stop?: (at: number) => void): VoiceRec | null {
    if (!this.free(start, end, speaking)) { this.skipped++; this.note({ kind: 'skip', name, start, end }); return null; }
    const rec = this.note({ kind: 'vocal', name, start, end });
    this.vocal = { name, start, end, rec, ...(stop ? { stop } : {}) };
    return rec;
  }
  /** A line starts now and holds the channel for dur seconds at this playback rate; a vocal sound in the way is cut. */
  claim(now: number, dur: number, rate = 1): void {
    this.voiceUntil = now + dur / rate + 0.3;
    const v = this.vocal;
    // the cut is a 50 ms fade (no click), over before a clip can start: the log may show no overlap at all
    if (v && v.end > now) { v.stop?.(now); v.end = now + CUT_FADE; v.rec.end = v.end; }
    if (this.voiceRec && this.voiceRec.end == null) { this.voiceRec.end = now; this.onSpeech?.(false); } // a line cut by the next one
    this.voiceRec = null;
  }
  /** The clip really started playing (priming silence doesn't count). */
  started(now: number, src: string): void { if (!this.voiceRec) { this.voiceRec = this.note({ kind: 'voice', src, start: now, end: null }); this.onSpeech?.(true); } }
  /** The clip ended, was paused or was stopped: the channel frees shortly after. */
  ended(now: number): void {
    if (this.voiceRec && this.voiceRec.end == null) { this.voiceRec.end = now; this.voiceUntil = Math.min(this.voiceUntil, now + 0.15); this.onSpeech?.(false); }
  }
}

/** Does speech dip the room and the music? Only when the voice is heard: the sound on and the voice layer chosen. */
export const speechDucks = (enabled: boolean, layers: string): boolean => enabled && layers === 'voice';

/** Every two intervals in the log that sound at once for more than minOverlap seconds (skips don't sound). */
export function overlaps(vlog: VoiceRec[], now: number, minOverlap = 0.05): Array<{ a: string; b: string; seconds: number; at: number }> {
  const iv = vlog.filter(r => r.kind !== 'skip').map(r => ({ ...r, end: r.end ?? now }));
  const out: Array<{ a: string; b: string; seconds: number; at: number }> = [];
  for (let i = 0; i < iv.length; i++) for (let j = i + 1; j < iv.length; j++) {
    const A = iv[i]!, B = iv[j]!;
    const o = Math.min(A.end, B.end) - Math.max(A.start, B.start);
    if (o > minOverlap) out.push({ a: A.name || A.src || A.kind, b: B.name || B.src || B.kind, seconds: +o.toFixed(2), at: +Math.max(A.start, B.start).toFixed(1) });
  }
  return out;
}
