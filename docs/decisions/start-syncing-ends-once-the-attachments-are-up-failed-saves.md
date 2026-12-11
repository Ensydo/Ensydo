# Start syncing ends once the attachments are up; failed saves say so; list exports have every task

- **Start syncing keeps the local profile and its backup until every attachment is on the
  server.** When the move's uploads fail (offline, over the quota) or its sync didn't get
  through, `ensydo:move` gets `filesInto` (the account), and after a sync the app uploads the files
  the server still lacks from the kept backup (`finishMove`, `uploadMissing`, core's
  `missingFiles`), each to the list its task is in now; at every start, and at most every 10
  minutes after a try that left some out. Only then are the backup and the local profile deleted.
  For everything else the move is done (no way back to the local profile). **Why:** deleting the
  backup and the local profile right after the restore would leave a failed attachment's only
  copy in an evictable cache entry that a logout deletes too. Uploading only the files, not
  restoring the backup again, can't bring back tasks deleted since.
- **A local save that fails says "Your last change wasn't saved."** for every error, not only for
  a record too large to sync, and still rejects. What was typed isn't kept. **Why:** a full disk
  or a database closed under the edit shouldn't lose text without a word.
- **A list's export reads the list from its own records** (`wholeList`), as Export all does, so
  cold tasks (not in the view) are in it; its place among the lists (`parent`) stays the view's.
  **Why:** the format promises every task of the list.
