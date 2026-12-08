// A replay's "…" menu: save it as a video (every replay: a saved view, the demo) and, for a saved view (one watch of a
// session, kept in the Library), keep a clip of it. A replay plays exactly as recorded (nothing is rendered again).
import { api } from './home/api.ts';
import { skinChrome } from './home/skins.ts';
import { placePop } from './pop.ts';
import { chooseRecording, toMp4, videoFileName, type ExportOptions, type ExportRun } from './export.ts';

export interface EpisodeMenuDeps {
  /** Record the replay as a video (export.ts), with its title (the file's name) and length. */
  record(o: ExportOptions): ExportRun;
  title(): string;
  duration(): number;
  /** Keep a clip of this replay (the Library): offered while on() says so; open() shows the clip panel by the button. */
  clip?: { on(): boolean; open(button: HTMLElement): void };
}

export function episodeMenu(deps: EpisodeMenuDeps): (button: HTMLElement) => void {
  const pop = document.createElement('div');
  pop.id = 'episode-pop'; pop.hidden = true; pop.setAttribute('role', 'menu');
  pop.innerHTML = `<button type="button" role="menuitem" data-act="clip" hidden>Keep a clip…</button><button type="button" role="menuitem" data-act="export">Save as a video…</button>`;
  document.body.appendChild(pop);
  let opener: HTMLElement | null = null;
  const close = () => { pop.hidden = true; opener?.setAttribute('aria-expanded', 'false'); };
  document.addEventListener('pointerdown', (e) => { if (!pop.hidden && !pop.contains(e.target as Node) && !opener?.contains(e.target as Node)) close(); }, true);
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !pop.hidden) { e.stopPropagation(); close(); opener?.focus(); } }, true);
  pop.querySelector<HTMLElement>('[data-act=export]')!.onclick = () => { close(); saveVideo(); };
  pop.querySelector<HTMLElement>('[data-act=clip]')!.onclick = () => { const b = opener; close(); if (b) deps.clip?.open(b); };

  /** The episode as a video: the shape, captions or not, the note that it runs in real time; then progress. */
  function saveVideo(): void {
    const len = deps.duration(), clock = (s: number) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;
    const d = document.createElement('dialog');
    d.className = 'pov'; d.id = 'save-video'; d.setAttribute('aria-labelledby', 'sv-h');
    skinChrome(d);
    d.innerHTML = `<div class="dlg-body"><h2 id="sv-h">Save as a video</h2>
        <div class="callout warn"><b>It records in real time:</b> about ${clock(len)}, as long as the replay. Keep this tab open and in front until it's done.</div>
        <fieldset class="field-choice"><legend>Shape</legend>
          <label><input type="radio" name="sv-shape" value="landscape" checked> Landscape (1280 × 720)</label>
          <label><input type="radio" name="sv-shape" value="portrait"> Portrait, for phones (720 × 1280)</label></fieldset>
        <label class="field-row"><span>Captions</span><span><input type="checkbox" id="sv-captions" checked> burned into the video</span></label>
        <p class="small" id="sv-format">Checking what this browser can record…</p>
        <div id="sv-progress" hidden><progress id="sv-bar" max="1" value="0"></progress><p class="small" id="sv-left" aria-live="polite"></p></div>
      </div>
      <div class="dlg-acts"><button type="button" class="btn" data-act="cancel">Cancel</button><button type="button" class="btn go" data-act="go" disabled>Record</button></div>`;
    document.body.appendChild(d);
    const $ = <T extends HTMLElement>(q: string) => d.querySelector<T>(q)!;
    let run: ExportRun | null = null, mp4Here = false, type: string | null = null;
    void (async () => {
      type = await chooseRecording();
      if (!type) { $('#sv-format').textContent = "This browser can't record video."; return; }
      if (!type.startsWith('video/mp4')) { const r = await api<{ ffmpeg: boolean }>('/api/convert'); mp4Here = r.ok && r.data.ffmpeg; }
      $('#sv-format').textContent = type.startsWith('video/mp4') || mp4Here ? 'Saved as MP4.' : 'Saved as WebM (it plays in browsers and most players).';
      $<HTMLButtonElement>('[data-act=go]').disabled = false;
    })();
    const end = () => { if (d.open) d.close(); d.remove(); };
    $('[data-act=cancel]').onclick = () => { run?.cancel(); end(); };
    d.addEventListener('cancel', (e) => { if (run) e.preventDefault(); });
    $('[data-act=go]').onclick = async () => {
      const portrait = (d.querySelector<HTMLInputElement>('input[name=sv-shape]:checked')?.value) === 'portrait';
      $<HTMLButtonElement>('[data-act=go]').disabled = true; $('#sv-progress').hidden = false;
      run = deps.record({ type: type!, portrait, captions: $<HTMLInputElement>('#sv-captions').checked, onProgress: (t, dur) => {
        $<HTMLProgressElement>('#sv-bar').value = dur ? t / dur : 0;
        $('#sv-left').textContent = `Recording… ${clock(Math.max(0, dur - t))} left`;
      } });
      try {
        const r = await run.done;
        run = null;
        if (!r) { end(); return; }
        let { blob, type: got } = r, note = 'Saved.';
        if (got === 'video/webm' && mp4Here) {
          $('#sv-left').textContent = 'Making the MP4…'; $<HTMLProgressElement>('#sv-bar').removeAttribute('value');
          const m = await toMp4(blob);
          if ('blob' in m) { blob = m.blob; got = 'video/mp4'; } else note = `Saved as WebM: the MP4 failed (${m.error}).`;
          $<HTMLProgressElement>('#sv-bar').value = 1;
        }
        const a = document.createElement('a');
        a.href = URL.createObjectURL(blob);
        a.download = videoFileName(deps.title(), got);
        a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 60000);
        $('#sv-left').textContent = note; $('[data-act=cancel]').textContent = 'Close';
      } catch (e) { run = null; $('#sv-left').textContent = (e as Error).message; }
    };
    d.showModal();
  }

  return (button) => {
    if (!pop.hidden) { close(); return; }
    opener = button; skinChrome(pop); pop.querySelector<HTMLElement>('[data-act=clip]')!.hidden = !deps.clip?.on(); placePop(pop, button); button.setAttribute('aria-expanded', 'true');
    pop.querySelector<HTMLElement>('[role=menuitem]:not([hidden])')?.focus();
  };
}
