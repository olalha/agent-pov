// Wires the parts into one server: key store, ledger, redactor, discovery, store, providers,
// the follower hub and the HTTP app. main.ts runs it; the end-to-end check builds it in-process.
import { unlinkSync } from 'node:fs';
import type http from 'node:http';
import type { AddressInfo } from 'node:net';
import { join } from 'node:path';
import type { Harness, Redact } from '../types/events.ts';
import type { ConsentInfo } from '../types/api.ts';
import type { Narrator, NarratorChoice, VoiceProvider } from '../types/providers.ts';
import type { KeyId, KeyCheck, Settings, KeyTestResult } from '../types/settings.ts';
import { makeFullRedactor } from '../director/redact.ts';
import { isLoopback, type ServerConfig } from './config.ts';
import { converter } from './convert.ts';
import { openKeyStore, KEY_IDS, hint as keyHintText, type KeyStore } from './keys.ts';
import { openLedger, type Ledger } from './ledger.ts';
import { createDiscovery, type Discovery } from './discovery.ts';
import { openStore, type Store } from './store.ts';
import { makeNarrator } from './providers/narrator.ts';
import { elevenLabs, elevenVoices } from './providers/voice.ts';
import { checkKey, keyAuth } from './providers/keycheck.ts';
import { voiceModels } from './voice-models.ts';
import { Hub, type HubConfig } from './follower.ts';
import { createApp, type AppDeps, type Control } from './app.ts';
import { openToken, type AccessToken } from './token.ts';
import { openSettings, settingsResponse, keyHint, normaliseFolder, VOICE_ID, MAX_CUSTOM_VOICES, type SettingsStore } from './settings.ts';
import { HookStates, hookSnippet, parseHook } from './hooks.ts';
import { createPairing, type Pairing } from './pairing.ts';
import { setupChecklist } from './setup.ts';
import { openConsent, DATA_POLICY, CONSENT_NOTE, type ConsentStore } from './consent.ts';

export interface PovServer {
  server: http.Server;
  hub: Hub;
  ledger: Ledger;
  keys: KeyStore;
  token: AccessToken;
  settings: SettingsStore;
  hooks: HookStates;
  pairing: Pairing;
  consent: ConsentStore;
  store: Store | null;
  discovery: Discovery;
  listen(): Promise<{ host: string; port: number }>;
  close(): Promise<void>;
}

export interface PovServerOptions {
  env?: NodeJS.ProcessEnv;
  log?: (...a: unknown[]) => void;
  /** Extra hub settings (tests shorten the poll and idle timers). */
  hub?: Partial<HubConfig>;
  /** Replaces the token check (tests). */
  authorize?: AppDeps['authorize'];
  /** Back-off before a provider retry (tests: a few ms). */
  backoffMs?: number;
  /** The least time between two tests of one key, from the end of the last (default 2 s; tests: a few ms). */
  keyTestGapMs?: number;
  /** A new access token was made from the page (main prints the new link). */
  onNewToken?: () => void;
}

export function createPovServer(cfg: ServerConfig, { env = process.env, log = () => {}, hub: hubExtra = {}, authorize, backoffMs, keyTestGapMs = 2000, onNewToken }: PovServerOptions = {}): PovServer {
  const keys = openKeyStore({ dir: cfg.configDir, env, log: (m) => log(m) });
  const token = openToken(cfg.configDir, { log: (m) => log(m) });
  const settings = openSettings({ dir: cfg.configDir, overrides: cfg.overrides, log: (m) => log(m) });
  const ledger = openLedger(join(cfg.dataDir, 'ledger.jsonl'), { log: (m) => log(m) });
  // the redactor knows every key value, the secret files and hashes: none of them can leave in other text.
  // A key added in Settings joins at once; a removed one stays known for this run (it may still work).
  // ...and the app's own access token: a session it reads may hold the sign-in link (a printed log, a pasted URL)
  const known = new Set([...keys.values(), token.value]);
  const build = () => makeFullRedactor({ literals: [...known], secretFiles: cfg.secretFiles, hashFile: cfg.secretHashes, relayNames: cfg.relayNames, relayPrefix: cfg.relayPrefix });
  let redactNow = build();
  const redact: Redact = (s) => redactNow(s);
  // a new token: the old value stays redacted (it may still sit in sessions), the new one joins
  const renewToken = token.renew.bind(token);
  token.renew = () => { known.add(token.value); renewToken(); known.add(token.value); redactNow = build(); discovery.invalidate(); };
  const learnKeys = () => { const n = known.size; for (const v of keys.values()) known.add(v); if (known.size !== n) { redactNow = build(); discovery.invalidate(); } };
  const hooks = new HookStates({ file: join(cfg.dataDir, 'hooks.json') }); // the latest state per session survives a restart
  const folders = () => { const s = settings.get(); return { hide: s.hiddenFolders, only: s.allow }; };
  const discovery = createDiscovery({ claudeRoot: cfg.claudeRoot, codexRoot: cfg.codexRoot, opencodeData: cfg.opencodeData, ...folders(), redact, hooks, log, pairedFile: join(cfg.dataDir, 'paired-sessions.json') });
  let store: Store | null = null;
  try { store = openStore(cfg.dataDir, { minViewingMs: env.POV_MIN_VIEWING_S != null && env.POV_MIN_VIEWING_S !== '' ? Number(env.POV_MIN_VIEWING_S) * 1000 : undefined }); } catch (e) { log('session store off:', (e as Error).message); } // live mode still works, nothing is saved
  // each key's last live check (on save, Test, before a follow), kept until the key changes: Setup, Keys and the
  // Narrator show it, and the narrator's choice passes over a key the provider refused
  const checks = new Map<KeyId, KeyCheck>();
  const lastCheck = (id: KeyId): KeyCheck | null => checks.get(id) ?? null;
  const noteCheck = (id: KeyId, r: KeyTestResult): KeyTestResult => {
    // a verdict on the key itself: it answered (ms), or the provider refused it or it has no credit; a blip
    // (no answer, too many requests, "not checked") or "no key, no model" changes nothing
    const refused = !r.ok && (r.status === 401 || r.status === 402 || r.status === 403);
    if (keys.get(KEY_IDS[id]) && ((r.ok && r.ms != null) || refused)) checks.set(id, { ok: r.ok, refused, ...(r.status != null ? { status: r.status } : {}), ...(r.error ? { error: r.error } : {}), at: Date.now() });
    return r;
  };
  const narratorCfg = (pick: Settings['narrator'] = settings.get().narrator) => ({ choice: pick.provider, models: pick.models, baseUrls: cfg.narrator.baseUrls, backoffMs, refused: (c: NarratorChoice) => !!checks.get(c)?.refused });
  const narrator = (pick?: Settings['narrator']) => makeNarrator(narratorCfg(pick), (n) => keys.get(n), ledger);
  const voice = (): VoiceProvider | null => { const k = keys.get('ELEVENLABS_API_KEY'); return k ? elevenLabs({ key: k, baseUrl: cfg.elevenLabsBaseUrl, ledger }) : null; };
  const followSettings = () => { const s = settings.get(); return { boss: s.boss, caps: s.caps, narrator: s.narrator, voice: s.voice, speech: s.speech, customVoices: s.customVoices, improvModel: s.improvModel }; };
  // the models offered for Improv: the account's list (read once per key), else the catalogue's
  const models = voiceModels({ key: () => keys.get('ELEVENLABS_API_KEY'), baseUrl: cfg.elevenLabsBaseUrl });
  // consent: nothing of a session goes to a model or a voice before it is recorded
  const consent = openConsent(cfg.dataDir, { log: (m) => log(m) });
  const choiceOf = (n: Narrator | null): NarratorChoice | null => (n ? (n as Narrator & { choice?: NarratorChoice }).choice ?? null : null);
  const mayCall = (id: string, n: Narrator | null) => !!n && consent.covers(id, choiceOf(n));
  const keyCheck = async (id: KeyId) => noteCheck(id, await keyAuth(id, { getKey: (n) => keys.get(n), ledger, narrator: narratorCfg(), elevenLabsBaseUrl: cfg.elevenLabsBaseUrl }));
  const hub = new Hub({ discovery, store, clipDir: join(cfg.dataDir, 'clips'), narrator, voice, redact, consent: mayCall, caps: cfg.caps, followSettings, keyCheck, voiceModels: models, beatTimeoutMs: cfg.beatTimeoutMs, gapMs: cfg.gapMs, summaryMs: cfg.summaryMs, summaryModel: cfg.summaryModel, tz: cfg.tz, defaultPersona: cfg.persona, log, ...(/^(1|true|on|yes)$/i.test(env.POV_IMPROV_DRYRUN ?? '') ? { improvDryRun: true } : {}),
    // experimental narrator switches, off by default (docs/configuration.md): the editor's own model, the editor's
    // rewrite, the planner (src/server/follower.ts)
    ...(env.POV_EDITOR_MODEL ? { editorModel: env.POV_EDITOR_MODEL } : {}), ...(/^(1|true|on|yes)$/i.test(env.POV_EDITOR_REWRITE ?? '') ? { editorRewrite: true } : {}),
    ...(/^(1|true|on|yes)$/i.test(env.POV_PLANNER ?? '') ? { planner: true } : {}), ...hubExtra });
  // pasting the code into the session's chat is the consent for that session
  const pairing = createPairing({ discovery, log, file: join(cfg.dataDir, 'pairing-codes.json'), onPair: (id) => { const n = narrator(); consent.grant(id, { provider: choiceOf(n), model: n?.model ?? null, via: 'pair' }); hub.consented(id); } });
  /** A session the server knows: listed (or paired), or saved. */
  const knownSession = (id: string) => !!discovery.resolve(id) || !!store?.has(id);
  // one key per session for consent, whatever form a caller names it in (a bare id or the listed one): the
  // follower checks the listed id, so a consent given under another form must land there too
  const canon = (id: string): string => discovery.resolve(id)?.id ?? id;
  /** The token file as a hook on the agents' machine reads it: the host's path when the server runs in a container. */
  const tokenFile = (): string => (cfg.hostConfigDir ? join(cfg.hostConfigDir, 'token') : token.path);
  const consentInfo = (id0: string): ConsentInfo => {
    const id = canon(id0), n = narrator(), c = choiceOf(n), g = consent.get(id);
    return { id, consented: consent.covers(id, c), provider: c, model: n?.model ?? null, policy: c ? DATA_POLICY[c] : null, note: CONSENT_NOTE, given: g ? { at: g.consented_at, provider: g.provider, model: g.model, via: g.via } : null };
  };
  // one key test per key at a time, and not another within keyTestGapMs (2 s) of the last
  const testing = new Map<string, number>();
  /** The voice clips only forgotten lines used: their files go (a clip another line still uses stays). */
  const dropClips = (used: Set<string>): number => {
    if (!store) return 0;
    const still = store.clipsInUse(); let n = 0;
    for (const c of used) {
      if (still.has(c)) continue;
      for (const ext of ['mp3', 'json']) { try { unlinkSync(join(cfg.dataDir, 'clips', `${c}.${ext}`)); if (ext === 'mp3') n++; } catch { /* already gone */ } }
      hub.clips.delete(c);
    }
    return n;
  };
  const control: Control = {
    convert: converter(join(cfg.dataDir, 'work'), { bin: env.POV_FFMPEG || 'ffmpeg' }),
    forget(id) {
      if (!store || !store.has(id)) return { status: 404, error: 'nothing saved for this session' };
      if (store.writing(id) || hub.followers.has(id)) return { status: 409, error: 'it is being watched right now: stop following it first' };
      const clips = dropClips(store.remove(id));
      log(`forgot ${id}: ${clips} clip(s) removed`);
      return { removed: true, clips };
    },
    forgetView(id, view) {
      if (!store || !store.episodes(id).some(e => e.n === view)) return { status: 404, error: 'no such view' };
      if ((store.writing(id) || hub.followers.has(id)) && store.lastEpisode(id)?.n === view) return { status: 409, error: 'this view is being watched right now: stop following it first' };
      const clips = dropClips(store.removeView(id, view) ?? new Set());
      log(`forgot view ${view} of ${id}: ${clips} clip(s) removed`);
      return { removed: true, clips };
    },
    settings: () => { const n = narrator(); return settingsResponse(settings.get(), settings.overridden, keys, narratorCfg(), n ? { provider: n.choice, model: n.model } : null, lastCheck); },
    updateSettings(patch) { settings.update(patch); discovery.setFolders(folders()); return control.settings(); },
    setKey(id, value) { keys.set(KEY_IDS[id], value); learnKeys(); hub.forgetKeyCheck(id); checks.delete(id); return keyHint(keys, id, lastCheck); },
    removeKey(id) { keys.remove(KEY_IDS[id]); hub.forgetKeyCheck(id); checks.delete(id); return keyHint(keys, id, lastCheck); },
    async testKey(id) {
      const last = testing.get(id);
      if (last != null && (last === 0 || Date.now() - last < keyTestGapMs)) return null;
      testing.set(id, 0);
      let r: KeyTestResult | null = null;
      try { return (r = noteCheck(id, await checkKey(id, { getKey: (n) => keys.get(n), ledger, narrator: narratorCfg(), elevenLabsBaseUrl: cfg.elevenLabsBaseUrl }))); }
      // the pause follows a call that reached the provider; "no key" or "pick a model" sent nothing
      finally { if (r && !r.ok && r.status == null) testing.delete(id); else testing.set(id, Date.now()); }
    },
    async voices(search) {
      const custom = settings.get().customVoices, key = keys.get('ELEVENLABS_API_KEY');
      if (!key) return { custom, error: 'Set an ElevenLabs key first (Settings → Narrator & voice).' };
      try { return { custom, account: await elevenVoices({ key, baseUrl: cfg.elevenLabsBaseUrl }).list(search, 40) }; }
      catch (e) { return { custom, error: (e as Error).message }; }
    },
    async addVoice(id) {
      if (!VOICE_ID.test(id)) return { status: 400, error: 'A voice id is letters and digits (ElevenLabs shows it under the voice: "ID").' };
      const key = keys.get('ELEVENLABS_API_KEY');
      if (!key) return { status: 409, error: 'Set an ElevenLabs key first (Settings → Narrator & voice).' };
      const cur = settings.get().customVoices;
      if (cur.length >= MAX_CUSTOM_VOICES && !cur.some(v => v.id === id)) return { status: 409, error: `You have ${MAX_CUSTOM_VOICES} voices: remove one first.` };
      try {
        const v = await elevenVoices({ key, baseUrl: cfg.elevenLabsBaseUrl }).get(id);
        settings.update({ customVoices: [...cur.filter(x => x.id !== id), { id, name: v.name, ...(v.category ? { category: v.category } : {}) }] });
        return { custom: settings.get().customVoices };
      // ElevenLabs' answer, not this server's: a refused key or no answer is a bad gateway (403 here means this page wasn't let in)
      } catch (e) { const r = (e as { reason?: string }).reason; return { status: r === 'not-found' ? 404 : 502, error: (e as Error).message }; }
    },
    removeVoice(id) { settings.update({ customVoices: settings.get().customVoices.filter(v => v.id !== id) }); return { custom: settings.get().customVoices }; },
    // the page never sees a model's credit factor (no cost figures): only its name, hint and whether it performs cues
    async voiceModels() { const r = await models.list(); return { ...r, models: r.models.map(({ id, label, hint, cues }) => ({ id, label, hint, cues })) }; },
    hook(body, harness) { const h = parseHook(body, harness); if ('error' in h) return h.error; hooks.record(h); return null; },
    hookSnippet(cwd, port, inline, harness) {
      const dir = normaliseFolder(cwd);
      return dir ? hookSnippet({ cwd: dir, port, tokenPath: tokenFile(), token: inline ? token.value : undefined, allowed: discovery.visible(dir), harness: (harness || 'claude') as Harness }) : null;
    },
    consent: (id) => (knownSession(id) ? consentInfo(id) : { status: 404, error: 'no such session' }),
    giveConsent(id) {
      if (!knownSession(id)) return { status: 404, error: 'no such session' };
      const n = narrator();
      if (!n) return { status: 409, error: 'no narrator: set a model key first (nothing would be sent)' };
      consent.grant(canon(id), { provider: choiceOf(n), model: n.model, via: 'click' });
      hub.consented(canon(id));
      return consentInfo(id);
    },
    consented: (id) => consent.covers(id, choiceOf(narrator())),
    setup(port) {
      const s = settings.get(), n = narrator();
      return setupChecklist({
        harnesses: discovery.harnesses(), folders: { claude: cfg.claudeRoot, codex: cfg.codexRoot, opencode: cfg.opencodeData },
        token: { path: tokenFile(), hint: keyHintText(token.value) },
        keys: Object.fromEntries((Object.keys(KEY_IDS) as KeyId[]).map(k => [k, keyHint(keys, k, lastCheck)])) as Record<KeyId, ReturnType<typeof keyHint>>,
        narrator: n ? { provider: n.choice, model: n.model } : null, voiceOn: s.voice.on, speech: s.speech,
        hookProjects: hooks.projects(), host: cfg.host, loopback: isLoopback(cfg.host), behindProxy: cfg.behindProxy, inContainer: cfg.inContainer, port, hiddenFolders: s.hiddenFolders,
        sessions: discovery.ids().size,
      });
    },
    pair: () => pairing.issue(),
    pairStatus: (code) => pairing.status(code),
  };
  const server = createApp({ hub, discovery, store, narrator: () => narrator(), log, token, authorize, webDir: cfg.webDir, control, onNewToken: () => { log('a new access token was made: every other browser is signed out'); onNewToken?.(); } });
  return {
    server, hub, ledger, keys, token, settings, hooks, pairing, consent, store, discovery,
    listen: () => new Promise((ok, no) => {
      server.once('error', no);
      server.listen(cfg.port, cfg.host, () => { const a = server.address() as AddressInfo; ok({ host: cfg.host, port: a.port }); });
    }),
    close: () => new Promise<void>((ok) => {
      hub.close();
      server.closeAllConnections();
      hooks.flush();
      server.close(() => { discovery.close(); store?.close(); ok(); });
    }),
  };
}
