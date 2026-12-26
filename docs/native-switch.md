# The switch: the native Android app as com.ensydo.app

The native app (`apps/android/native`) replaces the Capacitor app (`apps/android/android`) as an
update in place: the same ID, the same signing key, a higher version code
([decision](decisions/the-native-android-app-is-a-build-of-its-own-beside-the-capacitor-app.md)).
Until the switch it is built as `com.ensydo.nativeapp` and installs beside it. This page is how
the switch is built and tested; nothing here has been switched.

## The ID, in one place

`ensydoAppId` in `apps/android/native/gradle.properties`, or `-PensydoAppId=…` for one build:
`com.ensydo.nativeapp` (the default) or `com.ensydo.app`; the build refuses anything else. The
Kotlin package is `com.ensydo.nativeapp` under both. What else changes with it:

|                               | as `com.ensydo.nativeapp`                                                | as `com.ensydo.app`                                                                                                                                     |
| ----------------------------- | ------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Launcher component            | `com.ensydo.nativeapp.MainActivity`                                      | `com.ensydo.app.MainActivity`, an alias with the Capacitor app's name, so the icon stays on the home screen (`app/src/successor/AndroidManifest.xml`)   |
| "Continue with the browser"   | `t=native`: the server answers with an intent for `com.ensydo.nativeapp` | without `t`, as the Capacitor app: the App Link on the default server, else the `com.ensydo.app` scheme; works with every server version (`handoff.rs`) |
| App Links (`assetlinks.json`) | not verified                                                             | verified, as the server names `com.ensydo.app` with the release key                                                                                     |
| Passkeys                      | allowed (`get_login_creds`)                                              | allowed; the origin is the signing key's hash, the same for both                                                                                        |
| File provider                 | `com.ensydo.nativeapp.files`                                             | `com.ensydo.app.files` (the Capacitor app's is `.fileprovider`)                                                                                         |
| Daily backup's preferences    | `backup`                                                                 | `backup-native`: the Capacitor app's `backup` stays as it was                                                                                           |

What the two share under one ID, and why going back still works:

- **The Keystore key** (`ensydo-vault`), on purpose: the native app can open what the Capacitor app
  sealed. Nothing may delete it.
- **The UnifiedPush library's registration.** The native app leaves the Capacitor app's alone until
  its own background sync is switched on (`Wake.kt`).
- **Notification channels.** The Capacitor app's `backup` channel is silent and stays so; the native
  app tells of stopped backups on `backup-stopped`.
- **The system's crash records.** The native app tells only of crashes after it was installed.
- **WorkManager's database and the WebView's folder.** The work has other names, and the native app
  never clears the WebView's data: the Capacitor app's is still there when it comes back.

Of the preference files only `backup` had the same name (above).

## Building an update of the Capacitor app to test

An update in place needs the same ID, the same signing key and a version code at least as high.
A debug build of the Capacitor app and a local release build of the native app are both signed with
the machine's `~/.android/debug.keystore` when Gradle runs on the machine itself, so they update
each other. (Not `apps/android/test/build-debug.sh`: it builds in Docker with another debug key and a
version code from `dev/build-number`.)

```sh
# The Capacitor app, a debug build, version code 1 (the web app in it: apps/android/README.md). Use it, so it has data.
(cd apps/android/android && ./gradlew assemblePlayDebug)
adb install -r apps/android/android/app/build/outputs/apk/play/debug/app-play-debug.apk
# The native app as its update (apps/android/native/README.md for what the build needs first).
cd apps/android/native
ENSYDO_VERSION_CODE=2 ./gradlew :app:assembleRelease -PensydoAppId=com.ensydo.app
adb install -r app/build/outputs/apk/release/app-release.apk
# Back: the Capacitor app again, built with ENSYDO_VERSION_CODE=3.
```

`SMOKE_APP_ID=com.ensydo.app` tells the emulator smoke which app its APK is.

## The data move

At its first start as `com.ensydo.app` over a Capacitor app, the native app takes that app's data
over ([decision](decisions/the-capacitor-app-s-data-is-read-in-a-hidden-webview-and-stays.md)):
the session, tasks, files, drafts, waiting changes and this phone's settings. The code is
`movein/` in the native app (`Mover`: the steps; `Leftovers`: what waited in the old app;
`OldSettings`; `OldCopy`: deleting the old data when the person says so), `core/MoveGate.kt` (who has
to wait for it) and `moved_in.rs` in `ensydo-store-sqlite` and `ensydo-core-uniffi`.

Its state is files in `no_backup/move/`: `began`, `done`, `left` (how many entries couldn't be
moved, and whose), `waiting` (only a log-in opens the old data), `forget-…` (what is still to be
deleted), `keep-…` (becomes a `forget-…` when the disk is full), `joined-…` (a local profile that
Start syncing moved into an account: its old copy goes with that account). In the log it is
`EnsydoMove`: steps and counts, never content.

`done` also keeps how the old data looked then: the times and sizes of the files only the old app
writes, and its clock as stored (sealed). A `forget-…` keeps the same times and sizes: when the old app ran
again since (going back to it), the request is dropped, as the data isn't what the person deleted. When it ran again after `done`, the
next log-out or Delete everything warns first that only the old data has some of it, and a request
made then is written anew, never taken from an older file.

When nobody could read whose the old data is, `left` says so (`?`). It is read again at later starts;
until then the next confirmed log-out or Delete everything takes that data too, with the warning,
except a left profile that says whose it is and a kept `pending-move`.
A deletion that couldn't even be noted (a full disk) is done at once, and when that fails too, the app
says so, with another try.

The move also writes the new store's way back (`device/way-back`), for a phone that loses its Keystore key later
([decision](decisions/a-store-whose-key-is-lost-is-put-aside.md)).

A move that fails is tried again; from the second failure on the person may go on without it. What
the last try left is then removed here, never the old data.

Titles and descriptions the old app hadn't stored yet (its `kept-edits.ts`) come along as the store's
`typedEdits`; the core writes them at its first start (`repo/typed_edits.rs` in the kernel): a title
changed since stays as it is, a description is merged.

**Open before the switch:** a profile without an account that the old app kept beside a signed-in
one isn't moved yet; and after going back to the Capacitor app and updating again, `done` is still
there, so what was changed in between isn't moved (only recorded, see `done` above).

### Proving it on an emulator

`native-inspect.yml` with `what: move` runs `apps/android/native/move/move.sh`: it installs
released APKs of the Capacitor app, fills them through their own UI (`old-app.ts`), updates them to
this native app (all signed anew with one throwaway key) and checks what's there. `steps` picks the
cases (`account undo local oldest killed logout nobody lostkey join full`; empty: all), `run` takes the native APK of an
earlier run instead of building it.

## Version codes

Both apps take the release's build number (`ENSYDO_VERSION_CODE` in `release.yml`), which only
grows, so the first native release is above every Capacitor release before it, and a Capacitor
build of a later release is above that one.
