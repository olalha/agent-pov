// The Voice row of Pick the dev: the voices the prepared lines were recorded in, then, before a live follow at
// Improv only (where every line is written and voiced live), the viewer's own ElevenLabs voices. The choice is
// made here and remembered per browser, never in Settings. Pure, so it is tested.
import type { CustomVoice } from '../../../src/types/settings.ts';

export interface VoiceChip { id: string; label: string; own: boolean }

/** The chips, library voices first. The viewer's own voices only where one can speak: a live follow at Improv only. */
export function voiceChips(library: Array<{ id: string; label: string }>, o: { live: boolean; speech?: string; custom?: CustomVoice[] }): VoiceChip[] {
  const own = o.live && o.speech === 'improv' ? (o.custom ?? []).map(v => ({ id: `custom:${v.id}`, label: v.name, own: true })) : [];
  return [...library.map(v => ({ id: v.id, label: v.label, own: false })), ...own];
}

/** The chip shown as chosen: the viewer's own voice when it is offered and was their last pick, else the library voice. */
export function chosenVoice(chips: VoiceChip[], voice: string, liveVoice: string): string {
  if (chips.some(c => c.own && c.id === liveVoice)) return liveVoice;
  return chips.find(c => !c.own && c.id === voice)?.id ?? chips.find(c => !c.own)?.id ?? voice;
}

/**
 * What a click saves. A library voice is `voice` (and, where own voices are offered, ends an own-voice pick);
 * an own voice is `liveVoice`, and `voice` stays as it was for the demo and the prepared lines.
 */
export function pickVoice(chips: VoiceChip[], id: string): { voice?: string; liveVoice?: string } {
  const c = chips.find(x => x.id === id);
  if (!c) return {};
  if (c.own) return { liveVoice: c.id };
  return chips.some(x => x.own) ? { voice: c.id, liveVoice: '' } : { voice: c.id };
}
