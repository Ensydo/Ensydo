# Won't do is a flag on a closed task

A task can be closed as **Won't do**: neither done nor deleted, just not relevant any more.

- **Data:** `cancelled: true` beside `completedAt` (+ `completedBy`), written in the same change,
  not a separate `cancelledAt`. **Why:** everything that keys on "closed" (out of Today and the
  open lists, no reminders or snoozes, the done bucket, filters, the widget, hot/cold records,
  the CLI) keeps working untouched, and an older client shows such a task as done instead of
  bringing it back as open. `cancelled` counts only while `completedAt` is set; a write that
  changes `completedAt` without a word on `cancelled` clears it (`editedBy`), so every reopen and
  tick-off path stays right. No server migration: it's a field inside encrypted items.
- **Look:** an empty box struck through (lucide `slash`) and the title struck through, muted.
- **Where:** mixed into a list's Completed section, whose count says "12 · 2 won't do"; chips All /
  Done / Won't do above its rows while there are any. History has its own Won't do tab once one
  is loaded; Completed (History) shows done ones only. Filters' status: Open · Completed · Won't
  do · All (`done` means done only).
- **Marking:** the task menu, `Shift+C` (the complete key is `C`), and a long press on the
  checkbox (touch) opens a menu with Done and Won't do. History logs `cancelled`; done then won't
  do within a minute is one event.
- **Repeating tasks** ask: "Just this one" leaves a won't-do copy of the occurrence and moves on
  (as completing does, `completeItem(…, cancelled)`), "Stop repeating" closes the task as won't
  do with its rule kept, so reopening it repeats again. **Why keep the rule:** simpler than setting
  the repeat's end, and reopening means "I want it back".
- Subtasks stay as they are, as when the parent is completed. Someone else's won't do on a task
  you follow is a notification ("Anna won't do a task"). CLI: `ensydo cancel <id> [--series]`,
  `ls --wontdo`, `[-]` in `ls --done`. An imported backup's status -1 (Won't Do) imports as won't do.
