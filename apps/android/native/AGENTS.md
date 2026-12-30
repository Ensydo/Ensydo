# AGENTS.md: the native Android app

Jetpack Compose over the Rust core. Read [README.md](README.md) first (what it does, threads,
build and run); the repo's rules ([AGENTS.md](../../../AGENTS.md)) apply here too. This file is
how the app is put together, and how to add a screen without inventing a pattern.

## Rules

- **No app logic in Kotlin.** What a screen shows, in what order, what a tap does to the data:
  the core's (`crates/ensydo-core`, its screens in `src/screens/`). Kotlin parses the core's JSON
  into values, draws them and sends events. A missing field or event is a core change: ask its
  worker, or make it there (small, with its Rust test).
- **The main thread only draws.** No core call, JSON (building or parsing), SQLite, file or
  network work on it (README.md, "Threads"). A screen's view model parses off it
  ([`ScreenViewModel`](app/src/main/java/com/ensydo/nativeapp/screens/ScreenViewModel.kt)); an
  event's JSON is built in `send { … }`, on the core's thread. Take the tap's values (the time) first.
- **State is an immutable snapshot in a `StateFlow`.** Models are `@Immutable` data classes; lists
  in them are never mutated. A composable gets the snapshot and lambdas, nothing else.
- **Looks come from the tokens.** Colours, type, corners, motion: `LocalColors.current`, `Type`,
  `EnsydoTokens` (generated from the web's CSS, `pnpm tokens:android`; docs/style.md). No literal
  colour or duration; a missing token goes into the web's CSS first.
- **Stock Material 3 or our own:** [docs/components.md](docs/components.md) says which; stock
  components are styled from the tokens in `ui/Material.kt`, never one by one with literals.
- **Words come from the web's messages:** the string resources (`res/values/`, and `values-de`)
  take the message of the same name from `apps/web/messages/en.json` (`de.json`), read with
  `stringResource`.
- **Shared files nobody appends to,** so features built side by side don't conflict in the merge
  queue: a feature's new strings go in its own `res/values/strings_<feature>.xml` (and
  `values-de/`), not `strings.xml`, which keeps only the words several features use; a new Lucide
  icon goes in its own file, `ui/lucide/<Name>.kt` (copy one: the path data from lucide-static,
  `val LucidePaths.<Name>`), imported where it's drawn.
- **Every screen's root and every control a test taps has a `testTag`** (they're resource ids for
  UI Automator: the smoke run finds them by tag).
- **A look or feature in the making stays behind a developer switch** (`ui/DevSwitches.kt`, the
  web's `devFlag`): a `DevSwitch` in `DevSwitches`, `devOn(DevSwitches.Foo)` where the UI branches,
  off by default, on this device only (with `options` it's a choice between looks: `devPick`). It shows in Settings › Developer, which five taps on About's
  version list. Done = the switch and its `devOn` checks are removed.
- **Mark the feature** a screen or control implements with `// @feature:<id>` (the parity
  manifest's ids) on the line above it.

## The shell draws, the core decides

[ADR 001](../../../crates/docs/adr-001-core-pattern.md) and [core-pattern.md, "Screens: the view models"](../../../crates/docs/core-pattern.md#screens-the-view-models):
every screen is a core screen (`ScreenKey`: Today, List, Task, Search, …), shown with `Show` and
`Hide` while it's on screen, its model read with `screen(key)` after `effect: screens` names it.

- **Kotlin may:** parse a screen's model into `@Immutable` values (its `parse`, in a `*Model.kt`
  or the row's `TaskRow.parse`), keep the core's order, draw it, keep UI state (what's open,
  scroll, a drag), and send the core's events (a tap's write, a view option, `Show`/`Hide`).
- **Kotlin may not:** read a task's or record's fields from JSON outside those parsers; sort,
  filter or group tasks (sections, the done filter, Today's groups); work out labels, dates or
  counts; keep its own copy of tasks to edit optimistically. The binding has no flat view of
  tasks to read (`view()` is gone); what a screen lacks is a field on the core's screen, with its
  Rust test.
- [`ShellDrawsTest`](app/src/test/java/com/ensydo/nativeapp/ShellDrawsTest.kt) reads the sources
  and fails on such code; an exception there names its reason.

## How it's put together

- `core/`: the shell. `Driver` runs the core (README.md). `ScreenHub` is the core's screens for
  the app's screens: `watch(key)` shows a screen while it's watched, the core's `changed`
  reaches the watchers of that key, `read(key)` gets the published model. A test or preview
  passes a fake `ScreenSource`.
  What waits for a change it sent (a drop that stays where it was let go, a just-made list's page)
  waits for the store's answer, `LocalWritten` (`ui/Written.kt`), never a fixed time alone: a store
  can be slow, and the item would jump back though the change arrives.
- `nav/`: `Route` is every screen (its `coreKey` is the core's screen key), `Nav` the back stack
  (in `AppViewModel`, so a rotation keeps it; `RouteCode` keeps it in the saved state over the end
  of the process: a new route needs its word there). Back returns to the view before, as on the web:
  every view opened goes on top (`go`), a place of the bar too (`pick`), a view already on the stack
  moving up, at most `MAX_VIEWS` of them; on the last one back asks first (`ui/LeaveGuard.kt`).
  A view with more to show when its place in the bar is tapped again says so with `rememberPlaceAgain`
  (`ui/TapAgain.kt`), given on as `LocalTapAgain`; any other page (`Page`) scrolls to its top.
  What the bar and Browse light is `stack.shown()`, the topmost view of its own. `WithRouteOwners` scopes `viewModel { … }` to the route's place on the stack:
  leaving it clears the view model, and with it the screen's watch.
- `screens/`: one package per screen: its model, view model, composable. `ScreenViewModel` is
  the base; `today/` is the reference; `Stubs.kt` holds the task card's model and the stub
  of its full-screen route.
- `ui/`: shared composables and the theme. `Page` is a top-level screen's frame (the title in the
  header, which stays, and the scroller); `TaskRow` a task's row; `Destination` (in `App.kt`) draws each route's
  screen from the registrations of `screens/<feature>/<Feature>Routes.kt` (`RouteScope`), one line
  per feature. Browse's rows are `browseRows` (ui/BrowseRows.kt): a new row is an entry there, not a
  branch in a shared block.
- `AppViewModel`: the session, the open list, writes (`setDone`, `addTask`) and sync.

## How to build a screen

Copy `screens/today/` and follow it:

1. **The route.** Find it in `nav/Route.kt` (add it if it's new: a `data object`, or a
   `data class` with its ids, its `coreKey` and its `tag`).
2. **The model** (`FooModel.kt`): `@Immutable` data classes for what the screen draws, and
   `parse(json: JSONObject)` that reads the core's model (`crates/ensydo-core/src/screens/foo.rs`,
   camelCase JSON) into them. Keep the core's order; don't sort, filter or compute. Rows are the
   app's `TaskRow` where the screen lists tasks.
3. **The view model** (`FooViewModel.kt`): `class FooViewModel(screens: ScreenSource) :
ScreenViewModel<FooModel>(screens, Route.Foo.coreKey)` with `parse = FooModel.parse`. Events
   it sends go through `screens.send { JSONObject()… }` (the core's `Event` for the feature);
   writes the app already has (ticking) go through `AppViewModel`.
4. **The composable** (`FooScreen.kt`): `FooScreen(vm, …)` collects `vm.state` and calls the
   stateless `FooContent(state, …)`, which draws a `Page` (`Loading` and `Failed` draw nothing
   but the frame; `Ready` the model) with `items(…, key = …, contentType = …)` and stable keys.
   Add `@Preview`s (light and dark, 412 dp) of `FooContent` with a sample model.
5. **Wire it:** register its route in its package's `FooRoutes.kt`
   (`fun RouteScope.fooRoutes() { on<Route.Foo> { FooScreen(viewModel { FooViewModel(vm.screens) }, …) } }`),
   and add `fooRoutes()` to `Destination` (`ui/App.kt`), in alphabetical order.
6. **Test it:**
   - the model's parse on a JSON shaped like the core's (`FooModelTest`, Robolectric for org.json);
   - a screenshot of `FooContent` light and dark at `w412dp` (`FooScreenshotTest`, Roborazzi):
     `./gradlew :app:recordRoborazziPlayRelease` records `app/screenshots/*.png`, commit them;
   - a test that draws with Compose takes its rule from `composeRule()` (`testing/MainThreadDispatcher.kt`),
     not `createComposeRule()`: that one can write Compose's state off the main thread and miss a redraw;
   - what a user does on it, in the emulator smoke (`smoke/smoke.sh`) when it's a main path.
     To see it on the real app (gestures, keyboard, system bars, video): [inspect/](inspect/README.md).
7. **Check:** `./gradlew :app:verifyRoborazziPlayRelease :app:assemblePlayRelease` (the unit tests, and
   the screenshots compared with the committed ones, as CI does), then look at the screenshots against the web's screen at
   412 dp, light and dark.

## Check locally before you push

CI's native gate (`native-app.yml`) takes ~12 minutes a round; the same checks, apart from the
emulator, take minutes on a 4-core Linux machine, and seconds once warm. So run them first and push
when they're green, and let CI add the emulator smoke, which needs KVM:

1. the core: `crates/dev/core-android.sh apps/android/native/build/rust-core x86_64` (~2 min cold);
2. `./gradlew :app:verifyRoborazziPlayRelease` in `apps/android/native` (~2 min cold, seconds warm):
   the unit and model tests and the screenshots compared;
3. a Rust change: `cargo test -p <crate>` and `cargo clippy -p <crate> --all-targets` in `crates/`.

Gradle gets 429 from Maven Central now and then on shared networks. A Gradle init script (in
`~/.gradle/init.d/`) that sets every repository at `https://repo.maven.apache.org/` to Google's
mirror of it, `https://maven-central.storage-download.googleapis.com/maven2/`, avoids that.

## Commands

Mermaid (the notes' diagrams) is copied into the assets from the web's `node_modules`, and the drawing editor's page is built there with Vite (needs `node`): `pnpm install --frozen-lockfile --filter @ensydo/web` once (the release job downloads the lockfile's tarball, checks its hash and passes `-PmermaidJs=<file>`, and takes the page from its `drawing-page` job: `-PdrawingPage=<dir>`). From `apps/android/native`, with the core built (`crates/dev/core-android.sh build/rust-core x86_64`
from the repo root, or `-PensydoCore=<dir>`):

```sh
./gradlew :app:verifyRoborazziPlayRelease          # unit and model tests, screenshots compared (CI)
./gradlew :app:testPlayReleaseUnitTest             # the same without comparing the screenshots
./gradlew :app:recordRoborazziPlayRelease          # records the screenshots anew (a change on purpose)
./gradlew :app:assemblePlayRelease                 # the APK
pnpm tokens:android                                # (repo root) Tokens.kt from the web's CSS
```
