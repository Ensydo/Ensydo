# The native Android app

Jetpack Compose over the Rust core (phase 6 of the Rust roadmap): `ensydo-core` through its
UniFFI binding (`crates/ensydo-core-uniffi`), with local data in SQLite (`ensydo-store-sqlite`).
The Android app Ensydo releases, as `com.ensydo.app`: the update in place of the Capacitor app
([the switch](../../../docs/native-switch.md); `ensydoAppId` in `gradle.properties`), whose code is no longer in the repo
([why](../../../docs/decisions/the-old-android-app-is-gone-from-the-repo.md)). Why it's a build of its own beside `../android`, which holds the watch app and the shared module: [the decision](../../../docs/decisions/the-native-android-app-is-a-build-of-its-own-beside-the-capacitor-app.md).

## What it does so far

- **Sign in** with email and password to an account another device set up (the core derives the
  login keys and opens the key blob; creating an account comes with the core's account flow).
- **The last opened list**, read from local storage before anything touches the network, so a
  cold start shows it offline too; then the sync engine opens and syncs in the background. A
  list is read by windows (`screens/list/`, iwSTm6K1): the core publishes its parts and the rows
  of the window the page asked for (`window`, moved as it scrolls; a row not read yet is an empty
  row of its height), so a change to a list of 20,000 tasks costs about what one of 2,000 does
  (`ListScaleRealCoreTest`, on the real core: about 1.5 ms at 2,000, 2.4 ms at 20,000; read
  whole, it is about 20 ms and 280 ms).
- **Add a task, tick one**, written through the sync engine and pushed soon after; **Sync now** in
  the account sheet. Other devices' changes arrive live while the app is on screen (the server's event stream; polled only while it's down); a new device's first sync says it's getting the tasks in the pages' place, and a sync a server limit holds back (or refuses for an old version) says so in a banner under the page's title. A new task goes through the core's quick
  add, which reads the title's dates and tags and picks the task's order, like the web.
- **The notes editor** (`notes/`, AhwwSInz): `NotesEditor(markdown, onChange)` shows a
  note's Markdown as the core's rows (`markdown_open`, `markdown_edit`: paragraphs, headings, lists,
  nested checklists, quotes, inline marks, code blocks and tables: a table is a grid of cells that
  are fields, scrolling sideways when wider than the note, and Tab and Shift+Tab move between its
  cells, Tab in the last one adding a row, as on the web) and sends what the
  user types, Enter, Backspace, Tab, a checkbox and a paste to the core, which does the edit as the
  web's editor does and answers with the new rows and the Markdown. A copy of a range of cells puts
  their text and an HTML table on the clipboard (`markdown_copy_html`, `ClipData.newHtmlText`); a
  paste sends the clipboard's HTML beside its text, and the core pastes the cells of a table in it
  (copied here, on the web or in a spreadsheet) as a grid and what a page, a document or a mail puts there
  as the headings, lists, quotes, code and marked text it is, as the web's editor does. `NotesEditorState` calls the
  core on its own thread, in order, and shows only the answer that counts every edit sent. The task
  card shows it under the title. **Links:** the core's rows say per link where it opens and whether
  it points to a task of the signed-in server (`markdown_open`/`markdown_edit` take the server's
  address; `links`: `url`, `task`, `bare`); a tap on a link opens it in the browser, a tap on a link
  to a task closes the open card (so a changed title is kept) and opens that task: in the card
  when it is in the open list, else in the read-only stub card route; a link to a task this device
  doesn't have, or to a list of the server, opens in the app as a link from outside does (`app`; never the browser),
  which says so when it isn't shared. The links in a list's description do the same. A pasted one is a chip with the task's title (the core's
  task card lists the titles, `linked`; a task this device doesn't have shows its code), as the web
  draws them until the caret touches one, when its address shows to edit it. The chip colours are
  derived colours in `ui/Theme.kt` (`chip`, `chipQuiet`), mixed from the web's `.task-link` rule. Ctrl and B, I, E or
  Shift-S mark the selected text, or what is typed next (`toggleMark`, the core's stored marks).
  `NotesView` draws a text that is only shown (a comment) the same way, its links with a menu to open
  or copy them.
- **Routines** (`screens/routines/`, AfFlrjpk): the web's Routines page at phone width, its Table:
  the core's `routines` screen in its groups (categories with their headings), each routine a row
  of its icon, name, streak and its last days, as many as fit beside the names (5 to 14, as
  `routines-days.ts`), coloured as the web's days; archived routines folded at the bottom. A tap
  opens its details in a sheet (the core's `routine` screen, watched while it shows): kind and how
  often, the streak, days without or due day, today's ring, the year's days, the three numbers and
  the month calendar (the core's `routineMonth` screen: ‹ and › show another month; a tap on a past
  day cycles it or opens its Add sheet, as the core says). Its ⋯ menu archives, restores and
  deletes it (the core's `routine` `set` event), with an Undo toast. Its Edit routine, the + on
  Routines and the hold menu's Routine open the editor in a sheet (the core's `routine_editor`
  call keeps the draft and its rules; Save is the `routine` `save` event): name, description,
  kind, How often (presets and Custom), How much, the icon and colour (the icon's tile: the
  palette or a custom hue; any Lucide icon by search or a few hundred in everyday groups, or an emoji, from the assets
  `pnpm icons:android` writes, `tokens/icons.ts`) and the reminders' times (our time picker,
  `ui/TimePicker.kt`). The line under the page's title says
  which routines show ("5 of 7 routines") and opens their switches; what the marks mean is the
  last row of the View menu. Today has the routines due as small circles in the new navigation: a
  circle checks in, its name with the chevron opens the details.
- **Diagrams** (`notes/Diagram*.kt`, `app/src/main/assets/diagram/`, [the decision](../../../docs/decisions/the-native-android-app-draws-mermaid-in-a-hidden-offline-webview.md)):
  a ```mermaid code block (the core's row says `diagram`) is drawn as its diagram with a small Edit
  button that shows its code with the diagram under it, Done to go back. A tap on it shows it full
  size in the attachments' viewer (`DiagramViewer`). One hidden WebView with
  the web's Mermaid (copied into the assets from `apps/web/node_modules` at build time: run
  `pnpm install --frozen-lockfile --filter @ensydo/web` first; the release job instead downloads the lockfile's tarball, checks its hash and passes `-PmermaidJs`) draws it offline and answers with a PNG;
  `DiagramDrawer` keeps the pictures by text and theme and asks one at a time. A comment's
  diagrams have no Edit.
- **Drawings** (`drawing/`, Dm6amjU1, [the decision](../../../docs/decisions/the-native-android-app-draws-in-the-webs-excalidraw.md)):
  a tap on a task's drawing opens it in the web's Excalidraw, a page of its own
  (`apps/web/src/lib/drawing/android`, built into the assets `drawing/` by `app/build.gradle`) in a
  locked-down WebView (`DrawingPage`). `DrawingSession` is the app's end of its message port. What's
  drawn is written every few moments to a file of the app (`DrawingDrafts`), closing sends that
  as an edited picture is sent (the core's `replace`, with Undo), and what an ended app or a failed upload
  left is offered on the task's card. A comment's drawing, and one in a list shared to look at,
  opens to look at. Not yet: starting a new drawing.
- **Reminders** (`reminders/`, 9XB7nBy1): tasks' and routines' reminders fire as in the Capacitor
  app, with the app closed, offline, after a reboot and across time-zone changes: the core's
  `alarms` screen, sealed on the phone and armed through `Alarms` in `:shared` (one exact alarm).
  Done, Snooze 15 min and Tomorrow morning on the notification write through the core without
  opening the app (within one broadcast's time: about 10 s, else the next sync pushes it). A tap
  is kept on disk first (`PendingActions`) and the next alarm armed from the kept alarms at once,
  so a process killed seconds after it loses neither; a WorkManager job (`ReminderWork`) or the
  app's next start writes what a killed run left (x9r0Vqk6). The
  emulator smoke run fires one with the app's process gone and taps its Done. The permission
  (Android 13 on) is asked once, with why first (`NotifyExplain`, "Turn on reminders"), when the
  phone first has a reminder to fire; a task's Reminders page says when they can't show here, with
  Turn on (`NotificationsOffNote`). After each sync the core tells the server when the
  reminders fire (`reminder` `upload`: times and tokens, as the web's `uploadReminders`), so
  Settings › Notifications' "Email me when a reminder is due" (`ReminderEmails.kt`, `ReminderEmailsModel.kt`, the core's
  `reminderEmails` and `setReminderEmails`) follows changes made on the phone (a1jkqT0O). Not
  yet: the Capacitor app's richer body lines (due label, routine progress). Behind the developer
  switch "Sync in the background" (`BackgroundSync`, a1jkqT0O step 1), a unique periodic job
  (`SyncWork`: 15 min, a network required, exponential backoff) syncs an account while the app
  is closed with a core of its own (the app's own core when it's open; the app's start cuts it
  short), uploads the schedule and keeps and arms the alarms the pull changed; nothing for a local
  profile.
- Upcoming (`screens/upcoming/`): the core's Upcoming, read by windows as a list is, its groups
  (pinned, overdue, each day of the week ahead, later, no date) with the list's headings and rows.
  With the usual bottom bar (developer switch `BarTrial`) it's `UpcomingPlace`: a switch in its header,
  which stays put, shows the list or the calendar in its place, kept on the device.
  Under the header the week (`WeekStrip`, from the core's `calendarDays`) scrolls away with the
  title (under the old header it stays put and follows the day the list is at): a tap goes to a day, and a day the list doesn't have opens the calendar.
  Pulled down it's the month (`StripPull`; the core's `calendar`), until a day is picked or Back.
- **Settings, its sections** (`SettingsSections.kt`; FBi7xRUQ): the web's phone layout, the
  sections in their groups as the core's Settings screen lists them (`sections`, settings.rs
  `SECTIONS`), each opening its page on the back stack (`Route.SettingsPage(id)`, the web's section
  id); the search box finds settings by the core's index (`search`, search.ts `ROWS`) said in the
  app's words, and sections by name and description, matched off the main thread. Pages not built
  yet show Not yet (Profile, Privacy & security, Data, Templates, …). About (`SettingsAbout.kt`):
  the version, the website, guide, code, the apps' download page and the Play listing in the
  browser; its Open-source licenses (`Route.Licenses`, `SettingsLicenses.kt`) are AboutLibraries'
  (its Gradle plugin writes each build's `res/raw/aboutlibraries.json` from the dependencies'
  POMs; its Material 3 list, coloured from the tokens), and in the same list the Rust core's crates
  and the npm packages in the assets (Mermaid and what it's built from, Lucide, emoji):
  `res/raw/bundled_libraries.json`, checked in, written by `pnpm licenses:android` after a change
  to the crates or those packages (its tests fail until then: `tokens/licenses.test.ts`,
  `crates/ensydo-core-uniffi/tests/licenses.rs`).
  Help: the guide (the website's), the synced tips switch, and Show all tips again (`tips` on,
  `tipsSeen` emptied, as the web's).
- **Settings › Appearance** (`screens/settings/`, `ui/Appearance.kt`, FBi7xRUQ): the theme (Light,
  Dark, System), and this device's density, text size and animations, kept per device as the web
  keeps them (SharedPreferences `appearance`, the web's localStorage names; read off the main
  thread at start, the first frame waits for it). The account sheet's theme switch writes the
  same store, which hands a new theme to the system (`ThemeChoice.apply`, so the splash follows);
  a theme kept by the sheet before (prefs `ensydo`, `theme`) is taken over. `EnsydoTheme(appearance)` applies them at once:
  the text size scales every sp (the web's root font size; `TextScale`), the density sets the task
  rows' padding (`LocalRowDensity`, `RowDensity`), and Animations Off (or the system's Remove
  animations) makes the durations through `LocalMotion` 0. Not yet through `LocalMotion`: the stock
  M3 components' own motion (sheets, dialogs, segmented buttons).
- Predictive back (`ui/BackPeek.kt`, 8Etc6fBo; off by default: `DevSwitches.PredictiveBack`, without it
  Back only closes): under the back gesture the open card, the search and
  a header card shrink to 90 % and move away from the edge swiped (`PeekBack`, `Modifier.peekBack`);
  let go they close from there, taken back they return. With reduced motion they only close.
  A page does the same over the page below it (`ui/PageStack.kt`), which is really drawn there and
  stays as it is when it comes to the top; while it's below it gets a `Chrome` of its own and
  `RouteScope.below`, so what it tells the app waits until it's on top. The bar's open card starts to
  close (`BarCardState.back`); the bar itself never moves.
- Quick access over the app (`ui/DevQuick.kt`, V0rpCec4; off by default: `DevSwitches.QuickAccess`): a movable
  button that opens Settings › Developer and goes back. It is a window of its own, no larger than the button, so
  touches beside it stay the app's, and goes on top again when a sheet or dialog opens. The inspector's tree
  doesn't have it: touch it by its place (`inspect/steps/quick-access.steps`).
- Looks to try (6XKp4yOX; `DevSwitches.looks`, Settings › Developer › Looks to try, with presets and a
  reset; off by default, but for header F, the usual one, MGk4MvrT): how islands stand out (`ui/IslandLook.kt`), the items' colour in groups D, the
  list showing through header F, and glass (`ui/Glass.kt`): what's behind is drawn into a layer
  (`Modifier.glassSource`), which a `Pane` draws again, blurred by the platform's RenderEffect, recorded
  anew before each frame of the window. Android 11 and older don't blur: nearly solid instead. A sheet
  is a window of its own, so its glass shows a still picture of the app. Text on glass takes
  `EnsydoColors.onGlass`, which makes quiet text as strong as a page full of text behind it needs.
- Under header F, the one that stays, the title of the section you're in stays too (`ui/StuckHead.kt`, 6aetNYqr):
  drawn over the list a second time, so the list's items and places are the same as under any header, and the one
  in the list is hidden meanwhile. A page says which item is in which section (`SectionHeads`). What a finger or
  a scroll has to know of it: `StuckHead.cover` (px of the list), `over` (it's the drop target in its place's stead).
- A long task in its card (`ui/CardScroll.kt`): the title sticks at the top cut to its first line (moved
  and clipped in the draw phase, never laid out again), and what scrolls fades out under the bottom row.
  What's written in or jumped to is brought between the two (`CardIntoView`).
- The card's motion is tested at fixed clock times (`CardMotionTest`): cut short, it goes on from
  where it's drawn. Move a test's finger by fractions of a pixel: Compose leaves out a move that
  ends at the same place in a node that follows it.
- An area's page (`screens/area/`, ZqLVYZTM): an area's heading in Browse opens it (`Route.Area`).
  The core's area screen, read by windows as a list is: each of its lists' heading (mark, name,
  open count) over its open tasks, subtasks under them; a heading opens its list over the area,
  so back returns to it. Not yet: the completed subtasks and the page's Done section (not in the
  core yet), a row's section (the core's area rows carry none), dragging a task to another
  list, the area's board, menu and New list here. An area gone while open leaves for the Inbox.
- **Settings, synced** (`SettingsViewModel`, the core's Settings screen; FBi7xRUQ): the page colour
  in light and in dark, the sidebar's counts and progress, and what swiping a task right and left
  does. One `SettingsViewModel` for the activity reads them; a change is the core's `settings`
  `update` event and shows once the core publishes it. The page colours go into this device's
  copies (`ensydo:light-bg`, `ensydo:dark-bg` in `appearance`), which `EnsydoTheme` applies from the
  generated `LightPages` / `DarkPages` (`pnpm tokens:android`, from layout.css's
  `html[data-light-bg]` / `[data-dark-bg]`). The rows' swipes are the Settings screen's `swipes`,
  worked out by the core per row kind (a note only what fits it; `LocalSynced`, `rowSwipeActions`):
  select, complete, delete, and start on Today or Tomorrow (the core's batch `date` with
  `{"days": n}`); Pick date and Menu do nothing yet (no row date editor or row menu). Browse hides its
  counts when they're off. No accent picker, as the web's. Not yet: the formats, the Notes view.
- **Settings › Notifications** (`SettingsNotify.kt`, `NotifyDevice`; FBi7xRUQ): this device's
  notifications (whether Android allows them, read off the main thread and again on resume; the
  switch asks with Android's prompt, else opens its notification settings) and the test one
  (`Notices.test`, on the reminders' channel); the synced default reminder, overdue digest and
  streak reminder, whose choices and picked one are the core's (`notify`, `reminderWords`); On this
  phone (`SettingsHealth.kt`, `reminders/DeviceHealth.kt`, the Capacitor app's health check):
  notifications (the reminders' channel included), exact alarms, battery optimisation, the unused-app
  pause and a restricted standby bucket, each with Fix (the system's page for it), the next
  reminder, and a test reminder in a minute through an exact alarm; and the activity and own-devices
  switches.
- **Settings › Language** (`ui/Language.kt`; FBi7xRUQ): System, English or Deutsch, Android's
  per-app language (`LocaleManager`, `res/xml/locales_config.xml`), which the system keeps and
  applies at once by starting the activity again; `AppViewModel.languageShown` then starts the
  core's screens again in it. Android 12 and older have no per-app language: the app keeps the
  choice itself (`LegacyLanguage`: its preferences, the activity's context made in it from
  `attachBaseContext`, the activity started again on a change), as AppCompat does.
- **Settings › Text size and Animations** (`ui/TextScale.kt`, `ui/MotionScale.kt`; FBi7xRUQ): the
  text size multiplies the system's font scale in the content's context (`TextScaleContext`), so
  the stock sheets, menus and dialogs, which are windows of their own, follow it too. Animations
  Off stops ours (`LocalMotion`) and Compose's own: the window's recomposer takes
  `AppMotionScale`, the system's animator duration scale, or 0 while Off.
- **Search** (`screens/search/`, `ui/Search.kt`): the core's search, one screen per text typed
  (the results stay until the next text's are in). With nothing typed it shows the recent tasks,
  the recent lists and the tags, each under its heading; the lifted field the tags, lists and
  tasks found, each task with its marked words and where else they are (description, checklist,
  tag, file). Filters are chips above the field (M3 `FilterChip`, a tap takes one off), with the
  kinds to add (Tag `#`, List `in:`, Person `@`, Status `is:`): a filter being typed shows what
  can follow it, from the core, and a pick (or a tag tapped) becomes a chip. The chips go to the
  core as words before what's typed. A search run (a result picked, Search on the keyboard) is
  kept on this device (`RecentSearches.kt`, five, as the web keeps them) and shows under Recent
  searches after Show more, where a tap runs it again. A word found in a comment says who wrote it
  and how long ago (the core's name and `ago`, worded by ICU's `RelativeDateTimeFormatter`). Older
  completed tasks are found from the first letter: the core reads every record at start, so
  there's nothing left to load as on the web. Not yet: backspace taking the last chip off, the `?`
  tips, the commenter's avatar, events and the related tasks. A swipe down closes the lifted
  search from anywhere its content is at the top (`ui/SwipeDown.kt`). With nothing typed and no
  filter, closing the keyboard closes it too (`ui/KeyboardClosed.kt`). Android only says that the
  keyboard is gone, never why, so what else takes it away is ruled out: the window's size or focus
  changing, the app leaving, another keyboard app, keys of its own. Settings' search in the header
  (`ui/HeadSearch.kt`) closes by the same rule.
- The navigation and look of the spike (`spike/rust-android`).

## How it looks

[docs/design.md](../../../docs/design.md) holds the rules. Four to keep in mind here:

- **No hairline outlines** round groups or controls. Good: `Group` on a `GreyPage`, rows apart by space. Bad: `Modifier.border` round a group, a divider between its rows.
- **An item's surface is lighter than what it lies on**: `LocalColors.current.item` (white on grey in light, a lighter grey in dark). `LookContrastTest` checks it.
- **Colour sparingly**: only for what means something. Good: a menu's icons in `foreground`, Delete in `destructive`. Bad: a colour per action.
- **Buttons and tick boxes are ours** (`ui/Material.kt`, `ui/Widgets.kt`), not Material's: buttons have soft corners, a tick box is a task's box. Good: `com.ensydo.nativeapp.ui.Button`, `Checkbox`. Bad: `androidx.compose.material3.Button` (a pill), its square `Checkbox`. `StockControlsTest` checks the imports.

## How it's built

- `app/src/main/java/com/ensydo/nativeapp/core/`: the shell. `Driver` is the driver loop of
  `crates/docs/core-pattern.md` (storage requests to `SqliteStore` as the core wrote them, server
  requests over HTTP, every answer under its id, one core call at a time). Signing in and the
  cold start's unlock are the core's account flow (`signIn`, `unlock`): the password goes to the
  core, which derives the keys, opens the master key and keeps its device copy in the store.
  `DeviceKeys` (`Account.kt`) keeps the session and the storage key sealed with the Keystore
  (`Vault`, from `:shared`).
- `AppViewModel`: the session, sync and the open list's id as Compose state, taps as the core's
  events. No task logic: what a screen lists is the core's screen for it (`screens/`, `ScreenHub`).
- `ui/`: the screens.
- `:shared` is `../android/shared`, the Kotlin both Android apps build from.

## Threads

- **Main thread: it only draws.** No call into the core (`uniffi.*`), SQLite, crypto or Argon2, JSON
  (building or parsing), file, SharedPreferences or network I/O. A tap takes plain values (the
  time, an id) and hands the rest on; `AppViewModel` holds an immutable `UiState` in a `StateFlow`
  that the screens collect.
- **Core thread (`ensydo-core`):** the one thread that enters the core. `Driver.send`
  takes a lambda that builds the event's JSON there; the sync and account notifications are
  parsed there too and reach the view model as immutable values (`SyncNote`, `AccountNote`).
- **Store thread (`ensydo-store`):** the core's storage requests, one at a time in the order asked
  (`SqliteStore.carryOut`); the answer stays in Rust and goes back to the core thread
  (`Core.resolveStored`), so reading a large account's every record at start neither goes through
  JSON nor holds up the events meanwhile. Closing the driver waits (at most 5 s) until every
  storage request asked was answered, so a write's second step isn't cut off.
- **HTTP pool (`ensydo-http`):** the core's server requests; the answer goes back to the core thread.
- **Files thread (`ensydo-files`) and transfer pool (`ensydo-transfer`):** the core's `transfer` requests (an attachment's stream, `core/Transfers.kt`): reads of the picked file, appends and discards one at a time in the order asked; uploads and downloads on the pool, beside the API's requests. The core seals and opens; neither a file's name nor its bytes is logged.
- **Compute thread (`ensydo-compute`):** the core's `compute` requests (the login keys' Argon2, 256 MiB each by default), one at a time, passed to the binding's `compute` as they came; the answer goes back to the core thread. Neither is read or logged: they hold the password and the keys.
- **`Dispatchers.IO`:** keys, sign-in (Argon2), opening the store, SharedPreferences.
- **Guards:** `OffMain.check(what)` runs before every core, key and sign-in call (debug builds
  throw, release builds log once); debug builds also run StrictMode on the main thread (disk,
  network and slow calls kill the process).

## Build and run

```sh
pnpm install --frozen-lockfile --filter @ensydo/web                     # Mermaid, which the build copies into the assets (diagrams)
crates/dev/core-android.sh apps/android/native/build/rust-core x86_64   # the core, and its Kotlin bindings
cd apps/android/native
./gradlew :app:assemblePlayRelease      # app/build/outputs/apk/play/release/app-play-release.apk (debug-signed)
./gradlew :app:testPlayReleaseUnitTest  # the shell's JVM tests
```

`core-android.sh` needs cargo-ndk, the NDK, the Rust target of each ABI (`x86_64` for the
emulator, `arm64-v8a` for phones) and `uniffi-bindgen` at the version in `crates/Cargo.lock`
(the script says how). Another output directory: `-PensydoCore=<dir>`.

## Releases

`.github/workflows/release.yml` builds the app (`android-native`: the core for `arm64-v8a` and
`x86_64`, R8 on, the Play build, unsigned with `-PensydoUnsigned=true`; the version code and name
are the release's), `android-sign` signs it, and it goes on the `vX.Y.Z` release, where servers
offer phones the first `.apk`, and to Google Play's internal track.
The bundle also holds the core's function names, so Play shows a crash in Rust readably
(`BundleSymbols` in `app/build.gradle` fails the build without them, or when a library for phones still
has its own). Its Gradle dependencies are
pinned (`gradle/verification-metadata.xml`, strict in CI and the release: `../README.md`,
"Dependency verification"); after changing one, run `apps/android/scripts/verification-metadata.sh`.

## CI

`.github/workflows/native-app.yml`, part of the gate: CI's plan calls it on pull requests and in
the merge queue when they touch this app, `:shared`, the crates or the CLI, and in full runs
(`NATIVE_SEES` in `packages/release/src/pr-gates.ts`); Run workflow starts it on its own. It runs the unit tests, the APK, and `smoke/smoke.sh` on an emulator against the Rust
server (`smoke/compose.yaml`), with the CLI as the account's second device: sign in, the CLI's task
shown, a task added and one ticked in the app and seen by the CLI, the CLI's next task shown after a
cold start. `smoke.sh` is split over three emulators (`SMOKE_PART`): `smoke` does the above,
`smoke-attachments` the files on a card, `smoke-words` the words in pictures. `smoke`
times five cold starts to the last opened list painted (`reportFullyDrawn`, the log line
`EnsydoStart listPainted <ms> ms`) and writes the median to the run's summary; the goal is
≤ 1 s on a phone. It fails when even the fastest start takes over 7 s (a normal one there: 2–4 s).
To compare two builds or see where a start's time goes: [inspect/](inspect/README.md#cold-starts). Screenshots and logcat are the run's `ensydo-native-smoke` artifact.
To look at a screen, a gesture or an animation of the real app yourself, run a list of steps on the
emulator: [inspect/](inspect/README.md). A random user, and the app ended at any moment: [monkey/](monkey/README.md).
