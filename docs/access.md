# Access and hosting

## The access token

The server makes a random token on first start and keeps it in `<config>/token` (mode 0600).

- **The printed link** (`/?token=…`) sets an HttpOnly, SameSite=Strict cookie, then redirects to
  drop the token from the address. Open that link once per browser. A link with a wrong token (an old
  one, after a new token) sets no cookie: the page opens with a note to use the newest link.
- **Every `/api` route needs it,** except `/api/health`. Static files and the demo don't.
- **Hooks and scripts** send it in a header: `X-POV-Token: $(cat ~/.config/agent-pov/token)`.
- **A page served elsewhere** (a dev server that proxies `/api`) can trade the token for the cookie
  with `POST /api/auth` and the header.
- The cookie counts only on the page's own requests: a page on another local port can't use it.
- **Behind a proxy or tunnel** the same token applies; over HTTPS the cookie is also Secure.
- **A new token** signs every other browser out: Settings → Access → New token (this browser stays
  signed in; the server prints the new link), or start the server with `--new-token`
  (`npm start -- --new-token`). Hooks that read the token file keep working; a hook with the token
  pasted in needs the new one.

## Hosting it elsewhere

agent-pov is built to run on the machine where your agents run, bound to 127.0.0.1. To watch from
another device, use an SSH tunnel (`ssh -L 4310:localhost:4310 <host>`) or put it behind your own
authentication: a reverse proxy with a login, a VPN or an access gateway. Never expose it bare. The
token alone is not enough on the open internet: anyone who gets it can read your session list, watch
your sessions and spend your keys. `--host <address>` binds beyond this machine only when you ask, and
prints a warning; `GET /api/setup` warns too.
