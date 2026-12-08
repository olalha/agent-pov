# Contributing

Thanks for taking an interest. agent-pov is a small personal project, so a short
note first saves everyone time:

- **Bugs:** open an issue with what you did, what you expected and what
  happened, plus your agent-pov version, how you run it (from the source or in
  Docker), the agent you follow and your browser.
- **Ideas and larger changes:** open an issue to talk it through before you
  write the code.
- **Small fixes** (typos, docs, an obvious bug): a pull request is fine.

## Making a change

1. Fork the repository and create a branch from `main`.
2. Set up and run agent-pov from the source: [docs/develop.md](docs/develop.md).
3. Make the change, with tests for what it changes in behaviour. If users will
   notice it, add a line under `## Unreleased` in `CHANGELOG.md`. Don't change
   the version: the maintainer decides releases.
4. Run the checks (CI runs the same ones; none of them needs a key or spends
   anything):
   ```sh
   npm run typecheck && npm run typecheck --prefix web && npm test
   ```
   For a change to the page, also walk it in a browser; `cd web && npm run smoke`
   does that headless if you have playwright-core and a Chromium (see docs/develop.md).
5. Open a pull request that says what changed and why. Pull requests are
   squash-merged, so its title becomes the commit message.

## Conventions

- `AGENTS.md` collects the project's conventions (also for coding agents): read
  it before your first change.
- The server has no runtime dependencies: Node built-ins only.
- Tests never call a paid API; they point providers at a local stub.
- Nothing of a session leaves the machine before the viewer agrees for that
  session, and keys never reach the browser, a log or the store.
- What the developer says comes from the narrator (the personalities and the
  prompt), never from if-this-then-say-that rules in code.
- Every bundled sound, voice, font, track or image has a row in `CREDITS.md`,
  with a licence that allows it here.
- Keep docs in step with the code: a changed command, setting or behaviour
  updates its page in `docs/` in the same pull request.

By contributing, you agree that your contributions are licensed under the
[MIT License](LICENSE).
