# Develop

## From the source

Node 24 runs the server's TypeScript directly; there are no runtime dependencies.

```sh
npm install                      # dev tools only (TypeScript, Node types)
cd web && npm install && cd ..   # the page's build tools (Vite, three.js)
npm run build                    # the page into web/dist, the server into dist/ (what a release ships)
npm start                        # the server from the source, serving web/dist
cd web && npm run dev            # the page with live reload (it talks to the server at /api)
```

## Checks

```sh
npm test          # node:test, every test spends nothing (local stubs only)
npm run typecheck # tsc --noEmit
npm run e2e       # the cost-safety check, with its proof printed
cd web && npm test && npm run typecheck
cd web && npm run smoke       # headless Chromium: the whole way in, the keyboard everywhere, the
                              # viewport covered at every size (needs playwright-core and a Chromium;
                              # ONLY=walk,keys,cover… runs parts; TOKEN=… lists sessions too)
cd web && node tools/render-check.ts  # what the render savings must never change, on real frames: no stale
                              # shadow, no missed laptop update, a real video export, the canvas's size
                              # through switches, no freeze on a room's first load
                              # (parts shadows, laptop, export, blocks, sizes)
```

## The page tools

The tools in `web/tools/` drive the built page or the dev server in headless Chromium. They need
playwright-core and a Chromium, which aren't dependencies of the project:

```sh
cd web
npm install --no-save playwright-core   # or point PLAYWRIGHT_CORE at a playwright-core module elsewhere
npx playwright-core install chromium     # or point CHROMIUM at a Chromium you have
```

Each tool's first lines say what it does and how to run it. The ones a change usually needs:
`smoke.ts` (`npm run smoke`, the whole way in), `scenes.ts` (`npm run scenes`, every scene builds and
fires its events), `render-check.ts` (the render savings change nothing) and `playback-timing.ts` with
`timing-check.ts` (the demo's lines and sounds land on time). The rest make clips and stills for a
review (`clip.ts`, `episode-clip.ts`, `pastime-clip.ts`, `demo-stills.ts`, `export-check.ts`), trace the
dev's looks (`glance-log.ts`, `glance-sim.ts`, `zen-sim.ts`, `leave-trace.ts`) or rebuild data the page
ships (`bake-env.ts`, `scene-sounds.ts`).

## The page in development

The page lives in `web/` (Vite, TypeScript, three.js; the server stays dependency-free).

```sh
cd web
npm install
npm run dev          # 127.0.0.1:4311, proxies /api to the server on 4310
```

`WEB_PORT` and `API_PORT` (in the environment or a git-ignored `web/.env.local`) change the two ports.
The printed link's `?token=…` works on the dev server too (open `http://127.0.0.1:4311/?token=…`): the page
trades it for the cookie (`POST /api/auth`).

- **Words:** one name per thing (`web/src/words.ts`); the Settings groups and their order
  (`web/src/settings-groups.ts`), which the docs and the server's messages name (a test keeps those names true).
- **On a desktop the interface is drawn at 90 %** (CSS zoom on the interface's roots; the room keeps its
  framing). Phones keep 100 %.
- **Improv's voice models:** Settings lists the ElevenLabs account's own text-to-speech models
  (`GET /v1/models` with the viewer's key, read once per key; `GET /api/voice-models` on the server). A
  key that can't list them gets the short list in `src/config/voices.json` (`liveModels`, with
  `liveModelDefault`), which is also where each known model's hint, whether it performs delivery cues
  (`cues`: the text prep keeps them and the narrator is told it may write them) and its credits per
  character for the cap's estimate live. A model from the account that the catalogue doesn't know is
  offered under the API's name and description and performs no cues. A voice that needs one particular
  model names it in its own `model`, and speaks with it whatever is chosen.
- **Pick the dev:** `web/src/home/previews.json` holds each personality's name and blurb, and which
  prepared lines its sample plays (its signature lines first). The voices it offers, and each personality's own,
  come from the server's settings (`web/src/voices.ts`, with one fallback for a page the server hasn't answered).
- **Pastimes:** the texts, posts, typing lines and orders are in `web/src/pastimes/content.json`;
  `node web/tools/pastime-clip.ts <out.mp4>` records the pastimes with their sounds for a review.
- **Debug addresses** (added to the page's address; the app never needs them):
  - `?scene=<id>`: this visit's scene (the ids are in `web/src/scenes/index.ts`).
  - `?quality=auto|low|high`: the render level for this visit, over the one chosen in Settings.
  - `?debug=1`: frame rate, frame time, quality level, render size, draw calls and triangles over the stage;
    with `&debugSlow=<ms>`, that much busy work in every frame (to try the automatic quality drop).
  - `?seed=<n>`: the dev's pastimes in a wait come out the same on every play (the stills and timing tools use it).
  - `?glances=0`: the plain looks instead of the varied ones, for comparing.
  - `?fastShaders` (the dev server only): no shader error checks, so a room compiles as fast as in a release.
- **Page hooks for the tools:** `window.player` (the player: its stage, camera rig, audio and clock),
  `window.view` (the watch view) and `window.home` (the menu). The tools in `web/tools/` drive the page
  through them; nothing in the page depends on them.

## The demo

The demo is a replay shipped with the app: a timeline in the episode protocol (the narration and what the
laptop shows, never the recorded session), played by the same engine as a view in the Library. Nothing in
the page plays it differently; the only differences are its data's own (one telling per personality,
voice-independent: `meta.voice` is `any`, so the viewer's voice is applied when it starts). A rendering change
shows in the demo as it shows in every replay.

`node tools/demo.ts <session file> --name <name>` builds a demo the page can play from a recorded
session (Claude Code, Codex or OpenCode), read and redacted as a live follow would. Its lines come from
the phrase library: from a hand-written script (`--script`, beats naming reviewed lines by id) or, without
one, chosen at the session's moments. It records nothing and calls no voice service; `--dry` only
summarises. With `OPENROUTER_API_KEY` set it calls a model (paid) for the short summaries of chat
messages (`--no-summaries` to skip), and `--narrator <model>` directs the lines with that model too.

A replay plays shorter than it ran: long quiet stretches are squeezed (`--squeeze quiet:to`), working
stretches compressed (`--work-pace`), waits on the boss held to `--boss-wait`, and a slow command shows
"running… N s" for at most `--result-wait` seconds. The squeeze plans each screen as the laptop shows it
(`src/shared/screen-queue.ts`: one change at a time, each held until it has been read), so it never cuts
into a screen that is still landing, a screen that would wait behind the one in front comes when it is
shown (and what follows it moves with it), and a wait on the boss begins once the reply has been sent:
a replay's times are the times things are seen. `tests/demo-timing.test.ts` checks the bundled demos for
that. After a change to how screens are planned, `node tools/demo.ts --retime web/assets/demo/<name>.json`
times a built demo again without changing anything else.

## Narrator tools

For comparing narrator changes: `tools/synthetic-session.ts` writes a made-up 30-minute session; `tools/score-input.ts`
reads a run (a live watch's event log, a saved replay or a demo); `tools/scorecard.ts` measures it against fixed
thresholds (fillers, repeats, sentence patterns, dead air, lines before their cause, with `tools/critic.ts`) and compares
two runs; `tools/judge.ts` has a model read the run as a viewer would (`tools/score-text.ts`) and mark every line.
`tools/phrase-notes.ts` drafts the "use when" notes of the prepared lines (`src/config/phrase-notes.json`) for review.
`tools/judge.ts` and `tools/phrase-notes.ts` call a model with your key and cost money; the other tools named here call
nothing.

## The launcher

There is no npm package yet. `npm run build` also compiles the server to JavaScript in `dist/`, and
`bin/agent-pov.js` runs that: it checks the Node version, starts `dist/server/main.js`, prints the link and
opens it (`--no-open` to skip). `npm link` puts it on your PATH as `agent-pov`. The server runs as
JavaScript there because Node can't run TypeScript from inside `node_modules`, where a package would put it;
`package.json`'s `files` list is what such a package would ship (`tests/release.test.ts` checks the compiled
server finds everything it reads at run time).
