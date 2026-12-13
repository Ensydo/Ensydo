# ADR 001: the core's pattern, and the storage boundary

Status: **proposed**, for the user's decision at gate 1. Task Y9HvoUel (R3).

## Recommendation

**Use our own pattern, not Crux.** Shape the core the way Crux does: events in, effect requests
out, answers back in, a view model. But write it ourselves, in about 150 lines, without
depending on `crux_core`.

Why, in plain words:

- **The shells can't tell the two apart.** Both versions of the trial expose the same boundary:
  JSON events, requests with ids, answers. The TS test and the Kotlin test drive both with the
  same code. The boundary is what costs the shells work, and Crux doesn't make it any easier.
- **Ours is smaller and faster.** The web build is 26 % smaller gzipped (59 KB vs 80 KB), a call
  takes about 6 µs against 10, and `crux_core` brings about 23 more crates.
- **Crux doesn't fit our guardrails as it comes.** Its macros pull in a second `syn`, which
  `deny.toml` refuses, so the trial writes its effect type by hand: the part of Crux that saves
  the most typing. Its runtime holds locks and `expect()`s on them. Its bridge depends on
  `bincode` 1, which is unmaintained. It is at 0.20 and its API has changed shape twice.
- **Our continuations are data.** In our pattern, the remaining steps of a feature are a value
  (`Waiting::Write { record, attempt }`, read with `OwnCore::waiting`). A test compares it
  and serializes it (`the_own_cores_waiting_states_are_values`), and a replay can record it
  (R2's replayable core). In Crux they are futures, which can't be inspected.

What it costs: flows with many steps (the sync engine: pull pages, merge, push batches, retry)
become explicit state machines rather than `async` code. If the sync port (R4, phase 2) shows
that this hurts, the switch to Crux stays cheap, because only the inside of the core changes and
the boundary stays the same. So the decision can be revisited.

**The storage boundary:** `StorageAdapter`'s 20 async methods become storage _effects_ that the
shell fulfils (Dexie on the web, SQLite on native). `modify(ids, fn)` becomes read, compute in
the core, then a **compare-and-set on `rev`** (`PutIfRev`). The full mapping is
[below](#the-storage-boundary). The web shell's test runs it against the real TS `MemoryStorage`;
the Kotlin shell's test runs it against a map.

## What was built

`crates/ensydo-trial` holds one slice, built twice with the same behaviour: open a list (read its
items from storage), complete a task (read the record, change it, write it with a
compare-and-set, read again on a conflict, give up after three tries), then ask the sync loop to
push.

|                                                       | Our pattern (`own.rs`) | Crux 0.20 (`crux.rs`)                                             |
| ----------------------------------------------------- | ---------------------- | ----------------------------------------------------------------- |
| Code (lines, no comments)                             | 158                    | 223 (89 of them are the hand-written effect type and id registry) |
| Shared logic and boundary                             | 74 + 99, used by both  |                                                                   |
| WASM, gzipped (raw), `wasm-budget.txt` probes         | **59,265** (161,995)   | 80,424 (233,413)                                                  |
| One call from JS (update or resolve, JSON in and out) | **5.6 µs**             | 10.0 µs                                                           |
| Open a 1,000-item list and read the view              | 3.1 ms                 | 3.2 ms                                                            |
| Crates it adds                                        | 0                      | ~23 (futures, crossbeam, facet, bincode 1, …)                     |

The timings come from `crates/dev/trial-bench.mjs` (Node 22, median of runs on one machine);
they vary by machine, the ratio holds.

- `crates/ensydo-trial/tests/slice.rs`: both cores through 11 scenarios, which must give
  identical requests and views. The JSON boundary is pinned there too.
- `ensydo-trial-wasm` (wasm-bindgen) and `packages/core/src/rust-trial.test.ts` (vitest): the web
  shell. Its storage effects are answered by the TS `MemoryStorage`, and `PutIfRev` runs on
  `StorageAdapter.modify`.
- `ensydo-trial-uniffi` (UniFFI) and `ensydo-trial-uniffi/kotlin` (a JVM test through JNA): the
  native shell, with an in-memory store in Kotlin.
- CI (`rust.yml` `trial-web` and `trial-kotlin`, and `crates/dev/trial-*.sh` locally).

## Ergonomics on each shell

- **Web (wasm-bindgen):** one JS class per core, three methods, strings in and out, and a Rust
  error arrives as a JS `Error`. `#![forbid(unsafe_code)]` holds in the binding crate: the
  generated glue doesn't trip it. The driver loop is 15 lines. This is the same for both cores.
- **Kotlin (UniFFI 0.33):** one class per core, and a Rust error arrives as a Kotlin exception
  (`CoreException`). `#![forbid(unsafe_code)]` holds here too. The objects are shared (`Arc`),
  so each core sits behind a `Mutex`. The generated bindings come from `uniffi-bindgen`, run as
  a tool so its CLI dependencies stay out of `Cargo.lock`. Its macros still bring `syn` 2,
  allowed in `deny.toml` (build time only). This is the same for both cores.
- **Inside the core:** Crux lets a flow read top to bottom (`let r = ctx.request(..).await`).
  But only `update` may change the model, so every result comes back as an extra event
  (`Listed`, `Completed`, `Failed`): five events for a slice with two user actions. Ours keeps
  the result next to the state that waits for it.
- **JSON at the boundary** is a choice the trial makes for both. The other options: typed
  UniFFI records or `tsify` types (no parsing, but two generated type layers to keep in step),
  or Crux's bincode with generated types (the dependency we'd rather drop). JSON is fast enough
  (about 6 µs a call), readable in logs, and the shells already speak it.

## Testing story

Both cores are pure: a test is "send event, look at the requests, answer them, look at the
view", with no runtime and no mocks (`tests/slice.rs`). Crux adds nothing here that we need.
`crux_core::testing` would need its `testing` feature and gives roughly the same driver loop.
Ours has one extra: the waiting states are plain values, so a test can also check what a core
_waits for_ (`the_own_cores_waiting_states_are_values`), and `both_cores_answer_a_script_identically`
runs one script through both cores and compares every request, id included, and every view. The shells' tests (vitest, JUnit) only test the binding and the
storage half. The logic is tested once, in Rust.

## What each choice costs later

|                   | Our pattern                                                                         | Crux                                                                                     |
| ----------------- | ----------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------- |
| iOS               | UniFFI's Swift bindings from the same crate: a Swift copy of the Kotlin driver loop | The same through UniFFI. Crux's own Swift type generation needs its macros (see above)   |
| Electron          | The web WASM build as it is                                                         | The same                                                                                 |
| Browser extension | The same WASM in the MV3 service worker (`wasm-unsafe-eval` in its CSP)             | The same, 21 KB more gzipped                                                             |
| Upgrades          | Ours to change                                                                      | Crux is 0.x: Commands replaced Capabilities over 0.11–0.16. Each bump touches every flow |
| Long flows (sync) | Explicit state machines: more lines, every step visible                             | `async` blocks: fewer lines, steps hidden in futures                                     |
| Panics            | None (the guardrails apply to all of it)                                            | Its runtime `expect`s on poisoned locks and closed channels (only after another panic)   |

## The storage boundary

`packages/core/src/sync/storage.ts` `StorageAdapter`, method by method. Every operation is an
effect with one answer. The shell runs each in one transaction of its store: an IndexedDB
transaction through Dexie on the web, SQLite on native. The trial implements the first three
rows. The rest is the design for the kernel port.

| Today                                                                      | Effect                                                     | Answer                    | Notes                                                                              |
| -------------------------------------------------------------------------- | ---------------------------------------------------------- | ------------------------- | ---------------------------------------------------------------------------------- |
| `bySpace(spaceId)`                                                         | `BySpace { spaceId }`                                      | `Records`                 |                                                                                    |
| `get(id)`, `getMany(ids)`                                                  | `GetMany { ids }`                                          | `Many` (null for missing) | `get` is a one-ID `GetMany`                                                        |
| `modify(ids, fn)`                                                          | `GetMany`, then `PutIfRev { rows: [{ baseRev, record }] }` | `Put { conflicts }`       | All or none. A conflict means read again and recompute (3 tries). See below        |
| `all`, `listRecords`, `hot`, `cold`, `hotOf`, `childrenOf`, `coldChildren` | `Query { index, … }`, one variant each                     | `Records`                 | Each is an index the shell already keeps (Dexie indexes, SQLite generated columns) |
| `coldCount`                                                                | `Count { … }`                                              | `Count`                   |                                                                                    |
| `dirty()`, `pending()`                                                     | `Query { dirty }`, `Query { pending }`                     | `Records`                 | The outbox stays the `dirty` flag                                                  |
| `modifyInSteps(ids, fn, pause)`                                            | `PutIfRev` in parts of `MODIFY_PART`                       | `Put` per part            | The pause comes for free: between two effects the shell owns the thread            |
| `remove(ids)`                                                              | `Remove { ids }`                                           | `Done`                    |                                                                                    |
| `removeUnchanged(revs)`                                                    | `RemoveIfRev { revs }`                                     | `Removed { changed }`     | Already a compare-and-set                                                          |
| `getMeta`, `setMeta`                                                       | `GetMeta { key }`, `SetMeta { key, value }`                | `Meta`, `Done`            |                                                                                    |
| `updateMeta(key, fn)`                                                      | `GetMeta`, then `SetMetaIf { key, expected, value }`       | `Put { conflicts }`       | The same compare-and-set, keyed on the old value                                   |
| `clear()`                                                                  | `Clear`                                                    | `Done`                    |                                                                                    |

**Why compare-and-set rather than a transaction effect.** `modify` passes a closure that runs
inside the store's transaction. Across an FFI boundary that would mean holding the transaction
open while the core thinks. IndexedDB commits a transaction as soon as its code waits on
anything other than the database itself, so it can't stay open across a call into WASM that
returns a promise. On native it would hold a SQLite write lock across a round trip. With
`PutIfRev`, the core does its reading and computing outside any transaction, and the shell
writes all the rows or none in one short transaction. Each record's `rev` exists for exactly
this check already (`pushBatch` clears `dirty` only if `rev` is unchanged). A conflict costs one
re-read, and conflicts need two writers on one record at the same moment (two tabs, or sync
landing during an edit). The trial's tests cover it in Rust, TS and Kotlin.

**What stays in the shell:** the store, its indexes, and sealing records at rest (web
`DexieStorage` seals with the device's local key). Sealing may move into the core later, as
part of the crypto port. **What moves to the core:** every decision about which records to read
and what to write, including the merge (the kernel port).

**Native:** a small Rust shell crate on `rusqlite` (added to its `deny.toml` `wrappers`, since
the core may not use it) can answer the storage effects for Android, iOS and desktop alike, so
the SQLite code is written once. Kotlin and Swift then only pass on the effects they own (UI,
notifications, network). That is a phase 2 decision; the effect shape above works either way.

## Known gaps the kernel port has to close

- **Bytes don't cross as JSON.** A record's `pending` holds a ciphertext (`Uint8Array`). The
  trial treats it as opaque, and the shell keeps its own copy on write (`rust-trial.test.ts`
  tests this). The kernel needs a real encoding for bytes at the boundary (base64, or typed
  bindings).
- **Floats:** `serde_json` without `float_roundtrip` may write a non-integer one ULP off after
  the core rewrites a payload. The kernel's payload types (`ensydo-types`) decide this.
- **Every request with an id must be answered,** even a stale one: an unanswered request stays
  waiting, and the view keeps loading. The shells' driver loops do this.
- **Superseded lists:** a late answer for a list that is no longer open is dropped, its error
  too.

## Open questions for gate 1

1. Is the trade right: our pattern now, Crux only if the sync state machine turns out painful?
   (The conservative choice, taken here, is no new 0.x dependency in the kernel.)
2. JSON at the boundary for now, typed bindings later only where a profile shows a need?
3. Native storage: one Rust `rusqlite` shell for every native app, or each platform's own
   (Room, GRDB)?

The trial crates stay until this is decided. After that, the losing half is deleted and the
winning pattern moves into the kernel crate.
