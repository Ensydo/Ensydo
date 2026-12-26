# A store whose key the phone has lost is put aside, never deleted

- **When the native Android app finds its store but not the storage key (the Keystore lost its key, or the key's file is gone or damaged), it keeps the store** (1vUnh4mw). It stays in place until the app needs the place, then goes to a folder of its own (`noBackupFilesDir/aside/<n>/`) with its attachments (unless a kept Start syncing still needs those). Before, the app deleted it and synced again.
  **Why:** a profile without an account exists nowhere else, and neither do changes that hadn't synced. A phone's Keystore does lose keys (some updates, some makers), and that must not cost anybody their tasks.
- **The way back is a file beside the store: the storage key sealed with the master key, whose store it is, and a local profile's recovery slot.** Logging in to the same account (same server, same user ID) or typing the recovery key opens it. The start screen says so.
  **Why:** the store can't hold what opens it. The file has no key in the clear, so it gives a copy of the phone's files nothing they didn't have.
- **It names its owner even when nothing can open it.** A local profile whose recovery key was never shown has no way back; the app says that plainly instead of starting empty.
- **It comes back before the first sync, and every step can be cut off.** The renames are written down first and finished at the next start; the log-in's own store is kept until the old one has opened in its place. After three starts that were cut off in the middle the person decides: try again, or go on without it.
  **Why:** a sync into an empty store beside a full one would leave two versions of the same account.
- **Only the person deletes it:** with "Delete this data", or with the log-out or "Delete everything" of the same account or profile, whose question says it. Anybody else's log-out leaves it.
- **A Keystore that only fails for now is not a lost key:** then nothing is moved, and the app tries again. That includes a Keystore entry that fails every time without saying that it's gone: Android reports passing and lasting trouble with the same error, and the app never deletes the Keystore key to find out.
  **Why:** taking a passing failure for a lost key would put a good store aside; the other way round the person still has "try again", and nothing is lost.
