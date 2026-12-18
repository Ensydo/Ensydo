# The app image runs the Rust server

> **Superseded in part** by [The TypeScript server is removed](2026-12-18-the-typescript-server-is-removed.md): the TS server's rollback image, `dev/switch-check.sh` and the env-var scan of `apps/server/src` are gone.

RTiwfx33 (phase 4 of the Rust rewrite, AOu9VEaB).

- **The app image (`Dockerfile`) is the Rust stack:** `ensydo-server` serving the web app built with `ENSYDO_CORE=rust` (precompressed), on `gcr.io/distroless/static-debian13:nonroot`, port 8080, same settings as the TS server. No Node in it: the health check is `/ensydo-server health` and the admin commands are `/ensydo-server <command>` (`invite`, `new-epoch`, `migrate`, …, as `node dist/cli.js` took them).
  **Why:** the Rust server passes the API suite and the whole e2e suite, idles at a few MB instead of ~40–90 MB, and holds more load in less memory; one static binary is less to patch than Node.
- **The TS server's image stays buildable** (`apps/server/Dockerfile`, built by api.yml's TS job) **until a later release removes it.** The schema and the protocol are unchanged, so a rollback is the previous release's image on the same database; `dev/switch-check.sh` (in CI's `selfhost`) starts a TS-migrated database under Rust and the TS server again after it.
  **Why:** a switch of the server must be undoable in minutes, without a restore.
- **Every env var the TS server reads, the Rust server reads with the same meaning** (Postgres and SMTP over TLS, logfmt, OTLP export included); a Rust test scans `apps/server/src` and fails on a name the Rust config doesn't know. Known differences are listed in `crates/docs/adr-002-server-crates.md`.
  **Why:** a deploy's settings must not change meaning under it.
- **The server is built for speed, the WASM for size:** the image's server stage overrides the workspace's release profile (`opt-level=3`, `panic=unwind`).
  **Why:** argon2 hashes on every login; and a panic should end one request, not the process.
- **The shipped server's tests, clippy and `cargo deny` run on every CI run, under `gate`** (`test-rust-server`), not only in the path-filtered rust.yml.
  **Why:** they guard what ships now, and a new advisory against an unchanged dependency has to turn the nightly red.
