# Every change shows in the frame of the tap

A change made in the app shows on screen in the frame of the tap, not once its turn in the edit
queue came, IndexedDB stored it and the read-back rebuilt the view.

- **One mechanism in the write path, not one per component:** `data.edit(fn, { shows })` takes what
  the write will store, and `LocalData` shows it on top of what's stored (`PendingChanges`) until
  the read after the write has it. What an edit stores is worked out with core's own pure steps of
  the write (`packages/core/src/repo/shown.ts`, `completeChanges`, `itemPayload`, …), so what shows
  at once is what's stored after; unit tests in core compare the two for every kind.
- **A failed write shows what's stored again**, with the existing "change not saved" warning.
  Another device's change arriving meanwhile shows at once, with this device's edit on top of it,
  as the write's newer stamps will have it.
- **Nothing else changes:** no new look or motion, only the timing. Deliberate pauses stay (the
  check-off's pause, a float card closing first, trashing's fold).
- Edits whose records can't be known in the frame (derived IDs: habit check-ins, a repeating
  task's completed copy; a template's tasks; a move's copies under new IDs) show that part with the
  read-back.

**Why:** waiting for the queue, the write and the read-back put tens to hundreds of milliseconds
between a tap and its answer on a phone, more behind a sync page or another edit, and some places
showed the old value meanwhile (a section's old name, a row's old title) or lost an edit (two tag
picks before the first was stored kept only the second).
