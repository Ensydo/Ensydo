#!/bin/sh
# Entry point of the e2e test image (dev/e2e.Dockerfile). With E2E_FORWARD=<host>:<port> it first
# forwards localhost:<port> to the app's container, so the browser opens the app on localhost:
# a secure context like HTTPS in production (service workers, clipboard, Web Locks), which
# http://ensydo:8080 isn't, and Chromium's --unsafely-treat-insecure-origin-as-secure didn't
# reliably change that. Several, comma-separated; `<local port>=<host>:<port>` when
# the local port differs (the app with paid sync: `8085=ensydo-billing:8080`, the invite-only one:
# `8086=ensydo-invite:8080`).
set -e
if [ -n "${E2E_FORWARD:-}" ]; then
  node -e '
    const net = require("node:net");
    for (const entry of process.env.E2E_FORWARD.split(",").filter(Boolean)) {
      const [local, target] = entry.includes("=") ? entry.split("=") : [undefined, entry];
      const [host, port] = target.split(":");
      net.createServer((c) => {
        const s = net.connect(Number(port), host);
        c.pipe(s).pipe(c);
        c.on("error", () => s.destroy());
        s.on("error", () => c.destroy());
      }).listen(Number(local ?? port), "127.0.0.1");
    }
  ' &
fi
exec "$@"
