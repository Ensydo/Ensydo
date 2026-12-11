# The Habits page shows what its sidebar switches on

> **Superseded in part** by [2026-12-04: Routines are filed in your own categories](2026-12-04-routines-filed-by-your-categories.md): the page groups every routine, shared ones too, by the user's categories (grouping by list is a view option), and the sidebar filters categories and lists.

The Habits page works like the rest of the app, not as a world of its own (always full width, its
own panel, a Sections block in the sidebar, a list click that left for Tasks).

- **Which habits show:** the sidebar in Habits (Places on phones) is Tasks' tree, Only me, then the
  areas with their lists, holding only lists with habits. Each row is a switch (`ShowRow`): click
  to hide or show, Alt-click (or right-click / long press › Show only this) to show only it; an
  area's row switches all its lists. A hidden row fades, its icon goes grey and keeps a crossed-out
  eye. While anything is hidden one line says how many and offers Show all. What's hidden syncs
  across devices (`habitsHidden` in the settings record, as the calendar's `calendarHidden`).
  Opening a habit on the Habits page from elsewhere shows its row again.
- **Sections** are only the user's own habits' categories, shown as headings on the page; habits
  in lists show under their list's heading. Headings show once more than one place is on screen.
- **Layout:** the list column with the shared task panel (DetailCard shows the habit) instead of a
  page of its own; Wide by default (View options › Width changes it).
- **Header:** Year · Week · Month · Table in sight, then + (into the one list shown, else the
  user's own) and View options.
- **Cards:** a faint wash of the habit's own colour, no outline (the app avoids hairlines). The
  check is a circle everywhere (28 px on cards), counts show "4/6" beside the goal.
- **Phones:** Habits opens in Table until a view is picked; Compact is the rows lists and Today
  use (`ListHabitRow`, not draggable there).

**Why:** areas were missing, a list click went back to Tasks, sections were a separate concept,
the buttons had shapes the app doesn't use, and the page was always full width. The show/hide tree
is the calendar's; the calendar's own lists can take the same `ShowRow`.
