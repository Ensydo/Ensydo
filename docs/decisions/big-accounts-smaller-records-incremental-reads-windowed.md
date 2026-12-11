# Big accounts (100k tasks): smaller records, incremental reads, windowed lists

- **A new record leaves out its optional fields at their default** (`FIELD_DEFAULTS` in core), and setting a missing field to its default writes nothing. Existing records stay as they are; they aren't compacted.
  **Why:** every task carried all ~26 fields with their own timestamp (1.7 KB of ciphertext); a plain task is now a fraction of that. Every reader already reads a missing optional field as its default (older records lack the newer fields), so old clients read the new records. Dropping a default-valued field later is not safe (a missing field merges as "the other side's value", so an older non-default value could come back), which is why only creation leaves fields out.
- **A local record keeps only the `text` fields of its last synced version** (`mergeBase`), not a second full copy.
  **Why:** three-way merges only read those; the copy doubled storage and memory.
- **The server sends the personal space first in a pull.**
  **Why:** it holds the list keys; with spaces in plain ID order, a new device could get every task before its key, keep them all pending and decrypt them one by one at the end (10k separate writes, each re-reading the data).
- **The web app reads only the records that changed, keeps the task objects of unchanged records, and renders long lists in chunks near the screen** (see [sync](../architecture/sync.md)). The CLI's SQLite storage has indexes for dirty and pending records, cached statements and `synchronous = normal` (with WAL, a crash of the CLI loses nothing and the file never corrupts; only a power cut or OS crash may lose the last few writes: pulled records come again, a local edit made just then would be gone).
  **Why:** a 10k list took 5.8 s to open and 100k tasks crashed the tab ([performance.md](../performance.md)).
