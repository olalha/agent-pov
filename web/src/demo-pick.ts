// The demo ships one telling per personality (the viewer's choice in Pick the dev), each built from the same recorded
// session and directed in the Repertoire for that personality (tools/demo.ts). Each is voice-independent: the
// viewer's voice is applied when it plays (reactions.ts inVoice). Pure, so it is tested.
import { personaId } from '../../src/shared/persona-id.ts';

/** The demo for this personality, from the tellings there are (name → URL): `<demo>-<persona>`, else any. */
export function demoFor(variants: Record<string, string>, persona: string): string | null {
  const p = personaId(persona);
  const names = Object.keys(variants).sort();
  const pick = names.find(n => n.endsWith(`-${p}`)) ?? names[0];
  return pick ? variants[pick]! : null;
}
