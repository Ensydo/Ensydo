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

## Two builds: play and foss

As the Capacitor app ([decision](decisions/native-app-play-and-foss-builds.md)): `play` has what
needs Google's libraries, `foss` none of them (`:app:noGoogleInFoss` checks it).

| Part                          | `play`                                                                             | `foss`        |
| ----------------------------- | ---------------------------------------------------------------------------------- | ------------- |
| Wakes (`push/`)               | FCM as `com.ensydo.app` (the Firebase project knows no other ID), else UnifiedPush | UnifiedPush   |
| Document scanner              | where Play services are                                                            | not offered   |
| Passkeys (Credential Manager) | every Android version, through Play services before Android 14                     | Android 14 on |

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
ENSYDO_VERSION_CODE=2 ./gradlew :app:assemblePlayRelease -PensydoAppId=com.ensydo.app
adb install -r app/build/outputs/apk/play/release/app-play-release.apk
# Back: the Capacitor app again, built with ENSYDO_VERSION_CODE=3.
```

`SMOKE_APP_ID=com.ensydo.app` tells the emulator smoke which app its APK is.

## Version codes

Both apps take the release's build number (`ENSYDO_VERSION_CODE` in `release.yml`), which only
grows, so the first native release is above every Capacitor release before it, and a Capacitor
build of a later release is above that one.
