# Commands, guardrails and adding a crate

Part of [crates/AGENTS.md](../AGENTS.md), the Rust workspace's index. The commands and what CI runs, every guardrail with its full reason, and the steps for a new crate.

## Commands

From `crates/`: `dev/fmt.sh` (rustfmt on every file, [why](wasm-shim.md#module-lists)),
`cargo clippy --all-targets -- -D warnings`, `cargo test`,
`cargo deny check` (install: `cargo install --locked cargo-deny`), `dev/wasm-size.sh`,
`dev/guardrails.sh`. CI runs them all. ci.yml runs rustfmt, clippy and the tests (`rust-lint`,
`rust-test`) when `crates/` or the migrations change, `test-rust-server` (the shipped server's
clippy, tests and `cargo deny`) on every run, and `kernel-tests` (@ensydo/kernel's tests on the
kernel's WASM), all under `gate`, so the merge queue runs them on the group's commit too. The rest
(the WASM budget, the guardrails, the core's web and Kotlin shells) is `.github/workflows/rust.yml`'s, on pull requests
that touch `crates/` or the workflow. It isn't a required check (a path-filtered one can't be):
read it before a pull request merges, as Android unit's.

## The guardrails, and why

Every rule is a red check, because a check is followed more reliably than prose.
`dev/guardrails.sh` breaks each once in a throwaway crate (every lint below, every
`clippy.toml` entry, each cargo-deny check, rustfmt, the fixtures and the size budget) and fails
when one stays quiet, so a rule weakened by mistake turns CI red too. It also checks every
crate's `lib.rs` starts with `#![forbid(unsafe_code)]`. A new rule gets its canary there.

- **No `unsafe`** (`unsafe_code = "forbid"`, and `#![forbid(unsafe_code)]` in each logic crate):
  memory safety is the point of the port. Only the thin binding crates (wasm-bindgen, UniFFI) may
  hold generated unsafe code, and they set their own `[lints]` (the workspace's, without the forbid) with the reason.
- **No panics** (`unwrap_used`, `expect_used`, `panic`, `indexing_slicing`, `string_slice`,
  `todo`, `unimplemented`, `unreachable`, …): a panic in the core crashes the app on a phone or
  kills the WASM instance on the web. Errors are values (`thiserror`). Tests may unwrap
  (`clippy.toml`).
- **Deterministic** (`clippy.toml`: `SystemTime::now`, `Instant`, `std::env::var`, `std::fs`,
  `std::net`, `std::process`, the `rand` and `getrandom` entry points, `HashMap`/`HashSet`): the
  same inputs give the same output on every platform and in replayed tests. The shell hands the
  core the time, the zone and random bytes. `HashMap`'s iteration order changes per run, so it
  would change what gets serialized or merged: use `BTreeMap`, or `js::Record` for a JS object
  whose key order counts. A test that reads its fixture files says so with
  `#[expect(clippy::disallowed_methods, reason = "…")]`.
- **Pure core** (`deny.toml` bans tokio, async-std, smol, mio, reqwest, hyper, ureq, curl,
  rusqlite, openssl, ring, sodiumoxide): IO belongs to the shells. A shell or server crate that
  needs one adds itself to that crate's `wrappers`, with the reason in its pull request.
- **Crypto** only from RustCrypto, with `zeroize` for key material and `subtle` for comparisons;
  never our own primitives. Its output must match libsodium's byte for byte (the tests
  compare the two; [decision](../../docs/decisions/rust-core-guardrails.md)). The ban
  list keeps the other stacks (libsodium bindings, openssl, ring) out.
- **Supply chain** (`deny.toml`): licenses compatible with AGPL-3.0-only, no known advisories or
  yanked crates, one version of each crate, crates.io only (no git dependencies), `Cargo.lock`
  committed and used (`--locked`). A new dependency goes into `[workspace.dependencies]` with a
  comment saying why, and the pull request says why too.
- **Numbers exactly as TS** (`cast_possible_truncation`, `cast_sign_loss`, `cast_possible_wrap`,
  `cast_precision_loss`, `float_cmp`): byte parity with TS breaks on a silent rounding.
- **Nothing printed** (`print_stdout`, `print_stderr`, `dbg_macro`): decrypted content and keys
  never reach a log.
- **Exceptions name their reason**: `#[expect(lint, reason = "…")]`, never `#[allow]`
  (`allow_attributes`, `allow_attributes_without_reason`). `expect` also fails once the
  exception isn't needed any more.
- **Docs** (`missing_docs`): every public item says what it is and names the TS it mirrors.
- **Formatting and warnings**: rustfmt, and clippy with `-D warnings` (every lint above is
  `warn` in `Cargo.toml`, so you can work through a red build locally; CI fails on any).
- **The toolchain** is pinned in `rust-toolchain.toml`: everyone gets the same lints. A bump is
  its own pull request, with whatever new lints it brings fixed.
- **Size** (`wasm-budget.txt`): the WASM build of the probe (`ensydo-types/examples/size_probe.rs`)
  has a gzipped budget, printed in the job summary. A placeholder until the kernel's binding crate
  exists; raise it only with the reason in the pull request. Built as the WASM ships, with the
  profile in `ensydo-wasm/shim/size.toml`.

## Adding a crate

1. `cargo new --lib <name>` in `crates/`, add it to `members` in `Cargo.toml`.
2. In its `Cargo.toml`: `version.workspace = true` (and edition, rust-version, license, publish),
   dependencies as `foo.workspace = true`, and `[lints] workspace = true`.
3. `#![forbid(unsafe_code)]` and a crate doc comment at the top of `lib.rs`.
4. A crate that ships to WASM gets a probe in `wasm-budget.txt`.
