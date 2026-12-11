# Purging, moving, the trash, the Inbox and the share target

- **Purging is real deletion with a tombstone**, not a flag: the server nulls the record's key and ciphertext and gives it a new `seq`; purging wins over concurrent edits. Deleting a list deletes its space (records and members gone, the row kept with `deleted_at` so offline edits can't recreate it).
  **Why:** purges must sync and the server must drop the data. A tombstone is the only way per-space cursors tell other devices; keeping the ciphertext would defeat purging.
- **Moving a task to another list = copy + purge.**
  **Why:** items are encrypted with their list's key and bound to its space by the AAD, so a task can't change space in place.
- **A deleted list goes to the trash with its tasks** and is restorable for 30 days; the Inbox can't be deleted or renamed.
  **Why:** deleting a list by accident shouldn't lose its tasks. The Inbox is where new and shared tasks land, so it must always exist.
- **Inbox flag in the list record** (`inbox: true`), created after the first successful sync.
  **Why:** setup doesn't have to create it (a new device or a dropped database recovers by itself), and waiting for the first sync keeps a second device from creating its own.
- **Share target uses GET, answered by the service worker from cache.** No POST handler, no storage in the service worker.
  **Why:** links and text fit in a URL; the service worker never forwards `/share` to the network, so shared content doesn't reach the server or its logs.
