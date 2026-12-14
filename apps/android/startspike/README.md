# Native start spike (MAUZHD3D)

How fast the final Android stack, Kotlin and the Rust core's native store (`ensydo-store-sqlite`
through UniFFI, `crates/ensydo-core-uniffi`), can start cold to the last view's tasks on screen.
A Gradle project of its own: the Android app (`../android`) doesn't build or ship any of it.

The start (`app/`, release build with R8, signed with the debug key, profileable): `SpikeApp`
begins the data path on a thread of its own while `MainActivity` and Compose come up: the storage
key unwrapped by the Keystore (as the app's `Vault`), the library loaded (JNA, `dlopen`, UniFFI's
checks), the store opened, the last view read and decoded (`org.json`), then the list in a
`LazyColumn` and `reportFullyDrawn`. Each step is a trace section `spike.<step>` and a time in
the log (`adb logcat -s StartSpike`). The account is made up (`SeedActivity`): 21 lists of 500
tasks, the last view one of them, and that view's first screen as one sealed record. The modes
(`Start.kt`): `none` (no store), `load` (Keystore and library only), `list500`, `all` (every
task), `snapshot` (the first screen's record).

`bench/` measures it with Macrobenchmark (`StartupBenchmark`: TTID, TTFD and each step), with
nothing compiled ahead (`None`) and everything (`Full`, what a baseline profile approaches).

```sh
# The library and its Kotlin bindings (the phone's ABI: arm64-v8a; the emulator's: x86_64)
crates/dev/core-android.sh /tmp/native arm64-v8a
apps/android/android/gradlew -p apps/android/startspike :app:assembleRelease :bench:assembleRelease -PensydoNative=/tmp/native
# On a phone over adb (developer options, USB debugging on), every mode, 10 starts each:
NO_EMULATOR=1 apps/android/startspike/run-bench.sh \
  apps/android/startspike/app/build/outputs/apk/release/app-release.apk \
  apps/android/startspike/bench/build/outputs/apk/release/bench-release.apk /tmp/spike-out
# or a few by hand: install the app, then
adb shell am start -W -n com.ensydo.startspike/.SeedActivity --es mode list500   # once, wait for "seeded"
adb shell am force-stop com.ensydo.startspike && adb shell am start -W -n com.ensydo.startspike/.MainActivity
adb logcat -d -s StartSpike
```

`.github/workflows/android-startspike.yml` runs it on GitHub's emulator for pull requests that
touch it and by hand (Run workflow: the modes, the starts per test).
