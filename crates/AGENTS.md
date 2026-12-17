# crates/: the Rust workspace

The Rust core the apps will share ([decision](../docs/decisions/rust-core-guardrails.md)). The app
image ships it ([decision](../docs/decisions/2026-12-15-the-app-image-runs-the-rust-server.md)): the
server is `ensydo-server`, and its web app runs on the kernel's WASM (`ENSYDO_CORE=rust`). So do
the clients that ship that web app (wiHwodtg): the Android app's bundle, the desktop app and the
extension build it with `ENSYDO_CORE=rust`, and `ensydo-wasm/shim/kernel-check.ts` fails their
build when it isn't.
The root [AGENTS.md](../AGENTS.md) holds too; this file adds what's particular to Rust.

This file is the index: the rules in one line each, the details in `docs/`, to open when your
task touches them ([Read when](#read-when)).

## Layout

One line each; [docs/crates.md](docs/crates.md) has the full description of each.

- `Cargo.toml` (the workspace, its shared dependencies with their reasons, the lint levels;
  `Cargo.lock` committed), `rust-toolchain.toml` (the pinned compiler), `clippy.toml`,
  `deny.toml`, `rustfmt.toml`: the guardrails ([docs/guardrails.md](docs/guardrails.md)).
- `ensydo-types/`: records, payloads and protocol messages, typed, with fixtures from TS
  ([docs/fixtures.md](docs/fixtures.md)).
- `ensydo-kernel/`: the kernel ported from `packages/core`, one module per TS module
  ([docs/porting.md](docs/porting.md)).
- `ensydo-wasm/`: the WASM shim, the kernel under the TS core's API, runner in `shim/`
  ([docs/wasm-shim.md](docs/wasm-shim.md)).
- `ensydo-core/`: the core: features as state machines, the screens' view models, storage and
  sync as requests; `src/markdown/` is the native notes editor's document
  ([docs/core-pattern.md](docs/core-pattern.md)). `ensydo-core-wasm/` and `ensydo-core-uniffi/`
  are its web and native bindings.
- `ensydo-store-sqlite/`: the native storage shell on SQLite, rows sealed with the device's
  storage key; Android developer builds only, never a release.
- `ensydo-server/`: the Rust server the app image runs
  ([adr-002](docs/adr-002-server-crates.md)); its tests need `TEST_DATABASE_URL`.
- `ensydo-sync-e2e/`: tests only: the native stack syncing against the real server on Postgres;
  needs `TEST_DATABASE_URL`.
- `docs/`: the design records (`adr-NNN-*.md`), the core's pattern and this index's topic files.
- `dev/`: `fmt.sh`, `guardrails.sh`, `wasm-size.sh` (with `wasm-budget.txt`), `cli-kernel.sh`
  (the kernel for the CLI), `core-wasm.sh`, `core-kotlin.sh`, `core-android.sh`, `core-bench.mjs`.

## Commands

From `crates/`: `dev/fmt.sh`, `cargo clippy --all-targets -- -D warnings`, `cargo test`,
`cargo deny check`, `dev/wasm-size.sh`, `dev/guardrails.sh`. CI runs them all: ci.yml under
`gate`, rust.yml (not a required check: read it before a pull request merges) the rest
([which job runs what](docs/guardrails.md#commands)).

## Rules

Each is a red check; `dev/guardrails.sh` shows every one firing, and a new rule gets its canary
there. Full reasons: [docs/guardrails.md](docs/guardrails.md#the-guardrails-and-why).

- **No `unsafe`**: `#![forbid(unsafe_code)]` at the top of every crate's `lib.rs`; only the
  binding crates may hold generated unsafe code, with their own `[lints]` and the reason. Memory
  safety is the point of the port.
- **No panics** (`unwrap`, `expect`, `panic`, indexing, string slicing, `todo`, …): a panic
  crashes the app or kills the WASM instance. Errors are values (`thiserror`); tests may unwrap.
- **Deterministic**: no clock, env, fs, net, process, `rand`/`getrandom` or
  `HashMap`/`HashSet` (`clippy.toml`); the shell hands the core the time, the zone and random
  bytes. Use `BTreeMap`, or `js::Record` where key order counts.
- **Pure core** (`deny.toml` bans tokio, reqwest, rusqlite, openssl, ring, …): IO belongs to the
  shells; a shell or server crate adds itself to `wrappers`, with the reason in its pull request.
- **Crypto** only from RustCrypto (`zeroize`, `subtle`), never our own primitives, byte for byte
  as libsodium.
- **Supply chain** (`deny.toml`): AGPL-3.0-only compatible licenses, no advisories or yanked
  crates, one version each, crates.io only, `--locked`. A new dependency goes into
  `[workspace.dependencies]` with a comment saying why, and the pull request says why too.
- **Numbers exactly as TS** (the cast and `float_cmp` lints): a silent rounding breaks parity.
- **Nothing printed** (`print_stdout`, `print_stderr`, `dbg_macro`): keys and decrypted content
  never reach a log.
- **Exceptions name their reason**: `#[expect(lint, reason = "…")]`, never `#[allow]`.
- **Docs** (`missing_docs`): every public item says what it is and names the TS it mirrors.
- **Formatting and warnings**: rustfmt (`dev/fmt.sh`, not `cargo fmt`), clippy `-D warnings`.
- **The toolchain** is pinned: a bump is its own pull request, with its new lints fixed.
- **Size** (`wasm-budget.txt`): raise the gzipped WASM budget only with the reason in the pull
  request.
- **Porting**: every ported function names its TS source and its fixtures in its doc comment;
  serializing gives the bytes TS gives; MessagePack only through `ensydo_types::wire`.
- **Fixtures** are written by TS, never by hand (`UPDATE_RUST_FIXTURES=1 pnpm vitest run …`);
  every payload type needs one.
- **The shim gate**: every counted core test that passes as TS passes on Rust, so a change to
  `packages/core` lands with its port, or with its test file in `shim/not-kernel/`.

## Read when

| Topic                                         | File                                                           | Read it when                                                                                                           |
| --------------------------------------------- | -------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------- |
| The crates in full                            | [docs/crates.md](docs/crates.md)                               | you work in a crate (the core's markdown, the SQLite store, the server, the sync e2e harness) or `dev/cli-kernel.sh`   |
| Commands, CI jobs, guardrails, adding a crate | [docs/guardrails.md](docs/guardrails.md)                       | a lint, `cargo deny`, the size budget or `guardrails.sh` fails; you add a rule, a dependency or a crate                |
| Porting from TS                               | [docs/porting.md](docs/porting.md)                             | you port a TS function or type, or a parity test differs by bytes                                                      |
| Fixtures                                      | [docs/fixtures.md](docs/fixtures.md)                           | you change a schema, a sample or a TS module with fixtures, upgrade a library they cover, or a fixture test fails      |
| The WASM shim, module lists                   | [docs/wasm-shim.md](docs/wasm-shim.md)                         | you change `ensydo-wasm` or `packages/core`, the `shim` or `e2e-rust` job fails, or you build the web app or CLI on it |
| The core's pattern                            | [docs/core-pattern.md](docs/core-pattern.md)                   | you work on `ensydo-core`, its screens or its bindings                                                                 |
| The server's crates                           | [docs/adr-002-server-crates.md](docs/adr-002-server-crates.md) | you work on `ensydo-server`                                                                                            |
