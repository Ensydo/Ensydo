# Android

**The app people get is the native one in [`native/`](native/README.md)**: Android 8 or newer on a 64-bit phone. This page describes what stands around it: the watch app, the shared module, the releases, Google Play and the pinned dependencies.

| Folder     | What it is                                                                        |
| ---------- | --------------------------------------------------------------------------------- |
| `native/`  | The phone app: a Gradle build of its own ([README](native/README.md))             |
| `android/` | The Gradle build of the watch app (`wear`), and the `shared` module both apps use |
| `scripts/` | Checks and signing for the release, the unit tests, the pinned dependencies       |
| `store/`   | Google Play's texts, pictures and answers                                         |

The app before it, a [Capacitor](https://capacitorjs.com) shell around the web app, is no longer in the repo ([why, and where its code is](../../docs/decisions/the-old-android-app-is-gone-from-the-repo.md)). Older and 32-bit phones keep its last version, which gets no updates.

## The watch app (Wear OS)

`android/wear` (Gradle module `:wear`, Kotlin + Compose for Wear OS, Material 3): three pages, Inbox, Today and Upcoming (the next 7 days, by day), opening on Today: the box on the left in the task's priority colour ticks it (Undo next to the + for 6 s before the tick goes to the phone), the title opens its details (the description's start, the checklist's first lines; read only); a round + at half past 4 offers Speak (the watch's voice dictation at once) or Type (the keyboard at once) for a new task into the Inbox (dated today on Today, tomorrow on Upcoming, unless the title names a date); and a tile with today's count and a + (the same choice, undated). Brand colours, dark. English and German. It works through the phone: the phone's Play build sends it a view of the snapshot over the Wearable Data Layer and takes its new tasks and ticks into the queue (how: `docs/architecture/android.md`, "The watch app"). Away from the phone, captures and ticks wait on the watch and go when it's back.

- Same application ID (`com.ensydo.app`) and the same signing key as the phone app, or the Data Layer doesn't connect them; minSdk 30 (Wear OS 3+).
- Build: `./gradlew :wear:assembleRelease` → `wear/build/outputs/apk/release/wear-release.apk`, signed from `ENSYDO_SIGNING` (the same file as the app; unsigned only with `ENSYDO_ALLOW_UNSIGNED=1`, then named `wear-release-unsigned.apk`), versionCode/versionName from `ENSYDO_VERSION_CODE`/`ENSYDO_VERSION_NAME`. R8 is on for it (about 3 MB).
- In a release (`release.yml`, `android` job), only when the watch's code changed since the newest release that has it (`packages/release/src/wear.ts`, which logs why): `ensydo-<version>-<commit>-wear.apk` (the app signing key, for sideloading and `/api/app/latest/wear`) and `ensydo-<version>-<commit>-wear.aab` for Google Play's Wear OS tracks (`:wear:bundleRelease`, the upload key, like the phone's `-play.aab`). The newest watch bundle is in the newest release that has a `-wear.aab`. Built on change, not every release: Play only needs a new watch bundle when the watch changed. A release with the phone's `-play.aab` counts as having the watch only with both watch files.
- **versionCode: the phone's plus 100 000 000** (`WEAR_CODE_OFFSET`, `wear.ts` `versionCode`; the release passes it as `ENSYDO_VERSION_CODE`), for the APK and the bundle alike: every bundle of one Play app needs its own code, and the phone's is the build number (`dev/build-number`: the commit count plus `dev/build-offset`, which keeps it going up across the squash). Play's maximum is 2 100 000 000. The watch APK on the repo's releases switched to it too: only upwards, and the server matches watch APKs by version name, so updates keep coming; Play and APK installs are signed alike (Play App Signing uses our `ensydo` key) and update each other.
- Unit tests (Robolectric): `./gradlew :wear:testDebugUnitTest` (the view, the outbox, the tile); the phone's side is tested in `native/` (its `watch` tests), where `WatchTogetherTest` (Play) runs the two sides' code against each other.
- Install on a watch: `adb -s <watch> install wear-release.apk` (with the phone's app from the same release, signed with the same key). Over Wi-Fi: Developer options → Wireless debugging on the watch, `adb pair`/`adb connect`.
- **Emulator check without a phone** (debug builds, `src/debug/TestHooks.kt`): `apps/android/native/inspect/run --what watch --out <folder>` runs `android/wear/dev/check.sh` on GitHub, on a round and a square watch (start, the three pages, details, ticking, adding, the tile, restarts), with pictures. By hand: a Wear OS AVD (`system-images;android-34;android-wear;x86_64`, device `wearos_large_round`, 454 px), install `wear-debug.apk`, write a view (the shape is in the phone's `WatchView.kt`) with `adb shell run-as com.ensydo.app sh -c 'cat > files/test-view.json' < view.json`, then `adb shell am broadcast -n com.ensydo.app/com.ensydo.wear.TestHooks -a com.ensydo.wear.TEST_VIEW`. Pairing the watch emulator with a phone emulator needs the Wear OS companion app (Play Store image, Google account), so phone↔watch is covered by the unit tests on both sides, not on emulators.

## Shared Kotlin (`android/shared`)

A library module (`:shared`, package `com.ensydo.shared`) the phone app (`native/`) builds from: `Vault` (the AndroidKeyStore wrapper), `Alarms` (the reminder scheduler: what's due, the one exact alarm for the next, each shown once across clock and zone changes, the channels), `Passkeys` and more. Its JVM tests run with [Robolectric](https://robolectric.org) (real Android classes, no emulator): `./gradlew :shared:testDebugUnitTest` in `android/`.

## Build flavors

The phone app has two:

- **`play`**: Google Play and the repo's releases. Firebase Messaging plus the UnifiedPush connector: FCM where the phone has Google Play services, UnifiedPush where it doesn't (GrapheneOS without sandboxed Play).
- **`foss`**: F-Droid. The UnifiedPush connector only, no Google code.

Both have the application ID `com.ensydo.app` ([what differs](../../docs/native-switch.md#two-builds-play-and-foss)). Gradle tasks are per flavor: `assemblePlayRelease`, `assembleFossDebug`, `testPlayDebugUnitTest`, ...

**FCM setup** (once, by the Firebase project's owner): create a Firebase project, add an Android app `com.ensydo.app`, put its `google-services.json` (not a secret) in `native/app/src/play/` and commit it, and give the server the project's service account key (Project settings → Service accounts → Generate new private key) as `FCM_SERVICE_ACCOUNT`. The Play build fails without it, and a release checks that the finished APK and AAB carry its values (`scripts/check-firebase.ts`). Without the server key the server tells the app it has no FCM (`GET /api/push/wake`). Only servers with that key can wake the Play build through FCM (no relay for self-hosted servers yet: Backlog).

## Releases and Obtainium

Each version's release (`vX.Y.Z`, `.github/workflows/release.yml`) carries the app: a signed APK `ensydo-<version>-<commit>-play.apk`, built in CI from the tag after the e2e suite passed on its server image. `versionCode` is the build number (`dev/build-number`), `versionName` the version (`0.575.0`), and the release text ends with `ensydo-build: <build number>`. With the upload key's secrets it also carries `ensydo-<version>-<commit>-play.aab` for Google Play (signed with the upload key; Play App Signing re-signs with the app signing key, so Play and APK installs share a signature). CI builds them unsigned (`android-native` and, for the watch app, `android`; `ENSYDO_ALLOW_UNSIGNED=1`) and signs them in a job of their own that installs and builds nothing (`android-sign`, `scripts/sign.sh`: zipalign + apksigner for APKs, whose certificate must be the release's, jarsigner for bundles), so no dependency of the build sees a key. The keys are secrets of the protected `release` environment: `ANDROID_KEYSTORE_B64` (the app signing key's keystore, base64), `ANDROID_KEYSTORE_PASSWORD` (store and key, alias `ensydo`) and `ANDROID_UPLOAD_KEYSTORE_B64` / `ANDROID_UPLOAD_KEYSTORE_PASSWORD` (the upload key, alias `upload`).

**Signing on your own machine:** a folder outside the repo with `release.jks` and `signing.properties`, never committed; `ENSYDO_SIGNING` names the `signing.properties` file. A release build of the watch app fails when it doesn't point at an existing file, instead of quietly making an unsigned APK; `ENSYDO_ALLOW_UNSIGNED=1` allows it (the release signs apart from the build). Losing the keystore means users must uninstall before installing a newer APK (Android refuses updates signed with another key), so back it up.

**Through the Ensydo server** (`crates/ensydo-server/src/releases.rs`): the repo may be private, so phones never ask it. The server reads the repo's releases (`ENSYDO_ANDROID_RELEASES`, its web URL, default: this repo's; `off` for none; `ENSYDO_ANDROID_RELEASES_TOKEN` for a private repo; cached 1 min, the old list for up to a day while the repo is down) and serves:

- `GET /api/app/releases`: the releases in the format of GitHub's release API (`tag_name`, `published_at`, `assets` with `browser_download_url`), assets pointing at the server, each named `android-<build>` (a version's release by its `ensydo-build` line; one without an APK yet is left out). The app's update check goes by that name. The app's updater reads this from its own server.
- `GET /api/app/download/<tag>/<file>`: an asset, streamed from the repo; only assets that list names, so it reaches nothing else on GitHub. Nothing needs trusting the server: the APK is signed with the release key.
- `GET /api/app/latest` and `/api/app/latest.apk` (a redirect): the newest release whose build the server runs (`ENSYDO_BUILD`), else the newest.
- **`https://app.ensydo.com/android`**, the page to send people to (web route `routes/android`): download button, version, a QR code on computers, the install steps. The app's "new APK" toast opens it too. Linked from the web app's Settings → Help (with an account, not in local mode), the invitation screen and the join invitation email, whenever the server offers an APK (`androidAppOffered`, `lib/android-app.ts`; the email: `ANDROID_RELEASES` set). On an Android phone's browser (by user agent, not layout), the first start with an account also shows a banner once per device (`offerAndroidApp`).

To install and get updates with [Obtainium](https://github.com/ImranR98/Obtainium): Add app, URL: the repo's GitHub page, leave version detection on and "Include prereleases" off (the browser extension's `extension` release is a prerelease without an APK). Obtainium reads the version from the release tag, not from the APK's file name; the extra `bundle.*` assets are skipped because only `.apk` files count. Silent background updates need Obtainium to be the app's installer of record: the first update has to be installed through Obtainium (one confirmation), and an APK installed from the browser (the app's own update toast) makes the next Obtainium update ask again.

Released APKs have a standard version (`0.575.0`, tag `v0.575.0`), which Obtainium matches as it is. Keep `versionName` and the tag identical: if they differ, Obtainium switches version detection off for the app.

The app itself asks for a newer version at a start and when it comes back (`native/…/store/AppUpdate.kt`), and offers one in the account menu, never in the way of starting or of working offline. Installed **from Google Play** (any track, internal testing included) it asks Play, through Play's In-App Updates (`PlayUpdate.kt`, Play build only): "Update the app" starts Play's own screen (download, install, restart), and an update left half way is resumed. Such an app never asks the server's release list. **Our own APK** reads its server's `/api/app/releases` and opens the server's download page. Play shows its screen only for a versionCode above the installed one that's on a track the phone's account has, and only to an app Play installed: check it with a Play install (internal app sharing or the internal track). `PlayUpdateTest` covers the flow with Play's `FakeAppUpdateManager`.

## Google Play internal testing (RDNowZFa)

Every release puts its App Bundles on Google Play's **internal testing**: the release's `play` job (after `android`; `packages/release/src/play.ts`) downloads `ensydo-<version>-<commit>-play.aab` and, when the release built one, `…-wear.aab` from the release, and per bundle opens an edit with the Play Developer API (androidpublisher v3), uploads the bundle, sets the internal track's release (the phone's `internal`, the watch's `wear:internal`/`wear:qa`) to it, named after the version (`0.653.0`), status `completed`, with the release's user-facing changes as English notes (at most 500 characters), and commits. Closed testing and production stay by hand in the Play Console; the store listing isn't touched.

- **Without the secret `PLAY_SERVICE_ACCOUNT_B64`** (forks, self-hosters, until the key exists) the job logs `no PLAY_SERVICE_ACCOUNT_B64 secret: not uploading to Google Play` and is green.
- **A failure** (Play down, a wrong key, a rejected bundle) turns only the `play` job red: nothing waits for it, the release, the image and the deploy go on. The watch is tried even when the phone failed.
- **Again**, for a release whose `play` job failed: Re-run failed jobs on its release run (the newest release only: an older one puts the internal track back to its build). A bundle Play has already (same versionCode) isn't uploaded twice, only put on its track. `DRY=1 TOKEN=… GITHUB_REPOSITORY=<owner>/<repo> PLAY_SERVICE_ACCOUNT_B64=… node packages/release/src/gh-release.ts play-upload v0.653.0` does everything but commit (the edit is validated and deleted).

**The key** (once, by the Play account's owner; never paste it into a chat or a task):

1. [Google Cloud console](https://console.cloud.google.com): a project (any) → APIs & Services → enable **Google Play Android Developer API** → IAM & Admin → Service accounts → Create service account (e.g. `ensydo-play-upload`, no roles) → its Keys tab → Add key → Create new key → JSON.
2. [Play Console](https://play.google.com/console) → **Users and permissions** → Invite new users → the service account's email (`…@<project>.iam.gserviceaccount.com`) → App permissions: add Ensydo → **Release apps to testing tracks** (View app information comes with it). No account permissions, no admin.
3. The repo's Settings → Actions → Secrets → add `PLAY_SERVICE_ACCOUNT_B64` with the output of `base64 -w0 key.json` (one line). Then delete `key.json`, or keep it in a password manager.

Play may take a few minutes to accept a new service account; the next release (or Run workflow on the newest tag) uploads. Two things the API can't do for itself: the watch's track exists only once **Wear OS is added under Test and release → Advanced settings → Form factors** (until then every release with a watch bundle has a red `play` job for the watch; the phone's upload is unaffected), and a Play app that never had a release accepts only drafts (ours has internal releases).

## Dependency verification

Both Gradle builds (`android/` and `native/`) pin every dependency: `gradle/verification-metadata.xml` holds the SHA-256 of each artifact and POM they resolve, plugins and the buildscript classpath included ([Gradle's dependency verification](https://docs.gradle.org/current/userguide/securing_dependencies.html)). The release (`.github/workflows/release.yml`, `android` and `android-native`) and CI (`scripts/unit-tests.sh`, `native-app.yml`) build with `--dependency-verification=strict`: an artifact whose bytes differ from its pin, or one without a pin, fails the build. On your machine it only warns (`org.gradle.dependency.verification=lenient` in `gradle.properties`), so an IDE's source jars or another OS's `aapt2` don't stop a build; the report is in `build/reports/dependency-verification/`.

The release builds what it signs without caches, and fetches Maven Central's artifacts through Google's copy of Maven Central first (`maven-central-mirror.gradle`, an init script; [the copy](https://storage-download.googleapis.com/maven-central/index.html)), and from Maven Central itself only what the copy lacks: Maven Central answers 429 Too Many Requests to the runners' shared egress (ojAoH0NY). The pins make where a file comes from irrelevant to what gets signed. Robolectric downloads its Android jars itself while the unit tests run, unpinned (it checks the SHA-512 beside each) and only for the tests; the same script sends it to the copy, with no fallback. A Robolectric update whose jars the copy lacks fails in `MavenArtifactFetcher`.

**After changing a dependency, a plugin or Gradle itself**, write both files anew and commit them with the change:

```sh
apps/android/scripts/verification-metadata.sh
```

It runs CI's and the release's tasks with `--write-verification-metadata sha256` (needs a JDK 21 and `ANDROID_HOME`, and for the phone app `pnpm install` and the Rust core: `crates/dev/core-android.sh apps/android/native/build/rust-core x86_64`). Each file is written from scratch, so the diff shows exactly what changed: a bumped library's old entries go, its new ones come. Check that nothing else moved. Renovate doesn't update Gradle dependencies (`renovate.json`): bumps are by hand, with this step. A pull request that forgets it fails `Android unit` or `Native app`, not the release.

## Unit tests

`scripts/unit-tests.sh` runs the watch app's and the shared module's JVM tests (Robolectric) and prints an `ANDROID-UNIT tests=… failed=…` line. It needs a JDK 21 and `ANDROID_HOME`, nothing of pnpm, and it's memory-hungry: run it in the background. Reports: `android/{wear,shared}/build/reports/tests/`. CI runs it on every push to main and pull request that changes `apps/android` (`.github/workflows/android-unit.yml`, check `Android unit / test`). The phone app's tests are `native-app.yml`'s ([native/README.md](native/README.md)).

## Not done yet

- A push relay, so self-hosted servers can wake the Play build through FCM (Backlog).
- F-Droid metadata for the `foss` flavor.
