# The kernel's WASM binding

Part of [crates/AGENTS.md](../AGENTS.md), the Rust workspace's index. `ensydo-wasm`: the Rust
kernel as `@ensydo/kernel` (packages/kernel), which the web app, its workers, the Android app's
bundle, the desktop app, the extension, the CLI and the kernel's tests run on; how to export a
function, and the bindings' module lists.

There's no TypeScript core and no build-time swap
([decision](../../docs/decisions/2026-12-21-no-typescript-core.md)): the kernel is Rust, and
`@ensydo/kernel` is its API.

- **Build it:** `ensydo-wasm/shim/build.sh [--app]` writes the WASM and wasm-bindgen's glue into
  `crates/target/shim-pkg/`. It needs `wasm-bindgen-cli` at the version `Cargo.lock` pins
  (`build.sh` says which; on Linux `dev/wasm-bindgen-install.sh ~/.cargo/bin` installs it).
  `--app` leaves out the name section (about 40% of the file): what ships takes it, the kernel's
  tests don't (a panic's stack then names the functions). The tests' build also has the
  `panic-probe` feature (`panicProbe`, a panic on purpose); what ships never does.
  `shim/size.toml` is what the WASM builds change in the release profile (the native apps and the
  server don't): the records' types are built for size.
- **The package** (`packages/kernel`): its entry points (`src/index.ts`, `protocol.ts`, …) are
  written by `dev/gen.ts` from the declarations in `src/types/` (the API, typed) and the exports of
  this build's glue. Each export is the kernel's (`port('<module>.ts', '<export>')` from
  `#runtime`), or, when its declaration re-exports `src/data/` (constants, valibot schemas, error
  classes) or `src/shell/` (the host, MessagePack, calendar fetches, `MemoryStorage`,
  what the platform does better), that TS. `gen.ts` fails on a declared export the glue lacks, and
  `gen.ts --check` (ci.yml's `kernel-tests`) on stale entry points. Data and shell modules reach
  the kernel through `src/port.ts` (`kernelFunction`), not `#runtime`, which would be an import
  cycle.
- **Loading it:** `#runtime` is `runtime.ts` in Node (it reads `crates/target/shim-pkg` through
  `load.ts`; the CLI's bundle replaces `load.ts` with the kernel it embeds) and
  `runtime-browser.ts` in a browser build, which fetches the WASM before any entry point runs, in
  the app and its workers. `apps/web/vite.config.ts` builds it when the checkout has none and names
  it once for the app and its workers. The service worker loads it in the background
  (`runtime-sw.ts`: a service worker may not have a top-level await; its handlers await
  `@ensydo/kernel/ready`, and the WASM comes from the app's cache first, so it works offline).
  Without a build, `@ensydo/kernel` throws at import: there's nothing to fall back to.
- **The tests** (`packages/kernel/test`, `pnpm --filter @ensydo/kernel test`) are the TS core's
  tests, now on the kernel, with what they share in `packages/test-support` (the fake server,
  `storage-cases`, `fuzz`, `test-world`). ci.yml's `kernel-tests` runs them on a build with names
  when the kernel package or the crates change (pr-gates.ts `KERNEL_TESTS_SEE`); `test/internal.ts`
  reaches the ported functions no entry point exports.
- **The CLI:** `pnpm --filter @ensydo/cli build` embeds the kernel (`build.sh --app`) in
  `dist/ensydo.mjs` (apps/cli/dev/build.ts) and fails without it; `src/kernel-embedded.ts` unpacks
  it at every start.
- **Exporting a function** is exporting it from `ensydo-wasm` under the JS name
  `<module>__<export>`: the module's path without `.ts`, `/` and `-` as `_` (`sync/engine.ts`
  `SyncEngine` → `sync_engine__SyncEngine`; packages/kernel `src/names.ts` `portName`), and
  declaring it in `packages/kernel/src/types/<module>.d.ts`; then `node packages/kernel/dev/gen.ts`.
  The logic goes in `ensydo-kernel`; `ensydo-wasm` only converts values and reads the host (the
  clock and random bytes through `shell/host.ts`, so a test's `setHost` reaches Rust:
  `host::HostRandom`).
- **Bindings** live in `src/bind/<module>.rs`, one file per module (no list to edit:
  [module lists](#module-lists)); `src/convert.rs` has the conversions: bytes as `Uint8Array`,
  Promises for async functions (`settled`, or `promise` for one that awaits a JS callback),
  payloads through `JSON.stringify` and `JSON.parse` (`json_in`, `json_out`, so JS's numbers and
  dropped `undefined`s hold), and `error(name, message)`, which throws the package's own error
  class (`kernel.ts` `install` hands them over). A function returning `null` returns
  `JsValue::NULL` (an `Option` would be `undefined`). An object of functions is exported function
  by function (`<module>__<export>_<key>`). The sync engine's JS callbacks (storage, transport,
  `onStatus`…) are adapters in `bind/sync.rs`; what they throw reaches the caller as the same JS
  object.
- `ensydo-wasm` is a binding crate, but `forbid(unsafe_code)` holds for it too: what wasm-bindgen
  generates passes the lint.

## Panics

The guardrails keep panics out of the crates (`guardrails.md`); this is what happens when one
gets through anyway. The two bindings differ, because the workspace's release profile has
`panic = "abort"` (for the WASM's size):

- **The web (WASM): a trap.** Rust's panic handler aborts, which in WASM is `unreachable`. JS
  gets a `WebAssembly.RuntimeError` thrown from the call, which the caller catches like any
  other error (the browser's runtime logs the export's name first, `runtime-browser.ts`
  `threw`). The page lives on and the instance stays loaded: later calls answer. What the trap
  cut short isn't undone (a lock held, a buffer half filled, the shadow stack it used), so a
  call that reaches that state again can fail too; reloading the page starts a fresh instance.
  `packages/kernel/test/panic.test.ts` checks it on the tests' build.
- **Android (UniFFI): an exception.** `crates/dev/core-android.sh` builds the release profile
  with `panic = "unwind"`, and `ensydo-core-uniffi` refuses to compile for Android otherwise. A
  panic on the core's thread ends that thread, and every call after it returns
  `CoreError::Poisoned` (Kotlin's `CoreException.Poisoned`); a panic in an exported call itself
  is caught by UniFFI's scaffolding and thrown in Kotlin as `InternalException`
  (`ensydo-core-uniffi/src/panic_boundary.rs` checks both and the store's lock).
  A panic's message may quote a task, so nothing keeps it: `ensydo-core-uniffi/src/faults.rs` notes
  only its file and line (`last_fault`), and that is all that the app's `CoreDied` carries into the
  "report a crash?" card and the system's crash log. The open app doesn't go on with a dead core: it
  ends as with any crash, and the next start opens a new core on the same database (what was
  committed is there, a transaction cut off is rolled back). A core opened in the background (a
  reminder's button, the quick add, a sync) ends its work at once, and the next of its limited
  tries opens a new one; a quick add that cores died on twice rests for a day, kept
  (`DeadCoreRealCoreTest`).

## Module lists

`ensydo-wasm`'s `bind.rs` has no `mod` lines to edit: its `build.rs` writes one for every
`<name>.rs` and `<name>/mod.rs` in `src/bind/`, sorted, `r#` for a keyword (`match.rs`), and
`bind.rs` `include!`s the list from `OUT_DIR`. So a new binding is its file, and pull requests that
add different modules don't conflict on the list. A binding with submodules is a `<name>/mod.rs`
(next to a `#[path]`ed `<name>.rs`, `mod x;` looks in `src/bind/`, not `src/bind/<name>/`); one
that needs a `#[cfg]` can't be in the directory.

Each generated `mod` has its absolute `#[path]` (an `include!`d file's `mod` looks next to it), so
the checkout's path lands in the bindings' panic locations: the builds that ship (`build.sh
--app`) remap it to a relative one. `ensydo-kernel`'s `lib.rs` keeps its hand-written list.

`cargo fmt` doesn't follow `include!`, so it would skip every binding: `dev/fmt.sh` runs rustfmt on
each `.rs` file instead (ci.yml's `rust-lint`, and `guardrails.sh` checks it fires).
