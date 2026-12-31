# The core's pattern

How the Rust core talks to the apps, and how a feature is written in it. It replaces the trial
of [ADR 001](adr-001-core-pattern.md) (our own pattern over Crux, decided at gate 1). Task
vXFa3XyD. A parallel draft of the same task and its review contributed the read generation,
reviving bytes by field name, ids that are never 0 and the byte-marker encoding.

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
| `ensydo-core-wasm`   | The web binding (wasm-bindgen): `Core` as a JS class. Encodes with `ensydo_types::parts`.              |
| `ensydo-core-uniffi` | The native binding (UniFFI): `Core` as a Kotlin (and later Swift) object. The same encoding.           |

`ensydo-core` depends on `ensydo-kernel` (records, merge, keys); never the other way. The kernel
is a port of the former TS core that matches its bytes (the fixtures, and its tests on
`@ensydo/kernel`). The core is new: it owns the app's flows (what used to be `await`s in the web
app and in Kotlin), so it has no TS twin to match, only behaviour. Keeping them apart keeps the
parity rules and the kernel's WASM binding out of the core, and the flows out of the kernel.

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

pub type RequestId = u32; // never 0; an open id is never handed out again
pub struct Request { pub id: Option<RequestId>, pub effect: Effect } // id None: a notification

pub enum Effect {
    Storage(StorageOp), // answered with the Answer its op names
    Sync(SyncOp),       // notification: there's something to push
    Compute(ComputeOp), // heavy pure work for a worker thread (below); answered with Answer::Computed
    Render,             // notification: the web reads view(); at most one per call, always last
}
pub enum Answer {
    Records { records: Vec<LocalRecord> },      // to BySpace (later Query)
    Many { records: Vec<Option<LocalRecord>> }, // to GetMany: one per id, None when missing
    Put { conflicts: Vec<String> },             // to PutIfUnchanged: ids whose rev, seq or pending moved; none written then
    Failed { message: String }, // to anything: the shell couldn't carry it out (quota, offline, …)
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
{ "answer": "put", "conflicts": ["a"] }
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
  becomes the open list's tasks if it's for the current opening (`Read` carries a generation:
  opening s1, s2, s1 drops the first read of s1); otherwise it's dropped, a
  failure too.
- `complete`: `Complete { id, now, stamp }` → `GetMany [id]`, waiting `Read { task, attempt }`;
  then `PutIfUnchanged` over the rev and seq it read, waiting `Write { task, attempt, record }`; on a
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
5. **An answer the binding can't decode** (bad JSON, a marker outside the buffer) leaves its
   request open: answer the same id again, with `failed`.
6. **One core, its own ids.** An answer goes to the core object that asked. After a reload (a
   new WASM instance, Android restarting the process) the shell drops the answers it still had
   for the old core.
7. **Stale answers** are the core's business: an answer for a list that's no longer open is
   accepted and dropped. Only a mistake of the shell's is a `CoreError`; the shell logs it and
   reads the view, which may show the ended flow's error.
8. **Render** comes last in a batch, at most once: the web reads `view()` after handling the
   batch. The native binding has no `view()`: its shell draws only the screens (below), whose
   changes come as `effect: screens`.
9. **Compute off the main thread.** A `Compute` request is run with `compute` on a worker or a
   background dispatcher, never on the UI thread nor the core's own, and answered with its
   result (`failed` when abandoned). See "Heavy work off the core's thread".

## Errors without panics

- The crates' lints deny `unwrap`, `expect`, `panic!`, indexing and the rest (`crates/AGENTS.md`).
- Failures of the world (a missing record, a full disk, a task that keeps changing) are model
  state: they end in the view as a `ViewError` code, never in `Err`. The shell translates them.
- Mistakes of the shell's are `CoreError`. An unknown id changes nothing. For the wrong kind of
  answer, the feature's fallback arm puts an error in the view and returns `WrongAnswer`
  before asking for anything; the core drops the flow and returns the error. The fallback arm
  changes nothing else in the model.
- Messages never hold content: an error names a record by id, not by title.
- A binding adds its own errors for what it decodes and encodes and turns `CoreError` into a JS
  `Error` or a Kotlin exception, with a code a shell switches on: `decode` (answer the same id
  again with `failed`, rule 5), `unknownRequest` and `wrongAnswer` with the id (log it, read the
  view), `encode` (never in practice). On the web the `Error`'s message is that JSON
  (`{"error":"decode","message":…}`); in Kotlin each is a `CoreException` subclass.

## Storage effects

`StorageAdapter`'s async methods (`packages/kernel/src/shell/sync/storage.ts`, ported as a trait in
`ensydo-kernel/src/sync/storage.rs`) become effects, each with one answer, each run by the shell
in one transaction of its store (Dexie on the web, SQLite on native). Records are the kernel's
`LocalRecord`. `modify(ids, fn)` becomes read, compute in the core, then a compare-and-set
(`PutIfUnchanged`): [ADR 001](adr-001-core-pattern.md#the-storage-boundary) explains why. It
compares `rev` and `seq` both, because the engine's push acknowledgement and its merge into a
clean record change `seq` without bumping `rev`; checking `rev` alone would write over them. A
write that changes neither (only the pending queue) still slips through; the fix that closes it
for good is a counter the store bumps on every put, compared instead of both.

```rust
pub enum StorageOp {
    BySpace { space_id: String },        // → Records
    GetMany { ids: Vec<String> },        // → Many (None for missing)
    PutIfUnchanged { rows: Vec<PutRow> },      // → Put { conflicts }; all rows or none
    // Not built yet; added by the feature that first needs it:
    // Query { index: Index },            // → Records (all, listRecords, hot, cold, childrenOf, dirty, pending, …)
    // Count { index: Index },            // → Count
    // Remove { ids },                    // → Done
    // RemoveIfRev { revs },              // → Removed { changed }
    // GetMeta { key }, SetMeta { key, value }, SetMetaIf { key, expected, value }, // → Meta, Done, Put
    // Clear,                             // → Done
}
pub struct PutRow { pub base_rev: u64, pub base_seq: u64, pub base_pending_seq: Option<u64>, pub base_sent: Vec<String>, pub record: LocalRecord } // as read; 0 / none when missing
```

Answers are one flat enum (`Records`, `Many`, `Put`, `Failed`, more with new effects): a shell
switches on one field.

An op enters the enum with the first feature that uses it, so no shell implements an effect
nothing asks for.

On native the shell doesn't carry them out itself: `ensydo-store-sqlite` does, on SQLite
(`SqliteStore::answer`, each op one transaction), every row and meta value sealed with the
device's storage key, and Kotlin hands it each storage request as it came
(`SqliteStore.open(path, key, seed)`, then `SqliteStore.answer(json, bytes)` in
`ensydo-core-uniffi`, reads on a second connection: [a big pull](#a-big-pull-without-stale-screens)).
The app's driver calls `SqliteStore.carryOut(json, bytes)` instead, on a thread of the store's,
one request at a time in the order asked: the answer stays a Rust value (`Stored`) until
`Core.resolveStored(id, answer)` hands it to the core on the core's thread, so a large account's
every record (megabytes at start) neither goes through JSON and the JNI twice nor holds up the
events while SQLite reads and opens it (rule 3). The web keeps Dexie, and the Android app its own storage: the store is in
a developer build only, behind a dev flag (apps/android/README.md).

## Encoding

The core's API is typed Rust values and the core never encodes. Both bindings speak **JSON plus
one byte buffer**, in both directions (decided after a benchmark: 1,000 records with 1–4 KB
ciphertexts answer in 12 ms this way, against 50 ms as JSON with base64 and 25 ms as typed
values, which cross the boundary one field at a time):

```text
web:    update(json: string, bytes: Uint8Array): Message       // Message { json, bytes }
        resolve(id: number, json: string, bytes: Uint8Array): Message
        view(): string
native: fun update(json: String, bytes: ByteArray): Message
        fun resolve(id: UInt, json: String, bytes: ByteArray): Message
        fun screen(key: String): String?   // a shown screen's model; no flat view()
```

- **Bytes.** Every ciphertext (`ServerRecord.ciphertext`, so a `LocalRecord`'s `pending` too) is
  written into the buffer and appears in the JSON as `{"$bytes":[offset,length]}`. A shell does
  the same with a `JSON.stringify` replacer and a walk over the parsed JSON (Kotlin likewise). It
  revives **by field name** (`ciphertext`), never by shape, and never inside decrypted content
  (`payload`, `synced`): a payload that happens to hold a `ciphertext` or `$bytes` key stays
  text.
- **How.** `ensydo_types::parts::{to_parts, from_parts}`. The byte fields say
  `#[serde(with = "crate::parts::bytes")]`: inside a parts call they write and read markers
  through a buffer the call keeps in a thread-local (serde has no other way to reach one field
  deep inside derived types and internally tagged enums), set and cleared by a guard; outside
  one they behave exactly as `serde_bytes`, so MessagePack (`wire`) and the fixtures don't
  change. Rust checks every marker against the buffer: an error, never a panic. A nested parts
  call is an error.
- **Floats:** the workspace's `serde_json` has `float_roundtrip` (and `preserve_order`), so a
  payload's floats come back unchanged after the core rewrote it.
- **Numbers:** `rev` and `seq` are `u64`; JS reads them exactly up to 2^53.
- **TS types** come from tsify (`json` feature) with the web shell's real integration, in a crate
  of their own: tsify's `js` and `json` features would unify with ensydo-wasm's into
  `T | undefined` for nulls. **Native** moves to UniFFI records once the Kotlin and Swift shells
  grow, for the generated types, not for speed. Either way only the binding changes.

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
  core for its WASM binding: clock, zone and randomness are passed in), so a trace is a complete
  recording, and `replay` reproduces it. Traces hold decrypted records, so they're for tests and
  developer builds only, never a log; a redacted form for bug reports comes when one is needed.
- **Shell tests** (vitest for `ensydo-core-wasm`, a JVM test for `ensydo-core-uniffi`) test only
  the binding and the shell's half of storage: their stores answer the effects.

## Screens: the view models

A native app draws screens, not records: `ensydo-core/src/screens/` works out what Today, a list,
a task's card and quick add's preview show, as the web app works them out of its view
(`apps/web` stores over `view.ts` and `tasks.ts`, ported in the kernel). It is a feature like the
others, with two differences: its state holds the kernel's `ViewBuilder`, so it sits next to the
`Model` in `Core`, not in it; and it's behind the crate's `screens` feature, which the native
binding turns on (the web works its screens out in TS and would carry the view builder and quick
add's parser for nothing).

- `screens::Event::Start { now, zone, me, inboxName, language, weekStartsOn, email }` reads every record once
  (`StorageOp::All`) and builds the view. Again with a new user or zone. Before that it reads the
  models kept at the last `Keep` (the app went to the background: the shown screens' and
  Today's, as JSON in the store's sealed meta, `keptScreens`), and a shown screen shows its kept
  model until every record is read, when they're worked out again (one that comes out the same
  isn't told). Kept models are taken only for the same day, zone, user, language and kept
  shape (`SHAPE`, raised when a model's meaning changes); a model over 256 KB isn't kept, nor are
  the alarms and the Today widget's tasks (the phone acts on them, from its own copy, and what
  synced while the app was closed isn't in the last run's), and
  if every record can't be read the kept ones go back to loading (`screens/kept.rs`). The last
  spaces read that worked (`spaces`, the lists the user is in and their role in each) are kept
  with them, taken whatever the day or the models' shape but only for the same user (a start as
  someone else doesn't take them), so a cold start whose read of the stored spaces fails still
  knows which lists the user only watches. While that read fails (or what's stored doesn't
  parse: a sync is asked for, once until the screens start again or a read parses; a stored
  `""` is none, as the engine's `meta_list` reads it) the spaces are read again at each tick and
  on a refused write, and a write on a routine is refused (error code `not_known`) when its list isn't among
  the spaces known and either no good copy is known or the list has a record from the server
  (its list record's `seq` isn't 0: it may have been shared with the user since, as a viewer;
  one made on this device that never synced, the kernel's `push_targets` `fresh`, is the
  user's). A check-in then writes nothing: its end is `nothing` with that error. The shell shows
  `not_known` on any routine write as "can't save this right now, try again shortly". With kept
  models the calendar files are read before every record, so the first Today worked out has
  their events. So a large account's cold start shows Today in milliseconds instead of after
  seconds of reading and opening every record.
- `Show { key }` / `Hide { key }` say what the shell draws (`ScreenKey`: `today`, `upcoming`,
  `calendar` with its month, `browse`, `archive` (its lists), `trash` (its lists and tasks), `list`, `view`, `task`, `search` with its query, `members` with its list, `quickEdit` with the dragged task's `id` (Quick edit's options, the ones it has greyed; `screens/quick_edit.rs`; letting go on one is the batch event `quick`), `bar` with the device's stored `slots`, the kinds the shell `opens` and its `recent` places with the one shown (`current`): the phone bar's four places, its picker and its slide strips, `screens/bar.rs`). The core keeps a
  model per shown key; a search is a new key per query, so the shell hides the old one as the
  query changes.
- A list's key carries its `look`, this device's choices for it (View options' grouping and
  sorting, the Completed chip), which the shell keeps per list as the web's `ensydo:list-looks`;
  unset, the list record's `view` applies, then the device's default for lists. A new choice is a
  new key, as a new query is. Grouped by section the model has `rows`; grouped any other way,
  `groups` (`arrange.ts`), each keyed by what its heading names (a day, a priority, a tag).
  The look's `filter` is the filter chips' choice for the session (`TaskFilter`: `tags` and
  `assignees` taken `in` or left `out`, `hiddenKinds`), which the shell doesn't keep with the
  rest: the model shows only the tasks that pass and the tasks they're inside of, and its
  `filters` say what each chip offers (Types' kinds, Assigned to's people, Tags' tags with counts)
  and says while chosen (`screens/list_filter.rs`). Its `query` is what's typed in the page
  filter (F, `fuzzy.ts`): every word, folded as the web's `fold` (NFD, marks off, lower case),
  in the title loosely (its letters in order) or in the description or a tag as written
  (`PageQuery`, checked against `fuzzyMatches` by `fixtures/page-filter.fixture.json`); it isn't
  a chip (`filters.active` leaves it out). Its `added` are the tasks added while filtering
  (`TaskFilter.added`): shown though they don't match, until the shell empties it as the filter
  changes; on their own they filter nothing. Today, Upcoming and the views take the look's `filter`
  too. A filtered list or view is laid out again on each change.
  The look's `view` also keeps the title lines (`lines`, 0 for all, 2 unset), the description
  (`notes`) and a board's cards (`cards`). The model's `options` say all of it as it applies
  (`lines` with the `lineChoices` offered, `notes`, `dirApplies` when the sort has a direction
  to choose, and `view`, which Use for new lists keeps as the look's `defaultView`),
  what Reset sets the look's `view` to (`reset`: the device's defaults when the list record has
  a `view` of its own, else absent, the look's `view` cleared), and `changed`, what differs
  from the device's defaults in View options' order (`sort`, `group`, `titleLines`,
  `description`, `boardDone`, `cards`; empty: Same as your defaults). With `notes` on, a row
  whose task has a description carries it in one line (`description`, `descriptionLine`);
  a board's rows don't carry it yet (there's no native board).
- `view` keys Anytime, Someday, a saved filter (`{"screen":"view","view":{"kind":"filter","id":…}}`)
  and a tag (`{"kind":"tag","tag":…}`: the open tasks with it or a tag inside it, by date), with a `look` as a list's (the web's `ensydo:view-config` and `ensydo:view-done`). Their model
  is `groups` across lists (by list until chosen; a filter ungrouped by date) and their completed
  tasks; a filter that picks by status offers no Completed chip, and one that's gone is missing.
- Records that change are read again (`GetMany`): after the core's own write (`Done` of a
  `write`, a completion) without being asked, and after `Changed { ids }` for a writer the core
  didn't see. After a sync or an open finishes, every record's id, `rev` and `seq` are compared
  (`Versions`, nothing decrypted) and only what moved or went is read (`GetMany`), keeping the
  models meanwhile: the engine also removes records without naming them (a list left, a purge).
  An older read never replaces a newer record (by `rev` and `seq`, as the compare-and-set);
  changes during the first read are read after it. A failed read isn't retried: the next change,
  sync or `Start` reads again.
- Whenever a shown screen's model changed, the core tells `{"effect":"screens","changed":[keys]}`
  (a notification); the shell reads each with `Core::screen(key)` (the native binding's
  `screen(json)`). Unchanged models aren't told. Before the first read a shown screen is
  `{"screen":"loading"}`, and a list or task that isn't there `{"screen":"missing"}`.
- Where a screen lives: each screen's model and its working out in its own `screens/<name>.rs`;
  `screens/mod.rs` is their registry (`ScreenKey`, `Screen`, `Event`, which model a key is worked
  out to and which changes concern it), the rest beside it (`state.rs`: reading records and
  working shown screens out again; `update.rs`: the events and answers; `cx.rs`: the context;
  `people.rs`: whose people a screen shows). A new screen touches its own file and the registry.
- The readers a shell calls directly with JSON (quick add's preview, the When picker's reading
  and "Other…" reminder, a new task's card, the routine editor) are declared once in
  `screens/readers.rs` (`screen_readers!`): `ensydo-core-uniffi` makes its `Core` methods from it,
  and its `readers` test writes and checks the Android app's `core/CoreReaders.kt` (the
  `Driver`'s calls and the `ScreenSource`'s). A new reader is a `Core` method and an entry there.
- A long screen (a list, Anytime, Someday, a saved filter, Upcoming, an area's page, Today, Notes; `screens/window.rs`) is published by
  its window once the shell asked for one with `Window { key, from, to }` (which moves it and
  tells the screen changed; until then, and for other screens, the whole model): the model
  without its rows, groups, parts or completed tasks, plus `count` (every item: headings and
  rows, in the order the shell draws them), `from` and the `items` in the window (a list's
  `{"head":{…PartHead}}` and `{"row":…}`, a view's `{"group":…}`, `{"task":…}` and
  `{"done":{"count"}}`, Upcoming's pinned `{"group":…}`, its groups' `{"day":{"kind","date","days"}}`
  and `{"task":…}`, its completed tasks only counted; an area's `{"sublist":{"id","name","icon","color","open"}}`
  per list and `{"row":…}`; Today's pinned `{"group":…}`, `{"heading":{"name":"overdue"}}`, each
  list's `{"todayList":{"listId","name","icon","color","inbox"}}`, `{"heading":{"name":"evening"}}`
  and `{"done":{"count"}}`, each with its `{"task":…}` rows, its routines and events in the head;
  Notes' `{"group":…}` and `{"note":…}`). `Screens::whole_reads` (uniffi `Core.wholeReads`)
  counts the long screens published whole because the shell gave them no window: each of those
  grows with the account (zQK6zDIE). The head's `parts` (each part's `key` for a list, heading, where its
  rows start among the items, how many and its heading's count) and `doneCount` let the shell lay
  out the whole screen and fill in the window's rows. A window may be asked before `Show`, so the
  first read is one; hiding the screen forgets it. `Core::screen` (the whole model) stays for
  tests and the CLI. A change to a list's tasks moves only their rows, in `rows` and `parts`,
  when the list is laid out plainly (by section, manual order, completed hidden) and the tasks
  stand alone (`screens/list_patch.rs`); else the list is laid out again. A view's (Anytime,
  Someday, a saved filter) the same, by any grouping but tag and any sort (`sortTasks`' order is
  a total one; `arrange::Sorter`), completed tasks not inline (`screens/views_patch.rs`); what it
  picks from each list is kept and only the touched tasks picked again (`views::patch_picks`).
  Upcoming's the same, its groups by day and its order by date (`screens/upcoming_patch.rs`,
  `today::DateSort`, the layout's own comparison).
  Either way rows are kept per task and day (`screens/row.rs`). A row's title carries its links
  as `titleLinks` (UTF-16 `from`/`to`, the text, the URL, and for a link to a task its `task`
  code and whether it is `bare`), found as the web's `titleParts` finds them
  (`markdown::title_links`); a read whose rows link to tasks carries `linkedTasks` (each linked
  task's title and state), and each shown screen keeps the set of tasks its read links to, so a
  change to a linked task tells that screen alone (`screens/title_links.rs`). The same way a read
  carries `rowPeople`: who its rows are assigned to, by id, as the card's `assignee` has them (a
  row itself says only the id), and a profile that changes tells the screens that show it.
  `rowGone` has, by person, the lists they're known to have left: their tasks there show nobody
  (`screens/row_people.rs`; the core asks for the people of each shared list with a task assigned
  to someone else, again when a pull says they changed). The card's title
  field, edited as it's shown, asks for its links as it is typed (`title_links`, uniffi
  `markdown.rs`, the same shape) and rewrites one through `title_replace_link`; the card's
  `linked` holds the tasks its title links to as well as its notes'. A row says where its task
  lives as `TaskRow.svelte` does after its facts (6mdGTUh4): `listMark` (`{icon,color,inbox}`,
  search's `ListMark`), `area` where `areaLabel` says one (`{"kind":"named","name"}`,
  `{"kind":"sharedWithYou"}` or `{"kind":"default"}`, the shell words those two; `listName` when
  the label names the list otherwise, "Beds › Roses"), and `sectionName` (`sectionNameOf`: not
  for a pinned task; empty for an untitled section) on screens not grouped by section, not on a
  list's sections or a board's cards, nor in search. The lists' looks and labels are worked out
  once per view and spaces (`row::Looks`, kept in the row cache until more than tasks change or
  the spaces are read again), not per row; rows made without the screens' cache (`task_row`, the
  card's subtasks, Notes) leave the three out. **Tested** by
  `tests/screens_window.rs`, `tests/screens_list_patch.rs` and `tests/screens_view_patch.rs`
  (random changes, compared with a fresh layout, Upcoming's too);
  `tests/screens_title_links.rs`; `tests/screens_scale.rs` times a change at 2,000 and 20,000 tasks,
  with and without links in titles, checks that opening a card's people, closing the card, the bar
  and Browse or Today shown again cost the same at both, and holds each screen that crosses the bridge (Today,
  Upcoming, Browse, Search, Anytime, Someday, Notes, the month) under a cap of bytes on an account
  dense where it looks, at both sizes (its numbers also feed the nightly performance guard,
  `.github/workflows/perf.yml`)
  ([decision](../../docs/decisions/2026-12-16-a-long-native-screen-is-read-by-windows.md)).
- `Tick { now }` moves the clock; the screens are worked out again when the date changed (Today's
  `nextDayAt`), a calendar changed, one of Today's events ended (`events.nextChangeAt`), a row of
  the Reminders tool moved (its `nextChangeAt`), the next alarm came (the alarms'), a note turned a week old (the Notes view's) or
  a task card's evening chips lost an hour (the card's `nextChangeAt`). The clock moves only by
  `Tick`, so the shell sends `tick` before showing a screen that reads it after a while unseen
  (the Reminders tool, the Notes view, a task card).
- Quick add is a plain call (`Core::quick_add`, the binding's `quick_add(json)`): it runs per
  keystroke and needs nothing from storage. So is a date typed into the When picker
  (`Core::when_text`, `when_text(json)`: the reading under the field); the `when` feature's
  `typed` edit reads the same text again when it writes. So is the When picker's "Other…" reminder
  (`Core::reminder_other`, `reminder_other(json)`, `screens/reminder_other.rs`): the wheel's
  columns for the date, the offset its position stands for, when that fires and whether it may
  be added; the `when` feature's reminder edit adds it.
- The routine editor is a plain call too (`Core::routine_editor`, the binding's
  `routine_editor(json)`, `screens/routine_editor.rs`): `{"op":"start","id":…,"now":…}` opens a
  routine's draft (or a new one's, `id` null), and `{"op":"change","draft":…,"change":…}` applies a
  tap by the web's rules (`routine-editor.ts`: a switch of kind keeps how often where it can, how
  much stays within a check-in). A new one's start may carry `given` (a name, icon, colour and how
  often, or a task's `repeat`, which the core turns into how often as far as a routine can say it).
  The shell keeps the draft while the editor is open (the name and
  description as typed) and draws what comes back: every row's words, the presets, Custom…'s panel.
- The saved filter editor works the same way (`Core::filter_editor`, `screens/filter_editor.rs`):
  a start, a change per tap, and the draft goes to the lists feature's `saveFilter`, which keeps
  the rules a newer version wrote.
- Search reads typed words as the dialog's chips (`#tag`, `in:list`, `@me`, `is:open`); with
  nothing typed it shows recent tasks and the tags, with counts of what's hidden. Its matches are
  UTF-16 ranges, as Kotlin and JS strings count. Each letter typed is a new key (a new screen):
  each task's folded text is kept beside its row (`row::Rows::text`, forgotten with it), so a
  letter only matches; it still walks every task (tags, matching, ranking).
- Nothing the app reads at frame rate waits for the core. The native binding runs the core on a
  thread of its own and queues calls there without holding a lock while one runs; after each step
  it publishes the shown models (as JSON) and quick add's source (the view, shared) as immutable
  snapshots, and `screen(json)`, `quickAdd(json)`, `whenText(json)` and `reminderOther(json)` read those on the caller's thread. So a long
  step, such as a big sync page being applied, never holds up a frame (a test holds the core's
  thread and reads). `update` and `resolve` wait for their step: call them off the main thread.
  Changes are told per batch, not per record: a sync page arrives as one `received` per part
  of its merge and is read again part by part
  ([a big pull](#a-big-pull-without-stale-screens)).
- A shared list's people (`members`, the share dialog's rows) come from the server: each time
  the screen is shown, as the dialog's `load()`, the core sends the sharing feature's `Members`
  itself and takes its answer; again after a flow changed the people (an invite, a role, a
  removal), and again after an answer that was on its way during such a change. Meanwhile it
  keeps its rows (`fetch`: `loading`, `ready`, `refreshing`, `failed`); one ask is on its way per
  list at a time, also when the screen is hidden and shown again. A failed ask (offline, or no
  open engine) has no rows and isn't repeated until the screen is shown again or a sync reached the server. The screen is
  told once per step, after the ask. Only the screens that read those people are worked out again
  (`Screens::refresh_only`), as closing the card (`cardTask`) does only those it kept the task in. The rows carry what the dialog decides (the role, "you",
  an agent, the name or the address, the avatar's colour and letters, the security code,
  whether Remove, Withdraw or Make owner is offered); names, letters and colours are checked
  against `fixtures/people.fixture.json`, which `apps/web/src/lib/rust-people-fixtures.test.ts`
  writes.
- Today's routines (`routines`) are the web's Routines strip: those the user takes part in that
  are due today (`todayRoutines`), skipped ones left out, the ones still to do first, with the
  day's ring and the progress beside the name as numbers. A chore that takes turns in a shared
  list shows only on its turn's taker's Today, among the list's people now: while Today is
  shown, the core asks for those lists' people as for a members screen (once per showing, kept
  while either needs them and through a new start); until they're known, the routine's own order of people decides, as
  on the web before its members are fetched. The week starts as the settings record's
  `weekStart` says ("mon", "sun"), else ("auto") as the shell's `weekStartsOn` (its region's;
  Monday when not given), as `format.svelte.ts` `weekStartsOn`. Checked against `fixtures/routines.fixture.json`, which
  `apps/web/src/lib/rust-routines-fixtures.test.ts` writes.
- Updates › For you (`{"screen":"updates","opened":…,"limit":…}`, `screens/updates.rs`) lists
  others' changes in the shared lists (spaces with more than one member) over the last week as
  the feed's cards (`screens/feed.rs`: a card per task or list and day, lines of one person's
  changes within an hour, what each says as a `said` the shell words), with the missed reminders
  above them. The kernel's `HistoryIndex` is built from every record when it's first shown and
  brought up to date with each record read while it shows (let go when it doesn't). What's seen is
  taken from the looked marks once per `opened`, so the dots stay while it's read; the shell sends
  the `updates` feature's `look` with the model's `look` (the spaces of what's new), which moves the
  looked and seen marks to where the device synced each (the engine's cursors).
- Activity (`{"screen":"activity","people":[…],"lists":[…],"kinds":[…],"query":…,"limit":…}`,
  `screens/activity.rs`) is every event of the same kept history (the user's own too), filtered by
  the key's people, lists (`area:<key>` takes in an area's lists), kinds (`filterKind`) and title
  words, as the feed's cards, a step of 60 events at a time; the model names the people and lists
  to choose from (the areas as the sidebar has them, `usedAreaGroups`) and which are chosen.
  Choosing a filter is a new key, as the web keeps them as the page's own state.
- The Routines page (`{"screen":"routines","look":{…}}`, `screens/routines_page.rs`) groups by
  category or by list as the web's page (`routine-groups.ts`), after the sidebar's switches,
  solos, kinds and Relevant today, which the shell keeps and passes in `look` with the lists the
  user doesn't own (the core doesn't know the spaces' roles yet; they also place a list the user
  doesn't own in Shared with you, last). Every group comes, empty or not; archived routines come
  apart, as rows with their name only. Each card carries numbers: the day's ring and progress,
  the streak, best, total, on-time share and rate, a chore's days until due, who did it last and
  whose turn it is (the people of every list with a chore taking turns are asked while the page
  is shown, whoever takes part), and the day states of the view in `look` (Table: the last 14
  days; Week: 7; Month: this month's, with the calendar's blanks on the page; Year: 53 whole
  weeks; Compact: none), so a view pays only for its own history. A routine's details
  (`{"screen":"routine","id":…}`, archived ones too) add this period's and this month's counts,
  Skip today, the minus and + Add beside today's ring (whether each is offered, and whether the
  minus is on, as `HabitDetail.svelte` decides), and a year of day states (53 whole weeks; the shell shows those
  that fit). Checked
  against `fixtures/routines-page.fixture.json`, which
  `apps/web/src/lib/rust-routines-page-fixtures.test.ts` writes.
- A routine's day (`{"screen":"routineDay","id":…,"date":…}`, `screens/routine_day.rs`) is what
  the sheets a check-in opens show (`RoutineAsk.svelte`): the Add sheet's amount, goal, step, +n
  steps and skip, which of its field, Skip this day and All it offers and which of its minus,
  plus and All are on; how far the day is from today
  and whether it's this year (for its title); the run a slip would end; on someone else's turn, whose it is and who's next;
  the list's people for "Who did it?" and whom the user's check-in is credited to. While it's
  shown, the people of its list are asked for any chore (whether the list is shared decides what a
  tap asks), as they are for the page's and the details' chores.
- A routine's month (`{"screen":"routineMonth","id":…,"month":"YYYY-MM"}`, no `month` for
  today's; `screens/routine_month.rs`) is the details' month calendar (`HabitHistory.svelte`
  `mode="month"`): the weekdays from the week's first day, the blanks before the 1st, each day's
  state, pie, whether it's today or ahead and whether its number goes on the fill, what a tap on
  it does (`dayTap`: it cycles, sent as the check-in's `day` tap, or it opens the day's Add sheet;
  none ahead or where the user doesn't take part), on a chore in a list whom each done day is
  credited to (`credits`, with the avatar), the months before and after (none after today's) and
  the hint under it. The shell words the month and the weekdays.
- A routine's Move sheet (`{"screen":"routineMove","id":…}`, `screens/routine_move.rs`) is the
  "In a list" way of `HabitMoveDialog.svelte`: the list it's in (none: Only me), the lists it can
  go into in the sidebar's order (`habits.svelte.ts` `lists`: not the Inbox, not archived, not one
  made for a routine, and not one the user only watches), each with its name as the sidebar shows
  it, whether the routine is in it now and whether others are in it; whether Only me is offered
  (it's shared now: others are in its list, or invited to it), its mode (`together`, `each`: the
  mode choice applies to every list, not to Only me) and whether the user only watches it. Roles
  and who's in a list come from the spaces the last pull stored (read while the sheet is shown,
  and again after a sync; a list no pull has seen is the user's own); while it's shown, the
  people of its own list are asked too (the invited count). The sheet's picks are the key's
  `pick` (`{"list":…|null,"mode":…}`; none: where it is, its mode): each list says whether it's
  picked, with `onlyMePicked`, `modeShown` (a list is picked) and `action`, what the button does
  (`none`: Move, off; `save`: only the mode changes; `moveTo` with the list's id and name;
  `moveToMe`).
- A routine's Share sheet, With people (`{"screen":"routineShare","id":…,"picks":[{"id":…}|{"email":…,"watches":true}],"mode":…}`,
  `screens/routine_share.rs`, the web's `routine-share.ts`: `sharePeople`, `planShare`, `ownList`,
  `emailId`) takes what the shell picked (no `picks`: the people of its list now, watchers as their
  role says; no `mode`: the one it has) and gives the people offered (the routine's list's people,
  then everyone in the user's shared lists, then the emails picked; each with name, email, avatar,
  `ticked`, `watches`, `inList`, `byEmail` and the `pick` ticking them puts in), the `picks` as it
  has them (what the shell's changes start from), the addresses ticked to invite `byEmail`, the way
  it `opens` (`list` for a routine in one of the user's lists, else `people`), the list it's in, whether its list is its own
  (`ownList`), the `plan` (`none`, `move` into a shared list with exactly those people, `members`
  changes to its own list, `new` list for the routine), who's `added` and `removed`, the `widen`
  offer (someone picked is in a list it's in but it isn't theirs: join all of that list, with the
  `names` of who joins), the
  `note` and `watchNote` under it (the web's `note()`: sentences by message, `loses`, `leaves`,
  `roleMoves`, `notInOne`/`notInMany`, `ownList`, `sees`, `seesNobody`, `doesNow`, `yours`,
  `stays`, `prefs`, `out`, `watch`, with their names; the shell words them), the
  button's `action` (`save`, `shareWith` with the count and one name, `moveTo` a list, `share`),
  whether the people are known yet (`ready`) and `canShare`. The people of its list and of each
  shared list are asked while it's shown: the shell shows a new key (other picks) before it hides
  the old one, so they stay.
- Delete account (`{"screen":"deleteAccount","picks":[{"list":…,"to":…|null}]}`,
  `screens/delete_account.rs`, the web's `delete-account.ts`: `ownedLists`, `pickOf`,
  `handovers`) gives the shared lists the user owns (from the spaces the last pull stored) that
  have someone to take them (not the user, not an agent), each with its name, its `heirs` (id and
  name) and who's picked (`to`: the first heir until the key's `picks` say, `null` deletes it for
  everyone), the `handovers` the account's `deleteAccount` sends as its `lists`, and how far the
  lists' people are (`fetch`, and `ready` once every list's are known: they're asked while it's
  shown).
- The Reminders tool (`{"screen":"reminders"}`, `screens/reminders.rs`) is the web's: the
  reminders of the last and the coming week from the records (`reminderTimeline`; a routine's
  missed ones are today's only), Missed one row per task or routine, newest first, with whether it was seen on some device and the bell's
  `unseen`; Coming up earliest first. `nextChangeAt` says when a row moves (one comes due, a
  missed one leaves the week, one comes into it, or midnight): the shell sends `tick` then, and the core works it out again.
  Marking seen is a write of a `reminderSeen` record; the screen follows it.
- The alarms (`{"screen":"alarms"}`, `screens/alarms.rs`) are what a native app fires itself:
  the same timeline from 12 hours back (what fired and still waits) to 35 days ahead
  (`REMINDER_HORIZON_DAYS`), routines, the streak reminder, tasks' start and deadline reminders
  and snoozes, each with its instant in the zone the core was given, its wall-clock time when
  it's floating (all but a snooze) and its subject. The shell keeps it shown while the core runs
  and arms its one alarm from it; its `nextChangeAt` is the first one still to come, and a `tick`
  then works it out from that moment. Its `nudges` are the daily overdue nudge's mornings over
  the same days (`nudge.rs` `nudges`, as the web's `native/snapshot.ts`), each with what's
  overdue then (counts, the first titles, the routines behind) for the shell to word
  (`nudge-text.ts`); lists the user only watches are left out. It's worked out again after any
  change but a write to a task without reminders, a snooze, a start or a deadline. Checked
  against the `alarms` and `nudges` of `fixtures/reminders.fixture.json`, which
  `apps/web/src/lib/rust-reminders-fixtures.test.ts` writes.
- A task's card also carries what its details decide: the When chip's day (`today`, `evening`,
  `tomorrow`) and tone (`late`, `now`), its section (none while pinned) and its list's sections,
  whether the user follows it, and per date the reminder chips to offer (the evening's next hours
  for a This Evening task today) and whether it's `full`; with evening chips, `nextChangeAt` is the next full hour. An archived or
  trashed list offers no sections (the web's `view.lists`). Checked against
  `fixtures/reminders.fixture.json`, which `apps/web/src/lib/rust-reminders-fixtures.test.ts`
  writes.
- Your week (`{"screen":"week"}`, with `"all":true` once the user asks for every waiting task;
  `screens/week.rs`, [why](../../docs/decisions/your-week-is-a-tab-of-the-archive.md)): `days`, how
  many tasks the user got done on each of the last seven, and `waiting`, the open ones at least a
  week past their date with how long that is (`count` and `unit`), the longest first. Move is the
  event `reschedule` with the task in `ids`, Let go is `wontDo`.
- The Notes view (`{"screen":"notes","look":{…}}`, `screens/notes.rs`) is the web's: every open
  note of every list that isn't archived (`noteTasks`), pinned first, then This week and Earlier
  by their last activity (`arrangeNotes`; Oldest first puts Earlier first), or as View options
  group them otherwise (list, tag, none). Each row carries its note's first three lines as plain
  text (`notePreview`). `nextChangeAt` is when the oldest of This week turns a week old. The
  note being edited in place keeps its slot on the web while open: that's the editor's to hold.
- A list's board (`{"screen":"board","id":…,"look":{…}}`, `screens/board.rs`, the same look as
  the list's) is the web's columns: by section, No section (only while it has cards or the list
  has no sections) and then every section, empty ones too, each in the dragged order or sorted on
  its own, pinned cards staying in their column; by a date, priority or tag (`BOARD_GROUPINGS`;
  `none` falls back to sections), the groups with cards and no pinned one (`arrange` with
  `unpinned`). A subtask is a card only apart from its open parent (`sectionGroups`). Each card
  carries its subtasks' rows. Completed tasks are only the Completed column's (`done`; the
  column shows unless the view's `done` is `hidden`, and with the chip on anyway); the shell
  keeps the column width, the cards' look, the habits column and the completed tasks not read
  yet. Areas' boards aren't here yet.
- A smart view's board (`{"screen":"smartBoard","of":{"kind":"today"|"upcoming"|"view","view":…},"look":{…}}`,
  `screens/smart_board.rs`, Sk7dTdLv; the view's own look) is the web's smart board: a column
  per group of the view's list layout, in its order, only those with cards (Today's: Pinned,
  Overdue, the day's groups, This Evening, `evening`; the others' as `arrange` makes them); the
  groupings are `SMART_BOARD_GROUPINGS` and an ungrouped view is by list (`options.group`, while
  `options.view` stays as stored). Each card carries its subtasks' rows (completed ones only
  while the chip is on). There's no Completed column: with the chip on, completed tasks are in
  the columns (`options.doneMode` is `section`, else `off`; `doneCount`, `offersDone`). Today's
  routines are its first column (`routines`); `today` and `nextDayAt` as Today's. The shell
  keeps the layout (`list` or `board`) in the view's look and watches this key in place of the
  view's while it's a board; the day's events above the columns aren't here yet.
- An area's page in the List layout is the area's list screen (`{"screen":"list","id":<area>}`,
  with `area: true`; `area::add_lists`), as the web's area page is `ListView` with
  `SublistSections` after it: the area's own tasks in the parts its view groups them into (they
  drag as a list's do: a `drop` on the area), its routines (`routines`), then a part per list of
  the area (`list:<id>`, head `{"kind":"sublist","id","name","icon","color"}`) in the sidebar's
  order (as `sidebarAreas` files them, with the stored roles; archived lists, the Inbox and lists
  the user only watches (a viewer, as `listedList`) left out), each with its open top-level tasks
  in the list's order (pinned ones keep their place), their subtasks under them (completed ones
  while the Completed chip shows them), then the Completed part. The filter and its chips take
  the lists' tasks too (as the web's `filterable`); no `drop` takes a list's part. An area's list
  screen is laid out anew on a change, never patched, and a task changing keeps it unless it is
  or was in the area or one of its lists. The older `{"screen":"area","id":…}` (the lists only,
  `screens/area.rs`) is no shell's page any more; an archived area's page has no lists, and it's
  `Missing` for anything but an area.
- Settings (`{"screen":"settings"}`, `screens/settings.rs`) is what the user's settings record
  says: every synced preference resolved as the web's `SyncedSettings` resolves it (the record's
  value, else its fallback) with `held`, the ones the record has, whatever their value (the
  shell's device copies, which hold before unlocking and are carried into the record once, stand
  in only for the others); the
  accent (`null`: the neutral one picked), the raw time, date and week-start formats (`auto` is
  the shell's to resolve with its locale); and the Tags page, every tag by name with its open
  tasks and its colour, picked or automatic. What lives on the device (theme, language, the
  bottom bar, sign-in, backups) stays with the shell. Checked against
  `fixtures/settings.fixture.json`, which `apps/web/src/lib/rust-settings-fixtures.test.ts`
  writes. A change is one event of the `settings` feature (`features/settings.rs`):
  `{"feature":"settings","event":"update","now":…,"changes":{…}}` merges the fields into the
  settings record (`updateSettings`, the record made on the first change; `null` is a value,
  e.g. the neutral accent). Its `Done` is `call: batch` with the record's id, so Settings reads
  it again. It also lists a native app's sections (`sections`) and the settings search finds
  (`search`, the rows the app has); searching is its own screen,
  `{"screen":"settingsSearch","query":"…","labels":{…},"sections":{…}}`, which takes the
  shell's words for those rows and sections and publishes the hits (`search.ts`
  `searchSettings`: settings, then sections, without case or accents) with the query they're for.
  Typing is a new key: hide the old one.
- The selection (`{"screen":"selection","ids":[…]}`, `screens/selection.rs`) is what the bulk
  bar shows for the tasks selected (the web's `SelectionBar` over `sel.pickedTasks`): those
  still there, their one list and their one priority if they share it, how many are open and
  whether all are pinned.
  The selection is the key: selecting another task is a new key (hide the old one), and the
  shell keeps one at a time, dropping it when the screen it was made on goes, as the web does.
  A row draws as selected when its id is in `ids`; only a change to a selected task works it
  out again.
  The bulk bar's Done, Delete, Date and Move, and the card's ✓ and the row's tick, go to the
  `batch` feature
  (`{"feature":"batch","event":"complete"|"reopen"|"wontDo"|"trash"|"restore"|"date"|"move","now":…,"ids":[…]}`,
  `features/batch.rs`): the kernel's `complete_item`, `trash_tree`, `update_items` and
  `move_tree` on each, as the web's `BatchActions` runs them. Reopen clears `completedAt` on the
  done ones (which ends a won't do). Restore (the Trash's) clears `deletedAt` on the trashed
  ones, each alone, with no Undo. WontDo closes them as the web's `wontDo` does: a done one
  only turns won't do, an open repeating one gives up this occurrence, or with `series: true`
  the whole series (its Undo and toast: `wontDo`). Move takes `listId`, `section`,
  and from the shell `notebook` (the list shows as one: tasks become notes) and `members`
  (assignees who aren't one are dropped). A row dragged on a list's page and let go goes as
  `{"event":"drop","id","listId","part","to"}`: `part` is the key of the shown part it landed
  in (`none` or `sec:<id>`) and `to` its place among that part's top-level tasks; the core
  reads the part from the list's shown screen and, as the web's drag `#dropped`, reorders
  (manual order), changes the section (subtasks along), unpins and reopens. Its `Done` (`call: batch`) names the records
  written, the copies a move to another list made among them, which the screens read again.
  Undo is the shell's.
  Tag (`"tag"`, `tag`, `add`) adds a tag to those without it (and room for it) or removes it
  from all in any spelling (`ontag`); Assign (`"assign"`, `assignee`, `null` unassigns) sets the
  assignee, and the kernel's write notes `assignedBy`. A card sends them with one id.
  Settings → Tags send RenameTag (`"renameTag"`, `from`, `to`: `to` cleaned as a tag; the tags
  inside it follow and onto one that exists they merge) and RemoveTag (`"removeTag"`, `tag`), on
  every task in storage (the long completed ones too, the web's `loadCold`); a rename moves the
  settings record's `tagColors` along. Each ends with a toast (`tagRenamed`, `tagRemoved`) and an
  Undo that puts the tags and colours back.
- The command palette (`{"screen":"commands","task":"…"}`, `screens/commands.rs`) is the web's
  `taskCommands` and `appCommands`, in their order: with a task open (not a note), Complete (or
  not done again), Won't do (not for one given up), Date Today, Tomorrow, Next week (`start`:
  `{"days":n}`, the next Monday after today) and No date (with a start), Duplicate, Priority 0 to
  3 and Move to every other list (not a routine's); then New task, Go to the Inbox, the smart
  views and tools (`HIDDEN_VIEWS`, Anytime and Someday, left out) and Settings. Facts only: the
  shell words each by its `kind`, finds them by their label and `words` (message names) with
  `fuzzy_matches`, and a task's sends the batch event it names on that task. Another task opened
  is a new key; only a change to that task works it out again.
- The tag sheet (`{"screen":"tagPicker","ids":[…],"query":"…","first":[…],"many":true}`,
  `screens/tag_picker.rs`) is the web's `TagSheet` for one task or the selection: every tag once
  with its colour, ticked when all the tasks have it, `count/total` when some do, and what a tap
  does (add, remove, or nothing for a task with `MAX_TAGS`); filtered by what's typed, with the
  new tag's name (`typed`) and whether it can be made. `first` is the screen's own `first` from
  when it opened, so the tags on then stay on top; `many` (the bulk bar's) never holds a tag back
  for a full task, which the batch skips. Typing is a new key; every tag in use is kept between
  keys and read again when a task's tags change. Batch Tag cleans its tag the same way (an empty
  one writes nothing).
- The members screen's `assignees` (members, not invitations) and `canAssign` (two or more) are
  whom a task of the list can be assigned to (`app.membersOf`): the shell's member picker.
- Making and changing lists goes to the `lists` feature
  (`{"feature":"lists","event":"create"|"edit"|"archive"|"trash"|"restore"|"duplicate"|"export","now":…}`,
  `features/lists.rs`), as the web's `ListActions` does for a list (not an area): Create
  (`name`, `icon` as stored, `color`, `board`) puts it after the user's other live lists, Edit
  sets what it's given of `name`, `icon` and `color` (`null` clears), Archive (`archived`) sets or clears
  `archivedAt`, Trash and Restore `deletedAt`; `duplicate` (`id`, `name` worded by the shell,
  `list_copy_name`) copies the list's look, sections and open tasks (the kernel's
  `duplicate_list`) right below it among the view's lists with its parent (the Inbox's copy at
  their end), with the `listDuplicated` toast (`of` the original, `count` copied, `left`:
  what stayed in the original, of `done`, `comments`, `files`, `assignees`) whose Undo trashes the copy.
  `export` (`id`, `kind` `json`|`csv`, the ⋯'s Export) reads the list's own space (every task:
  open, done long ago, trashed; `wholeList`, with its `parent` as the view has it) and writes it
  as the web's `export.ts` does (the kernel's `export`); it writes no record, and its `Done`
  carries `exported`: `{ kind, name, text }`, the kind asked, the file's name with its extension
  (the list's name file safe and the UTC date, `Work-2026-12-16.csv`) and what it holds (the CSV
  after its byte order mark), which the shell saves as UTF-8. Its every `Done`, a failed one too
  (`error`, no `exported`), names `export` (`json`|`csv`), so the shell knows the failure as the
  export's.
  Templates go there too (FBi7xRUQ, `features/lists/templates.rs`, as `ListActions` does):
  `saveTemplate` (`id`, `name` worded by the shell, and this device's `layout` and `view` for
  the list, missing: its record's) writes the list's `listContent` (base today) with that look as
  a template after the others, with the list's icon and the `templateSaved` toast whose Undo
  removes it; `renameTemplate` (`id`, `name`, trimmed, an empty or unchanged one writing
  nothing); `deleteTemplate` (`deletedAt`, purged after 30 days) with the `templateDeleted` toast
  whose Undo brings it back. A template's Use is `create` with `template`. Settings › Templates
  is the `templates` screen (`screens/templates.rs`): the live templates in order, each with its
  icon (and `storedIcon`, for `create`), its content's colour and its top-level task count.
  Its `Done` (`call: lists`) names the records written and the list Create or Duplicate `made`,
  which the shell opens. The list's screen carries its `icon` and `color` for Edit list. A section heading's ⋯ goes there too (`renameSection` with
  `id` and `name`, trimmed, an empty or unchanged one writing nothing; `moveSection` with `id` and
  `up`, which puts it between the next two of its list's live sections that way (in the view's
  order, one without an `order` last), nothing for the first up or the last down, which the
  list screen's section heads mark `first` and `last` so the ⋯ leaves those out; `addSection`
  with `list`, `name` (the shell's default, the web's `add_section`), `beside` and `before`, which
  writes a section between `beside` and its neighbour that way (a board column's ⋯ Add column
  left or right), else after the last, nothing on the Inbox or an area (the list screen's
  `canAddSection` says which, for the shell's menus), and names it in the
  `Done`'s `added` for the shell to open for renaming; `deleteSection` to the trash, `deletedAt`, its tasks staying in the list, with the `sectionDeleted` toast whose Undo brings it back).
  Areas go there too (ZqLVYZTM, `features/lists/areas.rs`, as `ListActions` does for an area):
  `createArea` (`name`, `icon`, `color`, and `personalName`, the user's "Personal" made first when
  they have no area of their own) puts it after the areas and comes back as `made`; an area's name,
  icon and colour are an `edit`; `moveArea` (`id`, `to`) moves it among the user's own areas in the
  sidebar's order; `moveToArea` (`id`, `area`, none for no area, `to`, none for after the lists right inside it or the loose ones) nests the
  list there as `nestList` does (a shared area gets its `parent` and its people, offline the next
  time; the user's own, their placement), then reorders the lists the sidebar shows there when the
  user owns or edits it. The web's question before a move that changes who sees the list
  (AreaMoveDialog) stays the shell's: a list screen's `moveTargets` (`browse::move_targets`, with the
  spaces stored at the last pull) are the areas its Move to area offers without that question, the
  one it shows in `here`. Browse groups by the stored roles too (a member's list outside an area is
  Shared with you, loose lists go to the first own area no one else is in); its areas carry `mine`
  (Archive and Delete), `movable` (`at` among the user's own, `moveArea`'s count, and `last`),
  `iconStored` and `color` for Edit area, and `inside`, the names of the lists inside, deep, for the
  question an area's Archive and Delete ask first; its lists carry `reach`, where Arrange may drag
  each (area-drag's `mayGo`: `own`, left out, anywhere but Shared with you; `others` anywhere;
  `stays` for a member's list shared through its area, or the user's own shared through a shared
  area) and `asks`, the shared areas a drop into would change who sees it (AreaMoveDialog, which the
  shell doesn't ask yet, so Arrange refuses them). A `createArea`'s Done says `madeArea`. `archive` and `trash` take `withLists`: an area's lists go
  along (`trash`: a list's lists inside, deep, and the toast's `inside`), else they leave the area
  first; an area taken out of the archive brings back its lists archived with it. Their Undo writes
  back each list's field; lists that left the area stay out, as on the web.
  Each area event reads every list record and this user's placements (no tasks) to work out the
  sidebar, so the shell sends it off its main thread, as every event.
- A reminder's buttons on a native notification go to the `reminder` feature
  (`{"feature":"reminder","event":"done"|"snooze"|"seen",…}`, `features/reminder.rs`), as the
  web's `native/queue.ts` applied what the Capacitor app queued: Done completes the task (a
  repeating one moves on, unless it's already past the alarm's `occ`) or checks the routine in
  once (`check_in_once`, in its turn among the routine's check-ins, so a tap at the same moment
  isn't lost); Snooze (`until: "short"|"morning"`) works out the end in the screens'
  zone, writes `snoozedUntil` and marks the reminder seen up to when it was due (`at`), not up
  to this device's clock; Seen marks the ones swiped away. Its
  `Done` (`call: reminder`) names the records written, the alarms read them again.
- The task card's When picker (`DueEditor.svelte`, `RepeatPanel.svelte`): the card's `picker`
  has its facts (the start it works from, Today as a draft for a task without one; the quick
  starts and deadlines; the deadline's countdown; the week's order; the repeat page's unit,
  days, ends and next line), which the shell words. A tap is one event of the `when` feature
  (`{"feature":"when","event":"edit","now":…,"id":…,"edit":"start"|"quick"|"time"|"deadline"|"someday"|"clear"|"repeat",…}`,
  `features/when.rs`): the change is worked out from the task as stored, as the picker hands
  its `onchange` (the draft's start brought along, "one reminder" kept across all day and
  timed, a rule on the month's last day moving the start there), and written as the card's
  `change` writes it (`itemChanges`, the automatic reminder, a new start ending a snooze). Its
  `Done` is `call: batch` with the task's id. Checked against `fixtures/when.fixture.json`,
  which `apps/web/src/lib/rust-when-fixtures.test.ts` writes.
- The task card's checklist (`checklist.svelte.ts`, `checklist.ts`): the card carries its open
  lines (`checklist`) and done ones (`checklistDone`), `checklistMode` and `checklistProgress`.
  A tap is one event of the `checklist` feature (`features/checklist.rs`):
  `{"feature":"checklist","event":"mode","now":…,"id":…,"on":…}` splits the notes' checkbox
  lines into lines after the others (`splitChecklist`) or puts the lines back at the end of the
  notes and deletes them (`joinChecklist`); `"add"` (`text`) adds a line after the others;
  `"tick"` (`line`, `done`) ticks one. `mode` carries the notes as the editor has them (`body`), so
  what was typed and not written yet is split too, and what they were written over (`was`), so a
  line another device wrote since stays. `checklistAllowed` is false on a note. Lines are written entry by entry (`update_checklist`),
  the notes and the mode as fields. Its `Done` is `call: batch` with the task's id.
- The task card's comments (`TaskComments.svelte`, `repo/comments.ts`, `repo/marks.ts`): each
  comment carries its author's `name` and `avatar`, `own` (the user's: its menu edits and
  deletes it), `unread` (its dot) and `code` (Copy link's `<server>/t/<card code>#c-<code>`,
  with the card's `code` from the screens' link index); the card carries `readUpTo`, the newest
  unread comment's time. The `comments` feature (`features/comments.rs`) writes them:
  `{"feature":"comments","event":"add","now":…,"taskId":…,"body":…}` sends one (Markdown,
  trimmed; a reply is just the next comment), `"edit"` (`id`, `body`) and `"delete"` (`id`) touch
  only the user's own, `"restore"` (`id`) is the delete toast's Undo (`deletedAt` back to null,
  as the web's), and `"markRead"` (`taskId`, `at`: the card's `readUpTo`) reads the task's
  comments up to `at` or now, whichever is later. Its `Done` is `call: batch` with the comment's
  id (or the read mark's). Files with a comment (uploads) aren't here yet. The unsent comment
  isn't a record: the screens keep it on the device, as the web's `comment-drafts.ts` does
  (`screens/comment_drafts.rs`, a sealed meta value per task, `commentDraft:<task id>`, read
  when its card is first shown once every record is read):
  `{"feature":"screens","event":"commentDraft","task":…,"body":…}` keeps one (blank: gone; one
  kept before its read came back is the one that counts), and the card's `draft` opens the
  field with it. A task moved to another list has a new ID: its draft is looked up under its
  `formerIds` too (not one that's a record here), its own ID's counting if one is stored, else
  the newest with words, and goes from under them once it's kept under the new one, sent or
  emptied. A cleared store (`Clear`) takes them along, and kept cards carry none. A link to a
  comment opened
  (`/t/<code>#c-<comment code>`) carries `comment` beside its `task` (the `link` reader's
  `LinkPlace`, and a note's link run): the card shows that comment, lit.
- External calendars (`screens/calendars.rs`; [docs/architecture/calendars.md](../../docs/architecture/calendars.md)):
  the shell only fetches (`Effect::Calendar(CalendarOp::Fetch)`, answered `Fetched`,
  `FetchFailed` or `Failed` when offline); the core decides when, tells `WakeAt` for the next
  due one, keeps the files sealed through its own storage ops (`Calendars`, `PutCalendar`,
  `TouchCalendar`, `RemoveCalendars`), and parses each file once per day and zone in its step.
  Today's model carries the day's `events`; `calendars` is Settings' screen.
- The calendar's month (`screens/calendar_page.rs`, `ScreenKey::Calendar { month }`, this month's
  without one): the web phone's Month (`CalendarPhone.svelte`), its whole weeks with each day's
  items in the web's order (deadlines, open tasks by priority, done ones, coming repeats, then
  timed ones by start), the bars of what covers whole days on their lines (the web's `spanBars`),
  and the layers Settings hides (`calendarHidden`). An event is declined when one of the user's
  own addresses declined it: the account's (`Start`'s `email`), the calendar's name or its feed's
  (the web's `Calendars.own`). Each month is a `Picker`, so a change to a
  task outside its weeks costs it nothing. The shell only fits it: as many chip lines as a row
  has room for, "+n" for the rest. A day carries at most `MOST_A_DAY` (12) items and bar lines;
  `more` counts the rest, for the "+n" (zQK6zDIE: a month hands the shell as much at any size). Checked against the web by `fixtures/calendar-month.fixture.json`
  (`apps/web/src/lib/rust-calendar-month-fixtures.test.ts`).
- Models hold facts, not words: dates with their distance in days, counts, ids. The shell words
  and colours them in the user's language.
- The zone comes from a database the core carries (jiff's bundled tzdb, the `tzdb` feature the
  native binding turns on), so a phone's dates and reminders don't depend on its own zone data.
  The web's build leaves it out (its zone is the host's `Intl`): there, every zone reads as UTC.

### Adding a task

Quick add's commit is an event (`features/add.rs`, behind `screens`):
`{"event":"add","input":<QuickAddInput>,"from":{"from":"today"|"upcoming"|"someday"|"notes"|"other"|"tag","tag":…|"list","id":…,"place":{"section":…}},"notebooks":[ids],"filter":{"tags":[…],"assignees":{"<user id>"|"none":"in"|"out"}}}`.
`filter` (optional, null when the page filter is off) is the page filter's picks
(`filter.svelte.ts` `TaskFilter`'s `tags` and `assignees`); the filter sits on top of whichever
screen `from` names.
`plan` makes of the text what the web's `NewTaskDraft.svelte` and the start of `addTask`
(`actions.svelte.ts`) do: the list (a typed `in:` list, else the one on screen, else the
Inbox), the section, the start the view gives (Today: today, Upcoming: tomorrow), the marks, the
tag of a tag view, then the filter's tags and person as `forNew` gives them (the person only into
the list on screen), note or task. Nothing to add tells `Done { call: add, id: null, error }` at
once. Otherwise the hosted engine runs it as a task, so its storage requests are the engine's
(`GetMany`, `PutIfUnchanged`); sent before an `Open`, it fails at once with "the engine isn't
open", and while the engine is opening it waits for it. Adds run first in first out (as the web's
`data.edit` queue): each waits until the one before it has written or failed, so adds in a row get
their order and are written in the order they were sent, whatever order the shell answers in. It
reads the default reminder from the settings record, picks the order at the list's end (from the
screens' view, else the list's records by `BySpace`; one add after another goes after the last
one, as `#ends`), and writes with the kernel's `create_item` (its id, HLC, key id and history).
Then `Done { call: add, id, error: null }` and `Sync(PushSoon)`; the screens read the new task
again. Fixtures: `ensydo-core/fixtures/add.fixture.json`, from the real `addTask`
(`apps/web/src/lib/workspace/rust-add-fixtures.test.ts`; after changing either:
`UPDATE_RUST_FIXTURES=1 pnpm vitest run rust-add` in `apps/web`, then `pnpm format`), checked by
`tests/add.rs`.

A task card's "Add a subtask" is the same feature's `subtask` event:
`{"feature":"add","event":"subtask","now":…,"parent":<task id>,"text":…}`. It is the web's
`TaskActions.addSubtask`: the text is read as quick add reads it, silently and with no lists (its
dates, repeat, deadline, tags and priority; with `"asWritten":true`, a suggested step that's kept,
nothing: it's the title word for word), and the new task goes under `parent`, in its list and
section, after its open subtasks (done ones don't count), with the automatic reminder. A parent
that isn't in the screens' view (gone, in the trash) or is a note, or a text that leaves no title,
adds nothing: `Done { call: batch, ids: [] }` at once. Otherwise it runs in the adds' queue; one
subtask after another goes after the last one added under that parent, though the view hasn't read
it yet. Then `Done { call: batch, ids: [<new id>] }` (the screens read it again, so the parent's
row shows its progress) and `Sync(PushSoon)`. Fixtures: `ensydo-core/fixtures/subtask.fixture.json`,
from the real `addSubtask` (`apps/web/src/lib/workspace/rust-subtask-fixtures.test.ts`;
`UPDATE_RUST_FIXTURES=1 pnpm vitest run rust-subtask`), checked by `tests/add.rs`.

### Checking a routine in

A check-in is an event too (`features/routine.rs`, behind `screens`):
`{"feature":"routine","event":"checkin","id":…,"date":…,"now":…,"tap":{"tap":…}}`. The shell
says what was tapped, never the change: `ring` (the web's `tapPlan`), `slip` and `who` (the
answers to what the ring asks), `tableDay` (a day of the Routines page's table), the Add sheet's
`by`, `set`, `all` and `skipDay`, the details' `less` and `skip`, `credit` (the Change of "Done
by you") and `undo` (a toast's, with the change the toast gave). Check-ins run on the engine first
in first out, as adds do, and each reads the habit as stored when it runs (`habit_of`; its logs by
the store's index, `StorageOp::HabitLogs`), so taps in a row each see the one before (the web's
`withTaps`). The change comes from
`screens/routine_taps.rs` (`tapChange`, `cycleDay`, `dayTap`, `tapPlan`, `turnAfter`, and the
components' minus, skips and slip note, checked against `fixtures/routine-taps.fixture.json`
from `apps/web/src/lib/rust-routine-taps-fixtures.test.ts` by `tests/routine_taps.rs`) and is
written with the kernel's `set_habit_day` (a credit: `set_checkin`, `for` only). A routine the user
only watches writes nothing. Then `Done { call: checkin, id, date, outcome, written }`: `written`
with its toast (`doneByYou` or `slipLogged`, and the change its Undo sends back), `asked` with what
to ask first (`slip`, `who` with the turn, `add`: the day's Add sheet), or `nothing`; `written`
names the habitLog, which the screens read again. Then `Sync(PushSoon)`. `tests/routine.rs` runs
them on an engine.

The details' ⋯ menu writes in the same queue:
`{"feature":"routine","event":"set","id":…,"now":…,"set":{"set":"archived","archived":true}}`
(Archive; `false`: Take out of the archive) or `{"set":"deleted","deleted":true}` (Delete), through
the kernel's `update_habit` (`archivedAt` in the user's habitPrefs, `deletedAt` on the habit, as
`habits.svelte.ts` `archive` and `remove`). Then `Done { call: routineSet, id, set, name, undo,
written }`: `undo` is the toast's Undo, sent back as another `set` (archiving and deleting have
one, undoing them doesn't), `name` the habit's for the toast's words.

The Routines page's category headings (`HabitsPage.svelte` `addCategory`, the heading's name
field, `moveCategory`, `removeCategory`) write in the same queue:
`{"feature":"routine","event":"category","now":…,"act":{…}}` with `act` one of
`{"act":"add","name":…}` (after the last), `{"act":"rename","id":…,"name":…}`,
`{"act":"move","id":…,"up":true}` and `{"act":"deleted","id":…,"deleted":true}` (`false`: its
Undo). When its turn comes the core reads the categories as stored then (so moves and adds in a
row each see the one before) and works the order out with the kernel's `order_between`: a move
goes past the next category the Routines page shows (those it hid when the event came in are
skipped, `moveCategory`'s `shownCats`), a new one after the last of all. It writes through
`create_habit_category` or `update_fields`; the page's category groups say whether each `up` and
`down` is possible among those shown. A name is trimmed; emptied or unchanged it writes nothing.
Then `Done { call: routineCategory, act, id, undo, written }`: `id` is a new category's (the shell
opens its name field), `undo` a delete's toast's Undo, sent back as another `category`. The first
shown moved up, the last down, or a category that isn't there or isn't shown (a deleted one's Undo
aside) ends with the reason as `error` and writes nothing.

Move (the details' ⋯ menu's Move to a list…) is
`{"feature":"routine","event":"move","id":…,"list":…|null,"mode":"together"|"each","now":…}`, in
the same queue, through the kernel's `move_habit` (`habits.svelte.ts` `moveTo`; into the list it's
in, only its mode changes, `#setMode`; `null`: Only me). When its turn comes the routine, the list and the
stored spaces' roles are read again from storage (an Undo queued before it may have changed them).
A move makes a new habit: the list made for the routine (`forRoutine`) that it leaves empty (no
routine left in it, archived ones too) and the user owns (by the stored spaces) goes to the trash
with it, as on the web; if that write fails, the move still stands. Then `Done { call: routineMoved, id, moved, name, list, listName, toast, written }`:
`moved` is its id now (the shell opens that one's details), `toast` whether it moved ("moved to
{listName}", or with no list "only yours again"; a mode's change shows none), `written` the old
habit's records and the new one's, which the screens read again. A routine that isn't there, that
the user only watches, a list the Move sheet doesn't offer (but the one it's in) or another mode
ends with the reason as `error` and writes nothing.

Share with people is
`{"feature":"routine","event":"share","id":…,"picks":[…],"mode":…,"widen":false,"local":false,"now":…}`
(the Share sheet's key, as it was when the button was tapped), in the same queue. `local`: the
profile has no account (the web's `app.local`), and the share is refused before anything is
written. Otherwise it works the plan out again from storage and the people the sheet asked (none
known yet: it refuses), then writes the local part first: a `move` into the list, a `new` list
(`lists` `create` with `forRoutine`, no looks) and the move into it, or with `widen` the move into
the list offered (only its mode, when it's there already). Only then come the server's: for
`members` each remove and role change (`sharing` `Remove`, `SetRole`; the first that fails ends it),
then the invitations through the sharing flows: an address (`email:…`) by `Invite`, and with no
account `noteInvited` and `InviteByEmail`; someone the user shares a list with by the keys the
server has for their address only when that account is theirs, else the keys their lists know
(never trusting another account's on first use). Offline the move still stands and each
invitation's outcome is `failed`. Then `Done { call: routineShared, id, moved, name, plan, widen,
list, listName, changes, invites, toast, asks, written }`: `changes` and `invites` carry each
person's sharing outcome; `toast` is what the shell says (`failed` when someone couldn't be
invited, else `invited` with the names the sheet showed, else `moved` when it went elsewhere; none
for only its mode, roles or asks), and `asks` the invitations to ask about (`keyChanged` with the
fingerprint, `noAccount`), each with its list, address and name. Once the user agrees the shell
sends `{"feature":"routine","event":"answer","ask":…,"locale":…,"now":…}` with that ask: the core
sends the invitation again (`Invite` with `trustedFingerprint`, as a viewer when they only watch;
or `noteInvited` and `InviteByEmail`) and ends in `Done { call: routineAnswered, list, invite,
toast, asks }`, worded as Share's: `invited`, a key that changed again asked anew, else `failed`.
No account, a routine that isn't there
or that the user only watches, another mode, an unknown pick or nothing to share ends with the
reason as `error` and writes nothing.

The editor's Save is `{"feature":"routine","event":"save","draft":…,"now":…}`: the draft's
changes (`HabitEditor.svelte` `save`: the name trimmed, the description on one line, how much
`null` when it's once, the category only if it's one of the user's) go through `update_habit`, or
`create_habit` for a new one (the user's own, last, starting today). Then `Done { call:
routineSaved, id, created, written }`; a draft without a name, or of a routine that isn't there
or that the user only watches, ends with the reason as `error` and writes nothing.

## Hosting the sync engine

R4 ported the sync engine (`ensydo-kernel/src/sync/engine/`, about 7,000 lines) as `async` code
generic over three traits the shell implements: `StorageAdapter` (20 methods, `modify` with a
closure), `Transport` (pull, push, forget, files) and `Shell` (the clock, random bytes,
`onStatus`/`onReceived`, `beforeMerge`, `rejoinMoved`). It holds its state in `RefCell`s behind
`&self`, so the web can call `write` while a sync runs, and it has about 380 `.await`s. It must
join the core in phase 2, because the shells shouldn't each host it. Three ways:

|                               | (a) The engine becomes feature state machines                                                                        | (b) The core hosts the async engine                                                                                                                                                                                                                                                                                                                                                   | (c) The engine stays beside the core, in the shell                                                                                                                                                       |
| ----------------------------- | -------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| How                           | Every `.await` becomes a `Waiting` variant; sync, push, pull, receive, backup… become features                       | The core owns the engine (`Rc<SyncEngine>`) and implements its three traits: each call becomes a request, and its future waits for the answer. A small executor (no dependency, no `unsafe`) polls the engine's futures whenever an answer comes in, then re-polls the others until none makes progress, because the engine's own locks (`gate.rs`) wake futures that no answer would | Each shell runs the kernel's engine itself: on the web as the shim does today (WASM with JS promises), on native through UniFFI async with foreign traits; features tell it through `Sync` notifications |
| R4's code kept                | The pure parts (merge, record crypto, keyring math); the flow, the bigger part, is rewritten (no measured share yet) | All of it                                                                                                                                                                                                                                                                                                                                                                             | All of it                                                                                                                                                                                                |
| Waiting states                | Data, everywhere                                                                                                     | Data for features that don't write; the engine's, and so any feature that writes through `write_many` (HLC, history, size check), are futures: "waits for request N", not inspectable. That is the ADR's argument against Crux, coming back for this part                                                                                                                             | Outside the core                                                                                                                                                                                         |
| Clock and randomness mid-flow | Inputs, as now                                                                                                       | Every answer carries the time, so `wall()` and the merge timings (`before_merge`, `PullStats`) stay real; random bytes from a ChaCha20 stream seeded fresh per core by the shell, never stored or traced (a stored seed re-derives every key made with it)                                                                                                                            | The shell's own                                                                                                                                                                                          |
| Parity with TS                | Re-proven for every step                                                                                             | Kept: the kernel's engine tests keep passing on the same code                                                                                                                                                                                                                                                                                                                         | Kept                                                                                                                                                                                                     |
| What else moves               | Everything the engine calls                                                                                          | `repo/moved.ts` (`rejoin_moved` calls the engine back while its sync runs) , and `open_records` stays in the core (its jobs hold keys, which mustn't reach a request or a trace)                                                                                                                                                                                                      | Nothing, but the flows that write (completing a task needs `write_many` and the HLC) end up run by the shell too: the core can't own them                                                                |
| Cost                          | A second port of the engine's flow, and a second parity effort                                                       | The executor, three trait impls (`modify(ids, f)` becomes read, `f`, `PutIfUnchanged`, retry; `modify_in_steps` too, or its stepping is lost), the moved-records port                                                                                                                                                                                                                 | Every shell writes the trait glue (UniFFI async callbacks in Kotlin and Swift); two patterns side by side                                                                                                |

**Recommendation: (b),** after a spike. It keeps R4's engine and its parity tests as they are,
gives every shell the same boundary (requests and answers, nothing async), and leaves new
features as data. It costs inspectable waiting states for the engine and for whatever writes
through it; replays stay exact, because the inputs are still the trace's. (c) looks cheapest,
but it leaves the writing flows in the shells, which is what the core is for. The spike takes
one path (push) and must show: two `sync()`s at once finishing, a `write` during a sync going on
without answers of its own, a compare-and-set against a push acknowledged meanwhile, and
`modify_in_steps` keeping its steps. If the async code fights the executor, (a) per path
remains possible, and the shells' boundary doesn't change.

### The spike: (b) holds

The push path runs through the core (bglpBXPd): `exec.rs` (the executor, about 200 lines with its tests, no
dependency, no `unsafe`) and `features/sync/` (the three traits as requests, the `Open`, `Sync`
and `Write` events). The kernel's engine is unchanged. `tests/sync.rs` shows every check above,
plus every answer carrying the time (`Input::AnswerAt`, `Core::resolve_at`), the random bytes
coming from the seed (`Secrets`, never traced: `replay_with` takes them again) and a trace of the
spike replaying exactly. The executor didn't fight the async code: the engine's `Gate` and
`Lock` wake through ordinary wakers, and a run polls until nothing is woken. What it cost:

- **The native binding hosts the core on a thread of its own.** The engine's futures hold `Rc`s,
  so `Core` isn't `Send`, which UniFFI requires; `ensydo-core-uniffi` now sends each call to the
  core's thread and waits for it. The web binding is unchanged.
- **WASM size:** the core's probe went from 80 KB to 576 KB gzipped (the engine, its payload
  parsing and record crypto); the time a call stayed at about 7 µs. A separate engine build or
  trimming is open.
- **A wrong answer** fails the call that asked at its next step (the engine sees an error), not
  at once.
- **Open:** with a master key the engine stores a derived key (`idKey2`) through `set_meta`, so
  it reaches the trace as a request; meta needs the same care as keys before traces leave a
  developer's machine. An `Open` that fails is final for that core (the secrets were taken):
  the shell makes a new core.
- **Not in the spike:** files, `rejoin_moved` (it warns and returns) and unlocking after
  `Open`.

### Pull and receive

The pull path runs through the same host (bqs4vblc): a `Sync` pulls, opens what came in the core
(`open_records` stays there: its jobs hold keys), merges it through the store's requests and
tells `Received`. The shell's `beforeMerge` is a request with an id, `SyncOp::BeforeMerge
{ heldMs }`, asked only when `Open` said `beforeMerge: true`: before the merge reads what's
stored and between the steps of a big page, answered `done` once the app is ready, or `failed`.
The time the merge waited (`heldMs`) comes from the times the answers carried.

The kernel's `Shell` hooks the engine awaits (`open_records`, `before_merge`) return a
`ShellError`, and the engine's call fails with it (`EngineError::Shell`), as a throwing hook
fails TS's: nothing of that merge (or step; the steps before stay) is written, and the cursor
doesn't move. `Steps::pause` can fail for the same reason. `tests/sync.rs` shows the waits, the
held time, both failures and a trace of it replaying.

### The transport

`transport.ts`'s `fetchTransport` is data too (bqs4vblc): `ensydo_kernel::sync::transport` builds
each server call as an HTTP request (`pull_request`, `push_request`, `forget_request` and the
files') and reads the answer (`sync_answer`: the MessagePack page, or an `HttpError` with the
body's `error` as its code). The core asks `ServerOp::Fetch { method, path, headers, body }` and
the shell sends it as it is, under the API's base and with its credentials, then answers
`Response { status, body }` whatever the status, or `Failed` when nothing came back. So a shell
holds no protocol: no MessagePack, no paths, no error codes. A forget the server doesn't know
(404) reaches the engine as TS's does, which keeps it for later.

File uploads retry as TS's do (`UPLOAD_RETRIES`, then `UPLOAD_PAUSE`; a 409 on a retry is the
first try's upload): `Upload::after` is that state machine over the time and the device's
`offline`, which the shell passes in. The core runs the files now: see "Attachments" below.

### Account flows

`features/account/` (m6z6i52m) runs the account flows the same way: signing up and in (with
two-step sign-in), unlocking on a cold start (the device copy first, then the session), signing
out, changing the password, the sessions, the user's own safety code (`safetyCode`: the
fingerprint of the sharing keys the master key derives, grouped as the web shows it; `locked`
without the master key) and deleting the account; and the questions a sign-up
asks the server first: what it offers (`methods`: open sign-up, invite-only, reset by mail,
passkeys, Play; the web's `getAuthMethods`), the emailed code (`signUpCode`, `requestSignupCode`:
`sent: false` when the server can't mail and needs none) and who sent an invitation
(`invitation`, `previewInvitation`: none when the link doesn't work). A forgotten password
(W3vTuRs0): `forgotPassword` mails the link (`resetMailed`), `checkReset` says what the link
asks (`resetCheck`: `hasData`, `passkeys`, `twoStep` and the `step` to draw next, `key`,
`password` or `code`; given a `recoveryKey` it checks that too, `wrong_recovery_key` or
`malformed_recovery_key`), and `resetPassword` sets the new password (at least 8 characters,
else `password_too_short`, as `signUp`) and ends signed in like a sign-in: the recovery key
opens the master key, which goes back wrapped with the new password's login key beside the
unchanged recovery slot, or `startOver` loses the data for a new, empty account (the device's
store is cleared once the server took it, never before; `signedIn` then holds its new recovery
key; `revoked` says what else the reset ended). A second step answered with a backup code ends
as `signedIn` with `backupLeft`, how many are left. Their failures carry the `step` they go back
to (`key`, `code`, or `forgot` for a link that no longer works). A sign-in whose password
doesn't open the data (an admin set a new one, or a separate passphrase from before wraps it;
a login slot under other parameters than this login's is first tried with its own, the web's
`openLoginSlot`) ends as `needsRecoveryKey` (`reason`: `passwordReset` or `passphrase`) and keeps its session and
login keys in the core; `unlockWithRecoveryKey` opens the recovery slot (one with todo's labels is sealed anew, best
effort), saves the master key
under the password's login key against the blob's rev (`keys_changed` otherwise) and ends as
`signedIn` (a wrong key may be typed again), and `dropSignIn` puts it aside and ends that
session (the web's PassphraseScreen in `recover` mode, `account.recover`). Instead of the key,
`askLink` opens a device link for that waiting sign-in (`linkAsked`, its `<server>/link#…` URL
to show as a QR code), `checkLink` polls it (`linkWaiting`, `expired` once the server dropped it;
a sealed key is opened with the link's secret, its identity checked, and ends as `signedIn`
like the recovery key; `wrong_link` otherwise) and `dropLink` closes it (taking only the link out of the waiting sign-in; a master key that
arrived but couldn't end the sign-in, offline, is kept for the next check or `askLink`); on the unlocked device
`approveLink` (the link's `server`, `id`, `keyHash` and `secret`, parsed by `device_link`, and
the account's `home`; another server is `other_server`) checks the key
against the hash and seals the master key to it (`linkApproved`, `approved: false` when the link
is gone; `locked` without the master key). Each is a future on the
host's executor, built from the kernel's `account.rs` and `keys.rs`; its server calls are
`ServerOp::Fetch` requests with JSON bodies (`features/account/api.rs`, the kernel's
`AccountApi` among them) and its meta reads and writes storage requests. Each ends with one
notification, `Effect::Account(AccountOp::Done { call, result })`, whose `Outcome` the shell
switches on (`failed` carries a code: the server's `error`, `too_many_attempts`, `unreachable`,
`wrong_password`, `unsynced`, …).

- **Keys stay in the core.** A flow that opens the master key keeps it in the host, and the
  sync engine's `Open` takes it from there when `Secrets` brought none (a key `Secrets` brought
  is kept there too, so changing the password can rewrap it): on native the shell makes the
  core with a fresh seed only (`Core.withSeed`), signs in or unlocks, then opens. Changing the
  password without the master key is refused (`locked`): the login slot couldn't follow, and
  the new password would sign in to data it can't open.
- **Signing out** follows the web's `end`: sync, refuse while changes haven't reached the
  server (`unsynced`, unless `force`), stop the engine, end the session, clear the store.
  Deleting the account stops the engine and clears the store too. Both leave a core to drop:
  the shell makes a new one for the next account.
- **Passwords** (and a recovery key typed for a reset) come in as `Password`, which writes
  itself as `""` and never shows in `Debug`.
  The key derivation is an effect ("Heavy work off the core's thread", below), so the password
  leaves the core once, inside `ComputeOp::LoginKeys` as `Sensitive` (real in the JSON the shell
  hands to `compute`, redacted in `Debug`), and the keys come back in `Computed::LoginKeys`
  (`KeyPair`, `SecretKey`: redacted too). A trace of a sign-in therefore holds the password and
  the derived keys, and doesn't replay: traces are for tests and developer builds, never logs.
  The session token, a new account's recovery key and a two-step code are `Sensitive` as well:
  the shell gets them as they are, `Debug` never shows them.
- **The session:** the login's token is the session. Until the flow that signed in has ended
  (and told the shell the token in `SignedIn`), it sends the token itself
  (`Authorization: Bearer`); afterwards the shell sends it with every request, as it does
  for the engine's.
- **Only with the `screens` feature** (the native apps'; the web runs these in TS, and its core
  would carry them for nothing): two-step sign-in's settings and the password's re-check, passkeys,
  the devices signed in, reminder emails and the instance; and a sign-in's recovery step
  (`needsRecoveryKey`, `unlockWithRecoveryKey`, `dropSignIn`, the login slot's retry with its
  own parameters) and the device link (`approveLink`, `askLink`, `checkLink`, `dropLink`).
- **Two-step sign-in's settings** (`account/two_step.rs`, the web's `TwoStepSettings` and
  `ReauthDialog`): `twoStepInfo` (`on`, `since` in ms, `backupCodes`), `startTwoStep` (the
  `secret`, `grouped` in fours for typing, and the `otpauth://` `uri`, all `Sensitive`),
  `confirmTwoStep` and `newBackupCodes` (the backup codes, `Sensitive`; a refused code is
  `wrong_code`), `turnOffTwoStep`. Each change needs a recent sign-in: the server's
  `reauth_required` comes back as the failure's code, the shell asks for the password
  (`reauthPassword`: the login keys derived by `compute` as a sign-in does, checked by
  `/auth/password/verify`; `invalid_credentials` when wrong) and, on `reauthed`, sends the change
  again; a passkey's re-check (`reauthPasskey`) ends as `reauthed` too.
- **Passkeys** (`account/passkeys.rs`): signing in with one (`passkeySignIn`, ending as `passkeySignedIn` with the account's
  address; its PRF output opens the passkey's slot, else `passkey_cant_unlock` and the session is
  ended), the list
  (`passkeys`, with `rows` for Settings), `addPasskey`, `enablePasskeyUnlock`, `removePasskey`,
  `reauthPasskey` (before a sign-in change) and `resetPasskey` (a reset's data opened with a
  passkey; `resetPassword` with `passkey` then keeps it, `forgetResetPasskey` on a step back, a
  check or a reset without it drops it). The ceremony is the shell's: the effect
  `passkey` (`create` or `get`, WebAuthn's options as JSON with the PRF inputs added by the core;
  without an `rpId` when the server named none: the shell's is the server's host, the web's
  `passkeyHost()`), answered with `passkey` (WebAuthn's response JSON) or `passkeyFailed` (`cancelled`, `none`,
  `exists`, `failed`). Every ceremony's event carries `serverHost`, the host of the server the shell
  talks to (the core knows only paths): the RP ID a request names (`passkeyRpId`, the options'
  `rpId` or `rp.id`) must be that host or a domain above it (`rp_id_allowed`, the web's
  `isDomainOf`), else the core answers `failed` before asking the shell; a `get` without one is
  asked for the host itself. The PRF output is taken out before anything goes to the server, and the
  slots are sealed and opened with the kernel's `wrap_with_passkey` / `unwrap_with_passkey`, as the
  web does. A slot opened at sign-in must derive the identity /me names (`publicKey`), else
  `wrong_passkey` and the session is ended.
- Not yet in the core: strengthening a weak login, deleting a passkey-only account, email changes
  (sharing and attachments are covered by their sections below).

### Heavy work off the core's thread

The core lives on one thread (native: behind a mutex; every `update`, `resolve` and `view` runs
there in turn), and it may not spawn threads. Work that takes long (Argon2id of the login keys:
0.5-1 s on a phone) must not run inside a call, or every view call waits behind it. So it is an
effect the shell runs elsewhere: `Effect::Compute(ComputeOp)`, a request with an id.

- The core asks (`Api::login_keys`: sign-up, sign-in, changing the password, deleting the
  account) and its flow waits like for any answer; the core's thread is free meanwhile.
- The shell passes the effect to `compute` (`ensydo_core::compute`, a pure function of the op,
  no core and no state: UniFFI's free function `compute(json, bytes)`, the WASM binding's
  `compute(json, bytes)`) on a worker thread or background dispatcher, and resolves the request
  with its answer, `Answer::Computed`. Several may run at once.
- **Answering `failed` cancels:** the shell abandoned it (closed, shutting down), and the flow
  ends with `Failure { code: "cancelled" }`. A derivation that failed on its own comes back as
  `Computed::Failed { code }` (`kdf_memory`), the code the inline call used to give.
- **The driver contract's rule 9:** never call `compute` on the main/UI thread nor on the
  core's thread (nor through the `Core` object). A test driver may call it inline.

### Access flows

`features/access.rs` (FBi7xRUQ, `screens` feature) is Settings › External access: the user's API
keys (`ApiKeys`, `AddApiKey`, `RevokeApiKey`), their agents (`Agents`, `AddAgent`, `RenameAgent`,
`ConnectAgent`, `CancelPairing`, `SignOutAgent`, `RemoveAgent`), each agent's keys (`AgentKeys`,
`AddAgentKey`, `RevokeAgentKey`) and the fresh sign-in a new key, agent or code needs (`Reauth`:
the password's login key to `POST /auth/password/verify`, as the web's ReauthDialog). The writes
are the kernel's flows the web calls too (`api_keys::add_api_key`, `agents::add_agent`,
`connect_agent`, `save_agent`, `add_agent_key`, `remove_agent`), with the server calls as
`ServerOp::Fetch` requests; lists come out with their names opened and their times as `Ago`. Like
the sharing flows they need the open engine; each ends with one
`Effect::Access(AccessOp::Done { call, result })`, a new key or code in it as `Sensitive`.

### Groups flows

`features/groups.rs` (mRBdsDZS, `screens` feature) is Settings › Groups (`groups.manage`): `Load`
(`GET /groups`, the names opened, the owner's invitations by email that can go out now sent first:
`completePendingGroupInvites`), `Create`, `Rename`, `Invite` (sync, find the user as the share
dialog's `userFor`, refuse someone in the group or invited, check the key as `Invite` of sharing
does, trust on first use, `inviteToGroup`), `InviteByEmail`, `WithdrawPending`, `Remove` (a member,
or an invitation withdrawn), `MakeOwner`, `End`, `Owned` (the leave dialog's lists) and `Leave`,
on the kernel's `groups.rs`, which the web calls too. A flow on a group reads the groups from the
server first. Each ends with one `Effect::Groups(GroupsOp::Done { call, result })`. The Groups
screen (`ScreenKey::Groups`, `screens/groups.rs`) sends `Load` itself while it's shown: when shown,
after each change and after each sync that reached the server, as the invitations do.
`Share` and `Unshare` are the share sheet's groups (`share.groups`): `shareWithGroup` (sync, link,
invite the group's people whose key is taken) and `DELETE /spaces/:id/groups/:group`; the sheet
draws `ScreenKey::ShareGroups { list }` from the same answers. The sharing housekeeping
(`Refresh`) ends with the groups' part of the web's `syncGroups`: it joins the groups the user has
already said yes to (`expectedGroupInvitation`, `joinExpectedGroup`; a first group too, so before
the user's own groups are looked at), then `completePendingGroupInvites` and `keepGroupsInStep`, so
someone who joins a group later is invited to what's shared with it. A join that fails stops
nothing else and is tried again after the next sync.

Answering (rNpPj5zm, `share.groups`): invitations and requests to join a group come with the
invitations screen's `ReceiveShares` (`Received`'s `groups`, a `Waiting`; none when the server
couldn't say, then what was there stays), and the screen shows them as `groups` and
`groupRequests`. `AcceptInvitation { invite, group, expectedFingerprint, keyChanged }` (the row as
shown) reads the invitations again and refuses, joining nothing, unless it's for that group with
keys of exactly the fingerprint shown; a changed key is trusted only when the warning and its code
were shown (`keyChanged`). It then joins the group and what's shared with it
(`acceptGroupInvitation`) and syncs. `DeclineInvitation { invite }` declines; one that's already
gone counts as declined. `AcceptRequest { request, group, from, email, expectedFingerprint,
keyChanged }` and `DeclineRequest { request }` are sharing's of the same names, for a group: once
accepted, its invitation is joined by the housekeeping. They end with `Done`, `Gone` (withdrawn,
answered elsewhere) or `Failed` (`key_changed`, `unreadable`, or the server's).

### View link flows

`features/view_links.rs` (m6z6i52m, `screens` feature) is a list's read-only link
(`share.view-link`): `Load`, `Create { expiresInDays, layout }` (syncs first, once more for a list
that sync was the first to push), `SetExpiry`, `SetLayout` and `TurnOff`, on the kernel's
`view_links.rs`, which the web calls too. The changes hold the sharing housekeeping's lock, end
with one `Effect::ViewLinks(ViewLinksOp::Done { call, result })` and ask for a sync (`PushSoon`).
The link's address is a `Sensitive`, made with the server's address of the screens' `Start`
(without one `Create` fails with `no_server`). Its screen (`ScreenKey::ShareLink { list }`,
`screens/share_link.rs`) sends `Load` itself while it's shown: when shown, after each change, each
sync that reached the server and a housekeeping that changed a link. It's never kept for the next
start. After each sync the housekeeping (`sharing::Event::Refresh`) runs the kernel's
`maintain_view_links` right after the new keys: `links` in its outcome.

### Sharing flows

Native apps only (the `screens` feature, ty2c0hDj): the web shares through the kernel
(`sharing.svelte.ts`), so its build of the core has neither the events nor the flows. Rust that
names them there doesn't compile; as JSON such an event is refused as `decode`.

`features/sharing/` (m6z6i52m) runs the sharing flows on the kernel's `nesting.rs`,
`account.rs` and `sharing.rs`, which do the work: inviting a person by account (`Invite`: sync,
find the user, refuse a member, check the key, trust on first use, `inviteToList`) or by email
(`InviteByEmail`, `WithdrawInvite`), `Members`, `SetRole`, `Remove`, `MakeOwner`, `Leave`,
`ReceiveShares`, `Accept`, `Decline`, `RegisterIdentity`, `UpdateProfile` and `Refresh` (`SharingState.#sync`'s
steps the kernel has, in its order; the first that fails ends it, as in the web). The sources of
each are in the module's docs. Unlike the account flows they need the open engine: the task
waits for an `Open` in progress and ends with `failed`/`not_open` when there is none. Each ends
with one `Effect::Sharing(SharingOp::Done { call, result })`.

- **The kernel's `Sharer`** is `CoreSharer` (`sharer.rs`: the engine, the user, one
  `NestingState` per core, and the account feature's `Api`). `refused` is "the server said
  400, 403 or 404": a `Failure` carries its HTTP status through a kernel flow (in its message
  text) and the sharer reads it back.
- **How lists are found:** the flows that walk the lists inside a list read only what a view of
  the lists needs (`nesting::lists_view_records`: the lists' own records and this user's
  `placement` records from the personal space, which say where they put an unshared list),
  `project` them and take `nested_lists_of(view)`, which walks the view's ordered `lists` (active
  lists only, as the web passes `view.lists`) and looks each up in `all_lists`: archived and
  trashed lists aren't shared along. No task is read: the order and nesting of lists come from
  those records alone. The kernel's housekeeping `view_of`, which runs after every sync, reads the
  same plus the records in the areas' spaces (for `move_out_of_areas`), not the whole store, so
  neither walks every task on the core's thread.
- **With the app closed** the native app's background sync sends `TakeKeys` after its sync: the
  kernel's `take_list_keys` stores the lists' waiting key versions, syncs, says so in the lists and
  accepts them last. No request when the pull said that nothing waits.
- **One housekeeping flow at a time:** `Refresh`, `ReceiveShares`, `TakeKeys` and `Accept` hold one
  `sync::gate::Lock` for their whole flow (the web chains `#sync`, 770coNuj); a second one's
  server calls start only after the first's `Done`. The other events don't wait.
- **Without user discovery** `Invite` does what `userFor` does: `GET /users` finds only people
  in a list with the user; else, when `GET /instance` says `discovery: false` (missing: true),
  it takes the contact with that email if its key is of the current identity epoch. `Contacts`
  lists them for the shell's suggestions.
- **A changed key is trusted only as the user saw it:** it ends `Invite` with
  `KeyChanged { userId, publicKey, kemPublicKey, fingerprint }`; the shell shows the
  fingerprint and, once the user agrees, sends `Invite` again with `trustedFingerprint` set to
  that `fingerprint`. If the server's keys now have another fingerprint, it ends with
  `KeyChanged` for the current ones again, never trusting keys the user didn't see. The
  fingerprint covers both keys, so a new KEM key (the one the list key is sealed to) under the
  same signing key counts as a change too. Someone with no key yet is `new` and isn't checked
  (the web's `person()`). Invitations carry the sender's `publicKey`, `kemPublicKey` and
  `fingerprint`; `Accept` with `verified` needs `expectedFingerprint` equal to the fingerprint
  of the keys the share carries now, else it fails with `key_changed`. `Accept` reads the shares again
  and joins the one with that id (`share_gone` if it's none now); the shell syncs after it.
- **The user's own agents** (`InviteAgent { list, agent }`, native only: feature `screens`; the
  share dialog's "Your agents", `ShareDialog.svelte` `addAgent`): the agent's keys are derived
  here from its master key kept in the user's space (`getAgent`, `deriveIdentity`,
  `deriveKemIdentity`, as `agents.asUser`), and only if `GET /agents` lists it with that same
  public key (else `no_key`): the server can't swap in its own. They're trusted as verified
  (`trustContact(user, true)`) and the agent is invited with `inviteToList` like a person. It
  ends with `Call::InviteAgent`; the shell lists the agents with access's `Agents`.
- **Share requests** (a server without user discovery; native only: feature `screens`;
  `ShareRequests.svelte`): the invitations screen's `ReceiveShares` brings them in `Received`'s
  `requests` (each sender's fingerprint, and, for one not accepted yet, their key against the
  kept contact, read only: listing never pins or repins a key; any other X25519 key is
  `changed`, but one kept from before the app-wide identity reset is `new`), and the screen shows them as `requests`. `AcceptRequest { requestId, expectedFingerprint, from, email, spaceId,
keyChanged }` (the row as shown) reads the shares again and refuses, writing nothing, unless
  the request is still from that person (id and address) with keys of exactly the fingerprint
  shown (else `key_changed`), for that list (else `share_gone`), and its key is a changed one only
  when the warning was shown (else `key_changed`): the server can't hand a stranger's key to a
  verified contact's id. A request whose key can't be checked is left out of `requests`. Then the kernel's `acceptShareRequest` (trusts the key unverified unless it's known,
  notes the `expected` invitation, syncs, answers). `DeclineRequest { requestId }` is the
  kernel's `declineShareRequest`. Both end with `RequestAccepted`, `RequestDeclined` or
  `RequestGone` (answered elsewhere, withdrawn, expired).
- **Members:** a 404 for a list's members (not synced yet) is "just this user": empty, no error
  (the web's `load()`). `State::members(list)` keeps the last `Members` outcome for the members
  screen; a successful `Invite`, `InviteByEmail`, `WithdrawInvite`, `SetRole`, `Remove`,
  `MakeOwner` or `Leave` drops the list's entry, and the screen asks `Members` again.
- **Invitations on screen** (m6z6i52m): while `{"screen":"invitations"}` is shown
  (`screens/invitations.rs`; the shell shows it only with an account) the core sends
  `ReceiveShares` itself, the first time it's shown and after each sync that reached the server,
  and keeps the invitations it brought; an accepted or declined one goes at once and the server is
  asked again. Its rows are `InvitationBanner.svelte`'s (who by their profile's name, the list, to
  watch or a routine's, a changed key, one that can't be opened), with `askName` while the user's
  own profile has no name (`NamePrompt.svelte`) and `nameGuess` (`guessName`). Each row carries
  the sender's `fingerprint` and the list (`spaceId`) as shown; Accept sends both back
  (`expectedFingerprint`, `spaceId`) and fails with `key_changed` if the share's keys changed
  since, `share_gone` if it's for another list now. The screen's `ReceiveShares` carry an `ask`
  generation (given back in the call), which a `Start` for another account moves on: an answer
  still on its way for the last account is dropped, never shown to the next one.
- **The user's own profile** is the record of the `profile` space they own among the stored
  spaces (Settings' `profile`; none, and no `askName`, until that record is here, as the web's
  `!!profile`). `UpdateProfile { changes }` (`name`, `initials`, `color`, `avatar`; trimmed as
  the web saves them) writes it with the kernel's `update_profile` in that space. The web's
  `updateProfile` is the same kernel function. A picture put on (an image's `data:` URL up to
  `MAX_AVATAR_LENGTH`) or taken off is kept in the settings' `ownAvatar` (ProfileSettings.svelte
  `picked`, `show`), which Settings gives back as `ownAvatar` with the `profileColors`.
- **Making the profile** (`SyncProfile`, native apps only, `features/sharing/profile.rs`): the
  web's `Profiles.sync`. The core sends it itself after every sync that reached the server, in the
  app in front for an account (its Invitations screen shown; a background or reminder core
  never), and asks for a push at once (`PushSoon`) when it minted the key. The server hands
  out the one profile space of the account (`POST /profile/space`, under a lock on the user's
  row, so two devices get the same one). Its key is
  minted (the kernel's `ensure_profile`, which also writes the empty profile) only once
  everything was pulled and a pull has listed the space with nothing in it: no records pulled
  (its cursor at 0) and none held here. A space the server just handed out that no pull has
  listed yet may be another device's, made a moment ago: it's remembered and waits for the next
  sync (`no_profile` until then). What this leaves is two devices minting for an empty space
  between the same two pulls; the key that loses then was given to nobody, as it's only sent
  once its record is on the server (`profileKeySettled`; until then the next sync tries again).
  It goes to everyone in a shared list whom the list's member
  record names with their keys (`vouched`, `sealSpaceKey` with `kind: 'profile'`), worked out on
  every run from what this device holds, and those in no shared list any more are taken out. A
  list's people are asked of the server again only when its members tag changed (kept as they
  were when it can't be read), and the profile's members only when whom it goes to changed.
  `UpdateProfile` makes the space the same way when there's none yet (Settings, the name
  prompt), under the same housekeeping lock; before that it fails with `no_profile`.
- Ids in request paths go through `encode_uri_component`.
- **Not in yet:** groups, share requests (a server without user
  discovery: `GET /shares` returns them and `get_shares` maps them, but `ReceiveShares` doesn't
  show them and nothing answers them, so there `Invite` finds only people already in a list
  with the user) and `receiveChangedShares`' skipping (`ReceiveShares` always asks).

### A big pull without stale screens

A pulled page holds up to 2,000 records (`PULL_PAGE_SIZE`). The binding already publishes the
screens off the core's thread, so drawing never waits; this keeps their _refresh_ from waiting
until the whole page is written.

**A read connection.** The native store (`ensydo-store-sqlite`) opens a second SQLite connection
to its file, `SqliteReader` (`SqliteStore::reader`), and the binding's `SqliteStore.answer`
carries out the reads (`GetMany`, `All`, `Versions`, `BySpace`, `ListRecords`, `ChildrenOf`,
`Tagged`, `Dirty`, `Pending`, `GetMeta`) on it, under a lock of its own, and the writes on the write connection.
With WAL a reader sees the last commit when its read begins, never a transaction still open,
and doesn't wait for one: the screens' rereads go on while a part of the page is being written,
on whichever thread the shell answers them. The reader opens rows with the same storage key
through the same code as the store (`local_crypto`), and is `query_only`. `reader()` checks
that the file really is in WAL (`pragma journal_mode`; the schema asks for it, but a filesystem
may refuse) and fails with a clear error if not; the binding then has no reader and answers the
reads on the store's connection, as before (they wait for a write, but work). It takes only the
lock its op needs (`StorageOp::is_read`), so a write never waits for a read. Ordering holds: the
core asks a read after the answer to the write it depends on, and that write has committed by
then; a compare-and-set still runs in the write transaction.

**Applied in parts, told per part.** The engine already writes a big merge in parts
(`modifyInSteps`, as TS's `mergeStored`), each its own read and compare-and-set, so the core's
step ends at every part (it waits for the part's storage answers) and other events and answers
come in between; `pauseForPage` stays a turn for the engine's other tasks (`yield_now`). What
was missing: TS tells `onReceived` once per merge, after the last part (the web's view doesn't
need it: Dexie's live queries see each part's transaction). The core's screens follow
`Received`, so the host tells it per part: `HostStorage::modify_in_steps` tells
`Received { ids }` for the records each part's write changed (a payload there that differs from
the stored one), right after that part's compare-and-set, and the engine's `onReceived` at the
end tells only those not told yet (none, usually). So the screens read each part again once and
tell `Screens` once per part whose records a shown screen holds. A part is `MODIFY_PART` = 200
records, against the web's 100: there the bound is a frame of the page's main thread (sealing
and IndexedDB's copying); here the write runs off the main thread, and each part costs a reread
and a patch of the view with that part's records (`ViewBuilder::update`, which costs what the
part touches, not what the account holds: iwSTm6K1), so 200 keeps a full page at 10 patches
while its first records show after a tenth of it. The merge itself doesn't change (per field by
HLC, the `base_seq`/`rev` compare-and-set per part, the parts before a failure stay written, as
TS's); a shell that keeps `Received` sees the same ids, in parts.

**Tested** by `ensydo-core/tests/sync_screens.rs` (a pull of 1,000 records: between parts a
screens event and the screens' reads are answered, Today grows part by part before the sync is
done, one `Received` and one `Screens` per part), `ensydo-store-sqlite`'s
`a_read_on_the_reader_returns_while_a_write_is_open` (a read on the reader while a write
transaction holds the write connection sees only what was committed) and the binding's
`a_read_is_answered_while_a_write_holds_the_store`.

**Not yet:** opening a page's records (`decryptAll`, in batches of `OPEN_BATCH` = 500) is still
one step of the core's before the first part is written, and the screens' answers queue behind
it on the core's thread; ending the step between batches needs a request the shell answers, as
`beforeMerge` is.

### Attachments

`features/files/` (m6z6i52m) runs the attachment flows on the open engine, as the account flows
run: `Attach` (`addAttachment`: seal, upload, record), `Open` (`readAttachment`: download and
open, with the name and type from the record), `Cancel`, `Remove` (`setAttachmentDeleted`
only: the file stays on the server, so a `Restore` has something to open),
`Restore`, `SetText` (`setAttachmentText`: the text the shell read from the file, `textV` 1 for
its own text or 2 with OCR, tidied and capped by the kernel; `TextSet` holds the text kept; with
the web's checks first: a removed attachment, a higher stored `textV` (an equal one for the `mark`
before OCR), or OCR at the stored `textV` that read nothing ends `TextUnchanged`, writing nothing),
`MoveItem` (the kernel's `moveTree`: a task with its subtasks,
under an optional `parent`, dropping an assignee who isn't in `members`; the files are copied
through the engine, a failed copy undoes the move, and `Moved` lists each old and new id; the web's
other steps, such as turning a task moved into a notebook into a note, stay the shell's; "until
an items feature owns moves") and `Tidy` (`deleteRemovedFiles`, the web's daily sweep). Each ends
with one `Effect::Files(FilesOp::Done { call, result })` whose `Outcome` the shell switches on;
an engine that isn't open fails them with `not_open`. `Remove`, `Restore` and `SetText` of an id the item
doesn't have fail `not_found`, writing nothing. Files of removed attachments are deleted only by
`Tidy`, once the removal is more than an hour old (the kernel's `REMOVED_GRACE_MS`, by the
entry's `deletedAt` and its stamp's clock); the shell runs it, e.g. after a sync. The web deletes
a file itself once its Undo toast has passed; the core leaves that to `Tidy`. File names
(`FileName`), a file's text (`FileText`) and the bytes of a piece (`Bytes`) never show in
`Debug`.

**Files stream; the core never holds one.** The core runs on one thread, one call at a time, so
sealing a 100 MB file there would block every other call, and it has no file system, network or
threads. The shell does all file and HTTP I/O as streams, off the main thread and off the core's
thread, through `Effect::Transfer(TransferOp)`, and the core seals or opens one piece at a time:

- **`Read { file, offset, len }`** → `Answer::Chunk { bytes }` (possibly fewer bytes than `len`, as a
  stream's short reads are; only 0 bytes is the end of the file, and the core buffers partial
  data until it has whole chunks); **`Append { file, bytes }`** → `Done` (the first one creates the file);
  **`Upload { file, method, path, headers }`** → `Response`: the shell streams the file as the
  request body, with its content length; **`Download { path, headers, file }`** → `Response`:
  for a 2xx the shell streams the body into `file` and answers with an empty `body`, else `body`
  is the error body and nothing is written; **`Discard { file }`** → `Done` (an unknown file is
  fine).
- **`file` is an opaque name in one namespace** the shell maps to its storage: a source the shell
  handed in with the event (`Attach.source`, e.g. a picked document's handle) or a temporary the
  core makes from the event's `transfer`, always `"<transfer>.sealed"` or `"<transfer>.plain"`.
  The shell picks `transfer` (unique among running ones, else `transfer_in_use`).
- **Memory bound:** a read of the source is at most 1 MiB (`16 * FILE_CHUNK`) of plaintext, of the sealed
  file 16 sealed chunks; the buffer is at most a read plus one chunk, an `Append` at most a read
  plus 16 tags. The format is the web's
  (`files.ts`): a 24-byte header, then secretstream chunks of 64 KiB, the last tagged final, which
  the kernel's `FileSealer` and `FileOpener` produce and read a run of chunks at a time
  (`encrypt_file` and `decrypt_file` are built on them).
- **`Attach`:** `Append` the header, then `Read` the source piece by piece, sealing and appending
  each; the last chunk is held back until a read of 0 bytes shows the source ended, so the
  final tag lands on the real last chunk (an empty file, or a size that is a multiple of the
  read, included). Then `Upload` the sealed file (the retry loop of `put`, `HostFiles::tries`:
  after a transient failure the same file is sent again after a `ServerOp::Wait`, the source is
  not read again), `Discard` it, and record the entry (`record_attachment`) with the size
  counted while reading. The server's refusals come back as codes: `quota`, `too_large`,
  `too_many_files` (413, the body's `error`), `sync_paused` (402), `no_access` (403),
  `unreachable` (no answer, a 5xx, 408 or 429 that outlasted its retries). A file on this device
  that can't be read (the shell's `Answer::FileFailed`) fails `file_io` at once, without the
  retries the network gets.
- **`Open`:** `Download` to the sealed file, `Read` its header (24 bytes) and then pieces,
  `FileOpener::pull` each, `Append` to the plain file (created empty first, so an empty file
  has one), `finish()`, `Discard` the sealed file, and answer
  `Outcome::Opened { file, name, kind, size }`: the shell shows or moves `file` and discards it
  when done. A file cut short (no chunk tagged final, or not even a header: `decryptFile`'s
  "The file is incomplete") fails `incomplete`; one that doesn't open fails `corrupt`; a sealed
  file the shell couldn't write (`Answer::FileFailed`) fails `file_io`.
- **Temporaries never stay:** on any failure or cancel the flow discards its temporary files
  before it ends.
- **The sealed copy is kept:** a file that went up, or came down and opened, goes into the
  shell's cache of sealed copies (`TransferOp::Keep`, as `"<id>.kept"`; the web's `files`
  table, filled by `cachingUploads` and `getFile`). It's a cache: the shell drops a copy when it
  has no room and evicts the least recently used ones when it needs the space. A cancel or a
  failed record after the upload drops the copy again.
- **`RestoreFiles { transfer }`** (`restoreFiles`, which the web and the open Android app
  run after each sync) uploads again what the server may have lost: after a restart every file it
  has no record of (`missingFiles`, `POST /files/missing` in batches of 500), after a push of
  records that waited the files of those, and those a move couldn't copy (`filesToCheck`). The kernel's round
  (`restore_files_with`) decides; each file goes up streamed from its kept copy with the
  upload's tries, and a copy the shell no longer has (`Answer::FileFailed`) is skipped, as the
  web's `read` finding nothing is. A 5xx keeps the file for the next round, a 402 stops this
  one, no answer ends it `unreachable` with the mark and the list kept. It ends with
  `Outcome::FilesRestored { uploaded, failed }`, and is cancelled like a transfer.
- **Local mode** (`Local`, F5Jo95EE; native only, behind `screens`): a profile without a server
  (the web's `noServer` and `localFiles`) is one the account's `StartLocal` or `OpenBackup`
  started (they set it; the files event `Local` does the same).
  From then on the files are kept on the device as their only copy, sealed as they would go up:
  `Attach` and `Comment` seal into `"<transfer>.sealed"` as always and then `Store` it as
  `"<id>.local"` (`TransferOp::Store`, a move the shell keeps out of any cache, in the app's
  files) instead of uploading it, and refuse a file over 100 MiB (`too_large`, the web's
  `LOCAL_FILES`) before reading it; `Open` opens `"<id>.local"` in place, with no download; the
  engine's file calls (`HostFiles`) discard it for `delete` (`Tidy`), copy it for a `copy` under a
  new id (`TransferOp::Copy`; a move keeps its ids, so its files stay where they are) and find
  nothing `missing`, so `RestoreFiles` has nothing to do. The shell deletes the store with the
  profile (Delete everything).
- **A moved profile's attachments** (`MoveFiles { transfer, files }`, native only, `screens`): after
  Start syncing moved a local profile's records into the account (`addLocal`, `synced`), what the
  server lacks of `files` (the ids of the stored copies) goes up from `"<id>.local"`, as sealed;
  then the server is asked again, and `Outcome::FilesMoved { uploaded, left }` counts what it still
  lacks (0 only when it has them all; those in lists the user can't add files to always count).
  Only an account that's all here answers (`not_pulled`); no answer (`unreachable`) or a paused
  sync (`sync_paused`) ends it. It deletes nothing: the shell does, once none is left. Until then
  `Open` falls back to the stored copy and `BackupFiles` names it.
- **A backup's attachments** (native only, `screens`): `BackupFiles { transfer, fetch, own }` lists
  every attachment's kept copy (`own`: only the user's own lists', which the shell holds before an
  ended trial's server copy goes, `PlanView::deletes`) for the shell to zip (`Outcome::BackupFiles { files, missing }`),
  downloading into `"<transfer>.sealed"` and keeping the ones it has none of when `fetch` (an
  account; after a download with no answer the rest count as missing). Each entry names this
  device's copy for the shell to zip (`file`): `"<id>.kept"`, or in local mode the stored
  `"<id>.local"`, where a restore also stores it (and uploads nothing). `RestoreBackupFile
{ transfer, space, id, item, upload, spaces, items }` takes one the shell unzipped into
  `"<transfer>.sealed"`: to the list and task they became (the account's `Restored` maps), only
  if that task is in that list here (else discarded), kept, and with `upload` sent up from the
  kept copy (409: there already); `Outcome::BackupFileRestored { kept, uploaded }`.
- **`Cancel { transfer }`** ends at once with `Outcome::Cancelled` (idempotent; an unknown
  transfer is fine). The transfer's own flow checks a flag, kept in `files::State` while the
  flow runs, before every request and after every answer; it discards its temporaries and ends
  with `Failed` code `cancelled`, and never retries (an `Answer::Failed` to a request in flight
  after a cancel is the same). A cancel that comes after the upload stored the file asks the
  server to delete it (best effort) and records nothing.
- **`FilesOp::Progress { transfer, done, total }`** is in plaintext bytes (`total` is the
  declared `size` for `Attach`, the entry's for `Open`), sent each time `done` crosses the next
  10% of `total`: at most ten times per transfer, never per chunk. The network's own byte
  progress during the `Upload` and `Download` is the shell's, which owns the stream.

The engine's `HostTransport` has file storage now (`HostFiles`): `get`, `delete`, `copy` and
`missing` are `ServerOp::Fetch` requests built by the kernel's `transport.rs`, and `put` (and the streamed upload) follow
`fetchTransport`'s retry loop with the kernel's `Upload` and one `Uploads` per host:

- **`ServerOp::Wait { ms }`** is the only timer the core asks for: after a transient failure
  (the network, a 5xx, 408, 429) an upload waits 1 s, 4 s, 15 s and tries again; a 409 after a
  retry counts as stored (the first try's answer was lost); a refusal (413, 403, 402) is final.
  The shell answers `Answer::Done` after `ms`, and may answer earlier when it knows the
  connection is back. It answers with the time (`resolve_at`): an upload that spent its tries
  leaves the next ones a single try for a minute (`UPLOAD_PAUSE`), counted from that time.
- **`offline` is always `false`:** the core can't see the device's connectivity, so an upload on
  a dead connection costs its three waits (20 s) before it fails `unreachable`. A shell that
  knows it's offline answers the `Wait`s at once.
- **No progress** is reported by `put` (`progress` is `None`); the streamed `Attach` reports plaintext progress itself.
- **Failures are the account flows' `Failure`:** the server's refusals come back as codes:
  `quota`, `too_large` and `too_many_files` (413, the body's `error`), `sync_paused` (402),
  `no_access` (403), `unreachable` (no answer, a 5xx, 408 or 429 that outlasted its retries);
  any other status is the body's `error` or `http_<status>`, with the status.

Left out: opening from the kept copy instead of downloading (the web's `getFile` reads its
cache first). (`rejoinMoved` is the kernel's now: `ensydo-kernel` `moved::rejoin_moved`.)

### Ask's model

`features/ask/` (bVpLkmST) is the native apps' side of the web's `lib/ai/`: the model the person
picked, their yes before anything goes to it, "What was sent", questions, the changes an answer proposes
and Suggest steps
([decisions](../../docs/decisions/asks-model-is-called-from-the-device.md),
[the key](../../docs/decisions/2026-12-28-asks-key-belongs-to-one-address.md)). It runs on the
open engine as the other flows do. The events that only touch this device's rows end in
`Call::AskSetup` (the model picked, whether it has a key, what's wrong with a choice),
`Call::AskSent` or `Call::AskRequest`; `Models` and `Steps` carry the shell's own `call` number and
end in one `Call::Ask { asked, outcome }`, unless the store was cleared meanwhile. A number still
running is ignored; `Stop` ends it at once with `stopped`.

**One way out.** Whatever has something of the person's in it goes through `send` (`mod.rs`), which
checks in this order and ends without a request when one says no: a model is picked; it has the key
it needs, kept for this very place (provider and origin); every list the request is about that
others see (read from the stored spaces right then, not from the screen) was named in a yes to this
place, else `needsConsent` with the place and the lists to name; the request is kept under "What
was sent". A new kind of request calls `send` with the lists it's about, and never makes a
`ModelOp` of its own. `Agree` adds to the lists named before. A list shared only with the
person's own agent counts as shared here (the web leaves agents out): the stored count doesn't
tell, and one question more is the safe side.

**Changes** (`changes.rs`, [decision](../../docs/decisions/2026-12-03-ask-changes-are-previewed-and-undone-field-by-field.md)):
an answer's `change` is read from the store as it is right then, each field `before` and `after`
with whether it's ticked, `why` it's special, and the fields not offered in `left`. The shell hands
the tasks back with the ticked fields (`Change`); the core reads them again, and when a value
changed, a task is gone or moved, or a list is shared now that wasn't said to be, it writes nothing
and ends in `Stale` with the tasks as they are, which can be ticked and handed in again. The undo
record (`askUndo`) is kept before the first write: what can't be undone isn't changed. It's
replaced by the next change, used once, and emptied after 24 h; `LastChange` shows what
`UndoChange` would put back, with the same check. The members of a shared list a task moves to are
asked for first, so such a move needs the server, as in the apps' other moves. None of these
events goes to a model.

**The rows** (`askModel`, `askKeys`, `askConsent`, `askLog`, `askSent:<slot>`, `askUndo`) are the store's meta:
sealed with everything else on the device, not synced, deleted by `StorageOp::Clear`. That also
breaks off what's on its way, and an answer coming later is dropped. A log that can't be read stops
every request until "What was sent" is cleared, which empties the texts without it too. Their
values are in the `Debug` of the storage effects like every other row's: never log those.

**What the shell does** with `Effect::Model(ModelOp)`:

- **`Send { request, method, url, headers, body }`** → `Response` whatever the status, or `Failed`
  without one. Straight to `url`, with these headers and a generic `User-Agent` only: no cookies,
  no session, nothing of the app's.
- **No redirects:** a 3xx is answered as it came. The yes and the key are for the address shown.
- **Plain `http` only to this device or its own network,** by the address it connects to, after the
  name is looked up; else `Failed`.
- **At most 4 MB** of answer, and neither headers nor bodies in any log. (`Sensitive` and `Bytes`
  keep them out of the `Debug` of a `ModelOp`.)
- **`Cancel { request }`**, a notification: breaks it off. Its `Send` is still answered.
- **It gives up after ten minutes** (`Failed`): a model at home can be slow. Nothing else waits for
  it: the core doesn't hold the engine meanwhile.

## What isn't decided here

- **The sync engine:** (b), decided by the orchestrator 2026-12-13; the spike holds (above), and
  pull and receive run on it. The other paths (files, moved records) and the shells' side are
  their own tasks.
- **The HLC** moves into the core with the sync engine. Until then the shell passes the stamp,
  and saving the clock (`saveClock`) stays with the shell's engine that made it.
- **Starting up**: keys, device and lock state come in through an event of their own with the
  first feature that needs them; key material stays out of `Debug` and traces.
- **Where the core runs on the web** (a worker or the main thread) and **partial views** for big
  lists: `view()` returns the whole view for now. The numbers are in the pull request.
- **Dismissing errors**: a new `Open` clears the error; a dismiss event comes with the UI.
