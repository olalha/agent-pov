// Settings → Narrator & voice → the voice model for Improv: the choices as the page shows them.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { modelChoices } from '../src/home/improv-models.ts';
import type { LiveModelsResponse } from '../../src/types/settings.ts';

const r: LiveModelsResponse = { source: 'account', default: 'flash', models: [
  { id: 'flash', label: 'Flash v2.5', hint: 'The fastest.', cues: false },
  { id: 'v3', label: 'Eleven v3', hint: 'Performs cues. Slower, and uses more credits.', cues: true },
  { id: 'new', label: 'Brand New', hint: '', cues: false },
] };

test('the default first and marked (its value empty), then the rest; each with a plain line', () => {
  const c = modelChoices(r, '');
  assert.deepEqual(c.items.map(i => [i.value, i.label, i.on]), [['', 'Flash v2.5 (the default)', true], ['v3', 'Eleven v3', false], ['new', 'Brand New', false]]);
  assert.equal(c.items[2]!.hint, 'A model from your ElevenLabs account.', 'one the API gave no words for still says something');
  assert.match(c.note, /your ElevenLabs account can speak with/);
});

test('the chosen one marked; the default id chosen by name counts as the default; one not on the list says the default speaks', () => {
  assert.deepEqual(modelChoices(r, 'v3').items.filter(i => i.on).map(i => i.value), ['v3']);
  assert.deepEqual(modelChoices(r, 'flash').items.filter(i => i.on).map(i => i.value), ['']);
  const gone = modelChoices(r, 'old_model');
  assert.deepEqual(gone.items.filter(i => i.on).map(i => i.value), ['']);
  assert.match(gone.note, /The model chosen before \(old_model\) isn't among them: the default speaks\./);
  assert.match(modelChoices({ ...r, source: 'config' }, '').note, /can't list the account's models/);
});
