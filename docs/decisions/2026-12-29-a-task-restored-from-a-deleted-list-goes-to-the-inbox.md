# A task restored from a deleted list goes to the Inbox

- **Restoring one task whose list is in the trash too moves it to the Inbox of whoever restores it** (Y4PC6e3H); the
  list stays deleted. **Why:** the owner decided it. Restored in place, the task stayed hidden with its list; restoring
  the list for it would bring back everything else in it.
- **The app says so at once,** with a toast that also shows the task there. **Why:** it isn't where it was, and nobody
  would look for it in the Inbox.
- **All its subtasks go along,** also those in the trash, which stay in it. **Why:** left behind, they'd be deleted for
  good with the list.
- **In a shared list it's gone from the list for everyone,** as with any move to an own list, also when the list is
  restored later. Who may only view the list can't restore out of it. **Why:** a copy each would make two tasks of one.
- **Undo puts it in the Inbox's trash,** not back into the deleted list. **Why:** Restore works from there just the same,
  and a second move could fail (files, offline). Its subtasks go to the trash with it, as with Delete. **Why:** one that
  wasn't in the trash was hidden with the list, and would be left loose in the Inbox.
- **On a phone's web app, with the task open, it's said without an Undo.** **Why:** there an Undo waits until the task
  closes (c1iH8zyZ), and this is said at once; Delete in the open task does the same.
- **Without a connection a task with files stays in the trash,** and so does any task while no Inbox is known. **Why:**
  its files are copied on the server; half a task would be worse than trying again.
- **The copy is written out of the trash in one go,** and whether the list is still deleted is read again right before.
  **Why:** a restore cut off is done or not begun, never a second copy in the trash; and a list somebody brought back
  meanwhile keeps its task.
- **Two devices restoring the same task at once make one of it,** but a subtask that was in the trash may be in the
  Inbox's trash twice. **Why:** copies in the trash are never joined, as one may be there for being one too many.
