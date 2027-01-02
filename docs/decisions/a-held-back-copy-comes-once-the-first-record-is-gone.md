# A held-back copy comes once the first record is gone

Two lists can have records under the same IDs: one of them was restored from a backup beside the
other. The server sends a member of both only the record it had first, and a device keeps one record
per ID ([before](the-server-keeps-record-ids-unique-between-shared-spaces.md)).

- **When the first record goes for good, its copies get the next seqs of their lists,** in the same
  transaction, otherwise unchanged (`copies_of` and `send_copies` in `crates/ensydo-server/src/sync.rs`):
  a purge, a deleted list, the trash's 30 days, a deleted account. So do the copies held back from
  someone who leaves the first list or is removed from it.
  **Why:** devices had read past the copies while they were held back, and would get them only with a
  fresh pull. The mark `shadowed` stays: the copies are sent because no first record is left, and a
  list restored later is treated as before.
- **Only copies in a list that shares a member with the first record's list.** **Why:** from nobody
  else was the copy held back, so nothing is new to them, and a deletion has nothing to do with the
  lists of others: it neither changes nor waits for them.
- **The members of the copies' lists are told of it** like of any push, once it's committed.
- **The copies' lists are locked together with the others, in one order,** by pushes, the trash and
  the deletion of an account. **Why:** two that touch the same lists must not wait for each other.
- **A device notes the IDs it left out, by list, and pulls that list again from the start once one of
  them is free** (`let_in_freed` in `sync/engine/receive.rs`). **Why:** it may have been sent both,
  from a server that doesn't hold copies back, or because its user joined the first list later.
- **Each device pulls its lists from the start once after the update.** **Why:** earlier versions
  didn't note which IDs they left out.
- **Limit:** who loses the first list by leaving a group, or because a trial ended, gets the copies
  once they change, or with a pull from the start. So does a copy pushed at the same moment.
