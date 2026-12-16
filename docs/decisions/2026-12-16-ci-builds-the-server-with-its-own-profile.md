# CI builds the server with its own profile

cqUPfAld (merge-queue speedups).

- **Pull requests, merge groups and the nightly build the image's server on the runner, outside Docker, with a CI cargo profile:** the image's settings (`opt-level=3`, `panic=unwind`) without LTO and with 16 codegen units, for musl (`.github/actions/server`, ci.yml's `image-server`). The compiled dependencies come from main's cache (Swatinem/rust-cache, keyed on `Cargo.lock`, the toolchain and the profile), so a change to `crates/` recompiles only the workspace's own crates.
  **Why:** the server's build was the merge queue's longest step. In Docker, with the shipping profile (fat LTO, one codegen unit) and no cache that survives a runner, it took 6–13 min on every change to `crates/`, before the e2e shards could start. Measured on 4 cores: the workspace's crates take ~73 s with the CI profile; with the shipping profile, the server's binary alone took ~3.5 min to link and optimize.
- **Releases build the server as before:** the Dockerfile's `server` stage, with the shipping profile, and the release's full e2e suite runs on that image (release.yml). The Dockerfile stays the one way self-hosters and the release build it.
  **Why:** what ships is what the release tests. CI's binary differs only in how it was optimized, not in its code; a bug that only the shipping profile shows (an optimization, a panic path) is the release gate's to catch, on the real binary. The nightly's perf budgets measure the web app in the browser, which the server's profile doesn't change.
