# Copies before a desktop database update go with the account

This adds to "Before a database update: a raw copy" of [The desktop app's backups](the-desktop-app-s-backups-the-android-format-into-a-folder.md).

- **Logging out deletes the data folder's `before-update/`** (the web app's `native.loggedOut`, a `logged-out` IPC). **Why:** the copies hold the account's data (sealed records, and the keys the OS keyring wraps), and logging out is when the user expects it to leave the device; the newest 3 kept otherwise outlived it.
- **Every start first deletes copies made from a database before version 11** (`db10-…`, `dbunknown-…`): before encryption at rest, so with the records in plain text. The copy a start makes itself is kept until the next start. **Why:** encryption at rest ([The device's storage is encrypted](the-device-s-storage-is-encrypted-with-a-storage-key.md)) left plain copies of every record beside the sealed database.

See also [The desktop app deletes its data folder from before the rename](the-desktop-app-deletes-its-data-folder-from-before-the-rename.md).
