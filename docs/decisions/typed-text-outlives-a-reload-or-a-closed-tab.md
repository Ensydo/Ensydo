# Typed text outlives a reload or a closed tab

- **A title or description whose write isn't done when the page is hidden or goes away is kept in
  localStorage, and the next start writes it** (en3EsuCf, `apps/web/src/lib/kept-edits.ts`).
  **Why:** saving what's typed on `pagehide` isn't enough. The write takes several turns (the edit
  queue, the kernel, IndexedDB), and a page reloaded or closed gets none, so the words typed in
  the last third of a second were lost every time. localStorage is written in the same turn.
- **Sealed with the storage key** (`sealed-local.ts`), under a key per page, gone once the write is
  done or the database is deleted. **Why:** it's content, and the rest of what the device keeps is
  sealed too; two tabs going away mustn't write over each other's.
- **The next start writes it only over the text it was typed over:** a title changed since stays, a
  description is merged as one typed while another came in is. **Why:** another tab may have
  changed the task in between.
- **An edit found stored after all is left out, and an earlier one goes with a later one that was
  stored.** **Why:** a page can go away between its write and clearing what it kept; merged again,
  the text would be there twice.
- **So are a comment just sent and the last words of one being written** (wfgdxuBA). **Why:** sending
  one empties the field first and then stores it, so a reload in between lost the comment with its
  text. The next start adds it under the ID it was sent with, only when that isn't there: never
  twice, and not when it was deleted since. A draft goes with the comment it became.
- **Not a "leave this page?" question** (`beforeunload`). **Why:** it's the browser's own dialog,
  and the user would have to answer for something the app can keep by itself.
