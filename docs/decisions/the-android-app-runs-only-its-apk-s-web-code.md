# The Android app runs only its APK's web code

2026-12-05. Replaces the live updates of the Android app's web code (Capgo's updater, `bundle.zip` / `bundle.json` signed with Ed25519 and later also ML-DSA-65, in a release job of its own).

- **The Android app runs only the web code its APK brings; every change, web code included, reaches phones as a new APK** (Google Play, or the release's APK outside Play). No updater plugin, no bundle signing, no `live-update` release job, no `bundle.zip` / `bundle.json` on releases.
  **Why:** a live update is a second root of trust for the app's code: whoever holds its signing key (a CI secret) can change the code that holds the decrypted data and the master key, beside the APK's own signing key. Code that changes only with the APK is the reason the Android app beats the web version in an end-to-end encrypted app. Dropping it also drops a lot of machinery: the updater, rollbacks, the waiting-bundle logic, two signature schemes and their keys.
- **Accepted cost:** no fast Android hotfixes (a fix waits for an APK and Play's review), and old app versions stay around longer. The "update the app" banner for a version the server no longer syncs with covers those; the account menu still offers a newer APK to apps not installed from Play.
- **Phones that took a live update fall back to their APK's code on the first start of the new APK.** Capacitor clears `serverBasePath` when the versionCode changes (`Bridge.isNewBinary`), the background page (`BackgroundRunner.kt`) serves only `assets/public` (it used to follow `serverBasePath`, which stays set until the app's next start), and `OldLiveUpdates.kt` deletes the updater's downloaded bundles.
  **Why:** an app must never stay on a stale bundle once the code that could update it is gone.
- **The bundle signing keys are gone with it.** `@noble/post-quantum` stays in core for X-Wing sharing.
