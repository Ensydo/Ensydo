# The desktop app deletes its data folder from before the rename

See also [Copies before a desktop database update go with the account](copies-before-a-desktop-database-update-go-with-the-account.md).

- **At each start, before any window opens, the packaged desktop app deletes `me.schorn.todo` in the OS's app data folder** (`src/old-data.ts`), the data folder the app used before the rename to Ensydo (`com.ensydo.app` since). Only a real directory of exactly that name: a symlink is left alone, nothing is followed out of the app data folder, the folder the running app uses is never deleted, and a failure is only logged (a start never fails on it). Development and test runs (`ENSYDO_DESKTOP_USER_DATA`, not packaged) skip it.
  **Why:** the rename migrated nothing, so the old folder still holds a copy of the user's database (records in plain text if its last build predates encryption at rest) and its copies before updates, unused: nothing in the app reads or imports from it. Data the user can't see or use should not stay on the device.
- **The Flatpak can't delete the old Flatpak's data:** its sandbox's app data folder is `~/.var/app/com.ensydo.app/config`, and `~/.var/app/me.schorn.todo/` is outside it. `flatpak uninstall --delete-data me.schorn.todo` removes it while the old app is installed, `rm -r ~/.var/app/me.schorn.todo` after.
  **Why:** widening the sandbox (a filesystem permission for another app's folder) for a one-off cleanup isn't worth it.
