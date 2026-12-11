# Attachments stay on the device, without a cache cap

The app is local first: records are always fully local, and attachments are kept too, not
treated as a small cache.

- **No cap of our own:** a file this device fetched or uploaded stays. Only when the origin's
  whole storage use would pass **80 % of the browser's quota** (`navigator.storage.estimate()`)
  are the least recently opened dropped, just enough for the new one; a write that fails for quota
  first makes room for twice its size and tries once more. Local mode's `keep` files never go. A
  backup caches only into the room below the line and drops nothing for it.
  **Why:** the quota is the real limit (Chromium and Android's WebView: up to ~60 % of the disk
  per origin; Firefox ~10 % best-effort, 50 % persisted), and the rest stays for records, which
  must never fail to write. The server's own limit (1 GB per uploader) keeps an account's files far
  below that on any phone.
- **Persisted storage is asked for** (`navigator.storage.persist()`) when an account's database
  opens. **Why:** best-effort storage can be evicted whole under disk pressure, records and
  unsynced changes included. Chromium/Brave grant or refuse without asking, Firefox asks once,
  Android's WebView keeps app data regardless.
- **Not fetched ahead of time:** a device has the files it opened, uploaded or backed up (Android
  backups fetch every file once, so there the device ends up with all of them). Prefetching all of
  an account's files on every device is an open question (bandwidth vs. offline access).
