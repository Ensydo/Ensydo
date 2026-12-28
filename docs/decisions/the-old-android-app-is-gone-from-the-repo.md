# The old Android app is gone from the repo

The Capacitor app, the Android app before the native one, was removed from the repo on 2026-12-28 (REykRXDJ): its Kotlin app, its Gradle module, its tests on the emulator, the Capacitor packages, and the code in `apps/web` that only ran inside it.

- **The quick way back is gone with it.** Until now, a bad native release could be undone by reverting the switch, as the old app was still in the tree, built and tested by CI. Now a fault in the native app is fixed in the native app.
  **Why:** the owner decided so. Keeping the old app meant building, testing and updating a second Android app and its dependencies that nobody gets any more, and every change to the web app had to keep working inside it.
- **What stays, because it's still used:** `apps/android/android` as the Gradle build of the watch app (`wear`) and of the `shared` module; the data move from the old app, whenever a phone takes the update; and what the server does for phones that keep the old app (its sign-in, its update check, CORS for `https://localhost`, wakes).
  **Why:** phones the native app can't run on (Android 7, 32-bit) keep the old app's last version, and others may update months from now. That version carries its own copy of the web app, so nothing removed here reaches it.
- **The data move is tested against released APKs** (v0.718.0, the last release with the old app, and v0.690.0), pinned by checksum in `native-inspect.yml`, not against a build of its source.
  **Why:** those are what's on people's phones. Those two GitHub releases must therefore stay.
- **Joining both apps' data after an undo stays too** (`MoveAgain`).
  **Why:** it's in the released app, it costs nothing to keep, and it's what would save people's tasks if an old version ever did come back.

**Where the old code is:** in the last release before this change, and on main just before its first commit. `git log -1 --format=%H --diff-filter=D -- apps/android/android/app/build.gradle` prints the commit that removed the app (`refactor(android): the old Capacitor app is gone from the repo (REykRXDJ)`); two commits before it prepared that, so `git checkout <that commit>~3 -- apps/android/android` brings the whole app back into the tree. The web code was in `apps/web/src/lib/native` at the same commit. That commit and the web one after it list everything that went. Bringing it back takes a new release with a higher version code ([going back](../native-switch.md#going-back)).
