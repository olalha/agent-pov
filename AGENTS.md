# agent-pov — notes for agents

## Commands
- `npm test`: every test (`node --test` finds `tests/*.test.ts` and `web/tests/*.test.ts`). `npm run typecheck`: `tsc --noEmit` (src, tests and tools).
- `npm run e2e`: the end-to-end cost-safety check with its ledger proof.
- `npm start`: the server (`node src/server/main.ts`), 127.0.0.1:4310 by default (`--host <address>` for another bind); it prints the link with the access token. See README for options and settings.
- A manual call needs the token: `curl -H "X-POV-Token: $(cat <config>/token)" http://127.0.0.1:4310/api/settings` (`<config>` is `POV_CONFIG_DIR`, default `~/.config/agent-pov`). Point `POV_CONFIG_DIR` and `POV_DATA` at a temp folder for a throwaway run.
- Hook snippet: `GET /api/hooks/snippet?cwd=<project>`. Pairing: `POST /api/pair`, then `GET /api/pair/<code>`. Room events from the scene: `POST /api/room-event {fid, name, t}`.
- Consent: `GET /api/consent?id=…`, `POST /api/consent {id}`. Episodes: `GET /api/episodes?id=…`. First-run checklist: `GET /api/setup`. Sessions: `GET /api/sessions` (the picker), `GET /api/follow?id=…` (SSE), `GET /api/replay?id=…` (`&view=n`: one view; the newest without).
- Words: a *session* is the agent's conversation, a *view* one watch of it, its own replay (`src/server/store.ts`; the code and the tables call a view an *episode*, and the sessions table's `takes` column counts them: old names kept so existing files open). Text the viewer reads about a saved watch says *view*, never *viewing*.
- In the page's code a *skin* (`stage.skin`, `set.skin`) is the scene module (`web/src/scenes/<id>/`); `web/src/home/skins.ts` is the menu's per-scene look (`MenuSkin`, `skinFor`, `skinChrome`); the home menu's `'setup'` state (`showSetup`, `backFromSetup`) is Pick the dev, not Settings → Setup checklist (`setup-section.ts`, `/api/setup`).
- Every page tool finds Chromium through `web/tools/browser.ts`; the page's debug addresses (`?seed`, `?debug`…) are listed in docs/develop.md.
- Guide, don't hard-code: code holds the hard constraints (cost, safety, timing, one voice channel, causality); behaviour comes from the persona, the prompt and the state the narrator sees (e.g. the room-event log, `src/director/room.ts`), never from if-this-then-say-that rules.
- The page: `cd web && npm install && npm run dev` (127.0.0.1:4311; `WEB_PORT`/`API_PORT` or `web/.env.local`). `npm run typecheck` in `web/` checks it; its unit tests (`web/tests/`) run with the root `npm test`.
- The home menu lives in `web/src/home/` (`home.ts` drives the watch view's stage from outside: dozing, the menu shot, Start (the tilt down) and back (the tilt up); `route.ts` the deep links; `server-settings.ts` the server's Settings sections; `setup-section.ts` Settings' Setup checklist; `skins.ts` the menu's per-scene skin tokens and the contrast check every skin must pass; `scene-pick.ts` the scene for a visit (one, a few, shuffle); `scene-pop.ts` the Scenes list while watching; `web/src/scene-switch.ts` the blink, shared by the menu and the watch view; `web/src/consent.ts` the consent pop-up; the pure parts are tested in `web/tests/home.test.ts` and `web/tests/menu.test.ts`). `npm run smoke` in `web/` walks wake → Start here → Settings (the status) → menu → picker → consent → Pick the dev → Settings → Scenes (a blink) → the demo → back to the menu.
- The smoke walk takes `BASE` (the page; default the dev server on 127.0.0.1:4311), `PLAYWRIGHT_CORE` (a playwright-core module, if it isn't installed in `web/`) and a Chromium (`CHROMIUM`, else Playwright's own); `ONLY=` runs some of its parts (`web/tools/smoke.ts`).
- `cd web && node tools/render-check.ts [shadows|laptop|export|blocks|sizes]`: proves on real frames that the render savings change nothing: each frame drawn with shadow maps kept against them forced (gags, the clock, a panel open), the laptop's recorded canvas against a direct paint (the demo, Zen's pastimes, the lock screen), a real video export checked with ffprobe, a room's first load without the page waiting on an unfinished program (blocks), the canvas's size through scene switches, resizes and full screen.
- `cd web && npm run scenes [ids…]`: each scene builds headless with no console errors, fires its events and idle gags, switches to day, times a cold build and its longest main-thread block, and saves two desktop screenshots to `web/review/` (`web/tools/scenes.ts`).

## Layout
- `src/types/`: the shared contracts (Event, Reader, Chunk, Beat, Line, Cue, Timeline, Persona, the live protocol, providers). Change a contract here first.
- `src/readers/`: Claude Code, Codex and OpenCode session readers → `{ events, startedAt }`.
- `src/director/`: chunker, redaction, prompt + personas, director, lint, compile (timeline), summaries, attach recap.
- `src/shared/`: pure code the server and the page share (screen model, durations, the voice channel). No DOM, no I/O.
- `src/server/`: discovery (every local session except hidden folders), store (node:sqlite; sessions and their views), consent, keys, settings, the access token, hooks, pairing, the setup checklist, the ledger, providers (and the key test), the shared follower, the HTTP app. `app.ts` only speaks HTTP; `server.ts` wires the parts and builds the `Control` the routes call.
- `tests/`: node:test files; `tests/fixtures/` holds short recordings of made-up tasks (the owner `dev`, projects under `~/projects/<name>`), scrubbed of machine names, user names, home paths and ids.
- `web/`: the page. `src/stage.ts` (renderer, laptop, camera, scene sets), `pixel.ts` (the pixel pipeline), `camera.ts` (the head) + `attention.ts` (where it looks), `laptop.ts` (the desktop canvas; plans from `src/shared/screen.ts`), `player.ts` (timelines), `audio.ts` + `voice.ts` (one voice channel), `live.ts` (SSE follow, beats, still watching), `watch.ts` (the watch view), `scenes/` (the scene contract in `types.ts`; one folder per scene, TypeScript or JavaScript behind an `index.d.ts`).
- `web/assets/`: bundled media (sounds, voices, music, fonts, the demo, thumbnails), served from content-hashed URLs; `CREDITS.md` covers every file (a row, or a row with a pattern).

## Conventions
- TypeScript run directly by Node 24: erasable syntax only (no enums, namespaces or parameter properties), `import type` for types, imports with `.ts` extensions.
- No runtime dependencies: Node built-ins only. Dev dependencies stay TypeScript and Node types.
- Tests never call a paid API: providers take a base URL, and tests point it at `tests/stub.ts`. Keys in tests are fake and passed in through an `env` object, never read from the real environment.
- Test servers listen on 127.0.0.1, port 0 (or 4310–4319). Nothing binds 0.0.0.0. `startServer()` in `tests/helpers.ts` gives a server in temp folders and an `api()` that sends the token.
- Never install hooks or write a harness's settings file, not even in a test: the hook snippet is generated and checked as text (`sh -n` for its syntax).
- Every paid call goes through a provider, which writes the ledger and checks `allowed()` before each attempt. Never add a call path that skips them.
- Consent is a hard constraint: nothing of a session goes to a model or a voice before `src/server/consent.ts` covers it. The follower's `allowed()` includes it (the Hub's `consent` check defaults to no); any new route that calls a model for a session must check consent first. Listing and titles never call a model.
- Keys never reach the browser, a log, the ledger or the store. Redact anything that leaves the process.
- The page's TypeScript follows the same rules (erasable syntax, `.ts` imports) so its pure modules run under node:test; three.js and the DOM stay out of those (`attention.ts`, `voice.ts`, `chat-timing.ts`, `settings.ts`).
- The page enforces hard constraints only (timing, the one voice channel, cause before effect); what the dev says comes from the narrator, never from client-side string rules.
- Audio is imported through `web/src/assets.ts` (Vite hashes it): never reference a bundled file by a fixed public path.
- Swearing (on, bleeped, or off by default) is the viewer's, in Settings, Pick the dev and the face button's pop-up: `web/src/swearing.ts`. A swear word is marked `*like this*` in a caption; a bleep goes exactly where a clip says its swear words are (a recorded take's `bleep` spans in `src/config/phrases.json`, measured by aligning the take with its words; a live clip's from the voice service's timing), never by guessing from the text. A swear that can't be placed plays its clean twin, or isn't said.
- The prompt text (`src/director/prompt-text.ts`) and the personas are tuned: change them together with a narrator comparison (`tools/scorecard.ts`; docs/develop.md, Narrator tools).
- The repository is public: no machine names, user names, home paths, hostnames or private tool names in code, tests, fixtures, docs or commit messages. Write such rules generically (`/home/<user>`).
- Before you commit (`tests/hygiene.test.ts` fails the build on the obvious ones; the names of one particular machine or setup go in a git-ignored `local/hygiene-deny.txt`, which it reads too, never in the test itself):
  - Comments explain the code, never who asked for it, when, or in which feedback round.
  - Nothing assumes one setup: no prices or rates from one account (figures come only from the install's own ledger), no voices, relays, hosts or paths of one machine. Defaults must work on a stranger's machine.
  - Voices and personalities are configuration (`src/config/voices.json`, the personas' front matter); code never names a voice: the page asks `web/src/voices.ts` (the server's settings, with one `FALLBACK` for a page without an answer: the only place page code names one).
  - Fixtures are short recordings of made-up tasks, scrubbed of machine names, user names, home paths and ids; other test data is made up.
  - Commit messages say what changed and why, plainly.
  - Audio made while someone uses the app stays in their data folder; only bundled audio (`web/assets/audio/`) is tracked.
