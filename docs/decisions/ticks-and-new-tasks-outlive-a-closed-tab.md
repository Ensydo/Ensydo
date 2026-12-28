# Ticks, new tasks and fields outlive a reload or a closed tab

- **Not only typed text: what was still being written when the page went away is kept in
  localStorage and done at the next start** (wfgdxuBA, `apps/web/src/lib/kept-edits.ts`, `Act`):
  ticks, new tasks and subtasks, checklist lines, other fields, deletes. **Why:** a tick is stored
  only after the pause that shows it, so one made in the last 0.3 s before closing the tab was lost
  every time although the box showed it; the others were lost now and then, when the page went in
  the turns their write takes.
- **Each is done only if the task shows it wasn't stored after all, and nobody changed the same
  thing since:** a new task if its ID isn't there (chosen at the press; if it is, the lines its
  checklist still lacks are added), a tick if the task is open (a repeating one: and
  on the same day, it has moved on otherwise), a line's text if it's the one it was typed over, and a tick, a delete or a
  field only if that field's timestamp is still the one from before the change, or an earlier kept
  change set it. **Why:** a page can go away between its write and clearing what it kept, and another
  tab may have changed the task since; nothing may be done twice or over something newer. The value
  alone doesn't tell: set and set back, it's the old one again.
- **Another device's newer change that hasn't come in yet loses to it.** What was kept is stored
  before the start's first sync, with the time of that start, as typed text is. **Why accepted:** it
  takes a change to the same field of the same task on two devices between leaving the app and
  opening it again; giving the write the time of the press would need a kernel write that stamps
  the past.
- **A page left but not closed asks before it goes on** (a phone's browser, Back to a page): if the
  app started in another tab meanwhile, that one did what was kept, and this page leaves it. **Why:**
  ticked off twice, a repeating task skips a day; added again, a new task would lose what was done
  to it in the other tab.
- **Of two tabs starting at once, one does it** (a lock per database); the other goes on without
  waiting. **Why:** both would find it undone; and waiting for a tab that's asleep would hold up the
  first screen.
- **A new task takes its saved draft with it.** **Why:** the draft is deleted by a write of its own;
  cut off before that, the added task would also come back in the next new task's card. Two
  exceptions, where that draft is all there is: while it still holds files, the task isn't added and
  the draft opens in the next card (files aren't kept in localStorage; if the task had been stored
  already, both are there), and it stays when the task's list is gone.
- **One that fails stays for the next start, with what was done to the same task after it.** **Why:**
  a new task's title or tick needs it there first; the others are done, and kept along they would
  come back over what was changed until then. One too large to store is dropped: it never fits.
- **The app's own reloads wait for a tick from the press on** (`saving()`). **Why:** an update's
  reload in the pause lost it the same way.
- **A sent comment and a saved edit of one too, by the comment's ID;** an edit only over the text it
  was typed over. **Why:** the field had let go of it already. Edited elsewhere since, the comment
  stays as it is and the kept edit opens again.
- **Not moves to another list, changes to lists and sections, a comment's delete, or files.** **Why:**
  they are many records or wait on the network; a move or delete that didn't happen leaves things as
  they were, for everyone to see.
