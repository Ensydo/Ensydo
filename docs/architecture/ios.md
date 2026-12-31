# iOS app

Part of [the architecture](../architecture.md).

`apps/ios`: a native app in SwiftUI over the Rust core (`crates/ensydo-core-uniffi`), as the native Android app is one in Compose. It runs in the simulator only so far; what it can do is the `ios` column of [features/manifest.ts](../../features/manifest.ts). It looks like the Android app, except where iOS has its own way (sheets, menus, back swipe). It's not in a release and not signed. How to build it: [apps/ios/README.md](../../apps/ios/README.md).

## The parts

- **`EnsydoCore`:** the bindings UniFFI generates from the core's static library (`scripts/core.sh`, gitignored). The library comes as an XCFramework for the simulator and as a plain archive for `swift test` on Linux or a Mac.
- **`EnsydoKit`:** a Swift package without any UI, so its tests run the real core on Linux too.
  - `Driver.swift` is the driver loop ([the contract](../../crates/docs/core-pattern.md)): `update` gives requests, each is carried out and answered once with `resolve`. The core runs on one serial queue, the store's requests on another (`SqliteStore.carryOut`, sealed SQLite from `ensydo-store-sqlite`, whose rows go straight back to the core without passing through Swift), a server's through `Transport`. In local mode that's `NoServer`, which answers "offline".
  - `Screens.swift`: `ScreenModel` holds one screen as the core tells it (Today, Browse, a list), decoded off the main thread. A view shows it with `.task { await model.run() }`; the screen is open in the core for as long as the view is there, and is read again when the core says that it changed.
  - `Listing.swift` is a list's screen with how this device shows it (sort, group, title lines, completed). The choices are kept in `UserDefaults`, per list and as the default for the others; what they come to is the core's work.
  - `Session.swift`: the app's state (opening, welcome, open, failed) and what a user can do. Every change is a core event ([DR-2](../decisions/2026-12-21-every-user-change-is-a-core-event.md)); Swift builds no records.
- **`Ensydo`:** the app. System navigation, sheets and Dynamic Type; colours, type, corners, sizes and motion from Android's `Tokens.kt` and `Theme.kt`, which come from the web's CSS (`scripts/tokens.ts` writes `Look/Tokens.swift`; type grows with Dynamic Type, `Look/Type.swift`); Lucide icons from the shapes Android ships.

## Local mode

"Get started" makes a profile: a random user id and a random key for the store, kept in the Keychain (`Keys.swift`: only this device, readable after the first unlock since a restart, never in a backup), then `account.startLocal`, which makes the profile's keys in the core, and `lists.ensureInbox`. Every later start opens the store with that key and sends `account.unlock`; one that never finished is done again (the core keeps the keys it finds). The Keychain outlives the app on iOS and its files don't, so a profile without its store counts as none. **Losing the Keychain entry loses the data**, as in the Android app's local mode: there's no backup file yet.

A profile that doesn't open (a wrong or missing key) is kept and shown as such, never replaced by a new one. A store without a key (a backup restored to another phone) can be put aside to start anew; it isn't deleted.

## Settings

The account sheet (from Browse) leads to Settings; only sections that work are there. What syncs (time format, week start, counts, the default reminder, the overdue digest, tags) is the core's `settings` screen, kept on show for the whole session (`Session.settings`). `Formats` turns the time format into a locale that `Words` and the date pickers read. The theme is this device's own, set on the windows so sheets and alerts follow it. Language, text size and animations are iOS's own settings.

## With an account

The password goes to the core, which derives the login keys; the server never gets it. The store is made before the server answers, so a sign-in keeps its profile under `unfinished` in the Keychain until it went through: a start that finds one removes its store. The session's token is in the Keychain with the profile.

Later starts unlock with what's on the device and open the app; the sync runs behind it (`SyncPoll`): at once, 0.8 s after a change, when the network is back, and when the server's event stream (`SyncStream`, open while the app is on screen) says that another device changed something. Without the stream it polls with a growing pause. A login the server ended (`Session.sessionEnded`: logged out from another device, the password changed) locks the app by itself, as Android does (`EndedLogin.swift`): at once on screen, else as soon as it's shown again or started (`over` in the Keychain says so), but not while something is being asked of the core, a new recovery key is on show or a form has text in it that's nowhere else (`.unsaved`). What a closed form left is kept in memory for the same store's next log-in (`Unsaved.swift`). The pages go first, so that what's typed in them is written; then the core drops the account's keys. The store stays, sealed, with its key in the Keychain (`ended`), and only the same account's log-in opens it again, unsynced changes included; or the start screen's "Remove from this phone" deletes it. Signing out syncs first and asks before it drops changes the server doesn't have, then removes the store. Making an account is only on the web so far.

`close()` lets a write that's under way finish (it's a read and then a write), and drops what the server still answers.

What's typed in a card's "Add item" and "Add a subtask" and not added yet (`CardLines`) is kept in the store, sealed as all in it, a second after the last key and when the app leaves the screen. It's there again when the app was ended, the task was moved to another list or it came back from the trash. Closing the card adds it.

A start opens the view that was open last (`LastView`: its word in the user defaults, only ids and names of the app's own views, never a tag). A list or a filter waits for the core's Browse page, which has its name and icon; one that's gone gives Today. The welcome page forgets it.

What Search offers with nothing typed (`Recents`: the tasks and places opened last, the last five searches) is one entry in the Keychain, as a search's words are content. It names its store: another profile's replaces it, and it goes with its profile's files.

**The Today widget** (`EnsydoWidget`, a target of its own) has neither the core nor the app's keys. The app leaves what it shows, today and the coming days as the core works them out (`screens/glance.rs`), in one Keychain entry (`GlanceBook` in `EnsydoGlance`; [what's in it](../crypto-details.md#the-devices-storage)), and has iOS draw it anew whenever that changes (`Glancing.swift`); the widget turns the day at midnight by itself. Its buttons are App Intents that run in the app (`WidgetIntents.swift`): a box is a `LiveActivityIntent`, for which iOS starts the app in the background, the others open the app. A tick is noted in the entry first, so its row is gone at once, then goes to the core as a reminder's Done does, and only then is the note removed: one that couldn't be written waits for the next start (but goes with the entry when the profile does: the task is open again then, even where an ended login's store waits for the next log-in), and one for a task that's done, gone or moved on does nothing. Ticks are written before the first screen is there and before a sign-out counts what isn't synced. The entry belongs to the open profile: another one's, or one left when nobody is logged in, is deleted at the start. A few files of `Ensydo/Look` are built into both targets (the exceptions of the `Ensydo` folder in the Xcode project), so the widget's rows look like the app's.

**The list widget** (`ListWidget`, a second one of that target) is of any list, the Inbox, Today or Upcoming (`GlancePlace`), chosen as it's added and changed by holding it (`ListWidgetIntent`; the choice is read from the entry, without the app). It shares the Today widget's entry, ticks, rows and frame (`GlanceFace`). The app works out only the places on the home screen (`PlacedLists`, a core screen each: `screens/glance_list.rs`): iOS tells it which those are whenever it comes to the front (`PlacedWidgets`), and until then it goes on with those it kept something for. For a place it knows nothing of yet the widget says "Tap to show your tasks": that intent runs in the app, in the background, and fills it. On the lock screen, where the sizes have no buttons, a tap opens the app at the place, by an address only iOS hands over (`GlancePlace.link`), and that fills it too. A list counts as gone ("no longer available") when the core has none and the store has everything: in local mode, or once a sync went through since the start; before that only when the widget showed it already, as after a log-in the lists are still to come. 24 tasks a day are kept for each, the rest only counted.

**The control** "New task" (`NewTaskControl.swift`, in the same target) stands in Control Center, on the lock screen or on the Action button, wherever the user puts it. It shows nothing of the user's and opens the app with the field for a new task; its intent is in both targets, as iOS asks of a control that opens its app.

**Pulling a page down** opens Search (`PullSearch.swift`; when it counts is the kit's, `PullToSearch.swift`): only a pull that begins at the top of a page. Its field is drawn once, over all pages, and shows itself by itself a few times until it's known.

## Reminders

The core works out what there is to tell and when, 35 days ahead (`screens/alarms.rs`), and the session keeps that screen on show. `Reminders.swift` hands it to iOS, which fires it with the app closed and offline: a task's times, routines (those of one minute as one notification), the morning's overdue summary and calendars' events. Dates go by the clock on the wall, so they hold after a flight; a snooze and a timed event are at an instant.

Calendars by link are fetched by the phone itself, never through the server (`CalendarFetch.swift`): when is the core's to say (`screens/calendars.rs`), and what came is kept sealed on the phone. iOS opens http links only on the local network, where Android takes any.

- iOS keeps 64 notifications of an app and drops the rest, so it gets the 60 soonest; the later ones follow at the next start or change. **Whoever doesn't open the app for long gets no more after those.** What another device changes also reaches iOS only once the app syncs: there's no push yet.
- Only what changed is handed over again (`NoticeRequest.mark`), and a notification on screen whose reminder is settled elsewhere is taken away at the next sync. One that grew older than the core's 12 h stays.
- One whose time went by before iOS had it (synced too late, passed over on a flight) is shown at once, and only once: the reminders iOS was given are kept as ids and times (`NoticeCenter.told`).
- Done, Snooze and swiping it away (`Session.act`) are the core's `reminder` events. They work without opening the app: iOS starts it in the background, and it says it's finished only when the change is written, the next reminder is with iOS and the sync is through (15 s at most).
- iOS is asked for the permission when the first reminder is set, not at the start. Hidden previews on the lock screen show "Reminder" and no title.

**Dragging tasks**: on a list's page they are sorted by hand, so the List's own drag moves them (`ListPage`, `ListScreen.dropping`). Today and Upcoming are sorted by date: there a whole part takes a held task, its heading and its rows (`TaskDrag.swift`, `RowDrop`), and the groups without tasks (the core's `empty`) show once the task has left its place. What it gets says the core (`dropToday`, `dropDay`).

**Dragging routines** (`RoutinesView.swift`, `RoutinesPage.lines`): with one in a row the page is one run of headings and rows, as a list's page, so iOS' own drag takes a routine to another category and opens the gap for the +. Cards side by side can't be dragged that way: `RoutineFiling` lifts one, and `RowDrop` takes it. Where one can go says the core (`drops`). The + shows its own drag once per device, on Today or a list (`PlusDemo`, `PlusShows.swift`). A board's columns take the width chosen in its view options only on an iPad (`Listing.columnWidth`).

**Diagrams in notes** (`Diagrams.swift`, `DiagramPage.swift`): the core marks a Mermaid block, and Android's page for them draws it with the web's Mermaid (`scripts/drawing.sh` puts both beside the drawing editor's page). It runs in one web view that's never on screen, with the drawing page's rule that nothing outside the app's own files loads, and answers with a PNG. One is drawn at a time, once per look, and kept in memory only.

**Links** (`TaskLinks.swift`): the core says what a link of our own leads to, the kit whether it's here, and `RootView` opens it: a view, a list, a tag, a routine, a page of Settings, or a card at one of its comments, over the list the task is in. A half-written form isn't lost to it; the link waits. A link to something that isn't here says so. Links from outside the app arrive as a user activity, which iOS sends only with associated domains ([the roadmap](../ios-roadmap.md), step 4); until then a test starts the app with `-link`.

## Words in files

`FileTexts.swift` reads the attachments of an open card that the core says are unread, for [search](attachments.md): downloaded and decrypted one at a time, loaded into memory, the plaintext file deleted at once, and the text given to the core. Text files and drawings are read in the kit; PDFs with PDFKit and the words in pictures and scanned pages with Vision, all on the device (`FileEyes.swift`). Pictures are decoded in the app only in everyday formats, told by their content (`Everyday`), as for the tiles. A file that ends the app is started twice at most, counted by its id in the user defaults.

## Files that wait

What's picked, photographed or drawn lies as plaintext in the profile's `<store>.files/taken` until it's attached (`Files.swift`), protected by iOS until the phone is unlocked, in no backup, deleted with the profile; an earlier run's is offered on its task again with Try again. A picture being edited is kept there too (`PictureDraft.swift`): from the first edit on, a copy of the original and its edits, until the edited picture is written. When the app ends or locks before that, the next one to open the profile writes it and offers it like the others, and nothing uploads it by itself. A new task's is with the next new task: in the original's place if Save was tapped, else beside it. If it can't be written, its task says so and the edits stay for the next start; only when the original turns out to be no picture do they go. When writing one has ended the app three times, it isn't tried again: the edits stay, and the picture without them isn't offered in their place, as it might show what they hide.

## Feedback's own screenshot

"Take screenshot" (`ViewShot.swift`) draws the page under the sheets into memory. Unlike Android's canvas, iOS can't be told text by text what to draw, so the kit (`Greying.swift`) greys out whatever has any detail in it, pictures and icons too. Only a line that Vision, on the device, reads as one of the app's own texts is shown again, and not when the user has the same words anywhere in the screens on show. What couldn't be read stays grey. The picture opens before it's part of the feedback; a switch there shows it with the user's text, and what's sent is drawn anew.

## A connected keyboard

Which key does what where is the kit's (`KeyMap.swift`), the same as on the web and Android. Who does it is `KeyDesk`'s (`Look/Keys.swift`): a page, the open card and the app each say with `.keys` what they can do now, and a key goes to the card, then the page, then the app. A page's key closes the open card first, and a new task then goes right below it. Letters are heard by a view without a look that takes the keyboard only while one is connected and nothing is typed in; Command and Escape are hidden buttons' shortcuts, so iPadOS lists them while Command is held. `?` opens the overview (`KeysSheet.swift`). A UI test starts the app with `-keyboard YES`, as the simulator's keyboard counts as none.

## What's still missing

The order, and what only an Apple account makes possible: [the roadmap](../ios-roadmap.md).

## Texts

English in the code, German in `Localizable.xcstrings`; plurals are there for both. `scripts/strings.ts` names a text without German and a German one nothing uses; `packages/release/src/ios.test.ts` runs it, and the colours' check, with the unit tests.

## CI

The workflow `ios.yml` builds the app once on a macOS runner; further jobs run that build: they take screenshots in light and dark and record the UI tests (`EnsydoUITests`). It's not part of `gate`.

`ios-inspect.yml` runs the app with an account (`apps/ios/inspect`): it starts a server and the CLI beside the simulator, logs in to the account the Android inspection seeds, checks that a change goes both ways, and takes the screens of `screens.txt`, the last with the server gone. Android's side is `apps/android/native/inspect/run --script pairs --theme light`; `node apps/ios/inspect/pairs.ts <android> <ios> light out.html` puts them side by side.
