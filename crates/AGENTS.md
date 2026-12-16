# crates/: the Rust workspace

The Rust core the apps will share ([decision](../docs/decisions/rust-core-guardrails.md)). The app
image ships it ([decision](../docs/decisions/2026-12-15-the-app-image-runs-the-rust-server.md)): the
server is `ensydo-server`, and its web app runs on the kernel's WASM (`ENSYDO_CORE=rust`). So do
the clients that ship that web app (wiHwodtg): the Android app's bundle, the desktop app and the
extension build it with `ENSYDO_CORE=rust`, and `ensydo-wasm/shim/kernel-check.ts` fails their
build when it isn't.
The root [AGENTS.md](../AGENTS.md) holds too; this file adds what's particular to Rust.

## Layout

- `Cargo.toml`: the workspace, its shared dependencies (each with the reason it's there) and the
  lint levels. `Cargo.lock` is committed.
- `rust-toolchain.toml`: the pinned compiler, with rustfmt, clippy and the wasm32 target.
- `clippy.toml`, `deny.toml`, `rustfmt.toml`: the guardrails below.
- `ensydo-types/`: records, payloads and protocol messages, typed (`src/protocol.rs`, `keys.rs`,
  `payload/`), with fixtures from TS in `fixtures/`.
- `ensydo-kernel/`: the kernel ported from `packages/core`, one module per TS module (`keys.rs`,
  `legacy_labels.rs`; `sodium.rs` is libsodium's calls on RustCrypto), with fixtures from TS in
  `fixtures/`. Randomness comes in through `random::Random`.
- `ensydo-wasm/`: the WASM shim, the kernel under the TS core's API (below), with its runner in
  `shim/`.
- `ensydo-core/`: the core ([its pattern](docs/core-pattern.md)): features as state machines,
  the screens' view models (`src/screens/`, [how](docs/core-pattern.md#screens-the-view-models)),
  storage and sync as requests with ids, JSON plus one byte buffer at the boundary
  (`ensydo-types` `parts`). `ensydo-core-wasm/` and `ensydo-core-uniffi/` are its web and native
  bindings. `dev/core-wasm.sh` and `dev/core-kotlin.sh` run their shell tests, `dev/core-bench.mjs`
  times them. `src/markdown/` (feature `markdown`, the native binding's) is the native notes
  editor's document: a note's Markdown read (pulldown-cmark) and written (a port of
  `@tiptap/markdown`'s serializer) as the web's editor does, byte for byte, and its edits
  (`markdown::apply`: typing with the input rules, Enter, Backspace, Tab (also between table cells, selecting a cell's text), a checkbox, a paste, as
  Tiptap's keymaps and rules do them) and the rows it draws (`markdown::rows`: one per textblock, a table cell's rows saying where in the table they are) ([decision](../docs/decisions/2026-12-16-the-native-notes-editor-writes-tiptap-s-markdown-from-rust.md)).
- `dev/cli-kernel.sh`: ensydo-wasm for the CLI (apps/cli): the shim's crate with web glue and no
  name section, into `target/cli-kernel/`, which the CLI's build embeds (the CLI runs on it, see
  [the shim](#the-wasm-shim)) and its tests load (rust.yml's `cli-kernel` job; the release's `cli`
  job).
- `ensydo-store-sqlite/`: the native storage shell, the core's storage requests (and every
  `StorageAdapter` method) on SQLite compiled in (rusqlite `bundled`), its rows sealed with the
  device's storage key as the web's are (`ensydo-kernel`'s `local_crypto`, a port of
  `local-crypto.ts`; `docs/decisions/the-device-s-storage-is-encrypted-with-a-storage-key.md`).
  Kotlin reaches it as `ensydo-core-uniffi`'s `SqliteStore`, opened with the key and a fresh seed
  for the nonces; it answers reads on a second connection (`SqliteReader`), so they don't wait
  for a write ([why](docs/core-pattern.md#a-big-pull-without-stale-screens)). The Android app takes it only into a developer build (`dev/core-android.sh`,
  `-PensydoNative`; apps/android/README.md), never a release.
- `ensydo-server/`: the server in Rust (S1: config, migrations, the HTTP middleware and the route
  policy, sign-up, login and `/api/me`, and the web app from `STATIC_DIR` on the API's origin
  (`static_files.rs`, static.ts); the server the app image (`Dockerfile`) runs since RTiwfx33;
  `ensydo-server/Dockerfile` is the image `.github/workflows/api.yml` runs the API suite against), on axum, tokio-postgres and deadpool
  ([adr-002](docs/adr-002-server-crates.md)). It runs `apps/server/migrations/` as they are (its
  `build.rs` embeds them), reads the same env variables as `apps/server/src/config.ts`, and takes
  each route's gate from `fixtures/route-policies.json`. Its tests need Postgres:
  `TEST_DATABASE_URL=postgres://…/<db> cargo test -p ensydo-server` (each test makes its own
  database; without the variable they're skipped).
- `ensydo-sync-e2e/`: tests only (IGMn60S7): the native stack (the core answered by
  `ensydo-store-sqlite`, what Android runs) syncing against the real `ensydo-server` on a fresh
  Postgres database, over HTTP. `tests/common/` is the harness (the server on 127.0.0.1, which a
  test can crash and start again; people signed up and devices logged in through the API with the
  kernel's login keys and key blob; each device a core with its own SQLite file, which can go
  offline, restart, or lose a push's answer), `tests/scenarios.rs` the scenarios and
  `tests/convergence.rs` the seeded random convergence test (its header says how to run more
  seeds and replay one; nightly.yml's `core-sync` runs many). Needs `TEST_DATABASE_URL`, as the
  server's tests. Sharing and attachments aren't in the core yet: `tests/sharing.rs` drives the
  kernel's own flows for them (a `SyncEngine` over a SQLite store, with an HTTP transport that has
  file storage) against the same server: a list shared, joined and taken back, files up and down.
- `docs/`: the Rust core's design records (`adr-NNN-*.md`) and the core's pattern (`core-pattern.md`).
- `dev/wasm-size.sh` and `wasm-budget.txt`: the WASM size budget. `dev/guardrails.sh`: shows
  every guardrail firing.

## Commands

From `crates/`: `dev/fmt.sh` (rustfmt on every file, [why](#module-lists)),
`cargo clippy --all-targets -- -D warnings`, `cargo test`,
`cargo deny check` (install: `cargo install --locked cargo-deny`), `dev/wasm-size.sh`,
`dev/guardrails.sh`. CI runs them all. ci.yml runs rustfmt, clippy and the tests (`rust-lint`,
`rust-test`) when `crates/` or the migrations change, `test-rust-server` (the shipped server's
clippy, tests and `cargo deny`) on every run, and the shim (below), all under `gate`, so the merge
queue runs them on the group's commit too. The rest (the WASM budget, the guardrails, the CLI on
the kernel, the core's web and Kotlin shells) is `.github/workflows/rust.yml`'s, on pull requests
that touch `crates/` or the workflow. It isn't a required check (a path-filtered one can't be):
read it before a pull request merges, as Android unit's.

## The guardrails, and why

Every rule is a red check, because a check is followed more reliably than prose.
`dev/guardrails.sh` breaks each once in a throwaway crate (every lint below, every
`clippy.toml` entry, each cargo-deny check, rustfmt, the fixtures and the size budget) and fails
when one stays quiet, so a rule weakened by mistake turns CI red too. It also checks every
crate's `lib.rs` starts with `#![forbid(unsafe_code)]`. A new rule gets its canary there.

- **No `unsafe`** (`unsafe_code = "forbid"`, and `#![forbid(unsafe_code)]` in each logic crate):
  memory safety is the point of the port. Only the thin binding crates (wasm-bindgen, UniFFI) may
  hold generated unsafe code, and they set their own `[lints]` (the workspace's, without the forbid) with the reason.
- **No panics** (`unwrap_used`, `expect_used`, `panic`, `indexing_slicing`, `string_slice`,
  `todo`, `unimplemented`, `unreachable`, …): a panic in the core crashes the app on a phone or
  kills the WASM instance on the web. Errors are values (`thiserror`). Tests may unwrap
  (`clippy.toml`).
- **Deterministic** (`clippy.toml`: `SystemTime::now`, `Instant`, `std::env::var`, `std::fs`,
  `std::net`, `std::process`, the `rand` and `getrandom` entry points, `HashMap`/`HashSet`): the
  same inputs give the same output on every platform and in replayed tests. The shell hands the
  core the time, the zone and random bytes. `HashMap`'s iteration order changes per run, so it
  would change what gets serialized or merged: use `BTreeMap`, or `js::Record` for a JS object
  whose key order counts. A test that reads its fixture files says so with
  `#[expect(clippy::disallowed_methods, reason = "…")]`.
- **Pure core** (`deny.toml` bans tokio, async-std, smol, mio, reqwest, hyper, ureq, curl,
  rusqlite, openssl, ring, sodiumoxide): IO belongs to the shells. A shell or server crate that
  needs one adds itself to that crate's `wrappers`, with the reason in its pull request.
- **Crypto** only from RustCrypto, with `zeroize` for key material and `subtle` for comparisons;
  never our own primitives. Its output must match libsodium's byte for byte (the TS apps keep
  libsodium until they move over; [decision](../docs/decisions/rust-core-guardrails.md)). The ban
  list keeps the other stacks (libsodium bindings, openssl, ring) out.
- **Supply chain** (`deny.toml`): licenses compatible with AGPL-3.0-only, no known advisories or
  yanked crates, one version of each crate, crates.io only (no git dependencies), `Cargo.lock`
  committed and used (`--locked`). A new dependency goes into `[workspace.dependencies]` with a
  comment saying why, and the pull request says why too.
- **Numbers exactly as TS** (`cast_possible_truncation`, `cast_sign_loss`, `cast_possible_wrap`,
  `cast_precision_loss`, `float_cmp`): byte parity with TS breaks on a silent rounding.
- **Nothing printed** (`print_stdout`, `print_stderr`, `dbg_macro`): decrypted content and keys
  never reach a log.
- **Exceptions name their reason**: `#[expect(lint, reason = "…")]`, never `#[allow]`
  (`allow_attributes`, `allow_attributes_without_reason`). `expect` also fails once the
  exception isn't needed any more.
- **Docs** (`missing_docs`): every public item says what it is and names the TS it mirrors.
- **Formatting and warnings**: rustfmt, and clippy with `-D warnings` (every lint above is
  `warn` in `Cargo.toml`, so you can work through a red build locally; CI fails on any).
- **The toolchain** is pinned in `rust-toolchain.toml`: everyone gets the same lints. A bump is
  its own pull request, with whatever new lints it brings fixed.
- **Size** (`wasm-budget.txt`): the WASM build of the probe (`ensydo-types/examples/size_probe.rs`)
  has a gzipped budget, printed in the job summary. A placeholder until the kernel's binding crate
  exists; raise it only with the reason in the pull request.

## Porting from TS

- **Every ported function names its TS source and its fixtures** in its doc comment, e.g.
  ``/// `merge.ts` `mergeFields`; fixtures: `fixtures/json/merge.*`.``, so parity gaps show up
  in review.
- Byte parity: serializing a parsed value gives the bytes TS gives. For `ensydo-types` that means
  the valibot schema's field order (`v.parse` output), absent optionals left out, and for
  payloads the unknown keys TS keeps (`keepUnknown`) in each object's `extra`, after the known
  ones. Responses follow the order the server builds them in.
- JS quirks have helpers in `ensydo-types/src/js.rs`: `JsNumber` (`1`, not `1.0`), `Num<N>` and
  `True` (literals), `Record` (a JS object as a map, key order kept), `nullable` (absent vs
  `null`), `present` (`v.unknown()` keeps a `null`). Known gaps, for the ports that need them:
  - numbers in JSON: JS writes plain digits from 1e-6 up to 1e21, serde_json uses exponents
    earlier (`1e-6`) and writes integral values from 2^53 with `.0` (`JsNumber`'s doc);
  - integer-like keys (`"2024"`): JS puts them first in any object it builds; Rust keeps the
    order it read (`Record`'s doc);
  - lone UTF-16 surrogates in strings, and UTF-16 lengths (valibot's `maxLength` counts UTF-16
    code units).
  - JSON that `JSON.parse` takes and serde_json doesn't (numbers beyond f64, lone surrogates,
    nesting past 128): `sharing.rs` `openSpaceKey` refuses such a message as `BadShareError`,
    where TS may open it; it also refuses key versions above 2^53, which valibot takes.
- Requests are typed in the form the server reads (`v.parse` output), key blobs in the PUT form:
  the TS client and the GET answer order some keys differently (the modules' docs).
- Parsing checks the shape only; the schemas' value checks (lengths, regexes, ranges) come with
  the code that relies on them. One leniency: a required nullable key that's missing
  (`Due.time`) reads as `null`, where TS rejects the payload.
- MessagePack goes through `ensydo_types::wire` (structs as maps, as `wire.ts`), never
  `rmp_serde::to_vec` (structs as arrays, which the server refuses).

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

## Fixtures

The fixtures are written by TS, never by hand:
`packages/core/src/rust-fixtures.test.ts` takes the samples in `packages/core/src/rust-fixtures/`
(through `parsePayload`, `v.parse` or as the server builds them) and checks the files in
`ensydo-types/fixtures/` (`json/` and `msgpack/`) hold exactly what TS writes;
`ensydo-types/tests/fixtures.rs` parses each as the type its name starts with
(`<type>.<case>.<json|msgpack>`) and must write the same bytes back. Every payload type needs one.

- After changing a schema or a sample: `UPDATE_RUST_FIXTURES=1 pnpm vitest run rust-fixtures` in
  `packages/core`, then `cargo test` here.
- A new fixture type: add its sample in TS and its line in `round_trip` (`tests/fixtures.rs`).
- The kernel's (`ensydo-kernel/fixtures/keys.fixture.json`): `packages/core/src/rust-kernel-fixtures.test.ts`
  computes them in TS (libsodium's primitives, keys.ts's derivations, and slots it sealed) and
  checks the file still holds that; `ensydo-kernel/tests/keys.rs` must compute the same and open
  what TS sealed. After changing keys.ts: `UPDATE_RUST_FIXTURES=1 pnpm vitest run rust-kernel`,
  then `pnpm format` (Prettier formats this one; the test compares values, not bytes). Kernel
  fixtures end in `.fixture.json`, which the secret scan skips (`.gitleaks.toml`): their keys are
  made up.
- `ensydo-kernel/fixtures/storage.fixture.json`: `packages/core/src/rust-storage-fixtures.test.ts`
  runs sync/storage.ts's record helpers (`withStart`, `completedAtOf`, `isCold`, `isLater`,
  `commentTaskOf`, `parentOf`) on the payload samples and items made to differ where they look;
  `tests/storage.rs` must give the same. The web keeps the TS ones (the shim's SHELL: the storage
  shell's, per row), the native stores the kernel's. After changing them:
  `UPDATE_RUST_FIXTURES=1 pnpm vitest run rust-storage`, then `pnpm format`.
- `ensydo-kernel/fixtures/pq.fixture.json`: `packages/core/src/rust-pq-fixtures.test.ts` keeps
  X-Wing as @noble/post-quantum computes it (keygen, encapsulation with given randomness,
  decapsulation), `crypto_box_beforenm` and `crypto_scalarmult_base`, and pq.ts's device links and
  share boxes sealed from fixed random bytes; `tests/pq.rs` must compute and seal the same, and
  open them. After changing pq.ts or upgrading @noble/post-quantum:
  `UPDATE_RUST_FIXTURES=1 pnpm vitest run rust-pq`, then `pnpm format`.
- `ensydo-kernel/fixtures/share-message.fixture.json`: `packages/core/src/rust-share-fixtures.test.ts`
  keeps what sharing.ts's openSpaceKey makes of good and bad share messages: valibot's output (the
  schema's keys in its order) or BadShareError with valibot's first issue; `tests/sharing.rs` must
  give the same. After changing ShareMessageSchema or upgrading valibot:
  `UPDATE_RUST_FIXTURES=1 pnpm vitest run rust-share`, then `pnpm format`.
- `ensydo-server/fixtures/route-policies.json`: `apps/server/test/rust-policy-fixture.test.ts`
  checks it holds `ROUTE_POLICIES` (routes/policy.ts); the Rust server registers only routes it
  names. After changing the policy table: `UPDATE_RUST_FIXTURES=1 pnpm vitest run rust-policy` in
  `apps/server`.
- `ensydo-server/fixtures/mails.json`: `apps/server/test/rust-mail-fixture.test.ts` keeps what
  the TS server's mails are (subject, text, HTML); the Rust templates must match byte for byte.
  After changing a template or mail-html.ts: `UPDATE_RUST_FIXTURES=1 pnpm vitest run rust-mail` in
  `apps/server`.
- `ensydo-kernel/fixtures/merge.fixture.json`: `packages/core/src/rust-merge-fixtures.test.ts` runs seeded
  random payloads through merge.ts (merge, normalize, setFields, keepMovedOn, mergeText,
  canonicalJson); `tests/merge.rs` must give the same `JSON.stringify`, key order included. After
  changing merge.ts or canonical.ts: `UPDATE_RUST_FIXTURES=1 pnpm vitest run rust-merge`, then
  `pnpm format`.
- `ensydo-kernel/fixtures/files.fixture.json`: `packages/core/src/rust-files-fixtures.test.ts` keeps
  libsodium's `crypto_secretstream_xchacha20poly1305` streams (every tag, with and without AD),
  what files.ts's `encryptFile` made (large files by SHA-256) and what `decryptFile` says to
  changed files; `tests/files.rs` must push and encrypt the same bytes from the same key and header,
  and refuse the same way. After changing files.ts or upgrading libsodium:
  `UPDATE_RUST_FIXTURES=1 pnpm vitest run rust-files`, then `pnpm format`.
- `ensydo-kernel/fixtures/records.fixture.json`: `packages/core/src/rust-record-fixtures.test.ts`
  keeps records record-crypto.ts encrypted with what each decrypts to (or its error);
  `tests/record_crypto.rs` must decrypt them the same. After changing record-crypto.ts or the
  dictionary: `UPDATE_RUST_FIXTURES=1 pnpm vitest run rust-record`, then `pnpm format`.
- `ensydo-kernel/fixtures/local.fixture.json`: `packages/core/src/rust-local-fixtures.test.ts`
  keeps rows local-crypto.ts sealed with the device's storage key (the record each opens to, its
  clear columns, its nonce), parent tags, sealed strings and rows that mustn't open;
  `tests/local_crypto.rs` must open them, and seal them again to the same bytes. After changing
  local-crypto.ts: `UPDATE_RUST_FIXTURES=1 pnpm vitest run rust-local`, then `pnpm format`.
- `ensydo-kernel/fixtures/account.fixture.json`: `packages/core/src/rust-account-fixtures.test.ts`
  keeps what account.ts writes from a counter for random bytes: what `bindDevice` keeps on the
  device, a master key sealed with todo's label and sealed anew by `unlockOnDevice`, and the key
  blob `openPasswordKeys` sets up on first use; `tests/account.rs` must write the same bytes from
  the same counter. After changing account.ts:
  `UPDATE_RUST_FIXTURES=1 pnpm vitest run rust-account`, then `pnpm format`.
- `ensydo-kernel/fixtures/chrono.fixture.json`: `packages/core/src/rust-chrono-fixtures.test.ts`
  keeps what chrono-node's readers find (en casual, en GB, de casual, `forwardDate`) in listed and
  seeded random phrases, at two instants in two zones (it sets `TZ` while it reads);
  `quickadd::chrono`'s test must find the same. After upgrading chrono-node:
  `UPDATE_RUST_FIXTURES=1 pnpm vitest run rust-chrono`, then `pnpm format`.
- `ensydo-kernel/fixtures/calendar.fixture.json`: `packages/core/src/rust-calendar-fixtures.test.ts`
  keeps what calendar.ts (on ical.js) reads from listed calendar files and seeded random repeating
  events, in Berlin and New York (it sets `TZ`), plus `toIcs`, `zonedTimeToEpoch` and
  `calendarContentHash`; `calendar`'s tests must give the same, except for the ical.js bugs
  `ical_js_bug` lists (there the kernel follows RFC 5545). After changing calendar.ts or upgrading
  ical.js: `UPDATE_RUST_FIXTURES=1 pnpm vitest run rust-calendar`, then `pnpm format`.
- `ensydo-core/fixtures/add.fixture.json`: `apps/web/src/lib/workspace/rust-add-fixtures.test.ts`
  runs the web's quick add parse and `TaskActions.addTask` (its place, the note, Someday and tag
  rules, the page filter's `forNew`, the automatic reminder) on typed text from each screen, and
  keeps the new task's list, order and fields through `itemPayload`; `tests/add.rs` must write the
  same record, key order included. After changing either:
  `UPDATE_RUST_FIXTURES=1 pnpm vitest run rust-add` in `apps/web`, then `pnpm format`.
- `ensydo-core/fixtures/markdown/corpus.json`: `apps/web/src/lib/markdown-rust-corpus.test.ts`
  reads each sample note with the web editor's schema (Tiptap's `MarkdownManager`) and keeps the
  document (`doc`) and the Markdown it writes back (`out`), one note a line (Prettier skips it);
  `tests/markdown_corpus.rs` must read and write the same. After changing the schema, upgrading
  Tiptap or adding samples: `UPDATE_RUST_FIXTURES=1 pnpm vitest run markdown-rust-corpus` in
  `apps/web`.
- `ensydo-core/fixtures/markdown/edits.json`: `apps/web/src/lib/markdown-rust-edits.test.ts` builds
  the web's real (headless) Tiptap editor, puts the caret where a sample note marks it (`‸`), plays
  the steps of each scenario (typing with the input rules, Enter, Backspace, Tab, a checkbox, a
  paste) and keeps the Markdown, caret marked, after each (`at`, `out`), one scenario a line;
  `tests/markdown_edits.rs` applies the same steps with `markdown::apply` and must write the same.
  After changing the schema, upgrading Tiptap or adding scenarios:
  `UPDATE_RUST_FIXTURES=1 pnpm vitest run markdown-rust-edits` in `apps/web`.
- `ensydo-core/fixtures/people.fixture.json`: `apps/web/src/lib/rust-people-fixtures.test.ts` keeps
  `displayName`, `initials` (people.ts) and `autoPersonColor` (colors.ts) of addresses and names;
  the members screen's (`tests/screens_members.rs`) must give the same. After changing either:
  `UPDATE_RUST_FIXTURES=1 pnpm vitest run rust-people` in `apps/web`, then `pnpm format`.
- `ensydo-core/fixtures/routines.fixture.json`: `apps/web/src/lib/rust-routines-fixtures.test.ts`
  keeps which routines Today shows and in what order (`todayRoutines`), with their progress
  (`progressText`), for several users, week starts and known or unknown list people; Today's
  routines (`tests/screens_routines.rs`) must give the same. After changing either:
  `UPDATE_RUST_FIXTURES=1 pnpm vitest run rust-routines` in `apps/web`, then `pnpm format`.
- `ensydo-core/fixtures/calendars.fixture.json`: `apps/web/src/lib/rust-calendar-today-fixtures.test.ts`
  keeps `refreshAfter` and `retryAfter` (`calendars.svelte.ts`), `calendarLink`'s verdicts
  (`calendar-fetch.ts`) and Today's events (`Calendars.between` with `inToday`, split by
  `coversDay`, with `eventTime`'s comparisons) in Berlin and New York; `tests/calendar_fixtures.rs`
  runs the same calendars through the core. After changing either:
  `UPDATE_RUST_FIXTURES=1 pnpm vitest run rust-calendar-today` in `apps/web`, then `pnpm format`.
- `ensydo-core/fixtures/arrange.fixture.json`: `apps/web/src/lib/rust-arrange-fixtures.test.ts`
  runs the web's `arrange`, `sortTasks` and `sectionGroups` (with `listDone`, `listGroups` and
  `rowsOf` as the workspace does them) on a list for every grouping, sorting, direction and way
  of the Completed chip; the list screen's (`tests/screens_list_options.rs`) must lay it out the
  same. After changing either: `UPDATE_RUST_FIXTURES=1 pnpm vitest run rust-arrange` in
  `apps/web`, then `pnpm format`.
- `ensydo-core/fixtures/views.fixture.json`: `apps/web/src/lib/rust-views-fixtures.test.ts` runs
  the web's `anytimeTasks`, `somedayTasks`, `filterTasks`, `doneTasks` and `arrange` (with
  `smartTasks`, `viewDone` and `smartShown` as the workspace does them) for Anytime, Someday and
  saved filters; `tests/screens_views.rs` must lay them out the same. After changing either:
  `UPDATE_RUST_FIXTURES=1 pnpm vitest run rust-views` in `apps/web`, then `pnpm format`.
- `ensydo-core/fixtures/routines-page.fixture.json`: `apps/web/src/lib/rust-routines-page-fixtures.test.ts`
  lays out the Routines page (`groupRoutines`, `cardLabel`, with `HabitUi`'s switches and solos,
  Relevant today and `HabitsPage.svelte`'s `headed` and `allHidden`) for both groupings and many
  switch sets, and each routine's card and details facts (`routineStats`, `habitStats`,
  `progressText`, `dueIn`, `lastBy`, `turnFor`, `periodProgress`, the month and the year of
  `routineDayState`), for several users and week starts; `tests/screens_routines_page.rs` must
  give the same. After changing either: `UPDATE_RUST_FIXTURES=1 pnpm vitest run
rust-routines-page` in `apps/web`, then `pnpm format`.
- `ensydo-core/fixtures/reminders.fixture.json`: `apps/web/src/lib/rust-reminders-fixtures.test.ts`
  runs the web's `reminderTimeline` over a view's `reminderRecords` in Berlin at several moments
  and groups it as the Reminders tool does (`Reminders`' `missed`, `seen`, `unseen`, `coming`),
  with each task's details facts (the When chip's `day` and `tone`, its section, `follows`, the
  reminder chips and `full`) and `eveningReminders` for every hour; `tests/screens_reminders.rs`
  must give the same. After changing either: `UPDATE_RUST_FIXTURES=1 pnpm vitest run
rust-reminders` in `apps/web`, then `pnpm format`.
- `ensydo-core/fixtures/settings.fixture.json`: `apps/web/src/lib/rust-settings-fixtures.test.ts`
  resolves several settings records with the web's `SyncedSettings.load` (no device copies),
  reads the accent and formats as `workspace/data.svelte.ts` does, and lists the Tags page's rows
  (`allTags`, `tagColor`); `tests/screens_settings.rs` must give the same. After changing either:
  `UPDATE_RUST_FIXTURES=1 pnpm vitest run rust-settings` in `apps/web`, then `pnpm format`.
- `ensydo-core/fixtures/notes.fixture.json`: `apps/web/src/lib/rust-notes-fixtures.test.ts` lays
  out the Notes view with the web's `noteTasks` and `arrangeNotes` for every grouping and sorting
  it offers, and runs `notePreview` on Markdown that tries each of its rules;
  `tests/screens_notes.rs` must give the same. After changing either: `UPDATE_RUST_FIXTURES=1
pnpm vitest run rust-notes` in `apps/web`, then `pnpm format`.
- `ensydo-core/fixtures/board.fixture.json`: `apps/web/src/lib/rust-board-fixtures.test.ts` lays
  out a list as a board with the web's `sectionGroups`, `arrange` (with `unpinned`) and
  `sortTasks` (with `boardGroups`, `orderedBoardGroups` and the Completed column as the workspace
  does them) for every grouping and sorting; `tests/screens_board.rs` must give the same. After
  changing either: `UPDATE_RUST_FIXTURES=1 pnpm vitest run rust-board` in `apps/web`, then
  `pnpm format`.
- Prettier leaves the types' fixtures alone (`.prettierignore`) and git doesn't touch their line ends
  (`.gitattributes`).

## The WASM shim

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
  `e2e` ([docs/release-gates.md](../docs/release-gates.md)); and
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

## Adding a crate

1. `cargo new --lib <name>` in `crates/`, add it to `members` in `Cargo.toml`.
2. In its `Cargo.toml`: `version.workspace = true` (and edition, rust-version, license, publish),
   dependencies as `foo.workspace = true`, and `[lints] workspace = true`.
3. `#![forbid(unsafe_code)]` and a crate doc comment at the top of `lib.rs`.
4. A crate that ships to WASM gets a probe in `wasm-budget.txt`.
