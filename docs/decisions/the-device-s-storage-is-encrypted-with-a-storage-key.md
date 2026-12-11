# The device's storage is encrypted with a storage key, and the app still opens offline

Everything on the device is encrypted, as Signal does, and the app must still open without the
server. How it works is in [crypto.md](../crypto.md), "The device's storage".

- **What a device keeps of the data is sealed with a storage key**, 32 random bytes per local
  database, made at its first open: records (payload, last synced version, a pending server
  version), the database's other values (sync queues, records kept from a purge, the ID and
  reminder keys), attachment previews, drafts and fetched calendars, and the localStorage values
  that name people. In the Android app the snapshot for reminders and the widget, the queue of
  actions outside the app and the list of shared files are sealed by the Keystore.
  **Why:** a copy of the device's files (a backup of them, a forensic copy, a phone handed on)
  showed every task; Signal and Proton keep theirs sealed with a key the OS keystore holds.
- **libsodium XChaCha20-Poly1305 in packages/core** (not WebCrypto AES-GCM, which measured the
  same). **Why:** all client crypto goes through core and libsodium (AGENTS.md), and it's
  synchronous: sealing happens inside Dexie's transactions, so an edit's read, change and write
  stay one transaction (WebCrypto's awaits would commit it early).
- **The key is wrapped by the Keystore (Android) or the OS keyring (desktop), kept as it is in a
  browser, and also sealed with the master key.** **Why:** the browser has no keystore, and one
  code path for every platform is simpler to keep right; the master key's copy means a lost
  Keystore key (a moved phone, restored files) never locks the data away: the next unlock opens
  it. A new key is never made while a sealed copy of the old one exists.
- **Local mode's master key is wrapped by the Keystore / OS keyring once the recovery key was
  shown, and a moved phone asks for the recovery key once.** **Why:** with no account and no
  server, the master key is what opens the storage key after a lost Keystore key, so it can't be
  sealed with the storage key; wrapped by the vault, the recovery key is the way back, and a lost
  Keystore key mustn't lose local-mode data. **Why only once the recovery key is known:** local
  mode shows it only when backups or sync are turned on; wrapped before that, a moved phone would
  lose everything. Until then local mode's storage is only as safe as a browser's (Known limits).
- **The completion day of a done task stays readable, and a keyed hash of a subtask's parent.**
  **Why:** a start reads only recently completed tasks
  ([The start reads only what the first screen needs](the-start-reads-only-what-the-first-screen-needs.md));
  without the day every old completed task would be opened at each start. The day, not the time:
  less to read; tasks completed on the cutoff's day are opened to tell.
- **Sealed after the app has started, not in the database upgrade.** Version 11 reads plain rows
  as well; once the first screen is up, the app seals them a page per transaction, each page's
  rows replaced in the transaction that read them. **Why:** the Keystore can't be asked inside
  IndexedDB's upgrade transaction, and replacing a row in the same transaction that read it can't
  lose it; an old tab still closes and reloads on the upgrade.
- **The cost is small:** measured on an Android emulator WebView (cold start to the first tasks),
  ~12,000 records took +93 ms, ~50,000 records +519 ms. It's the decryption of the tasks read at
  start (tasks done long ago stay unopened), well under a second at 50,000 records.
