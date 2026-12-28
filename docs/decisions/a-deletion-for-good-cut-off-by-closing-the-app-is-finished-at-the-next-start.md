# A deletion for good cut off by closing the app is finished at the next start

Deleting a list or a task for good queues the deletion for the server, then removes it here. Closed in between, the app still showed it in the trash. Restored from there and worked with, it was deleted by the next sync after all: the list with every task moved into it since (AfgZ1ESQ, seeds 5122 and 5180 of the sync simulation).

- **A start finishes it before anything can be restored** (`finish_cut_deletions` in `repo/trash.rs`): what's queued and still here goes. **Why:** the user confirmed it, and the queue would send it anyway; what they see has to match that.
- **Not by removing it here first and queueing after.** **Why:** closed in between, the list would be gone here and there on every other device, and a list never synced would lose the only note that it was deleted.
- **A list that's queued but out of the trash stays, and leaves the queue.** **Why:** it was restored by a version that didn't finish the deletion; what's in it now is in use.
- **Of single records only what's in the trash goes,** with a task's comments and a habit's check-ins, and never what a move purges. **Why:** another record can be here again under the ID of a purged one (a day's check-in), and of a move `finish_cut_moves` decides.
