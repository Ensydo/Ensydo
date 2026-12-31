# Fixtures

Part of [crates/AGENTS.md](../AGENTS.md), the Rust workspace's index. Every fixture file a TS test writes for the Rust tests, which test checks it and how to regenerate it.

The fixtures are written by tests, never by hand. Those in `packages/kernel/test` were the TS
core's, and its output is what the files hold; with the TS core gone
([decision](../../docs/decisions/2026-12-21-no-typescript-core.md)) the same tests run on the
kernel through `@ensydo/kernel` and check it still gives that. So `UPDATE_RUST_FIXTURES=1` there
writes the kernel's own output: only after a change meant to change it, with the diff read. Where
the file is a library's output (chrono-node, @noble/post-quantum), the test still computes that
part with the library.
`packages/kernel/test/rust-fixtures.test.ts` takes the samples in `packages/kernel/test/rust-fixtures/`
(through `parsePayload`, `v.parse` or as the server builds them) and checks the files in
`ensydo-types/fixtures/` (`json/` and `msgpack/`) hold exactly what TS writes;
`ensydo-types/tests/fixtures.rs` parses each as the type its name starts with
(`<type>.<case>.<json|msgpack>`) and must write the same bytes back. Every payload type needs one.

- After changing a schema or a sample: `UPDATE_RUST_FIXTURES=1 pnpm vitest run rust-fixtures` in
  `packages/kernel`, then `cargo test` here.
- A new fixture type: add its sample in TS and its line in `round_trip` (`tests/fixtures.rs`).
- The kernel's (`ensydo-kernel/fixtures/keys.fixture.json`): `packages/kernel/test/rust-kernel-fixtures.test.ts`
  computes them in TS (libsodium's primitives, keys.ts's derivations, and slots it sealed) and
  checks the file still holds that; `ensydo-kernel/tests/keys.rs` must compute the same and open
  what TS sealed. After changing keys.ts: `UPDATE_RUST_FIXTURES=1 pnpm vitest run rust-kernel`,
  then `pnpm format` (Prettier formats this one; the test compares values, not bytes). Kernel
  fixtures end in `.fixture.json`, which the secret scan skips (`.gitleaks.toml`): their keys are
  made up.
- `ensydo-kernel/fixtures/storage.fixture.json`: `packages/kernel/test/rust-storage-fixtures.test.ts`
  runs sync/storage.ts's record helpers (`withStart`, `completedAtOf`, `isCold`, `isLater`,
  `commentTaskOf`, `parentOf`) on the payload samples and items made to differ where they look;
  `tests/storage.rs` must give the same. The web keeps the TS ones (packages/kernel
  `shell/sync/storage.ts`: the storage shell's, per row), the native stores the kernel's. After changing them:
  `UPDATE_RUST_FIXTURES=1 pnpm vitest run rust-storage`, then `pnpm format`.
- `ensydo-kernel/fixtures/pq.fixture.json`: `packages/kernel/test/rust-pq-fixtures.test.ts` keeps
  X-Wing as @noble/post-quantum computes it (keygen, encapsulation with given randomness,
  decapsulation), `crypto_box_beforenm` and `crypto_scalarmult_base`, and pq.ts's device links and
  share boxes sealed from fixed random bytes; `tests/pq.rs` must compute and seal the same, and
  open them. After changing pq.ts or upgrading @noble/post-quantum:
  `UPDATE_RUST_FIXTURES=1 pnpm vitest run rust-pq`, then `pnpm format`.
- `ensydo-kernel/fixtures/share-message.fixture.json`: `packages/kernel/test/rust-share-fixtures.test.ts`
  keeps what sharing.ts's openSpaceKey makes of good and bad share messages: valibot's output (the
  schema's keys in its order) or BadShareError with valibot's first issue; `tests/sharing.rs` must
  give the same. After changing ShareMessageSchema or upgrading valibot:
  `UPDATE_RUST_FIXTURES=1 pnpm vitest run rust-share`, then `pnpm format`.
- `ensydo-server/fixtures/route-policies.json`: the route policy table itself (`policy.rs`); the
  server registers only routes it names. A new route gets its line here, edited by hand.
- `ensydo-server/fixtures/mails.json`: the mails as they are sent (subject, text, HTML), which
  the templates must match byte for byte. A change to a template changes this file with it, by
  hand, in the same commit.
- `ensydo-kernel/fixtures/merge.fixture.json`: `packages/kernel/test/rust-merge-fixtures.test.ts` runs seeded
  random payloads through merge.ts (merge, normalize, setFields, keepMovedOn, mergeText,
  canonicalJson); `tests/merge.rs` must give the same `JSON.stringify`, key order included. After
  changing merge.ts or canonical.ts: `UPDATE_RUST_FIXTURES=1 pnpm vitest run rust-merge`, then
  `pnpm format`.
- `ensydo-kernel/fixtures/files.fixture.json`: `packages/kernel/test/rust-files-fixtures.test.ts` keeps
  libsodium's `crypto_secretstream_xchacha20poly1305` streams (every tag, with and without AD),
  what files.ts's `encryptFile` made (large files by SHA-256) and what `decryptFile` says to
  changed files; `tests/files.rs` must push and encrypt the same bytes from the same key and header,
  and refuse the same way. After changing files.ts or upgrading libsodium:
  `UPDATE_RUST_FIXTURES=1 pnpm vitest run rust-files`, then `pnpm format`.
- `ensydo-kernel/fixtures/records.fixture.json`: `packages/kernel/test/rust-record-fixtures.test.ts`
  keeps records record-crypto.ts encrypted with what each decrypts to (or its error);
  `tests/record_crypto.rs` must decrypt them the same. After changing record-crypto.ts or the
  dictionary: `UPDATE_RUST_FIXTURES=1 pnpm vitest run rust-record`, then `pnpm format`.
- `ensydo-kernel/fixtures/local.fixture.json`: `packages/kernel/test/rust-local-fixtures.test.ts`
  keeps rows local-crypto.ts sealed with the device's storage key (the record each opens to, its
  clear columns, its nonce), parent tags, sealed strings and rows that mustn't open;
  `tests/local_crypto.rs` must open them, and seal them again to the same bytes. After changing
  local-crypto.ts: `UPDATE_RUST_FIXTURES=1 pnpm vitest run rust-local`, then `pnpm format`.
- `ensydo-kernel/fixtures/account.fixture.json`: `packages/kernel/test/rust-account-fixtures.test.ts`
  keeps what account.ts writes from a counter for random bytes: what `bindDevice` keeps on the
  device, a master key sealed with todo's label and sealed anew by `unlockOnDevice`, and the key
  blob `openPasswordKeys` sets up on first use; `tests/account.rs` must write the same bytes from
  the same counter. After changing account.ts:
  `UPDATE_RUST_FIXTURES=1 pnpm vitest run rust-account`, then `pnpm format`.
- `ensydo-kernel/fixtures/chrono.fixture.json`: `packages/kernel/test/rust-chrono-fixtures.test.ts`
  keeps what chrono-node's readers find (en casual, en GB, de casual, `forwardDate`) in listed and
  seeded random phrases, at two instants in two zones (it sets `TZ` while it reads);
  `quickadd::chrono`'s test must find the same. After upgrading chrono-node:
  `UPDATE_RUST_FIXTURES=1 pnpm vitest run rust-chrono`, then `pnpm format`.
- `ensydo-kernel/fixtures/calendar.fixture.json`: `packages/kernel/test/rust-calendar-fixtures.test.ts`
  keeps what calendar.ts (on ical.js) reads from listed calendar files and seeded random repeating
  events, in Berlin and New York (it sets `TZ`), plus `toIcs`, `zonedTimeToEpoch` and
  `calendarContentHash`; `calendar`'s tests must give the same, except for the ical.js bugs
  `ical_js_bug` lists (there the kernel follows RFC 5545; the TS test skips the same ones). This one
  is ical.js's output and nothing writes it again: a change to the kernel's calendar that's meant
  to differ from it adds its case to `ical_js_bug` and the test's `icalJsBug`, with the reason.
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
- `ensydo-kernel/fixtures/export.fixture.json`: `apps/web/src/lib/rust-export-fixtures.test.ts`
  keeps what export.ts writes for each list of its records (`toJson(exportOneList(…))`, `toCsv`,
  `exportName`), with `fileSafe` and `repeatText` on their own; `ensydo-kernel/tests/export.rs`
  must write the same bytes. After changing export.ts:
  `UPDATE_RUST_FIXTURES=1 pnpm vitest run rust-export` in `apps/web`, then `pnpm format`.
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
  `smartTasks`, `viewDone` and `smartShown` as the workspace does them) for Anytime, Someday,
  saved filters and tags (`taggedTasks`); `tests/screens_views.rs` must lay them out the same. After changing either:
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
- `ensydo-core/fixtures/week.fixture.json`: `apps/web/src/lib/rust-week-fixtures.test.ts` lays
  out Your week (`week.ts`: the last seven days' done counts, what has waited too long and for how
  long); `tests/screens_week.rs` must give the same. After changing either:
  `UPDATE_RUST_FIXTURES=1 pnpm vitest run rust-week` in `apps/web`, then `pnpm format`.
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
- `ensydo-core/fixtures/importers.fixture.json`: `apps/web/src/lib/rust-import-fixtures.test.ts`
  reads generated TickTick, Google Tasks, iCalendar and pasted-text files with the web's parsers
  (and checks no task in them vanishes); `tests/import_parsers.rs` must read the same, but for the
  differences it lists with why. After changing a parser: `UPDATE_RUST_FIXTURES=1 pnpm vitest run
rust-import` in `apps/web`, then `pnpm format`.
- Prettier leaves the types' fixtures alone (`.prettierignore`) and git doesn't touch their line ends
  (`.gitattributes`).
