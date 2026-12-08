# Security

agent-pov reads your coding agents' session files and can hold API keys, so a security problem in it
matters. Please report one privately through GitHub's **Report a vulnerability** (this repository's
Security tab), not in a public issue. It's a personal project, so an answer may take a few days.

Worth reporting, for example:

- a way to reach the API, a session or the settings without the access token;
- a key reaching the browser, a log, the ledger or the store;
- session content sent to a model or a voice service before consent;
- redaction that misses something it claims to remove (see [docs/privacy.md](docs/privacy.md)).

How it is meant to work: the server listens on 127.0.0.1 only unless told otherwise, every `/api` route
but the health check needs the token ([docs/access.md](docs/access.md)), keys stay on the server in files
only you can read (mode 0600), and nothing of a session leaves the machine before you agree for that
session. Exposing it beyond your machine without your own login in front is not supported.
