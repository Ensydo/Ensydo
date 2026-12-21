# No TypeScript core: the apps call the Rust kernel through @ensydo/kernel

eZLsZ4zG (DR-1 of the architecture review). Today every client ships the web app on the Rust kernel ([its decision](2026-12-15-every-client-ships-the-rust-kernel.md)), but through a swap: builds with `ENSYDO_CORE=rust` replace each `@ensydo/core` export with its port at build time ([crates/docs/wasm-shim.md](../../crates/docs/wasm-shim.md)). `packages/core` is still there as the fallback, the source of the types and the thing ~470 files import. This retires it.

- **No new TypeScript logic in `packages/core`.** A change to what the core does lands in `ensydo-kernel` (and its binding in `ensydo-wasm`). `packages/core` only shrinks from here on: ported code, tests that move, and shell code that moves out.
  **Why:** every line added there has to be ported again, and the shim gate (`pass-share.ts`) already makes a core change land with its port. Doing the change in Rust once is cheaper than doing it twice.
- **The apps import `@ensydo/kernel` (`packages/kernel`), a generated, typed package over ensydo-wasm.** `dev/gen.ts` writes one entry point per core entry point (`.`, `./protocol`, `./calendar`, …). Each has the same value names and types the apps import today, so moving an app module is an import rewrite and nothing else. `src/runtime.ts` loads the WASM (`src/load.ts`: the checkout's build in Node, the embedded one in the CLI's bundle) and gives each export the kernel's port. The generated files sort every export into four groups: on the kernel, the shell's, not ported yet, and data. Those groups are the work list, and `gen.ts --check` (ci.yml `shim`) keeps them true.
  **Why:** the swap hides which code runs where, and only works for builds that run its plugin. A real package is visible in every import, needs no build trick, and types the apps against what they actually call.
- **What the target package holds, and where the rest goes.** `@ensydo/kernel` holds the ports, the loader, types-only declarations, constants, and the error classes the WASM throws (`installErrors`). Nothing in it is logic. The shell's TypeScript moves out of the core:
  - `packages/client` gets libsodium's loading, `MemoryStorage` and the storage helpers, the calendar fetch, and the host (clock, random bytes, time zone).
  - The web app gets the backup's zip (fflate), `pauseForPage`, and the service worker's reminder key.
  - A test-support entry point gets `FakeServer`, `storage-cases`, `test-world` and `fuzz`.

  **Why:** the line between kernel and shell is the one `plugin.ts` `SHELL` already draws: the platform's part (I/O, the page's scheduler, libsodium's loading) stays in the language of the platform.

- **Migration order:**
  1. The package and a first slice: the CLI's `view.ts` imports `@ensydo/kernel`. The swap keeps working for everything else and leaves the package's own imports of the core alone.
  2. A codemod rewrites every `@ensydo/core` import in `apps/` and `packages/` to `@ensydo/kernel`, at the same subpath and with the same names. In the same step, the WASM becomes an input of every build: the web's loader (today's `shim/browser.ts`) moves into the package under a `browser` condition, and `pnpm dev`, `pnpm check` and the web's unit tests build or download it.
  3. The last ports: the 12 functions `gen.ts` lists as not ported (`wire.ts`, `calendar-fetch.ts`'s request and size check, `formatUuid`, `loginKeysWith`, `reminderTokenWith`, the stored reminder keys), plus `rejoinMoved`, which the WASM calls back into TS today. In parallel, the shell moves out as listed above.
  4. Types: the core's declarations are emitted once into the package (`tsc --emitDeclarationOnly`) and kept there. Over time they are generated from the Rust types with tsify.
  5. Delete `packages/core`, the swap (`plugin.ts`, `esbuild.ts`, `browser.ts`, `runtime.ts`), `ENSYDO_CORE`, the package's TS fallback and the CLI's `data-check`, which compares the kernel to the TS core.

  **Why:** the order keeps `main` releasable at every step. The codemod is mechanical because the names and types already match. Porting goes on behind a single package, and the core is deleted only once nothing imports it.

- **The shim's tests are the safety net, and they move with the code.** Until step 5, every counted core test passes on Rust (`pass-share.ts`, ci.yml `shim`, 1423/1423 when this was written), and the package's own tests run on the kernel (`ENSYDO_KERNEL_TEST=required`). In step 5, the ported test files (`shim/ported/`) move to `packages/kernel` and import from it. They then test the kernel directly, and the pass-share gate turns into those tests passing. The test files of what stays TS (`shim/not-kernel/`) move with the shell code they test. The `e2e-rust` jobs become the e2e.
  **Why:** 1,400 tests written against the TS core pin down its behaviour. Moving them keeps that pin when the TS goes. Rewriting them in Rust first would cost more and would check the port against a copy of itself.
- **Until step 5, the package falls back to the core's TS when the checkout has no kernel build,** as the swap's builds do without `ENSYDO_CORE=rust`. CI's jobs that build the kernel set `ENSYDO_KERNEL_TEST=required`, so there a missing kernel fails instead of quietly running TS.
  **Why:** the WASM isn't an input of every job yet (step 2 makes it one). A fallback that CI can turn off lets the first slice land without first changing every job.
