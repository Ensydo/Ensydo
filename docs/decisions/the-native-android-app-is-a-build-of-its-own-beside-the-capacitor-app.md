# The native Android app is a build of its own beside the Capacitor app

The native Android app (Jetpack Compose over the Rust core, phase 6 of the Rust roadmap, task
YAFjltcK) lives in `apps/android/native`, a Gradle build of its own next to the Capacitor app's
`apps/android/android`. The Kotlin both need lives in an Android library module, `:shared`
(`apps/android/android/shared`), which both builds include.

- **Its own build, not a module of the Capacitor build.** **Why:** the Capacitor build configures
  the `@capacitor/*` projects from `node_modules` and the web bundle, so every native build would
  need `pnpm install` and the web app first. On its own it needs the Rust core and the Android SDK
  only, and its CI (`native-app.yml`) stays independent of the web app's.
- **Its own application ID, `com.ensydo.nativeapp`, until the switch.** **Why:** it installs next
  to the app people use while it can't do everything yet; at the switch it takes over
  `com.ensydo.app` and the signing key, so phones update into it (the local data then moves over:
  part of the switch, not of this step). The Wear OS app follows it then (same ID and key).
- **Platform Kotlin is shared, plugin glue isn't.** The ~13k lines of the Capacitor app's native
  Kotlin are of two kinds: Capacitor plugin glue (`@PluginMethod`s, the WebView, the headless
  background runner), which the native app doesn't need, and platform code (the Keystore vault,
  reminders as exact alarms, the Today widget, quick add, push through FCM or UnifiedPush, Play
  Billing, passkeys through Credential Manager, the watch's Data Layer). The platform code moves
  into `:shared` one piece at a time, when the native app first needs it, in its own change that
  leaves the Capacitor app working as before; the glue stays in `app/`. The vault (`Vault`) went
  first, for the session and the storage key. **Why:** one copy of each platform behaviour while both
  apps exist, each move small enough to review, and nothing moved that only the WebView needs.
- **No task logic in Kotlin.** The app draws the core's view and sends the core's events; what a
  list shows, how a task is written and synced are the core's (`crates/docs/core-pattern.md`). The
  shell carries out effects only: SQLite through `SqliteStore`, HTTP as the core built it, the
  Keystore. **Why:** the point of the Rust core is one implementation for every app.
- **The session and the storage key live sealed with the Keystore** (`Vault`), each in a file of
  its own under `noBackupFilesDir`, never in SQLite or in the clear; the master key's device copy
  is the core's, in the store that storage key seals. **Why:** as in the Capacitor app, a copy of
  the app's files can't unlock elsewhere, and signing in and unlocking stay in the core.
