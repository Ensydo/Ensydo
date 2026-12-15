# Every client ships the web app on the Rust kernel

> **Superseded in part** by [The Flatpak from source builds the Rust kernel with Rust's own toolchain](2026-12-15-the-flatpak-from-source-builds-the-rust-kernel.md): the Flatpak from source no longer stays on the TS core, and the desktop build has no opt-out.

wiHwodtg (phase 4 of the Rust rewrite, AOu9VEaB), after the app image switched ([its decision](2026-12-15-the-app-image-runs-the-rust-server.md)).

- **The Android app's bundle, the desktop apps and the browser extension ship the web app built with `ENSYDO_CORE=rust`,** as the server's image does: their builds set it themselves, with no switch back, and fail unless `crates/ensydo-wasm/shim/kernel-check.ts` finds the kernel in what they ship. The release builds the WASM once (release.yml's `kernel` job) and each client job takes it.
  **Why:** a client on the TS kernel next to clients on the Rust one is the mix the switch ends; the sync protocol bump that follows tells the builds still on TS to update.
- **The offline Flatpak from source (the Flathub rehearsal) stays on the TS core for now** (`ENSYDO_CORE=ts`, the desktop build's only opt-out): it has no Rust toolchain or vendored crates yet. No release ships it.
  **Why:** a Flathub build of the Rust kernel needs the Rust SDK extension and cargo's sources by checksum, its own piece of work; until then the nightly keeps checking the rest of that build.
- **What ships carries no paths of the machine that built it:** `shim/build.sh --app` and `dev/cli-kernel.sh` remap the checkout and `CARGO_HOME` in the WASM's panic locations.
  **Why:** a signed APK built by hand would otherwise carry the maintainer's home directory.
