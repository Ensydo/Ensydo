# Habits

> **Superseded in part** by [Today's routines are circles on the web too](2026-12-31-today-s-routines-are-circles-on-the-web-too.md): Today shows them as a row of circles above its tasks (as a board, as rows). The app also calls habits Routines now (the code and records still say habit).

- **A Habits tool of its own (cards) plus today's habits as a strip at the top of Today.** Views: year grid, week, month calendar, table; goals: once a day, N times a day, N times a week, on chosen weekdays.
- **A habit lives in the personal space or in a list** ([Habits in lists](habits-in-lists.md)); check-ins are `habitLog` records, one per habit, person and year, with an entry per day (each property on its own and optional).
  **Why:** one record per year syncs and decrypts as a whole and stays well below the record size limit; optional properties keep a check-in from one device and a skip from another made offline on the same day.
- **Skipping:** a skipped day neither counts nor breaks a streak; for weekly goals it lowers that week's goal by one. Deleting a habit has Undo and purges it after 30 days, but habits don't show in the Trash.
