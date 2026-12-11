# Calm calendar, planning on demand

"Powerful minimalism": the base view is clean, and the powerful things are still a step away. A
calendar with lanes, load bars and an always-open tray beside the grid is too busy.

- **At rest the calendar is the toolbar and the days:** events, timed tasks, and one row above the
  hours with untimed tasks and deadlines (two a day, then "+n", which unfolds the row for all
  days). All-day and multi-day events (timed ones of 24 h or more too) are **one bar across the
  days they cover**, in the week and in the month (`spanBars` in `calendar-layout.ts`), never a
  chip repeated per day. Repeating tasks show their coming occurrences as dashed ghosts
  (`calendar-repeats.ts`; none for a paused rule or one that repeats from done), stepped with
  core's `advance` as completing does, so they keep to month ends and Feb 29. The calendar and To
  schedule show the tasks of the lists not in the trash or the archive, as Today does. Events sit
  at their wall-clock time, as tasks and the hour lines do, also on the days the clocks change:
  the skipped hour stays empty, the repeated hour's events share its row.
  **Why:** repeated chips for one event read as several. Scaling a 23- or 25-hour day onto the
  grid moved every event of it, up to 40 minutes away from a task at the same time; a grid of 23
  or 25 hours was more layout for one hour twice a year.
- **Desktop: the calendar has its own column**, where Tasks has its lists: a small month to go to
  a day, and what shows, in groups that fold. It folds away like the lists (Ctrl/⌘+\\) with a
  setting of its own (`prefs.calendarSidebar`). Folded, the toolbar's month name opens the small
  month and its layers button what shows.
- **What shows is picked in one place, synced:** the column on desktop (L; folded, the toolbar's
  layers button), a sheet on phones, with a tick box and "only" per list (and Deadlines), habit
  and external calendar, Show all / Hide all per group. The lists are as the sidebar has them (each
  area's heading, then its lists). Lists, habits and deadlines are hidden through the settings
  record's `calendarHidden` (keys `list:<id>`, `habit:<id>`, `deadlines`; unknown keys kept); a
  calendar through its existing `hidden`, so Settings › Calendars stays in step. Everything shows
  until hidden; habits show as small dots in the day headings that check a day off.
  **Why:** one place, the same on every device. A list of hidden keys (not shown ones) means new
  lists and habits appear without a write.
- **Plan mode** (P, or the toolbar's Plan; phones: the switch in the month name's menu) holds the
  planning tools, not the base view: To schedule (No date, Overdue, This week) beside the grid,
  booked hours in the day headings, and free stretches (8:00 to 21:00, from now on today)
  hatched. Tasks are dragged onto an hour or a day, and back onto To schedule to clear the date;
  wherever a task would land, a ghost shows it. The Plan button is the toolbar's one
  primary-coloured button, so planning is found.
- **To schedule** is as wide as its left edge is dragged (240–560 px, this device), narrows by
  name in a field and by lists, tags and a least priority behind one filter button (picked ones
  show as chips to take off); per device.
- **New tasks in the grid:** a click on an empty hour (a drag down sets its length) or on a day's
  empty room (the month, the row above the hours) shows a ghost there and **the app's new task's
  card floating beside it**, with the day, time and length filled in, so more than a title can be
  written; it goes to the Inbox. Phones: a tap on an empty hour asks for the title in a sheet.
- **A task opens in a floating card beside it** (the boards' floating card), or in the side
  panel: the card's enlarge button moves it there, the panel's minimize brings it back, and that
  choice is kept for the calendar's next ones (`ensydo:calendar-details`, default the card; the
  same for a new task's card). **Why:** quick details by default, a way to switch, and one setting
  per surface, switched where it's used, as Tasks does with Inline/side panel.
- **Phones:** the month name opens a menu with the range (Schedule, Day, 3 days, Month), a small month to jump to a date, and Plan. Schedule is the default (an agenda of two
  weeks). Month is Google Calendar's, not Apple's: the month fills the screen, each day with its
  items as small chips (titles cut short) and events of several days as bars across them, "+n"
  past what fits; a tap opens that day. In Plan mode a bar above the pill opens To schedule; a
  task picked there goes to the free stretch tapped in Schedule, or waits for a tap on an hour or
  a day. Dragging tasks is desktop-only, except for +: dragged over the calendar it shows the half
  hour (Day, 3 days) or the day (Month, Schedule) under the finger, and letting go asks the new
  task's title there, as a tap on an hour does (`calendarDrop`, `calendar-range.svelte.ts`).
- **Completed tasks show, faded.** Past events fade on every past day.
- **Keys** (desktop, while no task is open): D W M the range, ← → (or J K) earlier and later, L
  what's shown, P Plan. T and N keep adding a task or note everywhere, so Today is the toolbar's
  button.
