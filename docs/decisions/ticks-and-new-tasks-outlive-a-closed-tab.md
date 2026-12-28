# Ticks, new tasks and fields outlive a reload or a closed tab

- **Not only typed text: what was still being written when the page went away is kept in
  localStorage and done at the next start** (wfgdxuBA, `apps/web/src/lib/kept-edits.ts`, `Act`):
  ticks, new tasks and subtasks, checklist lines, other fields, deletes. **Why:** a tick is stored
  only after the pause that shows it, so one made in the last 0.3 s before closing the tab was lost
  every time although the box showed it; the others were lost now and then, when the page went in
  the turns their write takes.
- **Each is done only if the task shows it wasn't stored after all:** a new task if its ID isn't
  there (chosen at the press), a tick if the task is open and on the same day (a repeating task has
  moved on otherwise), a field if it still has the value from before, a line's text if it's the one
  it was typed over. **Why:** a page can go away between its write and clearing what it kept, and
  another tab may have changed the task since; nothing may be done twice or over something newer.
- **One that fails stays for the next start, alone.** **Why:** the others are done; kept along, they
  would come back over what was changed until then.
- **The app's own reloads wait for a tick from the press on** (`saving()`). **Why:** an update's
  reload in the pause lost it the same way.
- **Not moves to another list, changes to lists and sections, comments or files.** **Why:** they are
  many records or wait on the network; a move that didn't happen leaves the task where it was.
