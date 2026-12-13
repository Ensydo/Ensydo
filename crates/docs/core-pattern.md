# The core's pattern

How the shared Rust core is shaped: what goes in and out, how a feature is written, what every
shell must do, and how it's tested. It builds on [ADR 001](adr-001-core-pattern.md) (our own
pattern over Crux, storage as effects) and the gate 1 decisions: "our own pattern, but a clean
design", and **JSON for control plus one byte argument for all ciphertexts** at the boundary.
Task vXFa3XyD.

## In one picture

```
shell                                   core (pure, synchronous)
─────                                   ────────────────────────
event ──────────────── update(event) ──▶ feature.update ─┐
                                                         ├─▶ requests (id = waits for an answer)
answer(id) ─────────── answer(id, a) ──▶ feature.answer ─┘   + at most one render
render ◀── view() ──── the view model
```

The core never calls out, never waits and never reads a clock. Everything it needs comes in as an
event or an answer; everything it wants done goes out as a request. What a feature still has to
do once an answer comes is a value (its `Waiting` state), stored under the request's id.

## The crates

- **`ensydo-core`** (new): the pattern (`Core`, `Cx`, `Feature`), the effects, the features
  (`list`, `items`), and the test harness (`testing`). Depends on `ensydo-kernel` for the logic
  it calls (`LocalRecord`, later merge and sync) and on `serde` for its boundary types, nothing
  else. It doesn't encode anything.
- **`ensydo-kernel`** stays what it is: ported TS functions with byte parity, run by the shim.
  The core calls into it; the kernel knows nothing of events or effects. Keeping them apart keeps
  the kernel's rule (one module per TS module, fixtures from TS) clean, and the core's rules
  (below) its own.
- **`ensydo-core-web`** (wasm-bindgen) and **`ensydo-core-ffi`** (UniFFI): the only code that
  encodes. Each is a thin class with three methods over `Core`.
- **`ensydo-types` `parts`**: the boundary's encoding (JSON plus one byte buffer), used by both
  binding crates. It lives in `ensydo-types` because the ciphertext fields that it splits off are
  declared there, next to `wire` (the server's MessagePack).

## The public types

```rust
/// The id of a request the core waits on. Starts at 1; never reused while open.
#[serde(transparent)] pub struct RequestId(pub u32);

pub struct Request { pub id: Option<RequestId>, pub effect: Effect }

#[serde(tag = "effect")]
pub enum Effect {
    Storage(StorageOp),   // answered
    Sync(SyncOp),         // a notification: no id, no answer
    Render,               // a notification: read view(); at most one per call, last
}

#[serde(tag = "answer")]
pub enum Answer {
    Records { records: Vec<LocalRecord> },          // BySpace, Query
    Many { records: Vec<Option<LocalRecord>> },     // GetMany
    Put { conflicts: Vec<String> },                 // PutIfRev
    Failed { message: String },                     // any effect the shell couldn't do
}

#[serde(tag = "feature")]
pub enum Event { List(list::Event), Items(items::Event) }   // one line per feature

pub struct View { pub list: list::View, pub error: Option<String> }
```

On the wire (JSON), an event is `{"feature":"items","event":"complete","id":"a",…}`, a request
`{"id":3,"effect":{"effect":"storage","op":"getMany","ids":["a"]}}`, an answer
`{"answer":"many","records":[…]}`. Tags are camelCase, fields camelCase.

**Waiting states are values.** Each feature has a `Waiting` enum: the rest of its flow, as data.
The core keeps the open ones in `BTreeMap<RequestId, Waiting>` where

```rust
#[serde(tag = "feature")]
pub enum Waiting { List(list::Waiting), Items(items::Waiting) }   // one line per feature
```

`Core::waiting()` returns the map: a test compares it, a replay prints it.

## How a feature is written

A feature is a module with an `Event`, a `Waiting` and a zero-sized type implementing

```rust
pub trait Feature {
    type Event;
    type Waiting;
    fn update(event: Self::Event, cx: &mut Cx<'_, Self::Waiting>) -> Result<(), Failure>;
    fn answer(then: Self::Waiting, answer: Answer, cx: &mut Cx<'_, Self::Waiting>)
        -> Result<(), Failure>;
}

pub struct Cx<'a, W> { pub model: &'a mut Model, /* the core's out-box, private */ }
impl<W> Cx<'_, W> {
    pub fn ask(&mut self, effect: Effect, then: W) -> RequestId; // waits; `then` comes back
    pub fn tell(&mut self, effect: Effect);                      // a notification
    pub fn render(&mut self);                                    // the view changed
}
```

- **One state machine per feature.** Its states are its `Waiting` variants; its transitions are
  `answer`'s match on `(then, answer)`. A retry is a new `ask` with the attempt in the state
  (`Waiting::Write { attempt, .. }`).
- **Answers find their feature by id.** `ask` stores `then` wrapped in the core's `Waiting` under
  a fresh id (`Cx` holds the feature's wrapper, `fn(W) -> Waiting`, so a feature never names the
  core's enums). `Core::answer` removes the entry and calls that feature's `answer`.
- **Composition is two match arms per feature** in `core.rs` (one for its events, one for its
  answers) and one variant each in `Event` and `Waiting`. No feature sees another's events or
  states, so nothing grows into one big match.
- **State.** Features have no fields: the core has one `Model` with a field per feature that
  keeps state (`model.list`). A feature writes only its own field; it may read others', and
  changes another's only through that feature's functions (`items` calls `list::replace`).
  `View` is computed from `Model` on demand.
- **Inputs from outside** (time, HLC stamps, random bytes) come in events or answers, never
  read (crates/AGENTS.md "Deterministic").

## Errors without panics

The workspace lints forbid panics; errors are values of three kinds:

| Kind                         | Example                                                         | What happens                                                                                                            |
| ---------------------------- | --------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------- |
| The shell broke the contract | unknown or repeated id                                          | `Core::answer` returns `Err(AnswerError::Unknown(id))`; nothing changes                                                 |
| Bad input at the boundary    | JSON that isn't an `Event`, a byte marker past the buffer       | the binding returns an error (a JS `Error`, a Kotlin exception); the core never sees it                                 |
| A flow can't go on           | storage `Failed`, a missing record, an answer of the wrong kind | the feature returns `Err(Failure)`; the core puts its message in `View.error` and renders. That flow ends; others go on |

`Answer::records()`, `.many()`, `.put()` unpack the expected kind or return the `Failure`
(a `Failed` answer's message, or "wrong kind of answer"), so a feature writes
`let records = answer.many()?;` and stays flat. A feature that wants to ignore a stale failure
checks staleness before unpacking (`list` does).

## The driver contract (every shell)

1. **One call at a time.** `update`, `answer` and `view` never overlap; the core calls nothing
   back, so there's no re-entrancy. (Web: one JS thread and `&mut self`. Native: a `Mutex` in the
   binding.)
2. **Every request with an id gets exactly one answer**, a stale one too, and `failed` when the
   shell couldn't do it. Only the core knows what's stale; an unanswered request stays waiting
   (and a list keeps loading).
3. **Any order.** The requests of one batch may run concurrently, and answers may come back in
   any order, interleaved with new events. The core assumes nothing about order between ids.
4. **Notifications** (`id: null`): `render` means "read `view()` now"; it comes at most once per
   call, as the last request. `sync` goes to the shell's sync loop.
5. **Answers are checked by the core,** not trusted for shape: a wrong kind is a `Failure`, never
   a crash.
6. Dropping the core with requests open is fine; their answers just never arrive.

## Storage effects

`StorageOp` (tag `op`), from the ADR's table. The shell runs each in one transaction of its store
(Dexie on the web, SQLite on native).

| Op                                                                                                                           | Answer              | Built                    |
| ---------------------------------------------------------------------------------------------------------------------------- | ------------------- | ------------------------ |
| `BySpace { spaceId }`                                                                                                        | `Records`           | now                      |
| `GetMany { ids }` (missing as `null`)                                                                                        | `Many`              | now                      |
| `PutIfRev { rows: [{ baseRev, record }] }`: all or none, a row writes only if its stored `rev` (0 when missing) is `baseRev` | `Put { conflicts }` | now                      |
| `Query { index, … }` (`all`, `hot`, `cold`, `hotOf`, `childrenOf`, `coldChildren`, `dirty`, `pending`)                       | `Records`           | with their first feature |
| `Count { … }`, `Remove { ids }`, `RemoveIfRev { revs }`, `GetMeta`/`SetMeta`/`SetMetaIf`, `Clear`                            | as in the ADR       | with their first feature |

An op lands with the first feature that asks for it, so every op in the enum has a shell test.
`modify` stays read, compute, `PutIfRev`, re-read on a conflict, three tries (`items`).

## Encoding (binding crates only)

The core's types are plain serde; the core never serializes. The bindings speak **JSON plus one
byte buffer** in both directions:

```text
web:    update(json: string, bytes: Uint8Array): [json: string, bytes: Uint8Array]
        answer(id: number, json: string, bytes: Uint8Array): [string, Uint8Array]
        view(): string
native: fun update(json: String, bytes: ByteArray): Message      // Message(json, bytes)
        fun answer(id: UInt, json: String, bytes: ByteArray): Message
        fun view(): String
```

- **Bytes.** Every ciphertext (`ServerRecord.ciphertext`, today the only byte fields) is written
  into the buffer and appears in the JSON as `{"$bytes":[offset,length]}`. A shell does the same
  generically: a `JSON.stringify` replacer for `Uint8Array`, a reviver back (`subarray`, no copy);
  Kotlin likewise. Rust checks every offset and length against the buffer (an error, never a
  slice panic).
- **How.** `ensydo_types::parts::{to_parts, from_parts}` set a thread-local buffer for the length
  of one call; the ciphertext fields' serde hook (`#[serde(with = "parts::bytes")]`) writes and
  reads markers while it's set, and behaves exactly as `serde_bytes` otherwise, so MessagePack
  (`wire`) and the fixtures are unchanged. A thread-local because serde has no other way to hand
  context to a field inside derived types and internally tagged enums (which buffer their
  content); it's set and cleared by a guard around one call, never left behind.
- **Floats:** the workspace's `serde_json` gets `float_roundtrip` (and keeps `preserve_order`),
  so a payload's floats survive the core unchanged.
- **Typed later.** If a binding moves to typed values (UniFFI records, tsify), only that binding
  crate changes: the core's types are already typed. TS types from tsify come with the web
  shell's real integration; tsify's `js` and `json` features unify into `T | undefined` for
  nulls, so a tsify build for the boundary stays a separate crate from the shim's.

## The test harness

`ensydo_core::testing` (public, so a shell's recorded session can be replayed in Rust):

```rust
/// One input to the core: what a replay is made of (serde, so a shell can record it).
pub enum Step { Event(Event), Answer { id: RequestId, answer: Answer } }

/// What one step gave: its requests and the view after it.
pub struct Out { pub requests: Vec<Request>, pub view: View }

/// Runs `steps` on a fresh core; the same steps always give the same outs.
pub fn replay(steps: &[Step]) -> Result<Vec<Out>, AnswerError>;

/// An in-memory store that answers storage ops as the shells do (with `meddle`: another
/// writer bumps the rev before the next n writes).
pub struct MemoryStore { pub records: BTreeMap<String, LocalRecord>, pub meddle: u32 }

/// A shell in a test: sends an event, answers every request from its store until none is open,
/// and records every step and every effect.
pub struct Driver { pub core: Core, pub store: MemoryStore, pub steps: Vec<Step>, pub effects: Vec<Effect> }
impl Driver { pub fn run(&mut self, event: Event); }
```

A Rust test is "script in, requests and views out": drive with `Driver`, compare `effects`,
`core.view()`, `core.waiting()`; then `replay(&driver.steps)` must give the same requests and
views (R2's replayable core: a bug a shell recorded becomes a Rust test). The shells' tests
(vitest, JUnit) test only the binding and their store, with the same three scenarios each.

## The first feature: the trial slice

- `list`: `Event::Open { spaceId }` → `BySpace`, `Waiting::Items { spaceId }`; the answer for a
  list that's no longer open is dropped, its failure too.
- `items`: `Event::Complete { id, now, stamp }` → `GetMany` (`Waiting::Read { done, attempt }`)
  → `PutIfRev` (`Waiting::Write { done, attempt, record }`) → on success `list::replace`,
  `render`, `sync: pushSoon`; on a conflict read again, give up after three reads.
- Records are the kernel's `LocalRecord`, ciphertexts and all (the trial's opaque `pending` is
  gone).

## Not in this design

Sync as a state machine (its own slice; the ADR's escape hatch to Crux stays), the remaining
storage ops, tsify types, the native `rusqlite` shell.
