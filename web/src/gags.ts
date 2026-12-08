// Idle life every room shares, beside each room's own gags: small things that happen in any room while
// the dev waits. Rare by design (`every`: at least that many seconds between two of the same), and a fact
// for the narrator, who hears about each one (a room event) and may react to repeats as a person would.
import type { IdleGag } from './scenes/types.ts';

export const SHARED_GAGS: IdleGag[] = [
  { name: 'mosquito', sfx: 'mosquito', weight: 0.35, every: 420, react: 'mosquito' },
  { name: 'burp', sfx: 'burp', weight: 0.2, every: 600, react: 'burp', reactOptional: true },
  { name: 'fart', sfx: 'fart', weight: 0.12, every: 900, react: 'fart', reactOptional: true },
  { name: 'sneeze', sfx: 'sneeze', weight: 0.1, every: 900, react: 'sneeze', reactOptional: true },
  { name: 'phone', sfx: 'phone_buzz', shot: 'desk', weight: 0.15, every: 600, work: true }, // a phone buzzing on the desk: a look, nobody answers it
  { name: 'sniff', sfx: 'sniff', weight: 0.1, every: 900 },
  { name: 'coffee', sfx: 'sip', shot: 'desk', weight: 0.2, every: 600, then: { sfx: 'mug_down', s: 1.6 } }, // eyes to the mug, a sip, the mug back down: one move
];
/** The bodily ones: the "Burps and farts" setting turns them off. */
export const GROSS = new Set(['burp', 'fart']);
/** The caption a muted viewer sees for a shared gag (a sound with no words). */
export const GAG_CAPTION: Record<string, string> = { delivery: 'a delivery', mosquito: 'a mosquito', burp: 'burp', fart: 'fart', sneeze: 'sneeze', phone: 'a phone buzzes', upstairs: 'a thump upstairs', gust: 'rain on the window', bark: 'a dog barks', sniff: 'sniff', coffee: 'a sip' };
/** A sound cue the room has to agree with: a lighter is part of lighting up (never a sound of its own); an exhale needs
 *  something lit. */
export const roomAllows = (name: string, smoking: boolean): boolean => name !== 'lighter' && (name !== 'exhale' || smoking);
/** A room change that lights up (nothing lit → smoking): the lighter now, the first exhale a moment later. */
export const lightsUp = (smokingBefore: boolean, change: Record<string, unknown>): boolean => change.smoking === true && !smokingBefore;
export const LIGHT_UP = { sfx: 'lighter', then: { sfx: 'exhale', s: 1.2 } } as const;
