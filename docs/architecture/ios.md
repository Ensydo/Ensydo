# iOS app

Part of [the architecture](../architecture.md).

`apps/ios`: a native app in SwiftUI over the Rust core (`crates/ensydo-core-uniffi`), as the native Android app is one in Compose. It's a first version that runs in the simulator: local mode only (no sign-in, no sync), Today, the lists, one list, ticking off with Undo, quick add. It's not in a release and not signed. How to build it: [apps/ios/README.md](../../apps/ios/README.md).

## The parts

- **`EnsydoCore`:** the bindings UniFFI generates from the core's static library (`scripts/core.sh`, gitignored). The library comes as an XCFramework for the simulator and as a plain archive for `swift test` on Linux or a Mac.
- **`EnsydoKit`:** a Swift package without any UI, so its tests run the real core on Linux too.
  - `Driver.swift` is the driver loop ([the contract](../../crates/docs/core-pattern.md)): `update` gives requests, each is carried out and answered once with `resolve`. The core runs on one serial queue, the store's requests on another (`SqliteStore.carryOut`, sealed SQLite from `ensydo-store-sqlite`, whose rows go straight back to the core without passing through Swift), a server's through `Transport`. In local mode that's `NoServer`, which answers "offline".
  - `Screens.swift`: `ScreenModel` holds one screen as the core tells it (Today, Browse, a list), decoded off the main thread. A view shows it with `.task { await model.run() }`; the screen is open in the core for as long as the view is there, and is read again when the core says that it changed.
  - `Session.swift`: the app's state (opening, welcome, open, failed) and what a user can do. Every change is a core event ([DR-2](../decisions/2026-12-21-every-user-change-is-a-core-event.md)); Swift builds no records.
- **`Ensydo`:** the app. System navigation, sheets and Dynamic Type; colours from Android's `Tokens.kt`, which come from the web's CSS (`scripts/tokens.ts`); Lucide icons from the shapes Android ships.

## Local mode

"Get started" makes a profile: a random user id and a random key for the store, kept in the Keychain (`Keys.swift`: only this device, readable after the first unlock since a restart, never in a backup), then `account.startLocal`, which makes the profile's keys in the core, and `lists.ensureInbox`. Every later start opens the store with that key and sends `account.unlock`. **Losing the Keychain entry loses the data**, as in the Android app's local mode: there's no backup file yet.

A profile that doesn't open (a wrong or missing key) is kept and shown as such, never replaced by a new one.

## What a phone still needs

- An Apple developer account, a bundle id and signing; the core for `aarch64-apple-ios` (`scripts/core.sh` builds the simulator's only).
- An app icon without transparency for the App Store, a privacy manifest, the texts in German.
- Reminders, sign-in and sync, the task card, Upcoming, widgets.

## CI

The workflow `ios.yml` builds the app on a macOS runner, takes screenshots in light and dark and records the UI tests (`EnsydoUITests`). It's not part of `gate`.
