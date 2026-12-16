# The Rust core's guardrails are CI checks

> **Superseded in part** by [The merge queue runs the Rust workspace's checks](2026-12-16-the-merge-queue-runs-the-rust-workspace-s-checks.md): rustfmt, clippy and the tests run in ci.yml under `gate`; rust.yml keeps the rest.

A Rust core shared by the apps and the server grows in `crates/` (a Cargo workspace), inert for
users until the switch. Its rules ([crates/AGENTS.md](../../crates/AGENTS.md)) are enforced by
`.github/workflows/rust.yml`, not left as advice.

- **Checks, not prose:** no `unsafe`, no panics, no clock, randomness or IO in the core,
  `BTreeMap` over `HashMap`, cargo-deny (licenses, advisories, banned IO crates, crates.io only),
  rustfmt and clippy with `-D warnings`, a pinned toolchain and a WASM size budget. **Why:** most
  of the port is written by agents, which follow a red check more reliably than a written rule.
- **Each rule shown firing, every run:** `crates/dev/guardrails.sh` breaks each rule once in a
  throwaway crate and fails when one stays quiet. **Why:** a rule weakened by mistake (a lint
  level, a config entry) would otherwise pass unnoticed.
- **Types first, from TS fixtures:** `crates/ensydo-types` mirrors `packages/core`'s schemas and
  protocol, proven by fixtures TS writes and Rust must write back byte for byte. **Why:** every
  later crate builds on these types, and byte parity is what lets Rust and TS clients sync with
  each other during the switch.
- **Crypto in Rust comes from RustCrypto,** byte-compatible with what libsodium writes today
  (XChaCha20-Poly1305, X25519, Argon2id…), with `zeroize` and `subtle`; `deny.toml` bans the
  libsodium bindings and the other stacks (openssl, ring). The TS apps keep libsodium (AGENTS.md's
  crypto rule) until they move to the Rust core. **Why:** pure Rust builds for wasm32 and Android
  without a C toolchain, and one well-reviewed family of crates keeps the ported crypto auditable;
  the fixtures prove the bytes match libsodium's.
- **Not a required check:** rust.yml runs only when `crates/` or the workflow changes. **Why:** a
  path-filtered required check would wait forever on other pull requests (as Android unit).
