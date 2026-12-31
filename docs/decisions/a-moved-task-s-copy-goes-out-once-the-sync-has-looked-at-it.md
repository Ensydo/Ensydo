# A moved task's copy goes out once the sync has looked at it

A sync joins a copy a move made here into another device's copy of the same task before it sends it
([why](two-copies-of-a-task-moved-to-one-list-at-once-become-one.md)). What the user does on a task
brings over what its move left behind too, so a copy could be made while the sync was already
sending, and was there twice for good (5bWC3Ssr).

- **The push leaves a copy the sync hasn't looked at since its pull for the next round of the same
  sync,** and with it what is on it (comments, subtasks, and what is on those). A copy left from
  before (the sync or the app was cut off) counts as not looked at either. A look the user's action
  has begun doesn't count as the sync's: it looks for itself. **Why not wait for the other look:**
  it may copy files, and a sync that waits for it holds up everything else.
- **After three such rounds the copies go out as they are.** **Why:** a move that can't be finished
  (the device is full) must not keep changes from the server; a task that is there twice can be
  deleted, changes that never left the device can be lost with it.
- **A move made before the sync costs no extra round.**
- **Tasks that are there twice already stay so.** The app can't be certain that nobody has deleted
  one of the two, or meant both.
