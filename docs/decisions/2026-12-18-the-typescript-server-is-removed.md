# The TypeScript server is removed

es3wHysd (after RTiwfx33, which made the Rust server the one every image runs).

- **`apps/server` is gone; `crates/ensydo-server` is the only server.** The rollback image, its CI job, `dev/switch-check.sh` and the "same env vars as the TS server" scan go with it.
  **Why:** every release since RTiwfx33 has run the Rust server, and a rollback to an image nobody runs stops being a rollback. Keeping two servers doubled every API change.
- **What the Rust server still needs moved rather than vanished:**
  - the SQL migrations are in `crates/ensydo-server/migrations/`, which `build.rs` embeds;
  - the API black-box suite, the migration-data test, the CLI and MCP integration tests, core's sync engine against a live server (sync-engine, keyed-ids, old-labels) and the crypto-docs check are in `crates/ensydo-server/ts-tests/` (`@ensydo/server-tests`). They run against the built binary, in CI's `test-rust-server` under `gate`, in place of the deleted `test-server`;
  - `env-reference.ts` is in `crates/ensydo-server/`;
  - `precompress.ts`, `test-lease.ts` and `test-instance.ts` are in `dev/`.
    **Why:** dropping a TS-server check must not drop what it covered.
- **The typed API client keeps its types as a frozen file:** `packages/client/src/api-types.ts` was generated once from the TS server's route types (Hono RPC). It is edited by hand when an endpoint the clients call changes.
  **Why:** the clients keep their checked calls without a server in TypeScript. The Rust routes are the truth, and the API suite checks them.
- **`pnpm dev` and the local e2e run the Rust server** (`dev/api.sh`, `dev/e2e-server.sh`), with Mailpit for mail. The e2e helpers run the admin commands through the binary (`serverCli`).
  **Why:** tests and development run what ships.
