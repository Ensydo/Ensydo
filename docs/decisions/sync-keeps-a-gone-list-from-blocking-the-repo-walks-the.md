# Sync keeps a gone list from blocking, the repo walks the view's tree, newer local data is left alone

- **A pull drops a gone list on the page that no longer lists it, before saving that page's
  cursors**, and a push that made a list on the server gives it a cursor (at 0, the same pull as
  none). **Why:** cursors are saved page by page; with the drop after the last page, a pull that
  broke off on page 2 (a flaky network, the app killed) or a failed drop forgot the list for good:
  it stayed on the device, and one edit in a list the user had been removed from made every later
  push fail with 403. A list pushed and deleted elsewhere before the next pull was never dropped
  either.
- **A push sends dirty records only of the personal space, lists the last pull listed (not as a
  viewer) and lists made here that never reached the server.** Others wait; their lists get a
  cursor and the sync pulls once more, which drops them if they're gone. **Why:** the server
  fails a push with a record it may not write as a whole, so one stray record would stop every
  change from syncing.
- **The repo's walks down a task's subtasks (trash, move, duplicate, a list's copy) follow the
  view's parent rule** (core `task-tree.ts`, which breaks parent loops the same way everywhere).
  **Why:** two devices can make two tasks each other's parent at once; the view cut the loop, but
  deleting such a task recursed forever (the app hung) and Duplicate copied without end. One rule
  keeps what an action touches equal to what the user sees.
- **Local data of a newer payload schema isn't wiped: the app refuses to open it** ("update the
  app"; `NewerDataError`). Older data is still started over from the server. **Why:** an older
  build opened after a newer one (a cached tab, an old CLI, a desktop app put back) would delete
  the newer one's edits that hadn't reached a server yet.
