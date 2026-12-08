// What agent-pov found on this machine (GET /api/setup), in three places in Settings:
//   the status   at the top: one line (ready or not, sessions found, the narrator) and only the items that need
//                something done, each with its step; nothing else, so the rows a viewer changes come first
//   the checklist the full list (Settings → Setup checklist, folded, last): every item with its state and step
//   the hooks    Watching → Exact states (hooks): the snippet maker, where it goes and why
// A step another Settings section does is a jump there (Narrator & voice, Access, Hidden folders, Hooks), never a
// copy of its fields. Running it elsewhere (behind your own login, never bare) is said in Access.
import type { SetupItem, SetupResponse, HookSnippet } from '../../../src/types/api.ts';
import { api, esc } from './api.ts';

const SEEN = 'agent-pov-setup-seen-v1';
/** Has this browser seen the first start (the menu's Start here)? */
export function setupSeen(): boolean { try { return localStorage.getItem(SEEN) === '1'; } catch { return true; } }
export function markSetupSeen(): void { try { localStorage.setItem(SEEN, '1'); } catch { /* private mode: for this visit only */ } }

const MARK: Record<SetupItem['state'], { mark: string; word: string }> = {
  ok: { mark: '✓', word: 'ready' }, missing: { mark: '✕', word: 'needed' }, warn: { mark: '!', word: 'take care' }, info: { mark: 'i', word: 'optional' },
};
/** Where an item's next step is done in Settings: a group, a block in it (by title), and its name on the button. */
export interface Jump { group: string; block?: string; to: string }
export interface SetupView {
  ready: boolean;
  /** Sessions listed now, when the server said. */
  sessions: number | null;
  items: Array<{ id: string; label: string; state: SetupItem['state']; mark: string; word: string; detail: string; next: string | null; jump: Jump | null }>;
  /** Where it listens: this machine only, behind a declared proxy, or wide open (a warning). */
  hosting: { loopback: boolean; behindProxy: boolean };
}

/** The step for an item that Settings does itself: a jump to that section instead of words about it. */
function jumpFor(i: SetupItem): Jump | null {
  if (i.id === 'token') return { group: 'access', block: 'Access', to: 'Access' };
  if (i.id === 'keys') return /voice is off/i.test(i.next ?? '') ? { group: 'narrator', block: 'Voice', to: 'Voice' } : { group: 'narrator', block: 'Narrator', to: 'Narrator' };
  if (i.id === 'listing') return { group: 'watching', block: 'Hidden folders', to: 'Hidden folders' };
  if (i.id === 'hooks') return { group: 'watching', block: 'Exact states', to: 'Hooks' };
  if (i.id === 'bind') return { group: 'access', block: 'Access', to: 'Access' };
  return null;
}

/** The section's content from GET /api/setup (pure, tested). */
export function setupView(r: SetupResponse): SetupView {
  const bind = r.items.find(i => i.id === 'bind');
  return {
    ready: r.ready, sessions: r.sessions ?? null,
    // an item whose step is a jump shows the jump, not the words: except a listening warning, whose words are the point
    items: r.items.map((i) => { const jump = jumpFor(i); return { id: i.id, label: i.label, state: i.state, ...MARK[i.state], detail: i.detail, next: jump && !(i.id === 'bind' && i.state === 'warn') ? null : i.next, jump }; }),
    hosting: { loopback: (bind?.data as { loopback?: boolean } | undefined)?.loopback ?? bind?.state !== 'warn', behindProxy: !!(bind?.data as { behindProxy?: boolean } | undefined)?.behindProxy },
  };
}

/** The checklist's first line: ready or not, and how many items want a look (a refused key, a wide-open server). */
export function setupHeadline(v: Pick<SetupView, 'ready' | 'items'>): string {
  if (!v.ready) return '✕ Not ready yet: see the items marked ✕';
  const n = v.items.filter(i => i.state === 'missing' || i.state === 'warn').length;
  return n ? `✓ Ready to follow your sessions · ${n === 1 ? 'one item needs' : `${n} items need`} a look (marked ✕ or !)` : '✓ Ready to follow your sessions';
}

/** The status at the top of Settings (pure, tested): one line, and only the items that need something done. */
export interface StatusView { ok: boolean; line: string; needs: SetupView['items']; free: boolean }
export function statusView(v: SetupView, narrator: { label: string } | null, improv = false): StatusView {
  const needs = v.items.filter(i => i.state === 'missing' || i.state === 'warn');
  const parts = [v.ready ? (needs.length ? '! Ready' : '✓ Ready') : '✕ Not ready yet'];
  if (v.sessions != null) parts.push(v.sessions ? `${v.sessions} session${v.sessions === 1 ? '' : 's'} found` : 'no sessions found yet');
  parts.push(narrator ? `narrator: ${narrator.label}${improv ? ', with Improv' : ''}` : 'prepared lines (no narrator)');
  return { ok: v.ready && !needs.length, line: parts.join(' · '), needs, free: !narrator };
}

/** Running it elsewhere: a calm line behind a declared proxy or on this machine only, else one warning and three ways. */
export function hostingHTML(h: SetupView['hosting']): string {
  if (h.behindProxy) return '<p class="small">The deployment says a proxy with its own login is in front.</p>';
  if (h.loopback) return "<p class=\"small\">Only this computer can open it. To watch from another machine, put it behind a proxy with a login, a VPN or an SSH tunnel, never bare: the token alone isn't enough on the open internet.</p>";
  return `<div class="callout warn"><b>It listens beyond this machine now.</b> <b>Never expose it bare.</b> The token alone isn't enough on the open internet: whoever gets in reads your sessions and spends your keys.</div>
    <p class="small">To watch from another machine, put it behind a proxy with a login, a VPN or an SSH tunnel.</p>`;
}

function jumpHTML(j: Jump): string {
  return `<button type="button" class="btn small" data-reveal="${esc(j.group)}"${j.block ? ` data-block="${esc(j.block)}"` : ''} aria-label="Go to ${esc(j.to)}">${esc(j.to)} →</button>`;
}
function itemHTML(i: SetupView['items'][number]): string {
  return `<li class="${i.state}" data-item="${esc(i.id)}"><span class="mark" aria-hidden="true">${i.mark}</span>
    <span class="what">${esc(i.label)}<span class="state">${i.word}</span></span>
    <span class="detail">${esc(i.detail)}</span>
    ${i.next ? `<span class="next">Next: ${esc(i.next)}</span>` : ''}
    ${i.jump ? `<span class="next">${jumpHTML(i.jump)}</span>` : ''}</li>`;
}

/** A server that didn't answer: what happened and Retry (each block that reads the server says the same). */
export function awayHTML(r: { status: number; error: string }, retry: boolean): string {
  return `<p class="status missing"><b>✕ ${r.status === 0 ? 'No answer from the server' : 'Setup could not be read'}</b></p><p class="hint err">${esc(r.error)}</p>${retry ? '<div class="key-acts"><button type="button" class="btn" data-act="retry">Retry</button></div>' : ''}`;
}
export function wireRetry(el: HTMLElement, retry?: () => Promise<void>): void {
  const b = el.querySelector<HTMLButtonElement>('[data-act=retry]');
  if (b && retry) b.onclick = async () => { b.disabled = true; b.textContent = 'Asking…'; await retry(); };
}

/** The status at the top: its line, the items that need doing (each with its step), and the way to the full list. */
export function statusHTML(s: StatusView): string {
  return `<p class="status ${s.ok ? 'ok' : s.needs.some(i => i.state === 'missing') ? 'missing' : 'warn'}" id="set-status-line"><b>${esc(s.line)}</b></p>
    ${s.needs.length ? `<ul class="checklist needs" aria-label="Needs doing">${s.needs.map(itemHTML).join('')}</ul>` : ''}
    <div class="key-acts">${s.free ? jumpHTML({ group: 'narrator', block: 'Narrator', to: 'Add a narrator' }) : ''}<button type="button" class="btn small ghost" data-reveal="setup">Full checklist</button></div>`;
}

/** The full checklist (Setup checklist, folded at the end). */
export function checklistHTML(v: SetupView): string {
  return `<p class="status ${v.ready ? 'ok' : 'missing'}"><b>${esc(setupHeadline(v))}</b></p>
    <ul class="checklist" aria-label="What agent-pov found">${v.items.map(itemHTML).join('')}</ul>`;
}

const HARNESSES: Array<[string, string]> = [['claude', 'Claude Code'], ['codex', 'Codex'], ['opencode', 'OpenCode']];
/** What was typed into the snippet maker survives a redraw (the block is drawn anew when settings change). */
const form = { harness: 'claude', cwd: '' };
/** Watching → Exact states (hooks): running and waiting for you made exact, from a snippet made for one project
 *  (agent-pov never writes it). `posted`: the projects whose hooks posted since the server started. */
export function drawHooks(el: HTMLElement, posted: number | null): void {
  el.innerHTML = `<p class="hint">Hooks make <b>running</b> and <b>waiting for you</b> exact: the agent tells agent-pov when a turn starts, ends or asks you something. Without them both are read from the session files (close, not exact). Claude Code and Codex take a few hooks in the project's settings; OpenCode a small plugin file. agent-pov never writes them for you.</p>
    ${posted ? `<p class="hint">Hooks posted from ${posted} project${posted === 1 ? '' : 's'} since the server started.</p>` : ''}
    <form class="snippet-form" autocomplete="off">
      <label for="snippet-harness">The agent</label>
      <select id="snippet-harness">${HARNESSES.map(([v, t]) => `<option value="${v}"${v === form.harness ? ' selected' : ''}>${t}</option>`).join('')}</select>
      <label for="snippet-cwd">The project's folder (a full path)</label>
      <input id="snippet-cwd" type="text" spellcheck="false" placeholder="/path/to/your/project" value="${esc(form.cwd)}">
      <button type="submit" class="btn">Make the snippet</button>
    </form>
    <div class="snippet" aria-live="polite"></div>`;
  const f = el.querySelector<HTMLFormElement>('.snippet-form')!, out = el.querySelector<HTMLElement>('.snippet')!;
  const cwdIn = f.querySelector<HTMLInputElement>('#snippet-cwd')!, harnessIn = f.querySelector<HTMLSelectElement>('#snippet-harness')!;
  cwdIn.oninput = () => { form.cwd = cwdIn.value; };
  harnessIn.onchange = () => { form.harness = harnessIn.value; };
  f.onsubmit = async (e) => {
    e.preventDefault();
    const cwd = cwdIn.value.trim();
    if (!cwd) { out.innerHTML = '<p class="hint err">Type the project folder first.</p>'; cwdIn.focus(); return; }
    const s = await api<HookSnippet>(`/api/hooks/snippet?cwd=${encodeURIComponent(cwd)}&harness=${encodeURIComponent(harnessIn.value)}`);
    if (!s.ok) { out.innerHTML = `<p class="hint err">${esc(s.error)}</p>`; return; }
    out.innerHTML = `<p class="hint">The file: <code>${esc(s.data.file)}</code>. ${esc(s.data.note)}</p><pre>${esc(s.data.text)}</pre><button type="button" class="btn" data-act="copy">Copy</button>`;
    out.querySelector<HTMLElement>('[data-act=copy]')!.onclick = async (ev) => { const b = ev.currentTarget as HTMLElement; try { await navigator.clipboard.writeText(s.data.text); b.textContent = 'Copied'; } catch { b.textContent = 'Select it and copy'; } };
  };
}
