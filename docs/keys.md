# Keys and what they unlock

Every key is optional.

| Keys | Mode | The developer… |
|---|---|---|
| none | free | says prepared lines (the Repertoire) now and then, picked by what happens on screen; nothing is sent anywhere |
| an LLM key | Repertoire | is directed by a narrator that follows the session and picks, for each moment, the prepared line that fits, recorded in the view's voice for its personality; it times them, may set up a moment in the room (a knock, a sneeze) and answer it, and now and then shows a short written thought about the session (a subtitle the dev doesn't say aloud) |
| an LLM key and ElevenLabs, the speech source past "Repertoire only" | Improv | also says new lines the narrator writes, voiced on the fly: now and then (Mostly repertoire), mostly (Mostly improv) or only those (Improv only) |

The prepared lines are the **Repertoire**: short lines and sounds, each recorded in both voices and
reviewed, and spoken for free. **Improv** is new lines voiced on the fly with your ElevenLabs key.
**Where the dev's words come from** (Settings → Narrator & voice) has four steps: Repertoire only (the
default), Mostly repertoire, Mostly improv, Improv only. At Repertoire only, nothing is sent to ElevenLabs
while you watch; each step after it uses more of the voice. **Speak the lines aloud** (the same group),
off: the dev's lines are subtitles only, the prepared ones too. **Voice model for Improv** (the same group, with
Improv on): which ElevenLabs model voices the new lines, from your account's list (Flash, the fastest, by default).

- **Narrator:** OpenRouter (`openrouter`), Anthropic (`anthropic`), or an OpenAI-compatible endpoint:
  OpenAI (`openai`), Tensorix (`tensorix`), Scaleway Generative APIs (`scaleway`) or a custom base
  URL (`custom`, set with `POV_BASE_URL_CUSTOM` where the server starts). With several keys, Settings
  picks the narrator; otherwise the first in that order.
  Default models: OpenRouter `deepseek/deepseek-v4.1-flash` (chat summaries `z-ai/glm-5.3-flash`),
  Anthropic `claude-haiku-5-5`, OpenAI `gpt-6-luna`. Tensorix, Scaleway and a custom endpoint have no
  default: name the model in Settings → Narrator & voice.
- **Voice:** ElevenLabs (`elevenlabs`).
- **Set them in Settings,** or through the API (with the token header):

  ```sh
  curl -X PUT -H "X-POV-Token: $(cat ~/.config/agent-pov/token)" -H 'Content-Type: application/json' \
       -d '{"value":"sk-or-…"}' http://127.0.0.1:4310/api/keys/openrouter
  curl -X POST -H "X-POV-Token: …" http://127.0.0.1:4310/api/keys/openrouter/test   # the check
  curl -X DELETE -H "X-POV-Token: …" http://127.0.0.1:4310/api/keys/openrouter
  ```

- **Stored** in `<config>/keys.json` (mode 0600, written atomically). Environment variables
  (`OPENROUTER_API_KEY`, `ANTHROPIC_API_KEY`, `OPENAI_API_KEY`, `TENSORIX_API_KEY`, `SCALEWAY_API_KEY`,
  `CUSTOM_LLM_API_KEY`, `ELEVENLABS_API_KEY`) override the file.
- **Never shown again:** Settings gets `{set: true, hint: "…a1b2"}`, never the value. The redactor
  learns every key, so none can leave inside other text.
- **The check** runs when a key is saved and on "Test": one tiny call to that provider (a one-word
  reply, in the ledger as `key-test`); for ElevenLabs it lists one voice, so nothing is spoken and no
  credits are used.
- **Before a session starts** (once you've agreed to send it), the keys it will use get a free check:
  OpenRouter's key info, the provider's model list, ElevenLabs' voice list. No tokens, nothing in the
  ledger, the answer kept 10 minutes (a minute when the check failed). A refused key says so in plain
  words right away; the screen keeps going without the narrator or the voice.
- **The last answer is kept** until the key changes (or the server restarts): a key the provider refused
  (or one with no credit left) shows as refused in Keys, Narrator and Setup, with what to do next. The
  narrator passes it over and uses the next working model key; with none, the dev says the prepared lines.
  Replace the key, or press Test again once it has credit.

## Your own voices

Settings → Narrator & voice → **Your voices** keeps voices from your own ElevenLabs account: search the
account (a preview plays on a click) or add one by its voice id. Each is checked with ElevenLabs and
named from there; remove it any time. Before a **live** session at **Improv only**, where every line
is written and voiced live, Pick the dev lists them beside the other voices: the one you choose speaks
the whole view. The demo and replays keep their own voices. Listing and checking voices generates
no speech.

```sh
curl -H "X-POV-Token: …" 'http://127.0.0.1:4310/api/voices?search=warm'          # yours, and the account's
curl -X POST -H "X-POV-Token: …" -H 'Content-Type: application/json' -d '{"id":"<voice id>"}' http://127.0.0.1:4310/api/voices
curl -X DELETE -H "X-POV-Token: …" 'http://127.0.0.1:4310/api/voices?id=<voice id>'
```
