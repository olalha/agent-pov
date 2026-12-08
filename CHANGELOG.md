# Changelog

Notable changes to agent-pov. Versions follow [Semantic Versioning](https://semver.org).

## Unreleased

## 1.0.0

The first public release.

- **Follow a coding agent** (Claude Code, Codex or OpenCode) live while it works, catch up on a session that has
  ended, or replay any view you watched. Every view is saved locally, with stars and clips, in the Library.
- **Seven scenes**, each with its own light, sounds and small events; the room follows your clock or a time of
  day you pick.
- **Two personalities in two voices**, with hundreds of recorded, reviewed lines. Swearing is off by default
  (on, or bleeped, if you like).
- **Three modes:** no keys (prepared lines picked by what happens on screen), a narrator with an LLM key
  (OpenRouter, Anthropic, OpenAI or another OpenAI-compatible provider), and Improv with ElevenLabs (new lines
  voiced on the fly).
- **Private by default:** the server listens on 127.0.0.1 behind an access token, nothing of a session leaves the
  machine before you agree for that session, what leaves is redacted, and every paid call is capped and logged
  in a local ledger.
- **Optional hooks and pairing** for exact "running" and "waiting for you" states.
- **Save as a video** (MP4 or WebM) from any replay, with optional burned-in captions.
- **Runs from the source** on Node 24 with no runtime dependencies on the server, or in Docker.
