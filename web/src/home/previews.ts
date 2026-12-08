// Pick the dev's words for each personality (pure, tested; the data is previews.json): its name, its blurb, and
// which prepared lines its sample plays (reactions.ts previewLine picks them). Nothing here decides what the dev says
// while watching.
import { personaId } from '../../../src/shared/persona-id.ts';
import data from './previews.json' with { type: 'json' };

export interface PreviewData {
  personas: Record<string, { name: string; blurb: string; blurbSwearing?: string }>;
  /** Pick the dev's sample lines: each personality's signature lines (phrase ids), first and in this order. */
  signatures?: Record<string, string[]>;
  /** Categories whose lines stand on their own (no moment before them), for the sample lines after the signatures. */
  standalone?: string[];
}
export const PREVIEWS = data as unknown as PreviewData;

/** A persona's display name (its id, capitalised, when the data doesn't name it). */
export function personaName(id: string, d: PreviewData = PREVIEWS): string {
  id = personaId(id);
  return d.personas[id]?.name ?? id.charAt(0).toUpperCase() + id.slice(1);
}

/** A persona's blurb, true to the Swearing setting: the swearing words only while it swears (on, or bleeped). */
export function personaBlurb(id: string, swear: string, d: PreviewData = PREVIEWS): string {
  const p = d.personas[personaId(id)];
  return (swear !== 'off' ? p?.blurbSwearing : undefined) ?? p?.blurb ?? '';
}
/** A personality's signature lines, and the categories the sample lines after them come from. */
export const signaturesOf = (id: string, d: PreviewData = PREVIEWS): string[] => d.signatures?.[personaId(id)] ?? [];
export const standalone = (d: PreviewData = PREVIEWS): string[] => d.standalone ?? [];
/** Every blurb text (for reserving the line's height). */
export function allBlurbs(ids: string[], d: PreviewData = PREVIEWS): string[] {
  return ids.flatMap(id => { const p = d.personas[personaId(id)]; return [p?.blurb ?? '', p?.blurbSwearing ?? ''].filter(Boolean); });
}
