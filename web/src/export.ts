// Export an episode as a video, in the browser: the replay plays from the start in real time while the
// stage is drawn into a fixed-size canvas (landscape 1280×720 or portrait 720×1280, captions burned in
// if asked) and the final sound mix (after the limiter) is taken from the audio graph. MediaRecorder
// records MP4 (H.264) where the browser really can (Chrome, Safari: a half-second probe checks the
// file holds a picture), else WebM, which the server turns into MP4 if it has ffmpeg (/api/convert),
// else it stays WebM, with its length written in (a browser's WebM has none: webm-duration.ts). It takes as long as the
// episode; Cancel stops it and keeps nothing.
import type { WatchView } from './watch.ts';
import { holdStageAspect } from './shell.ts';
import { personaLabel } from './words.ts';
import { withDuration } from './webm-duration.ts';

export interface ExportOptions { type: string; portrait: boolean; captions: boolean; onProgress: (t: number, duration: number) => void }
export interface ExportRun { done: Promise<{ blob: Blob; type: string } | null>; cancel(): void }

const MP4 = ['video/mp4;codecs=avc1.42E01E,mp4a.40.2', 'video/mp4;codecs=avc1.42E01E,opus', 'video/mp4;codecs=avc1'];
const WEBM = ['video/webm;codecs=vp9,opus', 'video/webm;codecs=vp8,opus', 'video/webm'];
const canRecord = (t: string) => typeof MediaRecorder !== 'undefined' && MediaRecorder.isTypeSupported(t);

/** The types this browser says it records, MP4 (H.264) first, then WebM. */
export function recordingTypes(can: (t: string) => boolean = canRecord): string[] { return [...MP4, ...WEBM].filter(can); }

/** Does this MP4 hold a picture? (a 'hdlr' box of handler type 'vide'; a browser may claim H.264 and write sound only) */
export function hasVideoTrack(b: Uint8Array): boolean {
  for (let i = 0; i + 16 <= b.length; i++) {
    if (b[i] === 0x68 && b[i + 1] === 0x64 && b[i + 2] === 0x6c && b[i + 3] === 0x72 // 'hdlr'
      && b[i + 12] === 0x76 && b[i + 13] === 0x69 && b[i + 14] === 0x64 && b[i + 15] === 0x65) return true; // 'vide'
  }
  return false;
}

/** Record half a second of a little canvas in this type: does the file hold a picture? */
async function probe(type: string): Promise<boolean> {
  try {
    const c = document.createElement('canvas'); c.width = 64; c.height = 64; const g = c.getContext('2d')!;
    const s = c.captureStream(30), rec = new MediaRecorder(s, { mimeType: type }), parts: Blob[] = [];
    rec.ondataavailable = (e) => { if (e.data.size) parts.push(e.data); };
    const stopped = new Promise<void>((ok) => { rec.onstop = () => ok(); });
    let n = 0; const tick = () => { g.fillStyle = `hsl(${(n++ * 40) % 360} 60% 50%)`; g.fillRect(0, 0, 64, 64); if (rec.state === 'recording') requestAnimationFrame(tick); };
    rec.start(); tick();
    await new Promise(r => setTimeout(r, 500)); rec.stop(); await stopped;
    for (const t of s.getTracks()) t.stop();
    return hasVideoTrack(new Uint8Array(await new Blob(parts).arrayBuffer()));
  } catch { return false; }
}

/** What to record in: MP4 if this browser really writes a picture in it, else WebM; null: no recording here. */
export async function chooseRecording(): Promise<string | null> {
  const types = recordingTypes();
  for (const t of types.filter(x => x.startsWith('video/mp4'))) if (await probe(t)) return t;
  return types.find(t => t.startsWith('video/webm')) ?? null;
}

/** A replay's video, by name: its title (a saved view's session, the demo's own) and who speaks ("Grumpy"). */
export function videoTitle(meta: { label?: string; persona?: string } | null | undefined): string {
  const who = meta?.persona ? personaLabel(meta.persona) : '';
  return [String(meta?.label || 'agent-pov').trim(), who].filter(Boolean).join(' - ');
}
/** The file a video is saved as: its title kept to letters, digits, spaces, dots and dashes, and the type's extension. */
export function videoFileName(title: string, type: string): string {
  return `${title.replace(/[^\w .-]+/g, '').replace(/\s+/g, ' ').trim().slice(0, 60) || 'agent-pov'}.${type.startsWith('video/mp4') ? 'mp4' : 'webm'}`;
}

/** A WebM recording → MP4 by the server's ffmpeg, or why not (the page then keeps the WebM). */
export async function toMp4(webm: Blob): Promise<{ blob: Blob } | { error: string }> {
  const r = await fetch('/api/convert', { method: 'POST', body: webm, headers: { 'Content-Type': 'video/webm' }, credentials: 'same-origin' }).catch(() => null);
  if (!r) return { error: 'the server could not be reached' };
  if (!r.ok) return { error: ((await r.json().catch(() => null)) as { error?: string } | null)?.error || `the server said ${r.status}` };
  return { blob: await r.blob() };
}

export function exportVideo(view: WatchView, { type, portrait, captions, onProgress }: ExportOptions): ExportRun {
  const W = portrait ? 720 : 1280, H = portrait ? 1280 : 720, FPS = 30;
  let cancelled = false, raf = 0, unhook = () => {};
  let cancelRun = () => { cancelled = true; };
  const done = (async () => {
    const P = view.player, A = view.audio, gl = view.stage.renderer.domElement;
    // the stage at the video's shape, from the start, sound on
    holdStageAspect(W / H);
    await new Promise(r => setTimeout(r, 400)); // the stage resizes and draws at the new shape
    await A.unlock(view.stage.skin.ambience).catch(() => {});
    const out = document.createElement('canvas'); out.width = W; out.height = H;
    const g = out.getContext('2d')!;
    const stream = out.captureStream(FPS);
    const dest = A.ctx!.createMediaStreamDestination();
    A.limiter.connect(dest);
    for (const t of dest.stream.getAudioTracks()) stream.addTrack(t);
    const rec = new MediaRecorder(stream, { mimeType: type, videoBitsPerSecond: 6_000_000 });
    const chunks: Blob[] = [];
    rec.ondataavailable = (e) => { if (e.data.size) chunks.push(e.data); };
    let failure: string | null = null;
    rec.onerror = (e) => { failure = `the browser's recorder failed (${(e as ErrorEvent).error?.message || (e as ErrorEvent).message || 'no reason given'})`; };
    const stopped = new Promise<void>((ok) => { rec.onstop = () => ok(); });
    P.seek(0); P.play(); // on the wall clock (as every replay): the picture keeps time with the sound, even where frames come slowly
    rec.start(1000);
    // how long it records (its length, for a WebM that has none of its own): from start to stop, less any pause
    const recStart = performance.now(); let paused = 0, pausedAt = 0, stopAt = 0;
    // a hidden tab holds the replay (hidden.ts): the recording waits with it, so the video has no frozen stretch
    const vis = () => { try { if (document.hidden && rec.state === 'recording') { rec.pause(); pausedAt = performance.now(); } else if (!document.hidden && rec.state === 'paused') { rec.resume(); paused += performance.now() - pausedAt; } } catch { /* ended */ } };
    document.addEventListener('visibilitychange', vis);
    const line = () => (document.querySelector('#sub:not(.empty) .line')?.textContent || '').trim();
    // each frame the stage draws goes into the video right away, while its pixels are there (gl-options.ts)
    const copy = () => {
      if (cancelled) return;
      g.drawImage(gl, 0, 0, W, H);
      const text = captions ? line() : '';
      if (text) { // a caption band, like the page's
        const size = Math.round(H * (portrait ? 0.026 : 0.036));
        g.font = `italic ${size}px system-ui, sans-serif`; g.textAlign = 'center'; g.textBaseline = 'middle';
        const maxW = W * 0.86, words = text.split(/\s+/), lines: string[] = [];
        let cur = ''; for (const w of words) { const t = cur ? `${cur} ${w}` : w; if (g.measureText(t).width > maxW && cur) { lines.push(cur); cur = w; } else cur = t; }
        if (cur) lines.push(cur);
        const lh = size * 1.3, boxH = lines.length * lh + size * 0.8, y0 = H * (portrait ? 0.86 : 0.88) - boxH;
        const boxW = Math.min(maxW + size, Math.max(...lines.map(l => g.measureText(l).width)) + size * 1.4);
        g.fillStyle = 'rgba(12, 10, 18, .72)'; g.fillRect((W - boxW) / 2, y0, boxW, boxH);
        g.fillStyle = '#f2ead8'; lines.forEach((l, i) => g.fillText(l, W / 2, y0 + size * 0.4 + lh * (i + 0.5)));
      }
    };
    // the room is drawn on every frame while it records (its dialog over the room would have it drawn every other one)
    view.stage.rendered.add(copy); view.stage.record(true);
    unhook = () => { unhook = () => {}; view.stage.rendered.delete(copy); view.stage.record(false); document.removeEventListener('visibilitychange', vis); };
    const draw = () => {
      if (cancelled) return;
      onProgress(P.t, P.duration);
      if (P.t >= P.duration - 0.05) { finish(); return; }
      if (!P.playing) { failure = 'the replay stopped before the end (paused)'; finish(); return; }
      raf = requestAnimationFrame(draw);
    };
    let finishing = false;
    const finish = () => { if (finishing) return; finishing = true; cancelAnimationFrame(raf); setTimeout(() => { if (rec.state !== 'inactive') { stopAt = performance.now(); rec.stop(); } }, 600); };
    cancelRun = () => { cancelled = true; cancelAnimationFrame(raf); if (rec.state !== 'inactive') rec.stop(); };
    raf = requestAnimationFrame(draw);
    await stopped;
    unhook();
    try { A.limiter.disconnect(dest); } catch { /* gone */ }
    holdStageAspect(null);
    P.pause();
    if (cancelled) return null;
    if (failure) throw new Error(`Nothing was saved: ${failure}.`);
    if (!chunks.length) throw new Error('Nothing was saved: the browser recorded nothing.');
    const kind = type.split(';')[0]!;
    if (kind !== 'video/webm') return { blob: new Blob(chunks, { type: kind }), type: kind };
    const bytes = withDuration(new Uint8Array(await new Blob(chunks).arrayBuffer()), (stopAt || performance.now()) - recStart - paused);
    return { blob: new Blob([bytes], { type: kind }), type: kind };
  })().catch((e) => { unhook(); holdStageAspect(null); throw e; });
  return { done, cancel: () => cancelRun() };
}
