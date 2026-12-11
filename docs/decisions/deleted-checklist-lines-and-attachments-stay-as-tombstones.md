# Deleted checklist lines and attachments stay as tombstones for good

`checklist` and `attachments` merge as a union of entries, an entry missing on one side is kept.
Entries deleted more than 30 days ago are pruned on the next edit. Dropped outright, a device that last synced
before the deletion and came back later (a tablet away for 45 days) would merge its live copy back in, and the line would be back on every device; an attachment would come back with its file already gone.

So such an entry becomes a **tombstone** instead (`prune` in `repo.ts`): it keeps its ID,
`deletedAt` becomes `PRUNED` (`9999-12-31T00:00:00.000Z`), and its content is cleared (text,
done; name, type, size, key), all stamped newer than anything in the entry. Values the schema
requires stay (`order`, `addedAt`). A returning copy then loses value by value under the plain
last-write-wins merge, the merged record equals the server's, and nothing is pushed. A tombstone
costs about 100 bytes of JSON per deleted line or file, forever.

- **Old clients can't undo it,** which is why this and not the other option, a
  per-field "pruned before HLC X" watermark that merge reads. The watermark needs the new merge
  code on every device: a client from before it (an Android APK, an extension, an open tab, a CLI
  binary) merges as a union and brings the line back anyway, and clients from before
  `keepUnknown` drop the field. A tombstone needs nothing new from them: their merge is
  already per property LWW, so the tombstone wins, and their own pruning (`deletedAt` older than
  30 days) never drops it, because `PRUNED` is far in the future. They hide it like any deleted
  entry (`deletedAt` set). A watermark could also drop a line added on a device offline since
  before it, which a tombstone never touches.
- **What a tombstone doesn't fix:** a line restored offline
  within its 30 days, at the same time as another device prunes it, stays deleted (the prune is
  newer).
- No migration and no server change: records are end-to-end encrypted and the server never sees
  entries. Existing records turn their old deleted entries into tombstones on their next edit.
- **Why:** a deleted line (or file) mustn't come back, whichever client versions are still
  running; tombstones get that from the merge every client already has.
