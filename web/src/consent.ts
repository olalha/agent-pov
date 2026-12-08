// The consent pop-up: before the first narration of a session, the viewer is told which
// provider and model would get the session's content (redacted), that redaction isn't perfect, and
// that provider's data policy. Watch records consent on the server (POST /api/consent); Cancel sends
// nothing. With no narrator key nothing would be sent, so there is no pop-up: the screen plays locally.
// The server enforces it too: without recorded consent a follow makes no model or voice call.
import { skinChrome } from './home/skins.ts';
import { esc } from './home/api.ts';
import type { ConsentInfo } from '../../src/types/api.ts';

const PROVIDER: Record<string, string> = { openrouter: 'OpenRouter', anthropic: 'Anthropic', openai: 'OpenAI', tensorix: 'Tensorix', scaleway: 'Scaleway', custom: 'Your custom endpoint' };

/** Does this session need the pop-up? Only when a narrator is set and consent isn't on record. */
export function needsConsent(info: Pick<ConsentInfo, 'consented' | 'provider'> | null): boolean {
  return !!info && !!info.provider && !info.consented;
}

export interface ConsentText { title: string; /** Which session, in plain words (its title and folder), or ''. */ which: string; provider: string; model: string; sent: string; caveat: string; policy: string }
/** A session's title as one plain line: no markup, at most ~80 characters (ending at a word). */
const plainLine = (t: string): string => {
  const s = t.replace(/<\/?[A-Za-z_][\w:-]*(?:\s[^<>]*)?\/?>/g, ' ').replace(/\*\*|`/g, '').replace(/^\s*(?:#{1,6}\s+|>\s+|[-*+]\s+)/, '').replace(/\s+/g, ' ').trim();
  if (s.length <= 80) return s;
  const cut = s.slice(0, 80); return `${cut.slice(0, Math.max(40, cut.lastIndexOf(' '))).replace(/[\s,;:.—-]+$/, '')}…`;
};
/** The pop-up's words (pure, tested): the question, then which session (title · folder) in plain words below it. */
export function consentText(info: ConsentInfo, title?: string, project?: string): ConsentText {
  const provider = PROVIDER[info.provider || ''] || info.provider || 'the narrator';
  // the server's note says what is redacted and that it isn't perfect; split it into the two parts
  const [sent, ...rest] = (info.note || '').split(/(?<=\.)\s+(?=Redaction)/);
  return {
    title: 'Narrate this session?',
    which: [title ? plainLine(title) : '', project || ''].filter(Boolean).join(' · '),
    provider, model: info.model || 'its default model',
    sent: sent || "The session's content is sent to this provider, redacted.",
    caveat: rest.join(' ') || "Redaction isn't perfect: the provider may still see private things.",
    policy: info.policy || "Unknown: check the provider's terms.",
  };
}

/**
 * Show the pop-up; resolves true once consent is recorded, false on Cancel (or Esc). `post` records it
 * (POST /api/consent) and returns an error to show, or null. `close()` on the handle ends it from outside
 * (consent given in another tab: the `consent` event).
 */
export function askConsent(info: ConsentInfo, { title, project, post }: { title?: string; project?: string; post: () => Promise<string | null> }): { done: Promise<boolean>; close(given: boolean): void } {
  const t = consentText(info, title, project);
  const d = document.createElement('dialog');
  d.className = 'pov consent'; d.id = 'consent';
  skinChrome(d);
  d.setAttribute('aria-labelledby', 'consent-h'); d.setAttribute('aria-describedby', 'consent-sent consent-caveat');
  d.innerHTML = `<div class="dlg-body">
      <h2 id="consent-h">${esc(t.title)}</h2>
      ${t.which ? `<p class="small which">${esc(t.which)}</p>` : ''}
      <p class="small">A narrator writes the dev's lines as the session goes. To do that it reads the session.</p>
      <dl><dt>Provider</dt><dd>${esc(t.provider)}</dd><dt>Model</dt><dd><code>${esc(t.model)}</code></dd><dt>Data policy</dt><dd>${esc(t.policy)}</dd><dt>Sent</dt><dd id="consent-sent">${esc(t.sent)}</dd></dl>
      <div id="consent-caveat" class="callout warn">${esc(t.caveat)}</div>
      <ul class="ways"><li>Asked once per session and provider.</li><li>Cancel sends nothing.</li></ul>
    </div>
    <div class="msg" role="alert" aria-live="assertive"></div>
    <div class="dlg-acts"><button type="button" class="btn" data-act="cancel" autofocus>Cancel</button><button type="button" class="btn go" data-act="watch">Watch</button></div>`;
  document.body.appendChild(d);
  let settle!: (v: boolean) => void;
  const done = new Promise<boolean>((r) => { settle = r; });
  let over = false;
  // Esc: cancel here, wherever the focus is, and don't let it reach the menu's, the panel's or the watch view's own Esc
  const onEsc = (e: KeyboardEvent) => { if (e.key === 'Escape' && d.open) { e.preventDefault(); e.stopPropagation(); end(false); } };
  window.addEventListener('keydown', onEsc, true);
  const end = (v: boolean) => { if (over) return; over = true; window.removeEventListener('keydown', onEsc, true); if (d.open) d.close(); d.remove(); settle(v); };
  d.addEventListener('cancel', (e) => { e.preventDefault(); end(false); });
  const msg = d.querySelector<HTMLElement>('.msg')!, watch = d.querySelector<HTMLButtonElement>('[data-act=watch]')!;
  d.querySelector<HTMLElement>('[data-act=cancel]')!.onclick = () => end(false);
  watch.onclick = async () => {
    watch.disabled = true; msg.textContent = '';
    const err = await post().catch(() => "The server isn't answering.");
    if (err) { watch.disabled = false; msg.textContent = err; msg.className = 'msg err'; return; }
    end(true);
  };
  d.showModal();
  return { done, close: end };
}
