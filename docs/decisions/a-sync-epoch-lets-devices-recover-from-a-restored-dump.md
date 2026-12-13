# A sync epoch lets devices recover from a restored dump

> **Superseded in part** by [2026-12-12: Self-hosters dump the database themselves; no backup image](2026-12-12-self-hosters-dump-the-database-themselves.md): there are no server dumps any more, so `new-epoch` is a step of every restore.

How it works is in [sync](../architecture/sync.md) ("Sync epoch").

- **The server keeps a random sync epoch and returns it in every pull; a new one makes a client re-merge everything and push what the server lost**, instead of the user resetting devices. **Why:** after restoring a dump, `seq` restarts below what devices hold: new writes weren't pulled by other devices and dirty records conflicted on every sync, so their edits never landed. Re-pushing keeps changes made after the dump on whichever device still has them.
- **The restart drops the synced base (merges by HLC only).** **Why:** with the old base, the server's older text looks like an edit to it and a three-way merge would undo the newer text.
- **Two ways to a new epoch: the server's own dumps leave the epoch out, and `cli.js new-epoch` is a step of every other restore.** **Why:** the first needs nobody to remember a step.
- **A client ahead of the database starts over alone** (`restart: true` in its pull answer); the epoch stays. **Why:** cursors are the client's word, so if a client ahead renewed the epoch, any signed-in account could send the current epoch with a huge cursor and make every device of every user pull and push everything again. Restarting only the client that's ahead costs others nothing, and still recovers the device most likely to hold what the dump lacks. Rejected: rate limits or several distinct users ahead (still forgeable with a few accounts) and a per-space check (the renewal stays global either way).
- Additive migration (019); old clients ignore the field and behave as before.
