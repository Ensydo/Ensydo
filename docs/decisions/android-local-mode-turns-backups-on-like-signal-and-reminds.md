# Android local mode turns backups on like Signal

In the Android app's [local mode](local-mode-the-web-and-android-app-without-an-account-or.md), Settings › Backup has one Turn on backups: the folder picker opens (at Documents, `EXTRA_INITIAL_URI`), then the recovery key is shown and typed back, and the first backup is written. Backing out at the key forgets the folder again. From then on it's the daily folder backup (last two kept). A profile that already has a recovery key only picks the folder; existing folders and keys keep working unchanged.

- **Why:** one flow instead of two separate steps (key, then folder) that people stopped half-way.
- **The reminder to turn them on** is a step of Get started ([A calmer first start](a-calmer-first-start-get-started-after-the-first-task-one.md)), in the Android app only; synced accounts get none. Settings › Developer › Show backup reminder shows the old banner (`local-card.ts`) on demand.
- **Web:** download and restore only, no backup reminders.
