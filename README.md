<h1 align="center">agent-pov</h1>

<p align="center"><b>Watch your coding agent work, from the chair.</b></p>

<!-- PLACEHOLDER: replace both YOUTUBE_LINK below (the button and the picture) with the trailer's YouTube address once it is uploaded -->
<p align="center">
  <a href="YOUTUBE_LINK"><img alt="▶ Watch the trailer (1 min)" src="https://img.shields.io/badge/Watch_the_trailer-1_min-c4302b?style=for-the-badge&logo=youtube&logoColor=white"></a>
</p>

<p align="center">
  <a href="YOUTUBE_LINK"><img src="docs/images/hero.webp" alt="Watch the trailer. The title screen over the rented room at night: the menu (Watch the demo, Watch my agent, Continue, Library, Scenes) beside the desk, where the laptop sits locked under the lamp"></a>
</p>

<p align="center">
  Or download the trailer (720p or 1080p) from the <a href="https://github.com/olalha/agent-pov/releases/tag/v1.0.0">1.0.0 release</a>.
</p>

<p align="center">
  Claude Code · Codex · OpenCode &nbsp;·&nbsp; seven scenes &nbsp;·&nbsp; two personalities, two voices &nbsp;·&nbsp; runs on your machine
</p>

<p align="center">
  <a href="https://github.com/olalha/agent-pov/actions/workflows/ci.yml"><img alt="CI" src="https://github.com/olalha/agent-pov/actions/workflows/ci.yml/badge.svg"></a>
  <a href="https://github.com/olalha/agent-pov/releases"><img alt="Latest release" src="https://img.shields.io/github/v/release/olalha/agent-pov"></a>
  <a href="LICENSE"><img alt="MIT license" src="https://img.shields.io/badge/license-MIT-blue"></a>
</p>

agent-pov turns a coding agent's session into a small film. A developer sits at a laptop in a room; the laptop
shows what your agent is doing (files, edits, the terminal, tests going red and green, the boss's messages), the
developer reacts out loud, and the camera is their eyes. Follow a session live while the agent works, or replay
it later.

<p>
  <img src="docs/images/laptop.webp" width="49%" alt="Close on the laptop: the boss says thank you; the subtitle reads: Huh. A thank-you. Somebody write that down.">
  <img src="docs/images/menu.webp" width="49%" alt="The title screen in the space station: the menu (Watch the demo, Watch my agent, Library, Scenes) beside the desk, with the laptop locked under a porthole">
</p>

A personal project. It runs on the machine where your agents run; developed on Linux, with the page
tested in Chromium and Safari (WebKit), on desktops and phones.

> [!NOTE]
> **About the history of this repository:** agent-pov started as a private project on my own machine, and its
> early commits were tangled up with that setup. Rather than publish those details, this repository starts from
> a clean snapshot.

## What it does

- **Live or later.** Join a session that is running now, catch up on one that has ended, or replay any view you
  watched. Every watch is saved locally, with stars and clips, in the Library.
- **Seven scenes.** A rented room at night, an empty office, a server closet, a space station, an open-plan
  office, a high-rise and a co-working space, each with its own light, sounds and small events. The room follows
  your clock, or any time of day you pick.
- **Two personalities, two voices.** Happy or Grumpy, in either voice; switch mid-watch. Swearing is off by
  default (on, or bleeped, if you like).
- **A narrator, if you want one.** With an LLM key, a narrator follows the session and chooses, for each moment,
  one of hundreds of recorded lines, or (with ElevenLabs) writes and voices new ones.
- **Yours.** Nothing leaves your machine until you agree, per session; what does leave is redacted. No telemetry.

| | | | |
|:-:|:-:|:-:|:-:|
| <img src="web/assets/thumbs/nightshift.jpg" alt="Rented room"><br>Rented room | <img src="web/assets/thumbs/afterhours.jpg" alt="Empty office"><br>Empty office | <img src="web/assets/thumbs/closet.jpg" alt="Server closet"><br>Server closet | <img src="web/assets/thumbs/orbital.jpg" alt="Space station"><br>Space station |
| <img src="web/assets/thumbs/openplan.jpg" alt="Open-plan office"><br>Open-plan office | <img src="web/assets/thumbs/skyscraper.jpg" alt="High-rise office"><br>High-rise office | <img src="web/assets/thumbs/coworking.jpg" alt="Co-working space"><br>Co-working space | |

## Start

You need **Node 24 or newer** (or **Docker** with Compose 2.24+), a browser with WebGL, and a coding agent on the
same machine. Keys are optional, and the demo needs nothing at all. Plan for about 400 MB of disk once built: the
bundled sound is 125 MB (and git keeps a second copy), most of the rest is the page's build tools.

**From the source:**

```sh
git clone https://github.com/olalha/agent-pov.git
cd agent-pov
npm install && npm --prefix web install
npm run build
npm start
```

It starts on `127.0.0.1:4310` and prints a link with your access token: open it in your browser. If the browser is
on another machine, use an SSH tunnel ([docs/access.md](docs/access.md)).

**With Docker** (in the cloned folder):

```sh
mkdir -p data/config data/data ~/.claude/projects ~/.codex/sessions
POV_UID=$(id -u) POV_GID=$(id -g) docker compose up --build -d
docker compose logs pov | grep token     # open that link
```

It runs as you, so it can read your session folders; it mounts only those, read-only, and keeps its token, keys
and saved sessions in `./data` (see `compose.yml`). The container reads Claude Code and Codex; run it from the
source to follow OpenCode.

**Then:** *Watch the demo* plays a recorded session; *Watch my agent* lists yours, newest first. **Pick the dev**
comes before every watch (personality, voice, swearing). **Settings → Setup checklist** shows what was found and
what each key unlocks.

**Update:** `git pull`, then the install and build steps again (with Docker, `docker compose up --build -d`).
**Remove:** delete the cloned folder and agent-pov's own two, `~/.config/agent-pov` and `~/.local/share/agent-pov`
(with Docker, run `docker compose down --rmi local` first; its folders are in `./data`), and any hooks you added
([docs/hooks.md](docs/hooks.md)). Your agents' sessions are never touched.

## Modes

| Keys | Mode | The developer… |
|---|---|---|
| none | free | says prepared lines now and then, picked by what happens on screen; nothing is sent anywhere |
| an LLM key (OpenRouter, Anthropic, OpenAI…) | Repertoire | has a narrator that follows the session and picks the prepared line for each moment |
| that, plus ElevenLabs, with Improv chosen in Settings | Improv | also says new lines the narrator writes, voiced on the fly |

The prepared lines (the Repertoire) are recorded, reviewed and free to play. A narrator and a voice cost what
your provider charges, within limits: by default $0.25 and 1,000 voice credits per session (Settings → Advanced),
and $3 and 3,000 credits per server run ([docs/configuration.md](docs/configuration.md)). Every paid call is in a
local ledger. More in [docs/keys.md](docs/keys.md).

## How it works

```mermaid
flowchart LR
  subgraph mine["Your machine"]
    files["Session files<br/>Claude Code · Codex · OpenCode"]
    hooks["Hooks or a pairing code<br/>(optional)"]
    server["agent-pov server<br/>Node, no dependencies"]
    store[("Saved views<br/>SQLite")]
    page["The page<br/>room · laptop · camera · voice"]
  end
  narrator["Narrator<br/>the LLM you choose"]
  eleven["ElevenLabs<br/>Improv only"]
  files -- "read, never written" --> server
  hooks -. "running / waiting" .-> server
  server -- "redacted, after consent" --> narrator
  narrator -- "beats" --> server
  server -. "new lines" .-> eleven
  server -- "timeline (SSE)" --> page
  server --> store
```

1. **Read.** The server tails the agent's session file and turns it into events: a prompt, a file read, an edit,
   a command and its result, a message to another agent. Optional hooks make "running" and "waiting for you" exact.
2. **Narrate.** Events are grouped into short chunks, redacted (keys, home paths, emails, this machine's name) and sent,
   once you have agreed for that session, to the narrator with the personality, what the room just did and what
   was said lately. It answers with beats: say this recorded line, think this, let the phone buzz.
3. **Compile.** Beats and events become a timeline: what the laptop shows and when, each line, each sound, where
   the camera looks. Timing rules keep cause before effect: a reaction comes after the test result it is about,
   and one voice speaks at a time.
4. **Play.** The page (three.js) builds the room, draws the laptop's desktop as its own canvas, moves the camera
   like a person's eyes, and plays the voice, the room and the music. A saved view replays the same timeline,
   with no model calls.

```mermaid
sequenceDiagram
  participant A as Your agent
  participant S as agent-pov
  participant N as Narrator
  participant P as The page
  A->>S: runs the tests (6 failed)
  S->>N: the chunk, the room, the last lines
  N-->>S: say "Oh, not again…"
  S->>P: laptop: 6 failed · then the line
  P->>P: the result lands, the camera reacts, the voice plays
```

The narrator decides what the developer says; the code only enforces the hard limits: cost, timing, causality and
one voice channel.

## Privacy

- **Local by default.** The server listens on 127.0.0.1, and every `/api` route but the health check needs the
  access token. It only reads session files: it never writes to them or drives the agent.
- **Consent first.** Listing sessions calls no model; titles are made on your machine. A session's content goes to
  a narrator only after you agree for that session and that provider.
- **Redacted.** What leaves is redacted; redaction isn't perfect, and the consent pop-up says so.
- **Nothing runs unwatched.** A hidden tab pauses the narrator; no heartbeat for a minute stops the follow.
- **No telemetry.** To reach it from another device, put your own login in front: [docs/access.md](docs/access.md).

More in [docs/privacy.md](docs/privacy.md).

## Options

| Option | Default | |
|---|---|---|
| `--no-open` | | don't open the browser (the launcher, `bin/agent-pov.js`, opens it) |
| `PORT` | `4310` | where it listens |
| `POV_CONFIG_DIR` | `~/.config/agent-pov` | keys, settings and the access token (all 0600) |
| `POV_DATA` | `~/.local/share/agent-pov` | saved sessions and their views |
| `CLAUDE_PROJECTS`, `CODEX_SESSIONS`, `OPENCODE_DATA` | their usual folders | where sessions are read (`off` to skip one) |

`npm start -- --help` lists every flag; [docs/configuration.md](docs/configuration.md) every option.

## Inside

```
src/readers    session files → events (Claude Code, Codex, OpenCode)
src/director   chunks, redaction, the prompt and personalities, the timeline compiler
src/server     HTTP and SSE, discovery, consent, keys, the follower, the store, providers and the ledger
src/shared     what the server and the page share: screens, timing, the voice channel
web/src        the page: stage and scenes, laptop, camera, player, audio, menu and Settings
web/assets     bundled sounds, voices, music, fonts and the demo
```

TypeScript run directly by Node 24, no runtime dependencies on the server; three.js and Vite for the page. Tests
use `node:test` and never call a paid API.

- [The page](docs/page.md): a tour of the menu, watching, the Library and Settings.
- [Hooks and pairing](docs/hooks.md): exact "running / waiting for you" states, and following a session by
  pasting a short code into it.
- [Develop](docs/develop.md): live reload, tests, the build, the demo.
- [Security](SECURITY.md): how to report a problem.
- [Changelog](CHANGELOG.md): what changed in each version.

Issues and pull requests are welcome ([how to contribute](CONTRIBUTING.md)); it's a personal project, so replies
may take a while.

## Licence

The code, and everything made for the project that CREDITS doesn't say otherwise about (its own sounds, images
and texts), is MIT ([LICENSE](LICENSE)). [CREDITS.md](CREDITS.md) lists every sound, voice, font, track and image
with its source and licence. The voices and many sound effects were generated with
[ElevenLabs](https://elevenlabs.io) and are used under ElevenLabs' terms: they are not covered by the MIT licence
([details](CREDITS.md#elevenlabs)).
