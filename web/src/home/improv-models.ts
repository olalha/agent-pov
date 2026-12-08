// Settings → Narrator & voice → the voice model for Improv (pure, tested): the models GET /api/voice-models offers
// as choices, the default first and marked (its value is '': "the default", whatever id that is), each with its one
// plain line; the one chosen marked, or the default when the choice isn't on the list (it speaks as the default).
import type { LiveModelsResponse } from '../../../src/types/settings.ts';

export interface ModelChoice { value: string; label: string; hint: string; on: boolean }
export interface ModelChoices { items: ModelChoice[]; /** A line under the list: where it comes from, and a choice that isn't on it. */ note: string }

export function modelChoices(r: LiveModelsResponse, chosen: string): ModelChoices {
  const def = r.models.find(m => m.id === r.default);
  const listed = !chosen || chosen === r.default || r.models.some(m => m.id === chosen);
  const items: ModelChoice[] = [
    { value: '', label: `${def?.label ?? r.default} (the default)`, hint: def?.hint ?? '', on: !chosen || chosen === r.default || !listed },
    ...r.models.filter(m => m.id !== r.default).map(m => ({ value: m.id, label: m.label, hint: m.hint || 'A model from your ElevenLabs account.', on: m.id === chosen })),
  ];
  const from = r.source === 'account' ? 'The models your ElevenLabs account can speak with.' : "Your ElevenLabs key can't list the account's models, so these are the ones agent-pov knows.";
  return { items, note: listed ? from : `${from} The model chosen before (${chosen}) isn't among them: the default speaks.` };
}
