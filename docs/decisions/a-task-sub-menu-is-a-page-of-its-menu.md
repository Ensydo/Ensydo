# A task's sub-menu is a page of its menu (Android)

> **Superseded in part** by [When opens small, and a quick day closes it](when-opens-small-and-a-quick-day-closes-it.md):
> in When, a quick day and a typed date close the whole menu; a day of the month still stays.

- **Decision (wM1LjWFu, 27 December 2026).** In the native Android app every sub-menu of a task's
  ⋯ menu (when, deadline, start time, repeat, reminders, priority, assignee, tags, move to, attach,
  more, activity, won't do) is a page of that menu, in its place, with its title line and the arrow.
  **Every tap is saved**: no Done, no Clear, no ×. Taking something away is the page's last row, in
  a group of its own ("No date", "Unassigned", "No priority"). **The arrow and Back lead one level
  up**; swiping the sheet down closes all of it.
  - After picking the one value a page is for, it goes back by itself; a page where several can
    be picked (tags, reminders, the day in When) stays.
  - The menu closes only for what goes on in the task or ends it: subtask, checklist, comment,
    drawing, attach, done, duplicate, delete, make it a note, add to calendar, won't do.
  - Opened from the task itself (its date, a tag), it's the same page without the arrow, because
    no menu is above it. A single pick closes it then.

  **Why:** the sub-menus were sheets, popups and pages, each with its own way to finish: some closed
  the menu, some went back, some needed Done. Setting two things about a task meant opening the menu
  twice, and Back did something else in each. With one rule nobody has to learn them one by one.

- **"No date" takes the start, not the deadline** (`noStart` in the core), with the repeat and the
  reminders that need a start.

  **Why:** the deadline has a row and a "No deadline" of its own, so it would go unnoticed.

- **The task menu is the desktop's order with the rest behind More** (look F, MGk4MvrT) unless
  Settings › Developer says otherwise.

  **Why:** the owner's pick among six: the common changes are in reach without scrolling.
