# Old backups in a folder: each app deletes only the ones it wrote itself

`apps/desktop/src/backups.ts`, `apps/android/android` `BackupFiles.kt`. Replaces the pruning by file name in [The desktop app's backups](the-desktop-app-s-backups-the-android-format-into-a-folder.md); how many are kept stays.

- **Each app lists the backups it wrote, per account or local profile, and deletes only those.** The desktop checks a file's size and a checksum of its end before deleting it, Android its document ID. **Why:** the folder is often one that syncs, so it holds other devices' and other accounts' backups under names that look the same; pruned by name, they went too.
- **When in doubt a file stays:** backups from before the lists existed, from before a reinstall, or whose list is lost. **Why:** a leftover file costs some space, a deleted backup can be the only one.
