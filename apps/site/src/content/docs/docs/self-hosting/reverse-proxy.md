---
title: Reverse proxy
description: What Ensydo needs from the proxy in front of it.
---

The app speaks plain HTTP on port 8080. Put your usual reverse proxy with HTTPS in front of it.
HTTPS is strongly recommended. On plain `http://` (a LAN address, say) the app still starts and
works, but browsers switch off what needs a secure context: installing the app and its offline
cache (the service worker), push notifications and passkeys. `localhost` counts as secure.

`compose.example.yaml` publishes port 8080 on `127.0.0.1` only, so a proxy on the same machine
reaches it and nobody else does (Docker’s published ports pass host firewalls like ufw, and the
first account to sign up becomes the admin). A proxy in a container on the same Docker network
uses `app:8080` instead. A proxy on another machine: publish it on this machine’s private address
(`'10.0.0.5:8080:8080'`), never on all interfaces.

What the proxy has to do:

- **Serve the whole domain.** Sub-paths (`example.com/ensydo`) aren’t supported.
- **Not buffer `/api/sync/events`.** It’s a Server-Sent Events stream that tells apps about changes
  at once. Buffered, changes from other devices show up late. (nginx: `proxy_buffering off` for
  that path.)
- **Allow uploads** of `ENSYDO_MAX_FILE_MB` (25 MB by default) plus a little.
- **Send `X-Forwarded-For`.** The server believes it only from private addresses by default; if
  your proxy connects from elsewhere, set `ENSYDO_TRUSTED_PROXIES`. `ENSYDO_PROXY_ONLY=true`
  additionally refuses everyone else.

With Caddy, the defaults already do all of that:

```txt title="Caddyfile"
ensydo.example.com {
	reverse_proxy localhost:8080
}
```
