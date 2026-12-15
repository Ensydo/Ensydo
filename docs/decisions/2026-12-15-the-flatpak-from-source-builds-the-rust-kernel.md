# The Flatpak from source builds the Rust kernel with Rust's own toolchain

wiHwodtg, after [every client ships the Rust kernel](2026-12-15-every-client-ships-the-rust-kernel.md).

- **The offline Flatpak from source (the Flathub rehearsal) builds the kernel too, and the desktop build has no opt-out (`ENSYDO_CORE=ts` is gone):** its manifest has Rust's toolchain, wasm-bindgen-cli built from its crate, and every crate of `crates/Cargo.lock` vendored by checksum (`generate-sources.sh cargo`, `wasm-bindgen-cli`), then runs `shim/build.sh --app` before the desktop build, all offline.
  **Why:** the same kernel in every client, and a Flathub build must work offline from sources by checksum.
- **The toolchain is Rust's own release, not the SDK extension `rust-stable`:** the version `crates/rust-toolchain.toml` pins, with the wasm32 std, from static.rust-lang.org by the checksums it publishes, installed in a build-only module that `cleanup` drops from the app.
  **Why:** `rust-stable` (25.08) ships an older Rust than `crates/Cargo.toml`'s `rust-version` and has no wasm32 std. Flathub's reviewers may ask for the extension instead; the maintainer decides that when writing the Flathub manifest (README, "Flathub").
