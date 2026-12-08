# Hooks and pairing

## Hooks (optional, per project)

Without hooks, a session's state (running, waiting for you, ended) is read from its file: recent
writes, its last rows, and 45 minutes of "waiting for you" after the agent answers. With hooks it is
exact: the agent tells agent-pov when a turn starts, ends, or asks you something.

agent-pov never installs anything or writes a settings file. **Settings → Watching** makes the snippet for
one project and one agent (or `GET /api/hooks/snippet?cwd=/path/to/project&harness=claude|codex|opencode`
with the token header):

| Agent | What to add | Where |
|---|---|---|
| Claude Code | command hooks for SessionStart, UserPromptSubmit, Stop, SessionEnd, Notification | the project's `.claude/settings.local.json` (kept out of git) |
| Codex | command hooks for SessionStart, UserPromptSubmit, Stop, SessionEnd, PermissionRequest | the project's `.codex/hooks.json`, or `~/.codex/hooks.json` for every project; review them once with `/hooks` in Codex |
| OpenCode | a small plugin file that forwards session.status, session.idle, permission.asked, question.asked, session.deleted | the project's `.opencode/plugins/agent-pov.js`, or `~/.config/opencode/plugins/` |

What the states mean:

- **running:** a prompt was sent (OpenCode: busy, or retrying);
- **waiting for you:** the turn ended, or the agent asks for permission or a question;
- **ended:** the session ended (OpenCode: deleted).

The command hooks look like this (the same command for every event; Codex's say `?harness=codex`):

```json
{
  "hooks": {
    "SessionStart": [{ "hooks": [{ "type": "command", "timeout": 5,
      "command": "curl -s -o /dev/null -m 2 -X POST -H 'Content-Type: application/json' -H \"X-POV-Token: $(cat '/home/<user>/.config/agent-pov/token')\" --data-binary @- 'http://127.0.0.1:4310/api/hook?harness=claude' || true" }] }],
    "UserPromptSubmit": [ … ],
    "Stop": [ … ]
  }
}
```

- The command prints nothing (hook output would reach the agent), gives up after 2 seconds and always
  exits 0, so a stopped agent-pov never blocks the agent. The plugin does the same with `fetch`.
- It reads the token from its file each time: nothing secret goes into the project. With Docker the
  snippet names the file on your machine (`POV_HOST_CONFIG_DIR`, which compose.yml sets to
  `./data/config` made absolute). Add `&inline=1` for a snippet with the token in it (when the agent
  can't read that file at all).
- `POST /api/hook` keeps the event, the session id, the folder and (Codex) the session file;
  everything else (your prompt) is dropped.
- The latest state per session is kept in the data folder (`hooks.json`), so a restart keeps it.
- The OpenCode plugin is written for OpenCode's plugin API v2 (1.19).
- Remove the hooks to stop. A missed hook (agent-pov was not running) is harmless: the file's own
  rows win when they show a later turn.

## Pairing

Attach to one session at once, even in a hidden folder:

1. `POST /api/pair` (**Pair with a code** in Watch my agent) gives a code like `pov-7K3F`, valid 10
   minutes, and a one-line message holding it.
2. Paste that line into your agent's chat (Claude Code, Codex or OpenCode).
3. agent-pov looks for the code in your messages (never the agent's words or a tool's output) in
   sessions changed since the code was made, in every session folder. `GET /api/pair/<code>` says
   `waiting`, `paired` (with the session) or `expired`.
4. That one session is listed as paired and can be followed; the pairing is your consent for it.
   Its follow catches up with one cheap summary of the recent history (at most 40,000 characters),
   then follows live.

A code works once. A restart keeps the codes shown and the sessions paired (in the data folder).
