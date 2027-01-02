# Events and routines are columns on a board

- **Grouped by date, a day's calendar events are at the top of that day's column,** above its tasks (aANPPMy5), on
  Today's and Upcoming's boards in every app. A day with events and no tasks has its column too; a card or + let go on
  the events goes into that day. **Why:** the day is what the column is about, and its events say how much room is left
  for its tasks.
- **Grouped in any other way, the events have a column of their own, Schedule, before the others,** and the routines
  theirs after it. An empty one isn't shown. **Why:** a list's or a priority's column has no day the events could go to,
  and the box that held them above the columns took the board's height and looked like nothing else on it.
- **They look like the tasks' columns:** the same grey and the same cards, and neither with Cards off. **Why:** the owner
  picked this look; one kind of column reads as one board. An event's card has its calendar's colour as a thin bar, and
  nothing else is coloured.
- **Events aren't dragged.** **Why:** they belong to the calendar they come from
  ([external calendars](external-calendars.md)).
- **The core says where the events go** (`SmartBoard.schedule`, `BoardColumn.events`); the web has the same rule in
  `workspace/drag.svelte.ts`. **Why:** so the apps can't differ.
