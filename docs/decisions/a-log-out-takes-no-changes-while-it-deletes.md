# A log-out takes no changes while it deletes

- **A log-out stores what's being typed, syncs, and then stops taking changes before it counts what
  hasn't reached the server** (9oIYPZqK). With changes left it syncs again, then asks as before; if
  it's called off or fails, changes are taken again. **Why:** a count is only true as long as nothing
  can be stored after it, and what came after it went with the deleted data.
- **A change that comes too late says it wasn't saved,** on the login screen or the start screen if
  the data is gone by then. **Why:** it can't go up any more, so whoever made it has to know.
- **On the web a Web Lock does the stopping** (`write-gate.ts`, one lock per database): each write
  holds it, shared, until its transaction is done, and the log-out takes it alone. **Why:** it holds
  for every tab, one that sleeps too, and goes by itself when the tab logging out is closed or
  crashes. **Rejected:** a mark in the database, checked in each write's transaction, which a crash
  leaves behind; a message to the other tabs, which one asleep doesn't hear.
- **In the core the sync engine's storage is closed before the count** (`HostStorage`), and opened
  again if the log-out doesn't go on. **Why:** an app has one core per store and every change goes
  through it.
- **What an app keeps outside the core goes into it first** (Android: tasks typed over other apps,
  notification and widget taps). **Why:** the core counts only its own store.
- **What a tab kept as it closed goes into the database before the web's last sync** and is counted
  too. **Why:** it was typed before the log-out and would otherwise wait for a start that never comes.
