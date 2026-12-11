# The start reads only what the first screen needs

How it works is in [architecture/sync.md](../architecture/sync.md), "Read after the first screen".

- **Tasks completed more than 7 days ago are cold** (`COLD_DAYS`): a start doesn't read them.
  Completed sections, the calendar and search offer older ones behind "Show older".
  **Why:** a start read and decrypted every hot record on the main thread (an account of ~13,500,
  growing ~380 a day, spent 0.3–0.5 s of a ~1.5 s start there), and most of a busy list's done
  tasks were done 8–30 days ago.
- **History chunks aren't read at start, nor the comments of tasks that aren't hot.** They're read
  in idle moments after the first screen, a few ms at a time, then added to the view in one update;
  until then the screens that need them show what's there and fill in (no "nothing here", For you
  marks nothing as seen, the Drafts toast waits). **Why:** comments and history never went cold: of
  ~12,000 records in one account's lists, 4,660 were comments and 5,373 history chunks, almost all
  of tasks done long ago.
- **What a sealed row shows for it:** history chunks and comments carry a readable marker `l`, a
  comment also `pa`, the keyed hash of its task (as a subtask shows its parent's). An observer of
  the device's database can so tell history and comment rows from others, and which rows are
  comments of the same task (by keyed hash, not which task); no dates and no content. **Why:** a
  marker reveals less than a readable day per chunk would. Comments need the marker too: with `pa`
  alone a comment of a cold task looks like an open subtask of one, which must be read at start;
  telling them apart without it means hashing every cold task's ID at each start (~19 ms per
  10,000 on a desktop, growing), most of the saving.
- **Rows sealed before get the marker in a background pass** (`DexieStorage.tagLater`), a page per
  transaction in idle moments after `sealAll`, each page opened and sealed again in the transaction
  that read it. **Why:** as with sealing
  ([The device's storage is encrypted with a storage key](the-device-s-storage-is-encrypted-with-a-storage-key.md)),
  a row replaced in the transaction that read it can't be lost, an edit meanwhile waits for the
  page, and a pass stopped halfway leaves untagged rows that the start reads as before.
