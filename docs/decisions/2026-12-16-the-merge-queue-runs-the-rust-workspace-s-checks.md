# The merge queue runs the Rust workspace's checks

- **rustfmt, clippy and `cargo test --workspace` run in ci.yml, under `gate`** (`rust-lint`,
  `rust-test`, beside `test-rust-server`), when the plan's `rust` sees a change to `crates/` or
  the migrations (`RUST_SEES` in `packages/release/src/pr-gates.ts`). rust.yml keeps only what
  ci.yml doesn't run (the WASM budget, the guardrails, the CLI on the kernel, the core's web and
  Kotlin shells), so a pull request runs each Rust check once.
  **Why:** rust.yml runs on `pull_request` and `push` only, never on `merge_group`, and isn't
  required. Two pull requests that were each green alone (one added a field to
  `ScreensEvent::Start`, the other a test that builds it) merged one after the other and main's
  Rust build stopped compiling: the queue's run of the second never compiled the workspace's
  tests. In ci.yml the plan decides from the group's diff and a skipped job counts as green, so
  the one required check stays and the ruleset doesn't change.
- **Their caches keep rust.yml's shared keys** (`clippy`, `test`) and, like the other ci.yml Rust
  caches, are saved by the nightly's full run on main. **Why:** main's pushes reuse the queue's
  run and skip these jobs, and the compiled dependencies change only with `Cargo.lock` or the
  toolchain, so a nightly save keeps them warm enough.
- **`rust-test` excludes ensydo-server**, whose tests `test-rust-server` runs on every run.
  **Why:** the same tests twice on one pull request only cost runner time.
