# The core takes time, zone and randomness from its host

`packages/core` reads the time, the time zone and random bytes only through `src/host.ts`
(`currentTime`, `currentDate`, `timeZone`, `randomBytes`), never `Date.now()`, `new Date()`,
`crypto.getRandomValues` or libsodium's `randombytes_buf` itself. `setHost` swaps them; by default
they are the system's, so the apps behave as before.

- **One seam for all three.** **Why:** the Rust kernel takes the clock and randomness as inputs
  ([its guardrails](rust-core-guardrails.md)), and its shim runs the core's own tests against it
  (crates/AGENTS.md, "The WASM shim"). With one seam, a test can replay a run (a fixed clock,
  seeded bytes) on TS and on Rust alike, and the shim hands the Rust code the same values the TS
  would have read.
- **Enforced by ESLint** (`eslint.config.js`, packages/core). **Why:** a direct `Date.now()` in a
  new function would quietly make it unreplayable again.
- **The zone is named, not applied.** The TS date code keeps working in the process's zone (`TZ`,
  `Date`'s local methods), which `timeZone()` reports. **Why:** moving every local-time
  computation to an explicit zone is a rewrite of the date code; the Rust port takes the zone as
  an input instead, and the core's DST tests (vitest.config.ts) already run in several zones.
- **Not covered:** randomness libsodium draws inside a call (the header of
  `crypto_secretstream_*_init_push`), and the real time a network call waits for its timeout
  (`calendar-fetch.ts`, `sync/transport.ts`). **Why:** the first needs libsodium's own API (no
  hand-written crypto); the second is the shell's waiting, not the core's logic.
