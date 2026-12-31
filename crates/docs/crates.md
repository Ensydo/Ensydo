# The crates, in detail

Part of [crates/AGENTS.md](../AGENTS.md), the Rust workspace's index. What each crate and directory of `crates/` holds, in full.

- `Cargo.toml`: the workspace, its shared dependencies (each with the reason it's there) and the
  lint levels. `Cargo.lock` is committed.
- `rust-toolchain.toml`: the pinned compiler, with rustfmt, clippy and the wasm32 target.
- `clippy.toml`, `deny.toml`, `rustfmt.toml`: the guardrails below.
- `ensydo-types/`: records, payloads and protocol messages, typed (`src/protocol.rs`, `keys.rs`,
  `payload/`), with fixtures from TS in `fixtures/`.
- `ensydo-kernel/`: the kernel, ported from the former TS core, one module per TS module (`keys.rs`,
  `legacy_labels.rs`; `sodium.rs` is libsodium's calls on RustCrypto), with fixtures from TS in
  `fixtures/`. Randomness comes in through `random::Random`. `tests/pairs.rs` has two devices change
  the same task offline and sync in every order (nothing random); what may come out of it by
  decision is in `tests/pairs/known.rs`. nightly.yml's `core-pairs` runs all of it, with longer
  scripts, CI the quick ones.
- `ensydo-wasm/`: the kernel's WASM binding, the API of `@ensydo/kernel` (packages/kernel;
  [how](wasm-shim.md)); `shim/build.sh` builds it into `target/shim-pkg/`.
- `ensydo-core/`: the core ([its pattern](core-pattern.md)): features as state machines,
  the screens' view models (`src/screens/`, [how](core-pattern.md#screens-the-view-models)),
  storage and sync as requests with ids, JSON plus one byte buffer at the boundary
  (`ensydo-types` `parts`). `ensydo-core-wasm/` and `ensydo-core-uniffi/` are its web and native
  bindings. `dev/core-wasm.sh` and `dev/core-kotlin.sh` run their shell tests, `dev/core-bench.mjs`
  times them. `src/markdown/` (feature `markdown`, the native binding's) is the native notes
  editor's document: a note's Markdown read (pulldown-cmark) and written (a port of
  `@tiptap/markdown`'s serializer) as the web's editor does, byte for byte, and its edits
  (`markdown::apply`: typing with the input rules, Enter, Backspace, Tab (also between table cells, selecting a cell's text), a checkbox, a paste, an arrow onto an image selecting it as a node, Backspace right after an input rule undoing it, as
  Tiptap's keymaps and rules do them) and the rows it draws (`markdown::rows`: one per textblock, a table cell's rows saying where in the table they are) ([decision](../../docs/decisions/2026-12-16-the-native-notes-editor-writes-tiptap-s-markdown-from-rust.md)).
- `ensydo-store-sqlite/`: the native storage shell, the core's storage requests (and every
  `StorageAdapter` method) on SQLite compiled in (rusqlite `bundled`), its rows sealed with the
  device's storage key as the web's are (`ensydo-kernel`'s `local_crypto`, a port of
  `local-crypto.ts`; `docs/decisions/the-device-s-storage-is-encrypted-with-a-storage-key.md`).
  Kotlin reaches it as `ensydo-core-uniffi`'s `SqliteStore`, opened with the key and a fresh seed
  for the nonces; it answers reads on a second connection (`SqliteReader`), so they don't wait
  for a write ([why](core-pattern.md#a-big-pull-without-stale-screens)). The Android app takes it only into a developer build (`dev/core-android.sh`,
  `-PensydoNative`; apps/android/README.md), never a release.
- `ensydo-server/`: the server (config, migrations, the HTTP middleware and the route policy,
  the routes, and the web app from `STATIC_DIR` on the API's origin (`static_files.rs`); the
  server the app image (`Dockerfile`) runs since RTiwfx33;
  `ensydo-server/Dockerfile` is the image `.github/workflows/api.yml` runs the API suite against), on axum, tokio-postgres and deadpool
  ([adr-002](adr-002-server-crates.md)). It runs `ensydo-server/migrations/` (its `build.rs`
  embeds them), reads the `ENSYDO_*` settings documented in `ensydo-server/env-reference.ts`, and takes
  each route's gate from `fixtures/route-policies.json`. Its tests need Postgres:
  `TEST_DATABASE_URL=postgres://…/<db> cargo test -p ensydo-server` (each test makes its own
  database; without the variable they're skipped).
- `ensydo-sync-e2e/`: tests only (IGMn60S7): the native stack (the core answered by
  `ensydo-store-sqlite`, what Android runs) syncing against the real `ensydo-server` on a fresh
  Postgres database, over HTTP. `tests/common/` is the harness (the server on 127.0.0.1, which a
  test can crash and start again; people signed up and devices logged in through the API with the
  kernel's login keys and key blob; each device a core with its own SQLite file, which can go
  offline, restart, or lose a push's answer), `tests/scenarios.rs` the scenarios and
  `tests/convergence.rs` the seeded random convergence test, with `convergence/lists.rs` for whole
  apps on shared lists (its header says how to run more seeds and replay one; nightly.yml's
  `core-sync` runs many). Needs `TEST_DATABASE_URL`, as the
  server's tests. Sharing and attachments aren't in the core yet: `tests/sharing.rs` drives the
  kernel's own flows for them (a `SyncEngine` over a SQLite store, with an HTTP transport that has
  file storage) against the same server: a list shared, joined and taken back, files up and down.
- `docs/`: the Rust core's design records (`adr-NNN-*.md`) and the core's pattern (`core-pattern.md`).
- `dev/wasm-size.sh` and `wasm-budget.txt`: the WASM size budget. `dev/guardrails.sh`: shows
  every guardrail firing.
