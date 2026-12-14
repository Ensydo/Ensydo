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
(`Start.kt`): `none` (no store), `load` (Keystore and library only), `list500`, `jni500` (the
same read as one JNI call into `jni/`, no JNA or UniFFI), `snapshot` (the first screen's record)
and, only when asked for (`-e modes all`), `all` (every task).

`bench/` measures it with Macrobenchmark (`StartupBenchmark`: TTID, TTFD and each step), with
nothing compiled ahead (`None`) and everything (`Full`, what a baseline profile approaches).

```sh
# The library and its Kotlin bindings (the phone's ABI: arm64-v8a; the emulator's: x86_64)
crates/dev/core-android.sh /tmp/native arm64-v8a
# The jni500 mode's library, into the same jniLibs
(cd apps/android/startspike/jni && cargo ndk -t arm64-v8a --platform 28 -o /tmp/native/jniLibs build --release --locked)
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
touch it and by hand (Run workflow: the modes, the starts per test). Changes to `crates/` don't start it
(an emulator run per Rust change would cost too much), so `jni/Cargo.lock`, a copy of
`crates/Cargo.lock`, can fall behind: when its `--locked` build fails, copy the workspace's lock
again and `cargo update -w` in `jni/`.

## Results (GitHub emulator, x86_64, 10 cold starts each)

[Run 49214615666](https://github.com/Ensydo/Ensydo/actions/runs/49214615666), release build with
R8. Each step's median in ms (Macrobenchmark's trace sections), `None` / `Full` compilation:

| step                           | list500   | jni500    | snapshot  |
| ------------------------------ | --------- | --------- | --------- |
| Keystore unwrap                | 39 / 51   | 36 / 44   | 35 / 65   |
| JNA init (`Native`)            | 172 / 165 | –         | 121 / 142 |
| `dlopen`                       | 66 / 16   | 166 / 118 | 36 / 60   |
| UniFFI checks                  | 102 / 111 | –         | 64 / 65   |
| store open                     | 115 / 60  | –         | 125 / 155 |
| query (jni500: open and query) | 102 / 79  | 351 / 263 | 29 / 14   |
| decode                         | 9 / 11    | 10 / 7    | 0 / 0     |
| TTID                           | 2418/2155 | 2289/2306 | 2259/2125 |

The emulator's floor, no store at all (`none`), is a TTID of 2980 / 2190: the data path (started
in `Application.onCreate`, ready ~1.0–1.3 s after the process started) finishes before the
first frame (~1.7 s), so the frame is what's slow there, not the store. Reading every task
(`all`, 10,500) took the data to 2.8 s (query 1.1 s, decode 0.3 s).
