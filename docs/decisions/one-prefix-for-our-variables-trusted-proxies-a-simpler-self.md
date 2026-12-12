# One prefix for our variables, trusted proxies, a simpler self-hosted stack

> **Superseded in part** by [Self-hosters dump the database themselves](2026-12-12-self-hosters-dump-the-database-themselves.md): the backup image; the stack is the app and db.

- **The app's own environment variables start with `ENSYDO_`** (`ENSYDO_APP_URL`,
  `ENSYDO_SMTP_*`, `ENSYDO_FILES_*`, ...); the usual ones keep their names (`DATABASE_URL`, `PORT`,
  `HOST`, `TZ`, `NODE_ENV`, `OTEL_*`, `PG*`, `VITE_*`). The prefix is one constant, `ENV_PREFIX`
  in `packages/core`: the server reads its settings through `appEnv` (`apps/server/src/env.ts`,
  which maps the prefixed name to the bare one the code uses and names the prefixed variable in
  its errors), the CLI its own (`ENSYDO_HOME`, `ENSYDO_PASSWORD`, `ENSYDO_DEBUG`). The sender
  address is `ENSYDO_SMTP_FROM` (and `_NAME`).
  **Why:** other tools read generic names (`DEBUG`, `PROFILE`, `SMTP_*` collide easily), most
  self-hosted apps prefix theirs, and one constant makes a rename of the app cheap.
- **`ENSYDO_TRUSTED_PROXIES`** (addresses and networks) decides whose `X-Forwarded-For` counts for
  the client's address (rate limits); unset, private addresses. **`ENSYDO_PROXY_ONLY`** refuses
  (403) every connection that doesn't come from one of them or the container itself.
  **Why:** on the local network anyone could reach the port past the reverse proxy and set the
  header (fresh rate limits per request). A firewall in front is the real fix; this holds when
  it's misconfigured.
- **One backup image (`ensydo-backup`, the Dockerfile's `backup` target):** it dumps when it
  starts and only then reports healthy, the server waits for that (`service_healthy`), then it
  dumps daily. Both images are released with the same version, so a new version migrates only
  after a dump. `compose.example.yaml` is app, db and backup, the settings in `.env`
  (`.env.example`). **Why:** a self-hosted stack should be short to read, and it must not mount
  scripts (like `deploy/backup.sh`) that someone with only the compose file doesn't have.
