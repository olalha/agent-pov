// The server's part of Settings, as blocks the page's panel places in its groups (watch.ts):
//   Status            at the top: ready or not, sessions found, the narrator; only the items that need doing
//   The boss          how the dev refers to the boss (The dev)
//   Narrator          one block: the provider → its key (set, test, remove) → the model (the default marked) → its
//                     data note in plain words (Narrator & voice)
//   Voice             the ElevenLabs key, speaking the lines aloud, where the dev's words come from; Your voices
//   Hidden folders, Exact states (hooks)   (Watching)
//   Access            the token, a new token, where it listens
//   Spending limits   per session (Advanced)
//   Setup checklist   everything found, each step a jump to the block that does it (last, folded)
// Typed fields are plain DOM inputs; every change goes through the API and its answer is shown in plain words.
// Fields the environment sets show as locked. Still-watching, blinking and volumes are rows of the page's own
// panel: they mirror into settings.json here, so a follow started from any browser reads them.
import type { SpeechSource } from '../../../src/types/settings.ts';
import { api, esc, tokenHTML, newToken, signedOut } from './api.ts';
import { parseFolders, parseUsd, parseCredits, parseModel, checkKey } from './forms.ts';
import { getSettings, setting, setSetting, onSettings, adoptDefault } from '../settings.ts';
import { setupView, statusView, statusHTML, checklistHTML, hostingHTML, awayHTML, wireRetry, drawHooks } from './setup-section.ts';
import type { SetupResponse } from '../../../src/types/api.ts';
import { modelChoices } from './improv-models.ts';
import { learnVoices } from '../voices.ts';
import type { SettingName } from '../settings.ts';
import type { KeyId, KeyHint, KeyTestResult, SettingsPatch, SettingsResponse, AccountVoice, ProviderOption, LiveModelsResponse } from '../../../src/types/settings.ts';

export interface Extra { title: string; mount(el: HTMLElement): void; onOpen?: () => void }
/** The blocks, by title (watch.ts places each in its group). */
export const BLOCKS = ['Status', 'The boss', 'Narrator', 'Voice', 'Your voices', 'Hidden folders', 'Exact states (hooks)', 'Access', 'Spending limits (per session)', 'Setup checklist'] as const;
/** Blocks drawn from the checklist (GET /api/setup) as well: drawn again each time Settings opens. */
const FROM_SETUP = new Set<string>(['Status', 'Setup checklist', 'Exact states (hooks)', 'Access']);

/** What happens to what is sent, per provider, in plain words (shown under the narrator's model). */
const DATA_NOTE: Partial<Record<KeyId, string>> = {
  openrouter: 'What is sent: the session, redacted. Each call asks the model providers not to keep it or train on it.',
  anthropic: "What is sent: the session, redacted. Anthropic doesn't train on API traffic by default.",
  openai: "What is sent: the session, redacted. OpenAI doesn't train on API traffic by default.",
  tensorix: 'What is sent: the session, redacted, to a provider in the EU that keeps none of it.',
  scaleway: 'What is sent: the session, redacted, to a provider in the EU (Paris).',
  custom: 'What is sent: the session, redacted, to your own endpoint: its own data policy applies.',
};
const VOICE_NOTE = 'Voices new lines (Improv), up to the voice limit per session. The prepared lines need no key.';
const PRONOUNS: Array<[string, string]> = [['he', 'He'], ['she', 'She'], ['they', 'They'], ['the boss', 'The boss']];

type Listener = (r: SettingsResponse | null) => void;
/** A key's last check in a word or two (pure, tested): '' when it wasn't checked since it was set. */
export function checkWord(k: Pick<KeyHint, 'set' | 'check'>): { text: string; bad: boolean } {
  const c = k.set ? k.check : null;
  if (!c) return { text: '', bad: false };
  return c.refused ? { text: c.status === 402 ? 'no credit left' : 'refused', bad: true } : { text: c.ok ? 'works' : '', bad: false };
}
/** A refused key's row says what to do (it stays until the key is replaced or a Test says it works). */
export function keyTrouble(status: number | undefined, id: KeyId): string {
  return status === 402 ? 'It had no credit left when last checked: top it up, then press Test.'
    : `The provider refused it when last checked: check you copied all of it, or make a new key. ${id === 'elevenlabs' ? 'The prepared lines are still spoken.' : 'Until then it is passed over.'}`;
}
/** The narrator keys refused when last checked, by name (for the Narrator section's line). */
export function refusedNames(d: Pick<SettingsResponse, 'keys' | 'options'>): string[] {
  return d.options.providers.filter(p => p.refused && d.keys[p.key]?.set).map(p => p.label);
}
/** The speech source in four steps, and what each means in words (cost included, never as numbers). */
const SPEECH: Array<[SpeechSource, string]> = [['repertoire', 'Repertoire only'], ['mostly-repertoire', 'Mostly repertoire'], ['mostly-improv', 'Mostly improv'], ['improv', 'Improv only']];
const WRITE_NEEDS = 'Improv needs a model key and an ElevenLabs key: until both are set, the dev says only the prepared lines.';
const speechHint = (v: SpeechSource, canWrite: boolean): string => !canWrite && v !== 'repertoire' ? WRITE_NEEDS : ({
  repertoire: 'Only the prepared lines, recorded for this voice and personality. Spoken for free.',
  'mostly-repertoire': 'The prepared lines, and now and then a new one voiced live. A little voice use.',
  'mostly-improv': 'Mostly new lines, voiced live as they are written. More voice use.',
  improv: 'Every line new, voiced live. The most voice use; your own ElevenLabs voices can speak here.',
} as Record<SpeechSource, string>)[v];

export class ServerSettings {
  data: SettingsResponse | null = null;
  /** What was found on this machine (GET /api/setup), or why it couldn't be read. */
  setup: SetupResponse | null = null;
  private setupErr: { status: number; error: string } | null = null;
  /** 0: not asked yet · 401: needs the printed link · other: the server is away. */
  status = 0;
  private hosts: Array<{ title: string; el: HTMLElement }> = [];
  private subs = new Set<Listener>();
  private mirroring = false;

  /** The panel's blocks; each re-renders when the settings change. */
  extras(): Extra[] {
    return BLOCKS.map((title) => ({
      title, mount: (el: HTMLElement) => { this.hosts = this.hosts.filter(h => h.el.isConnected && h.title !== title); this.hosts.push({ title, el }); this.draw(title, el); },
      // Settings opening is when its state should be now, not as the page loaded (one block asks for all)
      ...(title === 'Status' ? { onOpen: () => { void this.refresh(); } } : {}),
    }));
  }
  /**
   * Settings opened: what the server says now (a server that stopped or came back, a key checked since, a harness
   * folder that appeared, hooks that posted). The settings blocks are drawn anew only when the answer changed, so a
   * field isn't replaced under the viewer for nothing; the blocks drawn from the checklist always look again.
   */
  async refresh(): Promise<void> {
    const before = JSON.stringify(this.data), was = this.status;
    const [r] = await Promise.all([api<SettingsResponse>('/api/settings'), this.loadSetup()]);
    this.status = r.ok ? 200 : r.status;
    const d = r.ok ? r.data : null;
    if (JSON.stringify(d) !== before || this.status !== was) this.set(d);
    else for (const h of this.hosts) if (FROM_SETUP.has(h.title) && h.el.isConnected) this.draw(h.title, h.el);
  }
  onChange(fn: Listener): () => void { this.subs.add(fn); return () => this.subs.delete(fn); }

  async load(): Promise<SettingsResponse | null> {
    const [r] = await Promise.all([api<SettingsResponse>('/api/settings'), this.loadSetup()]);
    this.status = r.ok ? 200 : r.status;
    this.set(r.ok ? r.data : null);
    return this.data;
  }
  private async loadSetup(): Promise<void> {
    const r = await api<SetupResponse>('/api/setup');
    this.setup = r.ok ? r.data : this.setup; this.setupErr = r.ok ? null : { status: r.status, error: r.error };
  }
  private set(d: SettingsResponse | null): void {
    this.data = d;
    if (d) { this.pull(d); learnVoices(d.options); }
    for (const h of this.hosts) if (h.el.isConnected) this.draw(h.title, h.el);
    for (const f of this.subs) f(d);
  }
  private async patch(p: SettingsPatch, msg: HTMLElement | null): Promise<boolean> {
    const r = await api<SettingsResponse>('/api/settings', { method: 'PUT', body: p });
    if (!r.ok) { if (msg) { msg.textContent = r.error; msg.className = 'msg err'; } return false; }
    await this.loadSetup(); // the status and the checklist follow the change (a narrator chosen, the voice turned off)
    this.set(r.data);
    return true;
  }

  // ---------------------------------------------------------------- the page's own rows ↔ settings.json
  /** Server values into the page's settings (once loaded); the page's changes back to the server. */
  mirror(): void {
    onSettings((name, v) => {
      if (this.mirroring || !this.data) return;
      const p = toServer(name, v);
      if (p) this.debounce(p);
    });
  }
  private pending: SettingsPatch = {}; private timer: ReturnType<typeof setTimeout> | undefined;
  private debounce(p: SettingsPatch): void {
    this.pending = { ...this.pending, ...p, ...(p.volumes ? { volumes: { ...this.pending.volumes, ...p.volumes } } : {}) };
    clearTimeout(this.timer);
    this.timer = setTimeout(() => { const q = this.pending; this.pending = {}; api('/api/settings', { method: 'PUT', body: q }); }, 500);
  }
  private pull(d: SettingsResponse): void {
    const s = d.settings, local = getSettings();
    // swearing and burps/farts: this server's defaults (swearing off, and no burps, unless its owner chose otherwise), until a viewer chooses
    if (s.swearing) adoptDefault('swear', s.swearing);
    if (typeof s.gross === 'boolean') adoptDefault('gross', s.gross);
    this.mirroring = true;
    try {
      const sw = String(s.stillWatching) as typeof local.stillWatching;
      if (local.stillWatching !== sw) setSetting('stillWatching', sw);
      if (!local.reducedMotion && local.blinking !== s.blinking) setSetting('blinking', s.blinking);
      const vol: Array<[SettingName, number]> = [['volVoice', s.volumes.voice], ['volSfx', s.volumes.effects], ['volAmb', s.volumes.ambience], ['volMusic', s.volumes.music]];
      for (const [k, v] of vol) if (local[k] !== v) setSetting(k, v as never);
    } finally { this.mirroring = false; }
  }

  // ---------------------------------------------------------------- drawing
  private locked(path: string): boolean { return !!this.data?.overridden.some(o => o === path || path.startsWith(o + '.')); }
  private draw(title: string, el: HTMLElement): void {
    // signed out: the sign-in card once, in the status at the top; the rest say they are locked
    if (signedOut(this.status) && !this.data) { el.innerHTML = title === 'Status' ? tokenHTML(true) : title === 'Setup checklist' ? '' : '<p class="hint">Locked until this browser is signed in (see the top of Settings).</p>'; return; }
    if (title === 'Status') return this.drawStatus(el);
    if (title === 'Setup checklist') return this.drawChecklist(el);
    if (title === 'Access') return this.drawAccess(el);
    if (title === 'Exact states (hooks)') return drawHooks(el, ((this.setup?.items.find(i => i.id === 'hooks')?.data as { projects?: unknown[] } | undefined)?.projects ?? []).length);
    if (!this.data) {
      el.innerHTML = this.status === 0 ? '<p class="hint">Loading…</p>' : `<p class="hint">The server isn't answering, so these can't be changed now.</p>`;
      return;
    }
    if (title === 'Narrator') return this.drawNarrator(el);
    if (title === 'Voice') return this.drawVoice(el);
    if (title === 'The boss') return this.drawBoss(el);
    if (title === 'Your voices') return this.drawOwn(el);
    if (title.startsWith('Spending limits')) return this.drawCaps(el);
    if (title === 'Hidden folders') return this.drawFolders(el);
  }

  /** The narrator in use, by its provider's name (null: none). */
  private narratorLabel(): { label: string } | null {
    const d = this.data, n = d?.narrator; if (!n) return null;
    return { label: d!.options.providers.find(p => p.id === n.provider)?.label.replace(/\s*\(.*\)$/, '') || n.provider };
  }
  private drawStatus(el: HTMLElement): void {
    if (!this.setup) { el.innerHTML = this.setupErr ? awayHTML(this.setupErr, true) : '<p class="hint">Checking this machine…</p>'; wireRetry(el, () => this.refresh()); return; }
    const improv = this.setup.mode === 'improv';
    el.innerHTML = statusHTML(statusView(setupView(this.setup), this.narratorLabel(), improv));
  }
  private drawChecklist(el: HTMLElement): void {
    if (!this.setup) { el.innerHTML = this.setupErr ? awayHTML(this.setupErr, true) : '<p class="hint">Checking this machine…</p>'; wireRetry(el, () => this.refresh()); return; }
    el.innerHTML = checklistHTML(setupView(this.setup));
  }

  private drawAccess(el: HTMLElement): void {
    const hosting = this.setup ? setupView(this.setup).hosting : null;
    el.innerHTML = `<p class="hint">This browser is signed in with the access token: the key to this page. Anyone with the link can watch your sessions and spend your keys.</p>
      <p class="hint">To sign in another browser, open the link the server printed when it started (it ends in <code>?token=…</code>) in that browser once.</p>
      <p class="hint">A new token signs every other browser out (this one stays in). The new link is printed where the server runs.</p>
      <div class="key-acts"><button type="button" class="btn" data-act="new">New token</button></div>
      <div class="key-acts" data-confirm hidden><button type="button" class="btn go" data-act="yes">Sign the others out</button><button type="button" class="btn" data-act="no">Cancel</button></div>
      <div class="msg" aria-live="polite"></div>
      ${hosting ? `<h4>Where it listens</h4>${hostingHTML(hosting)}` : ''}`;
    const ask = el.querySelector<HTMLElement>('[data-confirm]')!, first = el.querySelector<HTMLElement>('[data-act=new]')!, msg = el.querySelector<HTMLElement>('.msg')!;
    const say = (t: string, cls = '') => { msg.textContent = t; msg.className = `msg ${cls}`; };
    first.onclick = () => { ask.hidden = false; first.hidden = true; say('Every other browser will need the new link. Go ahead?'); el.querySelector<HTMLElement>('[data-act=yes]')!.focus(); };
    el.querySelector<HTMLElement>('[data-act=no]')!.onclick = () => { ask.hidden = true; first.hidden = false; say(''); first.focus(); };
    el.querySelector<HTMLElement>('[data-act=yes]')!.onclick = async () => {
      ask.hidden = true; first.hidden = false; say('Making a new token…');
      const r = await newToken();
      say(r.ok ? 'Done. Every other browser is signed out; this one stays in. The new link is in the server\'s output (docker: docker compose logs pov).' : r.error, r.ok ? 'ok' : 'err');
    };
  }

  // ---------------------------------------------------------------- a key: its state and Set / Test / Remove
  private keyLabel(id: KeyId): string { return id === 'elevenlabs' ? 'ElevenLabs' : (this.data!.options.providers.find(p => p.key === id)?.label || id).replace(/\s*\(.*\)$/, ''); }
  /** One key's row: its state, what it unlocks with a "Get a key" button, Set or Replace, Test, Remove. */
  private keyRowHTML(id: KeyId, note: string): string {
    const d = this.data!, k = d.keys[id] ?? { set: false, hint: null, source: null }, env = k.source === 'env', w = checkWord(k), info = d.options.keyInfo?.[id];
    const state = k.set ? `Set · <code>${esc(k.hint || '…')}</code>${env ? ' · from the environment' : ''}${w.text ? ` · <span class="${w.bad ? 'key-bad' : 'key-ok'}">${w.text}</span>` : ''}` : 'Not set';
    return `<div class="key" data-key="${id}">
      <div class="key-top"><span class="key-name">${esc(this.keyLabel(id))} key</span><span class="key-state">${state}</span></div>
      ${info && !k.set ? `<p class="hint key-what">Unlocks ${esc(info.unlocks)}.</p>` : ''}
      <div class="key-acts">
        ${env ? '' : `<button type="button" class="btn" data-act="edit">${k.set ? 'Replace' : 'Set'}</button>`}
        ${k.set ? '<button type="button" class="btn" data-act="test">Test</button>' : ''}
        ${k.set && !env ? '<button type="button" class="btn" data-act="remove">Remove</button>' : ''}
        ${info?.getAt && !k.set ? `<a class="btn" href="${esc(info.getAt)}" target="_blank" rel="noopener noreferrer">Get a key ↗</a>` : ''}
      </div>
      <form class="key-form" hidden autocomplete="off"><input type="password" autocomplete="off" spellcheck="false" aria-label="${esc(this.keyLabel(id))} key" placeholder="Paste the key"><button type="submit" class="btn go">Save</button><button type="button" class="btn" data-act="cancel">Cancel</button></form>
      <div class="msg${w.bad ? ' err' : ''}" aria-live="polite">${esc(w.bad ? keyTrouble(k.check!.status, id) : note)}</div>
    </div>`;
  }
  /** The message line of a key's row as it is drawn now (a save or a check redraws the blocks). */
  private keyMsg(id: KeyId): HTMLElement | null {
    for (const h of this.hosts) { const m = h.el.isConnected ? h.el.querySelector<HTMLElement>(`.key[data-key="${id}"] .msg`) : null; if (m) return m; }
    return null;
  }
  private wireKeyRow(row: HTMLElement, note: string): void {
    const id = row.dataset.key as KeyId, form = row.querySelector('form')!, input = form.querySelector('input')!, msg = row.querySelector<HTMLElement>('.msg')!;
    const say = (t: string, cls = '') => { msg.textContent = t; msg.className = `msg ${cls}`; };
    row.querySelector<HTMLElement>('[data-act=edit]')?.addEventListener('click', () => { form.hidden = false; input.focus(); });
    row.querySelector<HTMLElement>('[data-act=cancel]')!.onclick = () => { form.hidden = true; input.value = ''; say(note); };
    form.onsubmit = async (e) => {
      e.preventDefault();
      const c = checkKey(input.value);
      if (!c.ok) return say(c.error, 'err');
      say('Saving…');
      const r = await api(`/api/keys/${id}`, { method: 'PUT', body: { value: c.value } });
      input.value = '';
      if (!r.ok) return say(r.error, 'err');
      await this.load();
      // checked as it is saved: the row is drawn anew, so the answer goes to the new row
      await this.checkKeyNow(id, (t, cls = '') => { const m = this.keyMsg(id); if (m) { m.textContent = t; m.className = `msg ${cls}`; } }, 'Saved. ');
    };
    row.querySelector<HTMLElement>('[data-act=test]')?.addEventListener('click', () => { void this.checkKeyNow(id, say, ''); });
    row.querySelector<HTMLElement>('[data-act=remove]')?.addEventListener('click', async () => {
      const r = await api(`/api/keys/${id}`, { method: 'DELETE' });
      if (!r.ok) return say(r.error, 'err');
      await this.load();
    });
  }

  /** A key's live check, in plain words: works (and how), or what went wrong. */
  private async checkKeyNow(id: KeyId, say: (t: string, cls?: string) => void, lead: string): Promise<void> {
    say(`${lead}Checking the key (one tiny call)…`);
    const r = await api<KeyTestResult>(`/api/keys/${id}/test`, { method: 'POST' });
    if (!r.ok) return say(`${lead}${r.error}`, 'err');
    const t = r.data;
    // the server keeps a verdict: the blocks and the status are drawn anew from it (the answer stays on the new row)
    if (t.ok ? t.ms != null : t.status === 401 || t.status === 402 || t.status === 403) {
      await this.load();
      const fresh = this.keyMsg(id);
      if (fresh) say = (x, cls = '') => { fresh.textContent = x; fresh.className = `msg ${cls}`; };
    }
    say(t.ok ? `${lead}It works${t.model ? ` with ${t.model}` : ''}.${t.note ? ` ${t.note}` : ''}` : `${lead}It didn't work: ${t.error || `the provider answered ${t.status}.`}${t.status === 401 || t.status === 403 ? ' Check you copied all of it, or make a new key.' : ''}`, t.ok ? 'ok' : 'err');
  }

  // ---------------------------------------------------------------- your own ElevenLabs voices
  private found: AccountVoice[] | null = null; private foundQ = ''; private ownMsg: [string, string] = ['', ''];
  private hearing: { url: string; audio: HTMLAudioElement } | null = null;
  /** Your voices: the list (a search of the account, add by id, remove). Which one speaks is chosen in Pick the dev,
   *  before a live follow at Improv only, never here. No speech is made. */
  private drawOwn(el: HTMLElement): void {
    const d = this.data!, s = d.settings, key = !!d.keys.elevenlabs?.set, mine = s.customVoices || [];
    const has = (id: string) => mine.some(m => m.id === id);
    const hear = (v: AccountVoice) => v.preview ? `<button type="button" class="btn small" data-hear="${esc(v.preview)}" aria-label="Hear ${esc(v.name)}">${this.hearing?.url === v.preview ? '■' : '▶'}</button>` : '';
    el.innerHTML = `<p class="hint">Your own ElevenLabs voices. Before a live session at Improv only, Pick the dev lists them beside the others: the one you choose there speaks every line. The demo and replays keep their own voices.</p>
      ${!key ? '<p class="hint">Needs an ElevenLabs key (above).</p>' : `${s.speech === 'improv' ? '' : `<p class="hint">Not in use now: Pick the dev offers them only when ‘Where the dev's words come from’ (above) is set to Improv only.</p>`}
      <div class="set-row"><span class="label" id="own-label">Added</span>
        <ul class="own-list" aria-labelledby="own-label">
          ${mine.length ? mine.map(v => `<li><span class="own-name">${esc(v.name)}</span><button type="button" class="btn small" data-remove="${esc(v.id)}" aria-label="Remove ${esc(v.name)}">Remove</button></li>`).join('') : '<li class="hint">None yet: search your account or add one by its id.</li>'}
        </ul></div>
      <form class="own-find" role="search"><input type="search" placeholder="Search your ElevenLabs voices" aria-label="Search your ElevenLabs voices" value="${esc(this.foundQ)}"><button type="submit" class="btn">Search</button></form>
        ${this.found ? `<ul class="own-results" aria-label="Voices on your ElevenLabs account">${this.found.length ? this.found.map(v => `<li><span class="own-name">${esc(v.name)}${v.category ? ` <span class="own-cat">${esc(v.category)}</span>` : ''}</span>${hear(v)}${has(v.id) ? '<span class="own-cat">Added</span>' : `<button type="button" class="btn small" data-add="${esc(v.id)}" aria-label="Add ${esc(v.name)}">Add</button>`}</li>`).join('') : '<li class="hint">No voice matches.</li>'}</ul>` : ''}
        <form class="own-add"><input type="text" placeholder="Or add one by its voice id" aria-label="Voice id" autocomplete="off" spellcheck="false"><button type="submit" class="btn">Add</button></form>`}
      <div class="msg ${this.ownMsg[1]}" aria-live="polite">${esc(this.ownMsg[0])}</div>`;
    const say = (t: string, cls = '') => { this.ownMsg = [t, cls]; const m = el.querySelector<HTMLElement>('.msg'); if (m) { m.textContent = t; m.className = `msg ${cls}`; } };
    const redraw = (focus?: string) => { this.draw('Your voices', el); if (focus) el.querySelector<HTMLElement>(focus)?.focus(); };
    el.querySelectorAll<HTMLElement>('[data-remove]').forEach((b) => { b.onclick = async () => {
      const id = b.dataset.remove!, r = await api(`/api/voices?id=${encodeURIComponent(id)}`, { method: 'DELETE' });
      if (!r.ok) return say(r.error, 'err');
      if (setting('liveVoice') === `custom:${id}`) setSetting('liveVoice', '');
      this.ownMsg = ['Removed.', 'ok']; await this.load();
    }; });
    const add = async (id: string) => {
      say('Checking it with ElevenLabs…');
      const r = await api<{ custom: Array<{ id: string; name: string }> }>('/api/voices', { method: 'POST', body: { id } });
      if (!r.ok) return say(r.error, 'err');
      this.ownMsg = [`Added: ${r.data.custom.find(v => v.id === id)?.name || id}.`, 'ok']; await this.load();
    };
    el.querySelectorAll<HTMLElement>('[data-add]').forEach((b) => { b.onclick = () => { void add(b.dataset.add!); }; });
    el.querySelectorAll<HTMLElement>('[data-hear]').forEach((b) => { b.onclick = () => {
      const url = b.dataset.hear!, same = this.hearing?.url === url;
      this.hearing?.audio.pause(); this.hearing = null;
      if (!same) { const audio = new Audio(url); audio.onended = () => { this.hearing = null; redraw(); }; this.hearing = { url, audio }; void audio.play().catch(() => { this.hearing = null; say("That preview didn't play.", 'err'); redraw(); }); }
      redraw(`[data-hear="${CSS.escape(url)}"]`);
    }; });
    const find = el.querySelector<HTMLFormElement>('.own-find');
    if (find) find.onsubmit = async (e) => {
      e.preventDefault();
      this.foundQ = find.querySelector('input')!.value.trim(); say('Searching…');
      const r = await api<{ account?: AccountVoice[]; error?: string }>(`/api/voices?search=${encodeURIComponent(this.foundQ)}`);
      this.found = r.ok ? r.data.account ?? null : null;
      this.ownMsg = !r.ok ? [r.error, 'err'] : r.data.error ? [r.data.error, 'err'] : ['', ''];
      redraw('.own-find input');
    };
    const byId = el.querySelector<HTMLFormElement>('.own-add');
    if (byId) byId.onsubmit = (e) => { e.preventDefault(); const v = byId.querySelector('input')!.value.trim(); if (v) void add(v); };
  }

  /**
   * The narrator, in the order it is set up: the provider (which have a key is marked) → that provider's key → its
   * model (the default marked; another by name) → what is sent and what the provider does with it.
   */
  private drawNarrator(el: HTMLElement): void {
    const d = this.data!, s = d.settings.narrator, lockP = this.locked('narrator.provider'), refused = refusedNames(d);
    const passed = refused.length ? ` The ${refused.join(' and the ')} ${refused.length > 1 ? 'keys were refused when last checked, so they are passed over: replace them below, or press Test once they have credit' : 'key was refused when last checked, so it is passed over: replace it below, or press Test once it has credit'}.` : '';
    const cur = s.provider ?? null, auto = d.narrator?.provider ?? null;
    // the provider shown below the choice: the chosen one, else the one narrating, else the first with a key, else the first
    const shown = cur ?? auto ?? d.options.providers.find(p => d.keys[p.key]?.set)?.id ?? d.options.providers[0]?.id;
    const opt = d.options.providers.find(p => p.id === shown), label = (p: ProviderOption) => p.label;
    const state = (p: ProviderOption) => (p.refused ? ' · key refused' : p.missing === 'key' ? '' : p.missing === 'model' ? ' · needs a model' : p.missing === 'url' ? ' · needs its address' : ' · key set');
    const model = shown ? s.models[shown] ?? null : null, lockM = this.locked(`narrator.models.${shown}`);
    const other = !!model && model !== opt?.defaultModel;
    // keys set for other providers (not from the environment): listed so one can go without making it the narrator first
    const others = d.options.providers.filter(p => p.id !== shown && d.keys[p.key]?.set && d.keys[p.key]?.source !== 'env' && p.key !== opt?.key).filter((p, i, a) => a.findIndex(q => q.key === p.key) === i);
    el.innerHTML = `<p class="hint">${d.narrator ? `Narrating with ${esc(this.narratorLabel()!.label)} · <code>${esc(d.narrator.model)}</code>.` : refused.length ? 'No narrator: no model key works now. Until one does, the dev says prepared lines now and then.' : 'No narrator yet: choose a provider and set its key. Until then the dev says prepared lines now and then, for free.'}${esc(passed)}</p>
      <div class="set-row"><label for="nar-provider">Provider</label><select id="nar-provider"${lockP ? ' disabled' : ''}>
        <option value=""${cur ? '' : ' selected'}>The first with a key${auto && !cur ? ` (now ${esc(d.options.providers.find(p => p.id === auto)?.label || auto)})` : ''}</option>
        ${d.options.providers.map(p => `<option value="${p.id}"${p.id === cur ? ' selected' : ''}>${esc(label(p))}${state(p)}</option>`).join('')}
      </select>${lockP ? '<div class="hint">Set by the environment.</div>' : ''}</div>
      ${opt ? this.keyRowHTML(opt.key, '') : ''}
      ${opt?.missing === 'url' ? '<p class="hint">This one needs its address too: set <code>POV_BASE_URL_CUSTOM</code> where the server starts.</p>' : ''}
      ${opt ? `<form class="set-row" id="nar-model-form"><label for="nar-model-pick">Model</label>
        ${opt.defaultModel ? `<select id="nar-model-pick"${lockM ? ' disabled' : ''}>
          <option value=""${other ? '' : ' selected'}>${esc(opt.defaultModel)} (the default)</option>
          ${other ? `<option value="${esc(model!)}" selected>${esc(model!)}</option>` : ''}
          <option value="__other">Another model…</option></select>` : ''}
        <div class="model-other"${opt.defaultModel ? ' hidden' : ''}><input id="nar-model" type="text" spellcheck="false" autocomplete="off" aria-label="The model's name" value="${esc(other || !opt.defaultModel ? model || '' : '')}" placeholder="The model's name, as the provider writes it"${lockM ? ' disabled' : ''}><button type="submit" class="btn">Save</button></div>
        ${lockM ? '<div class="hint">Set by the environment.</div>' : ''}</form>` : ''}
      ${opt && DATA_NOTE[opt.key] ? `<p class="hint data-note">${esc(DATA_NOTE[opt.key]!)}</p>` : ''}
      ${others.length ? `<div class="set-row others"><span class="label">Other narrator keys set here</span><ul class="own-list">${others.map(p => `<li><span class="own-name">${esc(this.keyLabel(p.key))}</span><button type="button" class="btn small" data-drop="${p.key}" aria-label="Remove the ${esc(this.keyLabel(p.key))} key">Remove</button></li>`).join('')}</ul></div>` : ''}
      <div class="msg" aria-live="polite"></div>`;
    const msg = el.querySelector<HTMLElement>(':scope > .msg')!;
    el.querySelector<HTMLSelectElement>('#nar-provider')!.onchange = (e) => { const v = (e.target as HTMLSelectElement).value; void this.patch({ narrator: { provider: (v || null) as never } }, msg); };
    el.querySelectorAll<HTMLElement>('.key').forEach(row => this.wireKeyRow(row, ''));
    el.querySelectorAll<HTMLElement>('[data-drop]').forEach((b) => { b.onclick = async () => { const r = await api(`/api/keys/${b.dataset.drop}`, { method: 'DELETE' }); if (!r.ok) { msg.textContent = r.error; msg.className = 'msg err'; return; } await this.load(); }; });
    const pick = el.querySelector<HTMLSelectElement>('#nar-model-pick'), otherBox = el.querySelector<HTMLElement>('.model-other');
    if (pick && otherBox) pick.onchange = () => {
      if (pick.value === '__other') { otherBox.hidden = false; otherBox.querySelector('input')!.focus(); return; }
      otherBox.hidden = true;
      if (shown) void this.patch({ narrator: { models: { [shown]: pick.value || null } } }, msg);
    };
    const f = el.querySelector<HTMLFormElement>('#nar-model-form');
    if (f) f.onsubmit = async (e) => {
      e.preventDefault();
      const c = parseModel(el.querySelector<HTMLInputElement>('#nar-model')!.value);
      if (!c.ok) { msg.textContent = c.error; msg.className = 'msg err'; return; }
      if (shown && await this.patch({ narrator: { models: { [shown]: c.value } } }, msg)) { const m = el.querySelector<HTMLElement>(':scope > .msg'); if (m) { m.textContent = 'Saved.'; m.className = 'msg ok'; } }
    };
  }

  /** The voice: the ElevenLabs key, the lines spoken or not, and where the dev's words come from. */
  private drawVoice(el: HTMLElement): void {
    const d = this.data!, s = d.settings, voiceKey = d.keys.elevenlabs?.set;
    // new lines are written by the narrator and voiced live: both keys needed for any step but the first
    const canWrite = !!(d.narrator && voiceKey);
    el.innerHTML = `${this.keyRowHTML('elevenlabs', VOICE_NOTE)}
      <div class="set-row"><label class="toggle"><span>Speak the lines aloud</span><input type="checkbox" role="switch" id="srv-voice"${s.voice.on ? ' checked' : ''}${this.locked('voice.on') ? ' disabled' : ''}></label>
        <div class="hint">On: the prepared lines are spoken for free${voiceKey ? ', and new lines (Improv) are voiced' : ''}. Off: subtitles only, in every browser.</div></div>
      <div class="set-row"><span class="label" id="speech-label">Where the dev's words come from</span><div class="seg speech" role="radiogroup" aria-labelledby="speech-label">
        ${SPEECH.map(([v, t]) => `<button type="button" role="radio" data-speech="${v}" aria-checked="${s.speech === v}"${this.locked('speech') || (v !== 'repertoire' && !canWrite) ? ' disabled' : ''}>${t}</button>`).join('')}</div>
        <div class="hint reserve" id="speech-hint"><span class="live">${esc(speechHint(s.speech, canWrite))}</span>${[...SPEECH.map(([v]) => speechHint(v, true)), WRITE_NEEDS].map(t => `<span class="ghost" aria-hidden="true">${esc(t)}</span>`).join('')}</div></div>
      ${voiceKey && s.speech !== 'repertoire' ? '<div class="set-row" id="improv-model"></div>' : ''}
      <div class="msg" aria-live="polite"></div>`;
    const msg = el.querySelector<HTMLElement>(':scope > .msg')!;
    this.wireKeyRow(el.querySelector<HTMLElement>('.key')!, VOICE_NOTE);
    el.querySelector<HTMLInputElement>('#srv-voice')!.onchange = (e) => this.patch({ voice: { on: (e.target as HTMLInputElement).checked } }, msg);
    el.querySelectorAll<HTMLButtonElement>('[data-speech]').forEach((b) => { b.onclick = () => this.patch({ speech: b.dataset.speech as SpeechSource }, msg); });
    const box = el.querySelector<HTMLElement>('#improv-model');
    if (box) void this.drawModels(box, msg);
  }

  // ---------------------------------------------------------------- the voice model for Improv
  /** The list as last read, and for which key (a new key reads it again). */
  private models: { key: string; answer: LiveModelsResponse } | null = null;
  /** Improv's voice model: only with Improv on and an ElevenLabs key (drawVoice decides); the list from the account, else the catalogue. */
  private async drawModels(box: HTMLElement, msg: HTMLElement): Promise<void> {
    const k = this.data!.keys.elevenlabs, key = `${k?.source}:${k?.hint}`;
    if (this.models?.key !== key) {
      box.innerHTML = '<span class="label">Voice model for Improv</span><p class="hint">Reading the models…</p>';
      const r = await api<LiveModelsResponse>('/api/voice-models');
      if (!box.isConnected) return;
      if (!r.ok) { box.innerHTML = `<span class="label">Voice model for Improv</span><p class="hint err">${esc(r.error)}</p>`; return; }
      this.models = { key, answer: r.data };
    }
    const lock = this.locked('improvModel'), c = modelChoices(this.models.answer, this.data!.settings.improvModel || '');
    box.innerHTML = `<span class="label" id="imodel-label">Voice model for Improv</span>
      <div class="model-list" role="radiogroup" aria-labelledby="imodel-label">${c.items.map(m => `<button type="button" role="radio" data-imodel="${esc(m.value)}" aria-checked="${m.on}"${lock ? ' disabled' : ''}><b>${esc(m.label)}</b>${m.hint ? `<span>${esc(m.hint)}</span>` : ''}</button>`).join('')}</div>
      <div class="hint">${esc(lock ? 'Set by the environment.' : c.note)} New lines only: the prepared lines keep their own recordings.</div>`;
    box.querySelectorAll<HTMLButtonElement>('[data-imodel]').forEach((b) => { b.onclick = () => this.patch({ improvModel: b.dataset.imodel || '' }, msg); });
  }

  /** How the dev refers to the boss (the narrator's words). */
  private drawBoss(el: HTMLElement): void {
    const s = this.data!.settings;
    el.innerHTML = `<div class="set-row"><span class="label" id="boss-label">The boss is called</span><div class="seg" role="radiogroup" aria-labelledby="boss-label">
        ${PRONOUNS.map(([v, t]) => `<button type="button" role="radio" data-v="${esc(v)}" aria-checked="${s.boss === v}"${this.locked('boss') ? ' disabled' : ''}>${t}</button>`).join('')}</div>
        <div class="hint">How the dev speaks of the person who gives the agent its tasks.</div></div>
      <div class="msg" aria-live="polite"></div>`;
    const msg = el.querySelector<HTMLElement>('.msg')!;
    el.querySelectorAll<HTMLButtonElement>('.seg button[data-v]').forEach((b) => { b.onclick = () => this.patch({ boss: b.dataset.v as never }, msg); });
  }

  private drawCaps(el: HTMLElement): void {
    const c = this.data!.settings.caps, lock = this.locked('caps.narratorUsd') && this.locked('caps.voiceCredits');
    el.innerHTML = `<p class="hint">Your own limits for one session. When one is reached, the narrator or the new voice lines stop for that session; the screen and the prepared lines play on.</p>
      <form class="caps" id="caps-form" novalidate>
        <label>Narrator: at most (dollars)<input id="cap-usd" type="text" inputmode="decimal" value="${c.narratorUsd}"${this.locked('caps.narratorUsd') ? ' disabled' : ''}></label>
        <label>Voice: at most (ElevenLabs credits)<input id="cap-cr" type="text" inputmode="numeric" value="${c.voiceCredits}"${this.locked('caps.voiceCredits') ? ' disabled' : ''}></label>
        <button type="submit" class="btn"${lock ? ' disabled' : ''}>Save</button></form>
      <div class="msg" aria-live="polite"></div>`;
    const msg = el.querySelector<HTMLElement>('.msg')!;
    el.querySelector<HTMLFormElement>('#caps-form')!.onsubmit = async (e) => {
      e.preventDefault();
      const u = parseUsd(el.querySelector<HTMLInputElement>('#cap-usd')!.value), cr = parseCredits(el.querySelector<HTMLInputElement>('#cap-cr')!.value);
      if (!u.ok || !cr.ok) { msg.textContent = !u.ok ? `Narrator: ${u.error}` : `Voice: ${(cr as { error: string }).error}`; msg.className = 'msg err'; return; }
      if (await this.patch({ caps: { narratorUsd: u.value, voiceCredits: cr.value } }, msg)) { const m = el.querySelector<HTMLElement>('.msg'); if (m) { m.textContent = 'Saved.'; m.className = 'msg ok'; } }
    };
  }

  // The picker lists every local session; these folders are left out of it (`hiddenFolders`).
  private drawFolders(el: HTMLElement): void {
    const a = this.data!.settings.hiddenFolders ?? [], lock = this.locked('hiddenFolders');
    el.innerHTML = `<form id="hidden-form"><label for="hidden" class="label">Sessions in these folders are left out of the list (one full path per line)</label>
        <textarea id="hidden" rows="3" spellcheck="false" autocomplete="off" placeholder="/home/you/private-notes"${lock ? ' disabled' : ''}>${esc(a.join('\n'))}</textarea>
        <button type="submit" class="btn"${lock ? ' disabled' : ''}>Save</button></form>
      <div class="hint">${lock ? 'Set by the environment.' : 'Every other session on this machine is listed. Nothing is read until you pick one.'}</div>
      <div class="msg" aria-live="polite"></div>`;
    const msg = el.querySelector<HTMLElement>('.msg')!;
    el.querySelector<HTMLFormElement>('#hidden-form')!.onsubmit = async (e) => {
      e.preventDefault();
      const f = parseFolders(el.querySelector<HTMLTextAreaElement>('#hidden')!.value);
      if (!f.ok) { msg.textContent = f.error; msg.className = 'msg err'; return; }
      if (await this.patch({ hiddenFolders: f.value }, msg)) { const m = el.querySelector<HTMLElement>('.msg'); if (m) { m.textContent = f.value.length ? 'Saved.' : 'Saved: no hidden folders, so every session is listed.'; m.className = 'msg ok'; } }
    };
  }
}

/** A page setting as a settings.json change (the ones both keep), or null. */
export function toServer(name: SettingName, v: unknown): SettingsPatch | null {
  if (name === 'stillWatching') return { stillWatching: (v === 'off' ? 'off' : Number(v)) as never };
  if (name === 'blinking') return { blinking: !!v };
  const vol: Partial<Record<SettingName, 'voice' | 'effects' | 'ambience' | 'music'>> = { volVoice: 'voice', volSfx: 'effects', volAmb: 'ambience', volMusic: 'music' };
  const k = vol[name];
  return k && typeof v === 'number' ? { volumes: { [k]: v } } : null;
}
