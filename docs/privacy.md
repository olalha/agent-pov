# Privacy, consent and views

## Privacy

- **Local by default.** The server binds 127.0.0.1, and every `/api` route, the session list
  included, needs the access token. It never writes to or drives your agent: it only reads session
  files (not in hidden folders, except a session you pair). It never reads auth files.
- **Nothing leaves before consent.** The list, the states and the titles are made on this machine.
  A session's content goes to a model only after you agree for that session (or pair it).
- **Only redacted text leaves the machine,** and only to the LLM and voice you chose. Redaction
  removes your keys, secret-file values, `key=value` secrets, token patterns, home paths, emails,
  this machine's name and relay prefixes before anything reaches a model, the store or the browser.
- **OpenRouter calls send `provider.data_collection: "deny"`.**
- **Nothing is spent while nobody watches.** The page beats every 20 s; a hidden tab or an
  unanswered "still watching?" pauses the narrator and the voice at once; no beat for 60 s, or the
  last viewer leaving, stops the follow. Caps hold per session and per server run.
- **Every paid call is in a local ledger** (`<data>/ledger.jsonl`) with the follow it belongs to.
- **No telemetry.** Nothing phones home.

## Consent

Before the first narration of a session, the page asks, and the server enforces the answer:

- `GET /api/consent?id=<session>` gives `{consented, provider, model, policy, note, given}`: the
  narrator's provider and model, that provider's data policy, and what is sent (the session's
  content, redacted; redaction isn't perfect, so the provider may still see private things).
- `POST /api/consent {"id": "<session>"}` records the answer in `<data>/consent.json` (0600), per
  session and for that provider: switching to another provider asks again.
- **Without consent a follow makes no model call and no voice call,** not even the catch-up summary.
  The screen still plays the agent's moves. Its `hello` says `consent: false`; once consent is given,
  a `consent` event follows and the narrator starts on the same follow.
- **Pairing is consent** for the paired session.

| Provider | Data policy |
|---|---|
| OpenRouter | `data_collection: deny` (providers that don't keep or train on your data) |
| Tensorix | zero data retention (EU) |
| Scaleway | EU, no training on your data |
| Anthropic, OpenAI | API data isn't used for training by default |
| Custom | unknown: check your provider's terms |

## Views and "Previously on…"

- Each watch of a session is saved as a view (an *episode* in the code and the tables): when it started
  and ended, its length, the personality, voice and model, and what it cost. `GET /api/episodes?id=<session>`
  lists them. A view goes on only for the same page coming back (a dropped connection, a hidden tab);
  opening the session again is a new view. `DELETE /api/sessions?id=<session>&view=<n>` forgets one view.
- `GET /api/replay?id=<session>&view=<n>` replays one view (the newest without `view`), with no calls.
- **Coming back to a session** opens with "Previously on…": what happened since the last view
  ended (the moves agent-pov hasn't saved yet). With a dozen or more of them, one cheap summary call
  (after consent) replaces the counted version, if its lines keep to the length limit (else the counted
  ones stay; nothing is cut). A long history joined for the first time gets the same call.
