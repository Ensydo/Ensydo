# The core's pattern

How the Rust core talks to the apps, and how a feature is written in it. It replaces the trial
of [ADR 001](adr-001-core-pattern.md) (our own pattern over Crux, decided at gate 1). Task
vXFa3XyD.

## In one paragraph

The shell (web, Android, later iOS) sends the core an **event**. The core changes its model and
returns **requests**: effects it wants the shell to carry out. A request the core waits on has an
**id**; the shell carries it out and sends back an **answer** under that id. Whatever the core
waits for is stored under that id as a plain value, a **waiting state**, so a test can compare
it and a trace can replay it. The shell draws the **view**, which the core builds from its
model. There is no async runtime, no callback into the shell and no hidden state: four types go
in and out, and everything the core knows came in through them.

## Crates

| Crate                | What it holds                                                                                          |
| -------------------- | ------------------------------------------------------------------------------------------------------ |
| `ensydo-core`        | `Core`, the boundary types, the features, the trace and replay. Pure: no IO, no encoding, no `unsafe`. |
| `ensydo-core-wasm`   | The web binding (wasm-bindgen): `Core` as a JS class. Encoding lives here.                            |
| `ensydo-core-uniffi` | The native binding (UniFFI): `Core` as a Kotlin (and later Swift) object. Encoding lives here.        |

`ensydo-core` depends on `ensydo-kernel` (records, merge, keys); never the other way. The kernel
is a port of `packages/core` that must match TS byte for byte and runs under the WASM shim. The
core is new: it owns the app's flows (what used to be `await`s in the web app and in Kotlin), so
it has no TS twin to match, only behaviour. Keeping them apart keeps the parity rules and the
shim out of the core, and the flows out of the kernel.

## The boundary

```rust
pub struct Core { /* model, waiting, next id */ }

impl Core {
    pub fn new() -> Core;
    /// An event from the shell; returns the requests that follow.
    pub fn update(&mut self, event: Event) -> Vec<Request>;
    /// The answer to request `id`; returns the requests that follow.
    pub fn resolve(&mut self, id: RequestId, answer: Answer) -> Result<Vec<Request>, CoreError>;
    /// What the shell draws.
    pub fn view(&self) -> View;
    /// The open requests and what each waits for.
    pub fn waiting(&self) -> &BTreeMap<RequestId, Waiting>;
}

pub type RequestId = u32;
pub struct Request { pub id: Option<RequestId>, pub effect: Effect } // id None: a notification

pub enum Effect {
    Storage(StorageOp), // answered with Answer::Storage
    Sync(SyncOp),       // notification: there's something to push
    Render,             // notification: read view(); at most one per call, always last
}
pub enum Answer {
    Storage(StorageAnswer),
    Failed { message: String }, // the shell couldn't carry the effect out (quota, offline, …)
}

/// One variant per feature, holding that feature's own type.
pub enum Event   { List(list::Event),   Complete(complete::Event) }
pub enum Waiting { List(list::Waiting), Complete(complete::Waiting) }

pub enum CoreError {
    UnknownRequest { id: RequestId }, // answered twice, or never asked; nothing changes
    WrongAnswer { id: RequestId },    // e.g. a Put answer to a GetMany; the flow ends
}

pub struct View { space_id: Option<String>, items: Vec<ViewItem>, loading: bool, error: Option<ViewError> }
/// Codes with their values, so the shell words them in the user's language.
pub enum ViewError { NotStored { id }, KeptChanging { id }, Shell { message } }
```

All of them derive `serde`, which fixes one JSON shape (`tests/slice.rs`
`the_json_shapes_shells_switch_on` pins it). Every enum is tagged with its own field name, so
nested ones never collide, and a notification's `id` is written as `null`:

```json
{ "feature": "list", "event": "open", "spaceId": "s1" }
{ "id": 3, "effect": { "effect": "storage", "op": "getMany", "ids": ["a"] } }
{ "id": null, "effect": { "effect": "render" } }
{ "answer": "storage", "result": "put", "conflicts": ["a"] }
{ "answer": "failed", "message": "QuotaExceededError" }
{ "spaceId": "s1", "items": [{ "id": "a", "title": "A", "done": true }], "loading": false,
  "error": { "code": "keptChanging", "id": "a" } }
```

The core itself never encodes or decodes anything ([Encoding](#encoding)).

**Inputs, not reads.** The time, HLC stamps and every stored record arrive in events and answers.
The core reads no clock, no random source and no global (the crates' guardrails ban them). That
is what makes a trace replayable.

## A feature

A feature is one state machine: a module (`src/features/<name>.rs`) with its `Event` type, its
`Waiting` type and two functions over the shared `Model`:

```rust
pub fn update(model: &mut Model, event: Event, fx: &mut Effects<'_>);
pub fn resolve(model: &mut Model, waiting: Waiting, answer: Answer, fx: &mut Effects<'_>)
    -> Result<(), WrongAnswer>;

impl Effects<'_> {
    /// Asks the shell for `effect`; its answer comes back to `resolve` with `then`.
    pub fn ask(&mut self, effect: Effect, then: crate::Waiting);
    /// A notification (no answer).
    pub fn tell(&mut self, effect: Effect);
    /// The view changed. Call it freely: the shell gets one Render, last.
    pub fn render(&mut self);
}
pub struct WrongAnswer; // the answer doesn't fit what the flow waited for
```

`Effects` is one call's outbox: `ask` takes the next id no open request has (ids wrap after
`u32::MAX` and skip the open ones), keeps `then` under it, and queues the request. When the call
returns `Ok`, the core commits the new waiting states and sends the requests; on `Err` it sends
nothing of them. A feature never sees an id.

**Routing answers.** The core keeps one map, `RequestId → Waiting`. `resolve(id, answer)` takes
the entry out and matches its variant to the feature that asked (one arm per feature in
`core.rs`). An answer always reaches the flow that asked, and a second answer to the same id is
refused.

**Composing.** Features share the `Model`; each of its fields says which feature writes it.
Completing a task writes the record back into the open list's records, which the list's view
shows. A feature may also call another feature's public functions directly (`complete` uses the
`list` module's error); there's no event bus inside the core. Adding a feature touches four
lines outside its module: a variant in `Event`, a variant in `Waiting`, and its arms in
`Core::update` and `Core::resolve`. No trait, no macros, no `dyn`, no generics.

**Derived, not counted.** What can be read off the waiting map isn't stored twice: the view's
`loading` is "a read of the open list is waiting". A dropped flow can't leave a counter behind.

**Writes win over older reads.** Answers come in any order, so a list read that started before a
completion can arrive after it, with the old record. The list keeps whichever version of a
record has the higher `rev` (`records::newest`), and a completion written while the list is
still loading is kept until the read arrives.

### The slice's two features

- `list`: `Open { space_id }` → `Storage(BySpace)`, waiting `Read { space_id }`. The answer
  becomes the open list's tasks if that list is still the open one; otherwise it's dropped, a
  failure too.
- `complete`: `Complete { id, now, stamp }` → `GetMany [id]`, waiting `Read { task, attempt }`;
  then `PutIfRev` over the rev it read, waiting `Write { task, attempt, record }`; on a
  conflict read again, at most 3 reads, then `KeptChanging` in the view. A written task goes
  into the open list, then `Render` and `Sync(PushSoon)`.

## The driver contract

What every shell's loop must do (web: about 15 lines of TS; Kotlin the same):

1. **Answer every request that has an id, exactly once,** even when the answer can't matter any
   more (the user left the list). An unanswered request stays waiting, and so does what the view
   derives from it (`loading`). An exception while carrying an effect out is answered as
   `Answer::Failed`, never left unanswered. There is no cancelling: a list left while it's read
   still costs its read.
2. **Never answer a request without an id** (`Render`, `Sync`): they're notifications.
3. **Any order, any time.** Answers may come back in any order and interleaved with new events.
   Requests in one batch are independent; a flow that needs order waits for an answer before it
   asks the next thing. So the shell may run a batch's effects concurrently.
4. **Not re-entrant.** `update` and `resolve` take `&mut self`: one call at a time, never from
   inside another. A shell whose store answers synchronously queues the answer and calls
   `resolve` after the current call returned (the TS and Kotlin loops work through a queue).
   UniFFI's objects are shared, so the native binding holds the core behind a `Mutex`.
5. **One core, its own ids.** An answer goes to the core object that asked. After a reload (a
   new WASM instance, Android restarting the process) the shell drops the answers it still had
   for the old core.
6. **Stale answers** are the core's business: an answer for a list that's no longer open is
   accepted and dropped. Only a mistake of the shell's is a `CoreError`; the shell logs it and
   reads the view, which may show the ended flow's error.
7. **Render** comes last in a batch, at most once: read `view()` after handling the batch.

## Errors without panics

- The crates' lints deny `unwrap`, `expect`, `panic!`, indexing and the rest (`crates/AGENTS.md`).
- Failures of the world (a missing record, a full disk, a task that keeps changing) are model
  state: they end in the view as a `ViewError` code, never in `Err`. The shell translates them.
- Mistakes of the shell's are `CoreError`. An unknown id changes nothing. For the wrong kind of
  answer, the feature's fallback arm puts an error in the view and returns `WrongAnswer`
  before asking for anything; the core drops the flow and returns the error. The fallback arm
  changes nothing else in the model.
- Messages never hold content: an error names a record by id, not by title.
- A binding adds its own error for what it decodes (bad JSON) and turns `CoreError` into a JS
  `Error` or a Kotlin exception.

## Storage effects

`StorageAdapter`'s async methods (`packages/core/src/sync/storage.ts`, ported as a trait in
`ensydo-kernel/src/sync/storage.rs`) become effects, each with one answer, each run by the shell
in one transaction of its store (Dexie on the web, SQLite on native). Records are the kernel's
`LocalRecord`. `modify(ids, fn)` becomes read, compute in the core, then a compare-and-set on
`rev`: [ADR 001](adr-001-core-pattern.md#the-storage-boundary) explains why.

```rust
pub enum StorageOp {
    BySpace { space_id: String },        // → Records
    GetMany { ids: Vec<String> },        // → Many (None for missing)
    PutIfRev { rows: Vec<PutRow> },      // → Put { conflicts }; all rows or none
    // Not built yet; added by the feature that first needs it:
    // Query { index: Index },            // → Records (all, listRecords, hot, cold, childrenOf, dirty, pending, …)
    // Count { index: Index },            // → Count
    // Remove { ids },                    // → Done
    // RemoveIfRev { revs },              // → Removed { changed }
    // GetMeta { key }, SetMeta { key, value }, SetMetaIf { key, expected, value }, // → Meta, Done, Put
    // Clear,                             // → Done
}
pub struct PutRow { pub base_rev: u64, pub record: LocalRecord }

pub enum StorageAnswer {
    Records { records: Vec<LocalRecord> },
    Many { records: Vec<Option<LocalRecord>> },
    Put { conflicts: Vec<String> }, // the ids whose stored rev (0 when missing) wasn't base_rev
}
```

An op enters the enum with the first feature that uses it, so no shell implements an effect
nothing asks for.

## Encoding

The core's API is typed Rust values. Encoding is the binding crates' job: today both bindings
take and return JSON strings (`serde_json`, the derives' shape), as the trial did. If the
decision goes to typed bindings, `ensydo-core-uniffi` exports UniFFI records and
`ensydo-core-wasm` tsify types instead, and the core doesn't change. One known gap is the
binding's to settle: bytes (a `LocalRecord`'s `pending` ciphertext) have no JSON form agreed
with the shells yet. Until then the shells keep their own `pending` and send `null`.

## Tests, traces and replays

Every test of the logic is in Rust, and has one shape: inputs in, requests and views out.

```rust
pub enum Input { Event(Event), Answer { id: RequestId, answer: Answer } }
pub struct Step { pub input: Input, pub output: Result<Vec<Request>, CoreError>, pub view: View }

impl Core { pub fn step(&mut self, input: Input) -> Step; } // update or resolve, then view
/// Runs inputs through a fresh core.
pub fn run(inputs: impl IntoIterator<Item = Input>) -> Vec<Step>;
/// Runs a trace's inputs again: Err(Divergence { index, expected, got }) at the first step
/// whose output or view differs.
pub fn replay(trace: &[Step]) -> Result<(), Divergence>;
```

- **Unit tests** script inputs and compare requests, views and the waiting map
  (`ensydo-core/tests/slice.rs`).
- **Traces** serialize. Every host input arrives as an `Input` (the same seam R2 cut into the TS
  core for the shim: clock, zone and randomness are passed in), so a trace is a complete
  recording, and `replay` reproduces it. Traces hold decrypted records, so they're for tests and
  developer builds only, never a log; a redacted form for bug reports comes when one is needed.
- **Shell tests** (vitest for `ensydo-core-wasm`, a JVM test for `ensydo-core-uniffi`) test only
  the binding and the shell's half of storage: their stores answer the effects.

## What isn't decided here

- **The sync engine.** R4 ported it as `async` code over the `StorageAdapter`, `Transport` and
  `Shell` traits (`ensydo-kernel/src/sync/`), which call back into the shell mid-flow (the
  clock, random nonces, status). It joins the core in phase 2 as one feature. Either its steps
  become waiting states, or its async code is hosted behind a feature whose storage and
  transport calls become requests (polled when their answer arrives; the waiting state is then
  a step name, not the whole flow). Randomness mid-flow then comes from a CSPRNG the shell seeds
  through an event. The boundary above is the same either way; the sync task decides, after
  spiking one path (push).
- **The HLC** moves into the core with the sync engine. Until then the shell passes the stamp.
- **Starting up**: keys, device and lock state come in through an event of their own with the
  first feature that needs them; key material stays out of `Debug` and traces.
- **Where the core runs on the web** (a worker or the main thread) and **partial views** for big
  lists: `view()` returns the whole view for now. The numbers are in the pull request.
- **Dismissing errors**: a new `Open` clears the error; a dismiss event comes with the UI.
