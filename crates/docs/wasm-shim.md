# The WASM shim

Part of [crates/AGENTS.md](../AGENTS.md), the Rust workspace's index. `ensydo-wasm`: `packages/core`'s tests, the web app and the CLI on the Rust kernel, how to port a function, and the bindings' module lists.

`packages/core`'s vitest tests run against the Rust kernel too: the same test files, with each
core export swapped for its port in `ensydo-wasm`, or for a stub that throws `NotPorted` where
there's none yet. That's the target for every port, from day one.

- **Run it:** `ensydo-wasm/shim/run.sh [vitest args]` from anywhere, e.g.
  `run.sh sync/engine hlc` for some test files. It builds the WASM first; that needs
  `wasm-bindgen-cli` at the version `Cargo.lock` pins (`build.sh` says which; on Linux
  `dev/wasm-bindgen-install.sh ~/.cargo/bin` installs it).
- **The number:** `node crates/ensydo-wasm/shim/pass-share.ts` prints how many core tests pass on
  Rust, per file, and the unported functions that fail the most tests first. Test files of what
  stays TS (`shim/not-kernel/`, marked as in `ported/`, the reason in the README or the test
  file's header) aren't run or counted.
- **The gate:** every counted test passes on Rust, and must keep passing: ci.yml's `shim` job,
  which `gate` needs, runs `pass-share.ts` whenever `packages/core` or `crates/` (but the Rust
  server and the docs) change (pr-gates.ts `SHIM_SEES`) and fails on any test that passes as TS but not on Rust. So a
  change to `packages/core` lands with its port, or with its test file in `not-kernel/` when what
  it tests stays TS (the shell's part; a test that makes libsodium itself fail, as
  `keys-kdf-memory.test.ts`). `shim/ported/` lists the test files that pass in full, one empty
  file each (`repo/habits.test.ts` is `repo__habits.test.ts.ported`, its README.md): add one
  with a new test file of the kernel's.
- **The web app on it:** `ENSYDO_CORE=rust pnpm --filter @ensydo/web build` (after `build.sh --app`,
  which leaves out the WASM's name section; apps/web/vite.config.ts) builds the app and its workers with every core export the app imports
  swapped the same way (`plugin.ts` `shim({ app: true })`), except that what isn't ported stays the
  real TS (`browser.ts` loads the WASM before any core module runs; `kernel.ts` holds what both
  loaders share). `plugin.ts` `APP_SHELL` names the ports the app keeps TS for now, with why
  (none at the moment: the kernel's `ViewBuilder` patches its view with what a change touched,
  as the TS's does, iwSTm6K1). Unset, the build is the TS one, byte for byte. The service worker stays TS.
  Every client ships this build: the server's image (`Dockerfile`), and the desktop app, the
  extension and the Android app, whose builds set `ENSYDO_CORE=rust` and fail unless
  `kernel-check.ts` finds the kernel in what they ship (one WASM, `browser.ts`'s loader); their
  release jobs take the WASM from release.yml's `kernel` job, desktop-e2e from ci.yml's.
  `ENSYDO_CORE=rust pnpm test:e2e <spec>` runs specs on it locally. CI's `e2e-rust` jobs run the
  whole suite on it and gate pull requests: a test that fails there and again alone is red, as in
  `e2e` ([docs/release-gates.md](../../docs/release-gates.md)); and
  `e2e-share.ts` writes the pass share and the failures by cause (a shim gap, a kernel panic, what
  a port threw, a page error, or only the test's check) into the summary, with each export that
  fell back to TS and its call count (counted in `browser.ts`, collected by e2e/helpers.ts): a
  green run with many fallbacks hasn't tested much of the kernel.
- **The CLI on it:** with the kernel built (`dev/cli-kernel.sh`), `pnpm --filter @ensydo/cli build`
  bundles the CLI with every core export it imports swapped the same way (`shim/esbuild.ts`, the
  esbuild form of `shim({ app: true })`), unported ones staying TS; `apps/cli/src/rust-core.ts`
  loads the kernel embedded in the bundle at every start (`ENSYDO_CORE_REPORT=1` prints
  `ensydo core: rust`). Without the kernel the build is the TS one (`ENSYDO_CLI_KERNEL=required`
  fails instead; the release sets it). `data-check` stays on the TS core it compares the kernel to
  (`keepTs`). `ENSYDO_CORE=rust pnpm --filter @ensydo/cli test` runs the CLI's tests on it
  (`shim({ app: true, runtime, keepTs })` in apps/cli/vitest.config.ts).
- **`@ensydo/kernel`** (`packages/kernel`, [decision](../../docs/decisions/2026-12-21-no-typescript-core.md)):
  the core's entry points as a package, each export the kernel's port (`runtime.ts`, the same
  `standIns`), typed as the core's. `dev/gen.ts` writes them from the core's exports and this
  build's declarations, and files each one under what it is today: on the kernel, the shell's, not
  ported yet, or data. Run it after a port (`gen.ts --check` in ci.yml's `shim` fails otherwise).
  What imports the package runs on the kernel without the swap; the swap leaves the package's own
  imports of the core alone (`kernelSrc`). Its `load.ts` loads the checkout's build
  (`target/cli-kernel`, else `target/shim-pkg`), the CLI's bundle the embedded one. Without either it
  falls back to the TS unless `ENSYDO_KERNEL_TEST=required`. The apps and `packages/client` import
  it instead of `@ensydo/core` (only the core's test support, `fake-server`, `storage-cases` and
  `fuzz`, is still imported from the core). The entry points take `port` from `#runtime`:
  `runtime.ts` in Node, `runtime-browser.ts` (the core's TS) in a browser build, and the build's
  loader in a build with the shim (`browser.ts` for the web app and its workers, the CLI's
  `rust-core.ts`), which `plugin.ts` and `esbuild.ts` put in its place. So the web app runs on the
  kernel exactly where it did with the swap, and the service worker stays TS.
- **Porting a function** is exporting it from `ensydo-wasm` under the JS name
  `<module>__<export>`: the module's path under `packages/core/src` without `.ts`, `/` and `-`
  as `_` (`sync/engine.ts` `SyncEngine` → `sync_engine__SyncEngine`; `hlc.rs` shows a function and
  a class). Tests that only need ported code then pass, without a change to them. The logic goes
  in `ensydo-kernel`; `ensydo-wasm` only converts values and reads the host (the clock and random
  bytes through `host.ts`, so a test's `setHost` reaches Rust: `host::HostRandom`).
- **Bindings** live in `src/bind/<module>.rs`, one file per TS module (no list to edit:
  [module lists](#module-lists));
  `src/convert.rs` has the conversions: bytes as `Uint8Array`, Promises for async TS functions
  (`settled`, or `promise` for one that awaits a JS callback), payloads through `JSON.stringify`
  and `JSON.parse` (`json_in`, `json_out`, so JS's numbers and dropped `undefined`s hold), and
  `error(name, message)`, which throws the core's own error class (`runtime.ts` hands them over).
  A TS function returning `null` returns `JsValue::NULL` (an `Option` would be `undefined`).
- **What's swapped** (`shim/plugin.ts`): only what a test file or a test helper (`HELPERS`:
  `test-world.ts`, `fuzz.ts`, …) imports; the real TS a stand-in imports stays TS. Constants and
  schemas pass through as data, so a few tests pass with nothing ported; so do the core's
  error classes (a port throws the core's own class, which `toThrow(X)` checks). An object of
  functions is swapped function by function (`<module>__<export>_<key>`). A WASM class that lacks
  some of the TS class's methods throws NotPorted for those (also on an instance a static method
  like `SyncEngine.create` returns), so a class can be ported in steps. The sync engine's JS
  callbacks (storage, transport, `onStatus`…) are adapters in `bind/sync.rs`; what they throw
  reaches the caller as the same JS object.
  `SHELL` lists what stays TS because the shell does it in the end (the fake server,
  `MemoryStorage`, loading libsodium, `encoding.ts`'s UTF-8 and byte arrays).
- `ensydo-wasm` is a binding crate, but `forbid(unsafe_code)` holds for it too: what wasm-bindgen
  generates passes the lint.

## Module lists

`ensydo-wasm`'s `bind.rs` has no `mod` lines to edit: its `build.rs` writes one for every
`<name>.rs` and `<name>/mod.rs` in `src/bind/`, sorted, `r#` for a keyword (`match.rs`), and
`bind.rs` `include!`s the list from `OUT_DIR`. So a new binding is its file, and pull requests that
port different modules don't conflict on the list. A binding with submodules is a `<name>/mod.rs`
(next to a `#[path]`ed `<name>.rs`, `mod x;` looks in `src/bind/`, not `src/bind/<name>/`); one
that needs a `#[cfg]` can't be in the directory.

Each generated `mod` has its absolute `#[path]` (an `include!`d file's `mod` looks next to it), so
the checkout's path lands in the bindings' panic locations. That's fine for the shim, which no
build ships, but not for the kernel: `ensydo-kernel`'s `lib.rs` keeps its hand-written list.

`cargo fmt` doesn't follow `include!`, so it would skip every binding: `dev/fmt.sh` runs rustfmt on
each `.rs` file instead (ci.yml's `rust-lint`, and `guardrails.sh` checks it fires).
