# Android app

**The app people get is the native one in [`native/`](native/README.md)** ([the switch](../../docs/native-switch.md)): Android 8 or newer on a 64-bit phone. Older and 32-bit phones keep the last version of the Capacitor app, which gets no updates any more. This page describes that Capacitor app, whose code stays for the way back, and what both share: the watch app, the shared module, the releases and Google Play.

A [Capacitor](https://capacitorjs.com) shell around the web app (`apps/web`), which is bundled into the APK and runs at `https://localhost`. Why it's bundled and how login works: `docs/decisions.md` (v0.5).

What the app adds to the web app (`apps/web/src/lib/native/`):

- **Server address** on the login screen (suggested: `VITE_DEFAULT_SERVER` at build time). API calls go there with a Bearer token; the server allows CORS for `https://localhost` only.
- **Login in the system browser** (passkeys work there). From app.ensydo.com the server redirects to the verified App Link `https://app.ensydo.com/api/auth/app-callback?code=…` (`ENSYDO_ANDROID_APP_LINK_LOGIN`, default on for that host only), which Android opens only in the app the server's asset links name, so another app claiming the scheme can't catch a login it started itself (RFC 8252 §8.1); when the browser shows that page instead (Chrome leaves for an app only after a tap, so a provider that signs in without one stays in the browser; or an APK with an unlisted key), its **Back to the app** button hands the same URL over as an `intent://…;package=com.ensydo.app` link. Other servers redirect to `com.ensydo.app://auth?code=…`. The app trades the code plus its secret for a token (`POST /api/auth/app-token`). The login also sends a random `app_state`, which the server puts back on the redirect (`&state=…`); the app ignores a redirect without its state, so another app or page launching `com.ensydo.app://auth` can't end or spoil a login in progress.
- **Share target:** Android's share sheet (`ShareIntentPlugin.kt`), saved as a task in the Inbox like the Web Share Target. Shared files (one or several, any type) are copied into the app (`files/shared/pending.json`) and attached to a new Inbox task; offline they wait and go up when the app is back online or reopened, into the same task.
- **Attaching files** (`AttachPickerPlugin.kt`, web `lib/attach-source.svelte.ts`): the paperclip asks where from in a sheet: Take a photo (the camera app, through Capacitor's `<input capture>`), Choose photos (Android's photo picker, photos and videos), Files (the system file picker) and, in the Play build where Google Play services have it, Scan a document (ML Kit's document scanner, `src/play/.../Scanner.kt`, one PDF; the F-Droid build has none). Picked and scanned files are copied to `files/picked/` until the web code has read them. APKs from before keep the plain file picker.
- **Reminders, the Today widget, quick add and background sync** (how they fit together: `docs/architecture.md`, "Android app: reminders, background, widget, quick add"). The web code hands native code a snapshot (upcoming reminders, Today's tasks, the lists) and applies a queue of what was done outside the app; a headless WebView (`BackgroundRunner.kt`, the web app's `/background` route) runs the web code every 15 minutes and after each action. Reminders are exact alarms shown by native code (`Reminders.kt`), so they fire with the app closed; Done and Snooze don't open the app. No service worker and no Web Push in the app.
- **Instant sync** (`docs/architecture.md`, "Instant sync"): the server wakes the app when something changed elsewhere and the background run syncs at once. Through FCM in the Play build (with Google Play services), else a UnifiedPush distributor (ntfy, NextPush, Sunup, ...), else every 15 minutes. Settings → Notifications shows which and lets the user pick.
- **Passkeys** (`PasskeyPlugin.kt`, `docs/architecture.md` "Auth"): through Credential Manager, as WebViews have no WebAuthn; they sign in and unlock like on the web. The server's `/.well-known/assetlinks.json` must name the APK's signing certificate (`ANDROID_CERT_SHA256`, default the release key), so a debug build only gets passkeys against a server that lists the debug key, and only on a real domain (Google checks the asset links itself).
- **Password managers** (`EnsydoWebView.kt`): the bundled page runs at `https://localhost`, so autofill would file the login and unlock screens under "localhost". The app's WebView (Capacitor's layout `capacitor_bridge_layout_main.xml`, overridden) tells autofill services the server's domain instead (https servers only; the web code passes it in with `native.autofillDomain`), so they offer what was saved on the server's website and save new entries there. Password managers believe a non-browser app's web domain only when the domain's `/.well-known/assetlinks.json` names the app with `get_login_creds` (passkeys.ts serves it); the manifest's `asset_statements` is the app's half for Google Password Manager. Check in the emulator: debug builds carry `TestAutofillService` (logs what autofill sees, tag `EnsydoAutofill`): `adb shell settings put secure autofill_service com.ensydo.app/.TestAutofillService`, point the app at an https server, tap the email field, `adb logcat -s EnsydoAutofill` shows `domain=<server host>`; `settings delete secure autofill_service` afterwards.
- **App Links** (`AndroidManifest.xml`, verified through the server's `/.well-known/assetlinks.json`, `delegate_permission/common.handle_all_urls`): `https://app.ensydo.com` paths `/t/…` and `/l/…` (task and list links) open in the app like a search result, once it's unlocked (`openFromOutside` in `task-links.svelte.ts`), `/link` (another device's QR code) and `/api/auth/app-callback` (the login). Only for the default server, and only for APKs whose certificate the server lists (`ANDROID_CERT_SHA256`, which replaces the default): a Play build re-signed by Play App Signing or an F-Droid build signed by F-Droid needs that key's fingerprint added there, or Android opens these links in the browser. Check on a phone: `adb shell pm get-app-links com.ensydo.app` (`app.ensydo.com: verified`).
- **Launcher shortcuts** (long-press the icon): "New task" and "Speak a task" (quick add, below), "Add to Inbox" (the app, a new task at the Inbox's top) and "Today".
- **Quick add over any app:** one field, a mic and send, into the Inbox. From the launcher shortcuts, a Quick Settings tile (works on the lock screen; a long press speaks), the widget's +, "Quick add to Ensydo" in the share sheet (shows the link and an editable description), "Add to Ensydo" when text is selected, and an ongoing notification, on by default (Settings → Notifications): "Ensydo · Today" with today's count, a tap opens Today, and three actions: New task (a reply field), Quick add (the card) and Speak (the card listening hands-free: saved when you stop talking).

- **Too old a WebView**: the web build needs Chromium 111 or newer (Tailwind 4, Vite's `chrome111` target), so `capacitor.config.json` sets `android.minWebViewVersion: 111`. On an older Android System WebView/Chrome, where the app can't start, Capacitor shows `server.errorPath` instead (it ignores the key anywhere else), `apps/web/static/webview-outdated.html`: plain HTML and CSS (no Tailwind, no modules), English or German, with Play Store links to update either. This is native config, so it reaches phones with the next APK. From 119 to 124 there's no CSS `round()`, which every spacing uses (`apps/web/src/lib/whole-pixels.ts`): `app.html` checks for it before anything else runs and loads `apps/web/static/old-css.js`, which takes the rounding out of the stylesheets (Android 7 gets nothing newer than Chrome 119). From 111 to 118 many colours are missing too (`oklab(from …)`, `layout.css`): the same check shows `webview-outdated.html` in the app's place, with "open it anyway", so data that's only on the phone stays reachable. In browsers it shows `browser-outdated.html`.

## The watch app (Wear OS)

`android/wear` (Gradle module `:wear`, Kotlin + Compose for Wear OS, Material 3): three pages, Inbox, Today and Upcoming (the next 7 days, by day), opening on Today: the box on the left in the task's priority colour ticks it (Undo next to the + for 6 s before the tick goes to the phone), the title opens its details (the description's start, the checklist's first lines; read only); a round + at half past 4 offers Speak (the watch's voice dictation at once) or Type (the keyboard at once) for a new task into the Inbox (dated today on Today, tomorrow on Upcoming, unless the title names a date); and a tile with today's count and a + (the same choice, undated). Brand colours, dark. English and German. It works through the phone: the phone's Play build sends it a view of the snapshot over the Wearable Data Layer and takes its new tasks and ticks into the queue (how: `docs/architecture/android.md`, "Watch app"). Away from the phone, captures and ticks wait on the watch and go when it's back.

- Same application ID (`com.ensydo.app`) and the same signing key as the phone app, or the Data Layer doesn't connect them; minSdk 30 (Wear OS 3+).
- Build: `./gradlew :wear:assembleRelease` → `wear/build/outputs/apk/release/wear-release.apk`, signed from `ENSYDO_SIGNING` (the same file as the app; unsigned only with `ENSYDO_ALLOW_UNSIGNED=1`, then named `wear-release-unsigned.apk`), versionCode/versionName from `ENSYDO_VERSION_CODE`/`ENSYDO_VERSION_NAME`. R8 is on for it (about 3 MB). It reads nothing from `app/`.
- In a release (`release.yml`, `android` job), only when the watch's code changed since the newest release that has it (`packages/release/src/wear.ts`, which logs why): `ensydo-<version>-<commit>-wear.apk` (the app signing key, for sideloading and `/api/app/latest/wear`) and `ensydo-<version>-<commit>-wear.aab` for Google Play's Wear OS tracks (`:wear:bundleRelease`, the upload key, like the phone's `-play.aab`). The newest watch bundle is in the newest release that has a `-wear.aab`. Built on change, not every release: Play only needs a new watch bundle when the watch changed. A release with the phone's `-play.aab` counts as having the watch only with both watch files.
- **versionCode: the phone's plus 100 000 000** (`WEAR_CODE_OFFSET`, `wear.ts` `versionCode`; the release passes it as `ENSYDO_VERSION_CODE`), for the APK and the bundle alike: every bundle of one Play app needs its own code, and the phone's is the build number (`dev/build-number`: the commit count plus `dev/build-offset`, which keeps it going up across the squash). Play's maximum is 2 100 000 000. The watch APK on the repo's releases switched to it too: only upwards, and the server matches watch APKs by version name, so updates keep coming; Play and APK installs are signed alike (Play App Signing uses our `ensydo` key) and update each other.
- Unit tests (Robolectric): `./gradlew :wear:testDebugUnitTest` (the view, the outbox, the tile); the phone's side is `WatchViewTest` (both flavors) and `WearServiceTest` (Play), and `WatchTogetherTest` (Play) runs the two sides' code against each other.
- Install on a watch: `adb -s <watch> install wear-release.apk` (with the phone's app from the same release, signed with the same key). Over Wi-Fi: Developer options → Wireless debugging on the watch, `adb pair`/`adb connect`.
- **Emulator check without a phone** (debug builds, `src/debug/TestHooks.kt`): `apps/android/native/inspect/run --what watch --out <folder>` runs `android/wear/dev/check.sh` on GitHub, on a round and a square watch (start, the three pages, details, ticking, adding, the tile, restarts), with pictures. By hand: a Wear OS AVD (`system-images;android-34;android-wear;x86_64`, device `wearos_large_round`, 454 px), install `wear-debug.apk`, write a view (the shape is in the phone's `WatchView.kt`) with `adb shell run-as com.ensydo.app sh -c 'cat > files/test-view.json' < view.json`, then `adb shell am broadcast -n com.ensydo.app/com.ensydo.wear.TestHooks -a com.ensydo.wear.TEST_VIEW`. Pairing the watch emulator with a phone emulator needs the Wear OS companion app (Play Store image, Google account), so phone↔watch is covered by the unit tests on both sides, not on emulators.

## Shared Kotlin (`android/shared`)

A library module (`:shared`) that both the Capacitor app (`:app`) and the native app (`apps/android/native`) build from. Platform code (Keystore, reminders, widget, billing, push, passkeys) moves into it as the native app needs it; the Capacitor plugin glue (the `@PluginMethod`s) stays in `app/`. `Vault` (the AndroidKeyStore wrapper) is the first; `Alarms` (the reminder scheduler: what's due, the one exact alarm for the next, each shown once across clock and zone changes, the channels) the second, which the Capacitor app's `Reminders` arms through and the native app will too (9XB7nBy1). Their JVM tests run with Robolectric like the app's: `./gradlew :shared:testDebugUnitTest`.

## Build flavors

- **`play`**: Google Play and the repo's releases. Firebase Messaging plus the UnifiedPush connector: FCM where the phone has Google Play services, UnifiedPush where it doesn't (GrapheneOS without sandboxed Play).
- **`foss`**: F-Droid. The UnifiedPush connector only, no Google code (`src/foss/.../Fcm.kt` is a stub).

Both have the application ID `com.ensydo.app`. Gradle tasks are per flavor: `assemblePlayRelease`, `assembleFossDebug`, `testPlayDebugUnitTest`, ...

**FCM setup** (once, by the Firebase project's owner): create a Firebase project, add an Android app `com.ensydo.app`, put its `google-services.json` (not a secret) in `android/app/src/play/` and commit it, and give the server the project's service account key (Project settings → Service accounts → Generate new private key) as `FCM_SERVICE_ACCOUNT`. The native app (`native/`) reads the same file: its Play build fails without it, and a release checks that the finished APK and AAB carry its values (`scripts/check-firebase.ts`). Without the server key the server tells the app it has no FCM (`GET /api/push/wake`). Only servers with that key can wake the Play build through FCM (no relay for self-hosted servers yet: Backlog).

## Releases and Obtainium

Each version's release (`vX.Y.Z`, `.github/workflows/release.yml`) carries the app: a signed APK `ensydo-<version>-<commit>-play.apk`, built in CI from the tag after the e2e suite passed on its server image. `versionCode` is the build number (`dev/build-number`), `versionName` the version (`0.575.0`), and the release text ends with `ensydo-build: <build number>`. With the upload key's secrets it also carries `ensydo-<version>-<commit>-play.aab` for Google Play (signed with the upload key; Play App Signing re-signs with the app signing key, so Play and APK installs share a signature). CI builds them unsigned (`android` job, `ENSYDO_ALLOW_UNSIGNED=1`) and signs them in a job of their own that installs and builds nothing (`android-sign`, `scripts/sign.sh`: zipalign + apksigner for APKs, whose certificate must be the release's, jarsigner for bundles), so no dependency of the build sees a key. The keys are secrets of the protected `release` environment: `ANDROID_KEYSTORE_B64` (the app signing key's keystore, base64), `ANDROID_KEYSTORE_PASSWORD` (store and key, alias `ensydo`) and `ANDROID_UPLOAD_KEYSTORE_B64` / `ANDROID_UPLOAD_KEYSTORE_PASSWORD` (the upload key, alias `upload`).

Developers test with their own debug builds (`apps/android/test/build-debug.sh`); `apps/android/build.sh` makes signed release APKs (`ENSYDO_SIGNING`); phones get the version releases.

**Through the Ensydo server** (`crates/ensydo-server/src/releases.rs`): the repo may be private, so phones never ask it. The server reads the repo's releases (`ENSYDO_ANDROID_RELEASES`, its web URL, default: this repo's; `off` for none; `ENSYDO_ANDROID_RELEASES_TOKEN` for a private repo; cached 1 min, the old list for up to a day while the repo is down) and serves:

- `GET /api/app/releases`: the releases in the format of GitHub's release API (`tag_name`, `published_at`, `assets` with `browser_download_url`), assets pointing at the server, each named `android-<build>` (a version's release by its `ensydo-build` line; one without an APK yet is left out). The app's update check goes by that name. The app's updater reads this from its own server.
- `GET /api/app/download/<tag>/<file>`: an asset, streamed from the repo; only assets that list names, so it reaches nothing else on GitHub. Nothing needs trusting the server: the APK is signed with the release key.
- `GET /api/app/latest` and `/api/app/latest.apk` (a redirect): the newest release whose build the server runs (`ENSYDO_BUILD`), else the newest.
- **`https://app.ensydo.com/android`**, the page to send people to (web route `routes/android`): download button, version, a QR code on computers, the install steps. The app's "new APK" toast opens it too. Linked from the web app's Settings → Help (with an account, not in local mode), the invitation screen and the join invitation email, whenever the server offers an APK (`androidAppOffered`, `lib/android-app.ts`; the email: `ANDROID_RELEASES` set). On an Android phone's browser (by user agent, not layout), the first start with an account also shows a banner once per device (`offerAndroidApp`).

To install and get updates with [Obtainium](https://github.com/ImranR98/Obtainium): Add app, URL: the repo's GitHub page, leave version detection on and "Include prereleases" off (the browser extension's `extension` release is a prerelease without an APK). Obtainium reads the version from the release tag, not from the APK's file name; the extra `bundle.*` assets are skipped because only `.apk` files count. Silent background updates need Obtainium to be the app's installer of record: the first update has to be installed through Obtainium (one confirmation), and an APK installed from the browser (the app's own update toast) makes the next Obtainium update ask again.

Released APKs have a standard version (`0.575.0`, tag `v0.575.0`), which Obtainium matches as it is; a dev build (`android-<n>`) installed by hand doesn't match a release, so Obtainium offers the next release over it. Why `android-<n>` works, checked against Obtainium 1.7.1's `version_service.dart` and `version_normalization.dart`: the tag isn't a "standard" version (`1.2.3`), but Obtainium treats installed and released versions as the same when their word/number tokens match (`android`, `690`), so an installed `android-690` matches the tag `android-690`, and an APK installed some other way is matched as soon as it equals the newest release. Keep `versionName` and the tag identical: if they differ, Obtainium switches version detection off for the app.

The app itself looks for a newer `android-<n>` release (at start and when it comes back, at most every 10 minutes: `CHECK_EVERY_MS`; `src/lib/native/update.ts` in the web app, from its server's `/api/app/releases`, through native HTTP) and offers it in a toast. `VITE_RELEASES_URL` points it at another release list instead (the same format as `/api/app/releases`).

**Installed from Google Play** (any track, internal testing included) the app asks Play instead, through Play's In-App Updates (`PlayUpdate.kt`, Play build only; web `src/lib/native/play-update.ts`, YfZmPVwu): at every start and whenever the app comes back after 5 minutes or more (not from a picker or the share sheet), after it booted, never in the way of starting or of working offline (no Play or no network: nothing happens). A newer version on Play is offered as "Update the app" in the account menu, which starts Play's full-screen **"Update available"** (the immediate flow: download, install, restart; what's typed is stored first); an update left half way is resumed at the next start. `ALWAYS_IMMEDIATE` in `play-update.ts` (false since 2026-12-16; true while Ensydo wasn't public) shows that screen at once instead, again at the next start or an hour later when left without updating. Such an app never asks the server's release list, not even when Play doesn't answer (Play brings its versions; `checkForUpdate` in `update.ts`). Sideloaded APKs, debug builds and the F-Droid build never ask Play. Play shows the screen only for a versionCode above the installed one that's on a track the phone's account has, and only to an app Play installed: check it with a Play install (internal app sharing or the internal track), not an APK from `build.sh`; `PlayUpdateTest` covers the flow with Play's `FakeAppUpdateManager`.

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

## No live updates

The app runs only the web code its APK brings: every change, web code too, reaches phones as a new APK (v5HB8aXi, [why](../../docs/decisions/the-android-app-runs-only-its-apk-s-web-code.md)). A phone that took a live update before (Capgo's updater, until v5HB8aXi) runs its APK's own code from the first start of the new APK: Capacitor drops the live update's `serverBasePath` when the versionCode changes, the background page serves only `assets/public`, and `OldLiveUpdates.kt` deletes the old bundles.

## Build by hand

```sh
apps/android/build.sh
```

Builds the Rust kernel's WASM (`crates/ensydo-wasm/shim/build.sh --app`: the Rust toolchain and the wasm-bindgen-cli that `Cargo.lock` pins) and the web app on it, runs `cap sync`, and runs Gradle in a container (`Dockerfile`: JDK 21 and the Android SDK; Gradle's cache is the `ensydo-gradle` volume). The signed APK lands in `apps/android/out/ensydo.apk` (`ENSYDO_ANDROID_OUT`); `versionCode` is the build number (`dev/build-number`), `versionName` the short hash.

Before the web build it runs Gradle's `writeLicenses`, which writes the native libraries the APKs ship, with their licenses from their POMs, to `apps/android/licenses.json`; the web build credits them in Settings → About. When it changed (a new or bumped library), it says so: commit it.

Signing: a folder outside the repo with `release.jks` and `signing.properties`, never committed; `build.sh` takes it from `ENSYDO_SIGNING`, Gradle takes the `signing.properties` file itself. A release build (`package…Release`/`bundle…Release`) fails when `ENSYDO_SIGNING` doesn't point at an existing file, instead of quietly making an unsigned APK; `ENSYDO_ALLOW_UNSIGNED=1` allows it (for a store that signs itself, like F-Droid, and the release, which signs apart from the build). Losing the keystore means users must uninstall before installing a newer APK (Android refuses updates signed with another key), so back it up.

Environment variables: `ENSYDO_DEFAULT_SERVER` (default `https://app.ensydo.com`), `ENSYDO_ANDROID_OUT`, `ENSYDO_SIGNING`, `ENSYDO_ALLOW_UNSIGNED`.

## Dependency verification

Both Gradle builds (`android/` and `native/`) pin every dependency: `gradle/verification-metadata.xml` holds the SHA-256 of each artifact and POM they resolve, plugins and the buildscript classpath included ([Gradle's dependency verification](https://docs.gradle.org/current/userguide/securing_dependencies.html)). The release (`.github/workflows/release.yml`, `android` and `android-native`) and CI (`scripts/unit-tests.sh`, `native-app.yml`) build with `--dependency-verification=strict`: an artifact whose bytes differ from its pin, or one without a pin, fails the build. On your machine it only warns (`org.gradle.dependency.verification=lenient` in `gradle.properties`), so an IDE's source jars or another OS's `aapt2` don't stop a build; the report is in `build/reports/dependency-verification/`.

The release builds what it signs without caches, and fetches Maven Central's artifacts through Google's copy of Maven Central first (`maven-central-mirror.gradle`, an init script; [the copy](https://storage-download.googleapis.com/maven-central/index.html)), and from Maven Central itself only what the copy lacks: Maven Central answers 429 Too Many Requests to the runners' shared egress (ojAoH0NY). The pins make where a file comes from irrelevant to what gets signed.

**After changing a dependency, a plugin, Capacitor or Gradle itself**, write both files anew and commit them with the change:

```sh
apps/android/scripts/verification-metadata.sh
```

It runs CI's and the release's tasks with `--write-verification-metadata sha256` (needs `pnpm install`, a JDK 21, `ANDROID_HOME`, and the Rust core for the native app: `crates/dev/core-android.sh apps/android/native/build/rust-core x86_64`). Each file is written from scratch, so the diff shows exactly what changed: a bumped library's old entries go, its new ones come. Check that nothing else moved. Renovate doesn't update Gradle dependencies (`renovate.json`): bumps are by hand, with this step. A pull request that forgets it fails `Android unit` or `Native app`, not the release.

## Native code and unit tests

The native code is Kotlin (`android/app/src/main/java/com/ensydo/app/`). JVM unit tests live in `android/app/src/test/` and run with [Robolectric](https://robolectric.org) (real Android classes, no emulator): which reminders show and when (`Reminders`: occurrences, `every`, habits, done marks, the clock going back), the watchdog, the queue and snapshot (`Store`), the widget's rows, quick add, shared files, notifications. They're quick to run; the reliability test below is the end-to-end check. Pure logic (e.g. `SharedText`) is kept out of activities so it can be tested without Android.

CI runs them on every push to main and pull request that changes `apps/android` (`.github/workflows/android-unit.yml`, check `Android unit / test`). It runs `scripts/unit-tests.sh`: `cap sync` (with a stub page when there's no web build), both flavors' tests, and a `ANDROID-UNIT tests=… failed=…` line. By hand, in the build image (it has Node too):

```sh
docker build -t ensydo-android-build .
docker run --rm -v "$REPO:$REPO" -v ensydo-gradle:/root/.gradle -w "$PWD" \
  ensydo-android-build scripts/unit-tests.sh   # needs pnpm install first
```

It's memory-hungry: run it in the background. Reports: `android/app/build/reports/tests/test{Play,Foss}DebugUnitTest/`.

## Testing in the emulator

An Android emulator (e.g. an AVD `pixel` with a `google_apis` image, headless with `-no-window`). Against the dev server:

1. `ENSYDO_APP_URL=http://localhost:5173 pnpm dev` in the
   repo root: everything on `localhost`, which the emulator reaches through `adb reverse`.
2. `adb reverse tcp:5173 tcp:5173`.
3. Debug APK, with a fixed debug key (Gradle makes a new one in every fresh container):
   `VITE_DEFAULT_SERVER=http://localhost:5173 pnpm -C ../web build && pnpm exec cap sync android`,
   then `./gradlew assemblePlayDebug` in the `ensydo-android-build` image as in `build.sh`, plus
   `-v ensydo-android-debugkey:/root/.android`. Install with `adb install -r`.
4. Debug builds allow plain HTTP to `localhost` only (`src/debug`); release builds don't.
5. Drive the WebView with Playwright's `_android` API (`device.webView({ pkg: 'com.ensydo.app' })`);
   `connectOverCDP` doesn't work with WebViews. The login page opens in a Chrome Custom Tab: use
   `adb shell input`. Other emulators may be running: always pick the serial (`-s`).
   While attached, Playwright emulates `prefers-color-scheme: light`: for anything that depends
   on the theme, use raw CDP on the page's `webSocketDebuggerUrl` (`adb forward tcp:<port>
localabstract:webview_devtools_remote_<pid>`, `Runtime.evaluate`; `test/window-color.ts`).

## Start time in the emulator

`test/start-bench.ts` installs debug APKs (`test/build-debug.sh http://localhost:<port>`), logs in a user with 25 tasks and prints the "app start" marks (`js`, `token`, `device`, `painted`, ms since navigation) of cold starts, the median per APK: an A/B of builds (ZZTLDSVA). The emulator's Keystore is software and its CPU the host's, so compare builds with each other, not with phones (the app's own "app start" telemetry for those). The emulator's memory grows with every install (8+ GB after ~10, then the host's OOM killer takes it): a fresh boot per APK and 5 starts each. On a busy machine let the APKs take turns more often (`--per 8`: one install per 8 starts each) and read the per-step p50 / p90 table it prints (with a probe build's `probe:*` measures); `apps/web/dev/start-ab.ts` is the same for desktop web, several production builds on one account and origin.

## The Rust core's native store (developer builds)

The Rust core's SQLite store (`crates/ensydo-store-sqlite` through UniFFI, fawPkq8d) isn't in the app yet: the app keeps its storage. To try it, build its libraries and Kotlin bindings with `crates/dev/core-android.sh <dir>` and a debug APK with `./gradlew assembleFossDebug -PensydoNative=<dir>`. Without the property no build changes, and a release build never takes it (`app/build.gradle`). In such a build `NativeStoreProbe` (`src/nativeStore`) opens a store of made-up tasks while the app starts, only when its dev flag is on (`adb shell run-as com.ensydo.app touch files/native-store`), and logs its timings (tag `NativeStore`). `scripts/native-start.sh <base.apk> <native.apk>` times cold starts without it, with it off and with it on. `.github/workflows/android-native.yml` (Run workflow, by hand) runs that on GitHub's emulator and writes the APK and library sizes per ABI in its summary.

## Links and shares in the emulator

`test/link-share-bench.ts` (`ANDROID_SERIAL=… tsx apps/android/test/link-share-bench.ts --apk a.apk [--apk b.apk] [--runs 5] [--rtt 300]`) times how long a task link (`/t/<code>`) and shared text take to show their task, with the app in the background and with its process gone, per APK (WDYeGRm7). `--rtt` puts a phone network's round trip between the app and the server. Read the page's own marks (`ensydo:*`, plus `ensydo:probe:*` from a build with probe marks) rather than the host's polling (`seen`). Debug builds log every plugin call to the console, and each console message takes a turn on the app's main thread: build with `"loggingBehavior": "none"` in `capacitor.config.json` (not committed) to time what release builds do.

## The window's colour

`test/window-color.ts` (`ANDROID_SERIAL=… pnpm -C apps/android test:window-color [--skip-build] [--no-install]`, no server) checks on the phone's pixels that the window under the page has the page's colour: behind the system bars (the emulator's WebView 133 keeps the page out of them) and in the band below the page while the keyboard rises (YHRwKuaI), for a light and a dark page, a theme picked while the app runs, the phone switching to dark mode and a cold start. The page sends its colour (`NativePlugin.windowColor`); `PageColor` keeps it against Capacitor's SystemBars, which sets the theme's `windowBackground` on every `setStyle` and configuration change (4Q9pJpcs). Run it after touching either, `native/index.ts` followTheme, or the themes in `styles.xml`.

## Testing the native parts in the emulator

- Reminders: `adb shell dumpsys alarm | grep -A3 com.ensydo.app` (the next alarm), `adb shell dumpsys notification --noredact | grep -A3 com.ensydo.app`. Doze: `adb shell dumpsys deviceidle force-idle`, then `unforce`. Time zone: `adb shell cmd alarm set-timezone Europe/Berlin`. Restart: `adb reboot` (reminders fire after the first unlock).
- Native state: `adb shell run-as com.ensydo.app cat files/native/snapshot.json`, `files/native/queue.json`, `shared_prefs/ensydo-native.xml` (shown reminders, the last background run and its result).
- The background page: debug builds make its WebView inspectable too; it shows up next to the app's page in `chrome://inspect` while it runs (about a second). WorkManager won't run the periodic job early (`cmd jobscheduler run` is ignored); in debug builds `am broadcast -n com.ensydo.app/.TestHooks -a com.ensydo.app.TEST_RUN` runs it (see "Reliability test").

## Testing instant sync

- UnifiedPush: install the [ntfy](https://ntfy.sh) app (its F-Droid or GitHub APK) in the emulator, open it once (a never-opened app gets no broadcasts) and exempt it from battery optimisation (`adb shell dumpsys deviceidle whitelist +io.heckel.ntfy`; otherwise Android refuses its background service, and ntfy.sh answers the server's pushes with 507 "without previously active subscriber"). With it the only distributor, the app registers with it on its next start or background run. Checked 2026-10-20: a task added with the CLI woke the backgrounded app in 2.4 s and the run synced it. Settings → Notifications says "Updates from other devices arrive instantly (ntfy)". A change from another device (e.g. the CLI) wakes the app within seconds: `run-as com.ensydo.app cat shared_prefs/ensydo-push.xml` shows `lastWake`, `ensydo-native.xml` the background run it started. The server must reach the ntfy server (ntfy.sh, or your own) and the phone the Ensydo server.
- FCM: needs `google-services.json` and the server key (above) and a `google_apis` image (it has Play services).

## Reliability test

Reminders and notifications are what users rely on most, so they have their own end-to-end test on an emulator (`test/reliability.ts`; what it checks is listed at its top):

```sh
pnpm db:up
ANDROID_SERIAL=emulator-5584 TEST_INSTANCE=7 pnpm -C apps/android test:device            # builds the debug APK first
ANDROID_SERIAL=emulator-5584 pnpm -C apps/android test:device --skip-build --days 2      # quicker
```

- It needs an emulator with root (a `google_apis` image, e.g. an AVD `pixel-rel`). It uninstalls the app, sets the clock and time zone, forces Doze and puts the app in the `restricted` standby bucket; it sets the clock back at the end.
- It runs a fresh e2e server (`TEST_INSTANCE`, default 7: port 8860) and reaches it through `adb reverse`; users are made with the CLI (`ENSYDO_HOME` per user in a temp dir).
- `test/build-debug.sh <server> [out.apk]` builds the debug APK with that server as its default (output in `test/out/`, gitignored).
- Debug builds have `TestHooks` (`src/debug`): `am broadcast -n com.ensydo.app/.TestHooks -a com.ensydo.app.TEST_RUN` starts a background run now (WorkManager refuses to run its periodic job early, even with `cmd jobscheduler run -f`), `...TEST_WATCHDOG` runs the watchdog's check.
- Days are simulated: the clock jumps to 90 s before the daily reminder, which must fire through the real alarm. About 3 minutes per day plus 10 for the rest.
- Run it after changing anything in `Reminders.kt`, `Store.kt`, `BackgroundRunner.kt`, `BackgroundWork.kt`, `native/snapshot.ts`, `native/queue.ts`, `native/background.ts` or core's reminders and repeat code.

## Not done yet

- A push relay, so self-hosted servers can wake the Play build through FCM (Backlog).
- F-Droid metadata for the `foss` flavor.
- Launcher icon PNGs for Android 7 (API 24–25) are still Capacitor's; newer versions use the adaptive icon.
