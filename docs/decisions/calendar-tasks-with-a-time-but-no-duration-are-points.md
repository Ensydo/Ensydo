# Calendar tasks with a time but no duration are points

`taskBlock`/`POINT_ROOM` in `calendar-layout.ts`, `CalendarTimeGrid.svelte`, `CalendarPhone.svelte`.

- **A task with a time and no duration is a point, not a 30-minute block** ("Buy milk tomorrow 5pm" isn't "30 min"): the agenda shows only its time, the day and week grid a thin chip at that time, and it books no time in Plan mode (free time runs up to it and on after it). Only real durations make blocks. **Why:** a default length is invented by the app; people read it as something they had set.
- **The chip keeps half an hour of room in the overlap layout** (`Block.room`), so two chips a quarter hour apart sit side by side instead of on top of each other. It's never drawn or printed as a length.
- **A click on an empty hour makes a point; dragging down makes a block of that length, 30 minutes too;** a point stretched at its bottom edge gets that duration. **Why:** a click says "at this time", a drag says "this long".
- **Every view's header starts with the sidebar's button below the desktop's width, the calendar's too** (`SidebarButton.svelte`).
