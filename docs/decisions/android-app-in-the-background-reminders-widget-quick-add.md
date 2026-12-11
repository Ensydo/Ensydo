# Android app in the background (reminders, widget, quick add)

- **Native code shows a snapshot the web code writes, and the web code applies a queue native code fills; a headless WebView runs the web code in the background.**
  **Why:** all crypto, merge and sync code is JavaScript (core); a second implementation in Java would have to be kept in step and checked against core. The headless WebView at the app's own origin shares the app's local database and session-bound key, so it's the same code with no new crypto. Capacitor's Background Runner has no IndexedDB or WebAssembly.
- **Reminders are our own exact alarms, one at a time** (not `@capacitor/local-notifications`), armed again by native code after a restart, an update or a time-zone change, and Done/Snooze work without opening the app.
  **Why:** the plugin's buttons always opened the app, it held at most 64 reminders, and only the app could reschedule them, so reminders set on another device didn't fire until the app was opened.
- **Invisible alarms (`setExactAndAllowWhileIdle`), not `setAlarmClock`; nothing fires before the first unlock after a restart.** Reminders and queued edits don't need the server.
- **Quick add is a native dialog over the current app** (like TickTick), not the app's sheet: it opens at once without starting the WebView. Dates typed into the title are parsed later by the web code's parser, so they behave as in the app; the dialog doesn't mark them.
- **Changes from elsewhere arrive with a background sync**; for instant sync see [Instant sync on Android](instant-sync-on-android-fcm-in-the-play-build-unifiedpush.md).
