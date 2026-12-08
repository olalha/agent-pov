# Configuration

Everything you may want to change beyond the app's own Settings screen, and what agent-pov keeps on disk.

## Options (environment)

| Option | Default | What it does |
|---|---|---|
| `PORT`, `HOST` | `4310`, `127.0.0.1` | where it listens; another address also needs `--host <address>` on the command line, and prints a warning |
| `POV_CONFIG_DIR` | `~/.config/agent-pov` | holds `keys.json`, `settings.json` and `token` (all 0600) |
| `POV_HOST_CONFIG_DIR` | none | in a container: where `POV_CONFIG_DIR` is on your machine (an absolute path; compose.yml sets it), so the hooks snippet and Setup name the token file a hook can read |
| `POV_DATA` | `~/.local/share/agent-pov` | the session store and the ledger |
| `POV_WEB` | `web/dist`, once built | the built web client, served at `/` (`off`: none) |
| `CLAUDE_PROJECTS`, `CODEX_SESSIONS`, `OPENCODE_DATA` | the harnesses' usual folders | where sessions are read (`off` to skip one) |
| `POV_BASE_URL_<PROVIDER>` | the providers' own | a provider's endpoint: a narrator's (a custom OpenAI-compatible one needs `POV_BASE_URL_CUSTOM`) or the voice's (`POV_BASE_URL_ELEVENLABS`) |
| `POV_CAP_USD_TOTAL`, `POV_CAP_CREDITS_TOTAL` | `3`, `3000` | narrator spend and voice credits per server run |
| `POV_PERSONA` | `grumpy` | the personality when the page asks for none: `grumpy` (Grumpy) or `happy` (Happy) |
| `POV_VOICES` | `src/config/voices.json` | the voice catalogue: each voice's id and settings, the standard voice that stands in where a plan can't use library voices, and the models offered for Improv when the account's list can't be read (with the default) |
| `POV_RELAY_NAMES` | none | names of tools that relay messages into your sessions; they never show by name |
| `POV_RELAY_PREFIX` | none | the prefix such a tool types in front of a message (a regular expression), removed before the narrator reads it |
| `POV_BEHIND_PROXY` | off | a proxy with its own login is in front (a container's wide bind is then expected; Setup says so calmly); `--behind-proxy` on the command line does the same |
| `POV_IN_CONTAINER` | off (the Dockerfile sets it) | it runs in the container image: listening on the container's own interfaces is expected, as compose.yml publishes the port on 127.0.0.1 only |
| `POV_SECRET_FILES`, `POV_SECRET_HASHES` | none | env-style files whose values are redacted; a file of secret hashes |
| `POV_SUMMARY_MODEL` | `z-ai/glm-5.3-flash` | on OpenRouter, the model that shortens chat messages for the laptop and writes the catch-up when you join a session; other providers use the narrator's own model |
| `POV_TZ` | this machine's time zone | the time zone of the viewer's time of day, which the narrator reads as mood (a line never names the time) |
| `POV_MIN_VIEWING_S` | `15` | a view shorter than this (a click in and straight back) is not saved |
| `POV_PHRASES` | `src/config/phrases.json` | the prepared lines (the Repertoire): their words, categories and recordings |
| `POV_MEDIA` | `web/assets/audio`, beside the built page | where the bundled sounds and recordings are served from (`/media/…`) |
| `POV_FFMPEG` | `ffmpeg` | the ffmpeg that turns a saved video into MP4; without one, the video stays WebM |
| `POV_OPEN` | off | `1`: open the printed link in this machine's browser at start (only on this machine's own address, where there is a desktop); `bin/agent-pov.js` sets it unless you pass `--no-open` |
| `OPENROUTER_API_KEY`, `ANTHROPIC_API_KEY`, `OPENAI_API_KEY`, `TENSORIX_API_KEY`, `SCALEWAY_API_KEY`, `CUSTOM_LLM_API_KEY`, `ELEVENLABS_API_KEY` | none | the keys; set here, they override the key file ([keys.md](keys.md)) |

## Settings

Settings live in `<config>/settings.json`, written by the Settings screen (`GET`/`PUT /api/settings`):
the narrator and its model per provider, voice on or off, where the dev's words come from, the voice
model for Improv, your own voices, how the narrator refers to the boss (he, she, they, or "the boss",
the default), "still watching?" after 5, 10 (default), 15 or 30 minutes or never, the spending limits
per session (narrator $0.25 and 1,000 voice credits by default; Settings → Advanced), the hidden
folders, blinking, volumes, and the defaults for swearing and for burps and farts. The file also keeps
a voice per personality (`voice.byPersona`), which the API accepts but Settings doesn't show: the voice
is chosen per watch, in Pick the dev. A follow reads them when it starts.

These environment variables override their setting (for Docker), and Settings shows them as locked:

| Variable | Setting | Values |
|---|---|---|
| `POV_HIDE` | `hiddenFolders` | comma-separated folders |
| `POV_BOSS` | `boss` | `he`, `she`, `they` or `the boss` |
| `POV_NARRATOR` | `narrator.provider` | `openrouter`, `anthropic`, `openai`, `tensorix`, `scaleway` or `custom` |
| `POV_MODEL_<PROVIDER>` | `narrator.models.<provider>` | a model name |
| `POV_CAP_USD`, `POV_CAP_CREDITS` | `caps.narratorUsd`, `caps.voiceCredits` | the limits per session |
| `POV_SPEECH` | `speech` | where the dev's words come from: `repertoire` (the default), `mostly-repertoire`, `mostly-improv` or `improv`; the last three need a model key and an ElevenLabs key, as new lines are written by the narrator and voiced live |
| `POV_IMPROV_MODEL` | `improvModel` | the ElevenLabs model for Improv, empty for the default; one the account doesn't offer speaks as the default |

Two more set only this server's default, and a viewer's own choice in the page wins: `POV_SWEARING`
(setting `swearing`: `off`, the default, `bleep` or `on`) and `POV_GROSS` (setting `gross`, burps and
farts in the room: `1` or `0`, off by default).

## What it keeps

agent-pov writes only to its two folders (and, for a video, the browser's download):

- **`<config>`** (`POV_CONFIG_DIR`): `token`, `keys.json` and `settings.json`, each 0600.
- **`<data>`** (`POV_DATA`): `sessions.db` (the saved views, stars and clips), `clips/` (the voice clips
  Improv made, so replays keep their voice), `ledger.jsonl` (every paid call), `consent.json`,
  `hooks.json` (the latest hook state per session), `pairing-codes.json` and `paired-sessions.json`, and
  `work/` (a video while it is turned into MP4).

The page keeps your choices (the last pick, the scene, volumes) in the browser. Deleting both folders
resets agent-pov; your agents' session files are never written to.

## With Docker

`compose.yml` reads these from your shell or a `.env` file beside it:

| Variable | Default | What it does |
|---|---|---|
| `POV_UID`, `POV_GID` | `1000` | the user the container runs as (yours, so it can read your session folders) |
| `CLAUDE_PROJECTS_DIR` | `~/.claude/projects` | Claude Code's sessions, mounted read-only |
| `CODEX_SESSIONS_DIR` | `~/.codex/sessions` | Codex's sessions, mounted read-only |
| `POV_CONFIG_PATH` | `./data/config` | keys, settings and the token on your machine |
| `POV_DATA_PATH` | `./data/data` | saved sessions and the ledger on your machine |
| the keys | none | `OPENROUTER_API_KEY`, `ANTHROPIC_API_KEY`, `ELEVENLABS_API_KEY`… (or add them in Settings) |

OpenCode keeps its sessions in a SQLite database, which the container doesn't read: run agent-pov on the
host (`npm start`) to follow OpenCode.

## Experimental and testing

Off by default, for trying out the narrator and for tests. The first two cost extra model calls. (When the
narrator writes its own lines, a short second call, the editor, hears each one before it plays and holds back the
flat and the annoying ones.)

- `POV_PLANNER=1`: every few minutes, or when the boss writes, one extra call plans one or two running jokes that the narrator may build on (Improv).
- `POV_EDITOR_REWRITE=1`: a written line the editor hears as flat gets one rewrite.
- `POV_EDITOR_MODEL=<model>`: the model the editor judges written lines with, instead of the narrator's own.
- `POV_IMPROV_DRYRUN=1`: Improv without an ElevenLabs key; written lines show as captions, prepared exactly as the voice would get them, and nothing is voiced.
- `POV_BEAT_TIMEOUT_MS` (`60000`): a viewer that sends no heartbeat for this long has left.
- `POV_GAP_MS` (`1200`): a quiet gap this long closes a chunk of events for the narrator.
- `POV_SUMMARY_MS` (`1500`): how long the laptop waits for a chat message's summary before it shows the first sentence instead.
