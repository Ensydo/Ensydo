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

"Get started" makes a profile: a random user id and a random key for the store, kept in the Keychain (`Keys.swift`: only this device, readable after the first unlock since a restart, never in a backup), then `account.startLocal`, which makes the profile's keys in the core, and `lists.ensureInbox`. Every later start opens the store with that key and sends `account.unlock`; one that never finished is done again (the core keeps the keys it finds). The Keychain outlives the app on iOS and its files don't, so a profile without its store counts as none.

A profile that doesn't open is kept and shown as such, never replaced by a new one.

**A store whose key is gone** (`LostStores.swift`: the Keychain lost it, or an iOS backup was restored to another iPhone, where this device's Keychain entries don't go) is never deleted by itself. Beside every store lies its way back, `<store>.way` ([what's in it](../crypto-details.md#the-devices-storage)): a log-in to the same account opens the old store before the first sync, a profile without an account opens with its recovery key, if that was ever shown. The page about them (`LostView.swift`) comes at the start, until the user goes on without them (`<store>.aside`); from then on they're behind a line on the start screen and in Backup & export. Each store has its own file name, so nothing is moved. When a log-in can't open the old store, it ends without having synced and can be tried again; after the second time, or when nothing opens it, the account goes on in a new store and the app says so. Logging out asks whether the same account's go too (kept, the next log-in tries them again); deleting the account deletes them, and says so first.

## Settings

The account sheet (from Browse) leads to Settings; only sections that work are there. What syncs (time format, week start, counts, the default reminder, the overdue digest, tags) is the core's `settings` screen, kept on show for the whole session (`Session.settings`). `Formats` turns the time format into a locale that `Words` and the date pickers read. The theme is this device's own, set on the windows so sheets and alerts follow it. Language, text size and animations are iOS's own settings.

## With an account

The password goes to the core, which derives the login keys; the server never gets it. The store is made before the server answers, so a sign-in keeps its profile under `unfinished` in the Keychain until it went through: a start that finds one removes its store. The session's token is in the Keychain with the profile.

Later starts unlock with what's on the device and open the app; the sync runs behind it (`SyncPoll`): at once, 0.8 s after a change, when the network is back, and when the server's event stream (`SyncStream`, open while the app is on screen) says that another device changed something. Without the stream it polls with a growing pause. A login the server ended (`Session.sessionEnded`: logged out from another device, the password changed) locks the app by itself, as Android does (`EndedLogin.swift`): at once on screen, else as soon as it's shown again or started (`over` in the Keychain says so), but not while something is being asked of the core, a new recovery key is on show or a form has text in it that's nowhere else (`.unsaved`). What a closed form left is kept in memory for the same store's next log-in (`Unsaved.swift`). The pages go first, so that what's typed in them is written; then the core drops the account's keys. The store stays, sealed, with its key in the Keychain (`ended`), and only the same account's log-in opens it again, unsynced changes included; or the start screen's "Remove from this phone" deletes it. Signing out syncs first and asks before it drops changes the server doesn't have, then removes the store.

"Continue with the browser" (`BrowserSignIn.swift`, the [hand-off](auth.md)) opens the server's `app-signin` page in iOS's sign-in browser (`ASWebAuthenticationSession`), which gives the `com.ensydo.app` address it ends on to this app only. The core keeps the login secret in memory, so the sign-in's store stays open meanwhile; without the browser's key the new session ends and the password is asked for. app.ensydo.com answers only through a link that opens the app, which needs an associated domain: the button isn't shown for it yet.

Passkeys (`Passkeys.swift` in the kit, `SystemPasskeys.swift` in the app) are the core's events; the app only shows iOS's sheet for the core's request and hands back the answer, whose PRF secrets open the data. iOS lets an app use a domain's passkeys only if the app is signed for it (`webcredentials:`) and the domain's server names the app (`apple-app-site-association`). No server is on that list yet (`SystemPasskeys.servers`), so logging in with one, adding one, and using one to confirm or in a reset aren't shown; the settings list and remove them. A self-hosted server's never can be on it: there the browser's sign-in takes the passkey.

A new device's code is scanned in Settings › Account (`CodeScanner.swift`, VisionKit; the simulator has none) or its link pasted, whose secret then leaves the clipboard. The recovery key is handed on as a PDF of one page, or as text to what takes only that (`RecoveryKeyFile.swift`).

`close()` lets a write that's under way finish (it's a read and then a write), and drops what the server still answers.

What's typed in a card's "Add item" and "Add a subtask" and not added yet (`CardLines`) is kept in the store, sealed as all in it, a second after the last key and when the app leaves the screen. It's there again when the app was ended, the task was moved to another list or it came back from the trash. Closing the card adds it.

A start opens the view that was open last (`LastView`: its word in the user defaults, only ids and names of the app's own views, never a tag). A list or a filter waits for the core's Browse page, which has its name and icon; one that's gone gives Today. The welcome page forgets it.

What Search offers with nothing typed (`Recents`: the tasks and places opened last, the last five searches) is one entry in the Keychain, as a search's words are content. It names its store: another profile's replaces it, and it goes with its profile's files.

## Reminders

The core works out what there is to tell and when, 35 days ahead (`screens/alarms.rs`), and the session keeps that screen on show. `Reminders.swift` hands it to iOS, which fires it with the app closed and offline: a task's times, routines (those of one minute as one notification), the morning's overdue summary and calendars' events. Dates go by the clock on the wall, so they hold after a flight; a snooze and a timed event are at an instant.

Calendars by link are fetched by the phone itself, never through the server (`CalendarFetch.swift`): when is the core's to say (`screens/calendars.rs`), and what came is kept sealed on the phone. iOS opens http links only on the local network, where Android takes any.

- iOS keeps 64 notifications of an app and drops the rest, so it gets the 60 soonest; the later ones follow at the next start or change. **Whoever doesn't open the app for long gets no more after those.** What another device changes also reaches iOS only once the app syncs: there's no push yet.
- Only what changed is handed over again (`NoticeRequest.mark`), and a notification on screen whose reminder is settled elsewhere is taken away at the next sync. One that grew older than the core's 12 h stays.
- One whose time went by before iOS had it (synced too late, passed over on a flight) is shown at once, and only once: the reminders iOS was given are kept as ids and times (`NoticeCenter.told`).
- Done, Snooze and swiping it away (`Session.act`) are the core's `reminder` events. They work without opening the app: iOS starts it in the background, and it says it's finished only when the change is written, the next reminder is with iOS and the sync is through (15 s at most).
- iOS is asked for the permission when the first reminder is set, not at the start. Hidden previews on the lock screen show "Reminder" and no title.

## Ask

The core's `ask` feature decides whether a request may go out, writes it, reads the answer and keeps the key and "What was sent" sealed in the profile's store, as on [Android](android.md) (decisions [1](../decisions/asks-model-is-called-from-the-device.md), [2](../decisions/2026-12-28-asks-key-belongs-to-one-address.md)). The key goes in and never comes back out. `ModelRequests.swift` carries a request out as written: no session, no cookies, no cache, no redirect followed, plain http only to this phone or its own network, 4 MB and 10 minutes at most. `Ask` and `AskTalk` hold what the screens show, in memory only. It's behind a developer switch (`DevSwitch.ask`): seven taps on the version in About show it.

## Search by meaning

As on [Android](android.md) (rOhEQvBu, [decision](../decisions/search-by-meaning-runs-on-the-device.md)), the core does the work: which files the model has and whether what came is right, what of a task is read, the sealed vectors (`<store>.db-meaning`, in no backup, deleted with the store) and the search. It's behind a developer switch of its own (`DevSwitch.meaning`). **The app is built without ONNX Runtime so far** (the core's `meaning` feature), so it says that it isn't offered, downloads nothing and search is the ordinary one.

- `Meaning.swift`: `MeaningRunner` says when, on one background queue: 5 s after the screens, 1.5 s after the tasks changed, a few tasks per round. The model is freed 30 s after its last use, and at once when memory runs low or the app leaves the screen; reading then waits a minute, or until the app is back on screen. Searches have a queue of their own, and only the newest that waits is done. `MeaningModel` holds what Settings › Assist & search shows.
- `ModelDownloads.swift`: asks the server where the model is, without a login, and gets the files the core lists. By itself it's iOS that picks the time (a background download, Wi-Fi only, mostly while charging), after Download now at once and over any network. Both go on while the app isn't on screen, and one that outlives the app is picked up when it's asked for again (`ModelLanding` tells which is whose, in whatever order iOS says it). A download that failed is tried again by itself where there's a server. Each file is unpacked up to the size the core names, and the core keeps or deletes it.
- Search (`Finder`) adds what's related under a heading of its own. The list stays as it was until both are there, for 0.4 s at most: then what the words find is shown without them, so that a search never waits for the model.

## Words in files

`FileTexts.swift` reads the attachments of an open card that the core says are unread, for [search](attachments.md): downloaded and decrypted one at a time, loaded into memory, the plaintext file deleted at once, and the text given to the core. Text files and drawings are read in the kit; PDFs with PDFKit and the words in pictures and scanned pages with Vision, all on the device (`FileEyes.swift`). Pictures are decoded in the app only in everyday formats, told by their content (`Everyday`), as for the tiles. A file that ends the app is started twice at most, counted by its id in the user defaults.

## Files that wait

What's picked, photographed or drawn lies as plaintext in the profile's `<store>.files/taken` until it's attached (`Files.swift`), protected by iOS until the phone is unlocked, in no backup, deleted with the profile; an earlier run's is offered on its task again with Try again. A picture being edited is kept there too (`PictureDraft.swift`): from the first edit on, a copy of the original and its edits, until the edited picture is written. When the app ends or locks before that, the next one to open the profile writes it and offers it like the others, and nothing uploads it by itself. A new task's is with the next new task: in the original's place if Save was tapped, else beside it. If it can't be written, its task says so and the edits stay for the next start; only when the original turns out to be no picture do they go. When writing one has ended the app three times, it isn't tried again: the edits stay, and the picture without them isn't offered in their place, as it might show what they hide.

## What's still missing

The order, and what only an Apple account makes possible: [the roadmap](../ios-roadmap.md).

## Texts

English in the code, German in `Localizable.xcstrings`; plurals are there for both. `scripts/strings.ts` names a text without German and a German one nothing uses; `packages/release/src/ios.test.ts` runs it, and the colours' check, with the unit tests.

## CI

The workflow `ios.yml` builds the app once on a macOS runner; further jobs run that build: they take screenshots in light and dark and record the UI tests (`EnsydoUITests`). It's not part of `gate`.

`ios-inspect.yml` runs the app with an account (`apps/ios/inspect`): it starts a server and the CLI beside the simulator, logs in to the account the Android inspection seeds, checks that a change goes both ways, and takes the screens of `screens.txt`, the last with the server gone. Android's side is `apps/android/native/inspect/run --script pairs --theme light`; `node apps/ios/inspect/pairs.ts <android> <ios> light out.html` puts them side by side.
